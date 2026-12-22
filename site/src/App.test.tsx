import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App, buildNav } from "./App";
import type { SiteContent } from "./content/types";
import { realSite } from "../test/helpers";

const zonekeeper = realSite().content;

const minimal: SiteContent = {
  product: { name: "Tool", tagline: "Does a thing", description: "It does a thing.", repoUrl: "https://github.com/x/tool" },
  hero: { actions: [{ label: "Get started", href: "#quick-start" }] },
  footer: { links: [], author: { label: "Andrew Connell", href: "https://www.andrewconnell.com" }, license: "MIT" },
};

describe("App", () => {
  it("renders every section when the content has them", () => {
    const html = renderToStaticMarkup(<App content={zonekeeper} />);
    for (const id of ["how-it-works", "features", "quick-start", "used-on-title"]) expect(html).toContain(`id="${id}"`);
    expect(html).toContain("npx @andrewconnell/zonekeeper init example.com");
    expect(html).toContain('id="agent-runbook-title"');
    expect(html).toContain('href="llms.txt"');
  });

  it("renders only the hero, header and footer for minimal content", () => {
    const html = renderToStaticMarkup(<App content={minimal} />);
    expect(html).toContain("Does a thing");
    for (const id of ["how-it-works", "features", "quick-start", "used-on-title"]) expect(html).not.toContain(`id="${id}"`);
    expect(html).not.toContain("Copy install command");
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain("agent-runbook-title");
  });

  it("builds header links only for sections that exist", () => {
    expect(buildNav(minimal)).toEqual([]);
    expect(buildNav(zonekeeper).map((n) => n.href)).toEqual(["#how-it-works", "#features", "#quick-start"]);
  });

  it("renders inline Markdown as elements, never as raw HTML", () => {
    const html = renderToStaticMarkup(
      <App content={{ ...minimal, product: { ...minimal.product, description: "Use `x` and <b>no</b> **bold** [docs](https://d.example)" } }} />,
    );
    expect(html).toContain("<code");
    expect(html).toContain("&lt;b&gt;no&lt;/b&gt;");
    expect(html).toContain("<strong");
    expect(html).toContain('href="https://d.example"');
  });

  it("prerenders the theme toggle the same for both themes, with both icons in the HTML", () => {
    const html = renderToStaticMarkup(<App content={zonekeeper} />);
    expect(html).toContain('aria-label="Switch to dark theme"');
    expect(html).toMatch(/class="size-5 dark:hidden"/);
    expect(html).toMatch(/class="hidden size-5 dark:block"/);
  });

  it("renders both screenshot variants with their real sizes", () => {
    const html = renderToStaticMarkup(<App content={zonekeeper} />);
    expect(html).toContain('src="images/plan-comment-light.png"');
    expect(html).toContain('src="images/plan-comment-dark.png"');
    expect(html).toContain('width="1740" height="1488"');
  });

  it("marks links that leave the site as external", () => {
    const html = renderToStaticMarkup(<App content={zonekeeper} />);
    expect(html).toMatch(/href="https:\/\/github.com\/andrewconnell\/zonekeeper" target="_blank" rel="noopener noreferrer"/);
    expect(html).not.toMatch(/href="#quick-start"[^>]*target=/);
  });
});
