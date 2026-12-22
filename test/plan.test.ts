import { describe, expect, test } from 'vitest';

import type { ChangeResult } from '../src/changes.ts';
import { planPurge, type PlanOptions, urlPathsFor } from '../src/plan.ts';

const BASE = 'https://example.com';
const OPTS: PlanOptions = {
  baseUrls: [BASE],
  indexDocument: 'index.html',
  maxUrls: 1500,
  batchSize: 100,
  queryStrings: 'ignored',
};

const changed = (paths: string[]): ChangeResult => ({ ok: true, paths });
const plan = (paths: string[], over: Partial<PlanOptions> = {}) => planPurge(changed(paths), { ...OPTS, ...over });

/** The plan, which the test expects to be a selective purge. */
const selective = (paths: string[], over: Partial<PlanOptions> = {}) => {
  const p = plan(paths, over);
  if (p.mode !== 'urls') throw new Error(p.reason);
  return p;
};

describe('urlPathsFor', () => {
  test('a directory page maps to its slash, index and slashless forms', () => {
    expect(urlPathsFor('blog/first-post/index.html', 'index.html')).toEqual([
      '/blog/first-post/',
      '/blog/first-post/index.html',
      '/blog/first-post',
    ]);
  });

  test('the home page maps to / and /index.html', () => {
    expect(urlPathsFor('index.html', 'index.html')).toEqual(['/', '/index.html']);
  });

  test.each(['blog/first-post/index.md', 'data/list.json', 'sitemap.xml', 'llms-full.txt', 'index.html/x.png'])(
    '%s maps to itself',
    (file) => {
      expect(urlPathsFor(file, 'index.html')).toEqual([`/${file}`]);
    },
  );

  test.each([
    ['blog/', ['/blog/', '/blog/index.html', '/blog']], // stripIndexHTML, rsync folders
    ['/', ['/', '/index.html']], // the root, from ./
    ['about.html', ['/about.html', '/about']],
    ['a/b.html', ['/a/b.html', '/a/b']],
    ['a/index.html', ['/a/', '/a/index.html', '/a']],
  ])('%s maps to its URLs', (file, urls) => {
    expect(urlPathsFor(file, 'index.html')).toEqual(urls);
  });

  test('without an index document, a folder has no index form', () => {
    expect(urlPathsFor('blog/', '')).toEqual(['/blog/', '/blog']);
    expect(urlPathsFor('/', '')).toEqual(['/']);
  });

  test('without an index document, index.html is an ordinary page', () => {
    expect(urlPathsFor('a/index.html', '')).toEqual(['/a/index.html', '/a/index']);
  });

  test('a file named only .html has no extensionless form', () => {
    expect(urlPathsFor('a/.html', 'index.html')).toEqual(['/a/.html']);
  });

  test.each([
    ['tags/Blue Green/feed.xml', '/tags/Blue%20Green/feed.xml'],
    ['a/b+c.png', '/a/b+c.png'],
  ])('%s is encoded as a URL parser encodes it', (file, url) => {
    expect(urlPathsFor(file, 'index.html')).toEqual([url]);
  });

  test.each(['/a.css', 'https://example.com/a.css', 'a//b', '../a', 'a%20b', 'a?b'])('%s is ambiguous', (file) => {
    expect(urlPathsFor(file, 'index.html')).toBeNull();
  });

  test.each(['', '//', 'a//', 'a#b', 'a\\b', 'a/../b', './a', 'a\u0001b', 'a\u007fb'])(
    '%j is ambiguous',
    (file) => {
      expect(urlPathsFor(file, 'index.html')).toBeNull();
    },
  );

  // Hugo's relURL writes the escapes in lowercase, a URL parser does not.
  test.each([
    ['média/Été & co.txt', ['/m%C3%A9dia/%C3%89t%C3%A9%20&%20co.txt', '/m%c3%a9dia/%c3%89t%c3%a9%20&%20co.txt']],
    ['A<B>^{}.txt', ['/A%3CB%3E%5E%7B%7D.txt', '/A%3cB%3e%5e%7b%7d.txt']],
    ['é/index.html', ['/%C3%A9/', '/%C3%A9/index.html', '/%C3%A9', '/%c3%a9/', '/%c3%a9/index.html', '/%c3%a9']],
  ])('%s is also purged with lowercase escapes', (file, urls) => {
    expect(urlPathsFor(file, 'index.html')).toEqual(urls);
  });

  // Hugo percent-encodes these in some links, a URL parser never does.
  test.each(['!', "'", '(', ')', '*', '[', ']', '|'])('a name holding %s is ambiguous', (char) => {
    for (const file of [`a${char}b.png`, `a ${char}/index.html`]) {
      expect(urlPathsFor(file, 'index.html')).toBeNull();
    }
  });

  test('escapes without a letter, or no escapes, give one URL', () => {
    expect(urlPathsFor('a "$&+,-.:;=@_`~b', 'index.html')).toEqual(['/a%20%22$&+,-.:;=@_%60~b']);
  });

  test.each([' a.css', 'a.css ', 'a/index.html\t'])('%j has outer whitespace, so it is ambiguous', (file) => {
    expect(urlPathsFor(file, 'index.html')).toBeNull();
  });
});

describe('planPurge', () => {
  test('purges the URLs of every changed file under every base URL', () => {
    const p = selective(['old/index.html', 'data/list.json', 'index.html'], {
      baseUrls: [BASE, 'https://www.example.com/'],
    });
    const paths = ['/data/list.json', '/', '/index.html', '/old/', '/old/index.html', '/old'];
    expect(p.urls).toEqual([BASE, 'https://www.example.com'].flatMap((o) => paths.map((path) => o + path)));
    expect(p.paths).toEqual(['data/list.json', 'index.html', 'old/index.html']);
    expect(p.reason).toBe('3 changed files map to 12 URLs');
  });

  test.each([
    ['a /index.html', ['/a%20/', '/a%20/index.html', '/a%20']],
    ['a /', ['/a%20/', '/a%20/index.html', '/a%20']],
    ['about .html', ['/about%20.html', '/about%20']],
  ])('a name or folder ending in a space keeps it in every URL: %j', (file, paths) => {
    expect(selective([file]).urls).toEqual(paths.map((path) => BASE + path));
  });

  test('varied keeps a trailing space in URLs and prefixes', () => {
    const p = selective(['a /index.html', 'about .html'], { queryStrings: 'varied' });
    expect(p.urls).toEqual(
      ['/a%20/', '/a%20/index.html', '/a%20', '/about%20.html', '/about%20'].map((path) => BASE + path),
    );
    expect(p.prefixes).toEqual(['example.com/a%20', 'example.com/about%20.html', 'example.com/about%20']);
  });

  test('batches URLs to the batch size', () => {
    const p = selective(Array.from({ length: 250 }, (_, i) => `img/${i}.png`));
    expect(p.urlBatches.map((b) => b.length)).toEqual([100, 100, 50]);
    expect(p.urlBatches.flat()).toEqual(p.urls);
    expect(p.prefixBatches).toEqual([]);
  });

  test('a repeated path or base URL is purged once', () => {
    const p = selective(['x.css', 'x.css'], { baseUrls: [BASE, `${BASE}/`] });
    expect(p.urls).toEqual([`${BASE}/x.css`]);
    expect(p.paths).toEqual(['x.css']);
  });

  test('no changed file means nothing to purge', () => {
    expect(plan([])).toEqual({ mode: 'none', reason: 'the deploy changed no files', paths: [] });
  });

  test('an unknown set of changes purges everything', () => {
    expect(planPurge({ ok: false, reason: 'no logs' }, OPTS)).toEqual({
      mode: 'everything',
      reason: 'cannot tell what changed: no logs',
      paths: [],
    });
  });

  test.each<[Partial<PlanOptions>, string]>([
    [{ baseUrls: [] }, 'base-urls is empty: list the scheme and host of each cache key'],
    [{ baseUrls: ['example.com'] }, 'base-urls entry is not a URL: example.com (use a form like https://example.com)'],
    [{ baseUrls: ['ftp://example.com'] }, 'base-urls entry must be http or https: ftp://example.com'],
    [{ baseUrls: [`${BASE}/sub`] }, `base-urls entry must be scheme and host only: ${BASE}/sub`],
    [{ baseUrls: [`${BASE}/?a=1`] }, `base-urls entry must be scheme and host only: ${BASE}/?a=1`],
    [{ baseUrls: [`${BASE}/#a`] }, `base-urls entry must be scheme and host only: ${BASE}/#a`],
    [{ baseUrls: ['https://*.example.com'] }, 'base-urls entry must name one host, without a *: https://*.example.com'],
    [{ baseUrls: ['https://%2A.example.com'] }, 'base-urls entry must name one host, without a *: https://%2A.example.com'],
    [{ baseUrls: [BASE, 'https://example.com.'] }, 'base-urls entry must not end its host in a dot: https://example.com.'],
    [{ baseUrls: ['https://example.com.:8443'] }, 'base-urls entry must not end its host in a dot: https://example.com.:8443'],
    [{ indexDocument: '.' }, 'index-document must be a file name, not a path: .'],
    [{ indexDocument: '..' }, 'index-document must be a file name, not a path: ..'],
    [{ batchSize: 501 }, 'batch-size must be 500 or less, the most Cloudflare takes in one request, not 501'],
    [{ indexDocument: 'a/index.html' }, 'index-document must be a file name, not a path: a/index.html'],
    [
      { indexDocument: 'index.html ' },
      'index-document is not a usable file name: "index.html " (remove any of % ? # \\ | ! \' ( ) * [ ], control characters and outer whitespace)',
    ],
    [
      { indexDocument: ' index.html' },
      'index-document is not a usable file name: " index.html" (remove any of % ? # \\ | ! \' ( ) * [ ], control characters and outer whitespace)',
    ],
    [
      { indexDocument: 'x\\index.html' },
      'index-document is not a usable file name: "x\\\\index.html" (remove any of % ? # \\ | ! \' ( ) * [ ], control characters and outer whitespace)',
    ],
    [
      { indexDocument: 'index.html?v=1' },
      'index-document is not a usable file name: "index.html?v=1" (remove any of % ? # \\ | ! \' ( ) * [ ], control characters and outer whitespace)',
    ],
    [
      { indexDocument: 'index.html#top' },
      'index-document is not a usable file name: "index.html#top" (remove any of % ? # \\ | ! \' ( ) * [ ], control characters and outer whitespace)',
    ],
    [
      { indexDocument: 'index%20.html' },
      'index-document is not a usable file name: "index%20.html" (remove any of % ? # \\ | ! \' ( ) * [ ], control characters and outer whitespace)',
    ],
    [
      { indexDocument: 'index\u0001.html' },
      'index-document is not a usable file name: "index\\u0001.html" (remove any of % ? # \\ | ! \' ( ) * [ ], control characters and outer whitespace)',
    ],
    [{ maxUrls: 0 }, 'max-urls must be a whole number, 1 or more, not 0'],
    [{ maxUrls: Number.NaN }, 'max-urls must be a whole number, 1 or more, not NaN'],
    [{ batchSize: 0 }, 'batch-size must be a whole number, 1 or more, not 0'],
    [{ batchSize: 1.5 }, 'batch-size must be a whole number, 1 or more, not 1.5'],
  ])('a bad option purges everything: %j', (over, reason) => {
    expect(plan(['a.css'], over)).toEqual({ mode: 'everything', reason, paths: ['a.css'] });
  });

  test.each([
    ['https://user:secret@example.com'],
    ['https://secret@example.com/a'],
    ['https://user:secret@exa mple.com'],
    ['user:secret@example.com'],
    // a comma in a password splits it into two entries
    ['https://user:secret', 'more@example.com'],
  ])('user info in base-urls purges everything without echoing it: %j', (...baseUrls) => {
    expect(plan(['a.css'], { baseUrls })).toEqual({
      mode: 'everything',
      reason: 'base-urls contains an @: list only the scheme and host of each cache key, without a user name or password',
      paths: ['a.css'],
    });
  });

  test('the largest batch size is accepted', () => {
    expect(plan(['a.css'], { batchSize: 500 }).mode).toBe('urls');
  });

  test.each(['.htaccess', 'docs/.htaccess', '_headers', 'a/_redirects', 'web.config', 'a/Web.config', 'staticwebapp.config.json'])(
    'a changed server configuration file purges everything: %s',
    (file) => {
      expect(plan(['a.css', file])).toEqual({
        mode: 'everything',
        reason: `a server configuration file changed, and it can change the response at any URL: ${file}`,
        paths: ['a.css', file].sort(),
      });
    },
  );

  test.each(['_headers.html', 'my.htaccess', '_redirects/a.css'])('%s is not a server configuration file', (file) => {
    expect(plan([file]).mode).toBe('urls');
  });

  test('unset query-strings purges everything and says how to fix it', () => {
    expect(plan(['a.css'], { queryStrings: undefined })).toMatchObject({
      mode: 'everything',
      reason: 'query-strings is not set: use "ignored" or "varied"',
    });
  });

  test('ignored purges by URL only', () => {
    expect(plan(['a/index.html'], { queryStrings: 'ignored' })).toMatchObject({ mode: 'urls', prefixes: [] });
  });

  test('varied adds one prefix per path, without scheme or trailing slash', () => {
    expect(plan(['a/index.html', 'b.css'], { queryStrings: 'varied' })).toMatchObject({
      mode: 'urls',
      prefixes: ['example.com/a', 'example.com/b.css'],
      reason: '2 changed files map to 4 URLs and 2 prefixes',
    });
  });

  test('varied adds a prefix for each letter case of the escapes', () => {
    const p = selective(['é/index.html', 'a b.css'], { queryStrings: 'varied' });
    expect(p.prefixes).toEqual(['example.com/a%20b.css', 'example.com/%C3%A9', 'example.com/%c3%a9']);
  });

  test('a prefix keeps the port and appears once per host', () => {
    const p = selective(['b.css'], {
      queryStrings: 'varied',
      baseUrls: [BASE, 'http://example.com', `${BASE}:8443`],
    });
    expect(p.prefixes).toEqual(['example.com/b.css', 'example.com:8443/b.css']);
  });

  test.each(['index.html', '/'])('varied purges everything when the root index changed: %s', (file) => {
    expect(plan([file], { queryStrings: 'varied' })).toMatchObject({
      mode: 'everything',
      reason: 'the home page changed, and its query-string copies can only be cleared with the whole host',
    });
  });

  test('varied purges everything for a path deeper than a prefix allows', () => {
    expect(plan([`${'a/'.repeat(32)}b.css`], { queryStrings: 'varied' }).mode).toBe('everything');
  });

  test('a prefix may have 31 path separators and no more', () => {
    expect(plan([`${'a/'.repeat(30)}b.css`], { queryStrings: 'varied' }).mode).toBe('urls');
    const file = `${'a/'.repeat(31)}b.css`;
    expect(plan([file], { queryStrings: 'varied' }).reason).toBe(
      `too deep for a prefix purge, which allows 31 path separators: ${file}`,
    );
    expect(plan([file]).mode).toBe('urls');
  });

  test('over max-urls purges everything', () => {
    // 600 pages x 3 forms
    const p = plan(Array.from({ length: 600 }, (_, i) => `p/${i}/index.html`));
    expect(p).toMatchObject({ mode: 'everything', reason: '1800 URLs is over the max-urls limit of 1500' });
  });

  test('exactly max-urls still purges by URL', () => {
    expect(plan(Array.from({ length: 1500 }, (_, i) => `img/${i}.png`)).mode).toBe('urls');
  });

  test('max-urls counts URLs and prefixes together', () => {
    // about.html: 2 URLs + 2 prefixes
    expect(plan(['about.html'], { queryStrings: 'varied', maxUrls: 4 }).mode).toBe('urls');
    expect(plan(['about.html'], { queryStrings: 'varied', maxUrls: 3 })).toMatchObject({
      mode: 'everything',
      reason: '2 URLs and 2 prefixes is over the max-urls limit of 3',
    });
  });

  test('prefix batches never exceed 100, even with an Enterprise batch size', () => {
    const p = plan(Array.from({ length: 150 }, (_, i) => `f${i}.css`), { queryStrings: 'varied', batchSize: 500 });
    if (p.mode !== 'urls') throw new Error(p.reason);
    expect(p.urlBatches.map((b) => b.length)).toEqual([150]);
    expect(p.prefixBatches.map((b) => b.length)).toEqual([100, 50]);
  });

  test('a smaller batch size also applies to prefixes', () => {
    const p = selective(['a.css', 'b.css', 'c.css'], { queryStrings: 'varied', batchSize: 2 });
    expect(p.prefixBatches.map((b) => b.length)).toEqual([2, 1]);
  });

  test('an ambiguous name is quoted in the reason', () => {
    expect(plan(['/a.css'], {}).reason).toBe('cannot map file name to a URL: /a.css');
  });

  test('outer whitespace is made visible in the reason', () => {
    expect(plan(['ok.css', 'a.css '])).toMatchObject({
      mode: 'everything',
      reason: 'cannot map a file name that starts or ends with whitespace to a URL: "a.css "',
    });
  });
});
