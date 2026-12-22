/**
 * Reads what `hugo deploy` changed from its console output.
 *
 * A real `hugo deploy` prints only counts: its per-file lines are
 * `--dryRun` only, and its own logger ignores `--logLevel` (checked
 * against Hugo 0.169.0, deploy/deploy.go). So the caller runs a dry run
 * against the same target immediately before the real deploy and keeps
 * both logs. The dry run's `Would upload` / `Would delete` lines give
 * the paths; the real run's summary line must match the dry run's, or
 * the remote changed in between and the list cannot be trusted.
 *
 * Every check that fails returns `ok: false` with a reason. The caller
 * then purges everything: a path missed here stays stale at the edge
 * until its TTL runs out.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { type ChangeResult, readUtf8, uniquePaths } from './changes.ts';

export interface TargetDelta {
  target: string;
  uploads: string[];
  deletes: string[];
}

/** One parsed `hugo deploy` log, dry run or real. */
export interface ParsedLog {
  target: string | null;
  /** The `Identified …` line, or `No changes required.`, verbatim. */
  summary: string | null;
  identifiedUploads: number;
  identifiedDeletes: number;
  /** Deletes Hugo skipped because they exceeded `--maxDeletes`. */
  skippedDeletes: number | null;
  /**
   * Deletes the real deploy attempted but the remote reported missing.
   * Nothing changed at those keys. This happens every run for a blob
   * whose name holds a literal `%`: the azblob driver escapes the `%`
   * on delete, so the delete misses and the blob stays listed.
   */
  notFoundDeletes: string[];
  uploads: string[];
  deletes: string[];
  /** How often `Success!` was printed: once, or twice with a CDN step. */
  successes: number;
  /** The first line after the summary that Hugo is not known to print. */
  stray: string | null;
  errors: string[];
}

const DRY_RUN_SUFFIX = '.dryrun.log';
const DEPLOY_SUFFIX = '.deploy.log';

const RE_TARGET = /^Deploying to target "(.+)" \(.+\)$/;
const RE_IDENTIFIED =
  /^Identified (\d+) file\(s\) to upload, totaling .+, and (\d+) file\(s\) to delete\.$/;
const RE_NO_CHANGES = /^No changes required\.$/;
// Hugo's fileToUpload.String(): `<path> (<size>[, <header>: "<v>"]…): <reason>`.
// The greedy path backtracks to the last ` (` whose group holds no
// parentheses, so a path containing parentheses still parses.
const RE_UPLOAD =
  /^\[DRY RUN\] Would upload: (.+) \(([^()]*)\): (not found at target|--force|size differs|md5 differs|remote md5 missing|unknown)$/;
const RE_DELETE = /^\[DRY RUN\] Would delete (.+)$/;
const RE_SKIPPED = /Skipping (\d+) deletes because it is more than --maxDeletes/;
// Hugo deploy.go: `Failed to delete %q because it wasn't found: %v`.
const RE_NOT_FOUND = /^WARN\s+Failed to delete "(.+)" because it wasn't found: /;
const RE_ERRORS = /^Encountered \d+ errors\.$/;
// Terminal colour codes.
const RE_ANSI = /\u001b\[[0-9;]*m/g;

export function parseDeployLog(text: string): ParsedLog {
  const log: ParsedLog = {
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
    errors: [],
  };
  const summaries: string[] = [];

  // Split on the one line ending the log uses: the other is then part of
  // a file name, which Hugo prints as it is.
  const lines = text.split(/^[^\n]*\r\n/.test(text) ? '\r\n' : '\n');
  if (lines.at(-1) === '') lines.pop(); // the end of the last line
  for (const raw of lines) {
    const printed = raw.replace(RE_ANSI, '');
    const line = printed.trimEnd();

    let m: RegExpExecArray | null;
    if ((m = RE_TARGET.exec(line))) {
      if (log.target !== null && log.target !== m[1]) {
        log.errors.push(`more than one target in one log ("${log.target}", "${m[1]}")`);
      }
      if (summaries.length > 0) log.stray ??= line;
      log.target = m[1];
    } else if ((m = RE_IDENTIFIED.exec(line))) {
      summaries.push(line);
      log.identifiedUploads = Number(m[1]);
      log.identifiedDeletes = Number(m[2]);
    } else if (RE_NO_CHANGES.test(line)) {
      summaries.push(line);
    } else if ((m = RE_UPLOAD.exec(line))) {
      log.uploads.push(m[1]);
    } else if ((m = RE_DELETE.exec(printed))) {
      // Untrimmed: the name ends the line, so whitespace there is part
      // of it, and trimming would purge the URL of a different file.
      log.deletes.push(m[1]);
    } else if (line.startsWith('[DRY RUN]')) {
      log.errors.push(`unrecognised dry-run line: ${line}`);
    } else if ((m = RE_NOT_FOUND.exec(line))) {
      log.notFoundDeletes.push(m[1]);
    } else if ((m = RE_SKIPPED.exec(line))) {
      log.skippedDeletes = Number(m[1]);
    } else if (RE_ERRORS.test(line)) {
      log.errors.push(line);
    } else if (line === 'Success!') {
      log.successes++;
    } else if (summaries.length > 0) {
      log.stray ??= line;
    }
    // Anything else before the summary (Hugo config warnings) is noise.
  }

  if (summaries.length > 1) log.errors.push('more than one summary line');
  log.summary = summaries[0] ?? null;
  return log;
}

/** True when the log says the target needed no changes. */
function isNoChanges(log: ParsedLog): boolean {
  return log.summary !== null && RE_NO_CHANGES.test(log.summary);
}

/**
 * Checks one target's dry run and real deploy against each other and
 * returns the paths the real deploy uploaded and deleted.
 */
export function reconcileTarget(
  name: string,
  dry: ParsedLog,
  real: ParsedLog,
): { ok: true; delta: TargetDelta } | { ok: false; reason: string } {
  const fail = (why: string) => ({ ok: false as const, reason: `${name}: ${why}` });

  if (dry.errors.length > 0) return fail(`dry run: ${dry.errors[0]}`);
  if (real.errors.length > 0) return fail(`deploy: ${real.errors[0]}`);
  // The file lines follow the dry run's summary, and a name that holds a
  // newline continues on a line of its own. A real deploy lists no files,
  // but its warnings can run over several lines.
  if (dry.stray !== null) return fail(`dry run: unrecognised line after the summary: ${JSON.stringify(dry.stray)}`);
  if (dry.notFoundDeletes.length > 0) {
    return fail(`dry run reports a failed delete of "${dry.notFoundDeletes[0]}", which only a real deploy can`);
  }
  if (dry.target === null || real.target === null) return fail('no "Deploying to target" line');
  if (dry.target !== real.target) {
    return fail(`dry run targeted "${dry.target}" but deploy targeted "${real.target}"`);
  }
  if (dry.summary === null) return fail('dry run has no summary line');
  if (real.summary === null) return fail('deploy has no summary line');
  if (dry.summary !== real.summary) {
    return fail(`remote changed between dry run and deploy ("${dry.summary}" vs "${real.summary}")`);
  }

  if (isNoChanges(dry)) {
    if (dry.uploads.length + dry.deletes.length > 0) return fail('"No changes" with file lines');
    return { ok: true, delta: { target: dry.target, uploads: [], deletes: [] } };
  }

  if (dry.successes === 0) return fail('dry run did not report Success!');
  if (real.successes === 0) return fail('deploy did not report Success!');
  // An extra one is the second line of a name that holds a newline.
  if (dry.successes !== real.successes) return fail('dry run and deploy report Success! a different number of times');
  if (dry.uploads.length !== dry.identifiedUploads) {
    return fail(`dry run listed ${dry.uploads.length} uploads but identified ${dry.identifiedUploads}`);
  }

  // `--maxDeletes` skips every delete or none, and the dry run skips the
  // `Would delete` lines with them.
  let deletes = dry.deletes;
  if (dry.skippedDeletes !== null) {
    if (dry.skippedDeletes !== dry.identifiedDeletes || dry.deletes.length > 0) {
      return fail('inconsistent skipped-delete report in dry run');
    }
    if (real.skippedDeletes !== dry.skippedDeletes) {
      return fail('dry run skipped deletes but the deploy did not');
    }
    deletes = [];
  } else {
    if (real.skippedDeletes !== null) return fail('deploy skipped deletes but the dry run did not');
    if (dry.deletes.length !== dry.identifiedDeletes) {
      return fail(`dry run listed ${dry.deletes.length} deletes but identified ${dry.identifiedDeletes}`);
    }
  }

  // A delete the remote could not find changed nothing at the edge, so
  // it needs no purge. One the dry run never listed means the logs
  // disagree, and the list cannot be trusted.
  for (const p of real.notFoundDeletes) {
    if (!deletes.includes(p)) return fail(`deploy could not find "${p}", which is not in the dry run's deletes`);
  }
  deletes = deletes.filter((p) => !real.notFoundDeletes.includes(p));

  return { ok: true, delta: { target: dry.target, uploads: dry.uploads, deletes } };
}

/**
 * Reads every `<name>.dryrun.log` / `<name>.deploy.log` pair in `dir`
 * and returns the paths they changed. A folder with no pairs, or a log
 * without its partner, is a failure: the deploy step did not leave what
 * this action needs.
 */
export function readHugoLogs(dir: string): ChangeResult {
  const unreadable = (e: unknown) => ({ ok: false as const, reason: `cannot read hugo-logs: ${String(e)}` });

  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (e) {
    return unreadable(e);
  }

  const dryNames = names.filter((n) => n.endsWith(DRY_RUN_SUFFIX)).map((n) => n.slice(0, -DRY_RUN_SUFFIX.length));
  const realNames = names.filter((n) => n.endsWith(DEPLOY_SUFFIX)).map((n) => n.slice(0, -DEPLOY_SUFFIX.length));
  if (dryNames.length === 0 && realNames.length === 0) {
    return { ok: false, reason: 'no hugo deploy logs in the hugo-logs folder' };
  }
  for (const n of realNames) {
    if (!dryNames.includes(n)) return { ok: false, reason: `${n}: deploy log has no dry-run log` };
  }

  const paths: string[] = [];
  for (const n of dryNames.sort()) {
    if (!realNames.includes(n)) return { ok: false, reason: `${n}: dry-run log has no deploy log` };
    let dryText: string;
    let realText: string;
    try {
      dryText = readUtf8(join(dir, n + DRY_RUN_SUFFIX), { keepBom: true });
      realText = readUtf8(join(dir, n + DEPLOY_SUFFIX), { keepBom: true });
    } catch (e) {
      return unreadable(e);
    }
    const result = reconcileTarget(n, parseDeployLog(dryText), parseDeployLog(realText));
    if (!result.ok) return result;
    paths.push(...result.delta.uploads, ...result.delta.deletes);
  }
  return { ok: true, paths: uniquePaths(paths) };
}
