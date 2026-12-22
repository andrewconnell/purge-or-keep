import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';

import { parseDeployLog, readHugoLogs, reconcileTarget } from '../src/hugo-logs.ts';

// The line formats Hugo 0.169.0 prints, with example.com-style data.
const SITE_DRY = `Deploying to target "site" (azblob://$web)
Identified 3 file(s) to upload, totaling 2.4 kB, and 2 file(s) to delete.
[DRY RUN] Would upload: index.xml (925 B, Content-Type: "application/rss+xml"): size differs
[DRY RUN] Would upload: posts/two/index.html (38 B, Content-Type: "text/html"): md5 differs
[DRY RUN] Would upload: posts/a (b)/index.md (18 B, Cache-Control: "max-age=60", Content-Type: "text/markdown"): not found at target
[DRY RUN] Would delete posts/old/index.html
[DRY RUN] Would delete posts/old/index.md
Success!
Success!
`;
const SITE_REAL = `Deploying to target "site" (azblob://$web)
Identified 3 file(s) to upload, totaling 2.4 kB, and 2 file(s) to delete.
Success!
Success!
`;
const SKIPPED =
  'WARN  Skipping 1 deletes because it is more than --maxDeletes (0). If this is expected, set --maxDeletes to a larger number, or -1 to disable this check.';
const ASSETS_SKIP = `Deploying to target "assets" (azblob://$web)
Identified 1 file(s) to upload, totaling 4 B, and 1 file(s) to delete.
[DRY RUN] Would upload: js/app.js (2 B, Content-Type: "text/javascript"): not found at target
${SKIPPED}
Success!
Success!
`;
const ASSETS_SKIP_REAL = `Deploying to target "assets" (azblob://$web)
Identified 1 file(s) to upload, totaling 4 B, and 1 file(s) to delete.
${SKIPPED}
Success!
Success!
`;
const NO_CHANGES = `Deploying to target "site" (azblob://$web)
No changes required.
`;
// A blob whose name holds a literal `%` can never be deleted from Azure,
// because the driver escapes the `%` and the delete misses.
const STUCK_DRY = `Deploying to target "site" (azblob://$web)
Identified 1 file(s) to upload, totaling 34 kB, and 1 file(s) to delete.
[DRY RUN] Would upload: posts/rss.xml (34 kB, Content-Type: "application/rss+xml"): md5 differs
[DRY RUN] Would delete posts/caf%C3%A9/index.html
Success!
Success!
`;
const STUCK_REAL = `Deploying to target "site" (azblob://$web)
Identified 1 file(s) to upload, totaling 34 kB, and 1 file(s) to delete.
WARN  Failed to delete "posts/caf%C3%A9/index.html" because it wasn't found: blob (key "posts/caf%C3%A9/index.html") (code=NotFound): DELETE https://storage.example.com/$web/posts/caf__0x25__C3__0x25__A9/index.html
--------------------------------------------------------------------------------
RESPONSE 404: 404 The specified blob does not exist.
ERROR CODE: BlobNotFound
--------------------------------------------------------------------------------
Success!
Success!
`;

describe('parseDeployLog', () => {
  test('reads uploads, deletes and the summary', () => {
    expect(parseDeployLog(SITE_DRY)).toMatchObject({
      target: 'site',
      identifiedUploads: 3,
      identifiedDeletes: 2,
      uploads: ['index.xml', 'posts/two/index.html', 'posts/a (b)/index.md'],
      deletes: ['posts/old/index.html', 'posts/old/index.md'],
      successes: 2,
      stray: null,
      errors: [],
    });
  });

  test('reads skipped deletes from the WARN line', () => {
    expect(parseDeployLog(ASSETS_SKIP).skippedDeletes).toBe(1);
  });

  test('reads deletes the deploy could not find', () => {
    const log = parseDeployLog(STUCK_REAL);
    expect(log.notFoundDeletes).toEqual(['posts/caf%C3%A9/index.html']);
    expect(log.errors).toEqual([]);
  });

  // Trimming it would purge the URL of a different file.
  test.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ])('keeps the whitespace that ends a deleted name, with %s line endings', (_name, eol) => {
    const text = '[DRY RUN] Would delete a.pdf \n[DRY RUN] Would delete b.pdf\t\n[DRY RUN] Would delete c.pdf\n';
    const log = parseDeployLog(text.replaceAll('\n', eol));
    expect(log.deletes).toEqual(['a.pdf ', 'b.pdf\t', 'c.pdf']);
    expect(log.errors).toEqual([]);
  });

  test('reads a log without a final newline', () => {
    expect(parseDeployLog(SITE_DRY.trimEnd())).toEqual(parseDeployLog(SITE_DRY));
  });

  test('strips terminal colour codes', () => {
    const log = parseDeployLog('\u001b[33mDeploying to target "site" (x)\u001b[0m\nNo changes required.\n');
    expect(log.target).toBe('site');
    expect(log.summary).toBe('No changes required.');
  });

  test('flags an unrecognised dry-run line', () => {
    const log = parseDeployLog(SITE_DRY + '[DRY RUN] Would invalidate CloudFront CDN with ID x\n');
    expect(log.errors[0]).toMatch(/unrecognised dry-run line/);
  });

  test('flags an upload line with an unknown reason', () => {
    const log = parseDeployLog('[DRY RUN] Would upload: a.html (1 B): because\n');
    expect(log.uploads).toEqual([]);
    expect(log.errors).toHaveLength(1);
  });

  test('flags reported errors, repeated summaries and a second target', () => {
    expect(parseDeployLog('Encountered 2 errors.\n').errors[0]).toMatch(/Encountered/);
    expect(parseDeployLog(NO_CHANGES + NO_CHANGES).errors[0]).toMatch(/more than one summary/);
    expect(parseDeployLog(NO_CHANGES + NO_CHANGES.replace('"site"', '"assets"')).errors[0]).toMatch(
      /more than one target/,
    );
  });
});

describe('reconcileTarget', () => {
  const run = (dry: string, real: string) => reconcileTarget('t', parseDeployLog(dry), parseDeployLog(real));

  test('returns the dry run paths when the deploy matches', () => {
    expect(run(SITE_DRY, SITE_REAL)).toMatchObject({
      ok: true,
      delta: {
        uploads: ['index.xml', 'posts/two/index.html', 'posts/a (b)/index.md'],
        deletes: ['posts/old/index.html', 'posts/old/index.md'],
      },
    });
  });

  test('drops deletes the deploy skipped under --maxDeletes', () => {
    expect(run(ASSETS_SKIP, ASSETS_SKIP_REAL)).toMatchObject({
      ok: true,
      delta: { uploads: ['js/app.js'], deletes: [] },
    });
  });

  test('drops deletes the deploy could not find', () => {
    expect(run(STUCK_DRY, STUCK_REAL)).toMatchObject({
      ok: true,
      delta: { uploads: ['posts/rss.xml'], deletes: [] },
    });
  });

  test('drops a delete the deploy could not find when its name ends in a space', () => {
    const spaced = (log: string) => log.replaceAll('index.html', 'index.html ');
    expect(run(spaced(STUCK_DRY), spaced(STUCK_REAL))).toMatchObject({
      ok: true,
      delta: { deletes: [] },
    });
  });

  // Hugo prints a name as it is, so a newline in one spreads it over two
  // lines, and the first alone is a different file's name.
  const oneDelete = (name: string, eol = '\n') =>
    [
      'Deploying to target "site" (azblob://$web)',
      'Identified 0 file(s) to upload, totaling 0 B, and 1 file(s) to delete.',
      `[DRY RUN] Would delete ${name}`,
      'Success!',
      'Success!',
      '',
    ].join(eol);
  const oneDeleted = (eol = '\n') => oneDelete('x', eol).replace(`[DRY RUN] Would delete x${eol}`, '');

  test.each(['old\nb.html', 'old\n', 'old\n ', 'old\nWARN  b', 'old\nDeploying to target "site" (x)', 'old\nb\nDeploying to target "site" (x)'])(
    'fails on a deleted name holding a newline: %j',
    (name) => {
      expect(run(oneDelete(name), oneDeleted())).toEqual({
        ok: false,
        reason: expect.stringMatching(/^t: dry run: unrecognised line after the summary: /),
      });
    },
  );

  test('fails on a deleted name whose second line reads as a failed delete', () => {
    const name = 'old\nWARN  Failed to delete "q" because it wasn\'t found: z';
    expect(run(oneDelete(name), oneDeleted())).toEqual({
      ok: false,
      reason: 't: dry run reports a failed delete of "q", which only a real deploy can',
    });
  });

  test('fails on a deleted name whose second line reads as Success!', () => {
    expect(run(oneDelete('old\nSuccess!'), oneDeleted())).toEqual({
      ok: false,
      reason: 't: dry run and deploy report Success! a different number of times',
    });
  });

  test('fails on a deleted name holding a newline in a CRLF log', () => {
    expect(run(oneDelete('old\nb.html', '\r\n'), oneDeleted('\r\n'))).toEqual({
      ok: false,
      reason: expect.stringMatching(/unrecognised dry-run line/),
    });
  });

  test('fails on a deleted name that ends in a carriage return', () => {
    expect(run(oneDelete('old\r'), oneDeleted())).toEqual({
      ok: false,
      reason: expect.stringMatching(/unrecognised dry-run line/),
    });
  });

  test('accepts other output before the summary', () => {
    const noise = (log: string) => `WARN  a config key is deprecated\n\n${log}`;
    expect(run(noise(SITE_DRY), noise(SITE_REAL))).toMatchObject({ ok: true });
  });

  test('an unchanged target has an empty delta', () => {
    expect(run(NO_CHANGES, NO_CHANGES)).toEqual({ ok: true, delta: { target: 'site', uploads: [], deletes: [] } });
  });

  const noSummary = 'Deploying to target "site" (azblob://$web)\n';
  const withFileLine = NO_CHANGES + '[DRY RUN] Would delete a.html\n';
  const failures: [string, string, string, RegExp][] = [
    ['summaries differ', SITE_DRY, SITE_REAL.replace('3 file(s) to upload', '4 file(s) to upload'), /remote changed/],
    ['dry run changed, deploy did not', SITE_DRY, NO_CHANGES, /remote changed/],
    ['a file line is missing', SITE_DRY.replace(/^\[DRY RUN\] Would upload: index\.xml.*\n/m, ''), SITE_REAL, /listed 2 uploads/],
    ['a delete line is missing', SITE_DRY.replace(/^\[DRY RUN\] Would delete posts\/old\/index\.md\n/m, ''), SITE_REAL, /listed 1 deletes/],
    ['the dry run reported errors', SITE_DRY + 'Encountered 1 errors.\n', SITE_REAL, /^t: dry run: Encountered/],
    ['the deploy reported errors', SITE_DRY, SITE_REAL + 'Encountered 1 errors.\n', /^t: deploy: Encountered/],
    ['the dry run has no summary', noSummary, SITE_REAL, /dry run has no summary/],
    ['the deploy has no summary', SITE_DRY, noSummary, /deploy has no summary/],
    ['"No changes" comes with file lines', withFileLine, NO_CHANGES, /with file lines/],
    ['the dry run did not succeed', SITE_DRY.replaceAll('Success!\n', ''), SITE_REAL, /dry run did not report Success/],
    ['the deploy did not succeed', SITE_DRY, SITE_REAL.replaceAll('Success!\n', ''), /deploy did not report Success/],
    ['the dry run is empty', '', SITE_REAL, /no "Deploying to target"/],
    ['the deploy log is empty', SITE_DRY, '', /no "Deploying to target"/],
    ['targets differ', SITE_DRY, SITE_REAL.replace('"site"', '"assets"'), /targeted/],
    ['only the deploy skipped deletes', SITE_DRY, SITE_REAL.replace('Success!', 'WARN  Skipping 2 deletes because it is more than --maxDeletes (0).\nSuccess!'), /deploy skipped deletes/],
    ['the deploy could not find a delete the dry run did not list', SITE_DRY, SITE_REAL.replace('Success!', 'WARN  Failed to delete "other.html" because it wasn\'t found: x\nSuccess!'), /not in the dry run/],
    ['only the dry run skipped deletes', ASSETS_SKIP, ASSETS_SKIP_REAL.replace(/^WARN.*\n/m, ''), /dry run skipped deletes/],
    ['the skipped count disagrees with the summary', ASSETS_SKIP.replace('Skipping 1', 'Skipping 2'), ASSETS_SKIP_REAL, /inconsistent skipped-delete/],
  ];
  test.each(failures)('fails when %s', (_name, dry, real, reason) => {
    expect(run(dry, real)).toEqual({ ok: false, reason: expect.stringMatching(reason) });
  });
});

describe('readHugoLogs', () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
  const dirWith = (files: Record<string, string | Uint8Array>) => {
    const d = mkdtempSync(join(tmpdir(), 'hugo-logs-'));
    dirs.push(d);
    for (const [n, c] of Object.entries(files)) writeFileSync(join(d, n), c);
    return d;
  };

  const PAGES_DRY = `Deploying to target "site" (azblob://$web)
Identified 1 file(s) to upload, totaling 4 B, and 1 file(s) to delete.
[DRY RUN] Would upload: about/index.html (4 B, Content-Type: "text/html"): md5 differs
[DRY RUN] Would delete old/index.html
Success!
`;
  const PAGES_REAL = `Deploying to target "site" (azblob://$web)
Identified 1 file(s) to upload, totaling 4 B, and 1 file(s) to delete.
Success!
`;

  test('merges every target pair', () => {
    const dir = dirWith({
      'assets.dryrun.log': ASSETS_SKIP,
      'assets.deploy.log': ASSETS_SKIP_REAL,
      'site.dryrun.log': PAGES_DRY,
      'site.deploy.log': PAGES_REAL,
    });
    expect(readHugoLogs(dir)).toEqual({ ok: true, paths: ['about/index.html', 'js/app.js', 'old/index.html'] });
  });

  test('lists a path that two targets changed once', () => {
    const dir = dirWith({
      'a.dryrun.log': PAGES_DRY,
      'a.deploy.log': PAGES_REAL,
      'b.dryrun.log': PAGES_DRY,
      'b.deploy.log': PAGES_REAL,
    });
    expect(readHugoLogs(dir)).toEqual({ ok: true, paths: ['about/index.html', 'old/index.html'] });
  });

  test('returns a deleted name with the space that ends it', () => {
    const dir = dirWith({
      'site.dryrun.log': PAGES_DRY.replace('old/index.html', 'old/a.pdf '),
      'site.deploy.log': PAGES_REAL,
    });
    expect(readHugoLogs(dir)).toEqual({ ok: true, paths: ['about/index.html', 'old/a.pdf '] });
  });

  test('fails the whole set when one target fails', () => {
    const dir = dirWith({
      'assets.dryrun.log': ASSETS_SKIP,
      'assets.deploy.log': ASSETS_SKIP_REAL,
      'site.dryrun.log': PAGES_DRY,
      'site.deploy.log': NO_CHANGES,
    });
    expect(readHugoLogs(dir)).toEqual({ ok: false, reason: expect.stringMatching(/^site: remote changed/) });
  });

  test.each<[string, Record<string, string>, RegExp]>([
    ['the folder is empty', {}, /^no hugo deploy logs/],
    ['a dry-run log is alone', { 'site.dryrun.log': SITE_DRY }, /^site: dry-run log has no deploy log$/],
    ['a deploy log is alone', { 'site.deploy.log': SITE_REAL }, /^site: deploy log has no dry-run log$/],
  ])('fails when %s', (_name, files, reason) => {
    expect(readHugoLogs(dirWith(files))).toEqual({ ok: false, reason: expect.stringMatching(reason) });
  });

  test('fails on a missing folder', () => {
    expect(readHugoLogs('/no/such/folder')).toEqual({ ok: false, reason: expect.stringMatching(/^cannot read hugo-logs: /) });
  });

  test('fails on a log it cannot read', () => {
    const dir = dirWith({ 'site.deploy.log': SITE_REAL });
    mkdirSync(join(dir, 'site.dryrun.log'));
    expect(readHugoLogs(dir)).toEqual({ ok: false, reason: expect.stringMatching(/^cannot read hugo-logs: /) });
  });

  test('fails on a log that is not UTF-8, so no name is silently altered', () => {
    const dir = dirWith({
      'site.dryrun.log': Buffer.from(PAGES_DRY.replace('about/', 'caf\u00e9/'), 'latin1'),
      'site.deploy.log': PAGES_REAL,
    });
    expect(readHugoLogs(dir)).toEqual({
      ok: false,
      reason: expect.stringMatching(/^cannot read hugo-logs: .*site\.dryrun\.log is not valid UTF-8$/),
    });
  });
});
