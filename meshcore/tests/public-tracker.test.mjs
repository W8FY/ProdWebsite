import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { openPreviewStore } from '../store.mjs'
import { workshopServer } from '../server.mjs'
import { editProject } from '../records.mjs'
import { productionConfig } from '../production.mjs'

test('public viewing is explicitly enabled and defaults to private', () => {
  const env = { MESHCORE_AUTH_KEY: 'a'.repeat(64), MESHCORE_DB: join(tmpdir(), 'db.sqlite'),
    MESHCORE_BUILT_SITE: join(tmpdir(), 'hugo'), SMTP_HOST: 'mail.example.test', SMTP_PORT: '465',
    SMTP_USER: 'owner@example.test', SMTP_PASS: 'test-only', SMTP_FROM: 'owner@example.test' }
  assert.equal(productionConfig(env).publicTracker, false)
  assert.equal(productionConfig({ ...env, MESHCORE_PUBLIC_TRACKER: 'true' }).publicTracker, true)
  assert.equal(productionConfig({ ...env, MESHCORE_PUBLIC_TRACKER: 'false' }).publicTracker, false)
})

for (const publicTracker of [false, true]) test(`public tracker enabled=${publicTracker}: viewing and editing boundaries`, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'meshcore-public-test-'))
  const builtSite = join(folder, 'site')
  await mkdir(builtSite)
  await writeFile(join(builtSite, '_meshcore-shell.html'), '<nav>W8FY</nav><template id="meshcore-workspace"></template>')
  const store = openPreviewStore(join(folder, 'test.sqlite'))
  const photoId = randomUUID(), privatePhotoId = randomUUID()
  store.change(store.read().revision, 'owner', 'fixture', project => {
    Object.assign(project.nodes.N01, { approveStatus: true, approveRuntime: true,
      site: 'PRIVATE LOCATION', notes: 'PRIVATE NOTES', serial: 'PRIVATE SERIAL', averageMa: 50, usable: 80 })
    project.nodes.N01.checks[0] = true
    for (const [id, approved] of [[photoId, true], [privatePhotoId, false]]) project.photos.push({
      id, nodeId: 'N01', category: 'build', name: 'private-original-name.png', type: 'image/png', size: 3,
      caption: 'Approved build picture', date: null, uploader: 'PRIVATE UPLOADER', uploadedAt: new Date().toISOString(),
      revision: 1, approved, removed: false,
    })
  })
  const auth = { identify: request => request.headers.cookie === 'owner=yes' ? { id: 'owner' } : null,
    signOut: async () => {} }
  let origin
  const server = workshopServer({ store: { read: () => store.read(), media: () => ({ thumbnail: Buffer.from('thumb'), display: Buffer.from('display'), original: Buffer.from('original') }) },
    auth, ownerId: 'owner', viewerIds: new Set(), origin: 'http://public.test', builtSite, publicTracker })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  origin = 'http://127.0.0.1:' + server.address().port
  t.after(async () => {
    server.closeAllConnections()
    await new Promise(done => server.close(done))
    store.close()
    await rm(folder, { recursive: true, force: true })
  })
  // http.request allows the expected Host independently of the loopback listener.
  const { request } = await import('node:http')
  const get = (path, { method = 'GET', cookie, body } = {}) => new Promise((done, fail) => {
    const req = request(origin + path, { method, headers: { Host: 'public.test', Origin: 'http://public.test',
      'X-MeshCore-Request': '1', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) } }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => done({ status: res.statusCode, body: Buffer.concat(chunks).toString(), headers: res.headers }))
    })
    req.on('error', fail)
    req.end(body)
  })
  assert.equal((await get('/meshcore/tracker/')).status, publicTracker ? 200 : 303)
  assert.equal((await get('/meshcore/admin')).status, 303)
  assert.equal((await get('/meshcore/admin', { cookie: 'owner=yes' })).status, 200)
  const response = await get('/meshcore/api/visitor')
  assert.equal(response.status, publicTracker ? 200 : 401)
  if (publicTracker) {
    const view = JSON.parse(response.body)
    assert.equal(view.publicTracker, true)
    assert.equal(view.canManage, undefined)
    assert.equal(view.nodes[0].status, store.read().project.nodes.N01.status)
    assert.deepEqual(view.nodes[0].progress, { completed: 1, total: store.read().project.nodes.N01.checks.length })
    assert.equal(view.nodes[0].runtime.hours, 48)
    assert.equal(view.nodes[0].photos.length, 1)
    assert.equal(view.nodes[1].status, undefined)
    for (const text of ['PRIVATE', 'private-original-name', 'parts', 'orders', 'history']) assert.ok(!response.body.includes(text))
    assert.match(response.headers['cache-control'], /no-store/)
    assert.equal(JSON.parse((await get('/meshcore/api/visitor', { cookie: 'owner=yes' })).body).canManage, true)
  }
  for (const path of ['project', 'history', 'source.json', 'export.json', 'export.csv']) assert.equal((await get('/meshcore/api/' + path)).status, 401)
  for (const [path, method] of [['project', 'PATCH'], ['photo', 'POST'], ['restore', 'POST']]) {
    assert.equal((await get('/meshcore/api/' + path, { method, body: '{}' })).status, 401)
  }
  assert.equal((await get(`/meshcore/api/media/${photoId}/display`)).status, publicTracker ? 200 : 401)
  assert.equal((await get(`/meshcore/api/media/${photoId}/original`)).status, publicTracker ? 404 : 401)
  assert.equal((await get(`/meshcore/api/media/${privatePhotoId}/thumbnail`)).status, publicTracker ? 404 : 401)
  assert.equal((await get(`/meshcore/api/media/${photoId}/original`, { cookie: 'owner=yes' })).status, 200)
  const edited = structuredClone(store.read().project)
  const checks = [...edited.nodes.N01.checks]
  checks[1] = true
  editProject(edited, { action: 'node', id: 'N01', values: { checks } })
  assert.equal(edited.nodes.N01.approveStatus, false)
})
