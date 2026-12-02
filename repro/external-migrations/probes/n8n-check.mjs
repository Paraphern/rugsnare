import {buildNativeMcpCapabilities as capabilities, missingNativeMcpTools as missing, NATIVE_MCP_READ_ONLY_TOOL_MAP as names} from './n8npkg/package/dist/services/native-mcp-tools.js';
const old = ['search_executions','get_execution','get_sdk_reference'];
const updated = ['search_workflow_executions','get_workflow_execution','get_workflow_sdk_reference'];
const common = Object.values(names).filter(n=>!old.includes(n));
for(const [label,surface] of Object.entries({legacy:old,current:updated,mixed:[old[0],updated[1],updated[2]],both:[...old,...updated],absent:[]})){
 const tools=[...common,...surface].map(name=>({name}));
 const caps=capabilities(tools);
 console.log(label,JSON.stringify({executions:caps.executions,reference:caps.workflowBuilderReference,missing:missing(tools),legacyDispatchTargetsPresent:old.map(n=>surface.includes(n))}));
}
