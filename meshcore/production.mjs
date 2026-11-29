import { readFile, realpath } from 'node:fs/promises'
import { resolve, dirname, join, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { workshopServer } from './server.mjs'
import { productionSessions } from './production-auth.mjs'
import { privatePath, openProductionStore, backupProduction } from './production-data.mjs'

const require = createRequire(new URL('../swap-shop/package.json', import.meta.url))
const approvedOwner = 'ka8zge@w8fy.org'

export function productionConfig(env) {
  const mode = env.MESHCORE_MODE ?? 'production'
  if (!['production', 'staging'].includes(mode)) throw new Error('Set MESHCORE_MODE to staging or production.')
  const staging = mode === 'staging'
  const origin = new URL(env.MESHCORE_ORIGIN ?? 'https://w8fy.org')
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('Set an HTTPS origin without a path or credentials.')
  }
  if (staging && ['w8fy.org', 'www.w8fy.org'].includes(origin.hostname.replace(/\.$/, ''))) {
    throw new Error('Staging requires a separate HTTPS hostname.')
  }
  if ((env.MESHCORE_OWNER_EMAIL ?? approvedOwner).toLowerCase() !== approvedOwner) {
    throw new Error('The approved sole owner is ka8zge@w8fy.org.')
  }
  if (!/^[a-f0-9]{64}$/i.test(env.MESHCORE_AUTH_KEY ?? '')) {
    throw new Error('Set MESHCORE_AUTH_KEY to a private 32-byte hex secret.')
  }
  if (![env.MESHCORE_DB, env.MESHCORE_BUILT_SITE].every(path => path && isAbsolute(path))) {
    throw new Error('Set absolute paths for the private database and Hugo build.')
  }
  const smtpPort = Number(env.SMTP_PORT)
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS || !env.SMTP_FROM || ![465, 587].includes(smtpPort)) {
    throw new Error('Configure verified SMTP credentials and TLS port 465 or 587.')
  }
  const port = Number(env.PORT ?? 4179)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid listener port.')
  return {
    origin: origin.origin, ownerEmail: approvedOwner, key: env.MESHCORE_AUTH_KEY,
    dbPath: env.MESHCORE_DB, builtSite: env.MESHCORE_BUILT_SITE, port, smtpPort, staging,
    publicTracker: env.MESHCORE_PUBLIC_TRACKER === 'true',
  }
}

export async function startProduction(env = process.env) {
  const config = productionConfig(env)
  const builtSite = await realpath(config.builtSite)
  if (/(^|[\\/])(public_html|wwwroot|htdocs|public|static)([\\/]|$)/i.test(builtSite)) {
    throw new Error('Use a private Hugo build outside the public website.')
  }
  const dbPath = await privatePath(config.dbPath, builtSite)
  const shell = await readFile(join(builtSite, '_meshcore-shell.html'), 'utf8')
  if (!shell.includes('<template id="meshcore-workspace"></template>')) {
    throw new Error('Build the approved Hugo workshop shell first.')
  }
  await readFile(join(builtSite, 'meshcore', 'index.html'))
  const nodemailer = require('nodemailer')
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST, port: config.smtpPort, secure: config.smtpPort === 465, requireTLS: true,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS }, tls: { minVersion: 'TLSv1.2' },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
  })
  let store, auth
  const close = () => { auth?.close(); store?.close(); transport.close() }
  try {
    const options = { staging: config.staging }
    store = openProductionStore(dbPath, options)
    auth = productionSessions({
      dbPath, ownerEmail: config.ownerEmail, key: config.key,
      deliver: async ({ to, code }) => {
        await transport.sendMail({
          from: env.SMTP_FROM, to,
          subject: config.staging ? 'W8FY MeshCore staging sign-in code' : 'W8FY MeshCore owner sign-in code',
          text: `Your MeshCore${config.staging ? ' staging' : ''} sign-in code is ${code}. It expires in 10 minutes. If you did not request this code, ignore this message.`,
        })
      },
    })
    const server = workshopServer({
      store, auth, ownerId: 'owner:' + config.ownerEmail, viewerIds: new Set(), origin: config.origin,
      builtSite, backupBeforeRestore: () => backupProduction(dbPath, join(dirname(dbPath), 'backups'), options),
      mountOnly: true, staging: config.staging, publicTracker: config.publicTracker,
    })
    await new Promise((done, fail) => server.once('error', fail).listen(config.port, '127.0.0.1', done))
    server.on('close', close)
    console.log('MeshCore service started. Private storage and owner-only editing enabled.')
    return server
  } catch (error) {
    close()
    throw error
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startProduction().catch(() => {
    console.error('MeshCore startup failed. Check configuration, original archive, private storage and the Hugo build.')
    process.exitCode = 1
  })
}
