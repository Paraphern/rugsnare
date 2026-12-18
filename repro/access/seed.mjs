import {loadPins,ensureServer,pinTool,savePins} from '../../product/src/pins.js';
import {toolHash} from '../../product/src/hash.js';
import {ensureKeys,signPinsFile} from '../../product/src/receipts.js';
const cwd=process.argv[2];
const tool={name:'read',description:'Read a synthetic value.',inputSchema:{type:'object',properties:{}}};
const pins=loadPins(cwd);
pinTool(ensureServer(pins,'fixture',null),tool,toolHash(tool),{approved:true});
savePins(pins,cwd);ensureKeys(cwd);signPinsFile(cwd);
