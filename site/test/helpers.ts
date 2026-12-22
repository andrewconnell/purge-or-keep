import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import { loadSite } from "../src/content/load.ts";
import type { SiteData } from "../src/content/types.ts";

/** The site package folder. */
export const SITE_ROOT = join(import.meta.dirname, "..");

/** The real site, as the build loads it, with a pinned version. */
export function realSite(version = "v9.9.9"): SiteData {
  return loadSite({ root: SITE_ROOT, version });
}

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * A throwaway copy of content/ and public/ (and a package.json for
 * versionFrom), so a test can break one file and load the rest.
 */
export function contentCopy(): { root: string; read: (rel: string) => string; write: (rel: string, text: string) => void; edit: (rel: string, from: string | RegExp, to: string) => void } {
  const base = mkdtempSync(join(tmpdir(), "site-content-"));
  made.push(base);
  const root = join(base, "site");
  cpSync(join(SITE_ROOT, "content"), join(root, "content"), { recursive: true });
  cpSync(join(SITE_ROOT, "public"), join(root, "public"), { recursive: true });
  writeFileSync(join(base, "package.json"), JSON.stringify({ version: "1.2.3" }));
  const read = (rel: string) => readFileSync(join(root, rel), "utf8");
  const write = (rel: string, text: string) => writeFileSync(join(root, rel), text);
  const edit = (rel: string, from: string | RegExp, to: string) => {
    const before = read(rel);
    const after = before.replace(from, to);
    if (after === before) throw new Error(`edit: ${String(from)} not found in ${rel}`);
    write(rel, after);
  };
  return { root, read, write, edit };
}
