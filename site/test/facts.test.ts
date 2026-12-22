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
function blocks(md: string, language = "\\w*"): string[] {
  return [...md.matchAll(new RegExp(`^( *)\`\`\`${language}\\n([\\s\\S]*?)^\\1\`\`\``, "gm"))].map((m) =>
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

  it("asks for the token permission the README asks for", () => {
    const plain = (md: string) => md.replaceAll("**", "");
    expect(plain(readme)).toContain("one permission, Zone → Cache Purge → Purge");
    expect(plain(quickStart[0]?.text ?? "")).toContain("one permission, Zone → Cache Purge → Purge");
    expect(plain(llms)).toContain("one permission, Zone → Cache Purge → Purge");
  });

  it("reads the query-string check the way the README does", () => {
    const rows = [...readme.matchAll(/^\| `(HIT|MISS)` \| `(HIT|MISS)` \| `(varied|ignored)` \|$/gm)];
    expect(rows).toHaveLength(2);
    const step = quickStart.find((s) => s.code?.value.includes("curl"))?.text;
    for (const [row, second, third, value] of rows) {
      expect(llms).toContain(row);
      expect(step).toContain(`\`${second}\` then \`${third}\`, use \`${value}\``);
    }
    expect(blocks(llms, "bash").some((b) => b.includes("$RANDOM"))).toBe(true);
  });

  it("purges everything after a failed deploy that wrote its own list", () => {
    const other = purgeStep(readmeBlocks.find((b) => b.startsWith("- name: Deploy") && b.includes("changed-files:")) ?? "[]");
    expect(other?.with?.["purge-everything"]).toBeDefined();
    expect(llms).toContain(`\`purge-everything: ${String(other?.with?.["purge-everything"])}\``);
    const step = quickStart.find((s) => s.code?.value.includes("hugo-logs:"))?.text;
    expect(step).toContain(`copy [its purge step](${content.product.repoUrl}#any-other-site)`);
  });

  it("names the URLs the README says a changed page purges", () => {
    const forms = readme.match(/A changed `a\/index\.html` purges (.+?)\. A changed/)?.[1]?.replaceAll("`/a", "`/about");
    expect(forms).toBeDefined();
    expect(content.howItWorks?.steps.map((i) => i.text).join("\n")).toContain(`A changed \`about/index.html\` becomes ${forms}`);
  });

  it("carries the README's warnings against stale pages into the quick start", () => {
    const at = quickStart.findIndex((s) => s.code?.value.includes("uses:"));
    expect(quickStart[at]?.text).toContain("every scheme and host");
    expect(quickStart[at]?.text).toContain("Keep any purge step you already have");
    expect(quickStart[at - 1]?.text).toContain("`cancel-in-progress: false`");
    expect(quickStart[at + 1]?.text).toContain(`(${content.product.repoUrl}#what-it-cant-see)`);
    expect(quickStart.map((s) => s.text).join("\n")).toContain("home page changes purges everything");
  });

  it("says a dry run needs no token, as the README does", () => {
    for (const input of ["zone-id", "api-token"]) expect(readme).toMatch(new RegExp(`^\\| \`${input}\` .*Not needed with \`dry-run\``, "m"));
    expect(all).toContain("A dry run needs no token");
  });

  it("states the trial and the unproven setting for as long as the README does", () => {
    expect(all.includes("on v0 while its trial runs")).toBe(readme.includes("on v0 while its trial runs"));
    expect(all.includes("not yet been proven on a live zone")).toBe(readme.includes("not yet been proven on a live zone"));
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

  it("links the same things in the footer as the Zonekeeper site", () => {
    const repoUrl = content.product.repoUrl;
    expect(content.footer.links).toEqual([
      `Purge or Keep on [GitHub](${repoUrl}) & [the Marketplace](${meta.software.marketplaceUrl})`,
      `[Setup guide](${repoUrl}#quick-start)`,
      "[Agent runbook: llms.txt](llms.txt)",
      `[Security policy](${repoUrl}/blob/main/SECURITY.md)`,
      `[License](${repoUrl}/blob/main/LICENSE)`,
    ]);
  });

  it("says any site generator works, and what a deploy without Hugo's logs must save", () => {
    expect(content.howItWorks?.intro).toContain(
      "[Hugo](https://gohugo.io/){rel=nofollow}, [Astro](https://astro.build/){rel=nofollow}, [Eleventy](https://www.11ty.dev/){rel=nofollow}, [Jekyll](https://jekyllrb.com/){rel=nofollow} or whatever you use",
    );
    expect(content.howItWorks?.steps[0]?.text).toMatch(/^Your deploy step saves a list of the files it changed and deleted/);
    expect(repo("action.yml")).toMatch(/^ {2}changed-files:$/m);
  });

  it("links the Marketplace page GitHub makes from the action's name", () => {
    const { name } = parseYaml(repo("action.yml")) as { name: string };
    expect(meta.software.marketplaceUrl).toBe(`https://github.com/marketplace/actions/${name.toLowerCase().replace(/\s+/g, "-")}`);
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

  it("keeps an existing purge step, and what that step reads", () => {
    expect(llms).toContain("If it already has an `id`, keep that `id`");
    expect(llms).toContain("Do not change anything the old purge step reads");
    expect(llms).toContain("Keep any purge step that is already there.");
  });

  it("is what the agent prompt points at", () => {
    expect(content.agent?.prompt).toContain(`${meta.url}llms.txt`);
  });
});
