// Diagnostic counts for one accepted 900-profile state. Never changes the decision.
const isPair=x=>x.kind==='same'||x.kind==='drift';
const linked=x=>x.control.primaryAt===x.at && ['identical','auxiliary_only'].includes(x.control.kind);
const changed=x=>x.kind==='drift';
const stableRelease=x=>x.versionChanged===false;
const blind=x=>changed(x)&&stableRelease(x)&&x.sameSize;
const n=(rows,f)=>rows.filter(f).length;
const ratio=(x,d)=>d?x/d:null;
function stats(rows){
  const events=rows.filter(changed), version=rows.filter(stableRelease);
  const fields={added:0,removed:0,modified:0,description:0,input:0,output:0,annotations:0};
  let common=0;
  for(const x of rows){
    if(!Number.isSafeInteger(x.count)||x.count<=0||x.added>x.count||
       x.modified>x.count-x.added || typeof x.versionChanged!=='boolean')throw Error('Study row mismatch');
    common+=x.count-x.added;
    for(const k of Object.keys(fields)){
      if(!Number.isSafeInteger(x[k]) || x[k]<0)throw Error('Unmeasured field count');
      fields[k]+=x[k];
    }
  }
  return {pairs:rows.length,drift:events.length,rate:ratio(events.length,rows.length),
    titleDigestPairs:n(events,x=>['schema_title_only','other_schema_change'].includes(x.titleDiagnostic)),
    titleOnly:n(events,x=>x.titleDiagnostic==='schema_title_only'),
    titleUnmeasured:n(events,x=>x.titleDiagnostic==='unmeasured'),
    sameCountDrift:n(events,x=>x.sameSize),shareMissedByCount:ratio(n(events,x=>x.sameSize),events.length),
    sameVersionPairs:version.length,sameVersionDrift:n(version,changed),
    sameVersionAndCountDrift:n(version,blind),versionOnly:n(rows,x=>!stableRelease(x)&&!changed(x)),
    retainedTools:common,modifiedShare:ratio(fields.modified,common),fields};
}

export function research(report) {
  const {day,rows,digest}=report;
  const pairs=rows.filter(isPair);
  const adjacent=pairs.filter(r=>r.gapDays===0);
  const reproduced=adjacent.filter(linked);
  const byRegistry={};
  for(const registry of ['npm','pypi']){
    const scope=rows.filter(x=>x.packageKind===registry);
    const measured=scope.filter(r=>isPair(r)&&r.gapDays===0);
    const ids=measured.filter(blind).map(r=>r.id);
    byRegistry[registry]={profiles:scope.length,adjacent:stats(measured),
      stableLaterRestart:stats(measured.filter(linked)),sameVersionAndCountIds:ids,
      cooccurrence:ids.length>=2};
  }
  return {format:'rugsnare.scale-study/1',day,digest,profiles:rows.length,allComparable:stats(pairs),
    adjacent:stats(adjacent),stableLaterRestart:stats(reproduced),byRegistry,
    titleProjectionAvailable:rows.filter(r=>r.titleFreeV1).length,
    titleOnlyIds:adjacent.filter(r=>r.titleDiagnostic==='schema_title_only').map(r=>r.id),
    review:adjacent.filter(blind).map(r=>({id:r.id,registry:r.packageKind,version:r.version,
      added:r.added,removed:r.removed,description:r.description,input:r.input,output:r.output,
      stableLaterRestart:linked(r),diagnostic:r.diagnostic,titleDiagnostic:r.titleDiagnostic}))};
}
