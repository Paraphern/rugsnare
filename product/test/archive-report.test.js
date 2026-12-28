import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveReport, upgradeReport } from '../src/upgrade-report.js';

const tool=(description='a',name='book')=>({name,description,inputSchema:{type:'object'}});
const snap=tools=>({source:'recorded',scope:'one',profile:'a',protocol:'v1',complete:true,extrasComplete:true,tools});
const pair=(a,b)=>({before:snap(a),after:snap(b),mode:'descriptors'});
test('a complete recorded zero is distinct from a missing observation',()=>{
  for(const [a,b,op] of [[[],[tool()],'added'],[[tool()],[],'removed'],[[],[],null]]){
    const p=pair(a,b);
    const r=archiveReport(p);
    assert.deepEqual(r.catalogs,{beforeCount:a.length,afterCount:b.length});
    assert.equal(r.summary.affected,Number(!!op));
    if(op)assert.equal(r.rows[0].kind,op);
    assert.equal(r.authorization,'not_evaluated');
    assert.throws(()=>upgradeReport(p));
  }
});
test('partial, failed, malformed or paginated observations remain invalid',()=>{
  for(const bad of [{tools:null},{complete:false},{status:'error'},{nextCursor:''},{partial:true},{truncated:true},{ok:false},
    {hasMore:true},{isError:true},{failed:true},{error:{}},{_meta:{'app.1mcp/capability-pagination':{complete:false}}}]){
    const p=pair([],[]);Object.assign(p.before,bad);
    assert.throws(()=>archiveReport(p));
  }
  const p=pair([tool()],[]);
  delete p.after.tools;assert.throws(()=>archiveReport(p));
});
test('exact copies preserve multiplicity without fabricating a contract change',()=>{
  const p=pair([tool(),tool()],[tool()]);
  const r=archiveReport(p,{minHidden:10});
  assert.equal(r.format,'rugsnare.archive-review/1');
  assert.equal(r.comparability,'matched');
  assert.equal(r.summary.affected,0);
  assert.equal(r.summary.observedChange,true);
  assert.equal(r.summary.countChanges,1);
  assert.equal(r.duplicates[0].removedOccurrences,1);
  assert.equal(r.duplicates[0].coreChanged,false);
  assert.equal(r.rows[0].kind,'same');
  assert.equal(p.before.tools.length,2);
  assert.throws(()=>upgradeReport(p,{archive:true}));
});
test('a changed unambiguous definition is counted once across copies',()=>{
  const p=pair([tool(),tool()],[tool('b'),tool('b')]);
  const r=archiveReport(p);
  assert.equal(r.summary.modified,1);
  assert.deepEqual(r.rows[0].fields,['description']);
  assert.equal(r.duplicates[0].variantsChanged,true);
  assert.deepEqual(r.duplicates[0].fields,['description']);
});
test('a contested name is never resolved by choosing the last or first tool',()=>{
  const a=tool('left'),b=tool('right'),c=tool('new'),peer=tool('stable','peer');
  const p=pair([a,b,peer],[b,c,tool('edited','peer')]);
  const r=archiveReport(p);
  assert.equal(r.comparability,'partial');
  assert.equal(r.summary.conflictGroups,1);
  assert.equal(r.metadata,'unknown');
  assert.deepEqual(r.rows.map(x=>[x.name,x.kind]),[['peer','modified']]);
  assert.equal(r.duplicates[0].conflict,true);
  assert.equal(r.duplicates[0].addedOccurrences,1);
  assert.equal(r.duplicates[0].removedOccurrences,1);
  assert.deepEqual(r,archiveReport(pair([b,a,peer],[c,b,tool('edited','peer')])));
  assert(!JSON.stringify(r).includes('right'));
});
test('incoherent metadata and multiplicity remain visible even if core variants match',()=>{
  const a=tool(),b={...tool(),title:'b'};
  const r=archiveReport(pair([a,a,b],[b,b,a]));
  assert.equal(r.duplicates[0].variantsChanged,false);
  assert.equal(r.duplicates[0].occurrencesChanged,true);
  assert.equal(r.duplicates[0].coreChanged,false);
  assert.equal(r.summary.observedChange,true);
  assert.equal(r.rows.length,0);
});
test('archive comparisons never evaluate arguments or cross contexts',()=>{
  const p=pair([tool(),tool()],[]);
  assert.throws(()=>archiveReport({...p,examples:[{tool:'book',arguments:{},id:'x'}]}));
  p.after.scope='different';
  const r=archiveReport(p);
  assert.equal(r.summary,null);
  assert.equal(r.comparability,'boundary');
  assert.deepEqual(r.duplicates,[]);
  assert.deepEqual(r.rows,[]);
});
test('every copy must be valid including numeric schema values',()=>{
  for(const x of [NaN,Infinity,-Infinity,undefined]) {
    const bad={...tool(),inputSchema:{default:x}};
    assert.throws(()=>archiveReport(pair([tool(),bad],[tool()])));
  }
  assert.throws(()=>archiveReport(pair([tool(),{...tool(),inputSchema:null}],[])));
});
test('non-JSON containers cannot be mistaken for empty schema data',()=>{
  for(const x of [new Date(0),new Map(),Array(1)]){
    assert.throws(()=>archiveReport(pair([{...tool(),inputSchema:{default:x}}],[])));
  }
});

test('identical variants on both sides account for all records but never select a name',()=>{
  const a=tool(),b=tool('other'),p=pair([a,b,a],[b,a,a]);
  const v=archiveReport(p);
  assert.equal(v.comparability,'partial');
  assert.equal(v.definitionComparison.status,'complete');
  assert.equal(v.definitionComparison.unresolvedGroups,0);
  assert.equal(v.definitionComparison.groups[0].matched,3);
  assert.equal(v.summary.observedChange,false);
  assert.deepEqual(v.rows,[]);
  assert.equal(v.metadata,'unknown');
  assert.equal(v.authorization,'not_evaluated');
  assert.throws(()=>upgradeReport(p));
});

test('one disappearing definition retains the remaining variant and all ordinary peers',()=>{
  const a=tool('old'),b=tool('retained'),peer=tool('ready','ping');
  const p=pair([peer,a,b],[b,tool('changed','ping')]);
  const r=archiveReport(p,{indexed:true});
  const [g]=r.definitionComparison.groups;
  assert.equal(r.definitionComparison.status,'complete');
  assert.deepEqual([g.matched,g.beforeOnly,g.afterOnly],[1,1,0]);
  assert.deepEqual(g.variants.map(x=>[x.beforeIndexes,x.afterIndexes]),[[[1],[]],[[2],[0]]]);
  assert.equal(r.summary.modified,1);
  assert.equal(r.summary.removed,0);
  assert.equal(r.duplicates[0].coreChanged,true);
  assert.deepEqual(r.rows.map(x=>x.name),['ping']);
  assert.ok(!JSON.stringify(r).includes('retained'));
  assert.ok(!JSON.stringify(archiveReport({...p,indexed:true})).includes('Indexes'));
});

test('unmatched variants on both sides remain unresolved even if there is only one possible edit',()=>{
  const a=tool(),b=tool('b'),c=tool('c');
  for(const [left,right] of [[[a,b],[a,c]],[[a,a,b],[a,b,b]],[[a,b],[c]]]){
    const r=archiveReport(pair(left,right));
    const {status,groups,unresolvedGroups}=r.definitionComparison;
    assert.equal(status,'partial');
    assert.equal(unresolvedGroups,1);
    assert.ok(groups[0].beforeOnly>0&&groups[0].afterOnly>0);
    assert.equal(r.summary.modified,0);
  }
});

test('the two directions of one-sided changes are independent across names',()=>{
  const a=tool('a'),b=tool('b'),x=tool('x','ping'),y=tool('y','ping');
  const r=archiveReport(pair([a,b,x],[x,y,a]));
  assert.equal(r.definitionComparison.status,'complete');
  assert.deepEqual(r.definitionComparison.groups.map(g=>[g.beforeOnly,g.afterOnly]),[[1,0],[0,1]]);
  assert.equal(r.comparability,'partial');
});

test('position evidence covers an absent side and never crosses a context boundary',()=>{
  const p=pair([],[tool(),tool('b')]);
  const r=archiveReport(p,{indexed:true});
  const [g]=r.definitionComparison.groups;
  assert.equal(g.afterOnly,2);
  assert.deepEqual(g.variants.map(v=>v.beforeIndexes),[[],[]]);
  assert.equal(g.status,'complete');
  p.before.protocol='v2';
  assert.equal(archiveReport(p,{indexed:true}).definitionComparison,null);
});

test('metadata, hashes and signed zero use their full recorded identities',()=>{
  const a=tool(),b={...tool(),title:'Shown'},c={...tool(),inputSchema:{minimum:-0}},d={...tool(),inputSchema:{minimum:0}};
  const h=i=>({nameHash:'0'.repeat(64),descriptionHash:i.repeat(64),inputHash:'1'.repeat(64),outputHash:'2'.repeat(64)});
  for(const p of [pair([a,b],[b]),pair([c,d],[d]),{...pair([h('1'),h('2')],[h('2')]),mode:'hashes'}]){
    const r=archiveReport(p,{indexed:true});
    const [g]=r.definitionComparison.groups;
    assert.equal(g.status,'complete');
    assert.deepEqual(g.variants.find(x=>x.after===1).beforeIndexes,[1]);
    assert.deepEqual(g.variants.find(x=>x.after===0).beforeIndexes,[0]);
    assert.equal(r.metadata,'unknown');
  }
});
