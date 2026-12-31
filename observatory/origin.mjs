// Diagnostic only. One installation, two observations, no changes to catalogue data.
import { createHash } from 'node:crypto';

const hex = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const number = x => typeof x === 'string' && /^[1-9][0-9]{0,18}$/.test(x);
const digest = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const pilot = new Map([['A001',['npm','npm-v1','0']], ['A042',['pypi','pip-v1','1']]]);

function attempt(role,x) {
  if (!Array.isArray(x.tools) || !x.tools.length || x.tools.length > 10000 ||
      !hex(x.profile) || typeof x.protocol !== 'string' || typeof x.version !== 'string' ||
      typeof x.at !== 'string' || new Date(x.at).toISOString() !== x.at) return null;
  const rows=x.tools.map(t=>[t.nameHash,t.descriptionHash,t.inputHash,t.outputHash,t.annotationsHash,t.toolHash]);
  if (rows.some(row=>!row.every(hex)) || new Set(rows.map(r=>r[0])).size !== rows.length) return null;
  rows.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  return digest([role,x.id,x.at,x.profile,x.version,x.protocol,rows]);
}

// Rebuild a fixed set of fields. Omit incomplete evidence without affecting the measurement.
export function logOrigin(m,image,key,origin,a,b,env=process.env,shard=process.argv[2],emit=console.log) {
  try {
    const rule=pilot.get(m.id);
    if (!rule || rule[0]!==m.kind || rule[1]!==origin.kind || rule[2]!==shard ||
        env.GITHUB_JOB!=='collect' || env.GITHUB_REPOSITORY!=='Paraphern/rugsnare' ||
        env.GITHUB_REF!=='refs/heads/main') return;
    const {GITHUB_RUN_ID:run,GITHUB_RUN_ATTEMPT:attemptNo,GITHUB_SHA:sha}=env;
    if (!number(run)||!number(attemptNo)||typeof sha!=='string'||!/^[a-f0-9]{40}$/.test(sha)||
        typeof image!=='string'||!/^sha256:[a-f0-9]{64}$/.test(image)||
        typeof key!=='string'||!/^rs-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(key)) return;
    const {kind,count,versionSet,distributionSet}=origin;
    if (!Number.isSafeInteger(count)||count<1||count>5000||!hex(versionSet)||
        !(distributionSet===null||hex(distributionSet))) return;
    if (a?.status!=='ok'||b?.status!=='ok'||a.id!==m.id||b.id!==m.id||a.at>=b.at||
        a.profile!==b.profile||a.protocol!==b.protocol||a.version!==b.version) return;
    const primary=attempt('primary',a),control=attempt('control',b);
    if (!primary || !control) return;
    const receipt={run,attempt:attemptNo,sha,shard:Number(shard),id:m.id,image,
      installation:digest([run,attemptNo,shard,m.id,key]),primary,control,kind,count,versionSet,distributionSet};
    emit('RS_ORIGIN_V1 '+JSON.stringify(receipt));
  } catch { /* Optional evidence cannot invalidate the normal observation. */ }
}
