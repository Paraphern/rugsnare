import {execFileSync} from 'node:child_process'
const limit=262144
const git=(...args)=>execFileSync('git',args,{maxBuffer:limit,stdio:['ignore','pipe','pipe']})
export const paths=['.rugsnare/review.json','tools.json','tools-list.json','mcp-tools.json','mcp/tools.json','fixtures/tools.json','fixtures/tools-list.json','tests/fixtures/tools.json','tests/fixtures/tools-list.json','bot/review.json']
export function snapshot(sha,path){
 if(!/^[a-f0-9]{40}$/.test(sha)||!paths.includes(path))throw Error('Invalid source')
 const ref=sha+':'+path
 if(!/^100(644|755) blob /.test(git('ls-tree',sha,'--',path).toString())||Number(git('cat-file','-s',ref))>limit)throw Error('Missing or invalid inventory')
 const raw=JSON.parse(git('cat-file','blob',ref))
 if(raw.error!=null)throw Error('RPC error')
 const x=raw.jsonrpc==='2.0'?raw.result:raw
 if(!Array.isArray(x?.tools)||x.tools.length>1000||x.nextCursor!=null)throw Error('Incomplete inventory')
 if(path==='.rugsnare/review.json')return x
 return {tools:x.tools}
}
export function find(sha){
 if(!/^[a-f0-9]{40}$/.test(sha))throw Error()
 const matches=git('ls-tree','-r','--name-only',sha,'--',...paths).toString().trim().split('\n').filter(Boolean)
 if(matches.length!==1)throw Error('Expected one supported snapshot. Found '+matches.length+'.')
 return matches[0]
}
