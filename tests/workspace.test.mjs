import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { archive } from '../netlify/functions/repository.mjs'

test('repository accepts only owner/name',async()=>{
 for(const bad of ['../example','https://example.org','user/../repo','user/repo?x=1'])
   assert.equal((await archive(bad)).status,400)
})

test('device operations require session, origin and paths inside the workspace',async t=>{
 const root=await mkdtemp(join(tmpdir(),'astra-test-'))
 t.after(()=>rm(root,{recursive:true,force:true}))
 process.env.ASTRA_DIR=root
 const {device,launch}=await import('../android/device.mjs')
 delete process.env.ASTRA_DIR
 async function call(op,path,headers={}){
  const request=Readable.from([Buffer.from('sample')])
  request.method='POST'
  request.headers={host:'localhost:5173',origin:'http://localhost:5173','x-astra':launch.slice(1),
   'x-request':encodeURIComponent(JSON.stringify({op,path})),...headers}
  const result={status:200,setHeader(){},writeHead(n){this.status=n;return this},end(){}}
  await device(request,result)
  return result.status
 }
 assert.equal(await call('list',[],{'x-astra':'expired'}),403)
 assert.equal(await call('list',[],{origin:'https://example.com'}),403)
 assert.equal(await call('write',['..','outside']),400)
 assert.equal(await call('delete',[]),400)
 await symlink(tmpdir(),join(root,'external'))
 assert.equal(await call('list',['external']),400)
 assert.equal(await call('create',['note.md']),200)
 assert.equal(await readFile(join(root,'note.md'),'utf8'),'sample')
 assert.equal(await call('create',['note.md']),400)
 assert.equal(await call('delete',['note.md']),200)
})
