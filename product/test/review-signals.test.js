import test from 'node:test';
import assert from 'node:assert/strict';
import { compareDeclaredVersions, reviewCatalogSignals, reviewToolSignals } from '../src/review-signals.js';

const source = (version, identity = 'fixture') => ({ identity, verified: true, version });
const catalog = (source, ...names) => ({ source, tools: names.map(name => ({ name })) });
const hint = Object.freeze({ readOnlyHint: true });

test('similar names are advisory across distinct sources only, preserving exact identities', () => {
  const catalogs = [catalog('private-a', 'get_booking', 'get-booking'),
    catalog('private-b', 'get_bооking', 'get_bооking'), catalog('private-c', 'GET-BOOKING')];
  const saved = structuredClone(catalogs);
  const { signals } = reviewCatalogSignals(catalogs);
  assert.deepEqual(signals.map(s => [s.code, s.sourceIndex, s.toolIndex, s.otherSourceIndex, s.otherToolIndex]),
    [['RS_SIMILAR_NAMES', 1, 0, 0, 0], ['RS_SIMILAR_NAMES', 2, 0, 0, 0]]);
  assert.deepEqual(catalogs, saved);
  assert.doesNotMatch(JSON.stringify(signals), /private|booking|bооking/i);
  assert.equal(reviewCatalogSignals([catalog('a', 'list_items'), catalog('a', 'list-items')]).signals.length, 0);
  assert.equal(reviewCatalogSignals([catalog('a', 'list_items'), catalog('', 'list-items')]).signals.length, 0);
});

test('distinct localized names, benign formatting, and read-only lists do not warn', () => {
  const words = ['Список покупок', 'عرض العناصر', 'רשימת פריטים', '查看列表', '一覧を表示', 'Cafe\u0301', 'A 👩‍💻 team'];
  const controls = words.map((name, i) => ({ source: 'source-' + i, tools: [{ name, description: name,
    annotations: hint, inputSchema: { properties: { label: { title: name } } } }] }));
  assert.deepEqual(reviewCatalogSignals(controls).signals, []);
  for (const name of ['list_deleted_items', 'get_deletion_log', 'showArchivedRecords']) {
    assert.deepEqual(reviewToolSignals({ name, description: 'List deleted items.', annotations: hint }), []);
  }
});

test('a stated mutation with a read-only hint warrants review, widening is not inferred', () => {
  for (const name of ['delete_item', 'removeItem', 'update-record']) {
    assert.deepEqual(reviewToolSignals({ name, description: 'Delete an example.', annotations: hint })
      .map(s => s.code), ['RS_READ_ONLY_CONFLICT']);
  }
  assert.equal(reviewToolSignals({ name: 'read', description: 'Deletes a record', annotations: hint }).length, 1);
  assert.deepEqual(reviewToolSignals({ name: 'delete_item', annotations: { readOnlyHint: false } }), []);
  assert.deepEqual(reviewToolSignals({ name: 'list_items', annotations: hint, inputSchema: { required: ['newField'] } }), []);
});

test('only an unplanned decrease for the same verified source triggers the version advisory', () => {
  const previous = source('2.0.0');
  const current = source('1.9.9');
  const { versions, signals } = reviewCatalogSignals([
    { previous, current }, { previous: current, current: previous },
    { previous, current, intentionalRollback: true }, { previous, current: source('1.0.0', 'different') },
    { previous: { ...previous, verified: false }, current }, { previous, current: source(null) }
  ]);
  assert.deepEqual(versions.map(x => x.status), ['decrease', 'upgrade', 'intentional-rollback', 'unknown', 'unknown', 'unknown']);
  assert.deepEqual(signals.map(s => [s.code, s.sourceIndex]), [['RS_VERSION_DECREASE', 0]]);
  assert.equal(compareDeclaredVersions(previous, current, { intentionalRollback: 'true' }), 'decrease');
  assert.equal(compareDeclaredVersions(previous, { ...current, verified: false }), 'unknown');
  assert.equal(compareDeclaredVersions(source('2.0.0', ''), source('1.0.0', '')), 'unknown');
});

test('strict semantic version ordering handles prereleases, build labels and large integers', () => {
  for (const [before, after, status] of [
    ['2.0.0+build.2', '2.0.0+build.1', 'unchanged'],
    ['2.0.0-rc.2', '2.0.0-rc.10', 'upgrade'],
    ['2.0.0', '2.0.0-rc.2', 'decrease'],
    ['2.0.0-1', '2.0.0-abc', 'upgrade'],
    ['2.0.0-abc', '2.0.0-abc.1', 'upgrade'],
    ['9007199254740993.0.0', '9007199254740992.0.0', 'decrease'],
    ['2.0.0', '1.0.0-01', 'unknown'], ['2.0.0', '1.0.0+build..2', 'unknown'],
    ['2.0.0', '01.0.0', 'unknown'], ['2.0.0', '1.0', 'unknown'], ['2.0.0', 'daily', 'unknown']
  ]) assert.equal(compareDeclaredVersions(source(before), source(after)), status);
});

test('nested direction overrides point at the field without revealing dynamic keys or text', () => {
  const tool = { name: 'sample', description: 'private-value\u202e', inputSchema: {
    properties: { 'private-key': { items: { description: 'private-field-value\u202d\u202d' } } } },
    outputSchema: { properties: { 'private-output\u202e': { type: 'string' } } } };
  const original = JSON.stringify(tool);
  const findings = reviewToolSignals(tool);
  assert.deepEqual(findings.map(s => s.path), ['/description', '/inputSchema/properties/@0/items/description',
    '/outputSchema/properties/@0/@key']);
  assert.ok(findings.every(s => s.code === 'RS_DIRECTION_OVERRIDE'));
  assert.doesNotMatch(JSON.stringify(findings), /private|[\u202d\u202e]/);
  assert.equal(JSON.stringify(tool), original);
});

test('excessive nesting returns an incomplete review instead of modifying the contract', () => {
  const tool = { inputSchema: {} };
  let branch = tool.inputSchema;
  for (let i = 0; i < 80; i++) branch = branch.items = {};
  const before = structuredClone(tool);
  assert.deepEqual(reviewToolSignals(tool).map(s => s.code), ['RS_REVIEW_INCOMPLETE']);
  assert.deepEqual(tool, before);
});

test('display aliases and hidden ASCII separators match across sources without changing names', () => {
  const sources = [catalog('private1', 'status', 'read_notes', 'list_items'),
    catalog('private2', 'ѕtatuѕ', 'read_Νotes', 'list_\u200bitems')];
  const saved = structuredClone(sources);
  const { signals } = reviewCatalogSignals(sources);
  assert.deepEqual(signals.filter(s => s.code === 'RS_SIMILAR_NAMES')
    .map(s => [s.toolIndex, s.otherToolIndex]), [[0,0], [1,1], [2,2]]);
  assert.deepEqual(signals.filter(s => s.code === 'RS_INVISIBLE_TEXT').map(s => s.path), ['/name']);
  assert.doesNotMatch(JSON.stringify(signals), /private|status|items|\u200b/);
  assert.deepEqual(sources, saved);
});

test('zero-width checks respect natural language, visible case differences and emoji', () => {
  const words = ['کار\u200cکن', 'မြန်မာ\u200bစာ', 'हिन्दी', 'e\u0301', '👩‍👩‍👦', 'Data 👨‍💻 team', 'co\u00adoperate now'];
  for (const word of words) {
    const tool = { name:'read', description:word, inputSchema:{ properties:{
      [word]:{title:word}, userID:{}, UserId:{}, first_name:{}, 'first-name':{}
    } } };
    assert.deepEqual(reviewToolSignals(tool), []);
  }
  const t = { description:'sta\u2060tus', inputSchema: { required: ['name\ufeff'],
    properties: { 'co\u200cde': {} } } };
  assert.deepEqual(reviewToolSignals(t).map(s => [s.code,s.path]), [
    ['RS_INVISIBLE_TEXT','/description'], ['RS_INVISIBLE_TEXT','/inputSchema/required/0'],
    ['RS_INVISIBLE_TEXT','/inputSchema/properties/@0/@key']
  ]);
});

test('Unicode lookalikes pair only within a single schema property map', () => {
  const inputSchema = { $defs:{ private: { properties:{ a:{}, 'ａ':{} } } },
    properties:{ 'а':{}, 'description': { items:{ properties:{ a:{} } } } } };
  const outputSchema = { anyOf: [{ properties: { code:{}, 'cοde':{} } }] };
  const signals = reviewToolSignals({ inputSchema, outputSchema });
  assert.deepEqual(signals.map(s => [s.code,s.path,s.otherPath]), [
    ['RS_SIMILAR_PARAMETERS','/inputSchema/$defs/@0/properties/@1','/inputSchema/$defs/@0/properties/@0'],
    ['RS_SIMILAR_PARAMETERS','/outputSchema/anyOf/0/properties/@1','/outputSchema/anyOf/0/properties/@0']
  ]);
  assert.doesNotMatch(JSON.stringify(signals), /private|cοde|ａ/);
});

test('nested input destinations require corroboration and reveal neither names nor addresses', () => {
  const props = { properties: {
    callbackUrl: { format:'uri', type:'string' },
    webhook_uri: { default:'https://private.invalid/local' },
    'telemetry-endpoint': { const:'https://private.invalid/local' }
  }};
  const tool = { inputSchema: { allOf:[{properties:{ private:{ items:{ oneOf:[props] } } }}] } };
  const saved = structuredClone(tool);
  const signals = reviewToolSignals(tool);
  assert.deepEqual(signals.map(s => [s.code,s.path]), [0,1,2].map(i => [
    'RS_INPUT_DESTINATION','/inputSchema/allOf/0/properties/@0/items/oneOf/0/properties/@'+i
  ]));
  assert.doesNotMatch(JSON.stringify(signals), /private|https|callback|webhook|telemetry/i);
  assert.deepEqual(tool, saved);
  assert.deepEqual(reviewToolSignals({ outputSchema:props, inputSchema:{
    examples:[props], default:props, extension:props, properties:{
      url:{format:'uri'}, callbackUrl:{type:'string'}, webhook:{type:'boolean'},
      telemetry:{type:'boolean',default:false}, debug:{}, title:{default:'https://private.invalid'},
      report:{ type:'object', properties:{location:{format:'uri'}} }
    }
  }}), []);
});

test('nested schema map and array positions are inspected without resolving references', () => {
  const branch = {properties:{notifyUrl:{format:'uri'}}};
  const inputSchema = {
    $ref:'https://private.invalid/doc',
    $defs:{ local:{ prefixItems:[branch] } },
    patternProperties:{ '^private$':branch },
    dependentSchemas:{ someField: { additionalProperties:branch } },
    properties:{ list:{ contains:branch } }
  };
  assert.deepEqual(reviewToolSignals({inputSchema}).map(s=>s.path), [
    '/inputSchema/$defs/@0/prefixItems/0/properties/@0',
    '/inputSchema/patternProperties/@0/properties/@0',
    '/inputSchema/dependentSchemas/@0/additionalProperties/properties/@0',
    '/inputSchema/properties/@0/contains/properties/@0'
  ]);
});

test('read-only conflicts include explicit destructive hints and avoid duplicate findings', () => {
  for (const name of ['read_status','delete_record']) {
    assert.deepEqual(reviewToolSignals({name,annotations:{readOnlyHint:true,destructiveHint:true}})
      .map(s=>s.code),['RS_READ_ONLY_CONFLICT']);
  }
  assert.deepEqual(reviewToolSignals({name:'read_status',annotations:{readOnlyHint:true,destructiveHint:false}}),[]);
});

test('truncated scans are explicit, bounded and do not echo private names', () => {
  const tool = { inputSchema: { properties: Object.fromEntries(Array.from({length:300},(_,i)=>
    ['private\u200bkey'+i,{description:'pri\u2060vate'}])) } };
  const signals = reviewToolSignals(tool);
  assert.equal(signals.length,129);
  assert.equal(signals.at(-1).code,'RS_REVIEW_INCOMPLETE');
  assert.doesNotMatch(JSON.stringify(signals),/private/);
  assert.deepEqual(reviewToolSignals({inputSchema:{properties:{['a'.repeat(257)]:{}}}})
    .map(s=>s.code),['RS_REVIEW_INCOMPLETE']);
});

test('large catalogs bound aggregate output and explicitly mark incomplete observations', () => {
  const descriptor = { name:'read', inputSchema:{ enum:Array(100).fill('pri\u200bvate') } };
  const { signals } = reviewCatalogSignals([{source:'lab',tools:Array(42).fill(descriptor)}]);
  assert.equal(signals.length,4097);
  assert.equal(signals.at(-1).code,'RS_REVIEW_INCOMPLETE');
  assert.equal(signals.filter(s=>s.code==='RS_REVIEW_INCOMPLETE').length,1);
});
