import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {rmSync,writeFileSync,mkdtempSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
const moduleAt=file=>import(pathToFileURL(resolve(process.argv[2],'product/src',file)))
const {checkResults}=await moduleAt('impact.js')
const dir=mkdtempSync(resolve('data-'))
writeFileSync(dir+'/sample.txt','demo')
for(const kind of ['filesystem','everything']){
 const client=new Client({name:'local-test',version:'1'})
 const transport=new StdioClientTransport({command:process.execPath,args:[resolve('node_modules/.bin/mcp-server-'+kind),...(kind==='filesystem'?[dir]:[])],env:{PATH:process.env.PATH,HOME:dir},stderr:'ignore'})
 try{
  await client.connect(transport)
  const {tools,nextCursor}=await client.listTools()
  if(nextCursor) throw Error('partial list')
  const rows=kind==='filesystem'?[['list_directory',{path:dir}],['read_text_file',{path:dir+'/sample.txt'}],['list_allowed_directories',{}],
    ['get_file_info',{path:dir+'/sample.txt'}],['directory_tree',{path:dir}],
    ['list_directory_with_sizes',{path:dir}],['search_files',{path:dir,pattern:'*.txt'}],
    ['read_multiple_files',{paths:[dir+'/sample.txt']}],['read_file',{path:dir+'/sample.txt'}]]:['Chicago','New York','Los Angeles'].map(location=>['get-structured-content',{location}])
  const calls=[]
  for(const [name,args] of rows){
   const result=await client.callTool({name,arguments:args})
   calls.push({id:String(calls.length),tool:name,result})
  }
  const checks=checkResults({tools},calls)
  console.log(kind,tools.length,tools.filter(t=>t.outputSchema).length,checks.map(x=>[x.tool,x.status]))
  if(checks.some(x=>x.status!=='accepted')) throw Error('review the results')

  const wrong=calls.map(c=>({...c,result:{...c.result,structuredContent:{}}}))
  const bad=checkResults({tools},wrong)
  console.log('empty-object controls',bad.map(x=>x.status))
  if(bad.some(x=>x.status!=='rejected'))throw Error('check control')
 }finally{await client.close()}
}

rmSync(dir,{recursive:true})
