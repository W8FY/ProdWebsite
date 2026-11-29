import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { workshopServer } from '../server.mjs'
import { previewSessions } from '../session.mjs'
import { openPreviewStore } from '../store.mjs'
import { productionSessions } from '../production-auth.mjs'
import { initializeProduction, openProductionStore } from '../production-data.mjs'

const require = createRequire(new URL('../../swap-shop/package.json', import.meta.url))
const { chromium } = require('playwright')
const sharp = require('sharp')
const bootstrapUrl = 'https://maxcdn.bootstrapcdn.com/bootstrap/3.3.7/css/bootstrap.min.css'
const bootstrapPath = process.env.MESHCORE_BOOTSTRAP_CSS
const bootstrap = bootstrapPath ? await readFile(bootstrapPath) : null
if (bootstrap) {
  assert.equal(createHash('sha384').update(bootstrap).digest('base64'), 'BVYiiSIFeK1dGmJRAkycuHAHRg32OmUcww7on3RYdg4Va+PmSTsz/K68vbdEjh4u')
}
const builtSite = process.env.HUGO_PREVIEW_DIR
if (!builtSite) throw new Error('Set HUGO_PREVIEW_DIR to the Hugo draft build.')

const temp = await mkdtemp(join(tmpdir(), 'meshcore-browser-test-'))
async function availablePort() {
  const reserve = createServer()
  await new Promise((resolve, reject) => reserve.once('error', reject).listen(0, '127.0.0.1', resolve))
  const { port } = reserve.address()
  await new Promise(resolve => reserve.close(resolve))
  return port
}
const port = await availablePort()
const origin = `http://127.0.0.1:${port}`
const store = openPreviewStore(join(temp, 'test.sqlite'))
const password = randomUUID()
const auth = previewSessions([{ id: 'owner', role: 'owner', password }, { id: 'visitor', role: 'viewer', password }])
const server = workshopServer({ store, auth, origin, ownerId: 'owner', viewerIds: new Set(['visitor']), builtSite, review: true })
let browser
try {
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve))
  browser = await chromium.launch({ ...(process.env.MESHCORE_CHROMIUM ? { executablePath: process.env.MESHCORE_CHROMIUM } : {}) })
  const errors = []
  const context = async (options, allowedOrigin = origin) => {
    const ctx = await browser.newContext(options)
    // Exercise only the local pages and the iframe contract in this isolated test.
    await ctx.route(url => url.origin !== allowedOrigin, route => {
      if (bootstrap && route.request().url() === bootstrapUrl) {
        return route.fulfill({ body: bootstrap, contentType: 'text/css', headers: { 'Access-Control-Allow-Origin': '*' } })
      }
      return route.abort()
    })
    return ctx
  }
  const desktop = await context({ viewport: { width: 1366, height: 900 } })
  const page = await desktop.newPage()
  // The existing W8FY home loads jQuery from an external CDN. This test blocks
  // third-party requests and checks script errors only on the MeshCore pages.
  page.on('pageerror', error => {
    if (new URL(page.url()).pathname !== '/') errors.push(error.message)
  })
  page.on('dialog', dialog => dialog.accept())
  await page.goto(origin)
  const topMenu = tab => tab.locator('#navigation .site-nav > li > a')
  const homeMenu = await topMenu(page).allTextContents()
  assert.ok(homeMenu.length > 2)
  const informationUrl = 'https://meshcore-stage.w8fy.org/meshcore/'
  assert.equal(await page.locator('.homepage-hero').getByRole('link', { name: 'Meshcore', exact: true }).getAttribute('href'), informationUrl)
  assert.equal(await page.locator('#navigation').getByRole('link', { name: 'Meshcore', exact: true }).getAttribute('href'), informationUrl)
  await page.goto(origin + '/meshcore/')
  await page.getByRole('heading', { name: 'What is MeshCore?' }).waitFor()
  assert.deepEqual(await topMenu(page).allTextContents(), homeMenu)
  await page.locator('#navigation .links-dropdown > a').click()
  assert.equal(await page.locator('#navigation .links-dropdown > a').getAttribute('aria-expanded'), 'true')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('iframe').getAttribute('src'), 'https://map.fwamesh.net/#/live')
  assert.equal(await page.getByRole('link', { name: 'Open full map' }).getAttribute('target'), '_blank')
  assert.equal(await page.getByRole('link', { name: 'Home', exact: true }).getAttribute('href'), '/')
  const trackerLink = page.locator('#project').getByRole('link', { name: 'Node Build Tracker', exact: true })
  assert.equal(await trackerLink.getAttribute('href'), '/meshcore/tracker/')
  await trackerLink.click()
  await page.getByRole('heading', { name: 'Sign in to the node tracker' }).waitFor()
  await page.goto(origin + '/admin')
  const signIn = async (tab, id) => {
    await tab.getByLabel('Account').fill(id)
    await tab.getByLabel('Password').fill(password)
    await tab.getByRole('button', { name: 'Sign in' }).click()
    await tab.getByRole('heading', { name: 'Node build tracker' }).waitFor()
    await tab.getByRole('heading', { name: 'N01 · Pilot node' }).waitFor()
  }
  await signIn(page, 'owner')
  assert.deepEqual(await topMenu(page).allTextContents(), homeMenu)
  await page.locator('#navigation .links-dropdown > a').click()
  assert.equal(await page.locator('#navigation .links-dropdown > a').getAttribute('aria-expanded'), 'true')
  await page.keyboard.press('Escape')
  await page.getByLabel('Average battery current (mA)').fill('50')
  await page.getByText('48 hours', { exact: true }).waitFor()
  await page.getByText('2 days · battery only', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Save measurements' }).click()
  await page.locator('#status').filter({ hasText: /Saved/ }).waitFor()
  await page.reload()
  await page.getByText('48 hours', { exact: true }).waitFor()
  await page.getByRole('button', { name: /N02/ }).click()
  assert.equal(await page.getByLabel('Average battery current (mA)').inputValue(), '')
  await page.getByRole('button', { name: /N01/ }).click()
  await page.getByRole('button', { name: 'Parts & purchasing' }).click()
  await page.getByLabel('Usable initial stock').fill('0')
  await page.getByLabel('Unit price (USD)').fill('12.50')
  await page.getByText(/Line \$75\.00/).waitFor()
  await page.getByRole('button', { name: 'Save part' }).click()
  await page.locator('#status').filter({ hasText: /Saved/ }).waitFor()
  await page.getByRole('button', { name: 'Photos', exact: true }).click()
  const buffer = await sharp({ create: { width: 32, height: 32, channels: 3, background: 'blue' } }).png().toBuffer()
  const file = { name: 'build.png', mimeType: 'image/png', buffer }
  await page.getByLabel('Add build pictures').setInputFiles(file)
  await page.locator('#status').filter({ hasText: '1 picture added.' }).waitFor()
  await page.getByLabel('Caption', { exact: true }).fill('Bench test')
  await page.getByLabel('Photo date (optional)').fill('2026-11-27')
  await page.getByRole('button', { name: 'Save caption and date' }).click()
  await page.locator('#status').filter({ hasText: /Saved/ }).waitFor()
  await page.getByRole('button', { name: 'Enlarge Bench test' }).click()
  await page.getByRole('dialog').getByText('Bench test · 2026-11-27').waitFor()
  await page.getByRole('button', { name: 'Close photo' }).click()
  await page.getByRole('button', { name: 'Approve picture' }).click()
  await page.locator('#status').filter({ hasText: /Saved/ }).waitFor()
  await page.getByLabel('Add placement pictures').setInputFiles({ ...file, name: 'placement.png' })
  await page.locator('#status').filter({ hasText: '1 picture added.' }).waitFor()
  await page.getByRole('button', { name: /N02/ }).click()
  assert.equal(await page.getByRole('button', { name: /Enlarge/ }).count(), 0)
  await page.getByRole('button', { name: /N01/ }).click()
  assert.equal(await page.getByRole('button', { name: /Enlarge/ }).count(), 2)

  const phone = await context({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  const mobile = await phone.newPage()
  mobile.on('pageerror', error => errors.push(error.message))
  await mobile.goto(origin + '/meshcore/')
  if (bootstrap) assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth), 390)
  assert.equal(Math.round((await mobile.locator('iframe').boundingBox()).height), 480)
  await mobile.locator('#project').getByRole('link', { name: 'Node Build Tracker', exact: true }).click()
  await signIn(mobile, 'visitor')
  assert.deepEqual(await topMenu(mobile).allTextContents(), homeMenu)
  if (bootstrap) assert.equal(await mobile.locator('#navigation').isHidden(), true)
  await mobile.locator('.site-header-main .navbar-toggle').click()
  assert.equal(await mobile.locator('.site-header-main .navbar-toggle').getAttribute('aria-expanded'), 'true')
  if (bootstrap) assert.equal(await mobile.locator('#navigation').isVisible(), true)
  await mobile.locator('.site-header-main .navbar-toggle').click()
  await mobile.getByRole('button', { name: 'Photos', exact: true }).click()
  await mobile.getByRole('button', { name: 'Enlarge Bench test' }).waitFor()
  assert.equal(await mobile.getByRole('button', { name: /Enlarge/ }).count(), 1)
  assert.equal(await mobile.locator('input').count(), 0)
  if (bootstrap) assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth), 390)
  assert.equal(await mobile.getByRole('link', { name: 'JSON backup' }).count(), 0)
  const denied = await mobile.goto(origin + '/admin')
  assert.equal(denied.status(), 403)

  const mobileOwner = await context({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const ownerPhone = await mobileOwner.newPage()
  await ownerPhone.goto(origin + '/admin')
  await signIn(ownerPhone, 'owner')
  await ownerPhone.getByText('48 hours', { exact: true }).waitFor()
  await ownerPhone.getByRole('button', { name: 'Parts & purchasing' }).click()
  if (bootstrap) assert.equal(await ownerPhone.evaluate(() => document.documentElement.scrollWidth), 390)
  await ownerPhone.getByRole('button', { name: 'Photos', exact: true }).click()
  await ownerPhone.getByLabel('Add build pictures').setInputFiles([file, { ...file, name: 'extra.png' }])
  await ownerPhone.locator('#status').filter({ hasText: '2 pictures added.' }).waitFor()
  await ownerPhone.getByRole('button', { name: 'Sign out' }).click()
  await ownerPhone.getByRole('heading', { name: 'Sign in to the node tracker' }).waitFor()

  await page.reload()
  await page.getByRole('button', { name: 'Photos', exact: true }).click()
  const approvedCard = page.getByRole('article').filter({ has: page.getByRole('button', { name: 'Enlarge Bench test' }) })
  await approvedCard.getByRole('button', { name: 'Remove picture' }).click()
  await page.locator('#status').filter({ hasText: /Saved/ }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Enlarge Bench test' }).count(), 0)
  await page.getByText('Recoverable pictures', { exact: true }).click()
  await page.getByRole('button', { name: 'Recover picture' }).click()
  await page.locator('#status').filter({ hasText: /Saved/ }).waitFor()
  await page.getByRole('button', { name: 'Enlarge Bench test' }).waitFor()
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('link', { name: 'JSON backup' }).click()
  const download = await downloadPromise
  const downloaded = JSON.parse(await readFile(await download.path(), 'utf8'))
  assert.equal(downloaded.project.photos[0].caption, 'Bench test')
  assert.equal(downloaded.media.length, 4)
  assert.deepEqual(errors, [])
  console.log('Passed desktop and 390 px touch browser workflows, navigation, calculations, photo uploads and approval, and export.')

  const originalPath = process.env.MESHCORE_TEST_ORIGINAL
  if (originalPath) {
    const original = await readFile(originalPath)
    const dbPath = join(temp, 'production-test.sqlite')
    const owner = 'ka8zge@w8fy.org'
    const testPort = await availablePort()
    const testOrigin = `http://127.0.0.1:${testPort}`
    const deliveries = []
    await initializeProduction(dbPath, originalPath, createHash('sha256').update(original).digest('hex'))
    const project = openProductionStore(dbPath)
    const ownerAuth = productionSessions({
      dbPath, ownerEmail: owner, key: randomBytes(32).toString('hex'),
      deliver: async message => { deliveries.push(message) },
    })
    const testServer = workshopServer({
      store: project, auth: ownerAuth, ownerId: 'owner:' + owner, viewerIds: new Set(), origin: testOrigin, builtSite,
    })
    try {
      await new Promise((resolve, reject) => testServer.once('error', reject).listen(testPort, '127.0.0.1', resolve))
      const productionContext = await context({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, testOrigin)
      const app = await productionContext.newPage()
      app.on('pageerror', error => errors.push(error.message))
      await app.goto(testOrigin + '/meshcore/tracker/')
      await app.getByLabel('Email address').fill('visitor@example.invalid')
      await app.getByRole('button', { name: 'Send sign-in code' }).click()
      await app.getByLabel('Sign-in code').waitFor()
      assert.equal(deliveries.length, 0)
      await app.getByLabel('Email address').fill(owner)
      await app.getByRole('button', { name: 'Send sign-in code' }).click()
      await app.locator('#status').filter({ hasText: 'If this is the approved owner address' }).waitFor()
      assert.equal(deliveries.length, 1)
      assert.equal(deliveries[0].to, owner)
      await app.getByLabel('Sign-in code').fill(deliveries[0].code)
      await app.getByRole('button', { name: 'Sign in', exact: true }).click()
      await app.getByRole('link', { name: 'Owner workshop' }).click()
      await app.getByRole('heading', { name: 'N01 · Pilot node' }).waitFor()
      await app.getByRole('button', { name: 'Access & history' }).click()
      const downloadPromise = app.waitForEvent('download')
      await app.getByRole('link', { name: 'Download original source archive' }).click()
      const source = await downloadPromise
      assert.deepEqual(await readFile(await source.path()), original)
      await app.getByRole('button', { name: 'Sign out' }).click()
      await app.getByRole('heading', { name: 'Sign in to MeshCore' }).waitFor()
      assert.deepEqual(errors, [])
      console.log('Passed touch-browser owner email-code sign-in, owner navigation, original archive download and logout with mocked mail.')
    } finally {
      if (testServer.listening) {
        const closed = new Promise(resolve => testServer.close(resolve))
        testServer.closeAllConnections()
        await closed
      }
      ownerAuth.close()
      project.close()
    }
  }
} finally {
  await browser?.close()
  if (server.listening) {
    const closed = new Promise(resolve => server.close(resolve))
    server.closeAllConnections()
    await closed
  }
  store.close()
  await rm(temp, { recursive: true, force: true })
}
