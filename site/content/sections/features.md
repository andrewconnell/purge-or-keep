---
title: Built to not break your mail
navLabel: Features
intro: Zonekeeper starts with every record protected and changes only what you hand it.
---

## Managed, protected or undeclared {icon=layers}

Every record is managed, protected, undeclared or Cloudflare-owned, and Zonekeeper only ever writes managed records.

## No deletion by omission {icon=shield}

Removing a line deletes nothing. A record goes away only when its declaration says `state: absent`.

## Apply what you reviewed {icon=merge}

The merge applies the plan from the pull request comment. A fingerprint check stops any other plan.

## Drift becomes an issue {icon=radar}

A daily run keeps one open issue per zone that differs from its file, and closes it when the zone is clean.

## Start from your live zone {icon=download}

`init` imports the existing zone with every record protected, so day one matches what Cloudflare serves.

## One package, CLI and Action {icon=terminal}

Run it on your machine or in GitHub Actions. Both ship in the same npm package.
