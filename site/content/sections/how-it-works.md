---
title: From deploy to purge, one file at a time
navLabel: How it works
intro: Build your site with Hugo, Astro, Eleventy, Jekyll or whatever you use. Purge or Keep runs after your deploy and reads what the deploy left behind.
---

## Deploy and keep the record

Your deploy step saves a list of the files it changed and deleted. With `hugo deploy`, its logs are enough.

## Turn files into URLs

A changed `about/index.html` becomes `/about/`, `/about/index.html` and `/about`.

## Purge those URLs

If the record is missing, unclear or too long, it purges the whole zone instead.

## Read what happened

The job summary lists what was purged, and why.
