# Prompt-cache report

`GET /api/shell/reports/prompt-cache` is served by the existing report
service. It uses that service's database connection and the same access
controls. The route stays inside the current report-service handler.
There is no second process.

## Parameters

`since`, `until`, and `environment` are required. Optional filters are
`provider`, `model`, `endpoint`, `workload`, `phase`, `session_id`,
`alias`, `account_scope`, `revision`, `attempt_id`,
`lookbehind_seconds`, `comparison_gap_seconds`, and `details`. There is
no `route` query parameter. `limit` defaults to 50 and its maximum is 200.

The API window is at most 31 days. The caller supplies no SQL.

The handler runs one statement with one `$1::jsonb` parameter. The result
is one JSONB column, `report`. The statement file comes from the
persistent LiteLLM checkout.

## Shape

`schema_version` is 1. The payload has `groups`, `details`, and
`coverage`. `coverage.completeness` is `complete`, `truncated`, or
`gapped`. Each `coverage.gaps` entry is an object with `kind`, `call_id`,
and `session_id`. `truncation` has boolean `groups` and `details`.

`route` is an object with `paid`, `free`, `direct`, `aliased`, and
`codex_via_grok`. `first_followup` is a boolean or null.

Ratios are fractions from 0 to 1, or null. `measured` is hits plus
misses. Totals are sums, not averages. A null counter is not a miss.

`uncached_input_tokens` and `write_tokens` stay separate from cached
reads. The report includes latency. `estimated_cost_usd` is null when
the cost is unavailable.

## Filters

The UI presets are 1h, 24h, 48h, and 7d. Each preset is a UTC window
`(since, until]`.

The default workload is ordinary. Validation, subagent, review
(`auto_review`), and memory are explicit.

Phases are separate from the first follow-up and from the gap class. The
gap class is new versus idle.

## Drill-down

Details use `call_id` and `predecessor_call_id`, not `attempt_id`. A row
can include the gap, counts, and field changes, plus a cause or an
evidence gap. It does not include raw prompts or keys.

## Install

Install uses `PROMPT_CACHE_REPORT_SQL` and the matching overlay. Both
overlays apply only when the host SQL file exists.
`docker-compose.prompt-cache.yml` targets `dashboard-shell-reports`.
`docker-compose.dev.prompt-cache.yml` targets
`dashboard-shell-reports-dev`. Each sets `PROMPT_CACHE_REPORT_SQL` to
`/opt/litellm/prompt_cache_report.sql` and bind-mounts the host file
read-only. Paths under `/.workspace/` or a worktree are rejected.

```text
docker compose -f docker-compose.yml -f docker-compose.prompt-cache.yml up -d dashboard-shell-reports
docker compose -f docker-compose.dev.yml -f docker-compose.dev.prompt-cache.yml up -d dashboard-shell-reports-dev
```

The image command stays `node server/report-service.mjs`.

Local `pnpm dev:reports` uses the same server file. This is not a
production deploy and does not require a broad restart.
