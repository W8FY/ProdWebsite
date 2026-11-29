import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { DatabaseSync, backup } from 'node:sqlite'
import { test } from 'node:test'
import { battery, nodeIds, purchasing, runtime, seed, validateProject } from '../project.mjs'
import { workshopServer } from '../server.mjs'
import { previewSessions } from '../session.mjs'
import { openPreviewStore } from '../store.mjs'

const require = createRequire(new URL('../../swap-shop/package.json', import.meta.url))
const sharp = require('sharp')

test('handoff seed, fixed battery, runtime and solar estimates', () => {
  const initial = validateProject(seed())
  assert.deepEqual(Object.keys(initial.nodes), nodeIds)
  assert.deepEqual(initial.battery, battery)
  assert.equal(initial.parts.P03.allocations.N06, 1)
  assert.equal(purchasing(initial).lines.find(part => part.id === 'P03').required, 6)
  const cable = initial.parts.P11
  for (const key of ['pinCount', 'length', 'priceCents']) assert.equal(cable[key], null)
  for (const qty of Object.values(cable.allocations)) assert.equal(qty, null)
  assert.ok(purchasing(initial).lines.every(part => !['P04', 'P05', 'P06'].includes(part.id)))
  assert.equal(runtime(initial.nodes.N01).hours, null)
  assert.equal(runtime({ averageMa: 0, usable: 80 }).hours, null)
  assert.equal(runtime({ averageMa: 50, usable: 101 }).hours, null)
  const power = runtime({ averageMa: 50, usable: 80, panelW: 5, sunHours: 2, efficiency: 50 })
  assert.equal(power.hours, 48)
  assert.equal(power.days, 2)
  assert.ok(Math.abs(power.load - 4.44) < 0.00001)
  assert.equal(power.solar, 5)
  assert.ok(power.rechargeDays > 0)
  assert.equal(runtime({ averageMa: 50, usable: 80 }).rechargeDays, null)
})

test('purchasing handles allocations, receipts, fees, quotes and paid invoices', () => {
  const project = seed()
  for (const part of Object.values(project.parts)) if (part.id !== 'P03') part.selected = false
  const part = project.parts.P03
  Object.assign(part, { initialStock: 2, spares: 1 })
  assert.equal(purchasing(project).grand, null)
  part.priceCents = 1000
  project.orders.push({ id: randomUUID(), date: '2026-11-27', reference: 'PO', evidence: null,
    shippingCents: 500, taxCents: 100, lines: [{ partId: 'P03', qty: 3, received: 2, priceCents: 1000 }],
    payments: [{ reference: 'INV', date: '2026-11-27', cents: 1500 }],
  })
  validateProject(project)
  assert.deepEqual(purchasing(project).lines.find(item => item.id === 'P03'), {
    id: 'P03', selected: true, required: 7, buy: 5, ordered: 3, received: 2, remaining: 2, estimate: 5000,
  })
  assert.equal(purchasing(project).grand, 5600)
  assert.equal(purchasing(project).perNode, 5600 / 6)
  assert.equal(purchasing(project).actual, 1500)
  assert.equal(purchasing(project).outstanding, 2100)
  project.parts.P03.priceCents = 1200
  assert.equal(purchasing(project).grand, 6600)
  assert.equal(purchasing(project).outstanding, 2100)
  project.orders[0].taxCents = null
  assert.equal(purchasing(project).grand, null)
  assert.equal(purchasing(project).outstanding, null)
})

async function getPort() {
  const reservation = createServer()
  await new Promise((resolve, reject) => reservation.once('error', reject).listen(0, '127.0.0.1', resolve))
  const { port } = reservation.address()
  await new Promise(resolve => reservation.close(resolve))
  return port
}
test('protected routes, revisioned persistence, media isolation and backup restore', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'meshcore-test-'))
  let store
  let server
  t.after(async () => {
    if (server?.listening) {
      const closed = new Promise(resolve => server.close(resolve))
      server.closeAllConnections()
      await closed
    }
    store?.close()
    await rm(folder, { recursive: true, force: true })
  })
  const built = join(folder, 'site')
  await mkdir(built)
  await writeFile(join(built, 'index.html'), '<h1>W8FY</h1>')
  await writeFile(join(built, '_meshcore-shell.html'), '<nav>W8FY Menu</nav><template id="meshcore-workspace"></template>')
  const dbPath = join(folder, 'fixture.sqlite')
  const backupPath = join(folder, 'pre-restore.sqlite')
  store = openPreviewStore(dbPath)
  const port = await getPort()
  const origin = `http://127.0.0.1:${port}`
  const password = randomUUID()
  const accounts = [
    { id: 'owner', role: 'owner', password }, { id: 'visitor', role: 'viewer', password },
    { id: 'unlisted', role: 'owner', password },
  ]
  let time = Date.now()
  const auth = previewSessions(accounts, { ttl: 30_000, now: () => time })
  server = workshopServer({ store, auth, origin, ownerId: 'owner', viewerIds: new Set(['visitor']), builtSite: built, review: true,
    backupBeforeRestore: async () => {
      const reader = new DatabaseSync(dbPath, { readOnly: true })
      try { await backup(reader, backupPath) } finally { reader.close() }
    },
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve))
  const api = '/meshcore/api/'
  const request = (route, { method = 'GET', cookie, body, headers = {}, goodOrigin = true } = {}) => fetch(origin + route, {
    method, body, redirect: 'manual',
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(method === 'GET' ? {} : { Origin: goodOrigin ? origin : 'https://other.example', 'X-MeshCore-Request': '1' }),
      ...headers,
    },
  })
  const send = (route, body, options) => request(route, {
    method: 'POST', body: JSON.stringify(body), ...options,
    headers: { 'Content-Type': 'application/json', ...options?.headers },
  })
  const login = async (username, key = password, expected = 204) => {
    const response = await send(api + 'sign-in', { username, password: key })
    assert.equal(response.status, expected)
    const header = response.headers.get('set-cookie')
    if (expected !== 204) return assert.equal(header, null)
    assert.match(header, /HttpOnly; SameSite=Strict/)
    return header.split(';')[0]
  }
  const get = (path, cookie) => request(api + path, { cookie })
  const patch = (body, cookie, overrides) => send(api + 'project', body, { method: 'PATCH', cookie, ...overrides })

  assert.equal((await request('/')).status, 200)
  assert.equal((await request('/_meshcore-shell.html')).status, 404)
  for (const path of ['/admin', '/admin/', '/meshcore/tracker/']) assert.equal((await request(path)).status, 303)
  assert.equal((await get('project')).status, 401)
  await login('owner', 'incorrect', 401)
  const owner = await login('owner')
  const visitor = await login('visitor')
  const unlisted = await login('unlisted')
  const admin = await request('/admin', { cookie: owner })
  assert.equal(admin.status, 200)
  assert.match(await admin.text(), /W8FY Menu[\s\S]*meshcore-workshop/)
  assert.equal((await request('/admin', { cookie: visitor })).status, 403)
  assert.equal((await request('/admin', { cookie: unlisted })).status, 403)
  assert.equal((await request('/meshcore/tracker/', { cookie: visitor })).status, 200)
  assert.equal((await request('/meshcore/tracker/', { cookie: unlisted })).status, 403)
  for (const [cookie, code] of [[undefined, 401], [visitor, 403], [unlisted, 403]]) {
    for (const path of ['project', 'history', 'export.csv', 'export.json']) assert.equal((await get(path, cookie)).status, code)
    for (const path of ['photo', 'restore']) assert.equal((await send(api + path, {}, { cookie })).status, code)
    for (const action of ['node', 'part', 'photo-remove', 'approval']) assert.equal((await patch({ action }, cookie)).status, code)
  }
  assert.equal((await patch({}, owner, { goodOrigin: false })).status, 403)
  const initial = await (await get('project', owner)).json()
  assert.equal(initial.revision, 1)
  assert.equal((await patch({ revision: 1, action: 'node', id: 'N01', values: { averageMa: 0 } }, owner)).status, 400)
  assert.equal((await patch({ revision: 1, action: 'node', id: 'N01', values: { usable: -2 } }, owner)).status, 400)
  assert.equal((await patch({ revision: 1, action: 'node', id: 'N01', values: { capacityMah: 4000 } }, owner)).status, 400)
  assert.equal((await patch({ revision: 1, action: 'node', id: 'N01', values: { status: 'Deployed' } }, owner)).status, 400)
  assert.equal((await patch({ revision: 1, action: 'part', id: 'P04', values: { selected: true } }, owner)).status, 400)
  let revision = 1
  const change = async (action, id, values, nodeId) => {
    const result = await patch({ revision, action, id, values, nodeId }, owner)
    const payload = await result.json()
    assert.equal(result.status, 200, payload.error)
    revision = payload.revision
    return payload
  }
  const record = await change('node', 'N01', { averageMa: 50, usable: 80, site: 'private site', serial: 'private serial' })
  assert.deepEqual(record.project.nodes.N02, initial.project.nodes.N02)
  assert.equal((await patch({ revision: 1, action: 'node', id: 'N01', values: { averageMa: 75 } }, owner)).status, 409)
  await change('approval', 'N01', { approveStatus: true, approveRuntime: true })
  const current = await (await get('visitor', visitor)).json()
  assert.equal(current.nodes[0].runtime.hours, 48)
  assert.equal(current.nodes[0].runtime.days, 2)
  assert.equal(current.nodes[1].status, undefined)
  assert.doesNotMatch(JSON.stringify(current), /private site|private serial|priceCents|orders|operator/)
  const anotherDevice = await login('owner')
  assert.equal((await (await get('project', anotherDevice)).json()).project.nodes.N01.averageMa, 50)
  await change('node', 'N01', { averageMa: 55 })
  assert.equal((await (await get('visitor', visitor)).json()).nodes[0].runtime, undefined)
  const service = await change('maintenance', null, {
    name: 'Check enclosure', date: '2026-11-27', operator: 'Owner', evidence: 'Fixture inspection', nextDue: null,
  }, 'N01')
  assert.equal(service.project.nodes.N01.maintenance.length, 1)
  assert.equal(service.project.nodes.N02.maintenance.length, 0)

  const image = sharp({ create: { width: 30, height: 25, channels: 3, background: 'teal' } })
  const jpeg = await image.clone().withExif({ IFD0: { ImageDescription: 'private original metadata' } }).jpeg().toBuffer()
  const png = await image.clone().png().toBuffer()
  const webp = await image.clone().webp().toBuffer()
  const upload = (kind, bytes, type, nodeId = 'N01') => request(api + 'photo', {
    method: 'POST', cookie: owner, body: bytes, headers: { 'Content-Type': type, 'X-MeshCore-Revision': String(revision),
      'X-MeshCore-Node': nodeId, 'X-MeshCore-Category': kind, 'X-MeshCore-Filename': 'sample',
    },
  })
  assert.equal((await upload('build', 'spoofed image', 'image/jpeg')).status, 400)
  assert.equal((await upload('build', jpeg, 'image/png')).status, 400)
  assert.equal((await upload('build', jpeg.subarray(0, jpeg.length - 32), 'image/jpeg')).status, 400)
  assert.equal((await upload('build', Buffer.alloc(5 * 1024 * 1024 + 1), 'image/jpeg')).status, 413)
  assert.equal((await upload('build', jpeg, 'image/jpeg', 'N07')).status, 400)
  for (const [category, bytes, type] of [['build', jpeg, 'image/jpeg'], ['placement', png, 'image/png'], ['placement', webp, 'image/webp']]) {
    const result = await upload(category, bytes, type)
    const payload = await result.json()
    assert.equal(result.status, 201, payload.error)
    revision = payload.revision
  }
  const data = await (await get('project', anotherDevice)).json()
  assert.equal(data.project.photos.length, 3)
  const build = data.project.photos.find(photo => photo.category === 'build')
  const media = (variant, cookie) => get('media/' + build.id + '/' + variant, cookie)
  assert.equal((await media('thumbnail')).status, 401)
  assert.equal((await media('thumbnail', visitor)).status, 404)
  assert.equal((await media('thumbnail', anotherDevice)).status, 200)
  assert.equal((await patch({ revision, action: 'photo-remove', id: build.id, nodeId: 'N02' }, owner)).status, 400)
  await change('photo', build.id, { caption: 'Bench test', date: '2026-11-27' }, 'N01')
  await change('photo-approval', build.id, { approved: true }, 'N01')
  const approved = await (await get('visitor', visitor)).json()
  assert.equal(approved.nodes[0].photos.length, 1)
  assert.deepEqual(approved.nodes[0].photos[0], {
    id: build.id, category: 'build', caption: 'Bench test', date: '2026-11-27', revision: 3,
  })
  assert.deepEqual(approved.nodes[1].photos, [])
  assert.equal((await media('original', visitor)).status, 404)
  const display = await media('display', visitor)
  assert.equal(display.status, 200)
  assert.equal((await sharp(Buffer.from(await display.arrayBuffer())).metadata()).exif, undefined)
  assert.deepEqual(Buffer.from(await (await media('original', owner)).arrayBuffer()), jpeg)
  await change('photo', build.id, { caption: 'Private updated caption', date: null }, 'N01')
  assert.equal((await media('display', visitor)).status, 404)
  await change('photo-remove', build.id, undefined, 'N01')
  await change('photo-recover', build.id, undefined, 'N01')

  const csv = await (await get('export.csv', owner)).text()
  assert.match(csv, /private site/)
  const exportResponse = await get('export.json', owner)
  assert.equal(exportResponse.status, 200)
  assert.match(exportResponse.headers.get('content-disposition'), /attachment/)
  const exported = await exportResponse.json()
  assert.equal(exported.media.length, 3)
  assert.equal(exported.audit[0].previous.nodes.N01.averageMa, null)
  const restore = payload => send(api + 'restore', payload, { cookie: owner, headers: { 'X-MeshCore-Revision': String(revision) } })
  const incompatible = structuredClone(exported)
  incompatible.project.battery.capacityMah = 5000
  assert.equal((await restore(incompatible)).status, 400)
  const incomplete = structuredClone(exported)
  incomplete.media.pop()
  assert.equal((await restore(incomplete)).status, 400)
  await change('node', 'N01', { averageMa: 100 })
  const restored = await restore(exported)
  const payload = await restored.json()
  assert.equal(restored.status, 200, payload.error)
  assert.equal(payload.project.nodes.N01.averageMa, 55)
  assert.equal(payload.project.nodes.N01.approveStatus, false)
  assert.ok((await stat(backupPath)).size > 0)
  const preRestore = new DatabaseSync(backupPath, { readOnly: true })
  assert.equal(JSON.parse(preRestore.prepare('SELECT body FROM project').get().body).nodes.N01.averageMa, 100)
  preRestore.close()
  const reopened = openPreviewStore(dbPath)
  try {
    assert.equal(reopened.read().project.photos.length, 3)
    assert.deepEqual(Buffer.from(reopened.media(build.id).original), jpeg)
    assert.equal(reopened.audit().at(-1).action, 'restore')
  } finally { reopened.close() }

  assert.equal((await request(api + 'sign-out', { method: 'POST', cookie: owner })).status, 204)
  assert.equal((await get('project', owner)).status, 401)
  time += 31_000
  assert.equal((await get('project', anotherDevice)).status, 401)
  assert.equal((await request('/meshcore/tracker/', { cookie: visitor })).status, 303)
})
