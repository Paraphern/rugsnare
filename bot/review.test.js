import test from 'node:test'
import assert from 'node:assert/strict'
import {inspect,marker,review} from './review.js'
const tool={name:'greet',inputSchema:{type:'object'},outputSchema:{type:'integer'}}
const base={tools:[tool],examples:[{id:'1',tool:'greet',arguments:{name:'private-value'}}]}
const changed={tools:[{...tool,inputSchema:{type:'object',required:['username']}}],examples:[]}
test('base evidence survives deleted examples, values stay private',()=>{
  const text=review(base,changed)
  assert.match(text,/1 breaking/)
  assert.doesNotMatch(text,/private-value/)
})
test('new output outside prior schema',()=>{
  assert.match(review({...base,examples:[{id:'r',tool:'greet',response:'x'}]},
    {tools:[{...tool,outputSchema:{type:'string'}}]}),/newly allowed/)
})
test('anyOf with an empty member accepts the saved request',()=>{
  const s={...base,tools:[{...tool,inputSchema:{anyOf:[{}]}}]}
  assert.match(review(s,s),/No tracked changes/)
})
test('unresolved local reference stays unknown',()=>{
  const s={...base,tools:[{...tool,inputSchema:{$ref:'#/$defs/missing'}}]}
  assert.match(review(s,s),/Inconclusive/)
})
test('removed without example',()=>assert.match(review({tools:[tool]},{tools:[]}),/1 removed/))
test('description only',()=>assert.match(review(base,{tools:[{...tool,description:'new'}]}),/Review changes/))
test('invalid inputs',()=>{
  for(const s of [{tools:[tool,tool]},{tools:[],nextCursor:'more'},{tools:[{...tool,name:'@all'}]}])
    assert.throws(()=>review(base,s))
})
test('dry run, stale head, post, deduplicate, edit, missing snapshot',async()=>{
  const login='demo[bot]', pr={number:1,base:{sha:'a'},head:{sha:'b'},state:'open'}
  let current=changed, live={...pr,head:{sha:'new'}}
  const comments=[{user:{login:'other',type:'User'},body:marker+'\n'}],writes=[]
  const api=async(path,method,payload)=>{
    if(path.startsWith('/contents/')){
      const obj=path.endsWith('=a')?base:current
      return obj && {type:'file',size:200,encoding:'base64',content:Buffer.from(JSON.stringify(obj)).toString('base64')}
    }
    if(path==='/pulls/1') return live
    if(!method) return comments
    writes.push(method)
    assert.equal(path,method==='POST'?'/issues/1/comments':'/issues/comments/2')
    return comments[1]={...payload,id:2,user:{login,type:'Bot'},html_url:'ok'}
  }
  assert.match(await inspect(api,pr,login),/Breaking/)
  const run=()=>inspect(api,pr,login,true)
  assert.equal(await run(),'stale')
  live=pr
  assert.equal(await run(),'ok')
  assert.equal(await run(),'unchanged')
  current=base
  pr.head.sha='c'
  await run()
  assert.match(comments[1].body,/No tracked changes/)
  current=null
  await run()
  assert.match(comments[1].body,/Inconclusive/)
  assert.deepEqual(writes,['POST','PATCH','PATCH'])
})
test('installation identity and read-only dry run with mocked GitHub', async t=>{
  const {generateKeyPairSync,verify}=await import('node:crypto')
  const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs')
  const {tmpdir}=await import('node:os')
  const dir=mkdtempSync(tmpdir()+'/rs-')
  t.after(()=>rmSync(dir,{recursive:true}))
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048})
  writeFileSync(dir+'/key',privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600})
  Object.assign(process.env,{APP_KEY_FILE:dir+'/key',APP_SLUG:'demo',APP_ID:'123',REPO:'demo/test',PUBLISH:'no'})
  let calls=0
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls++
    const token=options.headers.Authorization.slice(7)
    if(calls<3){
      const [a,b,c]=token.split('.')
      assert.ok(verify('RSA-SHA256',Buffer.from(a+'.'+b),publicKey,Buffer.from(c,'base64url')))
    }else assert.equal(token,'mock')
    if(url.endsWith('/installation')) return Response.json({id:9,app_slug:'demo'})
    if(url.endsWith('/9/access_tokens')){
      assert.deepEqual(JSON.parse(options.body),{repositories:['test'],permissions:{contents:'read',pull_requests:'write'}})
      return Response.json({token:'mock'})
    }
    assert.equal(options.method,'GET')
    assert.match(url,/\/repos\/demo\/test\/pulls\?/)
    return Response.json([])
  })
  await import('./app.js')
  assert.equal(calls,3)
})
