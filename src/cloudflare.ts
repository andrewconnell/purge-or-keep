/**
 * The three Cloudflare purge calls this action makes: by URL, by prefix
 * and everything. `fetch` and `sleep` are injected so tests never reach
 * the network.
 */

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface CloudflareClient {
  zoneId: string;
  apiToken: string;
  fetch: FetchLike;
  sleep: (ms: number) => Promise<void>;
  /** Attempts per request; 429 and 5xx are retried. */
  attempts?: number;
  apiBase?: string;
}

const DEFAULT_API = 'https://api.cloudflare.com/client/v4';
const REQUEST_TIMEOUT_MS = 30_000;

interface ApiEnvelope {
  success?: unknown;
  errors?: unknown;
}

function describeErrors(body: ApiEnvelope): string {
  if (!Array.isArray(body.errors) || body.errors.length === 0) return 'no error detail';
  return body.errors
    .map((e: unknown) => {
      if (e && typeof e === 'object') {
        const { code, message } = e as { code?: unknown; message?: unknown };
        return `${String(code)}: ${String(message)}`;
      }
      return String(e);
    })
    .join('; ');
}

function retryDelayMs(res: Response, attempt: number): number {
  const header = Number(res.headers.get('retry-after'));
  if (Number.isFinite(header) && header > 0) return Math.min(header, 30) * 1000;
  return 1000 * 2 ** attempt;
}

async function purge(client: CloudflareClient, body: object): Promise<void> {
  const attempts = client.attempts ?? 3;
  const url = `${client.apiBase ?? DEFAULT_API}/zones/${encodeURIComponent(client.zoneId)}/purge_cache`;
  let lastError = '';

  for (let attempt = 0; attempt < attempts; attempt++) {
    let res: Response;
    try {
      res = await client.fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${client.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        // a hung request would stall the job; this one is retried
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (e) {
      // may quote the token; the caller redacts before reporting
      lastError = `request failed: ${String(e)}`;
      if (attempt + 1 < attempts) await client.sleep(1000 * 2 ** attempt);
      continue;
    }

    let parsed: ApiEnvelope = {};
    try {
      const json: unknown = await res.json();
      // `null` is valid JSON with no properties to read
      if (json !== null && typeof json === 'object') parsed = json;
    } catch {
      // a non-JSON body still has a status worth reporting
    }
    if (res.ok && parsed.success === true) return;

    lastError = `HTTP ${res.status}: ${describeErrors(parsed)}`;
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable) break;
    if (attempt + 1 < attempts) await client.sleep(retryDelayMs(res, attempt));
  }
  throw new Error(`Cloudflare purge failed: ${lastError}`);
}

export function purgeUrls(client: CloudflareClient, urls: string[]): Promise<void> {
  return purge(client, { files: urls });
}

/** Each prefix is `host/path`, without a scheme. */
export function purgePrefixes(client: CloudflareClient, prefixes: string[]): Promise<void> {
  return purge(client, { prefixes });
}

export function purgeEverything(client: CloudflareClient): Promise<void> {
  return purge(client, { purge_everything: true });
}
