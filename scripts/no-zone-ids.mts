// The no-zone-ids guard. This repo is public and must never hold a
// real zone's identity: Cloudflare zone and account ids are 32 hex
// characters, so any 32-hex token in a tracked text file fails the
// build. Fixtures use the spec's placeholder,
// 0123456789abcdef0123456789abcdef, which is allowed.
// scripts/no-zone-ids.test.mts runs the guard under
// `npm run test:scripts`; `node scripts/no-zone-ids.mts` runs it alone.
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

export const PLACEHOLDER = '0123456789abcdef0123456789abcdef';

const SKIPPED_FILES = new Set(['package-lock.json', 'actions.lock']);
const TOKEN = /(?<![0-9a-fA-F])[0-9a-fA-F]{32}(?![0-9a-fA-F])/g;

export function findZoneIds(path: string, text: string): Violation[] {
  if (SKIPPED_FILES.has(basename(path)) || text.includes('\0')) return [];
  const found: Violation[] = [];
  text.split('\n').forEach((content, i) => {
    for (const [match] of content.matchAll(TOKEN)) {
      if (match.toLowerCase() !== PLACEHOLDER) found.push({ file: path, line: i + 1, match });
    }
  });
  return found;
}

export function checkTree(root: string): Violation[] {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  return files.flatMap((f) => findZoneIds(f, readFileSync(join(root, f), 'utf8')));
}

function main(): void {
  const violations = checkTree(resolve(import.meta.dirname, '..'));
  for (const v of violations) {
    console.log(`${v.file}:${v.line}: 32-hex token ${v.match} looks like a Cloudflare id`);
  }
  if (violations.length > 0) {
    console.log(`Use the placeholder ${PLACEHOLDER} in fixtures and docs.`);
    process.exit(1);
  }
  console.log('✓ no Cloudflare ids in tracked files');
}

if (import.meta.main) main();
