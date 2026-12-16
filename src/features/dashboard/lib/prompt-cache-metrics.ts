/**
 * Prompt-cache ratios are fractions from summed counters.
 * Null counters stay null: they are not zeros and not misses.
 */

export const REQUEST_HIT_RATE_LABEL = 'Request hit rate'
export const TOKEN_REUSE_LABEL = 'Input-token reuse'

export type PromptCacheCompleteness = 'complete' | 'truncated' | 'gapped'

export type PromptCacheRouteFlag =
  | 'direct'
  | 'aliased'
  | 'codex_via_grok'
  | 'free'

export interface PromptCacheRouteFlags {
  paid: boolean | null
  free: boolean | null
  direct: boolean | null
  aliased: boolean | null
  codex_via_grok: boolean | null
}

export interface PromptCacheGroup {
  provider: string
  model: string
  endpoint: string
  workload: string
  workload_source: string | null
  phase: string
  first_followup: boolean | null
  history_kind: string | null
  history_confidence: string | null
  attempt_class: string | null
  baseline: string | null
  scope_break: string | null
  route: PromptCacheRouteFlags
  alias: string | null
  account_scope: string | null
  revision: string | null
  estimate_quality: string | null
  attempts: number
  measured: number
  hits: number
  misses: number
  unknown: number
  ineligible: number
  input_tokens: number | null
  cached_tokens: number | null
  write_tokens: number | null
  uncached_input_tokens: number | null
  hit_rate: number | null
  hit_rate_numerator: number | null
  hit_rate_denominator: number | null
  token_reuse: number | null
  token_reuse_numerator: number | null
  token_reuse_denominator: number | null
  prefix_change_measured: number | null
  unexplained_prefix_changes: number | null
  latency_ms: number | null
  latency_samples: number | null
  estimated_cost_usd: number | null
  observed_cost_usd: number | null
  price_basis: string | null
}

export interface PromptCacheTokenSnapshot {
  input_tokens: number | null
  cached_tokens: number | null
  write_tokens: number | null
  uncached_input_tokens: number | null
}

export interface PromptCacheDetail {
  call_id: string
  predecessor_call_id: string | null
  session_id: string
  gap_seconds: number | null
  outcome: string | null
  miss_reason: string | null
  current: PromptCacheTokenSnapshot
  predecessor: PromptCacheTokenSnapshot | null
  first_divergence_index: number | null
  settings_changed: boolean | null
  route: PromptCacheRouteFlags | null
  timing: {
    start_time: string | null
    predecessor_end_time: string | null
  }
  evidence_limits: string[]
}

export interface PromptCacheCoverageGap {
  kind: string
  call_id: string | null
  session_id: string | null
}

export interface PromptCacheReport {
  schema_version: number
  since: string
  until: string
  environment: string
  groups: PromptCacheGroup[]
  details: PromptCacheDetail[]
  coverage: {
    completeness: PromptCacheCompleteness
    gaps: PromptCacheCoverageGap[]
    truncation: {
      groups: boolean
      details: boolean
    }
  }
}

export interface PromptCacheAggregate {
  attempts: number
  measured: number
  hits: number
  misses: number
  unknown: number
  ineligible: number
  input_tokens: number | null
  cached_tokens: number | null
  write_tokens: number | null
  uncached_input_tokens: number | null
  unexplained_prefix_changes: number | null
  prefix_change_measured: number | null
  hit_rate: number | null
  token_reuse: number | null
  gaps: string[]
}

export interface PromptCacheGroupFilter {
  provider?: string
  model?: string
  endpoint?: string
  workload?: string
  phase?: string
  alias?: string
  routeFlag?: PromptCacheRouteFlag
}

export type PromptCacheSampleClass =
  | 'no-traffic'
  | 'partial'
  | 'small-sample'
  | 'measured'

const NULLABLE_SUM_FIELDS = [
  'input_tokens',
  'cached_tokens',
  'write_tokens',
  'uncached_input_tokens',
  'unexplained_prefix_changes',
  'prefix_change_measured',
] as const

const EQUAL_FILTER_FIELDS = [
  'provider',
  'model',
  'endpoint',
  'workload',
  'phase',
  'alias',
] as const

type NullableSumField = (typeof NULLABLE_SUM_FIELDS)[number]

export function ratioOrNull(
  numerator: number | null,
  denominator: number | null
): number | null {
  if (typeof numerator !== 'number' || typeof denominator !== 'number') {
    return null
  }
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return null
  if (denominator <= 0) return null
  return numerator / denominator
}

function sumCounts(
  groups: readonly PromptCacheGroup[],
  field: 'attempts' | 'measured' | 'hits' | 'misses' | 'unknown' | 'ineligible'
): number {
  let total = 0
  for (const group of groups) {
    const value = group[field]
    if (typeof value !== 'number' || !Number.isFinite(value)) continue
    total += value
  }
  return total
}

function sumNullable(values: readonly (number | null)[]): {
  total: number | null
  partial: boolean
} {
  let total = 0
  let sawNumber = false
  let sawGap = false
  for (const value of values) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      sawGap = true
      continue
    }
    sawNumber = true
    total += value
  }
  if (!sawNumber) return { total: null, partial: false }
  return { total, partial: sawGap }
}

export function aggregateGroups(
  groups: readonly PromptCacheGroup[]
): PromptCacheAggregate {
  const nullable = {} as Record<
    NullableSumField,
    { total: number | null; partial: boolean }
  >
  let partial = false
  for (const field of NULLABLE_SUM_FIELDS) {
    const summed = sumNullable(groups.map((group) => group[field]))
    nullable[field] = summed
    if (summed.partial) partial = true
  }

  const measured = sumCounts(groups, 'measured')
  const hits = sumCounts(groups, 'hits')
  const inputTokens = nullable.input_tokens.total
  const cachedTokens = nullable.cached_tokens.total

  return {
    attempts: sumCounts(groups, 'attempts'),
    measured,
    hits,
    misses: sumCounts(groups, 'misses'),
    unknown: sumCounts(groups, 'unknown'),
    ineligible: sumCounts(groups, 'ineligible'),
    input_tokens: inputTokens,
    cached_tokens: cachedTokens,
    write_tokens: nullable.write_tokens.total,
    uncached_input_tokens: nullable.uncached_input_tokens.total,
    unexplained_prefix_changes: nullable.unexplained_prefix_changes.total,
    prefix_change_measured: nullable.prefix_change_measured.total,
    hit_rate: ratioOrNull(hits, measured),
    token_reuse: ratioOrNull(cachedTokens, inputTokens),
    gaps: partial ? ['partial_token_sums'] : [],
  }
}

function isActiveFilter(value: string | undefined): value is string {
  return typeof value === 'string' && value.length > 0
}

export function filterGroups<T extends PromptCacheGroup>(
  groups: readonly T[],
  filters: PromptCacheGroupFilter
): T[] {
  const active = EQUAL_FILTER_FIELDS.filter((field) =>
    isActiveFilter(filters[field])
  )
  const routeFlag = filters.routeFlag
  if (active.length === 0 && routeFlag === undefined) return [...groups]
  return groups.filter((group) => {
    if (!active.every((field) => group[field] === filters[field])) return false
    if (routeFlag !== undefined) return group.route[routeFlag] === true
    return true
  })
}

export function explainCacheSample(input: {
  attempts: number
  measured: number
  hits: number
  unknown: number
  coverageCompleteness: PromptCacheCompleteness
}): PromptCacheSampleClass {
  const { attempts, measured, unknown, coverageCompleteness } = input
  if (attempts === 0 && measured === 0) return 'no-traffic'
  if (
    measured === 0 &&
    (unknown > 0 ||
      coverageCompleteness === 'gapped' ||
      coverageCompleteness === 'truncated')
  ) {
    return 'partial'
  }
  if (measured > 0 && measured < 5) return 'small-sample'
  return 'measured'
}
