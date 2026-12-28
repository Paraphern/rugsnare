import test from 'node:test';
import assert from 'node:assert/strict';
import {
  digestCatalog, digestComponents, digestAegisCatalog, sealReport, extractSection, verifySection,
} from '../src/catalog-evidence.js';
import { surfaceHash, toolHash } from '../src/hash.js';

// Public §8 example, alexar76/mcp-tool-set-digest@13046f6. The alternate
// extras and pin vectors were independently calculated from canonical bytes.
const sample = { name: 'read_file', title: 'Read file', description: 'Read a file from disk.',
  inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  annotations: { readOnlyHint: true } };

test('public draft and HU-AEGIS share this contract and distinguish their extras profiles', () => {
  const ordinary = digestCatalog([sample]);
  assert.deepEqual(ordinary, {
    spec: 'mcp-tool-set-digest/1', count: 1,
    contract: 'sha256-pUO5TdOtj4yR/mh2VDcu4y6axwVix4xgwST6cFkdd3g=',
    extras: 'sha256-Kmdz0r/Y+YnXALUVpJTXG8TUbKQhoFKQ7CeEpIw+1Oc=',
    tool_pins_sha384: { read_file: '8a4ad202a22f49c4074ad3f16625513ccf657ea5672f890a314a4e3a06415407763d84a4165c40d4d264ec1e2a31dd7b' },
  });
  assert.deepEqual(digestAegisCatalog([sample]), {
    ...ordinary, spec: 'HU-AEGIS-MCP-SUPPLY-CHAIN-SENTINEL/v1.0',
    extras: 'sha256-/OZ8yO+C5H8tg35wuwzSXdt1Q2x88zrFw04um6HacTQ=',
  });
  assert.equal(digestCatalog([]).extras, null);
  assert.equal(digestAegisCatalog([]).extras, 'sha256-T1PNoYwrqgwDVLtfmj7L5e0Sq02OEbqHPC8RFhICuUU=');
});

test('defaulting and UTF-16 order follow the pinned editors’ draft', () => {
  const minimal = digestCatalog([{ name: 'ping' }]);
  assert.equal(minimal.contract, 'sha256-twxzxOUF9cQbdcxSazyLJl1Wbdg9mSwz72dvOmmGSZc=');
  assert.deepEqual(minimal, digestCatalog([{ name: 'ping', description: null, inputSchema: [], outputSchema: 1 }]));
  assert.equal(digestCatalog([{ name: '\ue000' }, { name: '😀' }]).contract,
    'sha256-jCS4wWVRycI/wej5yTooJtViLSXcBwqGvv3mNw1+dn8=');
  assert.throws(() => digestAegisCatalog([{ name: 'ping' }]), { code: 'TSD-TOOL' });
  assert.throws(() => digestAegisCatalog([{ ...sample, _meta: 0.1 }]), { code: 'TSD-NUMBER' });
  assert.ok(digestCatalog([{ ...sample, _meta: 0.1 }]).extras);
});

test('section changes move only matching components and per-tool pins without changing legacy fields', () => {
  const second = { name: '__proto__', description: '', inputSchema: {}, title: 'B' };
  const old = [surfaceHash([sample]), toolHash(sample)];
  const base = digestCatalog([sample, second]);
  assert.ok(Object.hasOwn(base.tool_pins_sha384, '__proto__'));
  assert.deepEqual(digestCatalog({ result: { tools: [second, sample] } }), base);
  const a = digestCatalog([{ ...sample, annotations: { readOnlyHint: false } }, second]);
  const b = digestCatalog([{ ...sample, outputSchema: {} }, second]);
  assert.equal(a.contract, base.contract);
  assert.notEqual(a.extras, base.extras);
  assert.notEqual(b.contract, base.contract);
  assert.equal(b.extras, base.extras);
  for (const result of [a, b]) {
    assert.notEqual(result.tool_pins_sha384.read_file, base.tool_pins_sha384.read_file);
    assert.equal(result.tool_pins_sha384.__proto__, base.tool_pins_sha384.__proto__);
  }
  assert.deepEqual([surfaceHash([sample]), toolHash(sample)], old);
});

test('comparison preserves duplicate contracts and errors on ambiguous extras, pins require uniqueness', () => {
  const tools = [{ name: 'search', description: 'Search the web.', title: 'Web search' },
    { name: 'search', description: 'Search the docs.' }];
  const expected = { contract: { digest: 'sha256-+KFZbT1NAvgwjx+ZGq/rkpRMzXZRftl4baxdoEbNKEk=' },
    extras: { digest: 'sha256-OLvwakry0rTasnoOQ+M/r5Vd7NLd5AbXPP0H8CFO7YI=' } };
  assert.deepEqual(digestComponents(tools), expected);
  assert.deepEqual(digestComponents(tools.reverse()), expected);
  assert.throws(() => digestCatalog(tools), { code: 'TSD-NAME' });
  tools[0].title = 'Docs';
  assert.deepEqual(digestComponents(tools), { ...expected, extras: { error: 'TSD-NAME' } });
});

test('bad extras never erase valid contract evidence or silently pass as absent', () => {
  const contract = { digest: digestCatalog([sample]).contract };
  for (const [extra, error] of [[Infinity, 'TSD-NUMBER'], ['\ud800', 'TSD-TEXT']]) {
    const tools = [{ ...sample, extra }];
    assert.deepEqual(digestComponents(tools), { contract, extras: { error } });
    assert.throws(() => digestCatalog(tools), { code: error });
  }
  let nested = 0;
  for (let i = 0; i < 510; i++) nested = [nested];
  assert.ok(digestCatalog([{ ...sample, nested }]).extras);
  assert.deepEqual(digestComponents([{ ...sample, nested: [nested] }]), { contract, extras: { error: 'TSD-DEPTH' } });
  assert.throws(() => digestCatalog({ tools: [], nextCursor: '' }), { code: 'TSD-PAGE' });
  assert.throws(() => digestCatalog({ tools: [], result: { tools: [] } }), { code: 'TSD-TOOL' });
  assert.throws(() => digestCatalog([null]), { code: 'TSD-TOOL' });
  for (const flags of [{ partial: true }, { complete: false }]) {
    const page = { result: { tools: [sample], _meta: { 'app.1mcp/capability-pagination': flags } } };
    for (const fn of [digestCatalog, digestAegisCatalog]) {
      assert.throws(() => fn(page), { code: 'TSD-PAGE' });
      assert.throws(() => fn({ tools: [sample], ...flags }), { code: 'TSD-PAGE' });
    }
    assert.deepEqual(digestComponents(page), digestComponents([sample]));
  }
});

test('reports have fixed roots and disclose one named section only', () => {
  const input = { omega: 'secret', beta: [false, null], alpha: { key: 42 } };
  const seal = sealReport(input);
  assert.equal(seal.root, '1e067db213b9e49d4ca856f8505e48cab1d42b3fd6601bbe48de29deb8b462944f94d67ef93254840ec5529ab6974444');
  assert.equal(sealReport({ alpha: input.alpha, omega: input.omega, beta: input.beta }).root, seal.root);
  input.alpha.key = 1;
  const proof = extractSection(seal, 'alpha');
  assert.equal(proof.value.key, 42);
  assert.doesNotMatch(JSON.stringify(proof), /secret|omega|beta|root/);
  assert.ok(verifySection(proof, seal.root));
  assert.equal(verifySection(proof), false);
  assert.equal(verifySection(proof, sealReport(input).root), false);
  assert.throws(() => extractSection(seal, 'constructor'));
});

test('tree paths reconstruct every leaf for singleton, balanced and unbalanced trees', () => {
  for (const n of [1, 2, 3, 5, 7, 8, 9, 17, 33]) {
    const sections = Object.fromEntries(Array.from({ length: n }, (_, i) => [i ? 'name' + i : '__proto__', { i }]));
    const seal = JSON.parse(JSON.stringify(sealReport(sections)));
    for (const name of Object.keys(sections)) assert.ok(verifySection(extractSection(seal, name), seal.root));
  }
});

test('proofs strictly bind name, position, size, content, format, path and independent root', () => {
  const { root, proofs: { a } } = sealReport({ a: true, b: null, c: 1 });
  for (const change of [{ spec: '' }, { name: 'b' }, { value: false }, { index: 1 }, { index: '0' },
    { count: 4 }, { count: 0 }, { root }, { extra: 'unexpected' }, { siblings: [] },
    { siblings: a.siblings.concat(root) }, { siblings: [...a.siblings].reverse() },
    { siblings: [a.siblings[0].toUpperCase(), a.siblings[1]] }, { siblings: Array(2) }])
    assert.equal(verifySection({ ...a, ...change }, root), false);
  for (const input of [null, [], {}, '', { ...a, value: undefined }]) assert.equal(verifySection(input, root), false);
  for (const invalid of [null, [], {}, { ' ': 1 }, { a: undefined }]) assert.throws(() => sealReport(invalid));
  const oversized = Object.fromEntries(Array.from({ length: 4097 }, (_, i) => [i, null]));
  assert.throws(() => sealReport(oversized), /4096/);
});

test('non-JSON structures and accessors are rejected before canonicalization', () => {
  const cyclic = {};
  cyclic.me = cyclic;
  let called = false;
  const accessor = { get key() { called = true; return true; } };
  for (const v of [cyclic, undefined, Array(1), new Date(), new Map(), 1n, { [Symbol()]: 3 }, accessor]) {
    assert.throws(() => digestCatalog([{ ...sample, extra: v }]), TypeError);
    assert.throws(() => sealReport({ test: v }), TypeError);
  }
  assert.equal(called, false);
});
