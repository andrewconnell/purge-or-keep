import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'vitest';

import type { FetchLike } from '../src/cloudflare.ts';
import { crashFallback, input, renderSummary, run, type RunDeps, writeOutputs } from '../src/run.ts';

const ZONE = '0123456789abcdef0123456789abcdef';
const DIR = mkdtempSync(join(tmpdir(), 'purge-run-'));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

let files = 0;
function write(text: string): string {
  const file = join(DIR, `${files++}.txt`);
  writeFileSync(file, text);
  return file;
}

const CHANGED = write('index.html\nsitemap.xml\nold/index.html\n');
const ONE_FILE = write('a.css\n');

/** A fake Cloudflare API answering each call with the next status. */
function fakeApi(statuses: number[] = [], always = 200) {
  const bodies: unknown[] = [];
  const fetch: FetchLike = (_url, init) => {
    new Headers(init.headers); // throws on a bad token, as fetch does
    bodies.push(JSON.parse(init.body as string) as unknown);
    const status = statuses.shift() ?? always;
    const ok = status < 300;
    return Promise.resolve(
      Response.json({ success: ok, errors: ok ? [] : [{ code: 1, message: 'nope' }] }, { status }),
    );
  };
  return { bodies, fetch };
}

/** `env` keys are input names; undefined removes the default. */
function deps(inputs: Record<string, string | undefined>, fetch: FetchLike) {
  const lines: string[] = [];
  const env: NodeJS.ProcessEnv = {};
  const all = {
    'zone-id': ZONE,
    'api-token': 'secret-token',
    'base-urls': 'https://example.com',
    'changed-files': CHANGED,
    'query-strings': 'ignored',
    ...inputs,
  };
  for (const [name, value] of Object.entries(all)) {
    if (value !== undefined) env[`INPUT_${name.toUpperCase()}`] = value;
  }
  const d: RunDeps = { env, fetch, sleep: () => Promise.resolve(), log: (l) => lines.push(l) };
  const warnings = () => lines.filter((l) => l.startsWith('::warning::'));
  const errors = () => lines.filter((l) => l.startsWith('::error::'));
  return { ...d, lines, warnings, errors };
}

const EVERYTHING = { purge_everything: true };

describe('input', () => {
  test('reads INPUT_<NAME> trimmed, hyphens kept', () => {
    expect(input({ 'INPUT_ZONE-ID': ' z \n' }, 'zone-id')).toBe('z');
    expect(input({}, 'zone-id')).toBe('');
  });
});

describe('run', () => {
  test('purges by URL in batches', async () => {
    const api = fakeApi();
    const r = await run(deps({ 'batch-size': '4' }, api.fetch));
    expect(r).toMatchObject({ outcome: 'purged-urls', exitCode: 0 });
    expect(api.bodies).toEqual([
      {
        files: [
          'https://example.com/',
          'https://example.com/index.html',
          'https://example.com/old/',
          'https://example.com/old/index.html',
        ],
      },
      { files: ['https://example.com/old', 'https://example.com/sitemap.xml'] },
    ]);
  });

  test('splits base-urls on newlines and commas', async () => {
    const api = fakeApi();
    await run(
      deps({ 'base-urls': ' https://example.com \n\nhttps://www.example.com,', 'changed-files': ONE_FILE }, api.fetch),
    );
    expect(api.bodies).toEqual([{ files: ['https://example.com/a.css', 'https://www.example.com/a.css'] }]);
  });

  test('an empty index-document disables directory forms', async () => {
    const api = fakeApi();
    const changed = write('old/index.html\n');
    await run(deps({ 'index-document': '', 'changed-files': changed }, api.fetch));
    expect(api.bodies).toEqual([
      { files: ['https://example.com/old/index.html', 'https://example.com/old/index'] },
    ]);
  });

  test('purges everything when the changes cannot be read', async () => {
    const api = fakeApi();
    const d = deps({ 'changed-files': join(DIR, 'missing') }, api.fetch);
    const r = await run(d);
    expect(r.outcome).toBe('purged-everything');
    expect(r.plan.reason).toMatch(/^cannot tell what changed: cannot read changed-files: /);
    expect(api.bodies).toEqual([EVERYTHING]);
    expect(d.warnings()).toHaveLength(1);
  });

  test('reads hugo logs, and purges nothing when nothing changed', async () => {
    const api = fakeApi();
    const logs = mkdtempSync(join(DIR, 'logs-'));
    for (const kind of ['dryrun', 'deploy']) {
      writeFileSync(
        join(logs, `site.${kind}.log`),
        'Deploying to target "site" (file:///tmp/site)\nNo changes required.\n',
      );
    }
    const r = await run(deps({ 'changed-files': undefined, 'hugo-logs': logs }, api.fetch));
    expect(r).toMatchObject({ outcome: 'nothing-to-purge', exitCode: 0 });
    expect(api.bodies).toEqual([]);
  });

  test('needs one source of changes', async () => {
    for (const sources of [{ 'changed-files': undefined }, { 'hugo-logs': DIR }]) {
      const api = fakeApi();
      const d = deps(sources, api.fetch);
      const r = await run(d);
      expect(r.outcome).toBe('purged-everything');
      expect(r.plan.reason).toBe('set exactly one of hugo-logs and changed-files');
      expect(api.bodies).toEqual([EVERYTHING]);
      expect(d.warnings()).toHaveLength(1);
    }
  });

  test('warns when query-strings is unset or unknown', async () => {
    for (const [value, says] of [
      [undefined, 'query-strings is not set: use "ignored" or "varied"'],
      ['strip', 'query-strings is "strip": use "ignored" or "varied"'],
      ['Ignored', 'query-strings is "Ignored": use "ignored" or "varied"'],
    ] as const) {
      const api = fakeApi();
      const d = deps({ 'query-strings': value }, api.fetch);
      const r = await run(d);
      expect(r.outcome).toBe('purged-everything');
      expect(r.plan.reason).toBe(says);
      expect(api.bodies).toEqual([EVERYTHING]);
      expect(d.warnings()).toEqual([expect.stringContaining(says)]);
      expect(d.warnings()[0]).toContain('https://github.com/andrewconnell/purge-or-keep#query-strings');
      expect(renderSummary(r)).toContain(says);
      const out = join(DIR, `out-${files++}`);
      writeOutputs(r, { GITHUB_OUTPUT: out });
      expect(readFileSync(out, 'utf8')).toContain(`\n${says}\n`);
      if (value !== undefined) expect(d.lines.join() + renderSummary(r)).not.toContain('not set');
    }
  });

  test('another bad input still reports an unknown query-strings', async () => {
    const d = deps({ 'query-strings': 'strip', 'base-urls': 'nope' }, fakeApi().fetch);
    const r = await run(d);
    expect(r.plan.reason).toContain('base-urls entry is not a URL');
    expect(r.note).toContain('query-strings is "strip"');
  });

  test('purges everything on an invalid number input', async () => {
    for (const name of ['max-urls', 'batch-size']) {
      const api = fakeApi();
      const r = await run(deps({ [name]: 'lots' }, api.fetch));
      expect(r.outcome).toBe('purged-everything');
      expect(r.plan.reason).toContain(`${name} must be a whole number`);
    }
  });

  test('purges prefixes, then URLs', async () => {
    const api = fakeApi();
    const d = deps({ 'query-strings': 'varied', 'changed-files': ONE_FILE }, api.fetch);
    const r = await run(d);
    expect(r.outcome).toBe('purged-urls');
    expect(api.bodies).toEqual([{ prefixes: ['example.com/a.css'] }, { files: ['https://example.com/a.css'] }]);
    expect(d.lines).toContain('  example.com/a.css');
    expect(renderSummary(r)).toContain('- `example.com/a.css`');
  });

  test('falls back when a prefix batch fails', async () => {
    const api = fakeApi([400]);
    const d = deps({ 'query-strings': 'varied', 'changed-files': ONE_FILE }, api.fetch);
    const r = await run(d);
    expect(r.outcome).toBe('purged-everything');
    expect(r.fallbackReason).toContain('HTTP 400: 1: nope');
    expect(api.bodies.at(-1)).toEqual(EVERYTHING);
    expect(d.warnings()).toHaveLength(1);
  });

  test('falls back to everything when a URL batch fails partway', async () => {
    const api = fakeApi([200, 400]);
    const r = await run(deps({ 'batch-size': '4' }, api.fetch));
    expect(r.outcome).toBe('purged-everything');
    expect(api.bodies).toHaveLength(3);
    expect(api.bodies.at(-1)).toEqual(EVERYTHING);
  });

  test('fails when the full purge stays rate limited', async () => {
    const api = fakeApi([], 429);
    const d = deps({}, api.fetch);
    const r = await run(d);
    expect(r).toMatchObject({ outcome: 'failed', exitCode: 1 });
    expect(r.error).toContain('HTTP 429');
    expect(r.error).toContain(
      'Before the next deploy, re-run the failed job or purge everything by hand. If a newer deploy has already run, purge by hand: a re-run would deploy the old commit.',
    );
    expect(r.error).not.toContain('Correct');
    expect(renderSummary(r)).toContain('**FAILED: the cache may still hold stale pages**');
    expect(api.bodies.at(-1)).toEqual(EVERYTHING);
    expect(d.errors()).toHaveLength(1);
    expect(renderSummary(r)).toContain('FAILED');
  });

  test('a dry run needs no credentials', async () => {
    const api = fakeApi();
    const r = await run(deps({ 'dry-run': 'TRUE', 'zone-id': undefined, 'api-token': undefined }, api.fetch));
    expect(r).toMatchObject({ outcome: 'dry-run', exitCode: 0 });
    expect(api.bodies).toEqual([]);
  });

  test('rejects a dry-run value that is not true or false', async () => {
    const api = fakeApi();
    const r = await run(deps({ 'dry-run': 'yes' }, api.fetch));
    expect(r).toMatchObject({ outcome: 'failed', exitCode: 1 });
    expect(r.error).toBe(
      'dry-run must be true or false, not "yes", so nothing was purged. Correct that input, then start a new run: a re-run uses the old workflow file. If this run or a later one has already deployed, also purge everything by hand.',
    );
    expect(r.error).toContain('Correct that input');
    expect(api.bodies).toEqual([]);
  });

  test('purge-everything skips the changes and does not warn', async () => {
    const api = fakeApi();
    const d = deps({ 'purge-everything': 'True', 'changed-files': undefined }, api.fetch);
    const r = await run(d);
    expect(r.outcome).toBe('purged-everything');
    expect(api.bodies).toEqual([EVERYTHING]);
    expect(d.warnings()).toEqual([]);
  });

  test('an unclear purge-everything purges everything', async () => {
    const api = fakeApi();
    const d = deps({ 'purge-everything': 'yes' }, api.fetch);
    const r = await run(d);
    expect(r.outcome).toBe('purged-everything');
    expect(r.plan.reason).toBe('purge-everything must be true or false, not "yes"');
    expect(api.bodies).toEqual([EVERYTHING]);
    expect(d.warnings()).toHaveLength(1);
  });

  test('fails without credentials, even with nothing to purge', async () => {
    for (const [missing, says] of [
      [{ 'api-token': undefined }, 'api-token is required'],
      [{ 'zone-id': '' }, 'zone-id is required'],
      [{ 'zone-id': '', 'api-token': '' }, 'zone-id and api-token are required'],
    ] as const) {
      const api = fakeApi();
      const r = await run(deps(missing, api.fetch));
      expect(r).toMatchObject({ outcome: 'failed', exitCode: 1 });
      expect(r.error).toContain(says);
      expect(r.error).toContain('Correct that input');
      expect(api.bodies).toEqual([]);
    }
  });
});

describe('a run that calls nothing', () => {
  test('says it would purge everything, not that it does', async () => {
    for (const inputs of [{ 'dry-run': 'true' }, { 'dry-run': 'yes' }, { 'api-token': '' }]) {
      const d = deps({ ...inputs, 'max-urls': '1' }, fakeApi().fetch);
      await run(d);
      expect(d.warnings()).toEqual([expect.stringMatching(/^::warning::would purge everything: 6 URLs is over/)]);
    }
  });

  test('a crash in a dry run claims no purge', async () => {
    for (const value of ['true', 'yes']) {
      const d = deps({ 'dry-run': value }, fakeApi().fetch);
      const r = await crashFallback(d, new Error('x'));
      expect(d.warnings()).toEqual(['::warning::would purge everything: the action crashed: Error: x']);
      expect(r.error).toContain('nothing was purged');
      expect(r.error?.includes('Correct that input')).toBe(value === 'yes');
    }
  });
});

describe('a re-run', () => {
  const NO_CHANGES = (() => {
    const dir = mkdtempSync(join(DIR, 'logs-'));
    const log = 'Deploying to target "site" (file:///x)\nNo changes required.\n';
    writeFileSync(join(dir, 'site.dryrun.log'), log);
    writeFileSync(join(dir, 'site.deploy.log'), log);
    return dir;
  })();
  const EMPTY = { 'changed-files': undefined, 'hugo-logs': NO_CHANGES };
  const REASON = (attempt: string) =>
    `GITHUB_RUN_ATTEMPT is "${attempt}": this is a re-run, so changes from the earlier attempt may be missing from the list`;

  function attempt(value: string | undefined, inputs: Record<string, string | undefined> = {}) {
    const api = fakeApi();
    const d = deps(inputs, api.fetch);
    if (value !== undefined) d.env['GITHUB_RUN_ATTEMPT'] = value;
    return { api, d };
  }

  test.each(['2', '17', '0', '1.5', 'two', ' 1'])('attempt %j purges everything, not a selective plan', async (value) => {
    const { api, d } = attempt(value);
    const r = await run(d);
    expect(r).toMatchObject({ outcome: 'purged-everything', exitCode: 0 });
    expect(r.plan.reason).toBe(REASON(value));
    expect(api.bodies).toEqual([EVERYTHING]);
    expect(d.warnings()).toEqual([`::warning::full purge: ${REASON(value)}`]);
  });

  test('a re-run purges everything when the deploy changed nothing', async () => {
    const first = attempt('1', EMPTY);
    expect(await run(first.d)).toMatchObject({ outcome: 'nothing-to-purge' });
    const again = attempt('2', EMPTY);
    expect(await run(again.d)).toMatchObject({ outcome: 'purged-everything' });
    expect(again.api.bodies).toEqual([EVERYTHING]);
  });

  test.each([undefined, '', '1'])('attempt %j is a first attempt', async (value) => {
    const { d } = attempt(value);
    expect(await run(d)).toMatchObject({ outcome: 'purged-urls' });
    expect(d.warnings()).toEqual([]);
  });

  test('purge-everything keeps its own reason on a re-run', async () => {
    const { d } = attempt('2', { 'purge-everything': 'true' });
    expect((await run(d)).plan.reason).toBe('purge-everything input is true');
    expect(d.warnings()).toEqual([]);
  });

  test.each([
    ['purge-everything', 'maybe'],
    ['base-urls', 'example.com'],
    ['max-urls', '0'],
    ['query-strings', undefined],
    ['changed-files', undefined],
  ])('a bad %s still reports itself on a re-run', async (name, value) => {
    const { d } = attempt('2', { [name as string]: value });
    const first = attempt('1', { [name as string]: value });
    const r = await run(d);
    expect(r.plan.reason).toBe((await run(first.d)).plan.reason);
    expect(r.plan.reason).toContain(name);
    expect(r.outcome).toBe('purged-everything');
  });

  test('a dry run of a re-run calls nothing and says what it would do', async () => {
    const { api, d } = attempt('2', { 'dry-run': 'true' });
    expect(await run(d)).toMatchObject({ outcome: 'dry-run', exitCode: 0, plan: { mode: 'everything' } });
    expect(api.bodies).toEqual([]);
    expect(d.warnings()).toEqual([`::warning::would purge everything: ${REASON('2')}`]);
  });
});

describe('crashFallback', () => {
  test('a crash purges everything', async () => {
    const api = fakeApi();
    const d = deps({}, api.fetch);
    const r = await crashFallback(d, new Error('x'));
    expect(r).toMatchObject({ outcome: 'purged-everything', exitCode: 0 });
    expect(r.plan.reason).toBe('the action crashed: Error: x');
    expect(api.bodies).toEqual([EVERYTHING]);
    expect(d.warnings()).toHaveLength(1);
  });

  test('a crash in a dry run calls nothing', async () => {
    for (const value of ['true', 'yes']) {
      const api = fakeApi();
      const r = await crashFallback(deps({ 'dry-run': value }, api.fetch), new Error('x'));
      expect(r).toMatchObject({ outcome: 'failed', exitCode: 1 });
      expect(api.bodies).toEqual([]);
    }
  });

  test('a crash without credentials fails', async () => {
    const api = fakeApi();
    const d = deps({ 'api-token': '' }, api.fetch);
    const r = await crashFallback(d, new Error('x'));
    expect(r).toMatchObject({ outcome: 'failed', exitCode: 1 });
    expect(r.error).toContain('Correct that input');
    expect(d.warnings()).toEqual(['::warning::would purge everything: the action crashed: Error: x']);
    expect(api.bodies).toEqual([]);
  });

  test('a crash whose full purge fails fails', async () => {
    const r = await crashFallback(deps({}, fakeApi([], 500).fetch), new Error('x'));
    expect(r).toMatchObject({ outcome: 'failed', exitCode: 1 });
  });
});

describe('the API token', () => {
  const report = (r: Awaited<ReturnType<typeof run>>) => {
    const out = join(DIR, `out-${files++}`);
    const summary = join(DIR, `summary-${files++}`);
    writeOutputs(r, { GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary });
    return JSON.stringify(r) + readFileSync(out, 'utf8') + readFileSync(summary, 'utf8');
  };

  test('never appears, even in the error fetch throws for a malformed one', async () => {
    const d = deps({ 'api-token': 'secret\ntoken' }, fakeApi().fetch);
    const r = await run(d);
    expect(r.outcome).toBe('failed');
    expect(r.error).toContain('***');
    expect(d.lines.join('\n') + report(r)).not.toMatch(/secret|Bearer token/);
  });

  test('is redacted from a crash and from an input it was pasted into', async () => {
    const d = deps({ 'base-urls': 'secret-token' }, fakeApi().fetch);
    const results = [await run(d), await crashFallback(d, new Error('saw secret-token'))];
    for (const r of results) expect(d.lines.join('\n') + report(r)).not.toContain('secret-token');
  });
});

describe('the API token in a listed URL', () => {
  const TOKEN = 'SeCreT-ToKen';

  const everywhere = (r: Awaited<ReturnType<typeof run>>, lines: string[]) => {
    const out = join(DIR, `out-${files++}`);
    const summary = join(DIR, `summary-${files++}`);
    writeOutputs(r, { GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary });
    return [lines.join('\n'), readFileSync(out, 'utf8'), readFileSync(summary, 'utf8')];
  };

  test('a token in base-urls purges everything without echoing it', async () => {
    for (const base of [`https://${TOKEN}`, `https://${TOKEN.toLowerCase()}`, TOKEN.toUpperCase()]) {
      const api = fakeApi();
      const d = deps({ 'api-token': TOKEN, 'base-urls': base, 'changed-files': ONE_FILE }, api.fetch);
      const r = await run(d);
      expect(r.outcome).toBe('purged-everything');
      expect(r.plan.reason).toBe(
        'base-urls contains the value of api-token: list only the scheme and host of each cache key',
      );
      expect(api.bodies).toEqual([EVERYTHING]);
      for (const text of everywhere(r, d.lines)) expect(text.toLowerCase()).not.toContain('secret-token');
    }
  });

  test('a file named after the token is purged by its name and listed redacted', async () => {
    const api = fakeApi();
    const changed = write(`${TOKEN.toLowerCase()}.css\n`);
    const d = deps({ 'api-token': TOKEN, 'changed-files': changed, 'query-strings': 'varied' }, api.fetch);
    const r = await run(d);
    expect(api.bodies).toEqual([
      { prefixes: ['example.com/secret-token.css'] },
      { files: ['https://example.com/secret-token.css'] },
    ]);
    for (const text of [JSON.stringify(r), ...everywhere(r, d.lines)]) {
      expect(text.toLowerCase()).not.toContain('secret-token');
    }
    expect(renderSummary(r)).toContain('- `https://example.com/***.css`');
  });

  test.each(['com', 'example'])('a placeholder token of under 8 characters, %s, is not looked for', async (token) => {
    const d = deps({ 'api-token': token, 'dry-run': 'true', 'changed-files': ONE_FILE }, fakeApi().fetch);
    const r = await run(d);
    expect(r.plan).toMatchObject({ mode: 'urls', urls: ['https://example.com/a.css'] });
    expect(d.lines).toContain('  https://example.com/a.css');
  });

  test('a token of 8 characters is looked for', async () => {
    const d = deps({ 'api-token': 'example.', 'dry-run': 'true', 'changed-files': ONE_FILE }, fakeApi().fetch);
    expect((await run(d)).plan.reason).toMatch(/^base-urls contains the value of api-token/);
  });

  test('an empty token matches and redacts nothing', async () => {
    const r = await run(deps({ 'api-token': '', 'dry-run': 'true', 'changed-files': ONE_FILE }, fakeApi().fetch));
    expect(r.plan).toMatchObject({ mode: 'urls', urls: ['https://example.com/a.css'] });
  });
});

describe('reporting', () => {
  test('a file name cannot run a legacy workflow command', async () => {
    const changed = write('a##[add-mask]b.css\n');
    const d = deps({ 'changed-files': changed }, fakeApi().fetch);
    await run(d);
    const plain = d.lines.filter((l) => !l.startsWith('::'));
    expect(plain.filter((l) => l.includes('##['))).toEqual([]);
    expect(plain[0]).toContain('a##\\[add-mask]b.css');
  });

  test('escapes %, CR and LF in a workflow command', async () => {
    const d = deps({}, fakeApi().fetch);
    await crashFallback(d, 'a%b\r\n::error::c');
    expect(d.warnings()).toEqual(['::warning::full purge: the action crashed: a%25b%0D%0A::error::c']);
    expect(d.lines.every((l) => !/[\r\n]/.test(l))).toBe(true);
  });

  test('a file name cannot break the summary or add a log line', async () => {
    const changed = write('``x`<img>?\r::error::y\n');
    const d = deps({ 'changed-files': changed }, fakeApi().fetch);
    const r = await run(d);
    expect(renderSummary(r)).toContain('Reason: ```cannot map file name to a URL: ``x`<img>?\\r::error::y```\n');
    expect(d.lines.every((l) => !/[\r\n]/.test(l))).toBe(true);
    expect(d.errors()).toEqual([]);
  });

  test('a backtick at either end is padded inside its code span', async () => {
    const r = await crashFallback(deps({}, fakeApi().fetch), 'ends in `');
    expect(renderSummary(r)).toContain('Reason: `` the action crashed: ends in ` ``\n');
  });

  test('the summary caps the URL list and the log holds all of it', async () => {
    const changed = write(Array.from({ length: 60 }, (_, i) => `f${String(i).padStart(2, '0')}.css`).join('\n'));
    const d = deps({ 'changed-files': changed }, fakeApi().fetch);
    const md = renderSummary(await run(d));
    expect(md).toContain('Changed files: 60');
    expect(md).toContain('- … 10 more in the step log');
    expect(md).not.toContain('f55.css');
    expect(d.lines).toContain('  https://example.com/f55.css');
  });

  test('writes outputs and the summary to the GitHub files', async () => {
    const out = join(DIR, 'out');
    const summary = join(DIR, 'summary');
    writeOutputs(await run(deps({}, fakeApi().fetch)), { GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary });
    const text = readFileSync(out, 'utf8');
    expect(text).toMatch(/^mode=urls$/m);
    expect(text).toMatch(/^outcome=purged-urls$/m);
    expect(text).toMatch(/^url-count=6$/m);
    expect(text).toMatch(/^reason<<(\S+)\n3 changed files map to 6 URLs\n\1\n/m);
    expect(readFileSync(summary, 'utf8')).toContain('**Purged by URL**');
  });

  test('the reason output says why a selective plan purged everything', async () => {
    const out = join(DIR, 'out-fallback');
    writeOutputs(await run(deps({}, fakeApi([400]).fetch)), { GITHUB_OUTPUT: out });
    const text = readFileSync(out, 'utf8');
    expect(text).toContain('outcome=purged-everything');
    expect(text).toContain('; fell back to a full purge: Cloudflare purge failed: HTTP 400');
  });

  test('a full purge has a url-count of 0, and no files means no writes', async () => {
    const r = await run(deps({ 'purge-everything': 'true' }, fakeApi().fetch));
    const out = join(DIR, 'out-full');
    writeOutputs(r, { GITHUB_OUTPUT: out });
    expect(readFileSync(out, 'utf8')).toContain('url-count=0\n');
    expect(() => writeOutputs(r, {})).not.toThrow();
  });
});
