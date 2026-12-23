# Proof against the live Cloudflare API

CI holds no Cloudflare token, so the tests never purge a real zone. This page records one run that did. It covers `changed-files` and both values of `query-strings`.

- **Date:** 2026-12-22
- **Version:** v0.1.0, `4ace8c9f8851fb60d2d372006ee0cc3f1426e5d2`, run as a published action on a GitHub-hosted runner
- **Zone:** a low-traffic zone on the Free plan that keeps a cached copy for each query string. Its hosts are written here as `example.com` names.

## Method

Each case used one changed file and one control file that did not change.

1. Request the file, the file with `?a=1`, the file with `?a=2`, and the control, until `cf-cache-status` is `HIT` for all four, three reads in a row.
1. Run the action with a changed-file list that names only the file.
1. Wait five seconds, then request all four once more.

All the requests in a case went over one HTTP/2 connection that stayed open through the purge. Each Cloudflare location has its own cache, and a new connection can reach a different one. An earlier attempt with separate connections was discarded for that reason: its last read came from a location that had never cached the control. The `cf-ray` header showed the same location on every request that is counted here.

## Results

Every URL was a `HIT` before its purge. In all three cases the action reported `mode: urls` and `outcome: purged-urls`, so none of them fell back to a full purge.

| Case | `query-strings` | File | `?a=1` | `?a=2` | Control |
| --- | --- | --- | --- | --- | --- |
| `static.example.com`, cached under the host visitors use | `ignored` | `MISS` | `HIT` | `HIT` | `HIT` |
| `static.example.com` | `varied` | `MISS` | `MISS` | `MISS` | `HIT` |
| `www.example.com`, where a Worker fetches from another host | `varied` | `MISS` | `MISS` | `MISS` | `HIT` |

- **`varied` clears the query-string copies**, and leaves an unrelated file cached.
- **`ignored` does not clear them** on a zone that varies by query string. They stay stale, as the [README](../README.md#query-strings) warns.
- **A Worker that changes the host** worked for both kinds of purge with `base-urls` set to the host the Worker fetches from, not the one visitors use. The path was the same on both. This is one setup, so prove your own as the README describes.

## Not covered

- A folder page, such as `about/index.html`, whose several URLs are purged together. The unit tests cover how a file maps to its URLs.
- Zones on other plans, and Tiered Cache settings other than this zone's.
