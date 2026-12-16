/**
 * Model ledger row builders.
 * Wave 11: extracted from phosphor-dashboard.testkit.ts
 */
import type {
  UsageReportProviderLatencyHealthRow,
  UsageReportProviderStatusUsageRow,
  UsageReportRow,
  UsageReportToolActivityRow,
  UsageReportTrendRow,
} from '../api/usage-report'
import {
  type ModelLatencySummary,
  type ModelRow,
} from '../components/master-ledger-aggregation'
import { buildToolActivity } from '../components/master-ledger-tool-activity'
import type { TopModelRow } from '../components/provider-card'
import {
  agentQualityFromFlatRow,
  combineAgentQualitySummaries,
  type AgentQualitySummary,
} from './agent-quality'
import { cacheMissPctFromUsd, cachePctFromTokens } from './ledger-math'
import {
  latencySummaryFromReportRow,
  mergeLatencySummaries,
} from './model-latency-summary'
import { CANONICAL_PROVIDERS } from './provider-identity'
import { keyFor } from './quota-bars/fields'
import { canonicalProvider, providerAliases } from './usage-report-display'

// ---------------------------------------------------------------------------
// computeFleetErrors lives in usage-report-display.ts (lib) so the helper
// can be imported by both phosphor-dashboard and index.tsx without violating
// the react-refresh/only-export-components constraint.
// ---------------------------------------------------------------------------

// CANONICAL_PROVIDERS is now imported from the single-owner
// lib/provider-identity.ts module (Wave 11). deriveProviders is a thin
// wrapper that returns a fresh copy for callers that expect mutability.

/**
 * Always returns the canonical 8 providers in fixed order.
 *
 * Wave 11 PR2 (11-f): preserves the canonical 8 provider order. D1-495 appends
 * observed provider identities so entries newer than the curated lists remain
 * visible without granting identity to internal fleet views.
 */
export function deriveProviders(
  observedProviders: readonly string[] = []
): string[] {
  const known = new Set<string>(CANONICAL_PROVIDERS)
  const observed = new Set<string>()
  const internal = new Set(['proxy_internal', 'aggregate'])

  for (const provider of observedProviders) {
    const key = canonicalProvider(provider)
    if (key === '' || known.has(key) || internal.has(key)) continue
    if (providerAliases(key).includes(key)) observed.add(key)
  }

  return [...CANONICAL_PROVIDERS, ...[...observed].sort()]
}

export function canonicalRepositoryName(
  repository: string | null | undefined
): string {
  return (repository ?? '(unknown)').replace(/\s+\(memory\)$/i, '')
}

function addMeasuredValue(
  current: number | undefined,
  value: number | null | undefined
): number | undefined {
  if (value === null || value === undefined) return current
  return (current ?? 0) + value
}

/** Explicit 0 is measured. Null, non-finite, and negative counts are unknown. */
function measuredNonNegative(
  value: number | null | undefined
): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined
  }
  return value
}

function hasMeasuredInput(value: number | null | undefined): boolean {
  return typeof value === 'number' && Number.isFinite(value)
}

/** One missing count makes the accumulated coverage unknown. */
function addCoveredNonNegative(
  current: number | null,
  value: number | null | undefined
): number | null {
  if (current === null) return null
  const measured = measuredNonNegative(value)
  if (measured === undefined) return null
  return current + measured
}

function ledgerP50Ms(
  summary: ModelLatencySummary | undefined,
  fallback: number | null | undefined
): number {
  return (
    summary?.totalServerP50Ms ?? summary?.upstreamElapsedP50Ms ?? fallback ?? 0
  )
}

function ledgerP95Ms(
  summary: ModelLatencySummary | undefined,
  fallback: number | null | undefined
): number {
  return (
    summary?.totalServerP95Ms ?? summary?.upstreamElapsedP95Ms ?? fallback ?? 0
  )
}

/**
 * Builds ModelRow[] for MasterLedgerTable from providerStatusUsage rows
 * aggregated by provider+model key.
 *
 * Wave 15-B fixes:
 * - 15-B.3: real token_in / token_out aggregated from usageRows (report.rows)
 *   grouped by provider+model. Missing directional measurements stay
 *   unavailable instead of being inferred from token_total.
 * - 15-B.4: upstream_p50_ms wired from healthRows (was always null/0).
 */
export function buildModelRows(
  rows: UsageReportProviderStatusUsageRow[],
  healthRows: UsageReportProviderLatencyHealthRow[],
  usageRows: UsageReportRow[],
  trendRows: UsageReportTrendRow[],
  toolActivityRows: UsageReportToolActivityRow[] = []
): ModelRow[] {
  // 15-B.3: Aggregate real token_in / token_out from report.rows by provider+model.
  // providerStatusUsage (the `rows` param) lacks per-direction token fields;
  // report.rows has them and uses group_by=provider,model,repository so we sum
  // across all repository buckets.
  // 15-B.2: normalise via canonicalProvider so 'google' rows in report.rows
  // always key as 'google' (not 'gemini'), matching providerStatusUsage keys.
  //
  // Cache percent is read tokens / token_cache_measured_input. That
  // denominator is stored on the row as cache_measured_input. Cache writes
  // stay separate and are not added into cache_toks or cache_pct. A missing
  // read or measured input on any contributing row leaves cache_toks,
  // cache_pct, and cache_measured_input unpublished. token_in stays the
  // displayed input total and is not that denominator. One missing write
  // makes the accumulated write total null. An explicit 0 read, write, or
  // measured input stays 0. Missing measured input is not coerced to 0.
  // 26-Bundle (operator F#12): extend per-key accumulator with cache_miss and
  // reasoning fields so they can be surfaced in the new ledger columns.
  const tokensByKey = new Map<
    string,
    {
      token_in?: number
      token_out?: number
      /** null means at least one contributing row lacked a measured read. */
      cache_input: number | null
      /** null means at least one contributing row lacked a measured write. */
      cache_creation: number | null
      /** Sum of token_cache_measured_input. Not the general token_in total. */
      measured_input?: number
      input_covered: boolean
      cache_miss_usd: number
      reasoning_reported: number
      reasoning_estimated: number
      agentQuality?: AgentQualitySummary
    }
  >()
  for (const r of usageRows) {
    const m = (r.model ?? '').toLowerCase()
    const p = canonicalProvider(r.provider ?? '')
    if (!p || !m) continue
    const key = keyFor(r.provider ?? '', r.model ?? '')
    const existing = tokensByKey.get(key)
    const read = measuredNonNegative(r.token_cache_input)
    const write = measuredNonNegative(r.token_cache_creation)
    const measuredInput = r.token_cache_measured_input
    const inputCovered = hasMeasuredInput(measuredInput)
    const cm_usd = r.cache_miss_usd_cost ?? 0
    const rr = r.token_reasoning_reported ?? 0
    const re = r.token_reasoning_estimated ?? 0
    const agentQuality = agentQualityFromFlatRow(r)
    if (existing === undefined) {
      tokensByKey.set(key, {
        token_in: r.token_in ?? undefined,
        token_out: r.token_out ?? undefined,
        cache_input: read === undefined ? null : read,
        cache_creation: write === undefined ? null : write,
        measured_input: inputCovered ? (measuredInput ?? undefined) : undefined,
        input_covered: inputCovered,
        cache_miss_usd: cm_usd,
        reasoning_reported: rr,
        reasoning_estimated: re,
        agentQuality,
      })
    } else {
      existing.token_in = addMeasuredValue(existing.token_in, r.token_in)
      existing.token_out = addMeasuredValue(existing.token_out, r.token_out)
      existing.cache_input = addCoveredNonNegative(
        existing.cache_input,
        r.token_cache_input
      )
      existing.cache_creation = addCoveredNonNegative(
        existing.cache_creation,
        r.token_cache_creation
      )
      existing.measured_input = addMeasuredValue(
        existing.measured_input,
        measuredInput
      )
      if (!inputCovered) existing.input_covered = false
      existing.cache_miss_usd += cm_usd
      existing.reasoning_reported += rr
      existing.reasoning_estimated += re
      existing.agentQuality = combineAgentQualitySummaries([
        existing.agentQuality,
        agentQuality,
      ])
    }
  }

  // Build per-(provider, model) sparkline series from trend data (24h buckets).
  // Sort chronologically so the polyline reads left-to-right oldest-to-newest.
  // Key mirrors tokensByKey: canonicalProvider + model lowercase.
  const sortedTrendRows = [...trendRows].sort((a, b) =>
    a.bucket < b.bucket ? -1 : a.bucket > b.bucket ? 1 : 0
  )
  const bucketTokensByModelKey = new Map<string, Map<string, number>>()
  for (const t of sortedTrendRows) {
    const m = (t.model ?? '').toLowerCase()
    const p = canonicalProvider(t.provider ?? '')
    if (!p || !m) continue
    const sparkKey = keyFor(t.provider ?? '', t.model ?? '')
    const bucketMap = bucketTokensByModelKey.get(sparkKey) ?? new Map()
    bucketMap.set(t.bucket, (bucketMap.get(t.bucket) ?? 0) + t.token_total)
    bucketTokensByModelKey.set(sparkKey, bucketMap)
  }
  const sparkByKey = new Map<string, number[]>()
  const sparkBucketsByKey = new Map<string, string[]>()
  for (const [sparkKey, bucketMap] of bucketTokensByModelKey) {
    const sortedBuckets = [...bucketMap.entries()].sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0
    )
    sparkBucketsByKey.set(
      sparkKey,
      sortedBuckets.map(([bucket]) => bucket)
    )
    sparkByKey.set(
      sparkKey,
      sortedBuckets.map(([, tokens]) => tokens)
    )
  }

  const sparkByRepositoryKey = new Map<string, number[]>()
  const sparkBucketsByRepositoryKey = new Map<string, string[]>()
  const bucketTokensByRepositoryKey = new Map<string, Map<string, number>>()
  for (const t of trendRows) {
    const p = canonicalProvider(t.provider ?? '')
    const m = (t.model ?? '').toLowerCase()
    if (!p || !m) continue
    const repo = canonicalRepositoryName(t.repository)
    const key = `${p}::${m}::${repo}`
    const bucketMap = bucketTokensByRepositoryKey.get(key) ?? new Map()
    bucketMap.set(t.bucket, (bucketMap.get(t.bucket) ?? 0) + t.token_total)
    bucketTokensByRepositoryKey.set(key, bucketMap)
  }
  for (const [key, bucketMap] of bucketTokensByRepositoryKey) {
    const sortedBuckets = [...bucketMap.entries()].sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0
    )
    sparkBucketsByRepositoryKey.set(
      key,
      sortedBuckets.map(([bucket]) => bucket)
    )
    sparkByRepositoryKey.set(
      key,
      sortedBuckets.map(([, tokens]) => tokens)
    )
  }

  const repositoryChildrenByKey = new Map<string, Map<string, ModelRow>>()
  for (const r of usageRows) {
    const m = (r.model ?? '').toLowerCase()
    const p = canonicalProvider(r.provider ?? '')
    if (!p || !m) continue
    const repo = canonicalRepositoryName(r.repository)
    const modelKey = keyFor(r.provider ?? '', r.model ?? '')
    const repoMap = repositoryChildrenByKey.get(modelKey) ?? new Map()
    const existing = repoMap.get(repo)
    const read = measuredNonNegative(r.token_cache_input)
    const write = measuredNonNegative(r.token_cache_creation)
    const measuredInput = r.token_cache_measured_input
    const inputCovered = hasMeasuredInput(measuredInput)
    const cacheMissUsd = r.cache_miss_usd_cost ?? 0
    const cost = r.usd_cost
    const cacheMissPct =
      cost === null || cost === undefined
        ? undefined
        : cacheMissPctFromUsd(cacheMissUsd, cost)
    const agentQuality = agentQualityFromFlatRow(r)
    const latencySummary = latencySummaryFromReportRow(r)
    const coveredRead = read !== undefined && inputCovered ? read : undefined

    if (existing === undefined) {
      const child: ModelRow = {
        model: repo,
        provider: p,
        tokens_in: r.token_in ?? undefined,
        tokens_out: r.token_out ?? undefined,
        requests: r.traces ?? 0,
        p50_ms: ledgerP50Ms(latencySummary, r.llm_upstream_elapsed_average_ms),
        p95_ms: ledgerP95Ms(latencySummary, r.llm_upstream_elapsed_average_ms),
        // C3: no repo-granular error source — omit error_pct (renders —), not 0.0%.
        error_pct: undefined,
        cost_usd: cost ?? null,
        cache_measured_input:
          coveredRead !== undefined && typeof measuredInput === 'number'
            ? measuredInput
            : undefined,
        cache_pct:
          coveredRead !== undefined
            ? cachePctFromTokens(coveredRead, measuredInput)
            : undefined,
        cache_miss_pct: cacheMissPct,
        cache_miss_usd_cost: cacheMissUsd > 0 ? cacheMissUsd : undefined,
        reasoning_reported: r.token_reasoning_reported ?? 0,
        reasoning_estimated: r.token_reasoning_estimated ?? 0,
        cache_toks: coveredRead,
        cache_writes: write === undefined ? null : write,
        tool: r.tool_calls ?? undefined,
        git_commits: r.git_commit ?? undefined,
        git_pushes: r.git_push ?? undefined,
        agentQuality,
        latencySummary,
        spark: sparkByRepositoryKey.get(`${modelKey}::${repo}`) ?? [
          r.token_total ?? 0,
        ],
        sparkBuckets: sparkBucketsByRepositoryKey.get(`${modelKey}::${repo}`),
      }
      repoMap.set(repo, child)
    } else {
      const priorMeasured = existing.cache_measured_input
      const priorInputCovered = hasMeasuredInput(priorMeasured)
      existing.tokens_in = addMeasuredValue(existing.tokens_in, r.token_in)
      existing.tokens_out = addMeasuredValue(existing.tokens_out, r.token_out)
      existing.requests += r.traces ?? 0
      existing.latencySummary = mergeLatencySummaries(
        existing.latencySummary,
        latencySummary
      )
      existing.p50_ms = Math.max(
        existing.p50_ms,
        ledgerP50Ms(latencySummary, r.llm_upstream_elapsed_average_ms)
      )
      existing.p95_ms = Math.max(
        existing.p95_ms,
        ledgerP95Ms(latencySummary, r.llm_upstream_elapsed_average_ms)
      )
      existing.cache_miss_usd_cost =
        (existing.cache_miss_usd_cost ?? 0) + cacheMissUsd
      existing.cost_usd =
        existing.cost_usd === null
          ? cost
          : cost === null || cost === undefined
            ? existing.cost_usd
            : existing.cost_usd + cost
      existing.reasoning_reported =
        (existing.reasoning_reported ?? 0) + (r.token_reasoning_reported ?? 0)
      existing.reasoning_estimated =
        (existing.reasoning_estimated ?? 0) + (r.token_reasoning_estimated ?? 0)
      const mergedInputCovered = inputCovered && priorInputCovered
      const coveredReads = mergedInputCovered
        ? addCoveredNonNegative(
            existing.cache_toks === undefined ? null : existing.cache_toks,
            r.token_cache_input
          )
        : null
      existing.cache_toks = coveredReads === null ? undefined : coveredReads
      existing.cache_measured_input =
        existing.cache_toks !== undefined
          ? addMeasuredValue(priorMeasured, measuredInput)
          : undefined
      existing.cache_writes = addCoveredNonNegative(
        existing.cache_writes ?? null,
        r.token_cache_creation
      )
      existing.tool = (existing.tool ?? 0) + (r.tool_calls ?? 0)
      existing.git_commits = (existing.git_commits ?? 0) + (r.git_commit ?? 0)
      existing.git_pushes = (existing.git_pushes ?? 0) + (r.git_push ?? 0)
      existing.agentQuality = combineAgentQualitySummaries([
        existing.agentQuality,
        agentQuality,
      ])
      const repoSparkKey = `${modelKey}::${repo}`
      existing.spark = sparkByRepositoryKey.get(repoSparkKey) ?? [
        ...(existing.spark ?? []),
        r.token_total ?? 0,
      ]
      existing.sparkBuckets =
        sparkBucketsByRepositoryKey.get(repoSparkKey) ?? existing.sparkBuckets
      existing.cache_pct =
        existing.cache_toks !== undefined
          ? cachePctFromTokens(
              existing.cache_toks,
              existing.cache_measured_input
            )
          : undefined
      existing.cache_miss_pct =
        existing.cost_usd === null
          ? undefined
          : cacheMissPctFromUsd(
              existing.cache_miss_usd_cost ?? 0,
              existing.cost_usd
            )
    }
    repositoryChildrenByKey.set(modelKey, repoMap)
  }

  // Group health data by provider+model for latency lookups
  // 15-B.4: also accumulate upstream_p50_ms (previously always left null)
  const healthByKey = new Map<
    string,
    {
      p50: number | null
      p95: number | null
      errors: number
      requests: number
    }
  >()
  for (const row of healthRows) {
    const key = keyFor(row.provider, row.model)
    const existing = healthByKey.get(key)
    const errors =
      row.provider_error_events +
      row.provider_5xx_events +
      row.provider_timeout_events
    if (existing === undefined) {
      healthByKey.set(key, {
        // 15-B.4: seed p50 from the first (most-recent) row with a non-null value
        p50: row.upstream_p50_ms,
        p95: row.upstream_p95_ms,
        errors,
        requests: row.requests,
      })
    } else {
      existing.errors += errors
      existing.requests += row.requests
      // 15-B.4: take max p50/p95 across all health buckets for this model key
      if (row.upstream_p50_ms !== null) {
        existing.p50 =
          existing.p50 !== null
            ? Math.max(existing.p50, row.upstream_p50_ms)
            : row.upstream_p50_ms
      }
      if (row.upstream_p95_ms !== null) {
        existing.p95 =
          existing.p95 !== null
            ? Math.max(existing.p95, row.upstream_p95_ms)
            : row.upstream_p95_ms
      }
    }
  }

  // W33: Build a lookup of toolActivity rows indexed by "provider::model" so
  // each ModelRow can quickly retrieve its pre-processed tool activity data.
  // Keys use lowercase provider + model to match tokensByKey and healthByKey.
  const toolActivityByKey = new Map<string, UsageReportToolActivityRow[]>()
  for (const ta of toolActivityRows) {
    const taKey = keyFor(ta.provider, ta.model)
    const existing = toolActivityByKey.get(taKey)
    if (existing === undefined) {
      toolActivityByKey.set(taKey, [ta])
    } else {
      existing.push(ta)
    }
  }

  return rows.map((row) => {
    const key = keyFor(row.provider, row.model)
    const health = healthByKey.get(key)
    const latencySummary = latencySummaryFromReportRow(row)
    // C7: requests from health latency rollup when present, else providerStatusUsage traces.
    const requests = health?.requests ?? row.traces
    const errors = health?.errors ?? 0
    const errorPct = requests > 0 ? (errors / requests) * 100 : 0
    const tokenAgg = tokensByKey.get(key)
    const tokens_in = tokenAgg?.token_in
    const tokens_out = tokenAgg?.token_out

    const reads =
      tokenAgg !== undefined &&
      tokenAgg.cache_input !== null &&
      tokenAgg.input_covered
        ? tokenAgg.cache_input
        : undefined
    const cacheMeasuredInput =
      reads !== undefined ? tokenAgg?.measured_input : undefined
    const cache_writes = tokenAgg?.cache_creation ?? null
    const cache_pct =
      reads !== undefined
        ? cachePctFromTokens(reads, cacheMeasuredInput)
        : undefined
    const cache_miss_usd_cost =
      tokenAgg !== undefined ? tokenAgg.cache_miss_usd : undefined
    const cache_miss_pct =
      row.usd_cost === null
        ? undefined
        : cacheMissPctFromUsd(cache_miss_usd_cost ?? 0, row.usd_cost)
    const reasoning_reported =
      tokenAgg !== undefined ? tokenAgg.reasoning_reported : undefined
    const reasoning_estimated =
      tokenAgg !== undefined ? tokenAgg.reasoning_estimated : undefined

    // W33: pre-processed tool activity for the TOOL cell hover tooltip.
    // buildToolActivity returns a zero-calls result when no rows are found,
    // so undefined is only stored when the lookup is empty (no API data).
    // W34: also derive the scalar `tool` field from totalCalls so the TOOL
    // cell renders the count instead of '—' (wave34-data-flow-audit Critical #4).
    const rowToolActivity = toolActivityByKey.has(key)
      ? buildToolActivity(toolActivityByKey.get(key) ?? [])
      : undefined

    const sparkKey = keyFor(row.provider, row.model)
    return {
      model: row.model,
      provider: row.provider,
      tokens_in,
      tokens_out,
      requests,
      p50_ms: ledgerP50Ms(latencySummary, health?.p50),
      p95_ms: ledgerP95Ms(latencySummary, health?.p95),
      error_pct: errorPct,
      cost_usd: row.usd_cost,
      ...(row.reference_pricing
        ? { reference_pricing: row.reference_pricing }
        : {}),
      cache_measured_input: cacheMeasuredInput,
      cache_pct,
      cache_miss_pct,
      cache_miss_usd_cost:
        cache_miss_usd_cost !== undefined ? cache_miss_usd_cost : undefined,
      reasoning_reported:
        reasoning_reported !== undefined ? reasoning_reported : undefined,
      reasoning_estimated:
        reasoning_estimated !== undefined ? reasoning_estimated : undefined,
      cache_toks: reads,
      cache_writes,
      spark: sparkByKey.get(sparkKey) ?? [row.token_total],
      sparkBuckets: sparkBucketsByKey.get(sparkKey),
      tool: rowToolActivity?.totalCalls,
      toolActivity: rowToolActivity,
      agentQuality: tokenAgg?.agentQuality,
      latencySummary,
      repositoryChildren: [
        ...(repositoryChildrenByKey.get(key)?.values() ?? []),
      ].sort(
        (left, right) =>
          (right.tokens_in ?? 0) +
          (right.tokens_out ?? 0) -
          ((left.tokens_in ?? 0) + (left.tokens_out ?? 0))
      ),
    }
  })
}

/**
 * Builds TopModelRow[] for ProviderCard card-pane-right at 4K.
 * Groups providerStatusUsage by provider+model and returns top 3 by tokens.
 *
 * Wave 18-Cards C3: populates `p95_ms` from the latest non-null
 * `upstream_p95_ms` in `healthRows` matching provider+model, fixing the
 * prior bug where the `.p95` cell displayed request count instead of latency.
 */
export function buildTopModels(
  rows: {
    provider: string
    model: string
    token_total: number
    usd_cost: number | null
    traces: number
  }[],
  provider: string,
  healthRows: UsageReportProviderLatencyHealthRow[],
  aliases: readonly string[] = providerAliases(provider)
): TopModelRow[] {
  // 20-PhosphorDash Fix ⚠-W19-1: canonicalize the target provider so that
  // callers passing 'google' correctly match health rows stored as 'gemini'.
  // Without this, all Google top-model .p95 cells render '0ms' despite real
  // latency data being available in providerLatencyHealth.
  const sourceCanonicals = new Set(
    aliases.map((alias) => canonicalProvider(alias))
  )

  return rows
    .filter((r) => aliases.includes(r.provider.toLowerCase()))
    .sort((a, b) => b.token_total - a.token_total)
    .slice(0, 3)
    .map((r) => {
      // Look up the most-recent health row with a non-null p95 for this
      // provider+model combination. healthRows are ordered bucket_start DESC
      // (newest first per 15-B.1), so the first match is the most recent.
      // canonicalProvider on the health row's provider handles the
      // 'gemini' → 'google' alias transparently.
      const lowerModel = r.model.toLowerCase()
      const matchingHealthRow = healthRows.find(
        (h) =>
          sourceCanonicals.has(canonicalProvider(h.provider)) &&
          h.model.toLowerCase() === lowerModel &&
          (h.upstream_p95_ms ?? h.total_p95_ms) !== null
      )
      const passiveP95 =
        matchingHealthRow !== undefined
          ? (matchingHealthRow.upstream_p95_ms ??
            matchingHealthRow.total_p95_ms ??
            null)
          : null
      return {
        model: r.model,
        tokens: r.token_total,
        cost_usd: r.usd_cost,
        requests: r.traces,
        p95_ms: passiveP95,
      }
    })
}
