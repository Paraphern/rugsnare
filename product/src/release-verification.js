import { execFile } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const registry = 'https://registry.npmjs.org/';
const repository = 'https://github.com/Paraphern/rugsnare';
const workflow = '.github/workflows/npm-provenance.yml';
const ref = 'refs/heads/main';
const provenance = 'https://slsa.dev/provenance/v1';
const publication = 'https://github.com/npm/attestation/tree/main/specs/publish/v0.1';
const npmHelp = 'Use a trusted Node.js installation with npm supporting audit signatures --json --include-attestations (tested with Node.js 24 and npm 11.21.3).';

export const verifyHelp = `Usage: rugsnare verify <archive.tgz> --version <exact version> [--sigstore]
       rugsnare verify <archive.tgz> --version <exact version> --chain base|base-sepolia
       rugsnare verify <file> --version <v> [--chain <name>] --rpc <https URL> --contract <address>

The default checks the npm archive against verified npm and Sigstore attestations.
It needs network access. The archive is neither uploaded nor executed.
${npmHelp}
Explicit --chain, --rpc or --contract selects ReleaseLog. No automatic fallback.
Exit codes: 0 verified, 1 digest mismatch, 2 unable to verify or invalid options.`;

export function verifyOptions(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('-')) {
      if (!arg || values.file) throw new Error(verifyHelp);
      values.file = arg;
      continue;
    }
    const key = arg.slice(2);
    if (!['--version', '--sigstore', '--chain', '--rpc', '--contract'].includes(arg) ||
        Object.hasOwn(values, key)) throw new Error(verifyHelp);
    if (key === 'sigstore') values.sigstore = true;
    else {
      const value = argv[++i];
      if (!value || value.startsWith('-') || /[\x00-\x1f\x7f]/.test(value)) throw new Error(verifyHelp);
      values[key] = value;
    }
  }
  if (!values.file || !values.version) throw new Error(verifyHelp);
  const onchain = Boolean(values.chain || values.contract || values.rpc);
  if (onchain && values.sigstore) throw new Error('Choose either Sigstore or ReleaseLog options.');
  if (!onchain) checkVersion(values.version);
  return { ...values, onchain };
}

function checkVersion(version) {
  if (typeof version !== 'string' || version.length > 128 ||
      version.split('-', 2).length > 1 && version.slice(version.indexOf('-') + 1).split('.').some(p => /^0\d+$/.test(p)) ||
      !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(version))
    throw new Error('Use an exact RugSnare version such as 1.10.1.');
}

// Use the npm CLI shipped with the trusted Node installation. Never resolve a
// verifier relative to the project, a user-supplied path, npx or a shell.
function bundledNpm() {
  const bin = path.dirname(process.execPath);
  const options = [
    path.join(bin, 'npm'),
    path.join(bin, 'node_modules/npm/bin/npm-cli.js'),
    path.resolve(bin, '../lib/node_modules/npm/bin/npm-cli.js'),
    path.resolve(bin, '../libexec/lib/node_modules/npm/bin/npm-cli.js'),
  ];
  for (const candidate of options) {
    try {
      const cli = fs.realpathSync(candidate);
      if (path.basename(cli) === 'npm-cli.js' && fs.statSync(cli).isFile()) return cli;
    } catch { /* Next standard layout. */ }
  }
  throw new Error(npmHelp);
}

// npm's signature auditor verifies the registry's signatures, Sigstore bundles
// and their subjects using npm's own trust roots. It needs a dependency entry,
// not the archive contents. Only these two local manifests are synthesized.
async function audit(version) {
  const cli = bundledNpm();
  const cwd = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'rugsnare-verify-'));
  try {
    const dependency = path.join(cwd, 'node_modules', 'rugsnare');
    await fs.promises.mkdir(dependency, { recursive: true });
    await fs.promises.writeFile(path.join(cwd, 'package.json'),
      JSON.stringify({ name: 'rugsnare-readback', private: true, dependencies: { rugsnare: version } }));
    await fs.promises.writeFile(path.join(dependency, 'package.json'),
      JSON.stringify({ name: 'rugsnare', version }));
    const env = { HOME: cwd, USERPROFILE: cwd, TMPDIR: cwd, TEMP: cwd, TMP: cwd,
      PATH: path.dirname(process.execPath), APPDATA: cwd, LOCALAPPDATA: cwd };
    for (const key of ['SystemRoot', 'WINDIR', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY',
      'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'NODE_USE_ENV_PROXY', 'SSL_CERT_FILE']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    let stdout;
    try {
      ({ stdout } = await run(process.execPath, [
        cli, 'audit', 'signatures', '--json', '--include-attestations', '--ignore-scripts',
        '--registry=' + registry, '--userconfig=' + path.join(cwd, 'user.npmrc'),
        '--globalconfig=' + path.join(cwd, 'global.npmrc'), '--cache=' + path.join(cwd, 'cache'),
        '--fetch-retries=1', '--fetch-retry-mintimeout=1000', '--fetch-timeout=20000',
        '--no-update-notifier', '--no-fund'
      ], { cwd, env, timeout: 90000, killSignal: 'SIGKILL', maxBuffer: 2 * 1024 * 1024, windowsHide: true }));
    } catch (e) {
      // npm errors can contain paths, proxy credentials and untrusted text.
      const reason = e.killed ? 'npm signature verification timed out.' :
        'npm could not verify the package. Check the version, network and registry status.';
      throw new Error(reason + ' ' + npmHelp);
    }
    try { return JSON.parse(stdout); } catch { throw new Error('Invalid npm audit response. ' + npmHelp); }
  } finally {
    await fs.promises.rm(cwd, { force: true, recursive: true, maxRetries: 4 });
  }
}

function requireEvidence(ok, message) {
  if (!ok) throw new Error(message);
}

// This is a policy check on *already verified* npm CLI output. Never use raw
// registry metadata, a user-supplied JSON file or a decoded payload as proof.
export function checkVerifiedReport(report, version) {
  checkVersion(version);
  const empty = list => Array.isArray(list) && list.length === 0;
  requireEvidence(empty(report?.invalid) && empty(report?.missing) &&
    Array.isArray(report?.verified) && report.verified.length === 1,
    'Missing or invalid verified npm attestations. ' + npmHelp);
  const entry = report.verified[0];
  const bundles = entry?.attestationBundles;
  requireEvidence(entry?.name === 'rugsnare' && entry.version === version &&
    entry.registry === registry && ['node_modules/rugsnare', 'node_modules\\rugsnare'].includes(entry.location) &&
    entry.attestations?.provenance?.predicateType === provenance &&
    Array.isArray(bundles) && bundles.length === 2, 'Unexpected npm identity or incomplete evidence.');

  function statement(type) {
    const bundle = bundles.find(b => b?.predicateType === type)?.bundle;
    const envelope = bundle?.dsseEnvelope;
    const material = bundle?.verificationMaterial;
    requireEvidence(envelope?.payloadType === 'application/vnd.in-toto+json' &&
      typeof envelope.payload === 'string' && envelope.signatures?.length === 1 &&
      Boolean(envelope.signatures[0]?.sig) && Array.isArray(material?.tlogEntries) &&
      material.tlogEntries.length > 0, 'Missing signed statement or transparency log entry.');
    let data;
    try { data = JSON.parse(Buffer.from(envelope.payload, 'base64').toString('utf8')); }
    catch { throw new Error('Invalid signed statement.'); }
    const digest = data?.subject?.[0]?.digest?.sha512;
    requireEvidence(data?.predicateType === type && Array.isArray(data.subject) &&
      data.subject.length === 1 && data.subject[0]?.name === 'pkg:npm/rugsnare@' + version &&
      typeof digest === 'string' && /^[a-f0-9]{128}$/.test(digest), 'Unexpected attestation subject.');
    return { digest, material, predicate: data.predicate };
  }
  const published = statement(publication);
  const built = statement(provenance);
  requireEvidence(published.predicate?.name === 'rugsnare' && published.predicate.version === version &&
    published.predicate.registry === 'https://registry.npmjs.org' &&
    published.digest === built.digest, 'Publication and provenance do not agree.');

  const definition = built.predicate?.buildDefinition;
  const source = definition?.externalParameters?.workflow;
  const deps = definition?.resolvedDependencies;
  const commit = deps?.[0]?.digest?.gitCommit;
  const github = definition?.internalParameters?.github;
  requireEvidence(source?.repository === repository && source.path === workflow && source.ref === ref &&
    github?.repository_id === '1395562225' && github.repository_owner_id === '297951147' &&
    Array.isArray(deps) && deps.length === 1 && deps[0]?.uri === 'git+' + repository + '@' + ref &&
    typeof commit === 'string' && /^[a-f0-9]{40}$/.test(commit), 'Unexpected release workflow or source revision.');

  const cert = built.material.certificate ?? built.material.x509CertificateChain?.certificates?.[0];
  let identity;
  try { identity = new X509Certificate(Buffer.from(cert.rawBytes, 'base64')).subjectAltName; }
  catch { throw new Error('Missing or invalid workflow certificate.'); }
  requireEvidence(identity === 'URI:' + repository + '/' + workflow + '@' + ref,
    'Unexpected signing identity for the RugSnare workflow.');
  return { expected: built.digest, commit };
}

export async function verifySigstore({ file, version }) {
  checkVersion(version);
  const before = await fs.promises.stat(file);
  if (!before.isFile()) throw new Error('Expected a regular npm archive file.');
  const { expected, commit } = checkVerifiedReport(await audit(version), version);
  const hash = createHash('sha512');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  const after = await fs.promises.stat(file);
  if (['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].some(key => before[key] !== after[key]))
    throw new Error('The local archive changed during verification.');
  const local = hash.digest('hex');
  return { verdict: local === expected ? 'verified' : 'mismatch', local, expected, commit };
}
