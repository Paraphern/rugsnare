import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cmdExplain } from '../src/explain.js';
import { diagnosticCodes } from '../src/diagnostics.js';
import { targetReasons } from '../src/targets.js';

function read(...args) {
  const output = [];
  cmdExplain(args, line => output.push(line));
  assert.equal(output.length, 1);
  return output[0];
}

test('every runtime reason and text notice has English and Russian help', () => {
  const codes = [...diagnosticCodes, ...Object.keys(targetReasons), 'target-matched',
    'RS_SCHEMA_TITLE', 'RS_DESCRIPTION_SPACING', 'RS_DESCRIPTION_PERIOD', 'RS_DESCRIPTION_CHANGED'];
  for (const lang of ['en', 'ru']) {
    const list = read('list', '--lang', lang);
    assert.deepEqual(list.split('\n').map(line => line.split(' ')[0]).sort(), [...codes].sort());
    for (const code of codes) {
      const help = read('--lang', lang, code);
      assert.ok(help.startsWith(code + '\n'));
      assert.doesNotMatch(help, /undefined|--mode observe|--allow-unsigned-pins/);
      if (lang === 'ru') assert.match(help, /\n[А-ЯЁ].+\n\nЧто произошло\n[А-ЯЁ].+\n\nЧто делать\n[А-ЯЁ]/u);
      else assert.match(help, /\n[A-Z].+\n\nEffect\n[A-Z].+\n\nNext step\n[A-Z]/);
    }
  }
});

test('explain separates blocked requests, warnings, startup failures and unknown outcomes', () => {
  assert.match(read('profile-denied'), /blocked this request before forwarding/);
  assert.match(read('target-changed'), /enforce blocks.*observe only warns/);
  assert.match(read('target-stale', '--lang', 'ru'), /--context.*--once/);
  assert.match(read('target-endpoint'), /stops proxy startup/);
  assert.match(read('target-consumed', '--lang', 'ru'), /двойной записи/);
  assert.match(read('upstream-timeout'), /may have run[\s\S]+Outcome unknown/);
  assert.match(read('upstream-timeout', '--lang', 'ru'), /Результат неизвестен/);
  assert.match(read('RS_DESCRIPTION_PERIOD'), /reviewed-text/);
  assert.match(read('RS_DESCRIPTION_CHANGED'), /quarantines/);
  assert.equal(read('target-changed'), read('target-changed', '--lang', 'en'));
  assert.equal(read(), read('--help'));
  assert.equal(read('--list'), read('list'));
});

test('explain rejects malformed invocations without printing untrusted input', () => {
  for (const argv of [['__proto__'], ['constructor'], ['--lang'], ['--lang', 'PRIVATE_VALUE'],
    ['--lang', 'en', '--lang', 'ru'], ['target-used', 'PRIVATE_VALUE'], ['PRIVATE_VALUE\x1b[0m', '--lang', 'ru']]) {
    assert.throws(() => read(...argv), error => !/PRIVATE_VALUE|\x1b/.test(error.message));
  }
});

test('explain CLI works with unusable local state and does not create operator data', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'rs-explain-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const state = join(cwd, '.rugsnare');
  mkdirSync(state);
  writeFileSync(join(state, 'targets.json'), 'PRIVATE_VALUE');
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  const args = [cli, 'explain', 'target-missing', '--lang', 'ru'];
  const output = execFileSync(process.execPath, args, { cwd, encoding: 'utf8' });
  assert.match(output, /идентификатор назначения/);
  assert.doesNotMatch(output, /PRIVATE_VALUE/);
  const invalid = spawnSync(process.execPath, [cli, 'explain', 'PRIVATE_VALUE'], { cwd, encoding: 'utf8' });
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /explain list/);
  assert.doesNotMatch(invalid.stdout + invalid.stderr, /PRIVATE_VALUE/);
  assert.deepEqual(readdirSync(state), ['targets.json']);
});

test('mode overview covers defaults, scope, recovery and single-use semantics offline', () => {
  for (const lang of ['en', 'ru']) {
    const overview = read('modes', '--lang', lang);
    for (const term of ['--mode', '--target-mode', '--cosmetic-mode', 'off', 'observe', 'enforce', 'strict',
      'reviewed-text', '--once', '--context', 'target list', 'unknown']) assert.ok(overview.includes(term));
  }
  assert.match(read('modes', '--lang', 'ru'), /Запрос может дойти до сервера/);
});

test('default help and every reason stay in English regardless of the host locale', () => {
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  for (const args of [['--help'], ['run', '--help'], ['target', '--help'], ['canary', 'record', '--help'], ['explain', '--help']]) {
    const output = execFileSync(process.execPath, [cli, ...args], {
      encoding: 'utf8', env: { ...process.env, LANG: 'ru_RU.UTF-8', LC_ALL: 'ru_RU.UTF-8' }
    });
    assert.doesNotMatch(output, /\p{Script=Cyrillic}|--lang ru\b/u);
  }
  assert.match(read('--help'), /rugsnare explain target-changed$/);
  assert.match(read('--help', '--lang', 'ru'), /target-changed --lang ru$/);
  for (const code of ['modes', 'list', ...read('list').split('\n').map(line => line.split(' ')[0])]) {
    assert.equal(read(code), read(code, '--lang', 'en'));
    assert.doesNotMatch(read(code), /\p{Script=Cyrillic}/u);
  }
});
