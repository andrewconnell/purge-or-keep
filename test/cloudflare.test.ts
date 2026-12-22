import { describe, expect, test, vi } from 'vitest';

import {
  type CloudflareClient,
  type FetchLike,
  purgeEverything,
  purgePrefixes,
  purgeUrls,
} from '../src/cloudflare.ts';

/** A fake API giving each call the next answer. */
function client(answers: (Response | Error)[] = [], extra: Partial<CloudflareClient> = {}) {
  const calls: { url: string; body: unknown; auth: string | null }[] = [];
  const sleeps: number[] = [];
  const fetch: FetchLike = (url, init) => {
    calls.push({
      url,
      body: JSON.parse(init.body as string) as unknown,
      auth: new Headers(init.headers).get('authorization'),
    });
    const answer = answers.shift() ?? Response.json({ success: true });
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };
  const c: CloudflareClient = {
    zoneId: '0123456789abcdef0123456789abcdef',
    apiToken: 'secret-token',
    fetch,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    ...extra,
  };
  return { c, calls, sleeps };
}

const status = (code: number, body: unknown = { success: false, errors: [] }, headers: Record<string, string> = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: code, headers });

describe('request bodies', () => {
  test('each purge posts its own body to the zone', async () => {
    const api = client();
    await purgeUrls(api.c, ['https://example.com/']);
    await purgePrefixes(api.c, ['example.com/a']);
    await purgeEverything(api.c);
    expect(api.calls.map((c) => c.body)).toEqual([
      { files: ['https://example.com/'] },
      { prefixes: ['example.com/a'] },
      { purge_everything: true },
    ]);
    expect(api.calls[0]!.url).toBe(
      'https://api.cloudflare.com/client/v4/zones/0123456789abcdef0123456789abcdef/purge_cache',
    );
    expect(api.calls[0]!.auth).toBe('Bearer secret-token');
  });

  test('the API base and attempt count can be overridden', async () => {
    const api = client([status(500)], { apiBase: 'https://api.example.com', attempts: 1 });
    await expect(purgeEverything(api.c)).rejects.toThrow('HTTP 500: no error detail');
    expect(api.calls).toHaveLength(1);
    expect(api.calls[0]!.url).toMatch(/^https:\/\/api\.example\.com\/zones\//);
  });
});

describe('retries', () => {
  test('retries a 429 after Retry-After, capped at 30 seconds', async () => {
    const api = client([status(429, {}, { 'retry-after': '2' }), status(429, {}, { 'retry-after': '90' })]);
    await purgeEverything(api.c);
    expect(api.sleeps).toEqual([2000, 30_000]);
  });

  test('backs off on a 5xx without Retry-After, then gives up', async () => {
    const api = client([status(500), status(502), status(503)]);
    await expect(purgeEverything(api.c)).rejects.toThrow('Cloudflare purge failed: HTTP 503');
    expect(api.sleeps).toEqual([1000, 2000]);
  });

  test('retries a thrown fetch and reports the last one', async () => {
    const down = () => new Error('socket hang up');
    const api = client([down(), down(), down()]);
    await expect(purgeEverything(api.c)).rejects.toThrow('request failed: Error: socket hang up');
    expect(api.sleeps).toEqual([1000, 2000]);
  });

  test('a null body keeps the retries of its status', async () => {
    const down = () => status(503, 'null');
    const api = client([down(), down(), down()]);
    await expect(purgeEverything(api.c)).rejects.toThrow('HTTP 503: no error detail');
    expect(api.calls).toHaveLength(3);
  });

  test('a 200 with a null body is a failure', async () => {
    const api = client([status(200, 'null')]);
    await expect(purgeEverything(api.c)).rejects.toThrow('HTTP 200: no error detail');
    expect(api.calls).toHaveLength(1);
  });

  test('each request carries its own 30 second timeout', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const signals: unknown[] = [];
    const api = client([], {
      fetch: (_url, init) => {
        signals.push(init.signal);
        return Promise.resolve(status(500));
      },
    });
    await expect(purgeEverything(api.c)).rejects.toThrow('HTTP 500');
    expect(timeout.mock.calls).toEqual([[30_000], [30_000], [30_000]]);
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
    expect(new Set(signals).size).toBe(3);
    timeout.mockRestore();
  });

  test('retries a request that timed out', async () => {
    const api = client([new DOMException('The operation timed out.', 'TimeoutError') as Error]);
    await purgeEverything(api.c);
    expect(api.calls).toHaveLength(2);
    expect(api.sleeps).toEqual([1000]);
  });

  test('does not retry another 4xx, and reports every error', async () => {
    const api = client([status(400, { success: false, errors: [{ code: 1, message: 'nope' }, 'odd'] })]);
    await expect(purgeEverything(api.c)).rejects.toThrow('HTTP 400: 1: nope; odd');
    expect(api.calls).toHaveLength(1);
  });

  test('a 200 that does not say success is a failure', async () => {
    const api = client([status(200, 'not json')]);
    await expect(purgeEverything(api.c)).rejects.toThrow('HTTP 200: no error detail');
  });
});
