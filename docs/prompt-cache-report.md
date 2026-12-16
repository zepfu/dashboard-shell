# Prompt-cache report

`GET /api/shell/reports/prompt-cache` is served by the existing report
service. It uses that service's database connection and the same access
controls. The route stays inside the current report-service handler.
There is no second process.

## Parameters

`since`, `until`, and `environment` are required. `provider`, `model`,
`endpoint`, `workload`, `phase`, `session_id`, `route`, `alias`,
`details`, and `limit` are optional.

The window is at most 7 days. `limit` is an integer from 1 to 50. The
caller supplies no SQL.

The handler runs one statement with one `$1::jsonb` parameter. The result
is one JSONB column, `report`. The statement file comes from the
persistent LiteLLM checkout.

## Shape

`schema_version` is 1. The payload has `groups`, `details`, and
`coverage`. `coverage.completeness` is `complete`, `truncated`, or
`gapped`.

`route` is a string or null. `first_followup` is a string, a boolean, or
null.

Ratios are fractions from 0 to 1, or null. `measured` is hits plus
misses. Totals are sums, not averages. A null counter is not a miss.

`uncached_input_tokens` and `write_tokens` are separate from cached
reads. The report includes latency and an estimated miss cost, or marks
that cost unavailable.

## Filters

The UI presets are 1h, 24h, 48h, and 7d. Each preset is a UTC window
`(since, until]`.

The default workload is ordinary. Validation, subagent, review
(`auto_review`), and memory are explicit.

Phases are separate from the first follow-up and from the gap class. The
gap class is new versus idle.

## Drill-down

Drill-down shows the predecessor, the gap, the attempt, counts, and field
changes, plus a cause or an evidence gap. It does not include raw prompts
or keys.

## Install

Install is this overlay, `docker-compose.prompt-cache.yml`, plus
`PROMPT_CACHE_REPORT_SQL`. The overlay points that variable at
`/opt/litellm/prompt_cache_report.sql` and bind-mounts the host file
read-only. Paths under `/.workspace/` or a worktree are rejected. Apply
the overlay only when that host file exists:

```text
docker compose -f docker-compose.yml -f docker-compose.prompt-cache.yml up -d dashboard-shell-reports
docker compose -f docker-compose.dev.yml -f docker-compose.prompt-cache.yml up -d dashboard-shell-reports
```

The image command stays `node server/report-service.mjs`.

Local `pnpm dev:reports` uses the same server file. This is not a
production deploy and does not require a broad restart.
