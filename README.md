# ci

Shared CI for my apps. Every app repo calls one reusable workflow, [`app.yml`](.github/workflows/app.yml):

- **Gate** (PRs and pushes): one job runs `bun run ci` with fixed seeds.
- **Deploy** (pushes to `main` only, after a green gate): `migrate:remote` if the script exists, then `deploy:dist` deploys the `dist/` the gate built and tested, then the `/health` smoke check.
- **Nightly:** `bun run nightly` explores with fresh seeds (tear properties at 1,000 cases, plus a time-boxed model run). It also checks the deploy token is still valid.

This repo is public and holds no secrets. Callers pass their own secrets explicitly.

## Caller snippet

Put this in `.github/workflows/ci.yml` in the app repo:

```yaml
name: CI

on:
  pull_request:
    paths-ignore: ['**/*.md', 'docs/**']
  push:
    branches: [main]
    paths-ignore: ['**/*.md', 'docs/**']
  schedule:
    - cron: '23 7 * * *' # nightly deep tear run; stagger the minute per repo
  workflow_dispatch:

concurrency:
  group: ci-${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}

permissions:
  contents: read

jobs:
  app:
    uses: blazewalker59/ci/.github/workflows/app.yml@<COMMIT_SHA> # main @ YYYY-MM-DD
    with:
      mode: ${{ github.event_name == 'schedule' && 'nightly' || 'gate' }}
      deploy: true
      health-url: https://<app-domain>/health
      environment: production # '' for private repos on the free plan
    secrets:
      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
      CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
```

- Pin by **commit SHA**, never by branch or tag. This repo has no tags, and a mutable ref would break all nine callers at once.
- Don't use `secrets: inherit`. Only the deploy job and the nightly token check see the Cloudflare secrets.
- Public repos keep the secrets in a `production` environment. Private repos on the free plan can't use environments: pass `environment: ''`, which means no environment (this repo's self-test checks that), and keep the secrets as repo secrets.

## Inputs

| Input | Type | Default | Meaning |
|---|---|---|---|
| `mode` | string | `gate` | `gate` runs the CI job and, on main, deploys. `nightly` runs the deep tear run. |
| `deploy` | boolean | `false` | Deploy `dist/` after a green gate on a push to `main`. In nightly mode it also runs `wrangler whoami`. |
| `health-url` | string | `''` | URL polled with `curl --retry 5` after deploy. If empty, the workflow runs `bun run smoke` when that script exists, and warns when it doesn't. |
| `environment` | string | `production` | GitHub environment for the deploy job. `''` = none. |
| `working-directory` | string | `.` | Directory of the app's `package.json`. |
| `shards` | number | `1` | **Temporary, dreamteam only.** `2`–`4` runs `bun run ci:static` once, plus `bun run test -- --shard=i/n` per shard. Delete this input once nobody passes it. |
| `tear-time` | string | `10m` | Exported as `TEAR_TIME` to the `nightly` script. |
| `self-test` | boolean | `false` | Internal, for this repo's fixture only. Skips `wrangler whoami` and `migrate:remote`. |

Secrets: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Both are optional, and both are needed when `deploy: true`.

Fixed choices: `ubuntu-24.04` (bump deliberately, here only), `timeout-minutes` of 10 for the gate, 10 for deploy and 30 for nightly. Deploys go through a non-cancelling `deploy-<repo>` concurrency group.

## The script contract

The workflow calls only `ci`, `nightly`, `migrate:remote`, `deploy:dist` and `smoke`. Each repo's internals can differ, but these names can't. The repo also declares its toolchain:

- `package.json`: `"packageManager": "bun@1.4.5"`, which `setup-bun` reads.
- `.node-version`: `24`, which `setup-node` reads (vitest workers and `node:sqlite` run on Node).
- `bun.lock`, committed. CI runs `bun install --frozen-lockfile`.
- `"postinstall": "[ -n \"$CI\" ] || lefthook install --force"`, so the install does no extra work in CI.
- `.gitignore` gains `.tear-failures/`, `.tear-report.json`, `.ci.log` and `node_modules/.cache/`.
- `@anomaly/tear` at an exact version (`0.3.1`) in devDependencies.

| Script | Default |
|---|---|
| `fmt:check` | `prettier --check --cache --log-level warn .` (Prettier's default cache path, `node_modules/.cache/prettier/.prettier-cache`. Don't point `--cache-location` at `node_modules/.cache/prettier`, because a later `prettier --write --cache` then fails with `ENOTDIR`.) |
| `lint` | `eslint --cache --cache-location node_modules/.cache/eslint/ --cache-strategy content --max-warnings 0 .` |
| `typecheck` | `tsc --noEmit`, with `"incremental": true, "tsBuildInfoFile": "node_modules/.cache/tsbuildinfo"`. Must pass on a fresh checkout. |
| `test` | `vitest run` or `bun test src`: unit examples **and** tear properties. |
| `test:model` | `tear test src/__tests__/model/*.tear.ts --seeds 1..2 --runs 25` |
| `build` | `vite build`, which writes `dist/` |
| `ci` | `bun run fmt:check && bun run lint && bun run typecheck && bun run test && bun run test:model && bun run build` (cheapest checks first; repo extras such as `db:check` or `knip` go after `typecheck`) |
| `ci:static` | Only needed with `shards > 1`: `ci` without `test`. |
| `nightly` | `PBT_PROFILE=nightly bun run test && tear test src/__tests__/model/*.tear.ts --time ${TEAR_TIME:-10m} --runs 1000000 --schedule pct --keep-going --json --out .tear-report.json`. **`--runs` is required:** in tear 0.3.1, `--time` only stops new trials early, and without `--runs` the run ends after the default 50 trials. |
| `migrate:remote` | `wrangler d1 migrations apply <db> --remote --env production` (optional; skipped when absent) |
| `deploy:dist` | `wrangler deploy dist/server/index.js --config wrangler.jsonc --env production` or `wrangler deploy -c dist/server/wrangler.json`. Deploys the tested `dist/`, never rebuilds. |
| `smoke` | `bun scripts/smoke-health.ts` (optional when `health-url` is set) |
| `ship` | `bun run ci && bun run migrate:remote && bun run deploy:dist && bun run smoke` (local only) |

Gate runs set `PBT_SEED=1`, so a red PR is caused by its diff. Nightly runs set `PBT_PROFILE=nightly` and use fresh seeds.

## When a tear test fails

1. Open the failed run. The job summary has a **tear failures** section that lists every replay command found in the log and in `.tear-report.json`. For example:
   ```sh
   PBT_REPLAY=tpbt1_… bun test -t 'mergeIntervals is sorted, disjoint and covers exactly the input points$'
   tear test src/model/counter.tear.ts --test counter-no-lost-updates --replay tpbt1_…
   ```
2. Check out the commit, `cd` to the working directory, `bun install`, and run the line. It reproduces the same minimal counterexample, or the same shrunk steps, exactly. For model failures, add `--twice` to confirm determinism.
3. The run also has a `tear-failures` artifact (`tear-nightly` for nightly runs, `tear-failures-shard-N` for shards). It contains `.tear-failures/*.jsonl`, `.tear-report.json` and the full log, `.ci.log`. Copy `.tear-failures/` into your checkout and the property runner replays those saved cases first.
4. Fix the code, then pin the regression in the same PR:
   - property: `.example([...])` with the minimal counterexample.
   - model: `tear pin <file> <token>`, then `tear export --pins --runner vitest|bun`. Once a repo has pins, `ci` also runs `tear export --pins --check`.
5. A real bug you can't fix yet: `knownBug("name", { issue })` keeps CI green until it's fixed.

Nightly failures arrive as GitHub's normal failed-workflow email. Nothing opens issues automatically.

## Bumping the pin

1. Merge the change here. `self-test` and `actionlint` must be green on that commit.
2. Get the SHA: `gh api repos/blazewalker59/ci/commits/main --jq .sha`.
3. In each app repo, open a one-line PR that replaces the SHA in `uses: blazewalker59/ci/.github/workflows/app.yml@<sha>` and updates the date comment. Let its CI go green, then merge.

Dependabot runs **here only** (`github-actions`, weekly) and bumps the SHAs pinned inside `app.yml`. Re-verify a bump with `gh api repos/<owner>/<repo>/git/ref/tags/<tag>` (dereference annotated tags through `git/tags/<sha>`), and check that `action.yml` still says `using: node24`.

| Action | Version | SHA |
|---|---|---|
| actions/checkout | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| oven-sh/setup-bun | v2.2.0 | `0c5077e51419868618aeaa5fe8019c62421857d6` |
| actions/setup-node | v7.2.0 | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` |
| actions/cache | v6.1.0 | `55cc8345863c7cc4c66a329aec7e433d2d1c52a9` |
| actions/upload-artifact | v7.0.2 | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` |
| actions/download-artifact | v8.0.2 | `9000827ccba6bdab643e8b6fd33ac0654aef8333` |

All of them run on `node24`.

## Rust / native

There is no shared `rust.yml`. sportsline is the only Rust consumer, and its native lane is macOS-only with its own signing secrets, so it keeps an in-repo `native.yml` aligned with the same policy:

- Pinned SHAs: `dtolnay/rust-toolchain@d915a31d3cb64096b97269d1c7dd6373c82e7d31` (master, 2026-12-10; a composite action, so it has no Node runtime) and `Swatinem/rust-cache@d1527c8f67ef9af357290475d4af4b0fab8f12e0` (v2.9.3, an annotated tag, `node24`).
- `macos-15`.
- `PBT_SEED=1` on PRs.
- A separate `native-nightly.yml` with `PBT_PROFILE=nightly`.
- An upload of `native/.tear-failures/` on failure.

If a second Rust repo appears, move that lane here.

## This repo's own CI

- `actionlint`: lints every workflow with actionlint 1.7.12 (the download is checksum-verified) and shellcheck.
- `self-test`: calls `app.yml` from the same commit against [`fixtures/app`](fixtures/app), a minimal Bun app with the full script contract, one tear property and one tear model test. It runs the gate, the sharded gate and the nightly. On pushes to `main` it also runs the deploy job in self-test mode with `environment: ''`.
- To check the failure path, run `self-test` manually with `planted-bug: true`. That calls `app.yml` on [`fixtures/planted-bug`](fixtures/planted-bug), whose property and model test both fail on purpose. The run is expected to be red. Its summary should list both replay commands, and it should have a `tear-failures` artifact.

## License

[MIT](LICENSE)
