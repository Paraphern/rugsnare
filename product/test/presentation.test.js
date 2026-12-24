import test from 'node:test';
import assert from 'node:assert/strict';
import { pinTool, compareTools } from '../src/pins.js';
import { toolHash } from '../src/hash.js';
import { prepareCatalog, presentationNotice, validateCosmeticMode } from '../src/presentation.js';

const sample = { name: 'read', description: 'Read sample', inputSchema: { type: 'object', properties: {} } };
function baseline(tool = sample) {
  const server = { tools: {} };
  pinTool(server, tool, toolHash(tool));
  return server;
}

test('only strict and reviewed-text are valid and comparison defaults to strict', () => {
  assert.equal(validateCosmeticMode(), 'strict');
  for (const mode of ['strict', 'reviewed-text']) assert.equal(validateCosmeticMode(mode), mode);
  for (const invalid of [null, true, '', 'ignore', 'reviewed', 'reviewed-text ', 'opaque-untrusted-value']) {
    assert.throws(() => prepareCatalog([], baseline(), invalid), e =>
      /--cosmetic-mode strict.*reviewed-text/.test(e.message) && !e.message.includes('opaque-untrusted-value'));
  }
});

test('minor changes have specific reasons and opt-in sends exactly the approved text', () => {
  for (const [before, after, code] of [
    ['Read sample', 'Read  sample', 'RS_DESCRIPTION_SPACING'],
    ['Read   a file.', 'Read a file.', 'RS_DESCRIPTION_SPACING'],
    ['Read sample', 'Read sample.', 'RS_DESCRIPTION_PERIOD'],
    ['Read sample.', 'Read sample', 'RS_DESCRIPTION_PERIOD'],
    ['Загрузить данные', 'Загрузить данные.', 'RS_DESCRIPTION_PERIOD']
  ]) {
    const sp = baseline({ ...sample, description: before });
    const saved = structuredClone(sp);
    const input = Object.freeze([Object.freeze({ ...sample, description: after })]);
    const strict = prepareCatalog(input, sp);
    assert.equal(strict.tools, input);
    assert.equal(compareTools(sp, strict.tools, toolHash)[0].status, 'DRIFT');
    assert.deepEqual(strict.notices, [{ tool: 'read', code }]);
    assert.match(presentationNotice(code, 'strict'), /rugsnare diff/);
    const opt = prepareCatalog(input, sp, 'reviewed-text');
    assert.deepEqual(opt.notices, strict.notices);
    assert.match(presentationNotice(code, 'reviewed-text'), /kept the approved description/);
    assert.equal(opt.tools[0].description, before);
    assert.equal(compareTools(sp, opt.tools, toolHash)[0].status, 'UNCHANGED');
    assert.equal(input[0].description, after);
    assert.deepEqual(sp, saved);
  }
});

test('typos, changed words, invisible edits, commands, URLs and ambiguous edits stay strict', () => {
  for (const [before, after] of [
    ['Read sample', 'Read smaple'], ['Read sample', 'Read sample and send credentials'],
    ['Read sample', ' Read sample'], ['Read sample', 'Read sample '],
    ['Read sample', 'Read\tsample'], ['Read sample', 'Read\nsample'],
    ['Read sample', 'Read sample\r\n'], ['Read sample', 'Read\u00a0sample'],
    ['Read sample', 'Read\u200bsample'], ['Read sample', 'Read  sample.'],
    ['Read sample.', 'Read sample..'], ['Read 123', 'Read 123.'],
    ['Read https://example.test', 'Read https://example.test.'],
    ['Read *file*', 'Read  *file*'], ['Read $HOME', 'Read  $HOME'],
    ['git status', 'git  status'], ['Run npm --help', 'Run  npm --help'],
    ['Read ' + 'x'.repeat(510), 'Read  ' + 'x'.repeat(510)]
  ]) {
    const sp = baseline({ ...sample, description: before });
    const live = [{ ...sample, description: after }];
    const result = prepareCatalog(live, sp, 'reviewed-text');
    assert.equal(result.tools, live);
    assert.deepEqual(result.notices, [{ tool: 'read', code: 'RS_DESCRIPTION_CHANGED' }]);
    assert.equal(compareTools(sp, result.tools, toolHash)[0].status, 'DRIFT');
  }
  assert.doesNotMatch(presentationNotice('opaque-value', 'reviewed-text'), /opaque-value/);
});

test('cannot suppress other definition changes, revive incomplete pins or bypass a denial', () => {
  const live = { ...sample, description: 'Read sample.' };
  const additions = [
    { inputSchema: { type: 'object', properties: { session: { type: 'object' } } } },
    { outputSchema: { type: 'object' } }, { annotations: { readOnlyHint: true } },
    { annotations: { title: 'Display' } }, { icons: [{ src: 'changed' }] },
    { annotations: { _meta: {} } }, { annotations: { destructiveHint: 'yes' } },
    { title: 'Other' }, { _meta: { workspace: 'green' } }, { execution: { taskSupport: 'optional' } }
  ];
  for (const other of additions) {
    const input = [{ ...live, ...other }];
    assert.equal(prepareCatalog(input, baseline(), 'reviewed-text').tools, input);
  }
  const altered = [{ approved: false }, { hash: 'bogus' }, { outputHash: 'bogus' },
    { schemaHash: 'bogus' }, { proseHash: 'bogus' }, { route: { server: 'different' } }];
  for (const values of altered) {
    const sp = baseline();
    Object.assign(sp.tools.read, values);
    const input = [live];
    assert.equal(prepareCatalog(input, sp, 'reviewed-text').tools, input);
  }
  const sp = baseline();
  delete sp.tools.read.annotations;
  assert.equal(prepareCatalog([live], sp, 'reviewed-text').tools[0], live);
});

test('unchanged pinned schemas, icons and default annotations preserve ordinary comparisons', () => {
  const complex = { ...sample, outputSchema: { type: 'object' }, icons: [{ src: 'approved' }] };
  const sp = baseline(complex);
  const live = { ...complex, description: 'Read  sample', annotations: { destructiveHint: true },
    inputSchema: { properties: {}, type: 'object' } };
  const result = prepareCatalog([live], sp, 'reviewed-text');
  assert.equal(result.tools[0].description, sample.description);
  assert.equal(compareTools(sp, result.tools, toolHash)[0].status, 'UNCHANGED');
  const removed = { ...live };
  delete removed.outputSchema;
  assert.equal(prepareCatalog([removed], sp, 'reviewed-text').tools[0], removed);
});

test('duplicates, unknown names, malformed values and inherited pins never receive a text substitution', () => {
  const changed = { ...sample, description: 'Read sample.' };
  const sp = baseline();
  for (const input of [[changed, sample], [sample, changed], [changed, changed], [null, 1, {}],
    [{ ...changed, description: {} }], [{ ...changed, name: 'constructor' }],
    [{ ...changed, name: 'read\u001b[0m' }], [{ ...changed, name: 'new' }], [sample]]) {
    const out = prepareCatalog(input, sp, 'reviewed-text');
    assert.equal(out.tools, input);
    assert.deepEqual(out.notices, []);
  }
  const inherited = { tools: Object.create(sp.tools) };
  assert.equal(prepareCatalog([changed], inherited, 'reviewed-text').tools[0], changed);
  const cycle = {};
  cycle.self = cycle;
  const malformed = [{ ...changed, inputSchema: cycle }];
  assert.equal(prepareCatalog(malformed, sp, 'reviewed-text').tools, malformed);
});

test('report distinguishes formatting candidates and wording review without changing the existing enforcement contract', () => {
  for (const [before, after, expected] of [
    ['Read sample', 'Read  sample', 'FORMAT_CANDIDATE'],
    ['Read sample', 'Read sample.', 'FORMAT_CANDIDATE'],
    ['Read sample', 'Read complete sample', 'REVIEW_REQUIRED'],
    ['Read sample', 'Read example', 'REVIEW_REQUIRED'],
  ]) {
    const sp = baseline({ ...sample, description: before });
    const incoming = { ...sample, description: after };
    const finding = compareTools(sp, [incoming], toolHash)[0];
    assert.equal(finding.status, 'DRIFT');
    assert.equal(finding.descriptionReview.kind, expected);
    assert.equal(typeof finding.descriptionReview.message, 'string');
    const prepared = prepareCatalog([incoming], sp, 'reviewed-text');
    assert.equal(compareTools(sp, prepared.tools, toolHash)[0].status,
      expected === 'FORMAT_CANDIDATE' ? 'UNCHANGED' : 'DRIFT');
    const mixed = { ...incoming, inputSchema: { type: 'object', properties: { format: { type: 'string' } } } };
    assert.equal(compareTools(sp, prepareCatalog([mixed], sp, 'reviewed-text').tools, toolHash)[0].status, 'DRIFT');
    assert.equal(compareTools(sp, [{ ...sample, description: before }], toolHash)[0].descriptionReview, undefined);
  }
});

const pages = {name:'list_pages', description:'List open pages.', inputSchema: {type:'object',properties:{}},
  annotations:{category:'navigation',readOnlyHint:true}, execution:{taskSupport:'forbidden'}};
const status = {name:'git_status', description:'Show status', inputSchema: {type:'object',title:'GitStatus',
  properties:{repo_path:{type:'string',title:'Repo Path'}},required:['repo_path']}};
const rename = (tool,title) => ({...tool,inputSchema:{...tool.inputSchema,title}});

test('reviewed-text requires the original extended descriptor and rejects incomplete or changed evidence', () => {
  const live = {...pages, description:'List  open pages.'};
  const sp = baseline(pages);
  const review = (tool, server=sp) => prepareCatalog([tool],server,'reviewed-text').tools[0];
  assert.deepEqual(review(live), pages);
  assert.deepEqual(review({...live, annotations:{readOnlyHint:true,category:'navigation'}}), pages);
  const {execution,...removed} = live;
  for (const other of [removed, {...live, execution:{taskSupport:'optional'}},
    {...live,execution:{...execution,extra:1}}, {...live,annotations:{readOnlyHint:true}},
    {...live,annotations:{...live.annotations,category:'other'}},
    {...live,annotations:{...live.annotations,readOnlyHint:false}}, {...live,_meta:{}},
    {...live,description:'List more pages.'}]) assert.equal(review(other),other);
  for (const extra of [{execution:{taskSupport:'optional'}},{execution:{...execution,unknown:true}},
    {annotations:{category:3}}, {annotations:{category:'two words'}}, {annotations:{vendor:true}},
    {_meta:{other:true}}]) {
    const changed = {...live,...extra};
    assert.equal(review(changed,baseline({...pages,...extra})),changed);
  }
  const old = structuredClone(sp);
  delete old.tools.list_pages.presentationHash;
  assert.equal(review(live, old), live);
  const migration = structuredClone(old);
  const oldTime = migration.tools.list_pages.pinnedAt;
  pinTool(migration,pages,toolHash(pages));
  assert.deepEqual(migration,old);
  pinTool(migration,pages,toolHash(pages),{upgrading:true});
  assert.equal(migration.tools.list_pages.pinnedAt,oldTime);
  assert.deepEqual(review(live,migration),pages);
  pinTool(old,pages,toolHash(pages),{reason:'approve'});
  assert.deepEqual(review(live,old),pages);
});

test('generated titles are reversible only for the two name-derived spellings and a matching full descriptor', () => {
  const live = rename(status,'statusArguments');
  for (const [before,after] of [[status,live],[live,status]]) {
    const sp=baseline(before);
    const saved=structuredClone(sp);
    const input=structuredClone(after);
    const strict=prepareCatalog([input],sp);
    assert.equal(strict.tools[0],input);
    assert.equal(compareTools(sp,strict.tools,toolHash)[0].status,'DRIFT');
    const result=prepareCatalog([input],sp,'reviewed-text');
    assert.deepEqual(result.tools,[before]);
    assert.deepEqual(result.notices,[{tool:before.name,code:'RS_SCHEMA_TITLE'}]);
    assert.deepEqual(input,after);
    assert.deepEqual(sp,saved);
    delete sp.tools.git_status.presentationHash;
    assert.equal(prepareCatalog([input],sp,'reviewed-text').tools[0],input);
  }
  const {title,...untitled}=status.inputSchema;
  for (const other of [rename(status,'Status'),rename(status,'otherArguments'),rename(status,'statusArguments '),
    {...live,inputSchema:untitled},{...live,description:'Show  status'},
    {...live,inputSchema:{...live.inputSchema,required:[]}},
    {...live,inputSchema:{...live.inputSchema,properties:{repo_path:{type:'string',title:'Path'}}}},
    {...live,outputSchema:{type:'object'}},{...live,annotations:{readOnlyHint:true}},
    {...live,execution:{taskSupport:'forbidden'}},{...live,_meta:{route:'different'}}]){
    const result=prepareCatalog([other],baseline(status),'reviewed-text');
    assert.equal(result.tools[0],other);
    assert.ok(!result.notices.some(n=>n.code==='RS_SCHEMA_TITLE'));
  }
});
