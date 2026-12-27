// Download only. No package code, credentials or command interpolation.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { brotliDecompressSync } from 'node:zlib';

const root = '/bundle';
const env = { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/tmp', TMPDIR: '/tmp' };
const options = { cwd: root, env, stdio: 'ignore', timeout: 150_000, killSignal: 'SIGKILL' };

function check(condition) {
  if (!condition) throw new Error('Rejected');
}

function resolveBin(name, alias) {
  const pkg = path.join(root, 'node_modules', name);
  check(fs.realpathSync(pkg) === pkg);
  const manifest = path.join(pkg, 'package.json');
  check(fs.realpathSync(manifest) === manifest);
  const st = fs.statSync(manifest);
  check(st.isFile() && st.size <= 2 * 1024 * 1024);
  const { name: installed, version, bin } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  check(installed === name && typeof version === 'string' && /^[0-9][0-9A-Za-z.+-]{0,127}$/.test(version));
  let value;
  if (typeof bin === 'string') {
    check(!alias || alias === name.split('/').at(-1));
    value = bin;
  } else {
    check(bin && typeof bin === 'object' && !Array.isArray(bin));
    if (alias) {
      check(Object.hasOwn(bin, alias));
      value = bin[alias];
    } else {
      const paths = new Set(Object.values(bin));
      check(paths.size === 1);
      value = [...paths][0];
    }
  }
  check(typeof value === 'string' && /^[a-zA-Z0-9_@./+-]{1,384}$/.test(value));
  check(!path.isAbsolute(value) && !value.split('/').includes('..'));
  const entry = fs.realpathSync(path.resolve(pkg, value));
  check(entry.startsWith(pkg + '/') && fs.statSync(entry).isFile());
  check(/^\/bundle\/node_modules\/[a-zA-Z0-9_@./+-]{1,600}$/.test(entry));
  if (!/\.(?:[cm]?js)$/.test(entry)) {
    check(!path.extname(entry));
    const fd = fs.openSync(entry, 'r');
    const buf = Buffer.alloc(160);
    try { fs.readSync(fd, buf); } finally { fs.closeSync(fd); }
    check(/^#![^\r\n]*\bnode\b/.test(buf.toString()));
  }
  if (name==='ffmpeg-skill') {
    // Perform the published Linux launcher's first-use unpack in the writable
    // preparation volume. Only the networkless child can run this binary.
    const dir=path.join(pkg,'programs');
    const packed=path.join(dir,'linux-x64.br');
    check(fs.realpathSync(packed)===packed && fs.statSync(packed).isFile() &&
      fs.statSync(packed).size<128*1024*1024);
    const bytes=brotliDecompressSync(fs.readFileSync(packed),{maxOutputLength:128*1024*1024});
    check(bytes.subarray(0,4).toString('hex')==='7f454c46');
    fs.mkdirSync(path.join(dir,version));
    fs.writeFileSync(path.join(dir,version,'ffmpeg-skill'),bytes,{mode:0o755,flag:'wx'});
  }
  return {version, entry};
}

const [name, alias] = process.argv.slice(2);
let status = 11;
try {
  check(process.argv.length === 4 && name.length <= 214);
  check(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name));
  check(fs.realpathSync(root) === root && fs.readdirSync(root).length === 0);
  const npm = execFileSync('npm', ['--version'], {...options, stdio:['ignore','pipe','ignore'], encoding:'utf8'}).trim();
  check(/^\d+\.\d+\.\d+/.test(npm) && Number(npm.split('.')[0]) >= 11);
  // AutoRAG's publisher lock at 954bd41c369f3fbcaa8a7a6c60dafe38eb0dd4c3.
  const sheet='https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz';
  const pin='sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==';
  const special=name==='@autorag/librarian';
  if(special) {
    fs.writeFileSync(root+'/package.json',JSON.stringify({name:'isolated-bundle',private:true,
      dependencies:{[name]:'latest',xlsx:sheet}}),{flag:'wx'});
    options.timeout=250000;
    status=15;
  }
  execFileSync('npm', ['install', '--prefix', root, '--registry=https://registry.npmjs.org/',
    '--cache=/tmp/npm-cache', '--ignore-scripts', '--no-bin-links', '--no-audit', '--no-fund',
    ...(special?['--package-lock=true']:['--no-save','--package-lock=false']), '--omit=dev', '--fetch-retries=1', '--fetch-timeout=30000',
    '--allow-directory=none', '--allow-file=none', '--allow-git=none', special?'--allow-remote=root':'--allow-remote=none',
    ...(special?[]:['--', name + '@latest'])], options);
  if(special) {
    status=13;
    const pkgs=JSON.parse(fs.readFileSync(root+'/package-lock.json','utf8')).packages;
    check(pkgs['node_modules/'+name]?.dependencies?.xlsx===sheet);
    check(pkgs['node_modules/xlsx']?.resolved===sheet && pkgs['node_modules/xlsx'].integrity===pin);
    for(const [key,p] of Object.entries(pkgs)){
      if(!key)continue;
      check(!p.link && (p.resolved?.startsWith('https://registry.npmjs.org/') ||
        (p.resolved===sheet && p.integrity===pin)));
    }
  }
  status = 12;
  check(!alias || /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(alias));
  process.stdout.write(JSON.stringify(resolveBin(name, alias)) + '\n');
} catch {
  process.exitCode = status;
}
