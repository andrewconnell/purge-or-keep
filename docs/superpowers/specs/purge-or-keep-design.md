# Purge or Keep: selective Cloudflare purges after a deploy

- Issue: `andrewconnell.com` issue 1383 (private repo)
- Status: Approved
- Date: 2026-12-22
- Home: this repo, as its founding design. It was written in the `andrewconnell.com` repo.
- Related: `andrewconnell.com` issue 1382 (the local action) and that repo's ADR 0156

Items marked **(call)** are choices made while writing this design, not decisions Andrew made in conversation.

## Intent

Most static-site deploys end with "purge everything", which leaves the whole site cold at Cloudflare's edge even when two files changed. The local action `.github/actions/purge-cloudflare-cache` purges only what `hugo deploy` changed. Purge or Keep extracts it into a public GitHub Action.

Why, from Andrew: something similar to Zonekeeper. A good example of an agentically built solution that he uses himself, that others can use too, and that is an open source contribution.

The product is one promise: **purge what changed, keep the rest, and when in doubt, purge.** An unneeded full purge costs a cold cache. A missed URL leaves a stale page until its TTL runs out. Every design choice favors the first mistake over the second.

## Decided by Andrew

- A public action, companion to Zonekeeper, used in production by andrewconnell.com.
- Hugo deploy logs are the first-class input. A plain changed-file list is the second input.
- A product site on the same template as Zonekeeper's, in keeping with its theme.
- No CLI.
- The name is **Purge or Keep**, repo `purge-or-keep`.

## Goals

- Purge exactly the URLs a deploy changed, and purge everything whenever that set cannot be established.
- Let a Hugo user adopt it from the README alone, with no source reading.
- Let any static-site deploy that can write a list of changed files use it.
- Say in the job summary what was purged, what triggered a full purge, and why.
- Replace the local action in andrewconnell.com.

## Non-goals (v1)

- A CLI, an npm package, or a library API.
- CDNs other than Cloudflare.
- Mapping source files (`content/post.md`, a Git diff) to URLs. Both inputs describe deployed output files.
- Purging by cache tag or hostname, and custom cache keys built from headers or cookies.
- Running the deploy. The action reads what a deploy left behind.
- A shared package for the product-site template. The template is copied **(call)**: two sites do not justify a third thing to version.

## Anti-goals

The project fails, even if it works technically, if:

- it reports a selective purge while a URL it should have purged stays cached, outside the documented limits;
- a configuration mistake produces a stale page instead of a full purge or a failed step;
- anything private reaches the public repo: zone IDs, tokens, origin hostnames, or real deploy logs;
- a user must read the source to learn why it purged everything.

## Approaches

| Approach | Trade-off |
| --- | --- |
| A. Hugo only | Least work and the clearest pitch, but only `hugo deploy` sites can use it |
| B. Hugo first, plus a changed-file list | Keeps the verified Hugo path and opens the action to other sites; a plain list cannot be verified, and the docs must say so |
| C. B plus an npm CLI and a product site | Most reach; the CLI adds little, because a purge happens inside a deploy job |

**Picked: B plus the product site from C, without the CLI.**

## Design

### Repo

`andrewconnell/purge-or-keep`, public, MIT, TypeScript with `strict: true`. It copies Zonekeeper's conventions: `CLAUDE.md` and `.claude/rules/`, the guard tests, SHA-pinned actions with `actions.lock`, zizmor, actionlint, least-privilege workflows, signed squash merges, issue-first work, ADRs, and the 100% coverage gate. Zonekeeper's npm-only parts are left out: the publish job, the package-contents guard and `publishConfig`. `package.json` is `private: true`.

release-please cuts one release unit with `vX.Y.Z` tags and a floating major tag. Fixtures use `example.com`.

### Packaging

A JavaScript action (`runs.using: node24`) with an esbuild bundle committed at `dist/index.js`. CI fails when the bundle is stale. Users need no `setup-node` step, unlike the local composite action.

The local action also has a `curl` fallback for when Node is missing. A JavaScript action does not need it for that case. Any uncaught error inside the action triggers a full purge before the step ends. If the runner cannot start the action at all, the step fails visibly **(call)**.

### Inputs and outputs

| Input | Default | Meaning |
| --- | --- | --- |
| `zone-id` | required | Zone to purge |
| `api-token` | required | Token with only Zone → Cache Purge |
| `base-urls` | required | Scheme and host of each cache key, newline- or comma-separated |
| `hugo-logs` | empty | Folder of `<target>.dryrun.log` and `<target>.deploy.log` pairs |
| `changed-files` | empty | File listing changed paths, one per line |
| `query-strings` | empty | `ignored` or `varied`; see [Query strings](#query-strings) |
| `index-document` | `index.html` | File a directory URL serves; empty disables directory forms |
| `max-urls` | `1500` | Above this many URLs and prefixes, purge everything |
| `batch-size` | `100` | URLs per request; Enterprise allows 500. Prefix requests never exceed 100 |
| `purge-everything` | `false` | Skip planning and purge everything |
| `dry-run` | `false` | Plan and report without calling Cloudflare |

Outputs: `mode` (`urls`, `everything`, `none`), `outcome` (`purged-urls`, `purged-everything`, `nothing-to-purge`, `dry-run`, `failed`), `url-count`, and `reason`.

A missing `zone-id` or `api-token` fails the step, except under `dry-run`, which needs neither and never calls Cloudflare, even after an internal error. Every other bad input purges everything, with a warning annotation naming the input: neither or both of `hugo-logs` and `changed-files`, a malformed base URL, or an unknown `query-strings` value.

### Reading Hugo logs

The parser moves over as it is, with its tests. A real `hugo deploy` prints only counts, so the caller runs `--dryRun` immediately before each real deploy and keeps both logs. The action takes the file list from the dry run and accepts it only when the real deploy's summary agrees. An unrecognised `[DRY RUN]` line, a count mismatch, a missing partner log or a reported error purges everything. Deletes that Hugo reports as not found are dropped.

The README gives the shell for both runs, for one target and for several, and for passing the logs between jobs as an artifact.

### Failed and interrupted deploys

The action keeps no state, so it sees only the current deploy. If a deploy uploads some files and then fails, the next dry run finds those files up to date and leaves them out. Unless the failed run purges, they stay stale. The same is true when the purge itself fails.

- **The purge runs whenever the deploy step started**, not only when it succeeded. Every README example uses that condition. A Hugo log without `Success!` already purges everything. With `changed-files`, the example passes `purge-everything: true` when the deploy step did not succeed.
- **A failed purge fails the job.** The error says to re-run the failed job, or purge everything by hand, before the next deploy.
- **A cancelled run or a lost runner** can end before any purge. The action cannot detect that, so it is a documented limit with the same remedy.

### Reading a changed-file list

- One path per line, relative to the site root, UTF-8, LF or CRLF. Blank lines are skipped. A leading `./` is removed.
- The list must include deleted files.
- A missing or empty file purges everything **(call)**. An empty list cannot be told apart from a step that failed to write one.
- The action cannot verify the list. The README and the site say plainly that the promise is only as good as the list.

### Mapping files to URLs

The current rules move over: `a/index.html` maps to `/a/`, `/a/index.html` and `/a`, paths are encoded as the WHATWG URL parser encodes them, and an ambiguous file name purges everything. Two additions **(call)**. Hugo's `stripIndexHTML` target option uploads `a/index.html` under the name `a/`, which today's mapper rejects; it maps to the same three URLs. And any other `*.html` file also purges its form without the extension, because many hosts serve `about.html` at `/about`.

### Query strings

Cloudflare's default cache key includes the query string, so `/about/` and `/about/?utm_source=x` are separate entries, and purging the first leaves the second stale. The local action never met this in full, because the site's Worker strips the common tracking parameters. A public action must handle it.

`query-strings` makes the user state which case applies:

- **`ignored`**: the edge keeps one copy per path. The action purges by URL.
- **`varied`**: copies differ by query string. The action purges by URL and also by [prefix](https://developers.cloudflare.com/cache/how-to/purge-cache/purge_by_prefix/), which clears query-string variants. A prefix also clears everything below that path, which is safe. A changed root index has the whole host as its prefix, so it purges everything.
- **Unset**: purge everything and warn, with a link to the docs **(call)**. There is no safe default that is also useful, so the action asks instead of guessing.

The docs explain how to check a site with two `curl` requests, and recommend ignoring query strings at the edge. With `varied`, a deploy that changes the home page always becomes a full purge.

### Purging

- 429 and 5xx responses are retried, respecting `Retry-After`, as today.
- If any selective request finally fails, the action purges everything.
- If the full purge also fails, the step fails.
- On the Free plan, prefix and full purges share a bucket of 25 requests, refilled at 5 per minute per account. The default `max-urls` keeps a plan within 15 prefix requests, leaving room for the fallback.

### Documented limits

The README has a "What it can't see" section covering:

- Cache Rules that match only `GET`, or cache keys that use headers, cookies or device type.
- Transform Rules and Workers that change the host or path: `base-urls` must be the URL Cloudflare caches under, with a way to prove it on one page (purge it, then look for a `MISS`).
- A changed `404.html`, which may be cached under any missing URL.
- Origins that treat paths as case-insensitive.
- A run cancelled between the deploy and the purge.
- Browser caches, which no edge purge reaches.

### Tests

- Unit tests with `fetch` and `sleep` injected, at 100% coverage.
- An integration test that builds a small Hugo site and runs real `hugo deploy` commands against a `file://` folder, covering a first deploy, a change, a delete and a no-change run. A local trial of a first deploy, a change and a no-change run printed the line formats the parser expects.
- That test also runs weekly against the newest Hugo release and opens an issue when the log format changes. Users are safe meanwhile, because an unknown format purges everything.
- A CI step that runs the committed action with `dry-run: true`.

CI holds no Cloudflare token **(call)**. Proof against the real API comes from two places:

- andrewconnell.com in production, which covers `hugo-logs` with `query-strings: ignored`.
- One manual run before v1.0.0, which covers `varied` and `changed-files`. It uses a test page on a low-traffic zone that Andrew picks, because a fallback would purge that whole zone. It shows that query-string copies go from `HIT` to `MISS`, and the steps and results are recorded in the repo without the zone's details.

### Product site

`site/` is a copy of Zonekeeper's template: same layout, type, colors, light and dark themes, prerendering, agent files, tests and GitHub Pages deploy. It lives at `purge-or-keep.andrewconnell.com`.

- **Changes to the template:** the npm link and install-command fields become optional, and the hero chip shows the `uses:` line instead of an `npx` command.
- **Hero:** "Purge what changed. Keep the rest. When in doubt, purge."
- **Screenshot:** the job summary of a selective purge on `example.com` data, in light and dark.
- **Own assets:** favicon and social card.
- **Agent runbook:** `llms.txt` has an agent add the action with `dry-run: true`, stop for the person to create the token, and open a pull request.
- **Family:** each product's footer links to the other **(call)**.
- **Built with agents:** the README and site link to the public design, ADRs and `CLAUDE.md` as the record of how it was built **(call)**.
- **Analytics:** the same cookieless setup as Zonekeeper's.

The DNS record is a managed CNAME in `infra/dns/andrewconnell.com.yaml`, added by a pull request that Zonekeeper plans and applies.

## Order of work

1. New repo with conventions and CI.
1. The action, then a v0.x release.
1. andrewconnell.com moves to v0.x.
1. The product site, built and tested during the trial but not deployed.
1. v1.0.0, the Marketplace listing, and the site's DNS record and first deploy, together.

This changes #1383, which waits for the local action to prove itself before extracting anything. The proof is still required, but it gates v1.0.0 instead of the start. As of 2026-12-22, one of the last eight production purges was selective.

**The gate for v1.0.0 (call):** at least 14 days and 10 selective purges in production on v0.x, no difference found by the trial check, the manual proof recorded, and #1382's hit-rate comparison recorded. A fix that changes which URLs are purged restarts the count. The daily publishing run should supply most of the selective purges: in #1382's sample, 17 of 25 scheduled runs uploaded 18 files or fewer. If the count is slow, v1.0.0 waits.

The launch article and social posts are separate work, tracked in their own issue.

## Left to the builder

- Module layout, and how the two readers share the planner's input type.
- Exact wording of warnings, the job summary and site copy, within the promise above.
- The Marketplace listing's icon and color.
- How the work splits into issues and pull requests.
