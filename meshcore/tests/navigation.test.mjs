import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { clubNavigationHtml, workshopServer } from '../server.mjs'
import { seed } from '../project.mjs'

const origin = 'https://meshcore-stage.w8fy.org'
test('staging club destinations become absolute while project links and controls remain local', () => {
  const html = `<a class="logo" href="/">Club</a><a href='/meeting-info/'>Meetings</a>
    <a href="${origin}/app/?x=1&amp;y=2#join">Join</a><a href="contact">Contact</a>
    <a href="/meshcore/">Project</a><a href="/meshcore/tracker/">Tracker</a>
    <a href="/meshcore/admin">Owner</a><a href="/meshcore/api/export.json">Backup</a>
    <a href="#" class="dropdown-toggle">Menu</a><a href="#about">About</a>
    <a href="?view=build">View</a><a href="mailto:info@w8fy.org">Email</a>
    <a href="https://map.fwamesh.net/">Map</a><a href="//example.org/">External</a>
    <img src="/img/logo.png"><script src="/meshcore/menu.mjs"></script>
    <form action="/meshcore/api/request-code"></form><a data-href="/keep" href="/hamfest/">Hamfest</a>`
  const result = clubNavigationHtml(html, origin)
  assert.ok(result.includes('href="https://w8fy.org/"'))
  assert.ok(result.includes("href='https://w8fy.org/meeting-info/'"))
  assert.ok(result.includes('href="https://w8fy.org/app/?x=1&amp;y=2#join"'))
  assert.ok(result.includes('href="https://w8fy.org/contact"'))
  assert.ok(result.includes('data-href="/keep" href="https://w8fy.org/hamfest/"'))
  for (const path of ['/meshcore/', '/meshcore/tracker/', '/meshcore/admin', '/meshcore/api/export.json', '#', '#about', '?view=build', 'mailto:info@w8fy.org', 'https://map.fwamesh.net/', '//example.org/']) {
    assert.ok(result.includes(`href="${path}"`), path)
  }
  assert.ok(result.includes('<img src="/img/logo.png">'))
  assert.ok(result.includes('<form action="/meshcore/api/request-code">'))
  assert.equal(clubNavigationHtml(html), html)
})

test('staging overview, sign-in and public tracker render corrected links without changing access rules', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'meshcore-navigation-'))
  await mkdir(join(folder, 'meshcore'))
  const navigation = '<a href="/">Home</a><a href="/meeting-info/">Meetings</a><a href="/meshcore/tracker/">Tracker</a>'
  await writeFile(join(folder, 'meshcore/index.html'), navigation + '<a href="#about">About</a>')
  await writeFile(join(folder, '_meshcore-shell.html'), navigation + '<template id="meshcore-workspace"></template>')
  const server = workshopServer({ store: { read: () => ({ project: seed(), revision: 1 }) },
    auth: { identify: () => null }, ownerId: 'owner', viewerIds: new Set(),
    origin: 'http://127.0.0.1', builtSite: folder, staging: true, publicTracker: true })
  // Reserve the final origin before constructing the Host header on requests.
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(async () => {
    server.closeAllConnections()
    await new Promise(done => server.close(done))
    await rm(folder, { recursive: true, force: true })
  })
  const { request } = await import('node:http')
  const get = (path, method = 'GET') => new Promise((done, fail) => {
    const req = request({ hostname: '127.0.0.1', port: server.address().port, path, method, headers: { Host: '127.0.0.1' } }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => done({ status: res.statusCode, body: Buffer.concat(chunks).toString(), headers: res.headers }))
    })
    req.on('error', fail); req.end()
  })
  for (const path of ['/meshcore/', '/meshcore/sign-in/', '/meshcore/tracker/']) {
    const res = await get(path)
    assert.equal(res.status, 200)
    assert.ok(res.body.includes('href="https://w8fy.org/meeting-info/"'))
    assert.ok(res.body.includes('href="/meshcore/tracker/"'))
  }
  const head = await get('/meshcore/', 'HEAD')
  assert.equal(head.body, '')
  assert.equal(Number(head.headers['content-length']), Buffer.byteLength((await get('/meshcore/')).body))
  assert.equal((await get('/meshcore/admin')).status, 303)
  assert.equal((await get('/meshcore/api/project')).status, 401)
})
