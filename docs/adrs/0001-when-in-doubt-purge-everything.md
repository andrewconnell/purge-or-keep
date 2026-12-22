---
number: "0001"
title: When in doubt, purge everything
status: Accepted
approval_date: 2026-12-22
---

# When in doubt, purge everything

## Context

### Problem

A selective purge is only correct when the set of changed URLs is complete. A URL that is left out stays stale at the edge until its TTL runs out, and nothing reports it. A full purge that was not needed costs a cold cache.

### Current State

- The action keeps no state. It sees only what the current deploy left behind.
- `hugo deploy` logs can be cross-checked: the dry run lists the files, and the real deploy's summary must agree.
- A changed-file list cannot be checked against anything.

### Goals

1. Never report a selective purge while a URL it should have purged stays cached, outside the documented limits.
1. Turn a configuration mistake into a full purge or a failed step, never into a stale page.
1. Say why, so nobody has to read the source.

### Options Considered

**Option 1: purge everything on any doubt (chosen).**

- Summary: whatever cannot be established or mapped with certainty makes the plan `everything`.
- Pros: every mistake costs cache, not correctness.
- Cons: some runs purge more than they had to.

**Option 2: purge what is certain and warn about the rest.**

- Summary: skip the unclear files.
- Pros: the cache stays warm.
- Cons: leaves pages stale, and a warning on a green job is easy to miss.

**Option 3: fail the step on any doubt.**

- Summary: purge nothing and stop the job.
- Pros: loud.
- Cons: the deploy is already live, so the changed pages stay stale until a person acts.

## Decision

| Item | Description |
| --- | --- |
| Chosen Solution | Option 1 |
| Rationale | The two mistakes are not equal: a cold cache repairs itself, a stale page does not |
| Rejected Alternatives | Option 2: stale pages; option 3: stale until someone acts |
| Key Assumptions | A full purge of the zone is acceptable for a static site |
| Implementation Outline | `src/plan.ts` and the two readers return `everything` or `ok: false`; `src/run.ts` falls back after a failed selective purge or a crash |
| Approval | 2026-12-22 |

The rules:

- **The changed set.** Hugo logs that disagree, are missing a partner or hold a line the parser does not know among the dry run's file lines are rejected.
- **An empty changed-file list is not trusted.** It cannot be told apart from a step that failed to write one. Hugo logs that say `No changes required.` in both runs are evidence, so they purge nothing.
- **File names and options.** A name with no certain URL, or an input that is wrong, purges everything. A name is uncertain when Hugo and a URL parser encode one of its characters differently, because the edge can then hold two copies.
- **Server configuration files.** A changed `.htaccess`, `_headers`, `_redirects`, `web.config` or `staticwebapp.config.json` purges everything: it can change the response at any URL.
- **`dry-run` is the exception:** a value other than `true` or `false` fails the step, because the run may have been meant to call nothing.
- **Re-runs.** When `GITHUB_RUN_ATTEMPT` is above 1, or unclear, an empty or selective plan becomes `everything`: the deploy leaves the earlier attempt's files out of its list. The action decides this itself, so a workflow cannot forget it, and there is no input to turn it off. A new push after a failed purge is a first attempt, so the failed job must be re-run, or everything purged by hand, before the next deploy.
- **Failures.** A selective request that finally fails, or a crash, purges everything. If the full purge fails too, or a credential is missing, the step fails.
- **Warnings.** Every full purge the user did not ask for adds a warning that names the cause.

## Consequences

Positive Impacts:

- An unknown Hugo log format costs cache, not correctness.

Trade-Offs:

- A changed-file deploy that changed nothing purges everything.
- A re-run of a separate purge job purges everything although its logs are intact.

Risks & Mitigations:

- A site that falls back on every run gains nothing and may not notice → the warning and the job summary give the reason.

## References

- Design: [`docs/superpowers/specs/purge-or-keep-design.md`](../superpowers/specs/purge-or-keep-design.md)
- Related: [0002](0002-users-declare-query-string-handling.md)
