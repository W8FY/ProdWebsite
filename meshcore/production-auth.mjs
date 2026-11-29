import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const cookieName = '__Host-w8fy_meshcore'
const digest = value => createHash('sha256').update(value).digest('hex')
const cookie = req => req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith(cookieName + '='))?.slice(cookieName.length + 1)

// Only the configured mailbox can acquire a session. This never creates users.
export function productionSessions({ dbPath, ownerEmail, key, deliver, now = Date.now }) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail ?? '') || !/^[a-f0-9]{64}$/i.test(key ?? '') || typeof deliver !== 'function') throw new Error('Owner authentication is not configured.')
  const email = ownerEmail.toLowerCase()
  const db = new DatabaseSync(dbPath)
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS owner_challenge (id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT NOT NULL, hash TEXT NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS owner_session (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS owner_rate (bucket TEXT NOT NULL, window INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(bucket,window)) STRICT;`)
  // Fail closed if the configured mailbox or secret changes; old sessions cannot
  // acquire another account's authority after a configuration change.
  const scope = digest(email + ':' + key)
  const tokenHash = token => digest(scope + ':' + token)
  const codeHash = (salt, code) => createHmac('sha256', key).update(email + ':' + salt + ':' + code).digest('hex')
  const clearCookie = res => res.setHeader('Set-Cookie', `${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`)
  function rate(req, action) {
    const time = now(), hour = Math.floor(time / 3_600_000)
    // Never trust a caller-supplied forwarding header. A shared Passenger peer
    // means a shared limit; host-specific proxy trust needs separate verification.
    const ip = req.socket?.remoteAddress ?? 'unknown'
    const limits = action === 'send' ? [[`send:global`, 30], [`send:${ip}`, 10]] : [[`verify:global`, 100], [`verify:${ip}`, 40]]
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare('DELETE FROM owner_rate WHERE window < ?').run(hour - 1)
      for (const [bucket, limit] of limits) {
        const row = db.prepare('SELECT count FROM owner_rate WHERE bucket=? AND window=?').get(bucket, hour)
        if ((row?.count ?? 0) >= limit) { db.exec('ROLLBACK'); return false }
      }
      for (const [bucket] of limits) db.prepare('INSERT INTO owner_rate VALUES(?,?,1) ON CONFLICT(bucket,window) DO UPDATE SET count=count+1').run(bucket, hour)
      db.exec('COMMIT'); return true
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  const auth = {
    async requestCode(req, suppliedEmail) {
      if (!rate(req, 'send')) return 429
      if (typeof suppliedEmail !== 'string' || suppliedEmail.length > 254) return 400
      // Generic response for unknown addresses; never send to a supplied recipient.
      if (suppliedEmail.trim().toLowerCase() !== email) return 202
      const time = now(), prior = db.prepare('SELECT expires FROM owner_challenge WHERE id=1').get()
      if (prior && prior.expires - 600_000 + 60_000 > time) return 202
      const code = String(randomInt(100_000_000)).padStart(8, '0'), salt = randomBytes(24).toString('hex')
      db.prepare('INSERT INTO owner_challenge VALUES(1,?,?,?,0) ON CONFLICT(id) DO UPDATE SET salt=excluded.salt,hash=excluded.hash,expires=excluded.expires,attempts=0').run(salt, codeHash(salt, code), time + 600_000)
      try { await deliver({ to: email, code }) }
      catch { db.prepare('DELETE FROM owner_challenge WHERE salt=?').run(salt); return 503 }
      return 202
    },
    verifyCode(req, res, suppliedEmail, code) {
      if (!rate(req, 'verify')) return 429
      if (typeof suppliedEmail !== 'string' || suppliedEmail.length > 254 || typeof code !== 'string' || !/^\d{8}$/.test(code)) return 401
      if (suppliedEmail.trim().toLowerCase() !== email) return 401
      db.exec('BEGIN IMMEDIATE')
      try {
        const row = db.prepare('SELECT * FROM owner_challenge WHERE id=1').get(), time = now()
        if (!row || row.expires <= time || row.attempts >= 5) { db.exec('COMMIT'); return 401 }
        db.prepare('UPDATE owner_challenge SET attempts=attempts+1 WHERE id=1').run()
        const match = timingSafeEqual(Buffer.from(row.hash,'hex'), Buffer.from(codeHash(row.salt, code),'hex'))
        if (!match) { db.exec('COMMIT'); return 401 }
        db.prepare('DELETE FROM owner_challenge WHERE id=1').run()
        db.prepare('DELETE FROM owner_session WHERE expires<=?').run(time)
        const previous = cookie(req)
        if (previous) db.prepare('DELETE FROM owner_session WHERE hash=?').run(tokenHash(previous))
        const token = randomBytes(32).toString('base64url')
        db.prepare('INSERT INTO owner_session VALUES(?,?)').run(tokenHash(token), time + 3_600_000)
        db.exec('COMMIT')
        res.setHeader('Set-Cookie', `${cookieName}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=3600`)
        return 204
      } catch(error) { db.exec('ROLLBACK'); throw error }
    },
    identify(req) {
      const token = cookie(req)
      if (!token || !/^[\w-]{43}$/.test(token)) return null
      const session = db.prepare('SELECT expires FROM owner_session WHERE hash=?').get(tokenHash(token))
      return session?.expires > now() ? { id: 'owner:' + email } : null
    },
    signOut(req,res) {
      const token = cookie(req)
      if (token) db.prepare('DELETE FROM owner_session WHERE hash=?').run(tokenHash(token))
      clearCookie(res)
    },
    close() { db.close() },
  }
  return auth
}
