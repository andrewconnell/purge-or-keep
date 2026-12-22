import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';

import { readChangedFiles } from '../src/changed-files.ts';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function list(text: string | Uint8Array) {
  const dir = mkdtempSync(join(tmpdir(), 'changed-files-'));
  dirs.push(dir);
  const file = join(dir, 'changed.txt');
  writeFileSync(file, text);
  return readChangedFiles(file);
}

test('reads one path per line and skips blanks', () => {
  expect(list('b.css\n\na/index.html\nb.css\n')).toEqual({ ok: true, paths: ['a/index.html', 'b.css'] });
});

test('accepts a byte-order mark, CRLF and a leading ./', () => {
  expect(list('\uFEFFa.css\r\n./b.css\r\n')).toEqual({ ok: true, paths: ['a.css', 'b.css'] });
});

test('reads a bare ./ as the host root', () => {
  expect(list('./\n')).toEqual({ ok: true, paths: ['/'] });
});

test('keeps spaces inside a name', () => {
  expect(list('my file.pdf\n')).toEqual({ ok: true, paths: ['my file.pdf'] });
});

test.each(['', '\n\n', '\uFEFF'])('an empty list is not trusted: %j', (text) => {
  expect(list(text)).toEqual({ ok: false, reason: 'the changed-files list is empty' });
});

test('a missing file is not trusted', () => {
  expect(readChangedFiles('/no/such/file')).toMatchObject({
    ok: false,
    reason: expect.stringMatching(/^cannot read changed-files: /),
  });
});

test('a list that is not UTF-8 is not trusted, so no name is silently altered', () => {
  expect(list(Buffer.from('caf\u00e9/index.html\n', 'latin1'))).toEqual({
    ok: false,
    reason: expect.stringMatching(/^cannot read changed-files: .*changed\.txt is not valid UTF-8$/),
  });
});
