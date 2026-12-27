// Read-only analysis of a single direct report, including same-bundle controls.
// Each cohort denominator is fixed up front. Never discard an observed change.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDS } from './roster.mjs';
import { members } from './contract.mjs';
import { mode } from './profiles.mjs';

const archived=new Set('A001 A003 A005 A006 A013 A018 A019 A020 A021 A025 A026 A033 A038 A044 A045 A050 A051 A058 A060 A063 A065 A068 A076 A079 A082 A092 A096 A100'.split(' '));
const group=id=>id==='R001'?'new':archived.has(id)?'archive_pair':'archive_gap';
const ok=b=>{if(!b)throw Error('Study input mismatch');};
const keys=['description','input','output'];
const byID=rows=>new Map(rows.map(row=>[row.id,row]));
const paired=k=>['identical','auxiliary_only','unstable_catalog'].includes(k);

export function classify(event,control) {
  if(!['drift','same'].includes(event.kind))return 'no_pair';
  if(!control || control.primaryAt!==event.at || !paired(control.kind))return 'no_matching_control';
  if(event.kind==='same')return 'same';
  if(control.added || control.removed)return 'name_set_varies';
  const dirty=new Map((control.fieldsChanged??[]).map(t=>[t.nameHash,new Set(t.fields)]));
  for (const t of event.updates)
    if(t.fields.some(f=>keys.includes(f) && dirty.get(t.nameHash)?.has(f+'Hash')))return 'same_field_varies';
  return control.kind==='unstable_catalog'?'other_field_varies':'stable_on_restart';
}
export function study(state,report,controls) {
  ok(state.digest===report.digest && state.digest===controls.digest && state.day===controls.day && state.day===report.day);
  const c=byID(controls.rows),r=byID(report.rows),e=byID(state.events);
  ok(c.size===98 && r.size===100 && e.size===100);
  const rows=members.map((m,i)=>{
    const {id}=m,t=c.get(id),a=r.get(id),event=e.get(id);
    ok(IDS[i]===id && a && event && a.kind===event.kind && a.at===event.at);
    ok(m.kind==='https'?!t:t?.primaryAt===a.attemptAt && t.primaryStatus===a.attemptStatus);
    return {id,group:group(id),mode:mode(m),daily:a.status==='ok',current:a.attemptStatus==='ok',
      carried:a.status==='ok'&&a.at!==a.attemptAt,kind:event.kind,gapDays:event.gapDays??null,
      sameSize:event.sameSize??null,changedVersion:event.versionChanged??null,
      restart:t?.kind??'not_applicable',diagnostic:classify(event,t)};
  });
  const stat=items=>{
    const n=fn=>items.filter(fn).length;
    return {n:items.length,available:n(t=>t.daily),attemptOk:n(t=>t.current),earlierAccepted:n(t=>t.carried),
      comparable:n(t=>t.kind==='same'||t.kind==='drift'),drift:n(t=>t.kind==='drift'),
      gapDrift:n(t=>t.kind==='drift'&&t.gapDays>0),sameSizeDrift:n(t=>t.kind==='drift'&&t.sameSize),
      restartPairs:n(t=>paired(t.restart)),unstable:n(t=>t.restart==='unstable_catalog'),
      sameFieldVaries:n(t=>t.diagnostic==='same_field_varies')};
  };
  const sets=key=>Object.fromEntries([...new Set(rows.map(t=>t[key]))].map(g=>[g,stat(rows.filter(t=>t[key]===g))]));
  return {format:'rugsnare.study/1',day:state.day,digest:state.digest,totals:stat(rows),cohorts:sets('group'),profiles:sets('mode'),rows};
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {
  const read=name=>JSON.parse(readFileSync(join(process.argv[2]??'direct',name+'.json'),'utf8'));
  console.log(JSON.stringify(study(read('latest'),read('report'),read('controls')),null,2));
}
