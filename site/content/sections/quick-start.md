---
title: Quick start
intro: You need a site on a Cloudflare zone, a GitHub Actions workflow that deploys it, and the GitHub CLI. The dry run purges nothing.
docsLink:
  label: Read the full docs
  href: "{{repo}}#readme"
---

1. In Cloudflare, create a custom API token with one permission, **Zone → Cache Purge → Purge**, limited to your zone. Store it and the zone ID as secrets. Each command prompts for the value.

    ```bash
    gh secret set CLOUDFLARE_PURGE_TOKEN
    gh secret set CLOUDFLARE_ZONE_ID
    ```

1. Check whether your edge keeps a copy for each query string. If the second and third results are `HIT` then `MISS`, use `varied`. If they are `HIT` then `HIT`, use `ignored`.

    ```bash
    url=https://example.com/about/
    x=$RANDOM$RANDOM
    for q in "$x" "$x" "${x}0"; do
      curl -s -o /dev/null -D - "$url?x=$q" | grep -i '^cf-cache-status'
    done
    ```

1. Make your deploy step save its record: copy the deploy step for [Hugo]({{repo}}#hugo) or for [any other site]({{repo}}#any-other-site). Without that record, every run purges everything.

1. Add the purge step after it. This one reads Hugo's logs, and `dry-run` makes it report without purging.

    ```yaml
    - name: Purge Cloudflare
      if: always() && steps.deploy.outcome != 'skipped'
      uses: andrewconnell/purge-or-keep@{{version}}
      with:
        zone-id: ${{ secrets.CLOUDFLARE_ZONE_ID }}
        api-token: ${{ secrets.CLOUDFLARE_PURGE_TOKEN }}
        base-urls: https://example.com
        hugo-logs: ${{ runner.temp }}/hugo-logs
        query-strings: varied
        dry-run: true
    ```

1. Push, and read the job summary of a few deploys. Then remove `dry-run: true` and your old purge step, and pin the action to the release's commit SHA.
