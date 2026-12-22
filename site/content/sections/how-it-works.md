---
title: From YAML to live DNS, through review
navLabel: How it works
intro: Every change to your zone goes through the same pull request flow you already use for code.
---

## Describe the zone

Write your records in `zones/example.com.yaml`, next to the rest of your repo.

## Open a pull request

The GitHub Action comments the exact plan: what it will create, update and delete.

## Merge to apply

The Action applies only the plan you reviewed, and writes nothing if the plan changed.

## Catch drift

A daily run opens an issue when the live zone no longer matches the file.
