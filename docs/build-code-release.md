# Build, code & release

**This is the master reference for how a change gets from a pull request to a release.** It covers commit conventions, versioning, tests, skip markers, releasing, the one-time repository settings, and recovery from the failure modes a release train can fall into.

Related docs: [`CLAUDE.md`](../CLAUDE.md) for architecture and commands, [`docs/adrs/`](adrs/) for the decisions behind all of it.

## The whole flow

Every push to `main` runs the tests and release-please. release-please works out whether a version should be cut. A release is a tag, a GitHub Release and a move of the floating major tag. Nothing is published to npm. The one deployment is the product site: `site-pages.yml` publishes `site/` to GitHub Pages on pushes to `main` that touch it, independent of any release.

```mermaid
flowchart TD
    A["Open a PR<br/>Conventional Commit title"] --> B["version-advisor comments<br/>the predicted bump"]
    B --> C["Squash-merge to main<br/>title becomes the commit"]
    C --> D{"Is the title a<br/>bumping type?"}
    D -->|"chore · docs · refactor<br/>style · test · ci · build"| E["No version change"]
    D -->|"feat · fix · perf<br/>revert · !"| F["release-please opens or<br/>updates the release PR"]
    F --> G["You merge the release PR"]
    G --> H["release-please cuts the<br/>vX.Y.Z tag + GitHub Release"]
    H --> I["move-major-tag points<br/>the major tag at the release"]
```

## 1. Code

Conventional Commits.

- Title is at most 50 characters, with no Gitmoji and no emoji: `build: add conventions and toolchain`
- Body as bullets: short statements, lowercase first character, lines at most 72 characters
- Footer trailers link work items: `closes #123` (task), `fixes #123` (bug), `related #123` (contributes to)

The **title decides the version**, because merges are squashed and release-please reads the squash commit. The repo allows squash merges only, takes the squash title from the PR title, deletes the branch on merge, and gives workflows a read-only default token. A refactor that changes observable behavior must be titled `fix:` or `feat:`. Titled `refactor:`, it ships silently unversioned.

## 2. Versioning

The action is one release unit: component `purge-or-keep`, root `.`, tags `vX.Y.Z` with no component prefix, because `uses:` lines and the Marketplace expect that form. release-please runs in manifest mode, so there is one standing release PR. The manifest starts at `0.0.0`, and `initial-version` makes the first release `0.1.0` instead of release-please's default `1.0.0`.

| Commit type | Bump |
| --- | --- |
| `feat` | minor |
| `fix`, `perf`, `revert` | patch |
| `!` suffix or `BREAKING CHANGE:` footer | major (minor before 1.0, through `bump-minor-pre-major`) |
| `chore`, `docs`, `refactor`, `style`, `test`, `ci`, `build` | **none** |

A commit set containing only non-bumping types produces **no release at all**, not a patch. v1.0.0 is cut deliberately (section 5), never by a breaking change landing before launch.

**What counts toward the release** is decided by path, then filtered by commit type. `exclude-paths` in `release-please-config.json` removes whole directories from the release. The commit type decides the bump, and `exclude-paths` only subtracts: a path being listed is not what causes a bump, and a `docs:` change under a listed path still bumps nothing.

Exclusion is **directory-prefix only**. release-please matches `<path>/`, never file equality, so a root-level file like `README.md` cannot be path-excluded. What keeps a docs-only edit to it from cutting a release is the commit type.

Preview a bump locally:

```bash
node scripts/which-units.mts --base origin/main --head HEAD --title "fix: handle an empty file list"
node scripts/which-units.mts --check-paths   # every configured path still exists
node scripts/which-units.mts --pending --unit .   # bumping commits since the last vX.Y.Z tag
```

Use `origin/main`, not a local `main`. A stale local ref moves the merge-base and pulls unrelated commits into the diff.

## 3. Tests

Tests gate pull requests (ADR [0006](adrs/0006-tests-gate-prs.md)). Every PR and every push to `main` runs:

| Workflow | Job (required check) | What it runs |
| --- | --- | --- |
| `test-package.yml` | `package-tests` | `typecheck`, `build`, the committed bundle's freshness, a dry run of the action and `test:coverage` at 100%; in a second job, `test:hugo` against a pinned Hugo |
| `test-scripts.yml` | `Run scripts/ unit tests` | `typecheck:scripts` and `test:scripts`: the repo guards and tooling tests |
| `test-scripts.yml` | `Lint workflows with actionlint` | actionlint over `.github/workflows`, from a pinned, checksum-verified release |
| `test-scripts.yml` | `Audit workflows with zizmor` | zizmor at medium severity and above |
| `test-scripts.yml` | `Verify workflow lockfile` | `gh actions-lock --verify` |

`package-tests` is the roll-up of the two test jobs in `test-package.yml`, so the required check keeps one name.

`hugo-canary.yml` runs `test:hugo` weekly and on dispatch against the latest Hugo release. It gates nothing. When the tests fail it opens an issue titled `Hugo <version> changed its deploy output`, labelled `type:bug`, or comments on the open one. A failed install reports nothing. To change the pinned version, edit the `version` input in `test-package.yml`.

`test-site.yml` type-checks, tests and builds the product site in `site/`, then runs its linux visual snapshots. It is path-filtered, so it is not a required check ([`site.md`](site.md#ci-deploy-and-scans)). `site-pages.yml` runs the unit gate again and deploys the site, and the `site-scan-*.yml` workflows scan the live site with Agentic Rollcall, once a month and after a push deploys it.

`version-advisor.yml` comments the predicted bump on every PR and fails when a change to versioned paths has a title that is not a Conventional Commit.

## 4. Skip markers

| Marker | Skips | Where it's valid |
| --- | --- | --- |
| `[skip ci]` | everything | Hand-written commits. **Never** on a release PR or commit: it would skip release-please's own release job, so no tag and no GitHub Release. |

`[skip ci]` is the only skip marker.

**A release PR title carries no bracket group:** `chore: release${component} ${version}`, which renders as `chore: release 0.1.0` because the tag carries no component. release-please re-parses its own generated title on merge to recover the version to tag, and the parser shipped in every published action (v4 to v5) escapes only the *first* `[` and `]`. A second group compiles as a regex character class and the anchored pattern can never match. `scripts/release-title-pattern.test.mts` round-trips the configured pattern through the shipped parser as a regression guard.

## 5. Releasing

When release-please creates a release, `move-major-tag` in `release-please.yml` points `v<major>` at the release commit, so `uses: andrewconnell/purge-or-keep@v1` follows the newest 1.x release. It uses the release-please App token with `contents: write`. Docs pin a full SHA.

**v1.0.0 was gated on a trial,** and Andrew shortened it on 2026-12-26. Met: 10 selective purges in production with no stale file after any of them, and the [manual proof](manual-proof.md) against the real Cloudflare API. Waived: the 14 days (4 had passed), a third selective purge that changed a stale HTML page (2 had, with 45 stale pages between them), and the hit-rate comparison, which follows the launch. The gate is in the [design](superpowers/specs/purge-or-keep-design.md#order-of-work).

**The Marketplace** lists an action from a GitHub Release, under the `name:` in `action.yml`. A person lists it once, by editing a release on GitHub and selecting **Publish this Action to the GitHub Marketplace**. Later releases update the listing.

**A forced version** comes from a `Release-As: X.Y.Z` footer in a squash commit's body. release-please opens the release PR at that version whatever the commit type. Use it only to force a version the commit types would not produce, as for v1.0.0.

## 6. Runbook

**Ship a change.** Open a PR with a Conventional Commit title, read the version-advisor comment, squash-merge, and if it bumped, merge the release PR that appears.

**Check what merging the release PR would close.** release-please renders `related #N` trailers as `closes #N` in the release PR body. Before merging, run `gh pr view <n> --json closingIssuesReferences` so the merge does not close an issue that is not done.

**Rotate the release-please App key.** Generate a new key on the App's settings page, run `gh secret set CI_RELEASE_PLEASE_APP_PRIVATE_KEY < key.pem`, then delete the old key.

### Repository settings (one-time bootstrap)

```bash
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)
```

1. Allow squash merges only, take the squash title from the PR, delete branches on merge, and turn off the wiki and projects.

   ```bash
   gh api -X PATCH repos/$REPO -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=COMMIT_MESSAGES -F delete_branch_on_merge=true -F has_wiki=false -F has_projects=false
   ```

1. Enable Actions, require SHA pinning for third-party actions, and limit the default token to read access.

   ```bash
   gh api -X PUT repos/$REPO/actions/permissions -F enabled=true -f allowed_actions=all -F sha_pinning_required=true
   gh api -X PUT repos/$REPO/actions/permissions/workflow -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false
   gh api -X PUT repos/$REPO/actions/permissions/fork-pr-contributor-approval -f approval_policy=first_time_contributors
   gh api -X PUT repos/$REPO/actions/permissions/artifact-and-log-retention -F days=60
   ```

1. Enable secret scanning and push protection, then turn on private vulnerability reporting.

   ```bash
   gh api -X PATCH repos/$REPO --input - <<< '{"security_and_analysis":{"secret_scanning":{"status":"enabled"},"secret_scanning_push_protection":{"status":"enabled"}}}'
   gh api -X PUT repos/$REPO/private-vulnerability-reporting
   ```

1. Create the `Lockdown main` ruleset on the default branch. The JSON body is pretty-printed here, and `--input -` reads it from the heredoc.

   ```bash
   gh api -X POST repos/$REPO/rulesets --input - <<'EOF'
   {
     "name": "Lockdown main",
     "target": "branch",
     "enforcement": "active",
     "conditions": {
       "ref_name": {
         "include": ["~DEFAULT_BRANCH"],
         "exclude": []
       }
     },
     "bypass_actors": [
       {
         "actor_id": 5,
         "actor_type": "RepositoryRole",
         "bypass_mode": "always"
       }
     ],
     "rules": [
       { "type": "non_fast_forward" },
       { "type": "required_signatures" },
       {
         "type": "pull_request",
         "parameters": {
           "required_approving_review_count": 0,
           "dismiss_stale_reviews_on_push": false,
           "require_code_owner_review": false,
           "require_last_push_approval": false,
           "required_review_thread_resolution": false,
           "allowed_merge_methods": ["squash"]
         }
       },
       {
         "type": "required_status_checks",
         "parameters": {
           "strict_required_status_checks_policy": false,
           "do_not_enforce_on_create": false,
           "required_status_checks": [
             { "context": "package-tests" },
             { "context": "Run scripts/ unit tests" },
             { "context": "Lint workflows with actionlint" },
             { "context": "Audit workflows with zizmor" },
             { "context": "Verify workflow lockfile" }
           ]
         }
       }
     ]
   }
   EOF
   ```

   > [!NOTE]
   > Required checks match the job's display `name:`, not its job id. If a job in `test-package.yml` or `test-scripts.yml` is renamed, update the ruleset in the same PR, or the check stays pending and blocks every merge. Create the ruleset only when both workflows are on `main`, for the same reason.

1. Create the label the Hugo canary and the bug form apply.

   ```bash
   gh label create type:bug --repo $REPO --color d73a4a
   ```

1. Install the release-please GitHub App on this repository by hand. Then set the variable `CI_RELEASE_PLEASE_APP_CLIENT_ID` and the secret `CI_RELEASE_PLEASE_APP_PRIVATE_KEY`.

1. Set up GitHub Pages for the product site. Verify the parent domain at the account level first (**Settings** → **Pages** → **Verified domains**), so that no other account can claim the name. Then, in the repository's Pages settings, choose **GitHub Actions** as the source and set the custom domain `purge-or-keep.andrewconnell.com`. Add a CNAME from that name to `andrewconnell.github.io`, DNS only, and turn on **Enforce HTTPS** once the certificate is issued. The record goes through Cloudflare only after that ([`site.md`](site.md#how-the-site-is-served)). The first `site-pages.yml` run creates the `github-pages` environment.

1. Confirm the ruleset and the merge settings took effect.

   ```bash
   gh api repos/$REPO/rulesets
   gh repo view $REPO --json squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed,deleteBranchOnMerge
   ```

## 7. Failure modes

**A release train stalls silently.** Symptom: the release PR merged, `.release-please-manifest.json` and the changelog updated, but there is no git tag and no GitHub Release, the PR is stuck on `autorelease: pending`, and the workflow still reports `success`. Cause: release-please could not re-parse the merged PR's title, either through a title pattern with two bracket groups or through **hand-editing a release PR title before merging**. Don't retitle release PRs. release-please opens no new release PR while a merged one is still labelled `autorelease: pending`: each run logs `There are untagged, merged release PRs outstanding - aborting`.

Recovery, with `X.Y.Z` the version in the manifest and `<major>` its first number:

1. Push the missing tag on the merged release commit, and create its GitHub Release.

   ```bash
   git tag vX.Y.Z <release-commit>
   git push origin vX.Y.Z
   gh release create vX.Y.Z --generate-notes
   ```

1. Move the floating major tag. `move-major-tag` runs only when release-please itself creates a release, so it never runs for this one.

   ```bash
   git tag -f v<major> <release-commit>
   git push -f origin v<major>
   ```

1. Relabel the merged release PR, so release-please stops waiting for it. The first command makes sure the label exists.

   ```bash
   gh label create "autorelease: tagged" --force
   gh pr edit <n> --remove-label "autorelease: pending" --add-label "autorelease: tagged"
   ```

**`which-units --pending` exits 2 with "could not verify tag".** The manifest names a version with no `vX.Y.Z` tag. This is expected before the first release, while the manifest says `0.0.0`. After it, cut or push the missing tag rather than guessing.

**release-please fails at the token step.** The job authenticates as a GitHub App, so a failure at `Create the release-please App token` means the App or its settings are wrong, and no release PR or tag gets made until it is fixed. The App needs **Contents** and **Pull requests** read and write, must be installed on this repo, and its client ID and private key live in `CI_RELEASE_PLEASE_APP_CLIENT_ID` and `CI_RELEASE_PLEASE_APP_PRIVATE_KEY`. The token step requests only those two scopes. Requesting a scope the App lacks fails token creation outright.

## Reference

- ADRs: [0006](adrs/0006-tests-gate-prs.md) (tests), [0007](adrs/0007-least-privilege-workflows-and-zizmor.md) (workflow security), [0008](adrs/0008-workflow-dependencies-are-locked-in-actions-lock.md) (lockfile)
- Config: `release-please-config.json`, `.release-please-manifest.json`
- Tooling: `scripts/which-units.mts`, `scripts/release-title-pattern.test.mts`
