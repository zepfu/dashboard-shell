/**
 * Prompt-cache windows, populations, and published-field miss drill-down.
 * Rates come from the report. When `now` is omitted, one timestamp is
 * captured at mount and replaced only when the operator changes the window.
 */
import { useEffect, useMemo, useState, type ReactElement } from 'react'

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
  provider: string
  model: string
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
  session_id: string
  gap_seconds: number | null
  outcome: string
  miss_reason: string | null
  settings_changed: string[]
  evidence_limits: string[]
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

function ratioText(
  numerator: number | null,
  denominator: number | null,
  noTraffic: boolean
): { text: string; smallSample: boolean } {
  if (noTraffic) return { text: 'no traffic', smallSample: false }
  if (numerator == null || denominator == null || denominator <= 0) {
    return { text: 'partial', smallSample: false }
  }
  return {
    text: `${numerator}/${denominator}`,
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

function cardsAreLimitedSlice(
  summary: PromptCacheSummary | undefined,
  coverage: PromptCacheCoverage | undefined
): boolean {
  if (summary === undefined) return false
  return (
    summary.groups_total !== summary.groups_returned ||
    summary.details_total !== summary.details_returned ||
    coverage?.completeness === 'truncated'
  )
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
  if (filters.baseline !== 'all' && group.baseline !== true) return false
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
    workload: group.workload,
    details: 'true',
    group_limit: PROMPT_CACHE_GROUP_LIMIT,
    limit: PROMPT_CACHE_DETAIL_LIMIT,
    provider: group.provider,
    model: group.model,
    endpoint: group.endpoint ?? '',
    phase: group.phase,
  })
  if (group.alias != null) params.set('alias', group.alias)
  if (group.account_scope != null) {
    params.set('account_scope', group.account_scope)
  }
  if (group.revision != null) params.set('revision', group.revision)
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
  reports: PromptCacheReport[],
  requestedEnvironment: string
): PromptCacheReport {
  const summary = reports.length === 1 ? reports[0]?.summary : undefined
  const since = reports.find((item) => item.since !== undefined)?.since
  const until = reports.find((item) => item.until !== undefined)?.until
  return {
    schema_version: 1,
    environment: requestedEnvironment,
    ...(summary !== undefined ? { summary } : {}),
    ...(since !== undefined ? { since } : {}),
    ...(until !== undefined ? { until } : {}),
    groups: reports.flatMap((item) => item.groups),
    details: reports.flatMap((item) => item.details),
    coverage: reports.find((item) => item.coverage !== undefined)?.coverage,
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

function detailSelection(
  report: PromptCacheReport,
  group: PromptCacheGroup,
  nullFiltersAreUnscoped: boolean
): { details: PromptCacheDetail[]; ambiguous: boolean } {
  const misses = report.details.filter((detail) => detail.outcome === 'miss')
  if (typeof group.group_ref === 'string' && group.group_ref !== '') {
    return {
      details: misses.filter((detail) => detail.group_ref === group.group_ref),
      ambiguous: false,
    }
  }
  const unique = detailResponseIsUnique(report, group)
  if (nullFiltersAreUnscoped && nullFilterOmitted(group) && !unique) {
    return { details: [], ambiguous: true }
  }
  if (unique) {
    return {
      details: misses.filter(
        (detail) =>
          !detailIsFullyIdentified(detail) || sameIdentity(detail, group)
      ),
      ambiguous: false,
    }
  }
  const identified = misses.filter(
    (detail) => detailIsFullyIdentified(detail) && sameIdentity(detail, group)
  )
  if (identified.length > 0) return { details: identified, ambiguous: false }
  return { details: [], ambiguous: true }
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
  const base = `Session ${detail.session_id} call ${detail.call_id}`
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
    noTraffic
  )
  const tokenReuse = ratioText(
    group.token_reuse_numerator,
    group.token_reuse_denominator,
    noTraffic
  )
  const flags = trueRouteFlags(group.route)
  return (
    <article
      aria-label={`${group.provider} ${group.model}`}
      data-provider={group.provider}
      data-model={group.model}
      data-workload={group.workload}
      style={{ borderTop: '1px solid var(--border)', padding: '6px 0' }}
    >
      <button type='button' aria-pressed={selected} onClick={onSelect}>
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

function diagnosticRowCount(body: unknown): number {
  if (body === null || typeof body !== 'object') return 0
  const record = body as {
    sessionDiagnostics?: unknown
    rows?: unknown
    count?: unknown
  }
  if (Array.isArray(record.sessionDiagnostics)) {
    return record.sessionDiagnostics.length
  }
  if (Array.isArray(record.rows)) return record.rows.length
  if (typeof record.count === 'number' && Number.isFinite(record.count)) {
    return record.count
  }
  return 0
}

function DetailCard({
  detail,
  since,
  until,
}: {
  detail: PromptCacheDetail
  since: string
  until: string
}): ReactElement {
  const [sessionResult, setSessionResult] = useState<string | null>(null)

  async function openSessionDiagnostics(): Promise<void> {
    const params = new URLSearchParams({
      from: since,
      to: until,
      session_id: detail.session_id,
    })
    try {
      const response = await fetch(
        `${SESSION_DIAGNOSTICS_ENDPOINT}?${params.toString()}`,
        { headers: { Accept: 'application/json' } }
      )
      const body = await readResponseJson(response)
      if (!response.ok) {
        setSessionResult(
          `Session ${detail.session_id} error ${readErrorCode(body, response.status)}`
        )
        return
      }
      setSessionResult(
        `Session ${detail.session_id} diagnostics ${diagnosticRowCount(body)}`
      )
    } catch {
      setSessionResult(
        `Session ${detail.session_id} error session_diagnostics_fetch_failed`
      )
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
      <p>Session {detail.session_id}</p>
      <button
        type='button'
        aria-label={detailLinkLabel(detail)}
        onClick={() => {
          void openSessionDiagnostics()
        }}
      >
        Open session
      </button>
      {sessionResult !== null ? <p>{sessionResult}</p> : null}
      <p>Start time {detail.timing?.start_time ?? 'not recorded'}</p>
      <p>Route flags {trueRouteFlags(detail.route).join(', ') || 'none'}</p>
    </article>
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
    if (!shouldFetch || workloadKey === '') return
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
          requestedWorkloads.map((workload) =>
            fetchPromptCacheReport(
              promptCacheRequestUrl(
                since,
                until,
                requestedEnvironment,
                workload
              ),
              controller.signal
            )
          )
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
    if (!shouldFetch || selectedGroup === undefined) return null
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
    loading: boolean
    error?: string
  } => {
    if (
      selectedGroup === undefined ||
      activeReport === null ||
      loadError !== undefined
    ) {
      return { details: [], ambiguous: false, loading: false }
    }
    if (!shouldFetch) {
      return {
        ...detailSelection(activeReport, selectedGroup, false),
        loading: false,
      }
    }
    if (detailUrl === null || detailRemote?.key !== detailUrl) {
      return { details: [], ambiguous: false, loading: true }
    }
    if (detailRemote.status === 'error') {
      return {
        details: [],
        ambiguous: false,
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
  const coverage = activeReport?.coverage

  return (
    <section
      aria-label='Prompt cache'
      style={{
        marginTop: '10px',
        fontFamily: 'var(--font-mono)',
        fontSize: '12px',
        color: 'var(--fg)',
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
      <div role='group' aria-label='Window'>
        {WINDOW_IDS.map((id) => (
          <button
            key={id}
            type='button'
            aria-pressed={windowId === id}
            onClick={() => {
              if (now === undefined && windowId !== id) {
                setCapturedNow(new Date().toISOString())
              }
              setWindowId(id)
            }}
          >
            {id}
          </button>
        ))}
      </div>
      <p data-testid='prompt-cache-window'>
        since <span data-testid='prompt-cache-since'>{range.since}</span> until{' '}
        <span data-testid='prompt-cache-until'>{range.until}</span>
      </p>
      {contractMissing ? (
        <p>The published report is unavailable.</p>
      ) : otherError !== undefined ? (
        <p>Report error {otherError}</p>
      ) : (
        <>
          <div role='group' aria-label='Workload'>
            {POPULATIONS.map((population) => (
              <label key={population.workload}>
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
          <label>
            Provider
            <select
              aria-label='Provider'
              value={provider}
              onChange={(event) => setProvider(event.target.value)}
            >
              <option value='all'>All providers</option>
              {providerOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label>
            Model
            <select
              aria-label='Model'
              value={model}
              onChange={(event) => setModel(event.target.value)}
            >
              <option value='all'>All models</option>
              {modelOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label>
            Alias
            <select
              aria-label='Alias'
              value={alias}
              onChange={(event) => setAlias(event.target.value)}
            >
              <option value='all'>All aliases</option>
              {aliasOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label>
            Route flag
            <select
              aria-label='Route flag'
              value={routeFlag}
              onChange={(event) => setRouteFlag(event.target.value)}
            >
              <option value='all'>All route flags</option>
              {ROUTE_FLAGS.map((flag) => (
                <option key={flag} value={flag}>
                  {flag}
                </option>
              ))}
            </select>
          </label>
          <label>
            Environment
            <input
              aria-label='Environment'
              value={environment}
              onChange={(event) => setEnvironment(event.target.value)}
            />
          </label>
          <label>
            Phase
            <select
              aria-label='Phase'
              value={phase}
              onChange={(event) => setPhase(event.target.value)}
            >
              <option value='all'>All phases</option>
              {PHASES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label>
            Baseline
            <select
              aria-label='Baseline'
              value={baseline}
              onChange={(event) => setBaseline(event.target.value)}
            >
              <option value='true'>baseline</option>
              <option value='all'>all</option>
            </select>
          </label>
          <label>
            First follow-up
            <select
              aria-label='First follow-up'
              value={firstFollowup}
              onChange={(event) => setFirstFollowup(event.target.value)}
            >
              <option value='all'>All follow-ups</option>
              <option value='first'>first follow-up</option>
              <option value='later'>later</option>
              <option value='unknown'>unknown</option>
            </select>
          </label>
          <label>
            History
            <select
              aria-label='History'
              value={historyKind}
              onChange={(event) => setHistoryKind(event.target.value)}
            >
              <option value='all'>All history kinds</option>
              {HISTORY_KINDS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          {showGroups && coverage !== undefined ? (
            <div data-testid='prompt-cache-coverage'>
              <p>Completeness {coverage.completeness}</p>
              <p>
                {coverageIsTruncated(coverage) ? 'truncated' : 'not truncated'}
              </p>
              <p>
                Gaps{' '}
                {coverage.gaps.length > 0
                  ? coverage.gaps.map((gap) => gap.kind).join(', ')
                  : 'none'}
              </p>
              {coverageIsPartial(coverage) ? <p>partial</p> : null}
            </div>
          ) : null}
          {showGroups &&
          activeReport?.summary !== undefined &&
          cardsAreLimitedSlice(activeReport.summary, coverage) ? (
            <p data-testid='prompt-cache-limited-slice'>
              The cards are a limited slice. Measured{' '}
              {countText(activeReport.summary.measured)}. Hits{' '}
              {countText(activeReport.summary.hits)}. Misses{' '}
              {countText(activeReport.summary.misses)}. Groups{' '}
              {countText(activeReport.summary.groups_returned)}/
              {countText(activeReport.summary.groups_total)}.
            </p>
          ) : null}
          {showGroups && visibleGroups.length > 0 ? (
            visibleGroups.map((group) => (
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
            ))
          ) : loading ? (
            <p>loading</p>
          ) : showGroups &&
            typeof activeReport?.summary?.measured === 'number' &&
            activeReport.summary.measured > 0 ? (
            <p>the returned page has no matching cards</p>
          ) : (
            <p>no traffic</p>
          )}
          {showGroups && detailView.loading ? <p>loading</p> : null}
          {showGroups &&
          detailView.error === 'prompt_cache_contract_unavailable' ? (
            <p>The published report is unavailable.</p>
          ) : null}
          {showGroups &&
          detailView.error !== undefined &&
          detailView.error !== 'prompt_cache_contract_unavailable' ? (
            <p>Report error {detailView.error}</p>
          ) : null}
          {showGroups && detailView.ambiguous ? (
            <p>detail scope is not unique</p>
          ) : null}
          {showGroups && detailView.details.length > 0 ? (
            <div aria-label='Miss drill-down'>
              <h4>Miss drill-down</h4>
              {detailView.details.map((detail) => (
                <DetailCard
                  key={`${detail.call_id}:${detail.timing?.start_time ?? ''}`}
                  detail={detail}
                  since={range.since}
                  until={range.until}
                />
              ))}
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}
