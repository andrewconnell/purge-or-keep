/**
 * Reads a plain list of changed files: one path per line, relative to
 * the host root. Nothing can verify such a list, and names are not
 * judged here: the planner decides which ones are ambiguous.
 */
import { type ChangeResult, readUtf8, uniquePaths } from './changes.ts';

export function readChangedFiles(file: string): ChangeResult {
  let text: string;
  try {
    text = readUtf8(file); // drops a byte-order mark
  } catch (e) {
    return { ok: false, reason: `cannot read changed-files: ${String(e)}` };
  }

  const paths = text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    // `./` alone is the host root, not an empty name.
    .map((line) => (line === './' ? '/' : line.replace(/^\.\//, '')));
  // An empty list looks the same as a step that failed to write one.
  if (paths.length === 0) return { ok: false, reason: 'the changed-files list is empty' };
  return { ok: true, paths: uniquePaths(paths) };
}
