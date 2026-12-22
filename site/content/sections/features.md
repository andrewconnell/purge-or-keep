---
title: Built to never leave a stale page quietly
navLabel: Features
intro: An unneeded full purge costs a cold cache. A missed URL leaves a stale page. When it can't be sure, it picks the first mistake.
---

## Purges everything when unsure {icon=shield}

A log it doesn't recognize or a purge request that fails means a full purge. If that fails too, the job fails.

## Checks Hugo's own log {icon=radar}

It takes the file list from a dry run, and trusts it only when the real deploy's counts agree.

## Works with other deploy tools {icon=layers}

Give it a list of changed and deleted paths. It can't check that list, so the purge is only as good as the list.

## Knows about query strings {icon=bolt}

Cloudflare can keep a copy of a page for each query string. Say which case you have, and it purges those copies too. That part has not yet been proven on a live zone.

## Tells you why {icon=book}

Every run reports its plan and its reason, and a full purge you didn't ask for adds a warning.

## One narrow token {icon=lock}

The token needs one permission, Cache Purge, on one zone. A dry run needs no token.
