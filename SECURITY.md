# Security policy

## Supported versions

Only the latest release receives security fixes.

## Reporting a vulnerability

Report vulnerabilities privately through GitHub's private vulnerability reporting: open the repository's Security tab, choose **Report a vulnerability**, and describe the issue. Do not open a public issue or pull request for a vulnerability.

Include what you found, the version or commit, steps to reproduce, and the impact you see. Expect an acknowledgment within a few days. Fixes ship as a normal release, and the advisory credits the reporter unless you ask otherwise.

## Scope

Purge or Keep runs in the user's own GitHub Actions with the user's own Cloudflare token. Reports about the code in this repository are in scope: the action, its committed bundle and this repo's CI workflows. Of particular interest is anything that exposes the API token, or makes the action report a selective purge while a URL it should have purged stays cached.

Never include real tokens, Cloudflare zone or account ids, origin hostnames or deploy logs in a report.
