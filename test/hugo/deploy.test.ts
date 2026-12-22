/**
 * Runs the real `hugo deploy` against folders on disk and reads the logs
 * it leaves. The parser depends on Hugo's wording, so these tests are
 * what notices a change to it. Run with `npm run test:hugo`, which needs
 * a `hugo` with deploy support on PATH; without one the tests fail.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { readHugoLogs } from '../../src/hugo-logs.ts';
import { planPurge, type PurgePlan } from '../../src/plan.ts';

// The dry run, then the real deploy, as a user's workflow runs them. The
// README carries this text, so keep it free of anything test-only.
const DEPLOY_SHELL = String.raw`set -euo pipefail
mkdir -p "$HUGO_LOGS"
deploy() {
  local target="$1" max_deletes="$2"
  hugo deploy --target "$target" --maxDeletes "$max_deletes" --dryRun \
    > "$HUGO_LOGS/$target.dryrun.log" 2>&1 \
    || echo "::warning::hugo deploy --dryRun failed for $target; everything will be purged"
  cat "$HUGO_LOGS/$target.dryrun.log"
  hugo deploy --target "$target" --maxDeletes "$max_deletes" 2>&1 \
    | tee "$HUGO_LOGS/$target.deploy.log"
}
`;

let root: string;
let site: string;

/** Runs a command in the site folder and fails with all of its output. */
function run(command: string, args: string[], env: Record<string, string> = {}): void {
  const result = spawnSync(command, args, {
    cwd: site,
    encoding: 'utf8',
    // None of the caller's HUGO_* settings, which could change the build.
    env: {
      PATH: process.env['PATH'],
      HOME: process.env['HOME'],
      HUGO_CACHEDIR: join(root, 'cache'),
      ...env,
    },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited ${result.status}\n${result.stdout}${result.stderr}`);
  }
}

function write(file: string, text: string): void {
  writeFileSync(join(site, file), text);
}

function page(name: string, body: string): void {
  write(`content/${name}.md`, `---\ntitle: ${name}\n---\n${body}\n`);
}

function build(...flags: string[]): void {
  run('hugo', ['--quiet', ...flags]);
}

/** Deploys to `target` and returns the paths the logs say changed. */
function deploy(target: string): string[] {
  const logs = mkdtempSync(join(root, 'logs-'));
  run('bash', ['-c', `${DEPLOY_SHELL}deploy ${target} -1\n`], { HUGO_LOGS: logs });
  const result = readHugoLogs(logs);
  if (!result.ok) throw new Error(`the logs were rejected: ${result.reason}`);
  return result.paths;
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'purge-or-keep-hugo-'));
  site = join(root, 'site');
  for (const dir of ['content', 'layouts']) mkdirSync(join(site, dir), { recursive: true });

  // A `file://` target must exist before Hugo deploys to it.
  const bucket = (name: string): string => {
    mkdirSync(join(root, name));
    return pathToFileURL(join(root, name)).href;
  };
  write(
    'hugo.yaml',
    `baseURL: https://example.com/
title: Example
disableKinds: [taxonomy, term, rss]
disableHugoGeneratorInject: true
deployment:
  targets:
    - name: site
      URL: ${bucket('site-bucket')}
    - name: stripped
      URL: ${bucket('stripped-bucket')}
      stripIndexHTML: true
    - name: links
      URL: ${bucket('links-bucket')}
`,
  );
  write('layouts/home.html', '<h1>{{ .Site.Title }}</h1>\n');
  // Base64 holds the link as RelPermalink returns it; the href holds it
  // as the template engine writes it, which escapes more.
  const link = '<i data-link="{{ .RelPermalink | base64Encode }}"></i><a href="{{ .RelPermalink }}">x</a>\n';
  write('layouts/page.html', `<h1>{{ .Title }}</h1>\n{{ .Content }}\n${link}{{ range .Resources }}${link}{{ end }}`);
  page('a', 'Page a.');
  page('b', 'Page b.');
});

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

// The tests run in order: each one changes the site the last one deployed.

test('first deploy', () => {
  build();
  expect(deploy('site')).toEqual(expect.arrayContaining(['index.html', 'sitemap.xml', 'a/index.html']));
});

test('one edited page', () => {
  page('a', 'Page a, edited.');
  build();
  const paths = deploy('site');
  expect(paths).toContain('a/index.html');
  expect(paths).not.toContain('b/index.html');
});

test('a deleted page', () => {
  rmSync(join(site, 'content/b.md'));
  build('--cleanDestinationDir');
  expect(deploy('site')).toContain('b/index.html');
});

test('nothing changed', () => {
  build();
  expect(deploy('site')).toEqual([]);
});

test('stripIndexHTML', () => {
  build();
  const paths = deploy('stripped');
  expect(paths).toContain('a/');
  expect(paths).not.toContain('a/index.html');
});

test('a deleted name that holds a newline is rejected', () => {
  writeFileSync(join(root, 'site-bucket', 'old\npage.html'), 'x');
  expect(() => deploy('site')).toThrow('dry run: unrecognised line after the summary: "page.html"');
});

describe('the links Hugo renders', () => {
  const BASE = 'https://example.com';
  // Printable ASCII without letters, digits and `/`; without `%`, which
  // makes Hugo fail the build; and without `#` and `?`, where Hugo cuts
  // the link short, so that it reaches no file.
  const CHARS = [...' !"$&\'()*+,-.:;<=>@[\\]^_`{|}~'];
  // Hugo encodes some characters only when another in the same path needs
  // it, such as a space or a letter outside ASCII. The code comes first
  // because Hugo treats `a b` and `a-b` as one name.
  const STATIC = ['été & co.txt', 'É中 file.txt'].concat(CHARS.flatMap((c, i) => [`${i}a${c}b.txt`, `${i}é a${c}b.txt`]));
  const NAMES = CHARS.flatMap((c) =>
    ['a', 'a a', 'é'].map((before, i) => `${c.charCodeAt(0)}-${i}${before}${c}b.txt`),
  );

  const purgeOf = (paths: string[]): PurgePlan =>
    planPurge(
      { ok: true, paths },
      { baseUrls: [BASE], indexDocument: 'index.html', maxUrls: 1500, batchSize: 100, queryStrings: 'ignored' },
    );

  /** Every link in a built page, as the URL a browser requests. */
  function linksIn(file: string): { raw: string; urls: string[] }[] {
    const entities: Record<string, string> = { '&amp;': '&', '&#39;': "'", '&#34;': '"', '&#43;': '+', '&lt;': '<', '&gt;': '>' };
    const text = (html: string) => html.replace(/&[#a-z0-9]+;/g, (e) => entities[e] ?? e);
    const html = readFileSync(join(site, 'public', file), 'utf8');
    return [...html.matchAll(/data-link="(.*?)"><\/i><a href="(.*?)"/g)].map((m) => {
      const raw = Buffer.from(text(m[1]!), 'base64').toString('utf8');
      return { raw, urls: [raw, text(m[2]!)].map((l) => new URL(l, BASE).href) };
    });
  }

  let paths: string[];
  beforeAll(() => {
    for (const dir of ['names', 'Two Words', 'café au lait', 'über']) {
      mkdirSync(join(site, 'content', dir));
      write(`content/${dir}/index.md`, `---\ntitle: ${dir}\n---\n`);
      write(`content/${dir}/my file é.txt`, 'x');
    }
    mkdirSync(join(site, 'content/url'));
    write('content/url/index.md', '---\ntitle: url\nurl: /odd (é) name/\n---\n');
    for (const name of NAMES) write(`content/names/${name}`, 'x');
    // static files, linked with relURL and absURL from the page `static`
    mkdirSync(join(site, 'static/media'), { recursive: true });
    mkdirSync(join(site, 'data'));
    for (const name of STATIC) write(`static/media/${name}`, 'x');
    write('data/files.json', JSON.stringify(STATIC.map((name) => `media/${name}`)));
    write('content/static.md', '---\ntitle: static\nlayout: static\n---\n');
    const link = (f: string) => `<i data-link="{{ ${f} . | base64Encode }}"></i><a href="{{ ${f} . }}">x</a>`;
    write('layouts/static.html', `{{ range hugo.Data.files }}${link('relURL')}${link('absURL')}\n{{ end }}`);
    build('--cleanDestinationDir');
    paths = deploy('links');
  });

  /** The links whose URL the plan for their file does not purge. */
  function missedBy(links: { raw: string; urls: string[] }[]): string[] {
    return links.flatMap(({ raw, urls }) => {
      const decoded = decodeURIComponent(raw).replace(`${BASE}/`, '/').slice(1);
      const file = decoded.endsWith('/') ? `${decoded}index.html` : decoded;
      expect(paths).toContain(file); // the reader gives the deployed name
      const plan = purgeOf([file]);
      return plan.mode === 'urls' ? urls.filter((u) => !plan.urls.includes(u)) : [];
    });
  }

  test('every relURL and absURL link to a static file is purged, or everything is', () => {
    const links = linksIn('static/index.html');
    expect(links).toHaveLength(STATIC.length * 2);
    expect(links.flatMap((l) => l.urls)).toContain(`${BASE}/media/%c3%a9t%c3%a9%20&%20co.txt`);
    expect(missedBy(links)).toEqual([]);
  });

  test('every page and resource link is purged, or everything is', () => {
    const pages = paths.filter((p) => p.endsWith('/index.html') && p !== 'static/index.html');
    const links = pages.flatMap(linksIn);
    // the pages above, page a, their resources and every name
    expect(links).toHaveLength(4 + 1 + 1 + 4 + NAMES.length);
    expect(missedBy(links)).toEqual([]);
    expect(purgeOf(paths).mode).toBe('everything');
  });

  test('only names with an ambiguous character purge everything', () => {
    const everything = CHARS.filter((c, i) =>
      NAMES.slice(i * 3, i * 3 + 3).some((name) => purgeOf([`names/${name}`]).mode === 'everything'),
    );
    expect(everything.join('')).toBe("!'()*[\\]|");
  });

  test('names with spaces and letters outside ASCII are purged by URL', () => {
    const plain = paths.filter((p) => /^(two-words|café-au-lait|über)\//i.test(p));
    expect(plain).toHaveLength(6);
    expect(purgeOf(plain).mode).toBe('urls');
  });
});
