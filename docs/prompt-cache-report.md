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
no `route` query parameter and no `group_ref` query parameter.

`limit` bounds only details. It defaults to 50 and its maximum is 200.
`group_limit` bounds only groups. It defaults to 1000 and its maximum
is 2000. The panel requests `group_limit=1000` and `limit=200`. A comma
in `session_id` is rejected. The caller supplies one session id.

The API window is at most 31 days. The caller supplies no SQL.

The handler runs one statement with one `$1::jsonb` parameter. The result
is one JSONB column, `report`. The statement file comes from the
persistent LiteLLM checkout.

## Shape

`schema_version` is 1. The payload has `summary`, `groups`, `details`,
and `coverage`. `summary` counts the whole window: attempts, measured,
hits, misses, unknown, ineligible, `groups_total`, `groups_returned`,
`details_total`, `details_returned`, and `conflict_attempts`.
`conflict_attempts` is a number or null. A short page does not shrink
those totals. Null counters stay null.

Each group and each detail may include `group_ref`, 32 lowercase hex
characters. `coverage.group_reference` names the algorithm, the join
`group_ref`, and the identity fields. Join a detail to its group only
on `group_ref`. The digest has no session id, prompt, or credential.

`coverage.completeness` is `complete`, `truncated`, or `gapped`.
`truncation.groups` and `truncation.details` are separate. A complete
group page with a short detail page is a limited miss list, not a
limited group slice. Each `coverage.gaps` entry keeps `kind` and, when
the producer sent an integer, `count`. It does not keep `call_id` or
`session_id`.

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
(`auto_review`), memory, unknown, and synthetic are explicit controls
and stay separate from ordinary. Baseline defaults to true.
Non-baseline selects baseline false, including synthetic. Unknown with
non-baseline is how unclassified historical rows appear. An empty
ordinary baseline view says there is no ordinary baseline traffic.

Phases are separate from the first follow-up and from the gap class. The
gap class is new versus idle.

## Drill-down

Details keep `call_id`, `attempt_id`, `predecessor_call_id`, and
`group_ref`. A row can include the gap, counts, and field changes, plus
a cause or an evidence gap. Optional short strings `comparison_reason`,
`attributed_cause`, `uncertainty`, and `observed_difference` are kept
when the producer sends them. A missing value stays null. The row does
not include raw prompts, keys, or message bodies.

The detail request omits `provider`, `model`, `endpoint`, `phase`,
`workload`, `alias`, `account_scope`, and `revision` unless the value is
a non-empty string other than `null`. It never sends `group_ref`.
`group_limit` still bounds groups and `limit` still bounds details.
After the response, the panel shows only details whose `group_ref`
equals the selected group's `group_ref` when that group has one. It does
not show another group's calls. If that group has misses but its
`group_ref` is absent from the returned details, or `truncation.details`
is true, the miss list is limited. That empty miss list does not say the
window has no traffic. When `group_ref` is absent and the returned
identity is not unique, the panel says the detail scope is not unique.

Session diagnostics uses `YYYY-MM-DD` America/New_York covering dates
with an exclusive `to`, the panel environment, and one session id.
`from` is the New York calendar date of the window start. `to` is the
New York calendar date of the window end when that instant is New York
midnight, and otherwise the next calendar date. An ISO instant is not a
valid date. A session id that is null, not a string, empty, changes when
trimmed, contains a comma or other whitespace, contains `%`, or changes
under `decodeURIComponent` is not requested, and the panel says
diagnostics are unavailable. A null session is not requested and renders
as session not recorded. A successful response counts rows whose
`session_id` and `environment` equal the request. A visible row must also
match the selected detail `call_id` on `litellm_call_id`. For that call
it shows only the provider, model, `start_time` or `created_at`, and
short diagnostic flag names. It links to the same session-diagnostics
URL with `from`, `to`, `environment`, and that one `session_id`. It does
not render prompts, messages, API keys, `client_ip`, body hashes, oauth
fields, or raw objects. If no row matches the detail `call_id`, the
panel says call diagnostics unavailable and does not show other rows'
providers, models, or call ids. The session link stays.

## Install

Install uses `PROMPT_CACHE_REPORT_SQL` and the matching overlay. Both
overlays apply only when the host SQL file exists.
`docker-compose.prompt-cache.yml` targets `dashboard-shell-reports`.
`docker-compose.dev.prompt-cache.yml` targets
`dashboard-shell-reports-dev`. Each sets `PROMPT_CACHE_REPORT_SQL` to
`/opt/litellm/prompt_cache_report.sql` and bind-mounts the host file
read-only. Paths inside this checkout, under `/.workspace/`, or under a
worktree are rejected. The LiteLLM contract path stays allowed.

```text
docker compose -f docker-compose.yml -f docker-compose.prompt-cache.yml up -d dashboard-shell-reports
docker compose -f docker-compose.dev.yml -f docker-compose.dev.prompt-cache.yml up -d dashboard-shell-reports-dev
```

The image command stays `node server/report-service.mjs`.

Local `pnpm dev:reports` uses the same server file. This is not a
production deploy and does not require a broad restart.
