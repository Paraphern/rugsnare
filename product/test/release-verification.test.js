import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkVerifiedReport, verifyOptions } from '../src/release-verification.js';

// Public npm CLI output for rugsnare@1.10.0. This exercises the identity
// policy after npm verification. CI also runs the real verifier against npm.
const fixture = readFileSync(new URL('./fixtures/release-policy.json', import.meta.url), 'utf8');
const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const args = ['rugsnare.tgz', '--version', '1.10.1'];
const check = r => checkVerifiedReport(r, '1.10.0');
const run = (...args) => spawnSync(process.execPath, [cli, 'verify', ...args], {encoding:'utf8'});

test('default verification and explicit Sigstore select npm only', () => {
  assert.equal(verifyOptions(args).onchain, false);
  assert.equal(verifyOptions([...args, '--sigstore']).onchain, false);
  assert.equal(verifyOptions(['--version', '1.10.1-rc.3', 'archive']).onchain, false);
  const help = run('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /default checks.*Sigstore/);
  assert.match(help.stdout, /--chain base/);
});
test('legacy contract, network and explicit RPC are opt-ins', () => {
  for (const options of [['--rpc','https://example.com'], ['--contract','0x1234'], ['--chain','base-sepolia'], ['--chain','base']]) {
    assert.equal(verifyOptions([...args, ...options]).onchain, true);
    assert.throws(() => verifyOptions([...args, '--sigstore', ...options]));
  }
  assert.equal(verifyOptions(['archive','--version','custom', '--chain','base']).onchain, true);
});
test('ambiguous and malformed verification requests fail before contacting a service', () => {
  for (const extra of [['--version','2.3.4'], ['--rpc'], ['--sigstore','--sigstore'], ['--unknown'], ['another.tgz']])
    assert.throws(() => verifyOptions([...args, ...extra]));
  for (const version of ['latest','*','file:archive','1.10','1.0.0+build','v1.2.3','1.2.3-01','02.0.0','2.0.0\n'])
    assert.throws(() => verifyOptions(['a.tgz','--version',version]));
  const bad = run(...args, '--sigstore','--chain','base');
  assert.equal(bad.status, 2);
  assert.doesNotMatch(bad.stdout, /VERIFIED|rpc:/);
});
test('verified npm evidence returns the signed digest and exact source revision', () => {
  const report = JSON.parse(fixture);
  const result = check(report);
  assert.equal(result.commit, 'ace485ad0785cab3918cac4bdde767dcc643114c');
  assert.equal(result.expected, '8efc31a2d0955133f96c2a1e145c2cd8e9a8c13b8a29a7ad4116cde6c7e57677158e5fcc6463b788dcbfd6cf893a6ef54ef56f6b8ce2e3de81e8f6ba6d47678e');
  report.verified[0].attestationBundles.reverse();
  assert.deepEqual(check(report), result);
  assert.throws(() => checkVerifiedReport(report, '1.10.1'));
});
for (const [label, change] of Object.entries({
  'missing audit data': r => delete r.verified,
  'missing signature': r => r.missing.push({}),
  'invalid signature': r => r.invalid.push({}),
  'ambiguous identity': (r, e) => r.verified.push(e),
  'wrong package': (_, e) => e.name = 'other',
  'wrong registry': (_, e) => e.registry = 'https://example.com/',
  'wrong dependency': (_, e) => e.location = 'node_modules/other',
  'no provenance summary': (_, e) => delete e.attestations,
  'incomplete evidence': (_, e) => e.attestationBundles.pop(),
  'absent certificate': (_, e, b) => delete b.verificationMaterial.certificate,
  'absent log entry': (_, e, b) => b.verificationMaterial.tlogEntries = [],
  'missing signature value': (_, e, b) => b.dsseEnvelope.signatures = [],
  'malformed payload': (_, e, b) => b.dsseEnvelope.payload = '!',
  'raw unverified registry response': (r, e) => {r.attestations = e.attestationBundles; delete r.verified;},
})) test('reject ' + label, () => {
  const r = JSON.parse(fixture);
  const e = r.verified[0];
  change(r, e, e.attestationBundles[1].bundle);
  assert.throws(() => check(r));
});
for (const [label, change] of Object.entries({
  'wrong subject': d => d.subject[0].name = 'pkg:npm/rugsnare@1.9.0',
  'multiple subjects': d => d.subject.push(d.subject[0]),
  'mismatched hash': d => d.subject[0].digest.sha512 = '0'.repeat(128),
  'wrong predicate': d => d.predicateType = 'unexpected',
  'different repository': (_, b) => b.externalParameters.workflow.repository += '-mirror',
  'different branch': (_, b) => b.externalParameters.workflow.ref = 'refs/heads/other',
  'different workflow': (_, b) => b.externalParameters.workflow.path = '.github/workflows/test.yml',
  'different repository ID': (_, b) => b.internalParameters.github.repository_id = '0',
  'different owner ID': (_, b) => b.internalParameters.github.repository_owner_id = '0',
  'wrong source': (_, b) => b.resolvedDependencies[0].uri += '-other',
  'invalid source commit': (_, b) => b.resolvedDependencies[0].digest.gitCommit = 'head',
})) test('reject provenance with ' + label, () => {
  const r = JSON.parse(fixture);
  const envelope = r.verified[0].attestationBundles[1].bundle.dsseEnvelope;
  const data = JSON.parse(Buffer.from(envelope.payload,'base64'));
  change(data, data.predicate.buildDefinition);
  envelope.payload = Buffer.from(JSON.stringify(data)).toString('base64');
  assert.throws(() => check(r));
});
