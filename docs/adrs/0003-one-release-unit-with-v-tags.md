---
number: "0003"
title: One release unit, tagged vX.Y.Z
status: Accepted
approval_date: 2026-12-22
---

# One release unit, tagged vX.Y.Z

## Context

### Problem

People pin a GitHub Action by tag or commit SHA with `uses:`. The question is how the repo versions the action and what its tags look like.

### Current State

- Zonekeeper, whose conventions this repo copies, uses one release-please unit with `vX.Y.Z` tags (its ADR 0003).
- The Marketplace and `uses: owner/repo@ref` expect plain `vX.Y.Z` tags, plus a floating major tag such as `v1`.
- The action is the only thing the repo ships: no npm package and no CLI.

### Goals

1. Tags in the form `uses:` and the Marketplace expect.
1. The release process matches Zonekeeper's: release-please manifest mode, one standing release PR, squash-merge titles decide the bump.

### Constraints & Considerations

- release-please's `include-component-in-tag: false` drops the component from both the tag and the release PR title.
- Before 1.0, a breaking change would otherwise jump straight to 1.0.0, which is the launch milestone.

### Options Considered

**Option 1: one unit, tags `vX.Y.Z` (chosen).**

- Summary: component `purge-or-keep`, root `.`, no component in the tag.
- Pros: the form the Marketplace expects; one standing release PR.
- Cons: none for a repo that ships one thing.

**Option 2: component tags, `purge-or-keep@x.y.z`.**

- Summary: release-please's default form.
- Pros: room for a second unit.
- Cons: `uses: andrewconnell/purge-or-keep@purge-or-keep@1.0.0` is awkward, and the Marketplace expects `vX.Y.Z`.

## Decision

| Item | Description |
| --- | --- |
| Chosen Solution | Option 1 |
| Rationale | The tag is what `uses:` and the Marketplace name |
| Rejected Alternatives | Option 2: the tag form fights the Marketplace |
| Key Assumptions | The repo ships one action |
| Implementation Outline | `release-please-config.json` with `include-component-in-tag: false`, `include-v-in-tag: true`, `bump-minor-pre-major: true` and `initial-version: 0.1.0`; `.release-please-manifest.json` starts at `0.0.0` |
| Approval | 2026-12-22 |

The rules:

- **One unit:** component `purge-or-keep`, root `.`, tags `vX.Y.Z`, version in the root `package.json`. A floating major tag (`v0`, then `v1`) follows each release; docs pin a full SHA.
- **Manifest mode.** `feat` is minor, `fix`, `perf` and `revert` are patch, `!` or `BREAKING CHANGE:` is major, and `chore`, `docs`, `refactor`, `style`, `test`, `ci` and `build` do not bump.
- **`bump-minor-pre-major`.** Before 1.0 a breaking change bumps the minor. v1.0.0 is cut deliberately, when the gate in the design is met.
- **Squash-only merges** and a **GitHub App token** for release-please: a tag or merge made with `GITHUB_TOKEN` triggers no other workflow, and the App requests only Contents and Pull requests.
- **The release PR title carries no bracket group:** `chore: release${component} ${version}`, which renders as `chore: release 0.1.0`. A guard test round-trips it through the shipped parser. Never retitle a release PR.

## Consequences

Positive Impacts:

- Pre-1.0 breaking changes cannot cut 1.0.0 by accident.

Risks & Mitigations:

- A release config change stalls the train silently → the title round-trip guard and `which-units --check-paths` run on every PR.

Follow-Up Actions:

- The Marketplace listing, with v1.0.0.

## References

- Design: [`docs/superpowers/specs/purge-or-keep-design.md`](../superpowers/specs/purge-or-keep-design.md#order-of-work)
- Release process: [`docs/build-code-release.md`](../build-code-release.md)
- [Zonekeeper's ADR 0003](https://github.com/andrewconnell/zonekeeper/blob/main/docs/adrs/0003-one-release-unit-with-v-tags.md)
