# ADR Index & Summary

> **Purpose**: Quick reference for locating Architecture Decision Records without reading every document.

Architecture decisions for Purge or Keep. Use the [template](0000-adr-template.md) for new records. Name files `####-description.md`, all lowercase, dashes between words. Next number is the highest existing plus one.

---

## Purge behavior

| ADR | Title | Status | Keywords |
| --- | --- | --- | --- |
| [0001](0001-when-in-doubt-purge-everything.md) | When in doubt, purge everything | Accepted | fail-safe, full purge, empty list, warnings |
| [0002](0002-users-declare-query-string-handling.md) | Users declare how their edge handles query strings | Accepted | `query-strings`, `ignored`, `varied`, prefix purge |

## Build & release

| ADR | Title | Status | Keywords |
| --- | --- | --- | --- |
| [0003](0003-one-release-unit-with-v-tags.md) | One release unit, tagged `vX.Y.Z` | Accepted | release-please, major tag, `bump-minor-pre-major`, Marketplace |
| [0006](0006-tests-gate-prs.md) | Tests gate every pull request | Accepted | `test-scripts.yml`, `test-package.yml`, coverage, `package-tests`, required checks |

## Product site

| ADR | Title | Status | Keywords |
| --- | --- | --- | --- |
| [0009](0009-the-site-uses-the-shared-consent-script.md) | The product site uses andrewconnell.com's shared consent script | Accepted | cookie banner, on until a no, `consent.js`, GA4, Clarity, App Insights, repository variables, `SITE_ANALYTICS`, forks |
| [0010](0010-response-headers-come-from-a-shared-worker.md) | The product site's response headers come from a shared Worker | Accepted | GitHub Pages, Cloudflare, content policy, nonce, markdown on request, `Accept`, rollback, certificate |

## Conventions

| ADR | Title | Status | Keywords |
| --- | --- | --- | --- |
| [0004](0004-superpowers-plans-never-reach-main.md) | Superpowers plans never reach `main` | Accepted | plans, specs, `/squash-merge`, link the PR |
| [0005](0005-repository-code-is-typescript-only.md) | Repository code is TypeScript only | Accepted | `.mts`, Node type stripping, `dist/index.js`, `erasableSyntaxOnly`, `typescript-only.mts` guard |

## Security

| ADR | Title | Status | Keywords |
| --- | --- | --- | --- |
| [0007](0007-least-privilege-workflows-and-zizmor.md) | Workflows get least privilege per job, and zizmor gates every change | Accepted | `permissions`, `persist-credentials`, `env:` indirection, zizmor, App token scopes |
| [0008](0008-workflow-dependencies-are-locked-in-actions-lock.md) | Workflow dependencies are locked in `actions.lock`, beside the SHA pins | Accepted | `actions.lock`, `gh actions-lock`, `--no-narrow`, `lock-local-deps`, SHA pins |

---

## References

- Design: [`docs/superpowers/specs/purge-or-keep-design.md`](../superpowers/specs/purge-or-keep-design.md)
- Release process: [`docs/build-code-release.md`](../build-code-release.md)
- ADR rules: [`.claude/rules/ADR.md`](../../.claude/rules/ADR.md)
