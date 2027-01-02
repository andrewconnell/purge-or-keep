---
title: Frequently asked questions
navLabel: FAQ
---

## Why not purge the whole Cloudflare cache after every deploy?

You can, and it leaves nothing stale at the edge, but every page then starts with a cold cache. Purge or Keep purges only the URLs of the files that the deploy changed, so the rest of your site stays cached.

## What happens when Purge or Keep can't tell what changed?

It purges the whole zone and says why in the job summary. That covers a missing or empty record of the deploy, Hugo logs that disagree, a re-run, and more changes than `max-urls`. An unneeded full purge costs a cold cache, but a missed URL leaves a stale page.

## Does Purge or Keep work with static site generators other than Hugo?

Yes. Any deploy tool works if your deploy step can write a list of every changed and deleted file, one path per line. Hugo needs no list, because the action reads the logs of `hugo deploy`. The action can't check a list, so a path you leave out stays cached.

## Which Cloudflare API token does the action need?

A custom token with one permission, **Zone → Cache Purge → Purge**, limited to your zone. A dry run needs no token, because it calls nothing.

## Can I try it without purging anything?

Yes. With `dry-run: true`, the job summary lists what the action would purge, and nothing is sent to Cloudflare. Keep your current purge step until you have read the summaries of a few deploys.

## Can a page still be stale after a purge?

Yes, in some setups. The action reads file names, not your zone's settings, so it can't see custom cache keys, or Workers and rules that rewrite paths. No edge purge reaches a visitor's browser cache either. Check [what it can't see]({{repo}}#what-it-cant-see) before you rely on it.
