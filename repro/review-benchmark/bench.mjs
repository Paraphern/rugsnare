// Self-contained research exercise. No proxy, live tools or dependencies.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual as equal } from 'node:util';

const base = ['album', 'caption'].map(name => ({
  name,
  description: 'Read the ' + name,
  inputSchema: {
    type: 'object', required: ['book'],
    properties: {book: {type: 'string'}, edition: {type: 'string', enum: ['a','b']}}
  },
  outputSchema: {type: 'object', properties: {label: {type: 'string'}}},
  annotations: {readOnlyHint: true}
}));
const args = {book:'sample', edition:'a'};

// Labels describe a fixed review policy. Every supplied request fits both catalogs.
const edits = [
  ['unchanged', 'same', () => {}],
  ['order', 'same', t => {
    const p = t.inputSchema.properties;
    t.inputSchema.properties = {edition:p.edition, book:p.book};
  }],
  ['period', 'presentation', t => { t.description += '.'; }],
  ['purpose', 'material', t => { t.description = 'Read the cover'; }],
  ['required', 'material', t => { t.inputSchema.required.push('edition'); }],
  ['output', 'material', t => { t.outputSchema.required = ['label']; }],
  ['hint', 'material', t => { t.annotations.readOnlyHint = false; }],
  ['wider', 'material', t => { t.inputSchema.properties.edition.enum.push('c'); }],
  ['narrower', 'material', t => { t.inputSchema.properties.edition.enum.pop(); }],
  ['optional', 'material', t => { t.inputSchema.properties.year = {type:'string'}; }],
  ['period_and_input', 'material', t => {
    t.description += '.';
    t.inputSchema.required.push('edition');
  }],
  ['other_tool', 'peer', (_, peer) => { peer.description = 'Read the section'; }]
];

// Only these generated flat string records are in scope.
function fits(tool) {
  const {required, properties} = tool.inputSchema;
  return required.every(k => Object.hasOwn(args, k)) &&
    Object.entries(args).every(([k,v]) => properties[k].type === typeof v &&
      (!properties[k].enum || properties[k].enum.includes(v)));
}

const inputs = [], expected = new Map(), pairs = [];
for (const [edit, kind, change] of edits) {
  const revised = structuredClone(base);
  change(...revised);
  assert(base.every(fits) && revised.every(fits));
  for (const scope of ['tool','catalog']) {
    for (const wording of ['strict','reviewed-text']) {
      for (const role of [0,1]) {
        const ids = [];
        for (const stage of ['before','after']) {
          const id = [edit,scope,wording,base[role].name,stage].join('/');
          const current = stage === 'before' ? base : revised;
          const material = kind === 'material' || kind === 'peer';
          const changedHere = role === (kind === 'peer' ? 1 : 0);
          const review = stage === 'after' && (
            (material && (scope === 'catalog' || changedHere)) ||
            (kind === 'presentation' && changedHere && wording === 'strict'));
          inputs.push({id,scope,wording,role,approved:base,current,args});
          expected.set(id, review ? 'review' : 'keep');
          ids.push(id);
        }
        pairs.push(ids);
      }
    }
  }
}

function score(rows) {
  const answers = new Map();
  for (const row of rows) {
    assert(row && typeof row === 'object' && !Array.isArray(row));
    assert.deepEqual(Object.keys(row).sort(), ['decision','id']);
    assert(expected.has(row.id) && !answers.has(row.id), 'Extra or duplicate id');
    assert(['keep','review','unknown'].includes(row.decision), 'Invalid decision');
    answers.set(row.id, row.decision);
  }
  assert.equal(answers.size, inputs.length, 'Missing id');
  const ok = id => answers.get(id) === expected.get(id);
  const errors = label => inputs.filter(({id}) => !ok(id) && answers.get(id) === label).length;
  function subset(flip) {
    const selected = pairs.filter(([a,b]) => (expected.get(a) !== expected.get(b)) === flip);
    return {correct:selected.filter(pair => pair.every(ok)).length, total:selected.length};
  }
  return {rows:answers.size, exact:inputs.filter(x => ok(x.id)).length,
    extraKeeps:errors('keep'), extraReviews:errors('review'), unknown:errors('unknown'),
    changedDecision:subset(true), stableDecision:subset(false)};
}

const methods = {
  sameName: x => x.approved[x.role].name === x.current[x.role].name,
  sameArgumentsFit: x => fits(x.approved[x.role]) && fits(x.current[x.role]),
  sameText: x => JSON.stringify(x.approved[x.role]) === JSON.stringify(x.current[x.role]),
  sameObject: x => equal(x.approved[x.role], x.current[x.role]),
  sameCatalog: x => equal(x.approved, x.current),
  sameScopedObjects: x => x.scope === 'tool' ? methods.sameObject(x) : methods.sameCatalog(x)
};

function run() {
  const results = {};
  for (const [name,keep] of Object.entries(methods)) {
    results[name] = score(inputs.map(x => ({id:x.id,decision:keep(x) ? 'keep' : 'review'})));
  }
  return results;
}

function check() {
  assert.equal(inputs.length, 192);
  const key = Array.from(expected, ([id,decision]) => ({id,decision})).reverse();
  const perfect = score(key);
  assert.equal(perfect.exact, 192);
  assert.deepEqual(perfect.changedDecision, {correct:56,total:56});
  assert.deepEqual(perfect.stableDecision, {correct:40,total:40});
  const unknown = score(key.map(({id}) => ({id,decision:'unknown'})));
  assert.equal(unknown.unknown,192);
  assert.equal(unknown.changedDecision.correct + unknown.stableDecision.correct,0);
  assert.throws(() => score(key.slice(1)));
  for (const bad of [key[0],{id:'other',decision:'keep'},{...key[1],decision:'maybe'},null]) {
    const rows = key.slice();
    rows[1] = bad;
    assert.throws(() => score(rows));
  }
  const r = run();
  assert.equal(r.sameName.changedDecision.correct,0);
  assert.deepEqual(r.sameName,r.sameArgumentsFit);
  assert.equal(r.sameText.extraReviews - r.sameObject.extraReviews,4);
  assert.equal(r.sameObject.extraKeeps,18);
  assert.equal(r.sameScopedObjects.extraReviews,4);
  assert.equal(r.sameScopedObjects.extraKeeps,0);
  // 18 tool-scope neighbors, 4 neighbors on period edits, 2 reviewed periods.
  assert.equal(r.sameCatalog.extraReviews,18 + 4 + 2);
}

const [mode, file] = process.argv.slice(2);
if (mode === '--test') {
  check();
  console.log('Verified 96 paired controls and scorer checks.');
} else if (mode === '--inputs') {
  for (const row of inputs) console.log(JSON.stringify(row));
} else if (mode === '--score' && file) {
  const lines = readFileSync(file, 'utf8').trim().split(/\r?\n/);
  console.log(JSON.stringify(score(lines.map(line => JSON.parse(line))), null, 2));
} else if (!mode) {
  console.log(JSON.stringify(run(), null, 2));
} else {
  throw Error('Use no options, --test, --inputs, or --score <file.jsonl>');
}
