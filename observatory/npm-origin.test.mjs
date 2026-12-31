import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {installedEvidence} from './prepare.mjs';

const sri = n => 'sha512-' + Buffer.alloc(64,n).toString('base64');
const top = 'node_modules/@lab/one';
const child = top + '/node_modules/two';

function fixture(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'npm-origin-')));
  t.after(() => fs.rmSync(base, {recursive:true, force:true}));
  const pkg = (key, name, version) => {
    fs.mkdirSync(path.join(base,key), {recursive:true});
    fs.writeFileSync(path.join(base,key,'package.json'), JSON.stringify({name,version}));
  };
  pkg(top,'@lab/one','1.0.0');
  pkg(child,'two','2.0.0');
  const data = {
    [top]:{version:'1.0.0',integrity:sri(1),resolved:'https://example.invalid/fixture'},
    [child]:{version:'2.0.0',integrity:sri(2)}
  };
  const save = packages => fs.writeFileSync(path.join(base,'node_modules','.package-lock.json'),
    JSON.stringify({lockfileVersion:3,packages}));
  save(data);
  return {base,pkg,data,save,read:() => installedEvidence(base)};
}

test('npm inventory of scopes and nested packages is order-independent and only emits aggregates', t => {
  const {data,save,read} = fixture(t);
  const a = read();
  assert.equal(a.kind,'npm-v1');
  assert.equal(a.count,2);
  assert.deepEqual(Object.keys(a).sort(),['count','distributionSet','kind','versionSet']);
  assert.match(a.versionSet,/^[a-f0-9]{64}$/);
  assert.match(a.distributionSet,/^[a-f0-9]{64}$/);
  save(Object.fromEntries(Object.entries(data).reverse()));
  assert.deepEqual(read(),a);
});

test('npm versions and distribution digests detect distinct changes', t => {
  const {data,pkg,save,read} = fixture(t);
  const a = read();
  data[child].integrity = sri(3);
  save(data);
  const b = read();
  assert.equal(b.versionSet,a.versionSet);
  assert.notEqual(b.distributionSet,a.distributionSet);
  assert.ok(b.distributionSet);
  pkg(child,'two','2.0.1');
  assert.equal(read().distributionSet,null);
  data[child].version = '2.0.1';
  save(data);
  const c = read();
  assert.notEqual(c.versionSet,b.versionSet);
  assert.ok(c.distributionSet);
  assert.notEqual(c.distributionSet,b.distributionSet);
});

test('a missing, incomplete or inconsistent hidden lock cannot yield an archive digest', t => {
  const {data,save,read,base} = fixture(t);
  const expected = {...read(),distributionSet:null};
  fs.unlinkSync(path.join(base,'node_modules','.package-lock.json'));
  assert.deepEqual(read(),expected);
  for (const change of [{name:'other'}, {version:'9'}, {link:true}, {integrity:undefined},
    {integrity:'sha512-Zg=='}, {integrity:sri(1)+'\n'}, {integrity:'sha1-' + sri(2).slice(7)}]) {
    save({...data,[child]:{...data[child],...change}});
    assert.deepEqual(read(),expected);
  }
  for (const invalid of [{[top]:data[top]}, {...data,extra:data[top]},
    {[top]:data[top],wrong:data[child]}]) {
    save(invalid);
    assert.deepEqual(read(),expected);
  }
});

test('a partial or malformed installed inventory produces no receipt', t => {
  const {base,pkg,read} = fixture(t);
  pkg(child,'two','invalid version');
  assert.equal(read(),null);
  fs.unlinkSync(path.join(base,child,'package.json'));
  assert.equal(read(),null);
  fs.rmSync(path.join(base,'node_modules'),{recursive:true});
  assert.equal(read(),null);
});
