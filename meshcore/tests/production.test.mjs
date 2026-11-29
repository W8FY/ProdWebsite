import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp,mkdir,readFile,writeFile,rm,readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { productionSessions } from '../production-auth.mjs'
import { initializeProduction,initializeStaging,openProductionStore,backupProduction,validateOriginal,privatePath } from '../production-data.mjs'
import { productionConfig } from '../production.mjs'
import { workshopServer } from '../server.mjs'
import { request as httpRequest } from 'node:http'

const owner='ka8zge@w8fy.org',key='a'.repeat(64)
const originalPath=process.env.MESHCORE_TEST_ORIGINAL
const original=originalPath?await readFile(originalPath):null
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const require = createRequire(new URL('../../swap-shop/package.json', import.meta.url))
const sharp = require('sharp')
const req=(cookie='')=>({headers:{cookie},socket:{remoteAddress:'127.0.0.1'}})
function response(){return{headers:{},setHeader(k,v){this.headers[k]=v}}}
async function fixture(t){
 const folder=await mkdtemp(join(tmpdir(),'meshcore-production-test-'))
 const cleanup=[]
 t.after(async()=>{for(const close of cleanup.reverse())await close();await rm(folder,{recursive:true,force:true})})
 const dbPath=join(folder,'project.sqlite')
 await initializeProduction(dbPath,originalPath,sha(original))
 return{folder,dbPath,cleanup}
}
test('production refuses insecure origins, a different owner, and missing configuration',()=>{
 assert.throws(()=>productionConfig({MESHCORE_ORIGIN:'http://w8fy.org'}),/HTTPS/)
 assert.throws(()=>productionConfig({MESHCORE_OWNER_EMAIL:'freelsdr@gmail.com'}),/approved sole owner/)
 assert.throws(()=>productionConfig({}),/AUTH_KEY/)
 assert.throws(()=>productionConfig({MESHCORE_MODE:'staging',MESHCORE_ORIGIN:'https://www.w8fy.org'}),/separate HTTPS hostname/)
})
test('staging uses a synthetic database that production cannot open', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'meshcore-hosted-staging-test-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const path = join(folder, 'staging.sqlite')
  const staging = { staging: true }
  assert.deepEqual(await initializeStaging(path), { mode: 'staging', nodes: 6 })
  await assert.rejects(initializeStaging(path), /EEXIST/)
  assert.throws(() => openProductionStore(path), /does not match/)
  const store = openProductionStore(path, staging)
  try {
    const { project, revision } = store.read()
    assert.equal(Object.keys(project.nodes).length, 6)
    assert.equal(project.battery.capacityMah, 3000)
    assert.equal(project.photos.length, 0)
    assert.equal(store.sourceArchive, undefined)
    store.change(revision, 'test', 'staging-note', draft => { draft.nodes.N01.notes = 'Synthetic staging test' })
  } finally { store.close() }
  const backup = await backupProduction(path, join(folder, 'backups'), staging)
  assert.throws(() => openProductionStore(backup), /does not match/)
  const restored = openProductionStore(backup, staging)
  try {
    assert.equal(restored.read().project.nodes.N01.notes, 'Synthetic staging test')
    assert.equal(restored.audit().at(-1).action, 'staging-note')
  } finally { restored.close() }
})
test('legacy archive and initialized database round-trip without overwriting existing data',{skip:!original},async t=>{
 const{folder,dbPath}=await fixture(t)
 let store=openProductionStore(dbPath)
 assert.throws(() => openProductionStore(dbPath, { staging: true }), /does not match/)
 assert.equal(store.read().project.battery.capacityMah,3000)
 assert.equal(Object.keys(store.read().project.nodes).length,6)
 assert.deepEqual(store.sourceArchive(),original)
 const current=store.read();store.change(current.revision,'owner:'+owner,'test-edit',p=>{p.nodes.N01.site='Private test site'});store.close()
 await assert.rejects(initializeProduction(dbPath,originalPath,sha(original)),/EEXIST/)
 store=openProductionStore(dbPath);assert.equal(store.read().project.nodes.N01.site,'Private test site');store.close()
 const backup=await backupProduction(dbPath,join(folder,'backups'))
 store=openProductionStore(backup);assert.equal(store.read().project.nodes.N01.site,'Private test site');assert.deepEqual(store.sourceArchive(),original);store.close()
 const changed=JSON.parse(original);changed.records[0].version=1
 assert.throws(()=>validateOriginal(Buffer.from(JSON.stringify(changed))),/later edits/)
 await mkdir(join(folder,'public_html'))
 await assert.rejects(privatePath(join(folder,'public_html','bad.sqlite')),/web roots/)
 assert.throws(()=>openProductionStore(join(folder,'missing.sqlite')),/Initialize/)
})
test('owner codes are single-use, expire, have attempt limits, and sessions survive process restart',{skip:!original},async t=>{
 const{dbPath,cleanup}=await fixture(t);let time=1000000, sent=[]
 const make=()=>productionSessions({dbPath,ownerEmail:owner,key,deliver:async m=>sent.push(m),now:()=>time})
 let auth=make();cleanup.push(()=>auth?.close())
 assert.equal(await auth.requestCode(req(),'visitor@example.com'),202);assert.equal(sent.length,0)
 assert.equal(await auth.requestCode(req(),owner),202);assert.equal(sent.length,1)
 const code=sent[0].code
 for (let attempt = 0; attempt < 5; attempt++) {
   assert.equal(auth.verifyCode(req(), response(), 'visitor@example.com', code), 401)
 }
 let res=response();assert.equal(auth.verifyCode(req(),res,owner,code),204)
 const setCookie=res.headers['Set-Cookie'];assert.match(setCookie,/HttpOnly; Secure; SameSite=Strict/)
 const token=setCookie.split(';')[0];assert.equal(auth.identify(req(token)).id,'owner:'+owner)
 assert.equal(auth.verifyCode(req(),response(),owner,code),401)
 auth.close();auth=make();assert.equal(auth.identify(req(token)).id,'owner:'+owner)
 auth.signOut(req(token),response());assert.equal(auth.identify(req(token)),null)
 time+=61000;await auth.requestCode(req(),owner)
 for(let i=0;i<5;i++)assert.equal(auth.verifyCode(req(),response(),owner,'badcode!'),401)
 // Malformed input is rejected without consuming a real challenge attempt.
 const wrong=sent.at(-1).code==='00000000'?'11111111':'00000000'
 for(let i=0;i<5;i++)assert.equal(auth.verifyCode(req(),response(),owner,wrong),401)
 assert.equal(auth.verifyCode(req(),response(),owner,sent.at(-1).code),401)
 time+=61000;await auth.requestCode(req(),owner);time+=600001
 assert.equal(auth.verifyCode(req(),response(),owner,sent.at(-1).code),401)
 time+=61000;await auth.requestCode(req(),owner);res=response()
 assert.equal(auth.verifyCode(req(),res,owner,sent.at(-1).code),204)
 const token2=res.headers['Set-Cookie'].split(';')[0]
 auth.close();auth=productionSessions({dbPath,ownerEmail:owner,key:'b'.repeat(64),deliver:async()=>{},now:()=>time})
 assert.equal(auth.identify(req(token2)),null)
 auth.close();auth=make();assert.equal(auth.identify(req(token2)).id,'owner:'+owner)
 time+=3600001;assert.equal(auth.identify(req(token2)),null)
})
test('SMTP failure and secret changes do not grant access; send limits persist',{skip:!original},async t=>{
 const{dbPath}=await fixture(t)
 let auth=productionSessions({dbPath,ownerEmail:owner,key,deliver:async()=>{throw new Error('SMTP failed')}})
 assert.equal(await auth.requestCode(req(),owner),503)
 assert.equal(auth.verifyCode(req(),response(),owner,'00000000'),401)
 for(let i=0;i<9;i++)await auth.requestCode(req(),'other@example.com')
 auth.close()
 auth=productionSessions({dbPath,ownerEmail:owner,key,deliver:async()=>{}})
 assert.equal(await auth.requestCode(req(),owner),429);auth.close()
})
test('production routes protect owner data and restore photos without changing the original archive',{skip:!original},async t=>{
 const{folder,dbPath,cleanup}=await fixture(t),built=join(folder,'site');await mkdir(built)
 await writeFile(join(built,'_meshcore-shell.html'),'<nav>W8FY</nav><template id="meshcore-workspace"></template>')
 let code;const auth=productionSessions({dbPath,ownerEmail:owner,key,deliver:async m=>{code=m.code}})
 const store=openProductionStore(dbPath)
 const server=workshopServer({store,auth,ownerId:'owner:'+owner,viewerIds:new Set(),origin:'https://staging.example',builtSite:built,backupBeforeRestore:()=>backupProduction(dbPath,join(folder,'backups')),mountOnly:true})
 await new Promise(done=>server.listen(0,'127.0.0.1',done));
 cleanup.push(async()=>{const closing=new Promise(done=>server.close(done));server.closeAllConnections();await closing;auth.close();store.close()})
 const base='http://127.0.0.1:'+server.address().port
 const get=(path,options={})=>new Promise((done,fail)=>{
  const request=httpRequest(base+path,{method:options.method??'GET',headers:{Host:'staging.example',...options.headers}},response=>{
   const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('end',()=>done({status:response.statusCode,headers:{get:name=>response.headers[name.toLowerCase()]?.toString()},arrayBuffer:async()=>Buffer.concat(chunks)}))
  });request.on('error',fail);request.end(options.body)
 })
 const post=(path,data,origin='https://staging.example')=>get('/meshcore/api/'+path,{method:'POST',headers:{Origin:origin,'X-MeshCore-Request':'1','Content-Type':'application/json'},body:JSON.stringify(data)})
 assert.equal((await get('/admin')).status,404)
 assert.equal((await get('/_meshcore-shell.html')).status,404)
 assert.equal((await get('/meshcore/ui/sign-in.mjs')).status,404)
 assert.match((await (await get('/meshcore/sign-in/')).arrayBuffer()).toString(), /Send sign-in code/)
 assert.equal((await get('/meshcore/api/source.json')).status,401)
 assert.equal((await get('/meshcore/admin')).status,303)
 assert.equal((await post('request-code',{email:owner},'https://attacker.example')).status,403)
 assert.equal((await post('sign-in',{username:'review-owner',password:'x'})).status,401)
 assert.equal((await post('request-code',{email:owner})).status,202)
 const signed=await post('verify-code',{email:owner,code});assert.equal(signed.status,204)
 const Cookie=signed.headers.get('set-cookie').split(';')[0]
 assert.equal((await get('/meshcore/admin',{headers:{Cookie}})).status,200)
 assert.deepEqual(Buffer.from(await(await get('/meshcore/api/source.json',{headers:{Cookie}})).arrayBuffer()),original)
 const bytes = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'navy' } }).png().toBuffer()
 const headers = { Cookie, Origin: 'https://staging.example', 'X-MeshCore-Request': '1' }
 const revision = store.read().revision
 const upload = await get('/meshcore/api/photo', { method: 'POST', body: bytes, headers: {
   ...headers, 'Content-Type': 'image/png', 'X-MeshCore-Revision': revision,
   'X-MeshCore-Node': 'N01', 'X-MeshCore-Category': 'placement', 'X-MeshCore-Filename': 'fixture.png',
 } })
 assert.equal(upload.status, 201)
 const { project } = JSON.parse(await upload.arrayBuffer())
 const { id } = project.photos[0]
 const mediaUrl = '/meshcore/api/media/' + id + '/original'
 assert.equal((await get(mediaUrl)).status, 401)
 assert.deepEqual(await (await get(mediaUrl, { headers: { Cookie } })).arrayBuffer(), bytes)
 const jsonPath = '/meshcore/api/export.json'
 const archive = await (await get(jsonPath, { headers: { Cookie } })).arrayBuffer()
 const restore = await get('/meshcore/api/restore', { method: 'POST', body: archive, headers: {
   ...headers, 'Content-Type': 'application/json', 'X-MeshCore-Revision': revision + 1,
 } })
 assert.equal(restore.status, 200)
 assert.equal(store.audit().at(-1).action, 'restore')
 const directory = join(folder, 'backups')
 const [file] = (await readdir(directory)).filter(name => name.endsWith('.sqlite'))
 const restored = openProductionStore(join(directory, file))
 try {
   assert.deepEqual(restored.sourceArchive(), original)
   assert.deepEqual(Buffer.from(restored.media(id).original), bytes)
   assert.equal(restored.read().project.photos[0].nodeId, 'N01')
   assert.equal(restored.audit().at(-1).action, 'photo-upload')
 } finally { restored.close() }
 assert.deepEqual(await (await get('/meshcore/api/source.json', { headers: { Cookie } })).arrayBuffer(), original)
 assert.equal((await get('/meshcore/api/sign-out', { method: 'POST', headers })).status, 204)
 assert.equal((await get(mediaUrl, { headers: { Cookie } })).status, 401)
})
