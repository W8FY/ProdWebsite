import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { Invalid, seed, validateProject } from './project.mjs'

export class Conflict extends Error {}
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

// Review and production use the same transaction and media format, in separate files.
export function openProjectStore(path) {
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS project (
      id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL, body TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS audit (
      revision INTEGER PRIMARY KEY, editor TEXT NOT NULL, changed_at TEXT NOT NULL,
      action TEXT NOT NULL, previous TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, original BLOB NOT NULL,
      thumbnail BLOB NOT NULL, display BLOB NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS restore_archive (
      sha256 TEXT PRIMARY KEY, history TEXT NOT NULL
    ) STRICT;
  `)
  db.prepare('INSERT OR IGNORE INTO project VALUES (1, 1, ?)').run(JSON.stringify(seed()))
  const readRow = db.prepare('SELECT revision, body FROM project WHERE id = 1')
  const mediaRow = db.prepare('SELECT sha256, original, thumbnail, display FROM media WHERE id = ?')
  const history = db.prepare('SELECT revision, editor, changed_at AS changedAt, action, previous FROM audit ORDER BY revision')
  const archives = db.prepare('SELECT history FROM restore_archive ORDER BY rowid')
  const remember = db.prepare('INSERT OR IGNORE INTO restore_archive VALUES (?, ?)')
  const read = () => {
    const row = readRow.get()
    return { revision: row.revision, project: JSON.parse(row.body) }
  }
  return {
    read, media: id => mediaRow.get(id),
    audit: () => history.all().map(row => ({ ...row, previous: JSON.parse(row.previous) })),
    archivedHistory: () => archives.all().map(row => JSON.parse(row.history)),
    close: () => db.close(),
    change(expected, actor, action, apply, images = [], importedHistory) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const { revision, body } = readRow.get()
        if (revision !== expected) throw new Conflict('This project changed in another tab or device. Reload before saving.')
        const draft = JSON.parse(body)
        const next = validateProject(apply(draft) ?? draft)
        for (const image of images) {
          const sha = digest(image.original)
          const existing = db.prepare('SELECT sha256 FROM media WHERE id = ?').get(image.id)
          if (existing && existing.sha256 !== sha) throw new Invalid('An existing photo ID refers to different file contents.')
          if (!existing) db.prepare('INSERT INTO media VALUES (?, ?, ?, ?, ?)').run(image.id, sha, image.original, image.thumbnail, image.display)
        }
        db.prepare('INSERT INTO audit VALUES (?, ?, ?, ?, ?)').run(revision + 1, actor, new Date().toISOString(), action, body)
        if (importedHistory) {
          const known = new Set(history.all().map(row => JSON.stringify([
            row.revision, row.editor, row.changedAt, row.action, JSON.parse(row.previous),
          ])))
          for (const entry of importedHistory) {
            const key = JSON.stringify([entry.revision, entry.editor, entry.changedAt, entry.action, entry.previous])
            if (!known.has(key)) remember.run(digest(key), JSON.stringify(entry))
          }
        }
        db.prepare('UPDATE project SET revision = ?, body = ? WHERE id = 1').run(revision + 1, JSON.stringify(next))
        db.exec('COMMIT')
        return { revision: revision + 1, project: next }
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    // Include photos referenced only by previous revisions when exporting history.
    exportMedia() {
      return db.prepare('SELECT id, original FROM media').all().map(({ id, original }) => ({
        id, bytes: Buffer.from(original).toString('base64'),
      }))
    },
  }
}

export const openPreviewStore = openProjectStore
