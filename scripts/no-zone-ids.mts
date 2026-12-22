// The no-zone-ids guard. This repo is public and must never hold a
// real zone's identity: Cloudflare zone and account ids are 32 hex
// characters, so any 32-hex token in a tracked text file fails the
// build. Fixtures use the spec's placeholder,
// 0123456789abcdef0123456789abcdef, which is allowed.
// scripts/no-zone-ids.test.mts runs the guard under
// `npm run test:scripts`; `node scripts/no-zone-ids.mts` runs it alone.
//
// It must not point into a private repo either, so an issue reference of
// three or more digits (`#`, "issue", `GH-` or `pull/`, then the number)
// fails too: this repo's own numbers are shorter. A link into a public
// repo passes. List any other legitimate one in ALLOWED_ISSUES.
//
// Lockfiles are skipped: their integrity hashes and commit pins are
// machine-written and never a zone id. Longer hex runs (40-hex git
// SHAs) do not match, because the token must stand alone.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

export interface Violation {
  file: string;
  /** 1-based. */
  line: number;
  match: string;
}

export interface AllowedIssue {
  readonly number: string;
  /** The one file it may appear in; without it, any file. */
  readonly file?: string;
  readonly reason: string;
}

export const ALLOWED_ISSUES: readonly AllowedIssue[] = [
  { number: '123', reason: 'the placeholder number in the commit and branch examples' },
];

export const PLACEHOLDER = '0123456789abcdef0123456789abcdef';

const SKIPPED_FILES = new Set(['package-lock.json', 'actions.lock']);
const TOKEN = /(?<![0-9a-fA-F])[0-9a-fA-F]{32}(?![0-9a-fA-F])/g;
// `&#` starts an HTML entity. A zero-padded short number, as in a branch
// name, is still short.
const ISSUE = /(?:(?<!&)#|\bissues?[\s#/-]+|\bGH-|\bpull\/)0*([1-9]\d{2,})\b/gi;
// A GitHub issue or PR link, alone or as `[#1](link)`. Nothing here can
// tell whether a repo is public, so of this owner's only the two public
// ones pass.
const PUBLIC_LINK =
  /(?:\[#(\d+)\]\()?https:\/\/github\.com\/(?!andrewconnell\/(?!(?:purge-or-keep|zonekeeper)\/))[\w.-]+\/[\w.-]+\/(?:issues|pull)\/(\d+)\b/gi;

const withoutPublicLinks = (line: string) =>
  line.replace(PUBLIC_LINK, (_link, text: string | undefined, number: string) =>
    text === undefined || text === number ? ' ' : ` #${text} `,
  );

/** Drops `#` and digits, a color, from a stylesheet outside its comments. */
const withoutColors = (css: string) =>
  css.replace(/\/\*[\s\S]*?\*\/|#\d+\b/g, (m) => (m.startsWith('#') ? ' ' : m));

const isSkipped = (path: string, text: string) => SKIPPED_FILES.has(basename(path)) || text.includes('\0');

export function findZoneIds(path: string, text: string): Violation[] {
  if (isSkipped(path, text)) return [];
  const found: Violation[] = [];
  text.split('\n').forEach((content, i) => {
    for (const [match] of content.matchAll(TOKEN)) {
      if (match.toLowerCase() !== PLACEHOLDER) found.push({ file: path, line: i + 1, match });
    }
  });
  return found;
}

export function findIssueRefs(
  path: string,
  text: string,
  allowed: readonly AllowedIssue[] = ALLOWED_ISSUES,
): Violation[] {
  if (isSkipped(path, text)) return [];
  const found: Violation[] = [];
  const checked = path.endsWith('.css') ? withoutColors(text) : text;
  checked.split('\n').forEach((content, i) => {
    for (const [match, number] of withoutPublicLinks(content).matchAll(ISSUE)) {
      if (allowed.some((a) => a.number === number && (a.file ?? path) === path)) continue;
      found.push({ file: path, line: i + 1, match });
    }
  });
  return found;
}

/** Every violation of either rule in the files git tracks. */
export function checkTree(root: string): Violation[] {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  return files.flatMap((f) => {
    const text = readFileSync(join(root, f), 'utf8');
    return [...findZoneIds(f, text), ...findIssueRefs(f, text)];
  });
}

function main(): void {
  const violations = checkTree(resolve(import.meta.dirname, '..'));
  for (const v of violations) {
    console.log(`${v.file}:${v.line}: ${JSON.stringify(v.match)} looks like a Cloudflare id or an issue in another repo`);
  }
  if (violations.length > 0) {
    console.log(`Use the placeholder ${PLACEHOLDER} for an id. Remove an issue reference, or add it to ALLOWED_ISSUES with a reason.`);
    process.exit(1);
  }
  console.log('✓ no Cloudflare ids or foreign issue references in tracked files');
}

if (import.meta.main) main();
