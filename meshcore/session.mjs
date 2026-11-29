import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

const hashToken = token => createHash('sha256').update(token).digest('hex')
const cookieName = 'w8fy_meshcore_review'

export function previewSessions(accounts, { ttl = 30 * 60 * 1000, now = Date.now } = {}) {
  const sessions = new Map()
  const salt = randomBytes(32)
  const users = new Map(accounts.map(({ id, role, password }) => [id, { role, key: scryptSync(password, salt, 32) }]))
  const dummy = randomBytes(32)
  let failures = 0
  let nextWindow = 0
  const cookie = request => request.headers.cookie?.split(';').map(value => value.trim())
    .find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
  const clear = request => {
    const token = cookie(request)
    if (token) sessions.delete(hashToken(token))
  }
  return {
    signIn(request, response, id, password) {
      if (now() >= nextWindow) {
        failures = 0
        nextWindow = now() + 60_000
      }
      if (failures >= 8) return 429
      if (typeof id !== 'string' || typeof password !== 'string' || id.length > 100 || password.length > 250) return 400
      const account = users.get(id)
      if (!timingSafeEqual(scryptSync(password, salt, 32), account?.key ?? dummy) || !account) {
        failures++
        return 401
      }
      clear(request)
      for (const [key, session] of sessions) if (session.until <= now()) sessions.delete(key)
      if (sessions.size >= 100) return 429
      const token = randomBytes(32).toString('base64url')
      sessions.set(hashToken(token), { id, role: account.role, until: now() + ttl })
      response.setHeader('Set-Cookie', `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.ceil(ttl / 1000)}`)
      return 204
    },
    identify(request) {
      const token = cookie(request)
      if (!token || token.length !== 43) return null
      const key = hashToken(token)
      const session = sessions.get(key)
      if (session && session.until > now()) return session
      sessions.delete(key)
      return null
    },
    signOut(request, response) {
      clear(request)
      response.setHeader('Set-Cookie', `${cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`)
    },
  }
}
