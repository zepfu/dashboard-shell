/**
 * Prompt-cache windows, populations, and published-field miss drill-down.
 * Rates come from the report. When `now` is omitted, one timestamp is
 * captured at mount and replaced only when the operator changes the window.
 */
import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactElement,
} from 'react'
import {
  addDaysToDateString,
  dashboardDateToUtcMs,
  formatDashboardDate,
} from '../lib/usage-report-display'

export type PromptCacheLoadError = 'prompt_cache_contract_unavailable'

const ROUTE_FLAGS = [
  'direct',
  'aliased',
  'codex_via_grok',
  'free',
  'paid',
] as const

type RouteFlag = (typeof ROUTE_FLAGS)[number]

export interface PromptCacheRoute {
  direct?: boolean | null
  aliased?: boolean | null
  codex_via_grok?: boolean | null
  free?: boolean | null
  paid?: boolean | null
}

export interface PromptCacheGroup {
  provider: string | null
  model: string | null
  alias: string | null
  endpoint?: string | null
  account_scope?: string | null
  revision?: string | null
  route: PromptCacheRoute
  workload: string
  phase: string
  attempt_class?: string | null
  baseline?: boolean | null
  /** Stable drill-down scope. Absent means identity must be unique. */
  group_ref?: string
  first_followup: boolean | null
  history_kind: string
  history_reason?: string | null
  estimate_quality?: string | null
  attempts: number
  measured: number
  hits: number
  misses: number
  unknown: number
  ineligible?: number | null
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
  latency_ms?: number | null
  latency_samples?: number | null
  estimated_cost_usd: number | null
  price_basis?: string | null
  observed_cost_usd?: number | null
  prefix_change_measured?: number | null
  unexplained_prefix_changes?: number | null
  environment?: string | null
}

export interface PromptCacheTokenCounts {
  input_tokens: number | null
  cached_tokens: number | null
  write_tokens: number | null
  uncached_input_tokens: number | null
}

/**
 * Published details have no provider. prompt, messages, and api_key may be
 * present on a raw row and are never rendered.
 */
export interface PromptCacheDetail {
  call_id: string
  attempt_id?: string | null
  predecessor_call_id: string | null
  session_id: string | null
  gap_seconds: number | null
  outcome: string
  miss_reason: string | null
  settings_changed: string[]
  evidence_limits: string[]
  comparison_reason?: string | null
  attributed_cause?: string | null
  uncertainty?: string | null
  observed_difference?: string | null
  first_divergence_index?: number | null
  current: PromptCacheTokenCounts | null
  predecessor: PromptCacheTokenCounts | null
  timing: { start_time: string | null }
  route: PromptCacheRoute
  provider?: string
  model?: string
  endpoint?: string | null
  alias?: string | null
  account_scope?: string | null
  revision?: string | null
  workload?: string
  phase?: string
  attempt_class?: string | null
  baseline?: boolean | null
  /** Stable drill-down scope. Absent means identity must be unique. */
  group_ref?: string
  first_followup?: boolean | null
  history_kind?: string
  estimate_quality?: string | null
  prompt?: string
  messages?: unknown
  api_key?: string
}

export interface PromptCacheGap {
  kind: string
  count?: number | null
  call_id?: string | null
  session_id?: string | null
}

export interface PromptCacheSummary {
  attempts?: number | null
  measured?: number | null
  hits?: number | null
  misses?: number | null
  unknown?: number | null
  ineligible?: number | null
  groups_total?: number | null
  groups_returned?: number | null
  details_total?: number | null
  details_returned?: number | null
  prefix_change_measured?: number | null
  unexplained_prefix_changes?: number | null
}

export interface PromptCacheCoverage {
  completeness: string
  truncation?: { groups?: boolean; details?: boolean }
  gaps: PromptCacheGap[]
  sample_size?: number
}

export interface PromptCacheReport {
  schema_version?: number
  environment?: string | null
  since?: string
  until?: string
  summary?: PromptCacheSummary
  groups: PromptCacheGroup[]
  details: PromptCacheDetail[]
  coverage?: PromptCacheCoverage
  /** One coverage object per merged workload. Later workloads are kept. */
  workloadCoverages?: PromptCacheWorkloadCoverage[]
}

export interface PromptCacheWorkloadCoverage {
  workload: string
  coverage: PromptCacheCoverage
}

export interface PromptCachePanelProps {
  /** Undefined loads the report API. Null is controlled and does not fetch. */
  report?: PromptCacheReport | null
  /** ISO timestamp. Omit it to capture one clock value at mount. */
  now?: string
  loadError?: PromptCacheLoadError
}

type WindowId = '1h' | '24h' | '48h' | '7d'

const WINDOW_MS: Record<WindowId, number> = {
  '1h': 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '48h': 48 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
}

const WINDOW_IDS: readonly WindowId[] = ['1h', '24h', '48h', '7d']

const POPULATIONS: readonly { label: string; workload: string }[] = [
  { label: 'ordinary', workload: 'ordinary' },
  { label: 'unknown', workload: 'unknown' },
  { label: 'synthetic', workload: 'synthetic' },
  { label: 'validation', workload: 'validation' },
  { label: 'subagent', workload: 'subagent' },
  { label: 'review', workload: 'auto_review' },
  { label: 'memory', workload: 'memory' },
]

const PHASES = [
  'warm',
  'cold',
  'compaction',
  'post_compaction',
  'overlap',
  'unknown',
] as const

const HISTORY_KINDS = ['new', 'idle', 'continuing', 'unknown'] as const

interface FilterState {
  workloads: string[]
  provider: string
  model: string
  alias: string
  routeFlag: string
  environment: string
  phase: string
  baseline: string
  firstFollowup: string
  historyKind: string
}

function booleanText(value: boolean | null | undefined): string {
  if (value === true) return 'true'
  if (value === false) return 'false'
  return 'unknown'
}

function matchesFollowup(
  value: boolean | null | undefined,
  filter: string
): boolean {
  if (filter === 'all') return true
  if (filter === 'first') return value === true
  if (filter === 'later') return value === false
  if (filter === 'unknown') return value == null
  return false
}

function formatWindow(
  nowIso: string,
  durationMs: number
): { since: string; until: string } {
  const untilMs = Date.parse(nowIso)
  if (!Number.isFinite(untilMs)) {
    return { since: nowIso, until: nowIso }
  }
  return {
    since: new Date(untilMs - durationMs).toISOString(),
    until: new Date(untilMs).toISOString(),
  }
}

function asRoute(route: PromptCacheRoute | null | undefined): PromptCacheRoute {
  if (route === null || route === undefined || typeof route !== 'object') {
    return {}
  }
  return route
}

function trueRouteFlags(
  route: PromptCacheRoute | null | undefined
): RouteFlag[] {
  const value = asRoute(route)
  return ROUTE_FLAGS.filter((flag) => value[flag] === true)
}

function routeFlagKey(route: PromptCacheRoute | null | undefined): string {
  return trueRouteFlags(route).join('|')
}

function countText(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value))
    return 'not recorded'
  return String(value)
}

function isNoTrafficGroup(group: PromptCacheGroup): boolean {
  const ineligible = group.ineligible ?? 0
  return (
    group.attempts === 0 &&
    group.measured === 0 &&
    group.hits === 0 &&
    group.unknown === 0 &&
    ineligible === 0 &&
    group.hit_rate_numerator == null &&
    group.hit_rate_denominator == null
  )
}

/** One-decimal percent of a published ratio in [0, 1]. Counts are not used. */
function publishedPercent(ratio: number | null): string | null {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return null
  if (ratio < 0 || ratio > 1) return null
  const tenths = Math.round(ratio * 1000)
  const whole = Math.trunc(tenths / 10)
  const fraction = tenths % 10
  if (fraction === 0) return `${whole}%`
  return `${whole}.${fraction}%`
}

function ratioText(
  numerator: number | null,
  denominator: number | null,
  publishedRatio: number | null,
  noTraffic: boolean
): { text: string; smallSample: boolean } {
  if (noTraffic) return { text: 'no traffic', smallSample: false }
  if (numerator == null || denominator == null || denominator <= 0) {
    return { text: 'partial', smallSample: false }
  }
  const percent = publishedPercent(publishedRatio)
  const fraction = `${numerator}/${denominator}`
  return {
    text: percent === null ? fraction : `${fraction} ${percent}`,
    smallSample: denominator > 0 && denominator < 5,
  }
}

function coverageIsPartial(coverage: PromptCacheCoverage | undefined): boolean {
  if (coverage === undefined) return false
  return (
    coverage.completeness === 'gapped' ||
    coverage.completeness === 'partial' ||
    coverage.truncation?.groups === true ||
    coverage.truncation?.details === true
  )
}

function coverageIsTruncated(
  coverage: PromptCacheCoverage | undefined
): boolean {
  return (
    coverage?.truncation?.groups === true ||
    coverage?.truncation?.details === true
  )
}

function groupCardsAreLimitedSlice(
  summary: PromptCacheSummary | undefined,
  groupsTruncated: boolean
): boolean {
  if (summary === undefined) return false
  return summary.groups_returned !== summary.groups_total || groupsTruncated
}

function missListIsLimited(
  summary: PromptCacheSummary | undefined,
  detailsTruncated: boolean
): boolean {
  if (summary === undefined) return false
  return summary.details_returned !== summary.details_total || detailsTruncated
}

function emptyVisibleMessage(
  filters: FilterState,
  summary: PromptCacheSummary | undefined,
  clientFiltered: boolean
): string {
  if (
    !clientFiltered &&
    typeof summary?.measured === 'number' &&
    summary.measured > 0
  ) {
    return 'the returned page has no matching cards'
  }
  if (
    filters.workloads.length === 1 &&
    filters.workloads[0] === 'ordinary' &&
    filters.baseline === 'true'
  ) {
    return 'no ordinary baseline traffic'
  }
  return 'no traffic'
}

function coverageEntries(
  report: PromptCacheReport | null
): PromptCacheWorkloadCoverage[] {
  if (report === null) return []
  if (
    report.workloadCoverages !== undefined &&
    report.workloadCoverages.length > 0
  ) {
    return report.workloadCoverages
  }
  if (report.coverage !== undefined) {
    return [{ workload: '', coverage: report.coverage }]
  }
  return []
}

function groupEnvironment(
  group: PromptCacheGroup,
  report: PromptCacheReport
): string | null {
  if (group.environment !== undefined && group.environment !== null) {
    return group.environment
  }
  return report.environment ?? null
}

function matchesBase(
  group: PromptCacheGroup,
  report: PromptCacheReport,
  filters: FilterState
): boolean {
  if (!filters.workloads.includes(group.workload)) return false
  if (filters.environment !== 'all') {
    const env = groupEnvironment(group, report)
    if (env !== null && env !== filters.environment) return false
  }
  if (filters.phase !== 'all' && group.phase !== filters.phase) return false
  if (filters.baseline === 'true' && group.baseline !== true) return false
  if (filters.baseline === 'false' && group.baseline !== false) return false
  if (!matchesFollowup(group.first_followup, filters.firstFollowup))
    return false
  if (
    filters.historyKind !== 'all' &&
    group.history_kind !== filters.historyKind
  ) {
    return false
  }
  return true
}

function uniqueSorted(values: Array<string | null | undefined>): string[] {
  const found = new Set<string>()
  for (const value of values) {
    if (value !== null && value !== undefined && value !== '') found.add(value)
  }
  return [...found].sort((left, right) => left.localeCompare(right))
}

const PROMPT_CACHE_ENDPOINT = '/api/shell/reports/prompt-cache'
const PROMPT_CACHE_ENVIRONMENT = 'litellm-alpha'
/** Groups only. Independent of `limit`, which bounds details. */
const PROMPT_CACHE_GROUP_LIMIT = '1000'
/** Details only. Independent of `group_limit`. */
const PROMPT_CACHE_DETAIL_LIMIT = '200'

class PromptCacheRequestError extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.name = 'PromptCacheRequestError'
    this.code = code
  }
}

function promptCacheRequestUrl(
  since: string,
  until: string,
  environment: string,
  workload: string
): string {
  const params = new URLSearchParams({
    since,
    until,
    environment,
    workload,
    details: 'true',
    group_limit: PROMPT_CACHE_GROUP_LIMIT,
    limit: PROMPT_CACHE_DETAIL_LIMIT,
  })
  return `${PROMPT_CACHE_ENDPOINT}?${params.toString()}`
}

/** A missing identity is omitted. Empty and the literal "null" are not filters. */
function promptCacheFilterValue(value: unknown): string | null {
  if (typeof value !== 'string' || value === '' || value === 'null') return null
  return value
}

function promptCacheDetailUrl(
  since: string,
  until: string,
  environment: string,
  group: PromptCacheGroup
): string {
  const params = new URLSearchParams({
    since,
    until,
    environment,
    details: 'true',
    group_limit: PROMPT_CACHE_GROUP_LIMIT,
    limit: PROMPT_CACHE_DETAIL_LIMIT,
  })
  const filters: Record<string, unknown> = {
    provider: group.provider,
    model: group.model,
    endpoint: group.endpoint,
    phase: group.phase,
    workload: group.workload,
    alias: group.alias,
    account_scope: group.account_scope,
    revision: group.revision,
  }
  for (const [key, value] of Object.entries(filters)) {
    const filter = promptCacheFilterValue(value)
    if (filter !== null) params.set(key, filter)
  }
  return `${PROMPT_CACHE_ENDPOINT}?${params.toString()}`
}

function readReportSummary(value: unknown): PromptCacheSummary | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }
  return value as PromptCacheSummary
}

function readReportInstant(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function readErrorCode(body: unknown, status: number): string {
  if (body !== null && typeof body === 'object') {
    const record = body as { error?: unknown; code?: unknown }
    if (typeof record.error === 'string' && record.error !== '') {
      return record.error
    }
    if (typeof record.code === 'string' && record.code !== '')
      return record.code
  }
  return `http_${status}`
}

function isPromptCacheReport(value: unknown): value is PromptCacheReport {
  if (value === null || typeof value !== 'object') return false
  const record = value as {
    schema_version?: unknown
    groups?: unknown
    details?: unknown
  }
  return record.schema_version === 1 && Array.isArray(record.groups)
}

async function readResponseJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

async function fetchPromptCacheReport(
  url: string,
  signal: AbortSignal
): Promise<PromptCacheReport> {
  const response = await fetch(url, {
    signal,
    headers: { Accept: 'application/json' },
  })
  const body = await readResponseJson(response)
  if (!response.ok) {
    throw new PromptCacheRequestError(readErrorCode(body, response.status))
  }
  if (!isPromptCacheReport(body)) {
    throw new PromptCacheRequestError('prompt_cache_schema_unsupported')
  }
  const record = body as PromptCacheReport & {
    summary?: unknown
    since?: unknown
    until?: unknown
  }
  const summary = readReportSummary(record.summary)
  const since = readReportInstant(record.since)
  const until = readReportInstant(record.until)
  return {
    schema_version: 1,
    environment: typeof body.environment === 'string' ? body.environment : null,
    ...(summary !== undefined ? { summary } : {}),
    ...(since !== undefined ? { since } : {}),
    ...(until !== undefined ? { until } : {}),
    groups: body.groups,
    details: Array.isArray(body.details) ? body.details : [],
    coverage: body.coverage,
  }
}

function mergePromptCacheReports(
  loaded: readonly { workload: string; report: PromptCacheReport }[],
  requestedEnvironment: string
): PromptCacheReport {
  const reports = loaded.map((item) => item.report)
  const summary = reports.length === 1 ? reports[0]?.summary : undefined
  const since = reports.find((item) => item.since !== undefined)?.since
  const until = reports.find((item) => item.until !== undefined)?.until
  const workloadCoverages = loaded.flatMap((item) =>
    item.report.coverage === undefined
      ? []
      : [{ workload: item.workload, coverage: item.report.coverage }]
  )
  return {
    schema_version: 1,
    environment: requestedEnvironment,
    ...(summary !== undefined ? { summary } : {}),
    ...(since !== undefined ? { since } : {}),
    ...(until !== undefined ? { until } : {}),
    groups: reports.flatMap((item) => item.groups),
    details: reports.flatMap((item) => item.details),
    ...(workloadCoverages.length === 1
      ? { coverage: workloadCoverages[0]?.coverage }
      : {}),
    ...(workloadCoverages.length > 0 ? { workloadCoverages } : {}),
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

const EMPTY_PROMPT_CACHE_REPORT: PromptCacheReport = {
  schema_version: 1,
  environment: PROMPT_CACHE_ENVIRONMENT,
  groups: [],
  details: [],
}

interface RemotePromptCache {
  key: string
  status: 'ready' | 'error'
  report?: PromptCacheReport
  code?: string
}

function keyPart(value: string | number | boolean | null | undefined): string {
  if (value === undefined) return ''
  if (value === null) return 'null'
  if (value === true) return 'true'
  if (value === false) return 'false'
  return String(value)
}

const DETAIL_IDENTITY_FIELDS = [
  'provider',
  'model',
  'endpoint',
  'alias',
  'account_scope',
  'revision',
  'workload',
  'phase',
  'attempt_class',
  'baseline',
  'first_followup',
  'history_kind',
  'estimate_quality',
] as const

type DetailIdentityField = (typeof DETAIL_IDENTITY_FIELDS)[number]

function identityValue(
  record: PromptCacheGroup | PromptCacheDetail,
  field: DetailIdentityField
): string | boolean | null | undefined {
  switch (field) {
    case 'provider':
      return record.provider
    case 'model':
      return record.model
    case 'endpoint':
      return record.endpoint
    case 'alias':
      return record.alias
    case 'account_scope':
      return record.account_scope
    case 'revision':
      return record.revision
    case 'workload':
      return record.workload
    case 'phase':
      return record.phase
    case 'attempt_class':
      return record.attempt_class
    case 'baseline':
      return record.baseline
    case 'first_followup':
      return record.first_followup
    case 'history_kind':
      return record.history_kind
    case 'estimate_quality':
      return record.estimate_quality
  }
}

function detailIsFullyIdentified(detail: PromptCacheDetail): boolean {
  return DETAIL_IDENTITY_FIELDS.every(
    (field) => identityValue(detail, field) !== undefined
  )
}

function sameIdentity(
  candidate: PromptCacheGroup | PromptCacheDetail,
  selected: PromptCacheGroup
): boolean {
  if (
    (candidate.group_ref ?? undefined) !== (selected.group_ref ?? undefined)
  ) {
    return false
  }
  return DETAIL_IDENTITY_FIELDS.every(
    (field) =>
      identityValue(candidate, field) === identityValue(selected, field)
  )
}

function responseIsTruncated(report: PromptCacheReport): boolean {
  const coverage = report.coverage
  if (coverage === undefined) return false
  return (
    coverage.completeness === 'truncated' ||
    coverage.truncation?.details === true ||
    coverage.truncation?.groups === true
  )
}

function detailResponseIsUnique(
  report: PromptCacheReport,
  group: PromptCacheGroup
): boolean {
  if (responseIsTruncated(report) || report.groups.length !== 1) return false
  const only = report.groups[0]
  if (only === undefined) return false
  return sameIdentity(only, group)
}

function nullFilterOmitted(group: PromptCacheGroup): boolean {
  return (
    group.alias == null || group.account_scope == null || group.revision == null
  )
}

function detailMissListLimited(
  report: PromptCacheReport,
  group: PromptCacheGroup
): boolean {
  if (report.coverage?.truncation?.details === true) return true
  if (typeof group.group_ref !== 'string' || group.group_ref === '') {
    return false
  }
  if (typeof group.misses !== 'number' || !(group.misses > 0)) return false
  return !report.details.some((detail) => detail.group_ref === group.group_ref)
}

function detailSelection(
  report: PromptCacheReport,
  group: PromptCacheGroup,
  nullFiltersAreUnscoped: boolean
): { details: PromptCacheDetail[]; ambiguous: boolean; limited: boolean } {
  const limited = detailMissListLimited(report, group)
  const misses = report.details.filter((detail) => detail.outcome === 'miss')
  if (typeof group.group_ref === 'string' && group.group_ref !== '') {
    return {
      details: misses.filter((detail) => detail.group_ref === group.group_ref),
      ambiguous: false,
      limited,
    }
  }
  const unique = detailResponseIsUnique(report, group)
  if (nullFiltersAreUnscoped && nullFilterOmitted(group) && !unique) {
    return { details: [], ambiguous: true, limited }
  }
  if (unique) {
    return {
      details: misses.filter(
        (detail) =>
          !detailIsFullyIdentified(detail) || sameIdentity(detail, group)
      ),
      ambiguous: false,
      limited,
    }
  }
  const identified = misses.filter(
    (detail) => detailIsFullyIdentified(detail) && sameIdentity(detail, group)
  )
  if (identified.length > 0) {
    return { details: identified, ambiguous: false, limited }
  }
  return { details: [], ambiguous: true, limited }
}

function groupKey(group: PromptCacheGroup): string {
  return [
    group.provider,
    group.model,
    group.endpoint,
    group.alias,
    group.account_scope,
    group.revision,
    group.workload,
    group.phase,
    group.attempt_class,
    group.baseline,
    group.group_ref,
    keyPart(group.first_followup),
    group.history_kind,
    group.estimate_quality,
    routeFlagKey(group.route),
  ]
    .map((part) => keyPart(part))
    .join('\u0000')
}

function presentText(value: string | null | undefined): string {
  if (value == null || value === '') return 'none'
  return value
}

function attemptText(attemptId: string | null | undefined): string | null {
  if (typeof attemptId !== 'string' || attemptId === '') return null
  return `Attempt ${attemptId}`
}

function detailLinkLabel(detail: PromptCacheDetail): string {
  const attempt = attemptText(detail.attempt_id)
  const session =
    typeof detail.session_id === 'string'
      ? `Session ${detail.session_id}`
      : 'session not recorded'
  const base = `${session} call ${detail.call_id}`
  return attempt === null ? base : `${base} ${attempt}`
}

function TokenCounts({
  label,
  counts,
}: {
  label: string
  counts: PromptCacheTokenCounts | null
}): ReactElement {
  if (counts === null) return <p>{label} not recorded</p>
  return (
    <p>
      {label} input {countText(counts.input_tokens)} cached{' '}
      {countText(counts.cached_tokens)} write {countText(counts.write_tokens)}{' '}
      uncached {countText(counts.uncached_input_tokens)}
    </p>
  )
}

function GroupCard({
  group,
  selected,
  onSelect,
}: {
  group: PromptCacheGroup
  selected: boolean
  onSelect: () => void
}): ReactElement {
  const noTraffic = isNoTrafficGroup(group)
  const hitRate = ratioText(
    group.hit_rate_numerator,
    group.hit_rate_denominator,
    group.hit_rate,
    noTraffic
  )
  const tokenReuse = ratioText(
    group.token_reuse_numerator,
    group.token_reuse_denominator,
    group.token_reuse,
    noTraffic
  )
  const flags = trueRouteFlags(group.route)
  return (
    <article
      aria-label={`${group.provider} ${group.model}`}
      data-provider={group.provider ?? undefined}
      data-model={group.model ?? undefined}
      data-workload={group.workload}
      style={{ borderTop: '1px solid var(--border)', padding: '6px 0' }}
    >
      <button
        type='button'
        aria-pressed={selected}
        onClick={onSelect}
        style={windowButtonStyle(selected)}
      >
        Select {group.provider} {group.model}
      </button>
      <p>Provider {group.provider}</p>
      <p>Model {group.model}</p>
      <p>Alias {presentText(group.alias)}</p>
      <p>Account scope {presentText(group.account_scope)}</p>
      <p>Baseline {booleanText(group.baseline)}</p>
      <p>Attempt class {presentText(group.attempt_class)}</p>
      <p>Provenance {presentText(group.estimate_quality)}</p>
      <p>Route flags {flags.length > 0 ? flags.join(', ') : 'none'}</p>
      <p>Workload {group.workload}</p>
      <p>Phase {group.phase}</p>
      <p>History {group.history_kind}</p>
      <p>First follow-up {booleanText(group.first_followup)}</p>
      <p>
        measured/attempts {group.measured}/{group.attempts}
      </p>
      <p>
        Request hit rate{' '}
        <span data-testid='request-hit-rate'>{hitRate.text}</span>
      </p>
      {hitRate.smallSample ? <p>small sample</p> : null}
      <p>
        Input-token reuse{' '}
        <span data-testid='input-token-reuse'>{tokenReuse.text}</span>
      </p>
      {tokenReuse.smallSample ? <p>small sample</p> : null}
      <p>Unknown {countText(group.unknown)}</p>
      <p>Ineligible {countText(group.ineligible)}</p>
      <p>Uncached input tokens {countText(group.uncached_input_tokens)}</p>
      <p>Write tokens {countText(group.write_tokens)}</p>
      <p>Cached tokens {countText(group.cached_tokens)}</p>
      <p>
        Latency{' '}
        {typeof group.latency_ms === 'number'
          ? `${group.latency_ms} ms`
          : 'not recorded'}{' '}
        latency_samples {countText(group.latency_samples)}
      </p>
      <p>
        Estimated cost{' '}
        <span data-testid='estimated-cost'>
          {group.estimated_cost_usd == null
            ? 'unavailable'
            : String(group.estimated_cost_usd)}
        </span>
      </p>
      {group.price_basis != null && group.price_basis !== '' ? (
        <p>
          Price basis <span data-testid='price-basis'>{group.price_basis}</span>
        </p>
      ) : null}
      {typeof group.observed_cost_usd === 'number' ? (
        <p>Observed cost {String(group.observed_cost_usd)}</p>
      ) : null}
    </article>
  )
}

const SESSION_DIAGNOSTICS_ENDPOINT =
  '/api/shell/reports/usage/session-diagnostics'

const MAX_ENVIRONMENT_LENGTH = 128

/** Report `isBoundedFilterValue`: length 1..128, no `;`, no controls. */
function isBoundedEnvironment(value: string): boolean {
  if (
    value.length < 1 ||
    value.length > MAX_ENVIRONMENT_LENGTH ||
    value.includes(';')
  ) {
    return false
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 31 || code === 127) return false
  }
  return true
}

/**
 * Inclusive `from` and exclusive `to` as America/New_York calendar dates.
 * `to` is the end date only when `until` is that date's New York midnight.
 */
function dashboardCoveringDates(
  since: string,
  until: string
): { from: string; to: string } | null {
  const sinceMs = Date.parse(since)
  const untilMs = Date.parse(until)
  if (!Number.isFinite(sinceMs) || !Number.isFinite(untilMs)) return null
  const from = formatDashboardDate(new Date(sinceMs))
  const untilDate = formatDashboardDate(new Date(untilMs))
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(untilDate)
  ) {
    return null
  }
  const midnightMs = dashboardDateToUtcMs(untilDate)
  if (!Number.isFinite(midnightMs)) return null
  const to =
    untilMs === midnightMs ? untilDate : addDaysToDateString(untilDate, 1)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) return null
  return { from, to }
}

/** parseCsv trims and percent-decodes, so a changed scalar is not one id. */
function isExactSessionScalar(sessionId: string): boolean {
  if (sessionId === '' || sessionId.trim() !== sessionId) return false
  if (
    sessionId.includes(',') ||
    sessionId.includes('%') ||
    /\s/.test(sessionId)
  ) {
    return false
  }
  try {
    return decodeURIComponent(sessionId) === sessionId
  } catch {
    return false
  }
}

function optionalWords(value: unknown): string {
  if (typeof value !== 'string' || value === '') return 'not recorded'
  return value
}

function diagnosticRows(body: unknown): unknown[] {
  if (body === null || typeof body !== 'object') return []
  const record = body as { sessionDiagnostics?: unknown; rows?: unknown }
  if (Array.isArray(record.sessionDiagnostics)) return record.sessionDiagnostics
  if (Array.isArray(record.rows)) return record.rows
  return []
}

function diagnosticRowMatchesRequest(
  row: unknown,
  sessionId: string,
  environment: string
): boolean {
  if (row === null || typeof row !== 'object' || Array.isArray(row)) {
    return false
  }
  const record = row as { session_id?: unknown; environment?: unknown }
  return record.session_id === sessionId && record.environment === environment
}

/** One visible token. Rejects objects, blanks, and control characters. */
function safeEvidenceToken(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string' || value === '' || value.length > maxLength) {
    return null
  }
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) <= 31) return null
  }
  return value
}

function diagnosticFlagNames(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const names: string[] = []
  for (const entry of value) {
    const name = safeEvidenceToken(entry, 48)
    if (name === null || !/^[A-Za-z][A-Za-z0-9_.:-]*$/.test(name)) continue
    names.push(name)
  }
  return names
}

interface SessionEvidenceLine {
  provider: string | null
  model: string | null
  whenLabel: string | null
  flags: string[]
}

function sessionEvidenceLine(row: unknown): SessionEvidenceLine | null {
  if (row === null || typeof row !== 'object' || Array.isArray(row)) return null
  const record = row as Record<string, unknown>
  const start = safeEvidenceToken(record.start_time, 40)
  const created = safeEvidenceToken(record.created_at, 40)
  return {
    provider: safeEvidenceToken(record.provider, 128),
    model: safeEvidenceToken(record.model, 128),
    whenLabel:
      start !== null
        ? `start_time ${start}`
        : created !== null
          ? `created_at ${created}`
          : null,
    flags: diagnosticFlagNames(record.diagnostic_flags),
  }
}

function sessionEvidenceText(line: SessionEvidenceLine): string | null {
  const parts = [
    line.provider !== null ? `Provider ${line.provider}` : null,
    line.model !== null ? `Model ${line.model}` : null,
    line.whenLabel,
    line.flags.length > 0 ? `flags ${line.flags.join(' ')}` : null,
  ].filter((part): part is string => part !== null)
  return parts.length > 0 ? parts.join(' ') : null
}

function diagnosticRowMatchesCall(row: unknown, callId: string): boolean {
  if (row === null || typeof row !== 'object' || Array.isArray(row)) {
    return false
  }
  return (row as { litellm_call_id?: unknown }).litellm_call_id === callId
}

type SessionDiagnosticState =
  | { status: 'unavailable' }
  | { status: 'error'; message: string }
  | {
      status: 'ready'
      summary: string
      href: string
      lines: string[]
      callNote: string
    }

/** Long tokens wrap inside the panel instead of widening it. */
const FIT_STYLE = {
  minWidth: 0,
  maxWidth: '100%',
  overflowWrap: 'anywhere',
  whiteSpace: 'normal',
} as const

/** Keeps a long miss list from stretching the page below the filters. */
const DRILLDOWN_STYLE = {
  ...FIT_STYLE,
  maxHeight: 'min(28vh, 14rem)',
  overflowX: 'hidden',
  overflowY: 'auto',
} as const

/** Keeps a long group list from stretching the page below the filters. */
const GROUP_LIST_STYLE = {
  ...FIT_STYLE,
  maxHeight: 'min(32vh, 16rem)',
  overflowX: 'hidden',
  overflowY: 'auto',
} as const

/** Separate chips, matching the forecast filter row. */
const CHIP_GROUP_STYLE = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '4px',
  minWidth: 0,
  maxWidth: '100%',
  marginBottom: '4px',
} as const

const CHIP_STYLE = {
  display: 'inline-flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '4px',
  minWidth: 0,
  maxWidth: '100%',
  overflowWrap: 'anywhere',
  whiteSpace: 'normal',
  fontFamily: 'var(--font-mono)',
  fontSize: '9px',
  border: '1px solid var(--border)',
  background: 'transparent',
  color: 'var(--fg-muted)',
  padding: '2px 6px',
} as const

/**
 * About 12rem when the panel is wide. min(100%, 12rem) shrinks in the
 * sidebar column. The caption and the native control are separate rows
 * so the control can use the cell width.
 */
const FILTER_FIELDS_STYLE = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 12rem), 1fr))',
  gap: '4px',
  minWidth: 0,
  maxWidth: '100%',
} as const

const FILTER_LABEL_STYLE = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'stretch',
  gap: '2px',
  minWidth: 0,
  maxWidth: '100%',
  overflowWrap: 'anywhere',
} as const

/** A native select otherwise sizes to its longest option at 16px. */
const FILTER_CONTROL_STYLE = {
  boxSizing: 'border-box',
  minWidth: 0,
  maxWidth: '100%',
  width: '100%',
} as const

function windowButtonStyle(pressed: boolean): CSSProperties {
  return {
    ...CHIP_STYLE,
    borderColor: pressed ? 'var(--accent-chrome)' : 'var(--border)',
    color: pressed ? 'var(--fg)' : 'var(--fg-muted)',
  }
}

function DetailCard({
  detail,
  since,
  until,
  environment,
}: {
  detail: PromptCacheDetail
  since: string
  until: string
  environment: string
}): ReactElement {
  const [sessionState, setSessionState] =
    useState<SessionDiagnosticState | null>(null)

  async function openSessionDiagnostics(): Promise<void> {
    const sessionId = detail.session_id
    const covering = dashboardCoveringDates(since, until)
    if (
      typeof sessionId !== 'string' ||
      !isExactSessionScalar(sessionId) ||
      !isBoundedEnvironment(environment) ||
      covering === null
    ) {
      setSessionState({ status: 'unavailable' })
      return
    }
    const params = new URLSearchParams({
      from: covering.from,
      to: covering.to,
      session_id: sessionId,
      environment,
    })
    const href = `${SESSION_DIAGNOSTICS_ENDPOINT}?${params.toString()}`
    try {
      const response = await fetch(href, {
        headers: { Accept: 'application/json' },
      })
      const body = await readResponseJson(response)
      if (!response.ok) {
        setSessionState({
          status: 'error',
          message: `Session ${sessionId} error ${readErrorCode(body, response.status)}`,
        })
        return
      }
      const rows = diagnosticRows(body).filter((row) =>
        diagnosticRowMatchesRequest(row, sessionId, environment)
      )
      const callRows = rows.filter((row) =>
        diagnosticRowMatchesCall(row, detail.call_id)
      )
      const lines = callRows.flatMap((row) => {
        const line = sessionEvidenceLine(row)
        if (line === null) return []
        const text = sessionEvidenceText(line)
        return text === null ? [] : [text]
      })
      setSessionState({
        status: 'ready',
        summary: `Session ${sessionId} diagnostics ${rows.length}`,
        href,
        lines,
        callNote:
          callRows.length > 0
            ? 'call id matches litellm_call_id'
            : 'call diagnostics unavailable',
      })
    } catch {
      setSessionState({
        status: 'error',
        message: `Session ${sessionId} error session_diagnostics_fetch_failed`,
      })
    }
  }

  const limits = detail.evidence_limits ?? []
  const settings = detail.settings_changed ?? []
  const attempt = attemptText(detail.attempt_id)
  return (
    <article aria-label={`Call ${detail.call_id}`}>
      <p>Call {detail.call_id}</p>
      {attempt !== null ? <p>{attempt}</p> : null}
      <p>
        {detail.predecessor_call_id
          ? `Predecessor ${detail.predecessor_call_id}`
          : 'no predecessor'}
      </p>
      <p>Gap seconds {countText(detail.gap_seconds)}</p>
      <TokenCounts label='Current tokens' counts={detail.current} />
      <TokenCounts label='Predecessor tokens' counts={detail.predecessor} />
      <p>
        Settings changed {settings.length > 0 ? settings.join(', ') : 'none'}
      </p>
      <p>
        {typeof detail.first_divergence_index === 'number'
          ? `First divergence index ${detail.first_divergence_index}`
          : 'divergence not recorded'}
      </p>
      {detail.miss_reason != null && detail.miss_reason !== '' ? (
        <p>Miss reason {detail.miss_reason}</p>
      ) : limits.length > 0 ? (
        <p>Evidence gap {limits.join(', ')}</p>
      ) : (
        <p>Evidence limits not recorded</p>
      )}
      <p>Comparison reason {optionalWords(detail.comparison_reason)}</p>
      <p>Attributed cause {optionalWords(detail.attributed_cause)}</p>
      <p>Uncertainty {optionalWords(detail.uncertainty)}</p>
      <p>Observed difference {optionalWords(detail.observed_difference)}</p>
      <p>
        {typeof detail.session_id === 'string'
          ? `Session ${detail.session_id}`
          : 'session not recorded'}
      </p>
      <button
        type='button'
        aria-label={detailLinkLabel(detail)}
        onClick={() => {
          void openSessionDiagnostics()
        }}
        style={windowButtonStyle(false)}
      >
        Open session
      </button>
      {sessionState?.status === 'unavailable' ? (
        <p>diagnostics unavailable</p>
      ) : null}
      {sessionState?.status === 'error' ? <p>{sessionState.message}</p> : null}
      {sessionState?.status === 'ready' ? (
        <>
          <p>{sessionState.summary}</p>
          {sessionState.lines.map((line, index) => (
            <p key={`${index}:${line}`}>{line}</p>
          ))}
          <p>{sessionState.callNote}</p>
          <a href={sessionState.href}>Session diagnostics</a>
        </>
      ) : null}
      <p>Start time {detail.timing?.start_time ?? 'not recorded'}</p>
      <p>Route flags {trueRouteFlags(detail.route).join(', ') || 'none'}</p>
    </article>
  )
}

function SelectedScope({
  group,
  detailView,
  since,
  until,
  environment,
}: {
  group: PromptCacheGroup
  detailView: {
    details: PromptCacheDetail[]
    ambiguous: boolean
    limited: boolean
    loading: boolean
    error?: string
  }
  since: string
  until: string
  environment: string
}): ReactElement {
  return (
    <div role='region' aria-label='Selected scope' style={FIT_STYLE}>
      <p>Provider {group.provider}</p>
      <p>Model {group.model}</p>
      <p>Alias {presentText(group.alias)}</p>
      <p>Workload {group.workload}</p>
      <p>Phase {group.phase}</p>
      <p>
        measured/attempts {group.measured}/{group.attempts}
      </p>
      {detailView.loading ? <p>loading</p> : null}
      {detailView.error === 'prompt_cache_contract_unavailable' ? (
        <p>The published report is unavailable.</p>
      ) : null}
      {detailView.error !== undefined &&
      detailView.error !== 'prompt_cache_contract_unavailable' ? (
        <p>Report error {detailView.error}</p>
      ) : null}
      {detailView.ambiguous ? <p>detail scope is not unique</p> : null}
      {detailView.limited ? <p>The miss list is limited.</p> : null}
      {detailView.details.length > 0 ? (
        <div aria-label='Miss drill-down' style={DRILLDOWN_STYLE}>
          <h4>Miss drill-down</h4>
          {detailView.details.map((detail) => (
            <DetailCard
              key={`${detail.call_id}:${detail.timing?.start_time ?? ''}`}
              detail={detail}
              since={since}
              until={until}
              environment={environment}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function PromptCachePanel({
  report,
  now,
  loadError,
}: PromptCachePanelProps): ReactElement {
  const [windowId, setWindowId] = useState<WindowId>('24h')
  const [workloads, setWorkloads] = useState<string[]>(['ordinary'])
  const [provider, setProvider] = useState('all')
  const [model, setModel] = useState('all')
  const [alias, setAlias] = useState('all')
  const [routeFlag, setRouteFlag] = useState('all')
  const [environment, setEnvironment] = useState(PROMPT_CACHE_ENVIRONMENT)
  const [phase, setPhase] = useState('all')
  const [baseline, setBaseline] = useState('true')
  const [firstFollowup, setFirstFollowup] = useState('all')
  const [historyKind, setHistoryKind] = useState('all')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [remote, setRemote] = useState<RemotePromptCache | null>(null)
  const [detailRemote, setDetailRemote] = useState<RemotePromptCache | null>(
    null
  )
  const [capturedNow, setCapturedNow] = useState(() =>
    now !== undefined ? now : new Date().toISOString()
  )
  const clock = now ?? capturedNow

  const range = formatWindow(clock, WINDOW_MS[windowId])
  const workloadKey = [...workloads].sort().join(',')
  const requestKey = `${range.since}\u0000${range.until}\u0000${environment}\u0000${workloadKey}`
  const shouldFetch = report === undefined && loadError === undefined

  useEffect(() => {
    if (
      !shouldFetch ||
      workloadKey === '' ||
      !isBoundedEnvironment(environment)
    ) {
      return
    }
    const controller = new AbortController()
    let cancelled = false
    const requestedWorkloads = workloadKey.split(',')
    const key = requestKey
    const since = range.since
    const until = range.until
    const requestedEnvironment = environment
    const run = async (): Promise<void> => {
      try {
        const loaded = await Promise.all(
          requestedWorkloads.map(async (workload) => ({
            workload,
            report: await fetchPromptCacheReport(
              promptCacheRequestUrl(
                since,
                until,
                requestedEnvironment,
                workload
              ),
              controller.signal
            ),
          }))
        )
        if (cancelled) return
        setRemote({
          key,
          status: 'ready',
          report: mergePromptCacheReports(loaded, requestedEnvironment),
        })
      } catch (error) {
        if (cancelled || isAbortError(error)) return
        const code =
          error instanceof PromptCacheRequestError
            ? error.code
            : 'prompt_cache_fetch_failed'
        setRemote({ key, status: 'error', code })
      }
    }
    void run()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [
    shouldFetch,
    workloadKey,
    requestKey,
    range.since,
    range.until,
    environment,
  ])

  const activeReport =
    report !== undefined
      ? report
      : workloadKey === ''
        ? EMPTY_PROMPT_CACHE_REPORT
        : remote?.key === requestKey && remote.status === 'ready'
          ? (remote.report ?? null)
          : null
  const remoteError =
    report === undefined &&
    remote?.key === requestKey &&
    remote.status === 'error'
      ? remote.code
      : undefined
  const loading =
    shouldFetch &&
    isBoundedEnvironment(environment) &&
    workloadKey !== '' &&
    !(
      remote?.key === requestKey &&
      (remote.status === 'ready' || remote.status === 'error')
    )

  const filters = useMemo<FilterState>(
    () => ({
      workloads,
      provider,
      model,
      alias,
      routeFlag,
      environment,
      phase,
      baseline,
      firstFollowup,
      historyKind,
    }),
    [
      workloads,
      provider,
      model,
      alias,
      routeFlag,
      environment,
      phase,
      baseline,
      firstFollowup,
      historyKind,
    ]
  )

  const populationGroups = useMemo(() => {
    if (activeReport === null || loadError !== undefined) return []
    return activeReport.groups.filter((group) =>
      matchesBase(group, activeReport, filters)
    )
  }, [activeReport, loadError, filters])

  const visibleGroups = useMemo(
    () =>
      populationGroups.filter((group) => {
        if (filters.provider !== 'all' && group.provider !== filters.provider) {
          return false
        }
        if (filters.model !== 'all' && group.model !== filters.model)
          return false
        if (filters.alias !== 'all' && group.alias !== filters.alias)
          return false
        if (
          filters.routeFlag !== 'all' &&
          asRoute(group.route)[filters.routeFlag as RouteFlag] !== true
        ) {
          return false
        }
        return true
      }),
    [populationGroups, filters]
  )

  const selectedGroup = useMemo(() => {
    const clicked = visibleGroups.find(
      (group) => groupKey(group) === selectedKey
    )
    if (clicked !== undefined) return clicked
    if (filters.provider === 'all' || filters.model === 'all') return undefined
    const pair = visibleGroups.filter(
      (group) =>
        group.provider === filters.provider && group.model === filters.model
    )
    return pair.length === 1 ? pair[0] : undefined
  }, [visibleGroups, selectedKey, filters.provider, filters.model])

  const detailUrl = useMemo(() => {
    if (
      !shouldFetch ||
      !isBoundedEnvironment(environment) ||
      selectedGroup === undefined
    ) {
      return null
    }
    return promptCacheDetailUrl(
      range.since,
      range.until,
      environment,
      selectedGroup
    )
  }, [shouldFetch, selectedGroup, range.since, range.until, environment])

  useEffect(() => {
    if (detailUrl === null) return
    const controller = new AbortController()
    let cancelled = false
    const key = detailUrl
    const run = async (): Promise<void> => {
      try {
        const loaded = await fetchPromptCacheReport(
          detailUrl,
          controller.signal
        )
        if (cancelled) return
        setDetailRemote({ key, status: 'ready', report: loaded })
      } catch (error) {
        if (cancelled || isAbortError(error)) return
        const code =
          error instanceof PromptCacheRequestError
            ? error.code
            : 'prompt_cache_fetch_failed'
        setDetailRemote({ key, status: 'error', code })
      }
    }
    void run()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [detailUrl])

  const providerOptions = uniqueSorted(
    populationGroups.map((group) => group.provider)
  )
  const modelOptions = uniqueSorted(
    populationGroups
      .filter(
        (group) =>
          filters.provider === 'all' || group.provider === filters.provider
      )
      .map((group) => group.model)
  )
  const aliasOptions = uniqueSorted(
    populationGroups.map((group) => group.alias)
  )

  const detailView = ((): {
    details: PromptCacheDetail[]
    ambiguous: boolean
    limited: boolean
    loading: boolean
    error?: string
  } => {
    if (
      selectedGroup === undefined ||
      activeReport === null ||
      loadError !== undefined
    ) {
      return { details: [], ambiguous: false, limited: false, loading: false }
    }
    if (!shouldFetch) {
      return {
        ...detailSelection(activeReport, selectedGroup, false),
        loading: false,
      }
    }
    if (detailUrl === null || detailRemote?.key !== detailUrl) {
      return { details: [], ambiguous: false, limited: false, loading: true }
    }
    if (detailRemote.status === 'error') {
      return {
        details: [],
        ambiguous: false,
        limited: false,
        loading: false,
        error: detailRemote.code,
      }
    }
    return {
      ...detailSelection(
        detailRemote.report ?? EMPTY_PROMPT_CACHE_REPORT,
        selectedGroup,
        true
      ),
      loading: false,
    }
  })()

  function toggleWorkload(workload: string): void {
    setWorkloads((current) =>
      current.includes(workload)
        ? current.filter((item) => item !== workload)
        : [...current, workload]
    )
  }

  const contractMissing =
    loadError === 'prompt_cache_contract_unavailable' ||
    remoteError === 'prompt_cache_contract_unavailable'
  const otherError =
    remoteError !== undefined &&
    remoteError !== 'prompt_cache_contract_unavailable'
      ? remoteError
      : undefined
  const showGroups =
    activeReport !== null && !contractMissing && otherError === undefined
  const coverageRows = coverageEntries(showGroups ? activeReport : null)
  const groupsTruncated = coverageRows.some(
    (row) => row.coverage.truncation?.groups === true
  )
  const detailsTruncated = coverageRows.some(
    (row) => row.coverage.truncation?.details === true
  )
  const summary = showGroups ? activeReport.summary : undefined
  const groupCardsLimited = groupCardsAreLimitedSlice(summary, groupsTruncated)
  const missListLimited = missListIsLimited(summary, detailsTruncated)
  const clientFiltered =
    activeReport !== null &&
    showGroups &&
    visibleGroups.length < activeReport.groups.length
  const diagnosticSince =
    activeReport?.since !== undefined ? activeReport.since : range.since
  const diagnosticUntil =
    activeReport?.until !== undefined ? activeReport.until : range.until

  return (
    <section
      aria-label='Prompt cache'
      style={{
        marginTop: '10px',
        fontFamily: 'var(--font-mono)',
        fontSize: '12px',
        color: 'var(--fg)',
        ...FIT_STYLE,
      }}
    >
      <h3
        style={{
          fontSize: 'clamp(9px, 0.5vw, 12px)',
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          color: 'var(--accent-chrome)',
        }}
      >
        Prompt cache
      </h3>
      <div role='group' aria-label='Window' style={CHIP_GROUP_STYLE}>
        {WINDOW_IDS.map((id) => {
          const pressed = windowId === id
          return (
            <button
              key={id}
              type='button'
              aria-pressed={pressed}
              onClick={() => {
                if (now === undefined && windowId !== id) {
                  setCapturedNow(new Date().toISOString())
                }
                setWindowId(id)
              }}
              style={windowButtonStyle(pressed)}
            >
              {id}
            </button>
          )
        })}
      </div>
      <p data-testid='prompt-cache-window'>
        since <span data-testid='prompt-cache-since'>{range.since}</span> until{' '}
        <span data-testid='prompt-cache-until'>{range.until}</span>
      </p>
      {contractMissing ? (
        <p>The published report is unavailable.</p>
      ) : (
        <>
          <div role='group' aria-label='Workload' style={CHIP_GROUP_STYLE}>
            {POPULATIONS.map((population) => (
              <label key={population.workload} style={CHIP_STYLE}>
                <input
                  type='checkbox'
                  name='prompt-cache-workload'
                  value={population.workload}
                  checked={workloads.includes(population.workload)}
                  onChange={() => toggleWorkload(population.workload)}
                />
                {population.label}
              </label>
            ))}
          </div>
          <div style={FILTER_FIELDS_STYLE}>
            <label style={FILTER_LABEL_STYLE}>
              Provider
              <select
                aria-label='Provider'
                value={provider}
                onChange={(event) => setProvider(event.target.value)}
                style={FILTER_CONTROL_STYLE}
              >
                <option value='all'>All providers</option>
                {providerOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            <label style={FILTER_LABEL_STYLE}>
              Model
              <select
                aria-label='Model'
                value={model}
                onChange={(event) => setModel(event.target.value)}
                style={FILTER_CONTROL_STYLE}
              >
                <option value='all'>All models</option>
                {modelOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            <label style={FILTER_LABEL_STYLE}>
              Alias
              <select
                aria-label='Alias'
                value={alias}
                onChange={(event) => setAlias(event.target.value)}
                style={FILTER_CONTROL_STYLE}
              >
                <option value='all'>All aliases</option>
                {aliasOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            <label style={FILTER_LABEL_STYLE}>
              Route flag
              <select
                aria-label='Route flag'
                value={routeFlag}
                onChange={(event) => setRouteFlag(event.target.value)}
                style={FILTER_CONTROL_STYLE}
              >
                <option value='all'>All route flags</option>
                {ROUTE_FLAGS.map((flag) => (
                  <option key={flag} value={flag}>
                    {flag}
                  </option>
                ))}
              </select>
            </label>
            <label style={FILTER_LABEL_STYLE}>
              Environment
              <input
                aria-label='Environment'
                value={environment}
                onChange={(event) => setEnvironment(event.target.value)}
                style={FILTER_CONTROL_STYLE}
              />
            </label>
            <label style={FILTER_LABEL_STYLE}>
              Phase
              <select
                aria-label='Phase'
                value={phase}
                onChange={(event) => setPhase(event.target.value)}
                style={FILTER_CONTROL_STYLE}
              >
                <option value='all'>All phases</option>
                {PHASES.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            <label style={FILTER_LABEL_STYLE}>
              Baseline
              <select
                aria-label='Baseline'
                value={baseline}
                onChange={(event) => setBaseline(event.target.value)}
                style={FILTER_CONTROL_STYLE}
              >
                <option value='true'>baseline</option>
                <option value='false'>non-baseline</option>
                <option value='all'>all</option>
              </select>
            </label>
            <label style={FILTER_LABEL_STYLE}>
              First follow-up
              <select
                aria-label='First follow-up'
                value={firstFollowup}
                onChange={(event) => setFirstFollowup(event.target.value)}
                style={FILTER_CONTROL_STYLE}
              >
                <option value='all'>All follow-ups</option>
                <option value='first'>first follow-up</option>
                <option value='later'>later</option>
                <option value='unknown'>unknown</option>
              </select>
            </label>
            <label style={FILTER_LABEL_STYLE}>
              History
              <select
                aria-label='History'
                value={historyKind}
                onChange={(event) => setHistoryKind(event.target.value)}
                style={FILTER_CONTROL_STYLE}
              >
                <option value='all'>All history kinds</option>
                {HISTORY_KINDS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {otherError !== undefined ? <p>Report error {otherError}</p> : null}
          {showGroups
            ? coverageRows.map((row) => (
                <div
                  key={row.workload === '' ? 'report' : row.workload}
                  data-testid='prompt-cache-coverage'
                  {...(row.workload !== ''
                    ? { 'data-workload': row.workload }
                    : {})}
                >
                  {row.workload !== '' ? <p>Workload {row.workload}</p> : null}
                  <p>Completeness {row.coverage.completeness}</p>
                  <p>
                    {coverageIsTruncated(row.coverage)
                      ? 'truncated'
                      : 'not truncated'}
                  </p>
                  <p>
                    Gaps{' '}
                    {row.coverage.gaps.length > 0
                      ? row.coverage.gaps.map((gap) => gap.kind).join(', ')
                      : 'none'}
                  </p>
                  {coverageIsPartial(row.coverage) ? <p>partial</p> : null}
                </div>
              ))
            : null}
          {showGroups && (groupCardsLimited || missListLimited) && summary ? (
            <div data-testid='prompt-cache-limited-slice'>
              {groupCardsLimited ? (
                <p>The group cards are a limited slice.</p>
              ) : null}
              <p>
                Groups {countText(summary.groups_returned)}/
                {countText(summary.groups_total)}.
              </p>
              {missListLimited ? (
                <p>
                  The miss list is limited. Details{' '}
                  {countText(summary.details_returned)}/
                  {countText(summary.details_total)}.
                </p>
              ) : null}
              {groupCardsLimited && !clientFiltered ? (
                <p>
                  Measured {countText(summary.measured)}. Hits{' '}
                  {countText(summary.hits)}. Misses {countText(summary.misses)}.
                </p>
              ) : null}
            </div>
          ) : null}
          {clientFiltered ? <p>The visible cards are filtered.</p> : null}
          {selectedGroup !== undefined ? (
            <SelectedScope
              group={selectedGroup}
              detailView={detailView}
              since={diagnosticSince}
              until={diagnosticUntil}
              environment={environment}
            />
          ) : null}
          {showGroups && visibleGroups.length > 0 ? (
            <div
              role='region'
              aria-label='Prompt cache groups'
              style={GROUP_LIST_STYLE}
            >
              {visibleGroups.map((group) => (
                <GroupCard
                  key={groupKey(group)}
                  group={group}
                  selected={
                    selectedGroup !== undefined &&
                    groupKey(selectedGroup) === groupKey(group)
                  }
                  onSelect={() => {
                    const key = groupKey(group)
                    setSelectedKey((current) => (current === key ? null : key))
                  }}
                />
              ))}
            </div>
          ) : loading ? (
            <p>loading</p>
          ) : otherError !== undefined ||
            !isBoundedEnvironment(environment) ? null : (
            <p>
              {emptyVisibleMessage(
                filters,
                activeReport?.summary,
                clientFiltered
              )}
            </p>
          )}
        </>
      )}
    </section>
  )
}
