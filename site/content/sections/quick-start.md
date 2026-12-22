---
title: Quick start
intro: You need a repo you admin, a Cloudflare zone, the GitHub CLI and Node.js 22.18 or later. Nothing in these steps can change the zone.
docsLink:
  label: Read the full docs
  href: "{{repo}}#readme"
---

1. In Cloudflare, create two custom API tokens limited to your zone: one with **DNS Read**, one with **DNS Edit**.

1. In the root of your repo, paste the read token at the prompt and run `init`. It writes the zone file with every record protected, and the workflow.

    ```bash
    printf 'Cloudflare read token: '; read -rs ZONEKEEPER_DEFAULT_READ; echo; export ZONEKEEPER_DEFAULT_READ
    npx @andrewconnell/zonekeeper init example.com
    ```

1. Store the edit token in a `zonekeeper-apply` environment that only `main` can use, and the read token as a repository secret.

    ```bash
    gh api -X PUT 'repos/{owner}/{repo}/environments/zonekeeper-apply' -F 'deployment_branch_policy[protected_branches]=false' -F 'deployment_branch_policy[custom_branch_policies]=true'
    gh api -X POST 'repos/{owner}/{repo}/environments/zonekeeper-apply/deployment-branch-policies' -f name=main
    gh secret set ZONEKEEPER_DEFAULT_EDIT --env zonekeeper-apply
    gh secret set ZONEKEEPER_DEFAULT_READ
    ```

1. Commit both files on a branch and open a pull request. The plan reads **No managed changes**, so merging writes nothing.

    ```bash
    git switch -c zonekeeper
    git add zones .github/workflows/zonekeeper.yml
    git commit -m "Track example.com DNS with Zonekeeper"
    git push -u origin zonekeeper
    gh pr create --fill
    ```

1. Hand records over a few at a time, then change a managed record in a pull request and merge to apply it.

    ```bash
    npx @andrewconnell/zonekeeper promote example.com --name www --type CNAME
    ```
