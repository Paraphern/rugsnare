export default {
  async fetch(req,env){
    const reply=status=>new Response(null,{status})
    const path=new URL(req.url).pathname
    const m=/^\/v1\/([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9_.-]{1,100})\/([1-9][0-9]{0,8})$/i.exec(path)
    if(!m||m[1].toLowerCase()==='modelcontextprotocol'||m[2].includes('..'))return reply(404)
    const key=path.toLowerCase()
    if(req.method==='GET'){
      const value=await env.REPORTS.get(key)
      return new Response(value||'No current public report for this PR.',{status:value?200:404,headers:{'Content-Type':value?'application/json; charset=utf-8':'text/plain','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex'}})
    }
    if(req.method!=='PUT'||!env.REPORT_KEY)return reply(405)
    const sig=req.headers.get('x-rugsnare-signature')||''
    if(!/^[a-f0-9]{64}$/.test(sig))return reply(401)
    const n=Number(req.headers.get('content-length'))
    if(!Number.isInteger(n)||n<1||n>1024)return reply(413)
    const data=await req.text(),encoder=new TextEncoder()
    const k=await crypto.subtle.importKey('raw',encoder.encode(env.REPORT_KEY),{name:'HMAC',hash:'SHA-256'},false,['verify'])
    const bytes=Uint8Array.from(sig.match(/../g),x=>parseInt(x,16))
    if(!await crypto.subtle.verify('HMAC',k,bytes,encoder.encode(path+'\n'+data)))return reply(401)
    const {head,base,status,at,broken,examples,reviewer}=JSON.parse(data)
    if(![head,base].every(x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x))||
      !Number.isSafeInteger(at)||Math.abs(Date.now()-at)>300000||
      !['breaking','changed','unchanged','inconclusive'].includes(status)||
      ![examples,broken].every(x=>x===null||Number.isInteger(x)&&x>=0&&x<=500))return reply(400)
    const value=JSON.stringify({reviewer:reviewer==='response-pilot'?'RugSnare response pilot':'RugSnare 1.7.2',scope:'offline snapshots only',repository:m[1]+'/'+m[2],pull_request:Number(m[3]),head,base,status,examples,broken,checked_at:new Date(at).toISOString()},null,2)
    await env.REPORTS.put(key,value,{expirationTtl:86400})
    return reply(204)
  }
}
