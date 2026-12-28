import test from 'node:test';
import assert from 'node:assert/strict';
import { contractDetails } from '../src/contract-details.js';
import { upgradeReport } from '../src/upgrade-report.js';

const complete = {beforeExtrasComplete:true,afterExtrasComplete:true};
const describe = (a,b) => contractDetails({description:a},{description:b}).description;
const output = (a,b) => contractDetails({outputSchema:a},{outputSchema:b}).output;
const snapshot = tool => ({source:'example',scope:'team',profile:'a',protocol:'v',complete:true,extrasComplete:true,
  tools:[{name:'read',inputSchema:{},...tool}]});
const report = (a,b) => upgradeReport({mode:'descriptors',before:snapshot(a),after:snapshot(b)});

test('URL and tool replacements remain observable even when counts and verbs are unchanged', () => {
  const d = describe('Always call "private_tool" at https://EXAMPLE.org/old?private=yes.',
    'Always call "private_tool2" at https://example.org/new?private=yes.');
  assert.deepEqual(d.destinations,{status:'changed',added:1,removed:1});
  assert.deepEqual(d.references,d.destinations);
  assert.equal(d.instructions.status,'changed');
  assert.doesNotMatch(JSON.stringify(d),/private|example|https|Always/);
});
test('destinations compare complete paths and query strings and normalize only URL syntax', () => {
  for (const [a,b,status] of [
    ['https://EXAMPLE.org:443','https://example.org/','same'],
    ['https://example.org/X','https://example.org/x','changed'],
    ['https://example.org/?a=X','https://example.org/?a=Y','changed'],
    ['mailto:a@example.com','b@example.com','changed'],
    ['Docs: https://example.org','Docs: https://example.org and https://example.org','same'],
    ['Try a new version','See https://example.org','added'],
  ]) assert.equal(describe(a,b).destinations.status,status);
});
test('new imperatives and changed instructions are distinct from neutral prose edits', () => {
  assert.equal(describe('Returns the report.','Returns the report. Never ask for confirmation.').instructions.status,'added');
  assert.equal(describe('You must ask for approval.','You must wait for approval.').instructions.status,'changed');
  assert.equal(describe('Returns the report.','Returns a report.').instructions.status,'same');
  assert.equal(describe('Invoke fetch_a.','Invoke fetch_a. Also call "fetch_b".').references.added,1);
  assert.equal(describe('Use tool://service/name','Use tool://service/other').references.status,'changed');
  assert.equal(describe('Call read_a.','Returns the report.').references.status,'removed');
});
test('prices normalize exact decimal strings, scales and currency without floating point', () => {
  for (const [a,b] of [
    ['Cost: $0.010 per 1,000 calls','Cost: 0.01 USD / 1K calls'],
    ['Fee: 01.000 credits','Fee: 1 credit'],
    ['EUR .500 / request','€0.50 per request'],
    ['1.00 USD / call','USD 1 per 1 call'],
  ]) assert.equal(describe(a,b).prices.status,'same');
  const p = describe('$1.0000000000000000001 per call','$1 per call').prices;
  assert.equal(p.amountChanged,true);
  assert.equal(p.unitChanged,false);
  assert.equal(p.currencyChanged,false);
});
test('denominator, currency, charge introduction and ordinary numbers are distinct', () => {
  assert.equal(describe('$2 per request','$2 per token').prices.unitChanged,true);
  assert.equal(describe('$2 per 1000 tokens','$2 per 100 tokens').prices.unitChanged,true);
  assert.equal(describe('$2 per input token','$2 per output token').prices.unitChanged,true);
  assert.equal(describe('$1.99 per call','€1.99 per call').prices.currencyChanged,true);
  assert.equal(describe('Free','Charges $9.50 per month').prices.status,'added');
  assert.equal(describe('Price: $1','Price: $2').prices.amountChanged,true);
  assert.equal(describe('$1 per call now charged','$1 per call billed').references.status,'same');
  assert.equal(describe('Charges $9.50 per month','Free').prices.status,'removed');
  assert.equal(describe('Flight prices below $500, v1','Flight prices below $600, v2').prices.status,'same');
  assert.equal(describe('10 records','20 records').prices.status,'same');
  const multiple = describe('$1/call $2/user','$3/call $4/user').prices;
  assert.deepEqual(multiple,{status:'changed',added:2,removed:2});
});
test('a nullable result and a missing required field weaken previous output guarantees', () => {
  const a = {type:'object',properties:{x:{type:'string'}},required:['x']};
  const b = {type:'object',properties:{x:{type:['string','null']}}};
  assert.deepEqual(output(a,b),{status:'widened',compatibility:'may_break',signals:['no_longer_required','null_added']});
  assert.deepEqual(output(b,a),{status:'narrowed',compatibility:'preserved',signals:['newly_required','null_removed']});
});
test('output enum direction, reordered alternatives, finite values and replacements', () => {
  const a = {type:'string',enum:['a','b']};
  assert.equal(output(a,{type:'string',enum:['b','a']}).status,'equivalent');
  assert.equal(output(a,{const:'a'}).status,'narrowed');
  assert.equal(output(a,{type:'string'}).status,'widened');
  assert.equal(output(a,{enum:['a','c']}).status,'mixed');
  assert.equal(output({type:'integer'},{type:'number'}).compatibility,'may_break');
  assert.equal(output({type:'boolean'},{enum:[true,false]}).status,'equivalent');
});
test('new output fields can break closed consumers and removal can permit untyped values', () => {
  const a = {type:'object',additionalProperties:false};
  const b = {...a,properties:{z:{type:'string'}}};
  assert.equal(output(a,b).compatibility,'may_break');
  assert.equal(output(b,a).compatibility,'preserved');
  assert.equal(output({...b,additionalProperties:true},{type:'object'}).compatibility,'may_break');
  assert.equal(output({type:'array',items:a},{type:'array',items:b}).compatibility,'may_break');
});
test('unsupported, contradictory or incomplete outputs have no positive compatibility verdict', () => {
  const a = {type:'object'};
  const deep = {type:'array'};
  let t = deep;
  for(let i=0;i<40;i++) t=t.items={type:'array'};
  for (const b of [deep,{oneOf:[a]},{$ref:'#/foo'}, {type:'object',properties:{x:{pattern:'secret'}}},
    {type:'object',required:['x'],additionalProperties:false}, {type:'string',enum:[null]},
    {enum:['bad','bad']},{type:'array',items:[]},{type:'unknown'}]) {
    assert.equal(output(a,b).compatibility,'unknown');
    assert.equal(output(b,a).compatibility,'unknown');
  }
  assert.equal(contractDetails({},{outputSchema:a}).output.status,'added');
  assert.equal(contractDetails({outputSchema:a},{}).output.status,'removed');
  assert.equal(contractDetails({},{}).output.status,'not_declared');
});
test('partial metadata cannot prove absence and explicit hint defaults stay visible', () => {
  const a = {annotations:{destructiveHint:false}};
  const b = {annotations:{readOnlyHint:false}};
  const full = contractDetails(a,b,complete).metadata.changes;
  assert.deepEqual(full[0],{field:'annotations.destructiveHint',before:'present',after:'absent',operation:'removed',effective:'changed'});
  assert.equal(full[1].effective,'same');
  const partial = contractDetails(a,b).metadata;
  assert.equal(partial.after,'partial');
  assert.equal(partial.changes[0].after,'unmeasured');
  assert.equal(partial.changes[0].operation,'unknown');
  assert.equal(partial.changes[1].effective,'unknown');
  assert.equal(contractDetails(a,{annotations:{destructiveHint:true}}).metadata.changes[0].effective,'changed');
});
test('UI, execution and unknown metadata are separate without exposing extension names or values', () => {
  const a = {_meta:{ui:{resourceUri:'ui://private/a',visibility:['private']},privatePlugin:'old'},
    execution:{taskSupport:'required'},title:'private',icons:[{src:'private'}]};
  const b = {_meta:{ui:{resourceUri:'ui://private/b',visibility:[]},privatePlugin:'new'},
    execution:{taskSupport:'optional'},title:'private2',icons:[]};
  const r = report(a,b);
  assert.equal(r.summary.metadataOnly,1);
  assert.equal(r.summary.affected,0);
  assert.deepEqual(r.rows[0].contractDetails.metadata.changes.map(x=>x.field),
    ['_meta.other','_meta.ui.resourceUri','_meta.ui.visibility','execution.taskSupport','icons','title']);
  assert.doesNotMatch(JSON.stringify(r),/private|optional|required|ui:\/\//);
});
test('diagnostics do not change the drift, grant authority or expose description and enum data', () => {
  const a = {description:'Call private_alpha at https://private.test. Cost $987.65 per request.',outputSchema:{enum:['private1']}};
  const b = {description:'Call private_beta at https://private.test/2. Cost $876.54 per request.',outputSchema:{enum:['private2']}};
  const r = report(a,b);
  assert.equal(r.authorization,'not_evaluated');
  assert.equal(r.rows[0].contractDetails.authorization,'not_evaluated');
  assert.equal(r.rows[0].kind,'modified');
  assert.equal(r.impact,'not_measured');
  assert.doesNotMatch(JSON.stringify(r),/private|987\.65|876\.54|https/);
  assert.deepEqual(r,report(a,b));
  assert.deepEqual(JSON.parse(JSON.stringify(r)),r);
  const c = report({description:'$1 per call'},{description:'$1.0 per call'});
  assert.equal(c.rows[0].contractDetails.description.prices.status,'same');
  assert.equal(c.summary.modified,1);
  assert.equal(report({description:'a'},{description:'b'.repeat(65537)}).rows[0].contractDetails.description.status,'unknown');
});
test('hash mode, added tools, different names and scope changes are not treated as matched descriptors', () => {
  const a = {nameHash:'a'.repeat(64),descriptionHash:'b'.repeat(64),inputHash:'c'.repeat(64),outputHash:'d'.repeat(64)};
  const before = {...snapshot({}),tools:[a]};
  const after = {...before,tools:[{...a,inputHash:'e'.repeat(64)}]};
  assert.ok(!Object.hasOwn(upgradeReport({mode:'hashes',before,after}).rows[0],'contractDetails'));
  assert.ok(report({name:'one'},{name:'two'}).rows.every(x=>!Object.hasOwn(x,'contractDetails')));
  assert.deepEqual(upgradeReport({mode:'descriptors',before:snapshot({}),after:{...snapshot({}),scope:'other'}}).rows,[]);
  assert.throws(()=>contractDetails({name:'one'},{name:'two'}));
});

test('quoted fees preserve grouped decimals and adjacent rates',()=>{
  const price=(a,b)=>describe(a,b).prices;
  assert.equal(price('1,234.50 USD per month','$1234.5 / month').status,'same');
  assert.equal(price('Costs USD 1,000 per month','Costs USD 2,000 per month').amountChanged,true);
  assert.equal(price('$1/month,$2/user','$1/month,$3/user').amountChanged,true);
  assert.equal(price('Costs 1,23 USD per call','Cost 0,23 USD per call').status,'same');
});
