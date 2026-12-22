// Purge or Keep-specific: the site's claims checked against the
// repository it ships from, so the site cannot drift from the README or
// the action. A project that copies site/ replaces this file with its own.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { loadSite } from "../src/content/load.ts";
import { SITE_ROOT } from "./helpers.ts";

const repo = (rel: string) => readFileSync(join(SITE_ROOT, "..", rel), "utf8");
const readme = repo("README.md");
const pkg = JSON.parse(repo("package.json")) as { version: string; license: string };
const { content, llms, meta } = loadSite({ root: SITE_ROOT });
const all = JSON.stringify(content) + JSON.stringify(meta) + llms;

interface Step {
  if?: string;
  uses?: string;
  with?: Record<string, unknown>;
}

/** Every fenced code block in a Markdown document, dedented. */
function blocks(md: string): string[] {
  return [...md.matchAll(/^( *)```\w*\n([\s\S]*?)^\1```/gm)].map((m) =>
    (m[2] ?? "")
      .split("\n")
      .map((l) => l.slice((m[1] ?? "").length))
      .join("\n")
      .trim(),
  );
}
const purgeStep = (code: string) => (parseYaml(code) as Step[]).find((s) => s.uses?.startsWith("andrewconnell/purge-or-keep@"));

const readmeBlocks = blocks(readme);
const readmeStep = purgeStep(readmeBlocks.find((b) => b.startsWith("- name: Deploy") && b.includes("hugo-logs:")) ?? "[]");
const quickStart = content.quickStart?.steps ?? [];
const codes = quickStart.flatMap((s) => (s.code ? [s.code.value] : []));
const siteStep = purgeStep(codes.find((c) => c.includes("uses:")) ?? "[]");
const llmsStep = purgeStep(blocks(llms).find((b) => b.includes("uses:")) ?? "[]");

describe("the site agrees with the repository", () => {
  it("shows the README's Hugo purge step, as a dry run", () => {
    expect(readmeStep?.with).toBeDefined();
    for (const step of [siteStep, llmsStep]) {
      expect(step?.if).toBe(readmeStep?.if);
      expect(step?.with).toEqual({ ...readmeStep?.with, "dry-run": true });
    }
  });

  it("uses only inputs the action has", () => {
    const inputs = Object.keys((parseYaml(repo("action.yml")) as { inputs: object }).inputs);
    expect(siteStep?.with).toBeDefined();
    for (const step of [siteStep, llmsStep]) for (const name of Object.keys(step?.with ?? {})) expect(inputs).toContain(name);
  });

  it("names the current release in every uses: line", () => {
    const line = `andrewconnell/purge-or-keep@v${pkg.version}`;
    expect(content.hero.workflowLine).toBe(`uses: ${line}`);
    expect(siteStep?.uses).toBe(line);
    expect(llms).toContain(`uses: andrewconnell/purge-or-keep@<release-sha> # v${pkg.version}`);
  });

  it("stores the secrets and checks query strings with the README's commands", () => {
    for (const start of ["gh secret set", "url=https://example.com/about/"]) {
      const block = readmeBlocks.find((b) => b.startsWith(start));
      expect(block, start).toBeDefined();
      expect(codes).toContain(block);
      expect(blocks(llms)).toContain(block);
    }
  });

  it("says the deploy step must save its record, and links to both ways", () => {
    const step = quickStart.find((s) => s.text.includes("every run purges everything"))?.text;
    for (const anchor of ["#hugo", "#any-other-site"]) expect(step).toContain(`(${content.product.repoUrl}${anchor})`);
  });

  it("mentions no command-line tool or npm package", () => {
    expect(all).not.toMatch(/\bnpx\b|npmjs/);
    expect(meta.software.npmUrl).toBeUndefined();
  });

  it("links only files that exist in the repository", () => {
    const base = `${content.product.repoUrl}/blob/main/`;
    // analytics on, so the privacy note's link is checked too
    const { analytics } = loadSite({ root: SITE_ROOT, analytics: { on: true } }).content;
    const text = all + JSON.stringify(analytics);
    const files = [...text.matchAll(new RegExp(`${base.replace(/[./]/g, "\\$&")}([\\w./-]+?)(?=[)#"\\s])`, "g"))].map((m) => m[1] as string);
    expect(files).toContain("docs/site.md");
    expect(files.length).toBeGreaterThan(3);
    for (const file of new Set(files)) expect(() => repo(file), file).not.toThrow();
  });

  it("links README anchors that exist", () => {
    const anchors = [...all.matchAll(/andrewconnell\/purge-or-keep#([\w-]+)/g)].map((m) => m[1]);
    expect(anchors.length).toBeGreaterThan(3);
    const headings = new Set([...readme.matchAll(/^#+ (.+)$/gm)].map((m) => (m[1] as string).toLowerCase().replace(/[^\w\s-]/g, "").replace(/\s+/g, "-")));
    headings.add("readme");
    for (const anchor of anchors) expect(headings, anchor).toContain(anchor);
  });

  it("shows the license the package declares", () => {
    expect(content.footer.license).toBe(pkg.license);
  });
});

describe("llms.txt", () => {
  it("follows the llmstxt.org shape: a title, a summary, then links", () => {
    const lines = llms.split("\n");
    expect(lines[0]).toMatch(/^# Purge or Keep: /);
    expect(lines[2]).toMatch(/^> /);
  });

  it("uses only absolute https links", () => {
    for (const [, href] of llms.matchAll(/\]\(([^)]+)\)/g)) expect(href).toMatch(/^https:\/\//);
  });

  it("points back at the site through its markdown copy", () => {
    expect(llms).toContain(`(${meta.url}index.md)`);
  });

  it("keeps the agent away from token values and approvals", () => {
    expect(llms).toContain("Never ask the human to paste a token into the chat.");
    expect(llms).toMatch(/Do not do any of these without separate, explicit approval: merge a pull request/);
    expect(llms).not.toMatch(/gh secret set \S+ --body/);
  });

  it("keeps an existing purge step", () => {
    expect(llms).toContain("Keep any purge step that is already there.");
  });

  it("is what the agent prompt points at", () => {
    expect(content.agent?.prompt).toContain(`${meta.url}llms.txt`);
  });
});
