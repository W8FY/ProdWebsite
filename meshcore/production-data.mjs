import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, open, unlink, mkdir, realpath, lstat } from 'node:fs/promises'
import { dirname, resolve, relative, sep, basename, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync, backup } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import { openProjectStore } from './store.mjs'
import { validateProject } from './project.mjs'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const sourceRoot = fileURLToPath(new URL('../', import.meta.url))
const appRoot = fileURLToPath(new URL('./', import.meta.url))
const inDirectory = (directory, path) => {
  const rel = relative(directory, path)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}
const webRoot = path => /(^|[\\/])(public_html|wwwroot|htdocs|public|static)([\\/]|$)/i.test(path)
const privateLocation = path => {
  if (webRoot(path)) throw new Error('Data must be outside web roots.')
  if (inDirectory(appRoot, path) || (existsSync(resolve(sourceRoot, '.git')) && inDirectory(sourceRoot, path))) {
    throw new Error('Data must be outside the repository and application source.')
  }
}
const baselineIds = ['radio','panel','battery','controller','antenna','enclosure','wiring','charging','rf','rules','firmware','mount','power','q-batt','q-freeze','q-fw','q-site','c-parts','c-wire','c-firmware','c-case','c-site','t-cold','t-power','t-rf','t-run','m-season','m-batt','g-parts','g-power','g-rf','g-firmware','g-install']

export function validateOriginal(bytes) {
  if (bytes.length > 8 * 1024 * 1024) throw new Error('Original export exceeds the reviewed limit.')
  const doc = JSON.parse(bytes.toString('utf8'))
  if (!doc || !isDeepStrictEqual(Object.keys(doc).sort(), ['exportedAt','history','records']) || !Number.isFinite(Date.parse(doc.exportedAt)) || !Array.isArray(doc.records) || !doc.history) throw new Error('Unrecognized original export.')
  const ids = doc.records.map(r=>r.id).sort()
  if (!isDeepStrictEqual(ids,[...baselineIds].sort()) || !isDeepStrictEqual(Object.keys(doc.history).sort(),ids)) throw new Error('Original export differs from the reviewed baseline; map changes before importing.')
  for (const row of doc.records) {
    if (row.version !== 0 || row.savedAt !== '' || row.reason !== 'Initial project baseline' || !isDeepStrictEqual(doc.history[row.id],[row])) throw new Error('Original contains later edits; preserve them and review their mapping.')
  }
  return doc
}

export async function privatePath(path, builtSite) {
  if (!path || !resolve(path).endsWith('.sqlite')) throw new Error('Configure an absolute private .sqlite path.')
  if (path !== resolve(path)) throw new Error('Use an absolute database path.')
  const parent = await realpath(dirname(path)), location = resolve(parent,basename(path))
  privateLocation(location)
  if (builtSite) {
    const web = await realpath(builtSite)
    if (inDirectory(web, location)) throw new Error('Database must be outside the built website.')
  }
  const info = await lstat(location).catch(error => { if (error.code !== 'ENOENT') throw error })
  if (info && !info.isFile()) throw new Error('Database must be a regular file.')
  return location
}

async function createHostedDatabase(location, initialize) {
  const file = await open(location, 'wx', 0o600)
  await file.close()
  let store, db
  try {
    store = openProjectStore(location)
    db = new DatabaseSync(location)
    initialize(store, db)
  } catch (error) {
    db?.close()
    store?.close()
    db = store = null
    // Remove only the file and journals just created by this invocation.
    for (const suffix of ['', '-wal', '-shm']) {
      await unlink(location + suffix).catch(cause => { if (cause.code !== 'ENOENT') throw cause })
    }
    throw error
  } finally {
    db?.close()
    store?.close()
  }
}

export async function initializeStaging(dbPath) {
  const location = await privatePath(dbPath)
  await createHostedDatabase(location, (_store, db) => {
    db.exec(`
      CREATE TABLE staging_fixture (id INTEGER PRIMARY KEY CHECK (id = 1)) STRICT;
      INSERT INTO staging_fixture VALUES (1);
    `)
  })
  return { mode: 'staging', nodes: 6 }
}

// Explicit, offline initialization only. Never overwrite an existing DB.
export async function initializeProduction(dbPath, originalPath, expectedSha) {
  const location = await privatePath(dbPath)
  privateLocation(originalPath)
  const source = await realpath(originalPath)
  privateLocation(source)
  const bytes = await readFile(source), original = validateOriginal(bytes)
  if (!/^[a-f0-9]{64}$/.test(expectedSha ?? '') || hash(bytes) !== expectedSha) throw new Error('Original archive checksum did not match.')
  await createHostedDatabase(location, (store, db) => {
    const snapshot = store.read()
    // Active configuration follows the approved six-node handoff. All original
    // records, including superseded charging proposals, remain byte-for-byte.
    for (const [source,id] of [['radio','P01'],['panel','P02']]) {
      const row = original.records.find(r=>r.id===source), part = snapshot.project.parts[id]
      part.sku = row.fields['Model / SKU'] ?? null
      part.supplier = row.fields.Supplier ?? null
      part.url = row.fields['Purchase URL'] ?? null
    }
    store.change(snapshot.revision,'migration:reviewed-original','initialize-from-original',()=>validateProject(snapshot.project))
    db.exec('CREATE TABLE source_original (id INTEGER PRIMARY KEY CHECK(id=1), sha256 TEXT NOT NULL, bytes BLOB NOT NULL) STRICT')
    db.prepare('INSERT INTO source_original VALUES(1,?,?)').run(hash(bytes),bytes)
  })
  return { originalSha256:hash(bytes), records:original.records.length, nodes:6 }
}

export function openProductionStore(path, { staging = false } = {}) {
  if (!existsSync(path)) throw new Error('Initialize the private database before startup.')
  const check = new DatabaseSync(path,{readOnly:true})
  let original
  try {
    if (Object.values(check.prepare('PRAGMA quick_check').get())[0] !== 'ok') throw new Error('Database integrity check failed.')
    const tables = new Set(check.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(row => row.name))
    const fixture = tables.has('staging_fixture') && check.prepare('SELECT id FROM staging_fixture WHERE id = 1').get()
    if (Boolean(fixture) !== staging || staging === tables.has('source_original')) {
      throw new Error('Database does not match the requested staging or production mode.')
    }
    if (!staging) {
      original = check.prepare('SELECT sha256,bytes FROM source_original WHERE id=1').get()
      if (!original || hash(original.bytes)!==original.sha256) throw new Error('Original source archive is missing or corrupt.')
      validateOriginal(Buffer.from(original.bytes))
    }
    validateProject(JSON.parse(check.prepare('SELECT body FROM project WHERE id=1').get().body))
  } finally { check.close() }
  const store = openProjectStore(path)
  return staging ? store : { ...store, sourceArchive: () => Buffer.from(original.bytes) }
}

export async function backupProduction(dbPath, directory, options) {
  const location = await privatePath(dbPath)
  const expected = resolve(dirname(location), 'backups')
  if (resolve(directory) !== expected) throw new Error('Backups must be in the private database directory/backups.')
  await mkdir(expected, { recursive: true, mode: 0o700 })
  if (!(await lstat(expected)).isDirectory() || relative(expected, await realpath(expected))) {
    throw new Error('The backup directory must be a private directory.')
  }
  const name = resolve(expected, `meshcore-${Date.now()}-${randomUUID()}.sqlite`)
  const file = await open(name, 'wx', 0o600)
  await file.close()
  let source
  try {
    source = new DatabaseSync(location, { readOnly: true })
    await backup(source, name)
    const restored = openProductionStore(name, options)
    restored.close()
    return name
  } catch (error) {
    await unlink(name)
    throw error
  } finally { source?.close() }
}
