/**
 * Turns the files a deploy changed into the URLs and prefixes to purge,
 * and decides between a selective purge, a full purge, or none.
 *
 * The rule is fail-safe: anything this module cannot map with
 * certainty makes the plan `everything`. A URL left out stays stale at
 * the edge for its full TTL; an unneeded full purge only costs a cold
 * cache.
 */
import { type ChangeResult, uniquePaths } from './changes.ts';

/** Whether the edge keeps one copy per path, or one per query string. */
export type QueryStrings = 'ignored' | 'varied';

export interface PlanOptions {
  /** Scheme + host of every cache key to purge, e.g. `https://example.com`. */
  baseUrls: string[];
  /** The file a directory URL serves, e.g. `index.html`. Empty disables. */
  indexDocument: string;
  /** Above this many URLs and prefixes, purge everything instead. */
  maxUrls: number;
  /** URLs per purge request (the plan's per-request limit). */
  batchSize: number;
  queryStrings: QueryStrings | undefined;
}

export type PurgePlan =
  | { mode: 'none' | 'everything'; reason: string; paths: string[] }
  | {
      mode: 'urls';
      reason: string;
      paths: string[];
      urls: string[];
      prefixes: string[];
      urlBatches: string[][];
      prefixBatches: string[][];
    };

// Cloudflare's limits for a purge by prefix.
const MAX_PREFIXES_PER_REQUEST = 100;
const MAX_PREFIX_SEPARATORS = 31;
// And for a purge by URL, on the plan that allows the most.
const MAX_URLS_PER_REQUEST = 500;

// A file name carrying one of these cannot be mapped to a single request
// URL: `%` may or may not be an escape, `?` and `#` end the path, `\` is
// rewritten to `/` by URL parsers, which also drop some control
// characters. A URL parser leaves the rest as they are, but Hugo can
// link to them percent-encoded (Go's path escaping), and the edge caches
// `/a(1).png` and `/a%281%29.png` apart. test/hugo/ checks this set
// against real Hugo links.
const AMBIGUOUS = /[%?#\\\u0000-\u001f\u007f!'()*[\]|]/;

// Files a web server or host reads as configuration. A change to one can
// alter the response at URLs whose own files did not change.
const SERVER_CONFIG = new Set(['.htaccess', '_headers', '_redirects', 'web.config', 'staticwebapp.config.json']);
// Case is ignored because IIS ignores it.
const isServerConfig = (file: string) => SERVER_CONFIG.has(file.slice(file.lastIndexOf('/') + 1).toLowerCase());

// A URL parser strips spaces from the end of a URL, and there is no
// telling whether outer whitespace is part of the name or a stray.
const hasOuterWhitespace = (file: string) => file !== file.trim();

/**
 * The URL paths (leading `/`, percent-encoded the way a URL parser
 * encodes a request path) under which the edge may cache `file`, or
 * null when the file name is ambiguous.
 *
 * `file` is relative to the host root. A trailing `/` names a folder
 * (`hugo deploy` with `stripIndexHTML`, or an rsync folder line), and
 * `/` alone is the root.
 *
 * A directory index (`a/b/index.html`) is cached under `/a/b/`,
 * `/a/b/index.html` and `/a/b`: many origins answer the slashless form
 * too, with the page or a redirect, and the edge caches that answer.
 * Any other `about.html` may also be served, so cached, as `/about`.
 *
 * Paths whose escapes hold a letter come again in lowercase (`%c3%a9`):
 * Hugo's templates write a `relURL` link so, and the edge can cache the
 * two apart.
 */
export function urlPathsFor(file: string, indexDocument: string): string[] | null {
  if (file === '' || AMBIGUOUS.test(file) || hasOuterWhitespace(file)) return null;
  const isFolder = file.endsWith('/');
  const name = isFolder ? file.slice(0, -1) : file;
  const segments = name === '' ? [] : name.split('/');
  // Also rejects a leading `/` and a URL given in place of a file.
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return null;

  const last = segments.at(-1);
  const isIndex = !isFolder && indexDocument !== '' && last === indexDocument;

  let raw: string[];
  if (isFolder || isIndex) {
    const dir = (isIndex ? segments.slice(0, -1) : segments).join('/');
    const slash = dir === '' ? '/' : `/${dir}/`;
    raw = [slash];
    if (indexDocument !== '') raw.push(slash + indexDocument);
    if (dir !== '') raw.push(`/${dir}`);
  } else {
    raw = [`/${file}`];
    // A file named only `.html` has no name left without it.
    if (/[^/]\.html$/.test(file)) raw.push(`/${file.slice(0, -'.html'.length)}`);
  }

  // Encode exactly as the WHATWG URL parser does, which is how a request
  // path reaches the edge. Spaces go first: the parser strips one from
  // the end of a URL, and the forms cut from `a /` or `about .html` end
  // in one. A literal `%` is rejected above, so none is encoded twice.
  const encoded = raw.map((p) => new URL(p.replace(/ /g, '%20'), 'https://encode.invalid').pathname);
  const lowercase = encoded.map((p) => p.replace(/%[0-9A-F]{2}/g, (escape) => escape.toLowerCase()));
  return [...new Set([...encoded, ...lowercase])];
}

/**
 * The prefixes that cover one file's URL paths: each path without its
 * trailing slash, minus any that sits below another of them.
 */
function prefixPathsFor(urlPaths: string[]): string[] {
  const bare = [...new Set(urlPaths.map((p) => p.replace(/\/$/, '')))];
  return bare.filter((p) => !bare.some((other) => p.startsWith(`${other}/`)));
}

/** Splits `items` into consecutive chunks of at most `size`. */
function batch<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Why an option would make a selective purge wrong, or null. */
function optionError(opts: PlanOptions): string | null {
  if (opts.baseUrls.length === 0) return 'base-urls is empty: list the scheme and host of each cache key';
  // Checked over every entry first, and not echoed: it may be a password,
  // and a comma in one splits it over two entries.
  if (opts.baseUrls.some((base) => base.includes('@'))) {
    return 'base-urls contains an @: list only the scheme and host of each cache key, without a user name or password';
  }
  for (const base of opts.baseUrls) {
    const u = URL.parse(base);
    if (u === null) return `base-urls entry is not a URL: ${base} (use a form like https://example.com)`;
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return `base-urls entry must be http or https: ${base}`;
    if (u.pathname !== '/' || u.search !== '' || u.hash !== '') {
      return `base-urls entry must be scheme and host only: ${base}`;
    }
    if (u.hostname.includes('*')) return `base-urls entry must name one host, without a *: ${base}`;
    if (u.hostname.endsWith('.')) return `base-urls entry must not end its host in a dot: ${base}`;
  }
  if (opts.indexDocument.includes('/') || opts.indexDocument === '.' || opts.indexDocument === '..') {
    return `index-document must be a file name, not a path: ${opts.indexDocument}`;
  }
  // It is appended to folder URLs, so it must map to one, as a file does.
  if (AMBIGUOUS.test(opts.indexDocument) || hasOuterWhitespace(opts.indexDocument)) {
    return `index-document is not a usable file name: ${JSON.stringify(opts.indexDocument)} (remove any of % ? # \\ | ! ' ( ) * [ ], control characters and outer whitespace)`;
  }
  for (const [input, value] of [
    ['max-urls', opts.maxUrls],
    ['batch-size', opts.batchSize],
  ] as const) {
    if (!Number.isInteger(value) || value < 1) return `${input} must be a whole number, 1 or more, not ${value}`;
  }
  if (opts.batchSize > MAX_URLS_PER_REQUEST) {
    return `batch-size must be ${MAX_URLS_PER_REQUEST} or less, the most Cloudflare takes in one request, not ${opts.batchSize}`;
  }
  return null;
}

export function planPurge(changes: ChangeResult, opts: PlanOptions): PurgePlan {
  if (!changes.ok) {
    return { mode: 'everything', reason: `cannot tell what changed: ${changes.reason}`, paths: [] };
  }
  const paths = uniquePaths(changes.paths);
  const everything = (reason: string): PurgePlan => ({ mode: 'everything', reason, paths });

  const invalid = optionError(opts);
  if (invalid !== null) return everything(invalid);
  if (opts.queryStrings === undefined) {
    return everything('query-strings is not set: use "ignored" or "varied"');
  }
  if (paths.length === 0) return { mode: 'none', reason: 'the deploy changed no files', paths };

  const mapped: { file: string; urlPaths: string[] }[] = [];
  for (const file of paths) {
    if (isServerConfig(file)) {
      return everything(`a server configuration file changed, and it can change the response at any URL: ${file}`);
    }
    const urlPaths = urlPathsFor(file, opts.indexDocument);
    if (urlPaths === null) {
      return everything(
        hasOuterWhitespace(file)
          ? `cannot map a file name that starts or ends with whitespace to a URL: ${JSON.stringify(file)}`
          : `cannot map file name to a URL: ${file}`,
      );
    }
    mapped.push({ file, urlPaths });
  }

  const bases = opts.baseUrls.map((b) => new URL(b));
  const urlPaths = new Set(mapped.flatMap((m) => m.urlPaths));
  const urls = [...new Set(bases.flatMap((b) => [...urlPaths].map((p) => b.origin + p)))];

  const prefixPaths = new Set<string>();
  if (opts.queryStrings === 'varied') {
    if (urlPaths.has('/')) {
      return everything('the home page changed, and its query-string copies can only be cleared with the whole host');
    }
    for (const m of mapped) {
      for (const p of prefixPathsFor(m.urlPaths)) {
        // A prefix is `host/path`, so the path's slashes are all of them.
        if (p.split('/').length - 1 > MAX_PREFIX_SEPARATORS) {
          return everything(
            `too deep for a prefix purge, which allows ${MAX_PREFIX_SEPARATORS} path separators: ${m.file}`,
          );
        }
        prefixPaths.add(p);
      }
    }
  }
  const prefixes = [...new Set(bases.flatMap((b) => [...prefixPaths].map((p) => b.host + p)))];

  const size = prefixes.length > 0 ? `${urls.length} URLs and ${prefixes.length} prefixes` : `${urls.length} URLs`;
  if (urls.length + prefixes.length > opts.maxUrls) {
    return everything(`${size} is over the max-urls limit of ${opts.maxUrls}`);
  }

  return {
    mode: 'urls',
    reason: `${paths.length} changed files map to ${size}`,
    paths,
    urls,
    prefixes,
    urlBatches: batch(urls, opts.batchSize),
    prefixBatches: batch(prefixes, Math.min(opts.batchSize, MAX_PREFIXES_PER_REQUEST)),
  };
}
