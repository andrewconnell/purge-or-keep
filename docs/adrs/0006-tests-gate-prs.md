---
number: "0006"
title: Tests gate every pull request
status: Accepted
approval_date: 2026-12-22
---

# Tests gate every pull request

## Context

### Problem

A change must not reach `main`, and so a release, without passing the action's tests and the repo guards. A test workflow that is path-filtered or that skips a job can report success without having run.

### Current State

- One JavaScript Action on `node24`, with a committed bundle.
- Repo guards in `scripts/` run with `node --test`.

### Goals

1. Every PR runs the action's tests with a coverage floor.
1. Every PR runs the guards, actionlint, zizmor and the lockfile check.
1. The ruleset requires check names that are always reported.

### Constraints & Considerations

- A required check that is never reported (a path-filtered workflow, a renamed job) blocks every merge.

### Options Considered

**Option 1: two unfiltered PR workflows with stable roll-up names (chosen).**

- Summary: `test-package.yml` runs the action's tests under a `package-tests` roll-up; `test-scripts.yml` runs the guards, actionlint, zizmor and the lockfile check.
- Pros: stable check names; nothing merges untested.
- Cons: every PR pays for the full run, which is small for one action.

**Option 2: path-filtered test workflows.**

- Summary: run only when source paths change.
- Pros: fewer runs.
- Cons: a filtered workflow never reports, so it cannot be a required check.

## Decision

| Item | Description |
| --- | --- |
| Chosen Solution | Option 1 |
| Rationale | Required checks must always report, and one action is cheap to test in full |
| Rejected Alternatives | Option 2: unreportable required checks |
| Key Assumptions | The action stays small enough to test in full on every PR |
| Implementation Outline | `test-package.yml` (`typecheck`, `build`, bundle freshness, dry-run smoke test, `test:coverage` at 100% on Node 24, `test:hugo` against a pinned Hugo, roll-up `package-tests`), `test-scripts.yml` and the `Lockdown main` ruleset |
| Approval | 2026-12-22 |

The required checks, matched by job display name: `Run scripts/ unit tests`, `Lint workflows with actionlint`, `Audit workflows with zizmor`, `Verify workflow lockfile`, and `package-tests`. Pushes to `main` run the same workflows. The weekly `hugo-canary.yml` runs `test:hugo` against the latest Hugo and is not a required check: a new Hugo release must not block an unrelated PR.

## Consequences

Positive Impacts:

- A coverage drop, a type error, a stale bundle or a guard failure fails the PR.

Trade-Offs:

- Renaming a required job means updating the ruleset in the same PR.

Risks & Mitigations:

- A renamed job leaves a required check pending forever → the note in `docs/build-code-release.md` beside the ruleset JSON.

## References

- Issue: [#2](https://github.com/andrewconnell/purge-or-keep/issues/2)
- Adopted from the companion project, Zonekeeper (its ADR 0006)
- Release process: [`docs/build-code-release.md`](../build-code-release.md)
