import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { categories, Invalid, nodeIds, photoLimits, purchasing, validateProject, visitorView } from './project.mjs'
import { prepareImage } from './images.mjs'
import { Conflict } from './store.mjs'
import { csvExport, editProject } from './records.mjs'

const web = fileURLToPath(new URL('./web/', import.meta.url))
const api = '/meshcore/api/'
const shellPath = '/_meshcore-shell.html'
const workspaceMarker = '<template id="meshcore-workspace"></template>'
const MiB = 1024 * 1024
const archiveLimit = 72 * MiB
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.gif': 'image/gif', '.xml': 'application/xml', '.txt': 'text/plain', '.mp4': 'video/mp4',
}
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status }
}
const fail = (status, message) => { throw new HttpError(status, message) }
const send = (res, status, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(status, { 'Content-Type': type })
  res.end(typeof body === 'string' || Buffer.isBuffer(body) || body instanceof Uint8Array ? body : JSON.stringify(body))
}
const redirects = (response, path) => {
  response.writeHead(303, { Location: path })
  response.end()
}
async function bodyBytes(request, limit) {
  if (Number(request.headers['content-length']) > limit) fail(413, 'The file or request is too large.')
  const chunks = []
  let length = 0
  // Use the non-destroying iterator so a size error can still send a response.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > limit) {
      request.resume()
      fail(413, 'The file or request is too large.')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
async function json(request, limit = MiB) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, 'Expected JSON.')
  const bytes = await bodyBytes(request, limit)
  try {
    const value = JSON.parse(bytes.toString('utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
    return value
  } catch { fail(400, 'Invalid JSON document.') }
}
function attachment(response, filename) {
  response.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
}
function verifyMutation(request, origin) {
  if (request.headers.origin !== origin || request.headers['x-meshcore-request'] !== '1') fail(403, 'Request must originate from the workshop.')
}
function verifyRevision(revision) {
  if (!Number.isSafeInteger(revision) || revision < 1) fail(400, 'An expected project revision is required.')
}
export function clubNavigationHtml(html, sourceOrigin) {
  if (!sourceOrigin) return html
  const source = new URL(sourceOrigin).origin
  return html.replace(/(<a\b[^>]*?\s+href\s*=\s*)(["'])(.*?)\2/gi, (match, prefix, quote, href) => {
    if (!href || /^[#?]/.test(href)) return match
    let target
    try { target = new URL(href, source + '/') } catch { return match }
    if (!['http:', 'https:'].includes(target.protocol) || target.origin !== source
      || target.pathname === '/meshcore' || target.pathname.startsWith('/meshcore/')) return match
    return prefix + quote + 'https://w8fy.org' + target.pathname + target.search + target.hash + quote
  })
}
async function workspacePage(response, sitePath, name, status = 200, sourceOrigin) {
  const [shell, fragment] = await Promise.all([
    readFile(resolve(sitePath, '.' + shellPath), 'utf8'),
    readFile(resolve(web, name), 'utf8'),
  ])
  if (!shell.includes(workspaceMarker)) throw new Error('Invalid Hugo workshop shell.')
  send(response, status, clubNavigationHtml(shell.replace(workspaceMarker, () => fragment), sourceOrigin), types['.html'])
}
async function serveSite(request, response, path, builtSite, sourceOrigin) {
  const relative = path.endsWith('/') ? path + 'index.html' : path
  let file = resolve(builtSite, '.' + relative)
  if (!file.startsWith(builtSite + sep)) fail(404, 'Page not found.')
  try {
    if ((await stat(file)).isDirectory()) file = resolve(file, 'index.html')
    file = await realpath(file)
    if (!file.startsWith(builtSite + sep) || !(await stat(file)).isFile()) fail(404, 'Page not found.')
  } catch { fail(404, 'Page not found.') }
  const info = await stat(file)
  if (sourceOrigin && extname(file).toLowerCase() === '.html') {
    const html = clubNavigationHtml(await readFile(file, 'utf8'), sourceOrigin)
    response.writeHead(200, { 'Content-Type': types['.html'], 'Content-Length': Buffer.byteLength(html) })
    return response.end(request.method === 'HEAD' ? undefined : html)
  }
  response.writeHead(200, { 'Content-Type': types[extname(file).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': info.size })
  if (request.method === 'HEAD') response.end()
  else createReadStream(file).on('error', () => response.destroy()).pipe(response)
}

async function importArchive(body) {
  if (body.kind !== 'w8fy-meshcore-backup' || body.version !== 1) throw new Invalid('Unrecognized backup format. Keep the original export and review the schema before importing.')
  const project = validateProject(body.project)
  const { audit, archivedHistory } = body
  if (!Array.isArray(audit) || !Array.isArray(archivedHistory) || !Array.isArray(body.media) || body.media.length > 2000) throw new Invalid('Backup history or media is invalid.')
  const history = [...audit, ...archivedHistory]
  const historical = [project, ...history.map(entry => {
    if (!entry || Object.keys(entry).length !== 5 || !Number.isSafeInteger(entry.revision) || entry.revision < 2
      || ['editor', 'action', 'changedAt'].some(key => typeof entry[key] !== 'string' || entry[key].length > 250)
      || !Number.isFinite(Date.parse(entry.changedAt))) throw new Invalid('Unrecognized backup history.')
    return validateProject(entry.previous)
  })]
  const metadata = new Map()
  for (const doc of historical) for (const photo of doc.photos) {
    const saved = metadata.get(photo.id)
    if (saved && (saved.size !== photo.size || saved.type !== photo.type || saved.nodeId !== photo.nodeId || saved.category !== photo.category)) {
      throw new Invalid('Conflicting photo metadata in backup history.')
    }
    metadata.set(photo.id, photo)
  }
  const images = []
  const seen = new Set()
  for (const file of body.media) {
    const photo = metadata.get(file?.id)
    if (!photo || seen.has(file.id) || typeof file.bytes !== 'string' || file.bytes.length !== Math.ceil(photo.size / 3) * 4) throw new Invalid('Backup contains unexpected photo contents.')
    const original = Buffer.from(file.bytes, 'base64')
    if (original.length !== photo.size || original.toString('base64') !== file.bytes) throw new Invalid('Backup contains invalid photo contents.')
    images.push(await prepareImage(file.id, original, photo.type))
    seen.add(file.id)
  }
  if (seen.size !== metadata.size) throw new Invalid('Backup is missing an original photo.')
  // Imported approvals are reviewed explicitly against the current audience.
  for (const node of Object.values(project.nodes)) node.approveRuntime = node.approveStatus = false
  for (const photo of project.photos) photo.approved = false
  return { project, images, history }
}

export function workshopServer({ store, auth, ownerId, viewerIds, origin, builtSite, backupBeforeRestore, review = false, mountOnly = false, staging = false, publicTracker = false }) {
  const allowedHost = new URL(origin).host
  const sitePath = resolve(builtSite)
  let busyUpload = false
  return createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      if (request.headers.host !== allowedHost) fail(421, 'Unexpected hostname.')
      if (staging) response.setHeader('X-Robots-Tag', 'noindex, nofollow')
      const path = decodeURIComponent(new URL(request.url, origin).pathname)
      if (path.includes('\\') || path.includes('\0') || path.split('/').includes('..')) fail(404, 'Page not found.')
      if (path.toLowerCase() === shellPath) fail(404, 'Page not found.')
      if (mountOnly && path !== '/meshcore' && !path.startsWith('/meshcore/')) fail(404, 'Page not found.')
      const getting = request.method === 'GET'
      const managed = path.startsWith(api) || ['/admin', '/admin/', '/meshcore/admin', '/meshcore/admin/', '/meshcore/sign-in/', '/meshcore/tracker', '/meshcore/tracker/'].includes(path)
      if (managed) {
        response.setHeader('Cache-Control', 'private, no-store')
        response.setHeader('X-Robots-Tag', 'noindex, nofollow')
        response.setHeader('X-Frame-Options', 'DENY')
        response.setHeader('Referrer-Policy', 'same-origin')
        response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' https://maxcdn.bootstrapcdn.com/bootstrap/3.3.7/css/bootstrap.min.css https://use.fontawesome.com/releases/v5.11.2/css/all.css https://fonts.googleapis.com; font-src https://use.fontawesome.com https://fonts.gstatic.com; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
      }
      if (getting && path === '/meshcore/sign-in/') {
        if (review) return await workspacePage(response, sitePath, 'sign-in.html', 200, staging ? origin : undefined)
        return await workspacePage(response, sitePath, 'production-sign-in.html', 200, staging ? origin : undefined)
      }
      if (getting && path.startsWith('/meshcore/ui/')) {
        const file = path.slice('/meshcore/ui/'.length)
        if (!['workshop.css', 'workshop.mjs', review ? 'sign-in.mjs' : 'production-sign-in.mjs', 'forms.mjs', 'project.mjs'].includes(file)) fail(404, 'Page not found.')
        const location = file === 'project.mjs' ? fileURLToPath(new URL('./project.mjs', import.meta.url)) : resolve(web, file)
        return send(response, 200, await readFile(location), types[extname(file)])
      }
      if (!managed) {
        if (!getting && request.method !== 'HEAD') fail(405, 'Method not allowed.')
        if (mountOnly && !['/meshcore', '/meshcore/', '/meshcore/index.html', '/meshcore/overview.css', '/meshcore/menu.mjs'].includes(path)) fail(404, 'Page not found.')
        return await serveSite(request, response, path, sitePath, staging ? origin : undefined)
      }
      if (!getting) verifyMutation(request, origin)
      if (path === api + 'sign-in' && request.method === 'POST' && review) {
        const { username, password } = await json(request, 8192)
        const status = await auth.signIn(request, response, username, password)
        if (status === 204) return send(response, status, '')
        fail(status, status === 429 ? 'Too many attempts. Try again in one minute.' : 'Sign-in failed.')
      }
      if (!review && request.method === 'POST' && [api + 'request-code', api + 'verify-code'].includes(path)) {
        const body = await json(request, 8192)
        const status = path === api + 'request-code'
          ? await auth.requestCode(request, body.email)
          : await auth.verifyCode(request, response, body.email, body.code)
        if (status === 202) return send(response, status, { message: 'If approved, a code has been sent.' })
        if (status === 204) return send(response, status, '')
        fail(status, status === 429 ? 'Too many attempts. Try again later.' : status === 503 ? 'Email delivery is unavailable.' : 'Sign-in failed.')
      }
      const identity = await auth.identify(request)
      const owner = Boolean(identity && identity.id === ownerId)
      const viewer = Boolean(identity && (owner || viewerIds.has(identity.id)))
      if (path === api + 'sign-out' && request.method === 'POST' && identity) {
        await auth.signOut(request, response)
        return send(response, 204, '')
      }
      if (getting && ['/admin', '/admin/', '/meshcore/admin', '/meshcore/admin/', '/meshcore/tracker', '/meshcore/tracker/'].includes(path)) {
        if (publicTracker && ['/meshcore/tracker', '/meshcore/tracker/'].includes(path)) return await workspacePage(response, sitePath, 'workshop.html', 200, staging ? origin : undefined)
        if (!identity) return redirects(response, '/meshcore/sign-in/?return=' + ((/^\/(?:meshcore\/)?admin\/?$/).test(path) ? 'admin' : 'tracker'))
        if ((/^\/(?:meshcore\/)?admin\/?$/).test(path) ? !owner : !viewer) return await workspacePage(response, sitePath, 'forbidden.html', 403, staging ? origin : undefined)
        return await workspacePage(response, sitePath, 'workshop.html', 200, staging ? origin : undefined)
      }
      if (getting && path === api + 'visitor' && (viewer || publicTracker)) {
        return send(response, 200, { ...visitorView((await store.read()).project), ...(publicTracker ? { publicTracker: true } : {}), ...(owner ? { canManage: true } : {}) })
      }
      const mediaMatch = path.match(/^\/meshcore\/api\/media\/([a-f0-9-]{36})\/(thumbnail|display|original)$/)
      if (getting && mediaMatch && (viewer || publicTracker)) {
        const [, id, variant] = mediaMatch
        const photo = (await store.read()).project.photos.find(photo => photo.id === id)
        if (!photo || (!owner && (!photo.approved || photo.removed || variant === 'original'))) fail(404, 'Photo not found.')
        const bytes = (await store.media(id))?.[variant]
        if (!bytes) fail(404, 'Photo not found.')
        if (variant === 'original') attachment(response, 'meshcore-original.' + photo.type.split('/')[1])
        return send(response, 200, bytes, variant === 'original' ? photo.type : 'image/webp')
      }
      if (!identity) fail(401, 'Sign in to continue.')
      if (!owner) fail(403, 'Owner access required.')
      if (getting && path === api + 'source.json' && store.sourceArchive) { attachment(response, 'meshcore-original-source.json'); return send(response, 200, await store.sourceArchive()) }
      if (getting && path === api + 'project') {
        return send(response, 200, { ...await store.read(), sourceArchiveAvailable: typeof store.sourceArchive === 'function' })
      }
      if (getting && path === api + 'history') {
        const history = (await store.audit()).map(({ previous, ...entry }) => entry)
        return send(response, 200, history.reverse().slice(0, 100))
      }
      if (getting && path === api + 'export.csv') {
        const { project } = await store.read()
        attachment(response, 'meshcore-project.csv')
        return send(response, 200, csvExport(project, purchasing(project)), 'text/csv; charset=utf-8')
      }
      if (getting && path === api + 'export.json') {
        const snapshot = await store.read()
        attachment(response, 'meshcore-backup.json')
        return send(response, 200, {
          kind: 'w8fy-meshcore-backup', version: 1, ...snapshot,
          ...(staging ? { environment: 'staging' } : {}),
          audit: await store.audit(), archivedHistory: await store.archivedHistory(), media: await store.exportMedia(),
        })
      }
      if (request.method === 'PATCH' && path === api + 'project') {
        const body = await json(request)
        verifyRevision(body.revision)
        return send(response, 200, await store.change(body.revision, identity.id, body.action, project => editProject(project, body)))
      }
      if (request.method === 'POST' && [api + 'photo', api + 'restore'].includes(path)) {
        if (busyUpload) fail(409, 'Another upload or restore is in progress. Try again shortly.')
        busyUpload = true
        try {
          if (path === api + 'restore') {
            const revision = Number(request.headers['x-meshcore-revision'])
            verifyRevision(revision)
            const body = await json(request, archiveLimit)
            if (staging ? body.environment !== 'staging' : body.environment !== undefined) {
              throw new Invalid('Backup is from a different environment.')
            }
            const archive = await importArchive(body)
            await backupBeforeRestore()
            const snapshot = await store.change(revision, identity.id, 'restore', () => archive.project, archive.images, archive.history)
            return send(response, 200, snapshot)
          }
          const revision = Number(request.headers['x-meshcore-revision'])
          const nodeId = request.headers['x-meshcore-node']
          const category = request.headers['x-meshcore-category']
          verifyRevision(revision)
          if (!nodeIds.includes(nodeId) || !categories.includes(category)) fail(400, 'Choose a valid node and gallery.')
          const id = randomUUID()
          const type = request.headers['content-type']
          const image = await prepareImage(id, await bodyBytes(request, photoLimits.bytes), type)
          const name = basename(decodeURIComponent(request.headers['x-meshcore-filename'] ?? 'picture').replaceAll('\\', '/')).slice(0, 250) || 'picture'
          const photo = {
            id, nodeId, category, name, type, size: image.original.length, caption: '', date: null,
            uploader: identity.id, uploadedAt: new Date().toISOString(), revision: 1, approved: false, removed: false,
          }
          return send(response, 201, await store.change(revision, identity.id, 'photo-upload', project => { project.photos.push(photo) }, [image]))
        } finally { busyUpload = false }
      }
      fail(404, 'Page not found.')
    } catch (error) {
      const status = error.status ?? (error instanceof Conflict ? 409 : error instanceof Invalid || error instanceof URIError ? 400 : 500)
      if (status === 500) console.error(error)
      if (response.headersSent) return response.destroy()
      send(response, status, { error: status === 500 ? 'The workshop could not complete the request.' : error.message })
    }
  })
}
