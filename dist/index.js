// src/run.ts
import { appendFileSync } from "node:fs";

// src/changes.ts
import { readFileSync } from "node:fs";
function uniquePaths(paths) {
  return [...new Set(paths)].sort();
}
function readUtf8(file, options) {
  const bytes = readFileSync(file);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: options?.keepBom }).decode(bytes);
  } catch {
    throw new Error(`${file} is not valid UTF-8`);
  }
}

// src/changed-files.ts
function readChangedFiles(file) {
  let text;
  try {
    text = readUtf8(file);
  } catch (e) {
    return { ok: false, reason: `cannot read changed-files: ${String(e)}` };
  }
  const paths = text.split(/\r?\n/).filter((line) => line.trim() !== "").map((line) => line === "./" ? "/" : line.replace(/^\.\//, ""));
  if (paths.length === 0) return { ok: false, reason: "the changed-files list is empty" };
  return { ok: true, paths: uniquePaths(paths) };
}

// src/cloudflare.ts
var DEFAULT_API = "https://api.cloudflare.com/client/v4";
var REQUEST_TIMEOUT_MS = 3e4;
function describeErrors(body) {
  if (!Array.isArray(body.errors) || body.errors.length === 0) return "no error detail";
  return body.errors.map((e) => {
    if (e && typeof e === "object") {
      const { code: code2, message } = e;
      return `${String(code2)}: ${String(message)}`;
    }
    return String(e);
  }).join("; ");
}
function retryDelayMs(res, attempt) {
  const header = Number(res.headers.get("retry-after"));
  if (Number.isFinite(header) && header > 0) return Math.min(header, 30) * 1e3;
  return 1e3 * 2 ** attempt;
}
async function purge(client, body) {
  const attempts = client.attempts ?? 3;
  const url = `${client.apiBase ?? DEFAULT_API}/zones/${encodeURIComponent(client.zoneId)}/purge_cache`;
  let lastError = "";
  for (let attempt = 0; attempt < attempts; attempt++) {
    let res;
    try {
      res = await client.fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${client.apiToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(body),
        // a hung request would stall the job; this one is retried
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
    } catch (e) {
      lastError = `request failed: ${String(e)}`;
      if (attempt + 1 < attempts) await client.sleep(1e3 * 2 ** attempt);
      continue;
    }
    let parsed = {};
    try {
      const json = await res.json();
      if (json !== null && typeof json === "object") parsed = json;
    } catch {
    }
    if (res.ok && parsed.success === true) return;
    lastError = `HTTP ${res.status}: ${describeErrors(parsed)}`;
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable) break;
    if (attempt + 1 < attempts) await client.sleep(retryDelayMs(res, attempt));
  }
  throw new Error(`Cloudflare purge failed: ${lastError}`);
}
function purgeUrls(client, urls) {
  return purge(client, { files: urls });
}
function purgePrefixes(client, prefixes) {
  return purge(client, { prefixes });
}
function purgeEverything(client) {
  return purge(client, { purge_everything: true });
}

// src/hugo-logs.ts
import { readdirSync } from "node:fs";
import { join } from "node:path";
var DRY_RUN_SUFFIX = ".dryrun.log";
var DEPLOY_SUFFIX = ".deploy.log";
var RE_TARGET = /^Deploying to target "(.+)" \(.+\)$/;
var RE_IDENTIFIED = /^Identified (\d+) file\(s\) to upload, totaling .+, and (\d+) file\(s\) to delete\.$/;
var RE_NO_CHANGES = /^No changes required\.$/;
var RE_UPLOAD = /^\[DRY RUN\] Would upload: (.+) \(([^()]*)\): (not found at target|--force|size differs|md5 differs|remote md5 missing|unknown)$/;
var RE_DELETE = /^\[DRY RUN\] Would delete (.+)$/;
var RE_SKIPPED = /Skipping (\d+) deletes because it is more than --maxDeletes/;
var RE_NOT_FOUND = /^WARN\s+Failed to delete "(.+)" because it wasn't found: /;
var RE_ERRORS = /^Encountered \d+ errors\.$/;
var RE_ANSI = /\u001b\[[0-9;]*m/g;
function parseDeployLog(text) {
  const log = {
    target: null,
    summary: null,
    identifiedUploads: 0,
    identifiedDeletes: 0,
    skippedDeletes: null,
    notFoundDeletes: [],
    uploads: [],
    deletes: [],
    successes: 0,
    stray: null,
    errors: []
  };
  const summaries = [];
  const lines = text.split(/^[^\n]*\r\n/.test(text) ? "\r\n" : "\n");
  if (lines.at(-1) === "") lines.pop();
  for (const raw of lines) {
    const printed = raw.replace(RE_ANSI, "");
    const line = printed.trimEnd();
    let m;
    if (m = RE_TARGET.exec(line)) {
      if (log.target !== null && log.target !== m[1]) {
        log.errors.push(`more than one target in one log ("${log.target}", "${m[1]}")`);
      }
      if (summaries.length > 0) log.stray ??= line;
      log.target = m[1];
    } else if (m = RE_IDENTIFIED.exec(line)) {
      summaries.push(line);
      log.identifiedUploads = Number(m[1]);
      log.identifiedDeletes = Number(m[2]);
    } else if (RE_NO_CHANGES.test(line)) {
      summaries.push(line);
    } else if (m = RE_UPLOAD.exec(line)) {
      log.uploads.push(m[1]);
    } else if (m = RE_DELETE.exec(printed)) {
      log.deletes.push(m[1]);
    } else if (line.startsWith("[DRY RUN]")) {
      log.errors.push(`unrecognised dry-run line: ${line}`);
    } else if (m = RE_NOT_FOUND.exec(line)) {
      log.notFoundDeletes.push(m[1]);
    } else if (m = RE_SKIPPED.exec(line)) {
      log.skippedDeletes = Number(m[1]);
    } else if (RE_ERRORS.test(line)) {
      log.errors.push(line);
    } else if (line === "Success!") {
      log.successes++;
    } else if (summaries.length > 0) {
      log.stray ??= line;
    }
  }
  if (summaries.length > 1) log.errors.push("more than one summary line");
  log.summary = summaries[0] ?? null;
  return log;
}
function isNoChanges(log) {
  return log.summary !== null && RE_NO_CHANGES.test(log.summary);
}
function reconcileTarget(name, dry, real) {
  const fail2 = (why) => ({ ok: false, reason: `${name}: ${why}` });
  if (dry.errors.length > 0) return fail2(`dry run: ${dry.errors[0]}`);
  if (real.errors.length > 0) return fail2(`deploy: ${real.errors[0]}`);
  if (dry.stray !== null) return fail2(`dry run: unrecognised line after the summary: ${JSON.stringify(dry.stray)}`);
  if (dry.notFoundDeletes.length > 0) {
    return fail2(`dry run reports a failed delete of "${dry.notFoundDeletes[0]}", which only a real deploy can`);
  }
  if (dry.target === null || real.target === null) return fail2('no "Deploying to target" line');
  if (dry.target !== real.target) {
    return fail2(`dry run targeted "${dry.target}" but deploy targeted "${real.target}"`);
  }
  if (dry.summary === null) return fail2("dry run has no summary line");
  if (real.summary === null) return fail2("deploy has no summary line");
  if (dry.summary !== real.summary) {
    return fail2(`remote changed between dry run and deploy ("${dry.summary}" vs "${real.summary}")`);
  }
  if (isNoChanges(dry)) {
    if (dry.uploads.length + dry.deletes.length > 0) return fail2('"No changes" with file lines');
    return { ok: true, delta: { target: dry.target, uploads: [], deletes: [] } };
  }
  if (dry.successes === 0) return fail2("dry run did not report Success!");
  if (real.successes === 0) return fail2("deploy did not report Success!");
  if (dry.successes !== real.successes) return fail2("dry run and deploy report Success! a different number of times");
  if (dry.uploads.length !== dry.identifiedUploads) {
    return fail2(`dry run listed ${dry.uploads.length} uploads but identified ${dry.identifiedUploads}`);
  }
  let deletes = dry.deletes;
  if (dry.skippedDeletes !== null) {
    if (dry.skippedDeletes !== dry.identifiedDeletes || dry.deletes.length > 0) {
      return fail2("inconsistent skipped-delete report in dry run");
    }
    if (real.skippedDeletes !== dry.skippedDeletes) {
      return fail2("dry run skipped deletes but the deploy did not");
    }
    deletes = [];
  } else {
    if (real.skippedDeletes !== null) return fail2("deploy skipped deletes but the dry run did not");
    if (dry.deletes.length !== dry.identifiedDeletes) {
      return fail2(`dry run listed ${dry.deletes.length} deletes but identified ${dry.identifiedDeletes}`);
    }
  }
  for (const p of real.notFoundDeletes) {
    if (!deletes.includes(p)) return fail2(`deploy could not find "${p}", which is not in the dry run's deletes`);
  }
  deletes = deletes.filter((p) => !real.notFoundDeletes.includes(p));
  return { ok: true, delta: { target: dry.target, uploads: dry.uploads, deletes } };
}
function readHugoLogs(dir) {
  const unreadable = (e) => ({ ok: false, reason: `cannot read hugo-logs: ${String(e)}` });
  let names;
  try {
    names = readdirSync(dir);
  } catch (e) {
    return unreadable(e);
  }
  const dryNames = names.filter((n) => n.endsWith(DRY_RUN_SUFFIX)).map((n) => n.slice(0, -DRY_RUN_SUFFIX.length));
  const realNames = names.filter((n) => n.endsWith(DEPLOY_SUFFIX)).map((n) => n.slice(0, -DEPLOY_SUFFIX.length));
  if (dryNames.length === 0 && realNames.length === 0) {
    return { ok: false, reason: "no hugo deploy logs in the hugo-logs folder" };
  }
  for (const n of realNames) {
    if (!dryNames.includes(n)) return { ok: false, reason: `${n}: deploy log has no dry-run log` };
  }
  const paths = [];
  for (const n of dryNames.sort()) {
    if (!realNames.includes(n)) return { ok: false, reason: `${n}: dry-run log has no deploy log` };
    let dryText;
    let realText;
    try {
      dryText = readUtf8(join(dir, n + DRY_RUN_SUFFIX), { keepBom: true });
      realText = readUtf8(join(dir, n + DEPLOY_SUFFIX), { keepBom: true });
    } catch (e) {
      return unreadable(e);
    }
    const result2 = reconcileTarget(n, parseDeployLog(dryText), parseDeployLog(realText));
    if (!result2.ok) return result2;
    paths.push(...result2.delta.uploads, ...result2.delta.deletes);
  }
  return { ok: true, paths: uniquePaths(paths) };
}

// src/plan.ts
var MAX_PREFIXES_PER_REQUEST = 100;
var MAX_PREFIX_SEPARATORS = 31;
var MAX_URLS_PER_REQUEST = 500;
var AMBIGUOUS = /[%?#\\\u0000-\u001f\u007f!'()*[\]|]/;
var SERVER_CONFIG = /* @__PURE__ */ new Set([".htaccess", "_headers", "_redirects", "web.config", "staticwebapp.config.json"]);
var isServerConfig = (file) => SERVER_CONFIG.has(file.slice(file.lastIndexOf("/") + 1).toLowerCase());
var hasOuterWhitespace = (file) => file !== file.trim();
function urlPathsFor(file, indexDocument) {
  if (file === "" || AMBIGUOUS.test(file) || hasOuterWhitespace(file)) return null;
  const isFolder = file.endsWith("/");
  const name = isFolder ? file.slice(0, -1) : file;
  const segments = name === "" ? [] : name.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) return null;
  const last = segments.at(-1);
  const isIndex = !isFolder && indexDocument !== "" && last === indexDocument;
  let raw;
  if (isFolder || isIndex) {
    const dir = (isIndex ? segments.slice(0, -1) : segments).join("/");
    const slash = dir === "" ? "/" : `/${dir}/`;
    raw = [slash];
    if (indexDocument !== "") raw.push(slash + indexDocument);
    if (dir !== "") raw.push(`/${dir}`);
  } else {
    raw = [`/${file}`];
    if (/[^/]\.html$/.test(file)) raw.push(`/${file.slice(0, -".html".length)}`);
  }
  const encoded = raw.map((p) => new URL(p.replace(/ /g, "%20"), "https://encode.invalid").pathname);
  const lowercase = encoded.map((p) => p.replace(/%[0-9A-F]{2}/g, (escape) => escape.toLowerCase()));
  return [.../* @__PURE__ */ new Set([...encoded, ...lowercase])];
}
function prefixPathsFor(urlPaths) {
  const bare = [...new Set(urlPaths.map((p) => p.replace(/\/$/, "")))];
  return bare.filter((p) => !bare.some((other) => p.startsWith(`${other}/`)));
}
function batch(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
function optionError(opts) {
  if (opts.baseUrls.length === 0) return "base-urls is empty: list the scheme and host of each cache key";
  if (opts.baseUrls.some((base) => base.includes("@"))) {
    return "base-urls contains an @: list only the scheme and host of each cache key, without a user name or password";
  }
  for (const base of opts.baseUrls) {
    const u = URL.parse(base);
    if (u === null) return `base-urls entry is not a URL: ${base} (use a form like https://example.com)`;
    if (u.protocol !== "https:" && u.protocol !== "http:") return `base-urls entry must be http or https: ${base}`;
    if (u.pathname !== "/" || u.search !== "" || u.hash !== "") {
      return `base-urls entry must be scheme and host only: ${base}`;
    }
    if (u.hostname.includes("*")) return `base-urls entry must name one host, without a *: ${base}`;
    if (u.hostname.endsWith(".")) return `base-urls entry must not end its host in a dot: ${base}`;
  }
  if (opts.indexDocument.includes("/") || opts.indexDocument === "." || opts.indexDocument === "..") {
    return `index-document must be a file name, not a path: ${opts.indexDocument}`;
  }
  if (AMBIGUOUS.test(opts.indexDocument) || hasOuterWhitespace(opts.indexDocument)) {
    return `index-document is not a usable file name: ${JSON.stringify(opts.indexDocument)} (remove any of % ? # \\ | ! ' ( ) * [ ], control characters and outer whitespace)`;
  }
  for (const [input2, value] of [
    ["max-urls", opts.maxUrls],
    ["batch-size", opts.batchSize]
  ]) {
    if (!Number.isInteger(value) || value < 1) return `${input2} must be a whole number, 1 or more, not ${value}`;
  }
  if (opts.batchSize > MAX_URLS_PER_REQUEST) {
    return `batch-size must be ${MAX_URLS_PER_REQUEST} or less, the most Cloudflare takes in one request, not ${opts.batchSize}`;
  }
  return null;
}
function planPurge(changes, opts) {
  if (!changes.ok) {
    return { mode: "everything", reason: `cannot tell what changed: ${changes.reason}`, paths: [] };
  }
  const paths = uniquePaths(changes.paths);
  const everything = (reason) => ({ mode: "everything", reason, paths });
  const invalid = optionError(opts);
  if (invalid !== null) return everything(invalid);
  if (opts.queryStrings === void 0) {
    return everything('query-strings is not set: use "ignored" or "varied"');
  }
  if (paths.length === 0) return { mode: "none", reason: "the deploy changed no files", paths };
  const mapped = [];
  for (const file of paths) {
    if (isServerConfig(file)) {
      return everything(`a server configuration file changed, and it can change the response at any URL: ${file}`);
    }
    const urlPaths2 = urlPathsFor(file, opts.indexDocument);
    if (urlPaths2 === null) {
      return everything(
        hasOuterWhitespace(file) ? `cannot map a file name that starts or ends with whitespace to a URL: ${JSON.stringify(file)}` : `cannot map file name to a URL: ${file}`
      );
    }
    mapped.push({ file, urlPaths: urlPaths2 });
  }
  const bases = opts.baseUrls.map((b) => new URL(b));
  const urlPaths = new Set(mapped.flatMap((m) => m.urlPaths));
  const urls = [...new Set(bases.flatMap((b) => [...urlPaths].map((p) => b.origin + p)))];
  const prefixPaths = /* @__PURE__ */ new Set();
  if (opts.queryStrings === "varied") {
    if (urlPaths.has("/")) {
      return everything("the home page changed, and its query-string copies can only be cleared with the whole host");
    }
    for (const m of mapped) {
      for (const p of prefixPathsFor(m.urlPaths)) {
        if (p.split("/").length - 1 > MAX_PREFIX_SEPARATORS) {
          return everything(
            `too deep for a prefix purge, which allows ${MAX_PREFIX_SEPARATORS} path separators: ${m.file}`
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
    mode: "urls",
    reason: `${paths.length} changed files map to ${size}`,
    paths,
    urls,
    prefixes,
    urlBatches: batch(urls, opts.batchSize),
    prefixBatches: batch(prefixes, Math.min(opts.batchSize, MAX_PREFIXES_PER_REQUEST))
  };
}

// src/run.ts
var QUERY_STRINGS_DOCS = "https://github.com/andrewconnell/purge-or-keep#query-strings";
var REMEDY = "Before the next deploy, re-run the failed job or purge everything by hand. If a newer deploy has already run, purge by hand: a re-run would deploy the old commit.";
var FIX_INPUT = "Correct that input, then start a new run: a re-run uses the old workflow file. If this run or a later one has already deployed, also purge everything by hand.";
var MIN_TOKEN_LENGTH = 8;
var SUMMARY_LIST_CAP = 50;
function input(env, name) {
  return (env[`INPUT_${name.toUpperCase()}`] ?? "").trim();
}
function flag(value) {
  const v = value.toLowerCase();
  if (v === "true") return true;
  return v === "false" || v === "" ? false : null;
}
function count(value, fallback) {
  return value === "" ? fallback : Number(value);
}
function oneLine(text) {
  return text.replaceAll("\r", "\\r").replaceAll("\n", "\\n");
}
function redact(env, text) {
  const token = input(env, "api-token");
  if (token.length < MIN_TOKEN_LENGTH) return text;
  return text.replace(new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "***");
}
function redactPlan(env, plan) {
  const one = (text) => redact(env, text);
  const all = (items) => items.map(one);
  const reason = one(plan.reason);
  const paths = all(plan.paths);
  if (plan.mode !== "urls") return { ...plan, reason, paths };
  return {
    ...plan,
    reason,
    paths,
    urls: all(plan.urls),
    prefixes: all(plan.prefixes),
    urlBatches: plan.urlBatches.map(all),
    prefixBatches: plan.prefixBatches.map(all)
  };
}
function logLine(deps2, line) {
  deps2.log(oneLine(redact(deps2.env, line)).replaceAll("##[", "##\\["));
}
function annotate(deps2, level, message) {
  const data = redact(deps2.env, message).replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  deps2.log(`::${level}::${data}`);
}
var fullPlan = (reason) => ({ mode: "everything", reason, paths: [] });
function decide(env) {
  const purgeAsked = input(env, "purge-everything");
  const everything = flag(purgeAsked);
  if (everything === true) return { plan: fullPlan("purge-everything input is true"), asked: true };
  if (everything === null) {
    return { plan: fullPlan(`purge-everything must be true or false, not ${JSON.stringify(purgeAsked)}`) };
  }
  const logs = input(env, "hugo-logs");
  const list = input(env, "changed-files");
  if (logs === "" === (list === "")) return { plan: fullPlan("set exactly one of hugo-logs and changed-files") };
  const baseUrls = input(env, "base-urls");
  const token = input(env, "api-token");
  if (token.length >= MIN_TOKEN_LENGTH && baseUrls.toLowerCase().includes(token.toLowerCase())) {
    return {
      plan: fullPlan("base-urls contains the value of api-token: list only the scheme and host of each cache key")
    };
  }
  const given = input(env, "query-strings");
  const queryStrings = given === "ignored" || given === "varied" ? given : void 0;
  const plan = planPurge(logs !== "" ? readHugoLogs(logs) : readChangedFiles(list), {
    baseUrls: baseUrls.split(/[\n,]/).map((s) => s.trim()).filter((s) => s !== ""),
    // An empty value disables directory forms; only an absent one defaults.
    indexDocument: env["INPUT_INDEX-DOCUMENT"] === void 0 ? "index.html" : input(env, "index-document"),
    maxUrls: count(input(env, "max-urls"), 1500),
    batchSize: count(input(env, "batch-size"), 100),
    queryStrings
  });
  if (queryStrings !== void 0) return { plan };
  const what = given === "" ? "is not set" : `is ${JSON.stringify(given)}`;
  if (!plan.reason.startsWith("query-strings ")) {
    return { plan, note: `query-strings ${what}, see ${QUERY_STRINGS_DOCS}` };
  }
  const reason = given === "" ? plan.reason : `query-strings ${what}: use "ignored" or "varied"`;
  return { plan: { ...plan, reason }, note: `see ${QUERY_STRINGS_DOCS}` };
}
function onRerun(env, decision) {
  const attempt = env["GITHUB_RUN_ATTEMPT"] ?? "";
  if (attempt === "" || attempt === "1" || decision.plan.mode === "everything") return decision;
  const reason = `GITHUB_RUN_ATTEMPT is ${JSON.stringify(attempt)}: this is a re-run, so changes from the earlier attempt may be missing from the list`;
  return { plan: { mode: "everything", reason, paths: decision.plan.paths } };
}
function connect(deps2) {
  const zoneId = input(deps2.env, "zone-id");
  const apiToken = input(deps2.env, "api-token");
  const missing = [zoneId === "" && "zone-id", apiToken === "" && "api-token"].filter(Boolean);
  if (missing.length > 0) return `${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} required`;
  return { zoneId, apiToken, fetch: deps2.fetch, sleep: (ms) => deps2.sleep(ms) };
}
function fail(deps2, base, why, remedy = REMEDY) {
  const error = redact(deps2.env, `${why.replace(/\.$/, "")}. ${remedy}`);
  annotate(deps2, "error", error);
  return { ...base, exitCode: 1, outcome: "failed", error };
}
async function purgeAll(deps2, client, base) {
  try {
    await purgeEverything(client);
  } catch (e) {
    return fail(deps2, base, e.message);
  }
  logLine(deps2, "purged everything");
  return { ...base, exitCode: 0, outcome: "purged-everything" };
}
async function run(deps2) {
  const { env } = deps2;
  const decision = onRerun(env, decide(env));
  const plan = redactPlan(env, decision.plan);
  const note = decision.note === void 0 ? void 0 : redact(env, decision.note);
  const base = { plan, note };
  const dryRunGiven = input(env, "dry-run");
  const dryRun = flag(dryRunGiven);
  const client = connect(deps2);
  const callsCloudflare = dryRun === false && typeof client !== "string";
  logLine(deps2, `purge plan: ${plan.mode} (${plan.reason})`);
  if (plan.mode === "urls") for (const item of [...plan.prefixes, ...plan.urls]) logLine(deps2, `  ${item}`);
  if (plan.mode === "everything" && !decision.asked) {
    const label = callsCloudflare ? "full purge" : "would purge everything";
    annotate(deps2, "warning", `${label}: ${plan.reason}${note === void 0 ? "" : `; ${note}`}`);
  }
  if (dryRun === null) {
    const why = `dry-run must be true or false, not ${JSON.stringify(dryRunGiven)}, so nothing was purged`;
    return fail(deps2, base, why, FIX_INPUT);
  }
  if (dryRun) return { ...base, exitCode: 0, outcome: "dry-run" };
  if (typeof client === "string") return fail(deps2, base, client, FIX_INPUT);
  if (plan.mode === "none") return { ...base, exitCode: 0, outcome: "nothing-to-purge" };
  const keys = decision.plan;
  if (keys.mode !== "urls") return purgeAll(deps2, client, base);
  try {
    for (const [i, batch2] of keys.prefixBatches.entries()) {
      await purgePrefixes(client, batch2);
      logLine(deps2, `purged prefix batch ${i + 1} of ${keys.prefixBatches.length} (${batch2.length} prefixes)`);
    }
    for (const [i, batch2] of keys.urlBatches.entries()) {
      await purgeUrls(client, batch2);
      logLine(deps2, `purged URL batch ${i + 1} of ${keys.urlBatches.length} (${batch2.length} URLs)`);
    }
  } catch (e) {
    const fallbackReason = redact(env, e.message);
    annotate(deps2, "warning", `selective purge failed, purging everything: ${fallbackReason}`);
    return purgeAll(deps2, client, { ...base, fallbackReason });
  }
  return { ...base, exitCode: 0, outcome: "purged-urls" };
}
async function crashFallback(deps2, error) {
  const plan = fullPlan(redact(deps2.env, `the action crashed: ${String(error)}`));
  const base = { plan };
  const dryRun = flag(input(deps2.env, "dry-run"));
  const client = connect(deps2);
  const callsCloudflare = dryRun === false && typeof client !== "string";
  annotate(deps2, "warning", `${callsCloudflare ? "full purge" : "would purge everything"}: ${plan.reason}`);
  if (dryRun !== false) {
    const why = "the action crashed during a dry run, so nothing was purged";
    return fail(deps2, base, why, dryRun === null ? FIX_INPUT : REMEDY);
  }
  return typeof client === "string" ? fail(deps2, base, client, FIX_INPUT) : purgeAll(deps2, client, base);
}
var OUTCOME_TEXT = {
  "dry-run": "Dry run: nothing was purged",
  "nothing-to-purge": "Nothing to purge",
  "purged-urls": "Purged by URL",
  "purged-everything": "Purged everything",
  failed: "FAILED: the cache may still hold stale pages"
};
function code(text) {
  const line = oneLine(text);
  const longest = (line.match(/`+/g) ?? []).reduce((max, ticks) => Math.max(max, ticks.length), 0);
  const fence = "`".repeat(longest + 1);
  const pad = line.startsWith("`") || line.endsWith("`") ? " " : "";
  return `${fence}${pad}${line}${pad}${fence}`;
}
function renderSummary(result2) {
  const { plan } = result2;
  const lines = ["### Purge or Keep", "", `**${OUTCOME_TEXT[result2.outcome]}** (plan: \`${plan.mode}\`)`, ""];
  for (const [label, text] of [
    ["Reason", plan.reason],
    ["Note", result2.note],
    ["Fell back to a full purge", result2.fallbackReason],
    ["Error", result2.error]
  ]) {
    if (text !== void 0) lines.push(`${label}: ${code(text)}`, "");
  }
  if (plan.paths.length > 0) lines.push(`Changed files: ${plan.paths.length}`, "");
  if (plan.mode === "urls") {
    for (const [label, items, batches] of [
      ["URLs", plan.urls, plan.urlBatches],
      ["Prefixes", plan.prefixes, plan.prefixBatches]
    ]) {
      if (items.length === 0) continue;
      lines.push(`<details><summary>${label}: ${items.length} in ${batches.length} request(s)</summary>`, "");
      for (const item of items.slice(0, SUMMARY_LIST_CAP)) lines.push(`- ${code(item)}`);
      if (items.length > SUMMARY_LIST_CAP) lines.push(`- \u2026 ${items.length - SUMMARY_LIST_CAP} more in the step log`);
      lines.push("", "</details>", "");
    }
  }
  return lines.join("\n") + "\n";
}
function writeOutputs(result2, env) {
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, renderSummary(result2));
  const file = env.GITHUB_OUTPUT;
  if (!file) return;
  const output = (name, value) => {
    const delim = `PURGE_EOF_${process.pid}`;
    appendFileSync(file, name === "reason" ? `${name}<<${delim}
${value}
${delim}
` : `${name}=${value}
`);
  };
  const { plan, fallbackReason } = result2;
  const fellBack = fallbackReason === void 0 ? "" : `; fell back to a full purge: ${fallbackReason}`;
  output("mode", plan.mode);
  output("outcome", result2.outcome);
  output("url-count", String(plan.mode === "urls" ? plan.urls.length : 0));
  output("reason", oneLine(plan.reason + fellBack));
}

// src/main.ts
var deps = {
  env: process.env,
  fetch: (url, init) => fetch(url, init),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log: (line) => console.log(line)
};
var result = await run(deps).catch((error) => crashFallback(deps, error));
writeOutputs(result, process.env);
process.exitCode = result.exitCode;
