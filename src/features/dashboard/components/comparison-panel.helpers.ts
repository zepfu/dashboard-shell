import { cachePercentFromTokenSums } from '../lib/ledger-math'
import type { ModelRow } from './master-ledger-aggregation'

/**
 * Aggregated stats per provider for one time window.
 */
export interface ProviderCurrentStats {
  provider: string
  totalCost: number | null
  /** Exact total when every model row has both directional token measures. */
  totalTokens?: number
  avgP95: number
  avgErrPct: number
  /** Summed cache reads / summed measured cache input, as a percent. Null if that input is absent. */
  avgCachePct: number | null
  /** Burn = avg daily spend = totalCost / periodDays. */
  burn: number | null
}

/** Daily burn above this USD amount uses accent-hot in the Burn column. */
export const BURN_DAILY_HOT_THRESHOLD_USD = 100

function summedCachePercent(rows: readonly ModelRow[]): number | null {
  if (rows.length === 0) return null
  let cached = 0
  let input = 0
  for (const row of rows) {
    const measuredInput = row.cache_measured_input
    const cacheToks = row.cache_toks
    if (typeof measuredInput !== 'number' || !Number.isFinite(measuredInput)) {
      return null
    }
    if (
      typeof cacheToks !== 'number' ||
      !Number.isFinite(cacheToks) ||
      cacheToks < 0
    ) {
      return null
    }
    input += measuredInput
    cached += cacheToks
  }
  return cachePercentFromTokenSums(cached, input)
}

function requestWeightedAverage(
  rows: ModelRow[],
  pick: (row: ModelRow) => number | undefined
): number {
  let weighted = 0
  let weight = 0
  for (const row of rows) {
    const value = pick(row)
    if (value === undefined || !Number.isFinite(value)) continue
    const w = row.requests > 0 ? row.requests : 1
    weighted += value * w
    weight += w
  }
  return weight > 0 ? weighted / weight : 0
}

export function buildCurrentStats(
  providers: string[],
  modelRows: ModelRow[],
  periodDays: number
): ProviderCurrentStats[] {
  const windowDays = Math.max(1, Math.round(periodDays))

  return providers.map((provider) => {
    const rows = modelRows.filter(
      (r) => r.provider.toLowerCase() === provider.toLowerCase()
    )
    const persistedRows = rows.filter((row) => row.cost_usd !== null)
    const totalCost = persistedRows.reduce((sum, row) => {
      if (row.cost_usd === null) return sum
      return sum + row.cost_usd
    }, 0)
    const totalTokens =
      rows.length > 0 &&
      rows.every(
        (row) => row.tokens_in !== undefined && row.tokens_out !== undefined
      )
        ? rows.reduce((s, r) => s + (r.tokens_in ?? 0) + (r.tokens_out ?? 0), 0)
        : undefined

    const avgP95 = requestWeightedAverage(rows, (r) =>
      r.p95_ms > 0 ? r.p95_ms : undefined
    )

    const avgErrPct = requestWeightedAverage(rows, (r) => r.error_pct)

    const avgCachePct = summedCachePercent(rows)

    const burn = persistedRows.length > 0 ? totalCost / windowDays : null

    return {
      provider,
      totalCost: persistedRows.length > 0 ? totalCost : null,
      totalTokens,
      avgP95,
      avgErrPct,
      avgCachePct,
      burn,
    }
  })
}

export function computeDeltaPct(current: number, prior: number): number | null {
  if (!Number.isFinite(prior) || !Number.isFinite(current) || prior === 0) {
    return null
  }
  return ((current - prior) / prior) * 100
}

export function formatDeltaPct(delta: number | null): string {
  if (delta === null) return '—'
  const sign = delta >= 0 ? '+' : ''
  return `${sign}${delta.toFixed(1)}%`
}

export type DeltaColumnKind = 'cost' | 'tokens' | 'p95' | 'err'

export function formatDeltaPctWithPrior(
  current: number | null,
  prior: number | null | undefined,
  delta: number | null,
  column: DeltaColumnKind = 'cost'
): string {
  if (
    prior !== undefined &&
    prior === 0 &&
    current !== null &&
    Number.isFinite(current) &&
    current > 0
  ) {
    if (column === 'p95') {
      return formatLatencyDeltaFromZero(current)
    }
    return 'new'
  }
  return formatDeltaPct(delta)
}

function formatLatencyDeltaFromZero(currentMs: number): string {
  return `+${Math.round(currentMs).toString()} ms`
}

export function deltaColor(
  delta: number | null,
  column: DeltaColumnKind = 'cost'
): string {
  if (delta === null || delta === 0) return 'var(--fg-muted)'
  if (delta > 0) {
    if (column === 'tokens') return 'var(--fg)'
    return 'var(--accent-hot)'
  }
  return 'var(--accent-teal)'
}
