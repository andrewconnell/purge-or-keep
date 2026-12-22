# Contributing to Purge or Keep

Thanks for helping. This file covers what a change needs before it merges. The architecture and commands are in [`CLAUDE.md`](CLAUDE.md), and the release process is in [`docs/build-code-release.md`](docs/build-code-release.md).

## Issue first

Open an issue before you start, and reference it in your branch name (`issue-123-short-slug`) and your commits. Branch from `main` and open the PR against `main`.

## Commits and pull requests

- Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/). The title is at most 50 characters, with no emoji.
- Body as bullets: short statements, lowercase first character, lines at most 72 characters.
- Link the issue in the footer: `related #123`, or `closes #123` only when the commit alone resolves it.
- Sign your commits.
- Merges are squash-only and the squash title comes from the PR title, so the PR title must be a valid Conventional Commit. It decides the version: `feat` is minor, `fix`, `perf` and `revert` are patch, `!` or `BREAKING CHANGE:` is major (minor before 1.0), and everything else bumps nothing. A change that alters behavior is `fix:` or `feat:`, never `refactor:`.

## Tests are required

Every change that adds or alters behavior ships with tests, and the action keeps 100% coverage. Run them before you push:

```bash
npm install
npm run typecheck                # src/ and test/
npm run build                    # src/ to dist/index.js; commit it
npm run test:coverage            # action tests with the coverage floor
npm run test:hugo                # real hugo deploy tests; needs a withdeploy Hugo on PATH
npm run typecheck:scripts        # scripts/**/*.mts
npm run test:scripts             # guard tests and tooling tests
npm run lint:workflows           # actionlint
npm run lint:workflows:security  # zizmor
```

## Repo guards

`npm run test:scripts` runs the guard scripts in `scripts/`. Each fails the build on a specific mistake:

| Guard | Fails when |
| --- | --- |
| `action-yml.test.mts` | `action.yml` and `src/run.ts` disagree on inputs or outputs, a default changes, or the bundle is missing |
| `actions-pinned.test.mts` | a third-party `uses:` is not pinned to a 40-character commit SHA with a version comment |
| `examples.test.mts` | a workflow in `examples/` can skip its purge after a started deploy, lets two deploys run at once, passes an input `action.yml` lacks, differs from the README or the tested Hugo deploy shell, or its rsync step lists the wrong paths (needs GNU rsync; skipped without it, except in CI) |
| `composite-action-metadata.test.mts` | a composite action in `.github/actions/` has no top-level `description`, or its description or an input or output description contains `${{` |
| `actions-lock-local-deps.test.mts` | a workflow's `lock-local-deps` job is missing or out of step with its composite actions |
| `zizmor-version.test.mts` | the zizmor version differs between `package.json` and the workflow |
| `typescript-only.mts` | a tracked `.js`, `.mjs`, `.cjs` or `.jsx` file is not on the allowlist |
| `settings-names.test.mts` | a repo variable or secret breaks the [naming rules](docs/ci-naming-conventions.md) or the registry |
| `no-zone-ids.mts` | a tracked text file holds a 32-hex token (a Cloudflare zone or account id) other than the placeholder `0123456789abcdef0123456789abcdef`, or an issue or PR reference of three or more digits, which points to another repo, that is neither a link into a public repo nor in its `ALLOWED_ISSUES` |
| `actionlint-ci.test.mts` | `test-scripts.yml` loses its checksum-verified actionlint job, or the ruleset runbook stops requiring it |
| `which-units.mts` | the release config points at a path that does not exist (`--check-paths`) |
| `release-title-pattern.test.mts` | the release PR title pattern cannot round-trip through release-please's parser |

After changing any `uses:` line or adding a workflow, run `npm run actions:lock` and commit the lockfile. See `CLAUDE.md` for the action pin and lockfile rules.

## Code and docs conventions

- Repo code is TypeScript only. The action bundles to `dist/index.js`; tooling is `.mts` run with `node scripts/foo.mts`. Erasable syntax only, `strict: true`.
- Never commit real data: zone or account ids, tokens, origin hostnames or deploy logs. Fixtures use `example.com` and the placeholder id.
- Markdown ordered lists number every item `1.`, and prose paragraphs are one line each, with no hard wrapping.
- Record an architecturally significant decision as an ADR in `docs/adrs/`.

## Security issues

Do not open a public issue for a vulnerability. See [`SECURITY.md`](SECURITY.md).
