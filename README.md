# Purge or Keep

Purge what changed. Keep the rest. When in doubt, purge. Purge or Keep is a GitHub Action for static sites behind Cloudflare: it runs after your deploy and purges only the URLs of the files the deploy changed, so the rest of your site stays cached at the edge. When it cannot be sure what changed, or how to purge it, it purges the whole zone and says why. An unneeded full purge costs a cold cache, but a missed URL leaves a stale page until its TTL runs out. It reads `hugo deploy` logs, or a list of changed files from any other deploy tool.

> [!NOTE]
> Purge or Keep is on v0 while its trial runs. Inputs can still change between minor versions, and it is not on the GitHub Marketplace. `query-strings: varied`, which purges by prefix, has not yet been proven on a live zone. v1.0.0 waits for [the trial to pass](docs/build-code-release.md#5-releasing).

## Quick start

You need a site on a Cloudflare zone, a GitHub Actions workflow that deploys it, and the [GitHub CLI](https://cli.github.com/).

1. In the Cloudflare dashboard, go to **My Profile** → **API Tokens** → **Create Token** → **Create Custom Token**. Give the token one permission, **Zone** → **Cache Purge** → **Purge**, and under **Zone Resources** choose **Include** → **Specific zone** → your zone. Store it and the zone ID (on the zone's **Overview** page) as Actions secrets. Each command prompts for the value:

    ```bash
    gh secret set CLOUDFLARE_PURGE_TOKEN
    gh secret set CLOUDFLARE_ZONE_ID
    ```

1. Find your cache URL: the scheme and host Cloudflare caches your pages under, such as `https://example.com`. It is the address visitors use, unless a Worker fetches your pages from another host: then Cloudflare may cache them under that one. Every scheme and host you serve needs its own `base-urls` entry: `https://www.example.com` as well as `https://example.com` when both serve pages, and `http://example.com` when `http` is not redirected to `https`. To prove an entry, open a page twice, purge that one URL in the dashboard (**Caching** → **Configuration** → **Custom Purge**), and request it again: `cf-cache-status` reads `MISS`, or `EXPIRED` with Tiered Cache. Two setups are [not supported for selective purges](#what-it-cant-see) as they are: rules that rewrite paths, and a site below the host root.

1. Choose `query-strings`, `ignored` or `varied`, with the check in [Query strings](#query-strings).

1. Add the deploy step and the purge step from [Hugo](#hugo) or [Any other site](#any-other-site) to your workflow, with `dry-run: true` added under the purge step's `with:`. A dry run calls nothing and lists what it would purge in the job summary. Keep any purge step you already have while the dry run is on.

1. Push, read the job summary of a few deploys, then remove `dry-run: true` and your old purge step.

The examples name the action as `andrewconnell/purge-or-keep@<release-sha>`. Replace `<release-sha>` with the full commit SHA of a [release](https://github.com/andrewconnell/purge-or-keep/releases), and the comment with its version.

## Hugo

This needs a [`withdeploy` build of Hugo](https://gohugo.io/host-and-deploy/deploy-with-hugo-deploy/) and `deployment.targets` in your Hugo config. A real `hugo deploy` prints only counts, so the deploy step runs `--dryRun` immediately before each deploy and keeps both logs. The action takes the file list from the dry run and trusts it only when the real deploy's summary agrees.

```yaml
- name: Deploy
  id: deploy
  env:
    HUGO_LOGS: ${{ runner.temp }}/hugo-logs
    # add your storage provider's credentials here
  run: |
    set -euo pipefail
    mkdir -p "$HUGO_LOGS"
    deploy() {
      local target="$1" max_deletes="$2"
      hugo deploy --target "$target" --maxDeletes "$max_deletes" --dryRun \
        > "$HUGO_LOGS/$target.dryrun.log" 2>&1 \
        || echo "::warning::hugo deploy --dryRun failed for $target; everything will be purged"
      cat "$HUGO_LOGS/$target.dryrun.log"
      hugo deploy --target "$target" --maxDeletes "$max_deletes" 2>&1 \
        | tee "$HUGO_LOGS/$target.deploy.log"
    }
    deploy production 256

- name: Purge Cloudflare
  if: always() && steps.deploy.outcome != 'skipped'
  uses: andrewconnell/purge-or-keep@<release-sha> # v0.1.0
  with:
    zone-id: ${{ secrets.CLOUDFLARE_ZONE_ID }}
    api-token: ${{ secrets.CLOUDFLARE_PURGE_TOKEN }}
    base-urls: https://example.com
    hugo-logs: ${{ runner.temp }}/hugo-logs
    # `varied` is safe either way; see "Query strings" in the README
    query-strings: varied
```

In `deploy production 256`, `production` is the target name and `256` is `--maxDeletes`, Hugo's default. When a deploy would delete more files than that, Hugo deletes none, and the action does not purge the files that stayed. `-1` removes the limit.

Both of these keep the purge safe, so copy both:

- `if: always() && steps.deploy.outcome != 'skipped'` runs the purge whenever the deploy step started, not only when it succeeded. A deploy that uploads some files and then fails must still purge, because the next deploy finds those files up to date and leaves them out.
- `concurrency` with `cancel-in-progress: false`, at the top of the full workflow, stops two deploys from running at once.

Full workflow: [`examples/hugo.yml`](examples/hugo.yml).

### Two targets and a separate purge job

Call `deploy` once for each target. The action reads every `<target>.dryrun.log` and `<target>.deploy.log` pair in the folder, and purges every changed path under every entry in `base-urls`.

To purge from another job, pass the logs as an artifact. The deploy job says that the deploy started through a job output, so the purge job runs after a failed deploy too. Without the artifact, the purge job purges everything.

```yaml
deploy:
  runs-on: ubuntu-latest
  outputs:
    deploy-started: ${{ steps.started.outputs.deploy-started }}
    hugo-logs: ${{ steps.started.outputs.hugo-logs }}
  steps:
    # checkout, install Hugo and build here

    - name: Mark the deploy as started
      id: started
      run: |
        echo "deploy-started=true" >> "$GITHUB_OUTPUT"
        echo "hugo-logs=hugo-logs-$GITHUB_RUN_ATTEMPT" >> "$GITHUB_OUTPUT"

    - name: Deploy
      id: deploy
      env:
        HUGO_LOGS: ${{ runner.temp }}/hugo-logs
        # add your storage provider's credentials here
      run: |
        set -euo pipefail
        mkdir -p "$HUGO_LOGS"
        deploy() {
          local target="$1" max_deletes="$2"
          hugo deploy --target "$target" --maxDeletes "$max_deletes" --dryRun \
            > "$HUGO_LOGS/$target.dryrun.log" 2>&1 \
            || echo "::warning::hugo deploy --dryRun failed for $target; everything will be purged"
          cat "$HUGO_LOGS/$target.dryrun.log"
          hugo deploy --target "$target" --maxDeletes "$max_deletes" 2>&1 \
            | tee "$HUGO_LOGS/$target.deploy.log"
        }
        deploy site 256
        deploy media 256

    - name: Keep the deploy logs
      if: always() && steps.deploy.outcome != 'skipped'
      uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
      with:
        name: ${{ steps.started.outputs.hugo-logs }}
        path: ${{ runner.temp }}/hugo-logs

purge:
  needs: deploy
  if: always() && needs.deploy.outputs.deploy-started == 'true'
  runs-on: ubuntu-latest
  steps:
    # with no logs the purge still runs, and purges everything
    - name: Fetch the deploy logs
      continue-on-error: true
      uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2
      with:
        name: ${{ needs.deploy.outputs.hugo-logs }}
        path: ${{ runner.temp }}/hugo-logs

    - name: Purge Cloudflare
      uses: andrewconnell/purge-or-keep@<release-sha> # v0.1.0
      with:
        zone-id: ${{ secrets.CLOUDFLARE_ZONE_ID }}
        api-token: ${{ secrets.CLOUDFLARE_PURGE_TOKEN }}
        # every changed path is purged under each of these
        base-urls: https://example.com,https://media.example.com
        hugo-logs: ${{ runner.temp }}/hugo-logs
        # `varied` is safe either way; see "Query strings" in the README
        query-strings: varied
```

Full workflow: [`examples/hugo-two-jobs.yml`](examples/hugo-two-jobs.yml).

## Any other site

Give `changed-files` a file that lists every changed **and deleted** path, one per line, relative to the host root:

```text
blog/index.html
blog/my new page.html
old/index.html
```

The action cannot check this list. The promise is only as good as the list: a path you leave out stays cached.

A site served below the host root, such as `https://example.com/docs/`, must list `docs/a/index.html`, not `a/index.html`. Without the prefix the action purges the wrong URLs and reports success. In the example below, use this `sed` command: `sed -E -e 's/^(send|del\.) //' -e 's|^\./||' -e 's|^|docs/|'`.

A missing or empty list purges everything, because an empty list looks the same as a step that failed to write one. A deploy that changed nothing therefore purges everything.

This example writes the list with `rsync`:

```yaml
- name: Deploy
  id: deploy
  env:
    SOURCE: public/
    DESTINATION: deploy@server.example.com:/var/www/example.com/
    CHANGED_FILES: ${{ runner.temp }}/changed-files.txt
  run: |
    set -euo pipefail
    # other rsyncs, such as the one macOS ships, leave deleted files
    # out of this output. The server needs GNU rsync too.
    if [[ "$(rsync --version)" != "rsync "* ]]; then
      echo "::error::this step needs GNU rsync"
      exit 1
    fi
    # --checksum, and no --times: a fresh build has new timestamps
    # on files whose content did not change. -L sends what a symlink
    # points to, so every path the server serves is compared.
    rsync -rLz --checksum --delete --8-bit-output --out-format='%o %n' \
      "$SOURCE" "$DESTINATION" \
      | sed -E 's/^(send|del\.) //' > "$CHANGED_FILES"
    cat "$CHANGED_FILES"

- name: Purge Cloudflare
  if: always() && steps.deploy.outcome != 'skipped'
  uses: andrewconnell/purge-or-keep@<release-sha> # v0.1.0
  with:
    zone-id: ${{ secrets.CLOUDFLARE_ZONE_ID }}
    api-token: ${{ secrets.CLOUDFLARE_PURGE_TOKEN }}
    base-urls: https://example.com
    changed-files: ${{ runner.temp }}/changed-files.txt
    # `varied` is safe either way; see "Query strings" in the README
    query-strings: varied
    # a deploy that did not finish leaves a list nothing can vouch for
    purge-everything: ${{ steps.deploy.outcome != 'success' }}
```

- Both ends need GNU rsync, as GitHub's Ubuntu runners have. In a push, the server does the deletions. The rsync that macOS ships leaves deleted files out of `--out-format`, so the step refuses to run with it on the runner. It cannot check the server.
- `-L` sends the file or folder that a symlink points to, and the server gets a copy, not a link. A repointed link, or a change behind a link, is then listed under every path that serves it. With `-l`, rsync lists only the link.
- A broken link makes rsync exit with an error. It still sends the other files, but deletes nothing from the server. The deploy step fails, and the purge step purges everything.
- `--checksum` without `--times` compares content. A fresh build has new timestamps on unchanged files.
- `--out-format='%o %n'` writes one `send <path>` or `del. <path>` line for each change, and `sed` removes the first word.
- `purge-everything` is `true` when the deploy step did not succeed, because a partial list cannot be trusted.

Full workflow: [`examples/changed-files.yml`](examples/changed-files.yml). It sets `concurrency` with `cancel-in-progress: false`. Keep that, because two deploys at once would each see only part of what changed.

## Query strings

By default, Cloudflare's cache key includes the query string, so `/about/` and `/about/?ref=news` are two cached copies. Purging the first leaves the second stale. `query-strings` tells the action which case your zone is in. It has no default, and without it every run purges everything.

| Value | Your edge | The action purges |
| --- | --- | --- |
| `ignored` | Keeps one copy for each path | By URL |
| `varied` | Keeps a copy for each query string | By URL, and by [prefix](https://developers.cloudflare.com/cache/how-to/purge-cache/purge_by_prefix/) |

To check your zone, request a page that Cloudflare caches twice with one random value, then once with a different value:

```bash
url=https://example.com/about/
x=$RANDOM$RANDOM
for q in "$x" "$x" "${x}0"; do
  curl -s -o /dev/null -D - "$url?x=$q" | grep -i '^cf-cache-status'
done
```

| Second request | Third request | Meaning |
| --- | --- | --- |
| `HIT` | `MISS` | `varied` |
| `HIT` | `HIT` | `ignored` |
| Any other combination, such as `HIT` then `EXPIRED` | | No answer. Run it again, or pick a page Cloudflare caches. `DYNAMIC` means it does not cache that page. |

If your Cache Rules keep some query parameters in the cache key and drop others, use `varied`.

If your origin serves the same content whatever the query string is, ignore query strings at the edge: in a [Cache Rule](https://developers.cloudflare.com/cache/how-to/cache-rules/), set **Cache key** → **Query string** → **Ignore query string**. Then use `ignored`.

With `varied`:

- A deploy that changes the home page purges everything, because its prefix is the whole host.
- A prefix also purges everything below that path. That costs cache, and leaves nothing stale.

The examples use `varied`, which is safe on either kind of zone. `ignored` on a zone that varies leaves stale copies, so set it only after the check.

## Inputs

| Input | Default | Meaning |
| --- | --- | --- |
| `zone-id` | required | Zone to purge. Not needed with `dry-run`. |
| `api-token` | required | Token with only **Zone** → **Cache Purge**. Not needed with `dry-run`. |
| `base-urls` | required | Scheme and host of each cache key, newline- or comma-separated. List every scheme and host you serve: www and apex, and `http` when it is not redirected. No wildcards. |
| `hugo-logs` | empty | Folder of `<target>.dryrun.log` and `<target>.deploy.log` pairs. Set exactly one of `hugo-logs` and `changed-files`. |
| `changed-files` | empty | File listing the changed and deleted paths, one per line, relative to the host root. |
| `query-strings` | empty | `ignored` or `varied`. See [Query strings](#query-strings). |
| `index-document` | `index.html` | File a directory URL serves. Empty disables directory forms. |
| `max-urls` | `1500` | Above this many URLs and prefixes, purge everything. |
| `batch-size` | `100` | URLs per request, 500 at most, which needs Enterprise. Prefix requests never exceed 100. |
| `purge-everything` | `false` | `true` skips planning and purges everything. |
| `dry-run` | `false` | `true` plans and reports without calling Cloudflare. |

A changed `a/index.html` purges `/a/`, `/a/index.html` and `/a`. A changed `about.html` purges `/about.html` and `/about`. A name with letters outside ASCII, or with `<`, `>`, `^`, `{` or `}`, purges each of its URLs twice, as `%C3%A9` and as `%c3%a9`, because Hugo writes links both ways.

## Outputs

| Output | Value |
| --- | --- |
| `mode` | The plan: `urls`, `everything` or `none`. |
| `outcome` | `purged-urls`, `purged-everything`, `nothing-to-purge`, `dry-run` or `failed`. |
| `url-count` | URLs in the selective plan, `0` unless `mode` is `urls`. |
| `reason` | Why the plan is what it is, and why a selective purge fell back. |

The job summary shows the outcome, the reason, and the URLs and prefixes.

## When it purges everything

Everything means the whole zone, every hostname on it. Each full purge that you did not ask for adds a warning to the run that names the cause.

| Cause | Detail |
| --- | --- |
| You asked | `purge-everything` is `true`. |
| A re-run | The workflow run is on its second attempt or later (`GITHUB_RUN_ATTEMPT`). The deploy finds the earlier attempt's files up to date and does not list them. |
| A bad input | Neither or both of `hugo-logs` and `changed-files`. `query-strings` unset or unknown. A `base-urls` entry that is missing, is not `http` or `https`, has a path (for a subpath, see [What it can't see](#what-it-cant-see)), has a `*` or a user name in it, has a host that ends in a dot, or contains the token. A bad `index-document`, `max-urls`, `batch-size` or `purge-everything`. |
| Hugo logs it cannot trust | A missing folder or log. A changed deploy without `Success!`, or with errors. A dry run and a deploy that disagree. A dry-run line it does not recognize, such as the rest of a deleted file's name that holds a newline. |
| A list it cannot use | `changed-files` is missing, empty or not UTF-8. |
| A server configuration file changed | `.htaccess`, `_headers`, `_redirects`, `web.config` or `staticwebapp.config.json`, in any folder. It can change the response at URLs whose own files did not change. |
| A file name with no certain URL | It holds `%`, `?`, `#`, `\` or a control character, or one of <code>! ' ( ) * [ ] &#124;</code>, which Hugo percent-encodes in some links and browsers do not, so the edge can hold two copies. Or it starts or ends with whitespace, starts with `/`, or has an empty, `.` or `..` segment. |
| `varied` limits | The home page changed, or a path is deeper than a prefix purge allows (31 separators). |
| Too much changed | More URLs and prefixes than `max-urls`. |
| A selective purge failed | A request still fails after retries of `429`, `5xx` and network errors. |
| The action crashed | Any unexpected error, outside a dry run. |

In a dry run, the action reports that it would purge everything, and calls nothing.

The step fails in these cases, so your cache can still hold stale pages:

- the full purge fails
- `zone-id` or `api-token` is missing, outside a dry run
- `dry-run` is not `true` or `false`
- the action crashes during a dry run

## What it can't see

The action reads file names and your inputs. It does not read your zone's settings. These cases can leave stale content:

- **Cache keys and rules.** Cache Rules that match only `GET`, and custom cache keys that use headers, cookies or device type, can keep copies that a purge by URL does not reach.
- **Request headers in the default cache key.** [Cloudflare's default key](https://developers.cloudflare.com/cache/how-to/cache-keys/) includes `Origin`, method override headers such as `x-method-override`, and forwarding headers such as `x-forwarded-host`. A purge by URL sends none of them, so it does not reach copies cached for requests that had one, such as cross-origin requests for a font. A [purge by prefix](https://developers.cloudflare.com/cache/how-to/purge-cache/purge_by_prefix/) is one of the options [Cloudflare lists](https://developers.cloudflare.com/cache/how-to/cache-rules/#cache-rules-and-cache-keys) for resources that a single-file purge in the dashboard cannot clear, and it says that custom cache keys do not affect it. The action purges by prefix only with `varied`.
- **Transform Rules and Workers that rewrite paths.** A [purge by URL](https://developers.cloudflare.com/cache/how-to/purge-cache/purge-by-single-file/) needs the URL visitors request, and a [purge by prefix](https://developers.cloudflare.com/cache/how-to/purge-cache/purge_by_prefix/) needs the URL after the rewrite. The action derives one path from each file, so selective purges are not supported on such a zone. Set `purge-everything: true`.
- **Workers that change the host.** `base-urls` must be the URL Cloudflare caches under. Prove it on one page: purge it, then look for a `MISS`, or `EXPIRED` with Tiered Cache.
- **A site below the host root.** The action has no path option. With `changed-files`, start each line with the subpath, such as `docs/a/index.html`. With `hugo-logs`, set `purge-everything: true`. Otherwise the action purges the wrong URLs and reports success.
- **A changed `404.html`.** The edge may have cached it under any missing URL.
- **`/a/index` without the extension.** A changed `a/index.html` does not purge it. If your host serves that form, use `varied`, whose prefix for `/a` covers it.
- **Case-insensitive origins.** `/About/` and `/about/` are two cached copies, and only the deployed file's case is purged.
- **A cancelled run or a lost runner.** It can end between the deploy and the purge. Purge everything by hand.
- **Browser caches.** No edge purge reaches them.

## Recovering from a failed purge

A failed purge fails the job. The action keeps no state, so the next deploy does not purge what this one missed. A new push is a first attempt, so do this before the next deploy:

1. Read the error in the job summary and fix the cause, such as an expired token.
1. Purge everything by hand (**Caching** → **Configuration** → **Purge Everything**), and stop here, in either of these cases:
    - A newer deploy has already run. A re-run deploys the old commit, and rolls your site back.
    - The fix is in the workflow file, such as a corrected input. A re-run uses the old file.
1. Otherwise, re-run the failed job. The action purges everything on a re-run.

A re-run of a separate purge job also purges everything, although its logs are intact. That costs only a cold cache.

## How it was built

Agents built Purge or Keep from a written design. The record is public: the [design](docs/superpowers/specs/purge-or-keep-design.md), the [architecture decision records](docs/adrs/README.md) and [`CLAUDE.md`](CLAUDE.md). See also [Contributing](CONTRIBUTING.md) and the [security policy](SECURITY.md).

## Companion project

[Zonekeeper](https://github.com/andrewconnell/zonekeeper) is cautious DNS-as-code for Cloudflare: it cannot change a record you have not handed it.

## License

[MIT](LICENSE)
