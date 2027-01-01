# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Purge or Keep is a GitHub Action that purges only the Cloudflare URLs a deploy changed. The product is one promise: **purge what changed, keep the rest, and when in doubt, purge.** An unneeded full purge costs a cold cache. A missed URL leaves a stale page until its TTL runs out. Every design choice favors the first mistake over the second. The founding design is [`docs/superpowers/specs/purge-or-keep-design.md`](docs/superpowers/specs/purge-or-keep-design.md).

It is a JavaScript Action only: no CLI, no npm package, no library API, no runtime dependencies, and `package.json` is `"private": true`. This repo is public: no zone ids, account ids, tokens, real origin hostnames, real deploy logs or references into private repos are committed. Fixtures use `example.com` data and the placeholder id `0123456789abcdef0123456789abcdef`; `scripts/no-zone-ids.mts` fails the build on any other 32-hex token in a tracked file, and on an issue reference of three or more digits that its `ALLOWED_ISSUES` does not list.

The conventions (rules, CI, release tooling, guards) were copied from the companion project `andrewconnell/zonekeeper`. Keep them in step: when a convention changes in one repo, carry it to the other.

## Build & Dev Commands

```bash
npm install                      # install dependencies
npm run build                    # bundle src/ into dist/index.js (esbuild)
npm run typecheck                # type-check src/ and test/ (tsc --noEmit)
npm test                         # run the action's tests (Vitest, Node)
npm run test:coverage            # the same, with the 100% coverage gate CI runs
npm run test:hugo                # the tests that run the real hugo deploy (needs a withdeploy Hugo on PATH)
npm run typecheck:scripts        # type-check scripts/**/*.mts (tsconfig.scripts.json, noEmit)
npm run test:scripts             # node --test over the scripts/ tests (repo guards and tooling tests)
npm run lint:workflows           # actionlint over .github/workflows and examples/
npm run lint:workflows:security  # zizmor over .github/ at medium severity and above
npm run actions:lock             # regenerate .github/workflows/actions.lock (gh actions-lock)
npm run actions:lock:verify      # verify the lockfile without rewriting it
```

Repo tooling is TypeScript run directly by Node type stripping: `node scripts/foo.mts`. See `.claude/rules/TYPESCRIPT.md`.

`dist/index.js` is committed: after any change under `src/`, run `npm run build` and commit `dist/` with it.

## Repo Structure

```text
src/               the action's sources
test/              Vitest tests for src/, with example.com fixtures; test/hugo/ runs the real Hugo
dist/index.js      the bundle GitHub runs (committed; CI fails when stale)
action.yml         the action's metadata (node24)
examples/          the workflows the README shows
scripts/           repo tooling and guard tests (.mts)
site/              the product site, its own npm package, deployed to GitHub Pages (docs/site.md)
docs/              documentation, specs, and ADRs (docs/adrs/)
.github/           workflows and composite actions
.claude/           Claude Code settings, rules, and commands
```

## README and examples

The README shows the deploy and purge steps of every workflow in `examples/`, so change both together. The Hugo deploy shell has three copies that must stay equal: `DEPLOY_SHELL` in `test/hugo/deploy.test.ts`, the Hugo examples and the README. `scripts/examples.test.mts` enforces both. The action's `query-strings` warning links to the README's `Query strings` heading.

## Rules

Topic-specific rules live in `.claude/rules/`: `ADR.md`, `COMMITS.md`, `MARKDOWN.md`, `SUPERPOWERS.md`, `TYPESCRIPT.md`. They are project instructions and take precedence over skill defaults.

## Branching Strategy

`main` is the base for all work.

- Branch work from `main` in a worktree: `git worktree add <path> -b <branch> main`
- PRs target `main`: `gh pr create --base main`
- Merges are squash-only, and the squash title comes from the PR title. Use `/squash-merge`.

## Commit Conventions

Conventional Commits. Link work items in the footer: `related #123` for most commits, `closes #123` or `fixes #123` only when the commit alone resolves the issue. See `.claude/rules/COMMITS.md`. Skip CI: `[skip ci]`, on hand-written commits only (never on a release PR or commit). It is the only skip marker this repo uses; see [`docs/build-code-release.md`](docs/build-code-release.md) section 4.

## Versioning & Releases

> **Master reference:** [`docs/build-code-release.md`](docs/build-code-release.md) — the end-to-end release process, a runbook, the one-time repository settings, and recovery steps for the known failure modes. This section is the condensed rule set.

The action is one release unit: component `purge-or-keep`, root `.`, tags `vX.Y.Z` with no component prefix, because `uses: andrewconnell/purge-or-keep@vX.Y.Z` and the Marketplace expect that form. release-please (manifest mode) derives the version from squash-merge Conventional Commit titles: `feat`→minor, `fix`/`perf`/`revert`→patch, `!` or `BREAKING CHANGE:`→major. **`chore`, `docs`, `refactor`, `style`, `test`, `ci`, and `build` do not bump** — a hidden-only commit set produces no release at all, not a patch. If a refactor changes behavior, title it `fix:` or `feat:`. The first release is `0.1.0` (`initial-version`). Before 1.0, `bump-minor-pre-major` turns a breaking change into a minor bump: v1.0.0 is a deliberate launch step, never an accident.

`exclude-paths` in the root package's `release-please-config.json` removes whole directories from the release. Exclusion is **directory-based only**: release-please matches a path prefix (`<path>/`), never file equality, so a root-level file like `README.md` or `CLAUDE.md` is NOT (and cannot be) path-excluded. What keeps a docs-only edit to those files from cutting a release is the **commit type** (`docs:` and `chore:` are hidden, so no release), not the exclude list. Don't add a bare filename to `exclude-paths` expecting it to work. The direction of causation matters: **the bump is decided by commit type; `exclude-paths` only subtracts.** A path being listed is not what causes a bump, and a `docs:` change under a listed path still bumps nothing.

The only deployment is the product site: `site-pages.yml` publishes `site/` to GitHub Pages on pushes to `main` that touch it or the root `package.json`, so a release redeploys it with the new version. Nothing is published to npm. A release is a tag and a GitHub Release, and it moves the floating major tag (`v1`). `[skip ci]` is unusable on a release PR or commit — it would skip release-please's own release job.

**A `pull-request-title-pattern` carries NO bracket group.** release-please re-parses its own generated title when the release PR merges, and that is how it recovers the version to tag. The parser shipped in every published `release-please-action` (v4 through v5) escapes only the **first** `[` and the **first** `]`. A second group compiles as a regex character class, the anchored pattern can never match, and the release train stalls **silently**: no tag, no GitHub release, the PR stuck on `autorelease: pending`, and every later run re-finds and re-fails on that same PR while still reporting `success`. This repo's pattern carries no bracket group at all: `chore: release${component} ${version}`, which renders as `chore: release 0.1.0` because the tag carries no component. A guard test round-trips the configured pattern through the shipped parser and fails the build if it regresses. Upstream fixed this on release-please `main`, but it is unreleased, so do not assume an action bump lifts the constraint.

**Never retitle a release PR.** The title is how release-please recovers the version after the merge. Editing it (even a typo fix) can break the parse and stall the release train the same way.

**`related #N` becomes `closes #N` in the release PR body.** release-please renders `related #N` trailers as `closes #N` in the release PR body. Before merging a release PR, check its `closingIssuesReferences` (`gh pr view <n> --json closingIssuesReferences`) so merging it does not close an issue that is not done.

Config lives in `release-please-config.json` + `.release-please-manifest.json`, both path-keyed. `node scripts/which-units.mts --base origin/main --head HEAD --title "<t>"` previews a bump locally (use `origin/main`, not a local `main`, which can be stale; `/squash-merge` and the PR-check workflow both diff against `origin/main`). `--check-paths` verifies every configured path still exists, and `--pending --unit .` reports bumping commits since the last release tag (`vX.Y.Z`).

## CI/CD

> See [`docs/build-code-release.md`](docs/build-code-release.md) for the flow as a diagram and the runbook.

GitHub Actions tests every PR and every push to `main` (ADR [0006](docs/adrs/0006-tests-gate-prs.md)). `test-package.yml` type-checks, builds and tests the action, fails when the committed `dist/index.js` differs from a fresh build, runs the action as a dry run, and tests the log parser against a pinned release of the real Hugo. `hugo-canary.yml` runs the Hugo tests weekly against the latest release and opens an issue when they fail. `test-scripts.yml` runs the guards, actionlint, zizmor and the lockfile check. `test-site.yml` tests the product site in `site/`, `site-pages.yml` deploys it, and the `site-scan-*.yml` workflows scan it with Agentic Rollcall, monthly and after a deploy ([`docs/site.md`](docs/site.md#ci-deploy-and-scans)). The site's facts test compares the page with the README and `action.yml`, so a change to either may need one in `site/content/`.

The product site's response headers, its content policy and its markdown answers come from a Cloudflare Worker shared by the project sites, not from this repo. Never try to set a header in `site/`. Before you add a third-party host to the site, have it added to the shared content policy. See [`docs/site.md`](docs/site.md#how-the-site-is-served).

### Action pins

Every `uses:` in `.github/workflows/` and `.github/actions/` pins a third-party action to a full commit SHA with its release tag as a trailing comment: `uses: actions/checkout@<40-char sha> # v7.0.1`. Never pin a new step to a tag like `@v7` — a tag can be moved to different code, a SHA cannot. Copy the SHA and comment from an existing step for the same action. `.github/dependabot.yml` updates the SHA and the comment together once a month, in one grouped `ci:` PR, which cuts no release. `scripts/actions-pinned.test.mts` enforces the pin.

### Workflow lockfile

`.github/workflows/actions.lock` (ADR [0008](docs/adrs/0008-workflow-dependencies-are-locked-in-actions-lock.md)) records, for every workflow, each action it runs, including the actions those actions call, with the locked commit and the source repository's `owner_id` and `repo_id`. Actions runs the locked commit and rejects a repository that was renamed or recreated under the same name. It is machine-generated by the [`gh actions-lock`](https://github.com/github/gh-actions-lock) extension (`gh extension install github/gh-actions-lock`); never edit it by hand.

- **Regenerate after any `uses:` change** in a workflow or a composite action, and after adding a workflow: `npm run actions:lock`. Commit the lockfile with the change. Always go through the script: it passes `--no-narrow`, without which the tool rewrites a SHA pin to its tag and breaks the pin rule above, and `--ignore-local-actions`, without which it fails on `./` actions.
- **CI:** the `actions-lock` job in `test-scripts.yml` runs the same flags with `--verify` on every PR and every push to `main`, and fails when the lockfile is stale or a locked commit no longer verifies upstream. Run it locally with `npm run actions:lock:verify`. The job pins the extension to a release; bump it deliberately.
- **Composite actions stay `./`, and their dependencies go in a `lock-local-deps` job.** The tool never follows a `./` action, and a job fails at a `./` step whose remote actions have no entry in its workflow's lockfile. So each workflow that calls a composite action using remote actions ends with a never-run `lock-local-deps` job (`if: false`) whose steps `uses:` the same refs. When you change a remote `uses:` inside `.github/actions/`, or call one of those actions from another workflow, update that job in the same commit; `scripts/actions-lock-local-deps.test.mts` fails until they match. `npm run lint:workflows` ignores actionlint's constant-`if` message for it.
- **Check local action paths.** actionlint reads a local action's `action.yml` only to type-check the calling step's input names, and silently skips one it cannot read, so a typo'd `uses: ./.github/actions/...` path lints clean and fails only in CI. This prints `OK` for each local action a workflow calls, and `MISSING` for a bad path:
  ```bash
  for p in $(grep -rhoE 'uses: \./\.github/actions/[a-z-]+' .github/workflows/ | sed 's|uses: \./||' | sort -u); do
    [ -f "$p/action.yml" ] && echo "OK   $p" || echo "MISSING $p/action.yml"
  done
  ```
- **Never switch to `$/`.** `$/.github/actions/...` would let the tool follow the action, but the runner downloads the whole repository archive at the workflow commit to run it, and a large tree can exceed the runner's 2 GiB buffer, failing every such job in "Set up job". Keep local actions as `./`.
- **Dependabot** is documented to regenerate the lockfile in the same `ci:` PR as a version bump, and it bumps the `lock-local-deps` refs with the composite actions' because both live under its configured directories. If a `ci:` PR fails the `actions-lock` job or the guard test, check out its branch, fix it, run `npm run actions:lock`, and push.
- **Container images** (`services:`, `container:`) are not locked; the tool reports them as warnings.
- **Moved refs:** a moved tag or rewritten upstream history is an error. Review the upstream change, then `gh actions-lock --no-narrow --ignore-local-actions --relock` (or `--accept-moved` for rewritten history, never in automation).

### Workflow security audit (zizmor)

`npm run lint:workflows:security` runs [zizmor](https://docs.zizmor.sh/) over `.github/` at medium severity and above, and the `zizmor` job in `test-scripts.yml` runs the same audit on every PR and every push to `main`, failing on any unsuppressed finding (ADR [0007](docs/adrs/0007-least-privilege-workflows-and-zizmor.md)). zizmor is pinned twice, in that script and in the job's `version` input; a guard test fails when they differ, and Dependabot bumps neither.

- **Permissions:** every workflow sets `permissions: contents: read` at the top, and a job that needs more asks for it in its own `permissions:` block. Never grant `id-token: write` or write scopes at the workflow level.
- **Checkouts:** every `actions/checkout` sets `persist-credentials: false`.
- **Expressions in `run:`:** pass `${{ … }}` values that come from inputs or events through `env:`, never inline.
- **Suppressions** go inline as `# zizmor: ignore[<audit>]` with a reason in a nearby comment; repo-wide settings (the disabled `self-repository` audit, which suggests `$/` over `./`; see *Workflow lockfile* for why `$/` can't be used) are in `.github/zizmor.yml`.

## Notes

- Superpowers specs live in `docs/superpowers/specs/`. Plans live in `docs/superpowers/plans/` on the PR branch only and never reach `main` (ADR [0004](docs/adrs/0004-superpowers-plans-never-reach-main.md)).
- TypeScript only (ADR [0005](docs/adrs/0005-repository-code-is-typescript-only.md)).
