import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const BUNDLE = resolve(import.meta.dirname, '..', 'dist', 'index.js');

let dir: string;
let env: Record<string, string>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'purge-main-'));
  writeFileSync(join(dir, 'changed.txt'), 'a.css\n');
  env = {
    'INPUT_BASE-URLS': 'https://example.com',
    'INPUT_CHANGED-FILES': join(dir, 'changed.txt'),
    'INPUT_QUERY-STRINGS': 'ignored',
    'INPUT_DRY-RUN': 'false',
    'INPUT_ZONE-ID': '0123456789abcdef0123456789abcdef',
    'INPUT_API-TOKEN': 'secret-token',
    // these tests may themselves run in a re-run CI job
    GITHUB_RUN_ATTEMPT: '1',
    // the runner's own files must never be written by a test
    GITHUB_OUTPUT: join(dir, 'output'),
    GITHUB_STEP_SUMMARY: join(dir, 'summary'),
  };
});

const output = () => readFileSync(join(dir, 'output'), 'utf8');

describe('the committed bundle', () => {
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('plans a dry run as GitHub would run it', () => {
    const stdout = execFileSync(process.execPath, [BUNDLE], {
      env: { ...env, 'INPUT_DRY-RUN': 'true' },
      encoding: 'utf8',
    });
    expect(stdout).toContain('purge plan: urls');
    expect(output()).toMatch(/^mode=urls$/m);
    expect(output()).toMatch(/^outcome=dry-run$/m);
    expect(readFileSync(join(dir, 'summary'), 'utf8')).toContain('https://example.com/a.css');
  });
});

describe('main', () => {
  const load = () => import('../src/main.ts');

  beforeEach(() => {
    vi.resetModules();
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.doUnmock('../src/run.ts');
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    process.exitCode = 0;
    rmSync(dir, { recursive: true, force: true });
  });

  test('purges with the global fetch and writes the outputs', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'retry-after': '0.001' } }))
      .mockResolvedValueOnce(Response.json({ success: true }));
    vi.stubGlobal('fetch', fetch);
    await load();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(output()).toMatch(/^outcome=purged-urls$/m);
    expect(process.exitCode).toBe(0);
  });

  test('a thrown error purges everything', async () => {
    const real = await vi.importActual<typeof import('../src/run.ts')>('../src/run.ts');
    vi.doMock('../src/run.ts', () => ({ ...real, run: () => Promise.reject(new Error('boom')) }));
    const fetch = vi.fn().mockResolvedValue(Response.json({ success: true }));
    vi.stubGlobal('fetch', fetch);
    await load();
    expect(fetch.mock.calls.map(([, init]) => (init as RequestInit).body)).toEqual(['{"purge_everything":true}']);
    expect(output()).toContain('the action crashed: Error: boom');
  });

  test('sets the exit code when the run fails', async () => {
    vi.stubEnv('INPUT_API-TOKEN', '');
    await load();
    expect(process.exitCode).toBe(1);
    expect(output()).toMatch(/^outcome=failed$/m);
  });
});
