# The product site

The one-page product site at `purge-or-keep.andrewconnell.com` lives in [`site/`](../site/). It is its own npm package, separate from the action: TypeScript, Vite, React 19, Tailwind CSS v4, Vitest and Playwright. The page is prerendered to static HTML at build time and hydrated in the browser, so it reads fully without JavaScript. Nothing under `site/` is part of the action or cuts a release.

The template comes from the companion project, [Zonekeeper](https://github.com/andrewconnell/zonekeeper). Carry a fix to the template, not the content, to the other repo.

## Layout

| Path | What it is |
| --- | --- |
| `site/content/site.yml` | Metadata, links, the hero, the agent prompt, the screenshot, the used-on list and the footer. Also the robots.txt content signal (`contentSignal`) and the `analytics` block ([Analytics](#analytics)). |
| `site/content/sections/*.md` | The prose sections: `how-it-works.md`, `features.md`, `quick-start.md`. A missing file drops its section and its header link. |
| `site/content/llms.txt` | The agent runbook, served at `/llms.txt`. |
| `site/content/images/` | Images the content names as `images/<file>`, copied to `dist/images/`. |
| `site/public/` | Files served as they are: `favicon.svg` and `social.png`. |
| `site/src/content/` | The typed content loader (`load.ts`), the section parser and the `SiteContent` types. |
| `site/src/components/` | One React component per section. No product text lives here. |
| `site/src/generate/` | The head tags (the analytics tags among them), JSON-LD, `index.md`, `robots.txt` and `sitemap.xml` generators. |
| `site/src/lib/` | Browser code: the theme, copying, and the analytics event dispatcher (`analytics.ts`). |
| `site/tools/` | Node tooling: `prerender.mts`, `serve.mts`, `social-image.mts`, `test-visual.mts`, `build-analytics-test.mts`, and `monitor.mts`, the live-site monitor. |
| `site/test/` | Vitest tests. `facts.test.ts` checks the site's claims against this repository. |
| `site/e2e/` | Playwright specs and the visual baselines. |
| `site/scripts/` | The agent-readiness and agent-docs scans, run by hand. |

## How the build works

`npm run build` in `site/` runs three steps:

1. `vite build` bundles the app into `site/dist/`. A Vite plugin in `vite.config.mts` runs the content loader and hands the result to the app as the `virtual:site-content` module, so the browser never parses YAML.
1. `vite build --ssr src/entry-server.tsx` builds the server renderer into `site/.build/ssr/`.
1. `node tools/prerender.mts` renders the app into `dist/index.html`, adds the head tags (canonical, Open Graph, Twitter card, the agent directive comment, the markdown and `llms.txt` links, JSON-LD) and the hidden agent links at the top of `<body>`, and writes `index.md`, `llms.txt`, `robots.txt` and `sitemap.xml`.

`index.md` is generated from the same content as the page, so the two cannot drift. The header version comes from the root `package.json` (`product.versionFrom` in `site.yml`); set `SITE_VERSION` to override it. The header's **Support** link points to `product.sponsorUrl`; remove that line to drop the link.

The build reads these environment variables, and the analytics ids in [Analytics](#analytics):

| Variable | Effect |
| --- | --- |
| `SITE_VERSION` | replaces the version from `product.versionFrom`, such as `v0.0.0` for the visual tests |
| `SITE_ANALYTICS` | `on` emits the analytics whose ids are set; anything else emits none ([Analytics](#analytics)) |
| `SITE_DIST` | builds into another folder than `dist/`; the analytics test build uses `.build/analytics-dist` |

## Edit the content

The loader validates everything and fails the build with the file and the path of the bad value: a missing field, a wrong type, an unknown key, an unknown icon, a missing image or an unknown placeholder.

- Strings in `site.yml`, the section files and `llms.txt` can use `{{url}}`, `{{repo}}`, `{{npm}}`, `{{marketplace}}` and `{{version}}`. Single braces, such as `{owner}` in a `gh` command, are left alone.
- Inline text accepts `code`, **bold** and `[links](https://example.com)`. `{rel=nofollow}` right after a link adds nofollow to it on the page. Nothing else is parsed, and no HTML is ever injected.
- A section file is YAML front matter (`title`, optional `navLabel` and `intro`) and a body. `how-it-works.md` and `features.md` use `## Title` blocks with one paragraph each; a feature sets its icon with `{icon=shield}` after the title. `quick-start.md` uses `1.` list items, each one paragraph with an optional fenced code block indented four spaces.
- Image widths and heights are read from the files. A light and dark pair must be the same size.
- After changing the product name, tagline or description, redraw the social card with `npm run social-image` and commit `public/social.png`. It is deterministic: the same inputs give the same bytes.

The job-summary screenshots in `content/images/` are captures of the summary the action's own `run` and `renderSummary` produced for `example.com` data, rendered as GitHub renders it, in GitHub's light and dark themes, at 2x.

The hero's copy chip shows either a shell command (`hero.installCommand`) or a workflow line (`hero.workflowLine`), not both. This site uses the workflow line.

## Run it

From `site/`:

```bash
npm ci
npm run dev         # the dev server, with the same head tags as the build
npm run build       # dist/
npm run preview     # serve dist/ at http://127.0.0.1:4173/
npm run typecheck
npm test            # Vitest
npm run test:coverage
```

## Browser and visual tests

`npm run test:visual` builds `dist/` with the version pinned to `v0.0.0` (so a release changes no screenshot), then runs the Playwright suite twice in parallel: natively on macOS and in the official `mcr.microsoft.com/playwright:v<version>-noble` container with Docker. The suite covers full-page screenshots on desktop (1280 × 720) and mobile (375 × 812) in both themes, the theme toggle and its stored pick, the pre-paint theme script, copy buttons, the agent tabs, anchor links, the skip link, focus outlines, horizontal overflow, the no-JavaScript page, hydration errors, the agent files, and an axe accessibility scan with no violations allowed.

The runner also builds the page with analytics on (`npm run build:analytics-test`: `SITE_ANALYTICS=on` and placeholder ids) into `.build/analytics-dist/`, which Playwright serves on a second port for `e2e/analytics.spec.ts` alone. That spec serves the page under its real host name, because the shared consent script runs nowhere else, and loads the live script from `www.andrewconnell.com`, so it needs a network. It answers the script's request for the visitor's state itself, replaces Ahrefs' `analytics.js` with a stub, and blocks everything else, so no test reports to an analytics account or the consent log. It covers a visitor who has not chosen, a yes and a no given here or on another site, the preferences link, the events, and a consent script that cannot load. No screenshot is taken from that build, so analytics never change a baseline.

| Script | Runs |
| --- | --- |
| `test:visual` | darwin and linux |
| `test:visual:darwin`, `test:visual:linux` | one platform |
| `test:visual:update`, `test:visual:darwin:update`, `test:visual:linux:update` | the same, rewriting the baselines |

The runner accepts `--no-build` and passes any other argument to `playwright test`, such as `-g "theme"` or `--update-snapshots=all`. Baselines live in `site/e2e/*.spec.ts-snapshots/` with a `-darwin` or `-linux` suffix; reports and results go to `site/.build/playwright/<platform>/`. A `--no-build` run must test a `dist/` built with `SITE_VERSION=v0.0.0`, or the header check fails, and needs `npm run build:analytics-test` run first, or the second server does not start.

To refresh the baselines after an intended visual change:

1. Run `npm run test:visual:update` in `site/`.
1. Look at the changed PNGs before you commit them.
1. Run `npm run test:visual` to confirm both platforms pass.

## How the site is served

```text
browser or agent -> Cloudflare -> shared Worker -> GitHub Pages
```

GitHub Pages holds the files, but it sends fixed response headers and ignores `Accept`. One Cloudflare Worker in front of all the `andrewconnell.com` project sites adds what is missing ([ADR 0010](adrs/0010-response-headers-come-from-a-shared-worker.md)). It is not in this repo, and a deploy of the site needs no Cloudflare token.

| Header | On | Value |
| --- | --- | --- |
| `Strict-Transport-Security`, `X-Content-Type-Options` | everything | one year; `nosniff`. Cloudflare sends these two for the whole domain. |
| `Content-Security-Policy-Report-Only` | pages | one policy for all the project sites, with a new nonce for each response. It becomes `Content-Security-Policy` once its reports are clean. |
| `X-Frame-Options` | pages | `DENY` |
| `Referrer-Policy` | pages and their markdown | `strict-origin-when-cross-origin` |
| `Link` | pages | the page's `index.md` and `/llms.txt` |
| `Vary` | pages and their markdown | `Accept` |
| `Cache-Control` | everything | `private, no-cache` for HTML, `max-age=600` for other files |

A client that prefers `text/markdown` gets the page's `index.md` at the page's own address. A page without one gets HTML.

### What a change to the site must take into account

- **Response headers** belong in the shared Worker. Do not add a `_headers` file or a `<meta>` policy: GitHub Pages ignores the first, and the second adds a policy on top of the Worker's.
- **A new third-party host**, for a script, a style, an image, a font, a frame or a call, needs a change to the shared policy first. Once the policy is enforced, the browser blocks a host that it does not list.
- **An inline script** needs nothing. The Worker puts the nonce on every `<script>` in the page.
- **Each page needs an `index.md` beside it.** The build writes it.
- **The custom domain** stays set in this repository's Pages settings. The Worker reads the site from GitHub Pages under that name.
- **A local preview** sends none of these headers.

### When the site breaks

| Problem | What to do |
| --- | --- |
| A page has the wrong content | It is the site. Fix it here and deploy. |
| The console shows a blocked resource | It is the policy. Have the host added to it, or the policy set back to report-only. |
| A header or the markdown is wrong, or several project sites fail at once | It is the Worker. Have its last change reverted. |

To take the site off Cloudflare, the owner of the domain sets its DNS record back to DNS only. Visitors then reach GitHub Pages directly, without the headers.

> [!WARNING]
> Check GitHub's own certificate for the site first. Browsers that have visited refuse the site for a year without a valid one, and GitHub may not renew it while the record goes through Cloudflare. When it is no longer valid, leave the record as it is and have the Worker fixed or taken out of the path instead.

This shows the dates of GitHub's certificate. The name is the one that GitHub Pages answers for:

```bash
echo | openssl s_client -connect andrewconnell.github.io:443 \
  -servername purge-or-keep.andrewconnell.com 2>/dev/null |
  openssl x509 -noout -subject -enddate
```

## CI, deploy and scans

The site is built to `site/dist/` and published to GitHub Pages. Visitors reach it at `https://purge-or-keep.andrewconnell.com/` through Cloudflare ([How the site is served](#how-the-site-is-served)). None of its workflows is a required check, and none of them cuts a release: `release-please-config.json` excludes `site`.

### Workflows

| Workflow | Runs on | Jobs |
| --- | --- | --- |
| `test-site.yml` | PRs and pushes to `main` that touch `site/`, the root `package.json` (a release changes the version the page shows), `README.md`, `action.yml` or the workflow, and by hand | `unit`: `npm ci`, `typecheck`, `test` and `build` in `site/`. `visual`: builds, runs `build:analytics-test`, then `npm run test:visual:linux -- --no-build` in the official Playwright container. |
| `site-pages.yml` | pushes to `main` that touch `site/`, the root `package.json` or the workflow, and by hand | `build`: the same unit gate, then builds with `SITE_ANALYTICS=on` and the analytics ids, and uploads `site/dist` as the Pages artifact. `deploy`: publishes it to the `github-pages` environment. `agent-checks`: calls `site-agent-checks.yml` against the live site. |
| `site-agent-checks.yml` | Mondays 14:00 UTC, by hand (input `url`), and from `site-pages.yml` after each deploy | `readiness`: the IsItAgentReady scan. `afdocs`: the afdocs scan. Each writes its markdown report to the job summary and uploads its raw JSON as an artifact. |
| `site-monitor.yml` | daily 13:17 UTC, and by hand | `check`: runs `site/tools/monitor.mts --issue` against the live site ([Site monitor](#site-monitor)). |

`test-site.yml` is path-filtered, so it is not a required check: a required check that never reports leaves every PR that does not touch `site/` pending. `site-pages.yml` runs the unit gate again before it deploys. The facts test compares the page with the README and `action.yml`, so a change to either can fail it.

### Pages deploy

- Only the `deploy` job writes. It gets `pages: write` and `id-token: write`, and every other job keeps the workflow's `contents: read`.
- The `build` job installs without a dependency cache, so a poisoned cache cannot ship in the site.
- The `pages` concurrency group runs one deployment at a time and never cancels one in progress.
- The custom domain is a repository Pages setting, so `site/dist` carries no `CNAME` file. The one-time Pages setup is in [`build-code-release.md`](build-code-release.md#repository-settings-one-time-bootstrap).

The post-deploy scan is a job in `site-pages.yml` that calls the reusable `site-agent-checks.yml`, not a `workflow_run` trigger. zizmor's `dangerous-triggers` audit reports every `workflow_run` workflow, and the reusable call scans only after a deployment the same run made, with read-only permissions.

### Visual baselines

Baselines live beside their specs as `site/e2e/*.spec.ts-snapshots/*-linux.png` and `*-darwin.png`. CI checks only the linux ones. `test:visual:linux` runs Playwright in `mcr.microsoft.com/playwright:v<version>-noble`, the same image a laptop uses, so local and CI linux baselines agree. On a failure, the `playwright-linux` artifact holds the report and diffs from `site/.build/playwright/linux/`.

To refresh the linux baselines without Docker:

1. Run **Test site** from the Actions tab on your branch, with `update_snapshots` ticked.
1. Download the `visual-baselines-linux` artifact. It holds only the baselines whose bytes changed, with their repo paths.
1. Unpack it over the repo root, review the diff, and commit it.

The run uses `--update-snapshots=all`, which also rewrites baselines carrying sub-threshold drift, so review every file before committing. The workflow never commits.

### Agent scans

The scans run from `site/scripts/` and need no install: curl and jq are on the runner, and `npx` fetches afdocs.

| Script | Scanner | Output |
| --- | --- | --- |
| `verify-agent-readiness.sh [URL]` | [IsItAgentReady](https://isitagentready.com/) | level, every check by category, and what the next level requires (`agent-readiness/report.jq`) |
| `verify-agent-friendly-docs.sh [URL] [afdocs flags]` | [afdocs](https://afdocs.dev/), pinned to 0.21.0 | grade, every check linked to the spec, section scores, failing pages and fixes (`agent-docs/report.jq`) |

Both default to the live site. `JSON_OUT=<file>` keeps the readiness JSON, and `OUT_DIR=<dir>` keeps the afdocs JSON, the page list and the uncapped failing-pages list. The afdocs page list is every URL in the target's `sitemap.xml`, tagged by section (`agent-docs/build-pages.mts`), cut to an evenly spaced 50 when the sitemap is longer. Pass `--sampling` or `--urls` to let afdocs choose pages instead.

```bash
npm --prefix site run verify:agent-readiness
npm --prefix site run verify:agent-docs -- https://purge-or-keep.andrewconnell.com/ --sampling none
```

A failing check is a finding in the report, not a failed run. A scan fails only when its scanner returns no usable JSON.

The report and page-list tests are `site/scripts/**/*.test.mts` on `node --test`. The root `npm run test:scripts` runs them, and `npm run typecheck:scripts` type-checks them, so `test-scripts.yml` covers them on every PR. Upgrading afdocs is a deliberate change: `agent-docs/report.jq` reads its JSON shape.

### Site monitor

`site-monitor.yml` runs `site/tools/monitor.mts` once a day. It checks that:

- `/`, `llms.txt`, `index.md`, `robots.txt` and `sitemap.xml` each answer 200 directly, not through a redirect
- the page has the headers that the shared Worker adds, and answers with markdown when the request asks for it ([How the site is served](#how-the-site-is-served)). A site on another domain skips these two
- `http://` answers with a redirect to the same host on `https://`
- the certificate is trusted and expires more than 14 days out. Visitors get Cloudflare's certificate, not the one that GitHub Pages issues

Each check gets three attempts, 10 seconds apart. The report goes to the job summary. A failure fails the run and opens an issue titled "Product site check failed", labeled `type:bug`, or comments on the open one; the next passing run closes it with a comment. The job alone gets `issues: write`.

The script runs straight from the checkout with no install. Its logic is in `site/tools/monitor/lib.mts`, tested by `site/test/monitor.test.ts`. Run it by hand, without touching the issue:

```bash
node site/tools/monitor.mts                     # the live site
node site/tools/monitor.mts https://example.com/
```

## Analytics

The deployed page uses the same analytics systems as `andrewconnell.com`, under the same rules:

| System | Follows the cookie choice | How the page loads it | Repository variable |
| --- | --- | --- | --- |
| Ahrefs Web Analytics | no, it stores nothing on the device | its tag in the static HTML | `AHREFS_ANALYTICS_ID` |
| Cloudflare Web Analytics | no, it stores nothing on the device | its tag in the static HTML | `CLOUDFLARE_WEB_ANALYTICS_TOKEN` |
| Google Analytics 4 | yes | the shared consent script | `GOOGLE_ANALYTICS_ID` |
| Microsoft Clarity | yes | the shared consent script | `MICROSOFT_CLARITY_ID` |
| Application Insights | only for its cookies; errors and events are sent either way | the shared consent script | `AZURE_APPINSIGHTS_CONNECTION_STRING` |

### Consent

One script, `https://www.andrewconnell.com/shared/v1/consent.js`, handles consent (ADR [0009](adrs/0009-the-site-uses-the-shared-consent-script.md)). It shows the banner and the preferences, and loads Google Analytics 4, Clarity and Application Insights to match the visitor's choice. A choice made on any `andrewconnell.com` site counts on all of them.

- Analytics are on until the visitor says no. Before a choice, in every region, Google Analytics 4 and Clarity run and Application Insights sets its cookies, also while the banner shows.
- Visitors in the EU, EEA or UK, or whose region is unknown, see the banner until they choose. Elsewhere, the footer's Cookie Preferences link offers the same choice.
- A no turns Google Analytics 4 and Clarity off at once, and from the next page load they do not load and Application Insights sets no cookies.
- A reader signed in to `andrewconnell.com` whose account holds a newer yes than this device's no is asked again, in any region.
- The script runs only on `andrewconnell.com` sites it lists, so it does nothing in a local preview.
- When it cannot load, the systems it runs stay off, and the rest of the page is unaffected.

The footer note is `analytics.privacyNote` in `site.yml`; a blank line there starts its line of links. The script opens the preferences in place only for a link to exactly `https://www.andrewconnell.com/#cookie-preferences`.

### When the page carries analytics

Only a build with `SITE_ANALYTICS=on` and at least one id emits anything, and each unset id leaves its system off. The placeholder `REPLACE_THIS` counts as unset. `site-pages.yml` is the only build that sets them, and only in `andrewconnell/purge-or-keep`, so a fork reports nothing. A local build, `npm run dev`, the unit tests and the visual baselines carry no analytics.

The ids are public, since they ship in the page, but they stay out of the repository. A malformed one fails the deploy with the variable's name. The loader checks the `analytics` block of `site.yml` on every build. The footer note, and the same text at the end of `index.md`, appear only when analytics are on.

To turn a system off, delete its variable and run **Deploy site to Pages** by hand:

```bash
gh variable delete MICROSOFT_CLARITY_ID
gh workflow run site-pages.yml
```

### Events

Every event goes through `trackEvent(name, props)` in `site/src/lib/analytics.ts`, which sends it to Ahrefs as `AhrefsAnalytics.sendEvent(name, { props })`, and to the consent script by pushing `[name, props]` onto `window.acSiteEvents`. The script passes it to Application Insights always, and to Google Analytics 4 and Clarity only while analytics are allowed. Google Analytics 4 shows the names with `_` in place of `/`, and Clarity gets the name alone. `trackEvent` never throws, and with no sink configured it does nothing. Ahrefs drops events sent before its script loads; the consent script's wait in the array. Properties are fixed values the code chooses, never text a visitor typed.

| Event | Properties | When |
| --- | --- | --- |
| `site/copy_workflow_line` | none | the `uses:` line copies from the hero |
| `site/copy_install_command` | none | an install command copies from the hero; this site has none |
| `site/copy_agent_prompt` | none | the agent prompt copies, from the hero's Agent tab or the quick start card |
| `site/open_llms_txt` | none | a click on any link to this site's `llms.txt` |
| `site/outbound_click` | `host` (`github.com`, `www.npmjs.com`), `target` (`github`, `marketplace`, `npm`) | a click on a link to GitHub, the Marketplace or npm; other outbound links send nothing |
| `site/theme_toggle` | `theme` (`light`, `dark`), the theme picked | the header theme toggle |

A copy sends its event only when the copy worked. One delegated listener catches link clicks, primary and middle clicks both.
