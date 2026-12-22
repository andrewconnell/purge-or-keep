import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { ALLOWED_ISSUES, checkTree, findIssueRefs, findZoneIds } from './no-zone-ids.mts';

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

// Built at run time for the same reason as ID.
const ref = (before: string, number = '456' + '7') => before + number;

test('flags issue references of three or more digits', () => {
  for (const text of [
    ref('#'),
    ref('#', '45' + '6'),
    ref('issue '),
    ref('Issue #'),
    ref('issues/'),
    ref('issue-'),
    ref('owner/repo#'),
    ref('GH-'),
    ref('pull/'),
    ref('https://github.com/andrewconnell/some-repo/pull/'),
    ref('https://github.com/andrewconnell/some-repo/issues/'),
    ref('issue ', '04' + '56'),
  ]) {
    const found = findIssueRefs('a.md', `one\nsee ${text}, two`, []);
    assert.equal(found.length, 1, text);
    assert.equal(found[0]!.line, 2);
    assert.ok(text.endsWith(found[0]!.match), `${text}: ${found[0]!.match}`);
  }
});

test('ignores short numbers, padded branch names and HTML entities', () => {
  for (const text of ['#12', 'issue 12', 'issue-005-docs', '&#' + '8212;', '#anchor', '1234 issues', 'v' + '1234']) {
    assert.deepEqual(findIssueRefs('a.md', text, []), [], text);
  }
});

test('allows a link into a public repo, with its number as the text', () => {
  for (const repo of ['gohugoio/hugo', 'andrewconnell/purge-or-keep', 'andrewconnell/zonekeeper']) {
    for (const kind of ['issues/', 'pull/']) {
      const url = ref(`https://github.com/${repo}/${kind}`);
      assert.deepEqual(findIssueRefs('a.md', `see ${url}.`, []), [], url);
      assert.deepEqual(findIssueRefs('a.md', `[${ref('#')}](${url})`, []), [], url);
      assert.equal(findIssueRefs('a.md', `[${ref('#', '98' + '76')}](${url})`, []).length, 1, url);
      assert.equal(findIssueRefs('a.md', `${url} and ${ref('#')}`, []).length, 1, url);
    }
  }
});

test('takes # and digits for a color in a .css file, outside comments', () => {
  const css = ['a { color: ', '; }\n/* see\n', ' */'];
  assert.deepEqual(findIssueRefs('a.css', css[0] + ref('#') + css[1] + css[2], []), []);
  const found = findIssueRefs('a.css', css[0] + ref('#') + css[1] + ref('#') + css[2], []);
  assert.deepEqual(found.map((v) => v.line), [3]);
  assert.equal(findIssueRefs('a.md', css[0] + ref('#'), []).length, 1);
});

test('skips issue references in lockfiles and binary content', () => {
  assert.deepEqual(findIssueRefs('package-lock.json', ref('#'), []), []);
  assert.deepEqual(findIssueRefs('logo.png', `\0${ref('#')}`, []), []);
});

test('an allowlist entry covers its number, in its file only when it names one', () => {
  const text = ref('see #');
  const number = ref('');
  const reason = 'an upstream link';
  assert.deepEqual(findIssueRefs('a.md', text, [{ number, file: 'a.md', reason }]), []);
  assert.deepEqual(findIssueRefs('a.md', text, [{ number, reason }]), []);
  assert.equal(findIssueRefs('b.md', text, [{ number, file: 'a.md', reason }]).length, 1);
  assert.equal(findIssueRefs('a.md', `${text}8`, [{ number, reason }]).length, 1);
});

test('every allowlist entry has a reason', () => {
  for (const entry of ALLOWED_ISSUES) assert.ok(entry.reason.trim(), entry.number);
});

test('the tracked tree is clean', () => {
  assert.deepEqual(checkTree(REPO_ROOT), []);
});

test('the CLI exits 0 on the clean tree', () => {
  const r = spawnSync(process.execPath, ['scripts/no-zone-ids.mts'], { cwd: REPO_ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
