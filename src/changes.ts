/** What the two change readers share. */
import { readFileSync } from 'node:fs';

/**
 * The files a deploy changed, or why that set cannot be established.
 * The caller purges everything on `ok: false`.
 */
export type ChangeResult = { ok: true; paths: string[] } | { ok: false; reason: string };

/** De-duplicated and sorted. */
export function uniquePaths(paths: string[]): string[] {
  return [...new Set(paths)].sort();
}

/**
 * Reads `file` as UTF-8 and throws on any other bytes. Replacing them
 * would silently alter a file name, and the altered URL would be purged
 * in place of the real one.
 */
export function readUtf8(file: string, options?: { keepBom: boolean }): string {
  const bytes = readFileSync(file);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: options?.keepBom }).decode(bytes);
  } catch {
    // The decoder's own error does not name the file.
    throw new Error(`${file} is not valid UTF-8`);
  }
}
