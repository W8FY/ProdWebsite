import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync, backup } from 'node:sqlite'
import { workshopServer } from './server.mjs'
import { previewSessions } from './session.mjs'
import { openPreviewStore } from './store.mjs'

if ((process.env.NODE_ENV && process.env.NODE_ENV !== 'development') || !process.argv[2]) {
  throw new Error('Usage: node meshcore/preview.mjs <Hugo review build directory> [port] [local review data directory]')
}
const builtSite = resolve(process.argv[2])
const port = Number(process.argv[3] ?? 4178)
const origin = `http://127.0.0.1:${port}`
const folder = process.argv[4] ? resolve(process.argv[4]) : await mkdtemp(join(tmpdir(), 'w8fy-meshcore-review-'))
await mkdir(folder, { recursive: true, mode: 0o700 })
const accessFile = join(folder, 'review-sign-in.txt')
let credentials
try { credentials = await readFile(accessFile, 'utf8') }
catch (error) {
  if (error.code !== 'ENOENT') throw error
  credentials = ['review-owner', 'review-visitor']
    .map(id => `${id}  ${randomBytes(12).toString('base64url')}\n`).join('')
  await writeFile(accessFile, credentials, { mode: 0o600, flag: 'wx' })
}
const match = /^review-owner  ([\w-]{16})\r?\nreview-visitor  ([\w-]{16})\r?\n$/.exec(credentials)
if (!match) throw new Error('Invalid local review sign-in file.')
const accounts = [
  { id: 'review-owner', role: 'owner', password: match[1] },
  { id: 'review-visitor', role: 'viewer', password: match[2] },
]
const dbPath = join(folder, 'fixture.sqlite')
const store = openPreviewStore(dbPath)
const backupBeforeRestore = async () => {
  const source = new DatabaseSync(dbPath, { readOnly: true })
  try { await backup(source, join(folder, `before-restore-${randomUUID()}.sqlite`)) }
  finally { source.close() }
}
const server = workshopServer({
  store, auth: previewSessions(accounts), ownerId: accounts[0].id, viewerIds: new Set([accounts[1].id]),
  origin, builtSite, backupBeforeRestore, review: true,
})
server.listen(port, '127.0.0.1', () => {
  console.log(`Local preview: ${origin}/`)
  console.log(`Local sign-in details: ${accessFile}`)
  console.log(`Review data: ${dbPath}`)
})
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => { store.close(); process.exit(0) }))
}
