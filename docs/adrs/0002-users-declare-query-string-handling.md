---
number: "0002"
title: Users declare how their edge handles query strings
status: Accepted
approval_date: 2026-12-22
---

# Users declare how their edge handles query strings

## Context

### Problem

Cloudflare's default cache key includes the query string, so `/about/` and `/about/?utm_source=x` are separate entries. A purge of the first URL leaves the second stale. Cache Rules and Workers can change that, and the action cannot see either.

### Current State

- Purge by URL clears one cache key.
- Purge by prefix clears a path, its query-string variants and everything below it.
- The action holds a token that can only purge, so it cannot read the zone's settings.

### Goals

1. No stale query-string copies.
1. A selective purge for zones that ignore query strings.

### Constraints & Considerations

- The token stays limited to Cache Purge.
- Prefix purges share a rate limit with the full purge.

### Options Considered

**Option 1: a `query-strings` input with no default (chosen).**

- Summary: `ignored` purges by URL; `varied` purges by URL and by prefix; unset purges everything.
- Pros: the choice is visible in the workflow, and nothing is assumed.
- Cons: one more thing to check before the action is useful.

**Option 2: default to `ignored`.**

- Summary: assume the edge keeps one copy for each path.
- Pros: works at once.
- Cons: stale copies, silently, on a zone with the default cache key.

**Option 3: default to `varied`.**

- Summary: always purge by prefix too.
- Pros: safe.
- Cons: every change to the home page becomes a full purge, and the user never learns that ignoring query strings would avoid it.

**Option 4: probe the edge.**

- Summary: request a page with test query strings and read `cf-cache-status`.
- Pros: no input.
- Cons: depends on the data center and the page, and can answer wrong with confidence.

## Decision

| Item | Description |
| --- | --- |
| Chosen Solution | Option 1 |
| Rationale | No default is both safe and useful, so the action asks instead of guessing |
| Rejected Alternatives | Option 2: unsafe; option 3: rarely selective, and silent about why; option 4: unreliable |
| Key Assumptions | A user can run a three-request check once |
| Implementation Outline | `planPurge` in `src/plan.ts`; the check in the README's *Query strings* section; the warning links to it |
| Approval | 2026-12-22 |

## Consequences

Positive Impacts:

- A first run without the input is safe and says what to set.

Trade-Offs:

- A wrong `ignored` still leaves stale copies. The action cannot detect it.

Risks & Mitigations:

- People copy an example without reading it → the examples set `varied`, which is safe on either kind of zone.

Follow-Up Actions:

- The manual proof before v1.0.0 covers `varied` against the real API.

## References

- Design: [`docs/superpowers/specs/purge-or-keep-design.md`](../superpowers/specs/purge-or-keep-design.md), *Query strings*
- [`README.md`](../../README.md#query-strings)
- Related: [0001](0001-when-in-doubt-purge-everything.md)
