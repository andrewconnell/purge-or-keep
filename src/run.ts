/**
 * One run of the action: reads the inputs and the changed files, plans
 * the purge, carries it out and reports it.
 *
 * Exit code 0 means the edge no longer holds anything the deploy
 * changed (or this was a dry run). 1 means it may: nothing could be
 * purged, or `dry-run` asked for something unclear.
 */
import { appendFileSync } from 'node:fs';

import { readChangedFiles } from './changed-files.ts';
import { type CloudflareClient, type FetchLike, purgeEverything, purgePrefixes, purgeUrls } from './cloudflare.ts';
import { readHugoLogs } from './hugo-logs.ts';
import { planPurge, type PurgePlan } from './plan.ts';

export interface RunDeps {
  env: NodeJS.ProcessEnv;
  fetch: FetchLike;
  sleep(ms: number): Promise<void>;
  log(line: string): void;
}

export type Outcome = 'dry-run' | 'nothing-to-purge' | 'purged-urls' | 'purged-everything' | 'failed';

export interface RunResult {
  exitCode: 0 | 1;
  plan: PurgePlan;
  outcome: Outcome;
  /** What the plan's reason does not say about a bad input. */
  note?: string;
  /** Set when a selective purge failed and the run fell back. */
  fallbackReason?: string;
  error?: string;
}

const QUERY_STRINGS_DOCS = 'https://github.com/andrewconnell/purge-or-keep#query-strings';
const REMEDY =
  'Before the next deploy, re-run the failed job or purge everything by hand. If a newer deploy has already run, purge by hand: a re-run would deploy the old commit.';
const FIX_INPUT =
  'Correct that input, then start a new run: a re-run uses the old workflow file. If this run or a later one has already deployed, also purge everything by hand.';
// Below this it is a placeholder, not a token, and could be part of any
// host or file name.
const MIN_TOKEN_LENGTH = 8;
const SUMMARY_LIST_CAP = 50;

export function input(env: NodeJS.ProcessEnv, name: string): string {
  return (env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
}

/** `true`, `false` in any case, empty for false; null for anything else. */
function flag(value: string): boolean | null {
  const v = value.toLowerCase();
  if (v === 'true') return true;
  return v === 'false' || v === '' ? false : null;
}

/** NaN reaches the planner, which rejects it and names the input. */
function count(value: string, fallback: number): number {
  return value === '' ? fallback : Number(value);
}

/** Keeps text on one line: a line break could start a workflow command. */
function oneLine(text: string): string {
  return text.replaceAll('\r', '\\r').replaceAll('\n', '\\n');
}

/**
 * Everything that leaves the run passes through here: the token never may.
 * Case is ignored because the URL parser lowercases host names.
 */
function redact(env: NodeJS.ProcessEnv, text: string): string {
  const token = input(env, 'api-token');
  if (token.length < MIN_TOKEN_LENGTH) return text;
  return text.replace(new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '***');
}

/** The plan as it is reported. The purge itself uses the plan unredacted. */
function redactPlan(env: NodeJS.ProcessEnv, plan: PurgePlan): PurgePlan {
  const one = (text: string) => redact(env, text);
  const all = (items: string[]) => items.map(one);
  const reason = one(plan.reason);
  const paths = all(plan.paths);
  if (plan.mode !== 'urls') return { ...plan, reason, paths };
  return {
    ...plan,
    reason,
    paths,
    urls: all(plan.urls),
    prefixes: all(plan.prefixes),
    urlBatches: plan.urlBatches.map(all),
    prefixBatches: plan.prefixBatches.map(all),
  };
}

function logLine(deps: RunDeps, line: string): void {
  // The runner also obeys the older `##[command]` form anywhere in a
  // line, and file names reach the log.
  deps.log(oneLine(redact(deps.env, line)).replaceAll('##[', '##\\['));
}

function annotate(deps: RunDeps, level: 'warning' | 'error', message: string): void {
  const data = redact(deps.env, message).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
  deps.log(`::${level}::${data}`);
}

const fullPlan = (reason: string): PurgePlan => ({ mode: 'everything', reason, paths: [] });

interface Decision {
  plan: PurgePlan;
  /** True when the user asked for the full purge, so it needs no warning. */
  asked?: boolean;
  note?: string;
}

function decide(env: NodeJS.ProcessEnv): Decision {
  const purgeAsked = input(env, 'purge-everything');
  const everything = flag(purgeAsked);
  if (everything === true) return { plan: fullPlan('purge-everything input is true'), asked: true };
  if (everything === null) {
    return { plan: fullPlan(`purge-everything must be true or false, not ${JSON.stringify(purgeAsked)}`) };
  }

  const logs = input(env, 'hugo-logs');
  const list = input(env, 'changed-files');
  if ((logs === '') === (list === '')) return { plan: fullPlan('set exactly one of hugo-logs and changed-files') };

  const baseUrls = input(env, 'base-urls');
  const token = input(env, 'api-token');
  // It would be listed as a host name. Do not echo the input.
  if (token.length >= MIN_TOKEN_LENGTH && baseUrls.toLowerCase().includes(token.toLowerCase())) {
    return {
      plan: fullPlan('base-urls contains the value of api-token: list only the scheme and host of each cache key'),
    };
  }

  const given = input(env, 'query-strings');
  const queryStrings = given === 'ignored' || given === 'varied' ? given : undefined;
  const plan = planPurge(logs !== '' ? readHugoLogs(logs) : readChangedFiles(list), {
    baseUrls: baseUrls
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter((s) => s !== ''),
    // An empty value disables directory forms; only an absent one defaults.
    indexDocument: env['INPUT_INDEX-DOCUMENT'] === undefined ? 'index.html' : input(env, 'index-document'),
    maxUrls: count(input(env, 'max-urls'), 1500),
    batchSize: count(input(env, 'batch-size'), 100),
    queryStrings,
  });
  if (queryStrings !== undefined) return { plan };
  const what = given === '' ? 'is not set' : `is ${JSON.stringify(given)}`;
  // Another bad input gave the reason, so the note has to name this one.
  if (!plan.reason.startsWith('query-strings ')) {
    return { plan, note: `query-strings ${what}, see ${QUERY_STRINGS_DOCS}` };
  }
  // The planner only saw undefined, so it says "not set" for any value.
  const reason = given === '' ? plan.reason : `query-strings ${what}: use "ignored" or "varied"`;
  return { plan: { ...plan, reason }, note: `see ${QUERY_STRINGS_DOCS}` };
}

/**
 * On a re-run the deploy finds the earlier attempt's files up to date
 * and leaves them out, so neither an empty nor a selective plan can be
 * trusted. A plan that is already `everything` keeps its reason. The
 * runner sets GITHUB_RUN_ATTEMPT; anything but missing, empty or 1
 * counts as a re-run.
 */
function onRerun(env: NodeJS.ProcessEnv, decision: Decision): Decision {
  const attempt = env['GITHUB_RUN_ATTEMPT'] ?? '';
  if (attempt === '' || attempt === '1' || decision.plan.mode === 'everything') return decision;
  const reason = `GITHUB_RUN_ATTEMPT is ${JSON.stringify(attempt)}: this is a re-run, so changes from the earlier attempt may be missing from the list`;
  return { plan: { mode: 'everything', reason, paths: decision.plan.paths } };
}

/** The client, or why there is none. */
function connect(deps: RunDeps): CloudflareClient | string {
  const zoneId = input(deps.env, 'zone-id');
  const apiToken = input(deps.env, 'api-token');
  const missing = [zoneId === '' && 'zone-id', apiToken === '' && 'api-token'].filter(Boolean);
  if (missing.length > 0) return `${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} required`;
  return { zoneId, apiToken, fetch: deps.fetch, sleep: (ms) => deps.sleep(ms) };
}

type Base = Pick<RunResult, 'plan' | 'note' | 'fallbackReason'>;

function fail(deps: RunDeps, base: Base, why: string, remedy = REMEDY): RunResult {
  const error = redact(deps.env, `${why.replace(/\.$/, '')}. ${remedy}`);
  annotate(deps, 'error', error);
  return { ...base, exitCode: 1, outcome: 'failed', error };
}

async function purgeAll(deps: RunDeps, client: CloudflareClient, base: Base): Promise<RunResult> {
  try {
    await purgeEverything(client);
  } catch (e) {
    return fail(deps, base, (e as Error).message);
  }
  logLine(deps, 'purged everything');
  return { ...base, exitCode: 0, outcome: 'purged-everything' };
}

export async function run(deps: RunDeps): Promise<RunResult> {
  const { env } = deps;
  const decision = onRerun(env, decide(env));
  const plan = redactPlan(env, decision.plan);
  const note = decision.note === undefined ? undefined : redact(env, decision.note);
  const base: Base = { plan, note };

  const dryRunGiven = input(env, 'dry-run');
  const dryRun = flag(dryRunGiven);
  const client = connect(deps);
  const callsCloudflare = dryRun === false && typeof client !== 'string';

  logLine(deps, `purge plan: ${plan.mode} (${plan.reason})`);
  if (plan.mode === 'urls') for (const item of [...plan.prefixes, ...plan.urls]) logLine(deps, `  ${item}`);
  if (plan.mode === 'everything' && !decision.asked) {
    const label = callsCloudflare ? 'full purge' : 'would purge everything';
    annotate(deps, 'warning', `${label}: ${plan.reason}${note === undefined ? '' : `; ${note}`}`);
  }

  if (dryRun === null) {
    const why = `dry-run must be true or false, not ${JSON.stringify(dryRunGiven)}, so nothing was purged`;
    return fail(deps, base, why, FIX_INPUT);
  }
  if (dryRun) return { ...base, exitCode: 0, outcome: 'dry-run' };

  // Before the nothing-to-purge exit, so that a missing credential fails
  // the first run and not the first one with something to purge.
  if (typeof client === 'string') return fail(deps, base, client, FIX_INPUT);
  if (plan.mode === 'none') return { ...base, exitCode: 0, outcome: 'nothing-to-purge' };
  // the unredacted plan from here: these are the keys to purge
  const keys = decision.plan;
  if (keys.mode !== 'urls') return purgeAll(deps, client, base);

  try {
    // Prefixes first: they share a rate limit with the full purge.
    for (const [i, batch] of keys.prefixBatches.entries()) {
      await purgePrefixes(client, batch);
      logLine(deps, `purged prefix batch ${i + 1} of ${keys.prefixBatches.length} (${batch.length} prefixes)`);
    }
    for (const [i, batch] of keys.urlBatches.entries()) {
      await purgeUrls(client, batch);
      logLine(deps, `purged URL batch ${i + 1} of ${keys.urlBatches.length} (${batch.length} URLs)`);
    }
  } catch (e) {
    const fallbackReason = redact(env, (e as Error).message);
    annotate(deps, 'warning', `selective purge failed, purging everything: ${fallbackReason}`);
    return purgeAll(deps, client, { ...base, fallbackReason });
  }
  return { ...base, exitCode: 0, outcome: 'purged-urls' };
}

/**
 * For an error `run` did not expect. What was purged before it is
 * unknown, so purge everything, unless this may be a dry run.
 */
export async function crashFallback(deps: RunDeps, error: unknown): Promise<RunResult> {
  const plan = fullPlan(redact(deps.env, `the action crashed: ${String(error)}`));
  const base: Base = { plan };
  const dryRun = flag(input(deps.env, 'dry-run'));
  const client = connect(deps);
  const callsCloudflare = dryRun === false && typeof client !== 'string';
  annotate(deps, 'warning', `${callsCloudflare ? 'full purge' : 'would purge everything'}: ${plan.reason}`);
  if (dryRun !== false) {
    const why = 'the action crashed during a dry run, so nothing was purged';
    return fail(deps, base, why, dryRun === null ? FIX_INPUT : REMEDY);
  }
  return typeof client === 'string' ? fail(deps, base, client, FIX_INPUT) : purgeAll(deps, client, base);
}

const OUTCOME_TEXT: Record<Outcome, string> = {
  'dry-run': 'Dry run: nothing was purged',
  'nothing-to-purge': 'Nothing to purge',
  'purged-urls': 'Purged by URL',
  'purged-everything': 'Purged everything',
  failed: 'FAILED: the cache may still hold stale pages',
};

/**
 * `text` as a markdown code span, which shows markdown and HTML as
 * written. The fence outruns every backtick run inside.
 */
function code(text: string): string {
  const line = oneLine(text);
  const longest = (line.match(/`+/g) ?? []).reduce((max, ticks) => Math.max(max, ticks.length), 0);
  const fence = '`'.repeat(longest + 1);
  const pad = line.startsWith('`') || line.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${line}${pad}${fence}`;
}

/** The job-summary section for one run. */
export function renderSummary(result: RunResult): string {
  const { plan } = result;
  const lines = ['### Purge or Keep', '', `**${OUTCOME_TEXT[result.outcome]}** (plan: \`${plan.mode}\`)`, ''];
  for (const [label, text] of [
    ['Reason', plan.reason],
    ['Note', result.note],
    ['Fell back to a full purge', result.fallbackReason],
    ['Error', result.error],
  ] as const) {
    if (text !== undefined) lines.push(`${label}: ${code(text)}`, '');
  }
  if (plan.paths.length > 0) lines.push(`Changed files: ${plan.paths.length}`, '');
  if (plan.mode === 'urls') {
    for (const [label, items, batches] of [
      ['URLs', plan.urls, plan.urlBatches],
      ['Prefixes', plan.prefixes, plan.prefixBatches],
    ] as const) {
      if (items.length === 0) continue;
      lines.push(`<details><summary>${label}: ${items.length} in ${batches.length} request(s)</summary>`, '');
      for (const item of items.slice(0, SUMMARY_LIST_CAP)) lines.push(`- ${code(item)}`);
      if (items.length > SUMMARY_LIST_CAP) lines.push(`- … ${items.length - SUMMARY_LIST_CAP} more in the step log`);
      lines.push('', '</details>', '');
    }
  }
  return lines.join('\n') + '\n';
}

export function writeOutputs(result: RunResult, env: NodeJS.ProcessEnv): void {
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, renderSummary(result));
  const file = env.GITHUB_OUTPUT;
  if (!file) return;

  const output = (name: string, value: string) => {
    // `reason` can carry text from a log line or a file name, so it goes
    // through a heredoc delimiter rather than `name=value`.
    const delim = `PURGE_EOF_${process.pid}`;
    appendFileSync(file, name === 'reason' ? `${name}<<${delim}\n${value}\n${delim}\n` : `${name}=${value}\n`);
  };
  const { plan, fallbackReason } = result;
  const fellBack = fallbackReason === undefined ? '' : `; fell back to a full purge: ${fallbackReason}`;
  output('mode', plan.mode);
  output('outcome', result.outcome);
  output('url-count', String(plan.mode === 'urls' ? plan.urls.length : 0));
  output('reason', oneLine(plan.reason + fellBack));
}
