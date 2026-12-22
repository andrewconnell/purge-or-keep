import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { checkTree, findZoneIds } from './no-zone-ids.mts';

const REPO_ROOT = resolve(import.meta.dirname, '..');

// Built at run time so this file, which the tree check also scans,
// holds no 32-hex token of its own.
const ID = ['9f1c2b3a', '4d5e6f70', '8192a3b4', 'c5d6e7f8'].join('');

test('flags a 32-hex token as a Cloudflare id', () => {
  assert.deepEqual(findZoneIds('test/a.yml', `base-urls: https://example.com\nzone-id: ${ID}\n`), [
    { file: 'test/a.yml', line: 2, match: ID },
  ]);
});

test('flags uppercase hex too', () => {
  assert.deepEqual(findZoneIds('a.md', `id ${ID.toUpperCase()}.`), [
    { file: 'a.md', line: 1, match: ID.toUpperCase() },
  ]);
});

test('allows the spec placeholder', () => {
  assert.deepEqual(findZoneIds('a.yml', 'zone-id: 0123456789abcdef0123456789abcdef'), []);
});

test('ignores 40-hex git SHAs and other longer hex runs', () => {
  assert.deepEqual(
    findZoneIds('w.yml', 'uses: a/b@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1'),
    [],
  );
  assert.deepEqual(findZoneIds('x.txt', 'a'.repeat(33)), []);
});

test('skips package-lock.json and actions.lock', () => {
  const text = `x ${ID}`;
  assert.deepEqual(findZoneIds('package-lock.json', text), []);
  assert.deepEqual(findZoneIds('.github/workflows/actions.lock', text), []);
});

test('skips binary content', () => {
  assert.deepEqual(findZoneIds('logo.png', `\0PNG ${ID}`), []);
});

test('the tracked tree is clean', () => {
  assert.deepEqual(checkTree(REPO_ROOT), []);
});

test('the CLI exits 0 on the clean tree', () => {
  const r = spawnSync(process.execPath, ['scripts/no-zone-ids.mts'], { cwd: REPO_ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
