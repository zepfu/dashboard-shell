import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPOSITORY_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
)

const DEFAULT_PROMPT_CACHE_REPORT_SQL =
  '/home/zepfu/projects/litellm/scripts/prompt_cache_report.sql'
const MAX_WINDOW_MS = 31 * 24 * 60 * 60 * 1000
const MAX_FILTER_LENGTH = 128
const MAX_SHORT_STRING_LENGTH = 128
const MAX_LOOKBACK_SECONDS = 86_400
const CONTROL_CHARACTER = /[\u0000-\u001F\u007F]/
const UTC_INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:Z|\+00:00)$/

const OPTIONAL_FILTERS = [
  'provider',
  'model',
  'endpoint',
  'alias',
  'account_scope',
  'revision',
  'workload',
  'phase',
  'session_id',
  'attempt_id',
]
const INTEGER_FILTERS = ['lookbehind_seconds', 'comparison_gap_seconds']
const ALLOWED_PARAMETERS = new Set([
  'since',
  'until',
  'environment',
  'details',
  'limit',
  'group_limit',
  ...OPTIONAL_FILTERS,
  ...INTEGER_FILTERS,
])
const GROUP_REF_PATTERN = /^[0-9a-f]{32}$/
const COMPLETENESS_VALUES = new Set(['complete', 'truncated', 'gapped'])
const ROUTE_FLAGS = ['paid', 'free', 'direct', 'aliased', 'codex_via_grok']
const TOKEN_COUNT_FIELDS = ['input_tokens', 'cached_tokens', 'write_tokens']
const SUMMARY_FIELDS = [
  'attempts',
  'measured',
  'hits',
  'misses',
  'unknown',
  'ineligible',
  'groups_total',
  'groups_returned',
  'details_total',
  'details_returned',
  'conflict_attempts',
  'prefix_change_measured',
  'unexplained_prefix_changes',
]

function invalidFilter() {
  return { ok: false, status: 400, error: 'invalid_filter' }
}

function isUtcInstant(value) {
  if (typeof value !== 'string' || !UTC_INSTANT.test(value)) return false
  const match = UTC_INSTANT.exec(value)
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed) || !match) return false
  const date = new Date(parsed)
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
  )
}

function isBoundedFilterValue(value) {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= MAX_FILTER_LENGTH &&
    !value.includes(';') &&
    !CONTROL_CHARACTER.test(value)
  )
}

export function parsePromptCacheFilters(searchParams) {
  const keys = [...searchParams.keys()]
  if (new Set(keys).size !== keys.length) return invalidFilter()
  for (const key of keys) {
    if (!ALLOWED_PARAMETERS.has(key)) return invalidFilter()
    const value = searchParams.get(key)
    if (typeof value !== 'string' || value.includes(';')) return invalidFilter()
    if (CONTROL_CHARACTER.test(value)) return invalidFilter()
  }

  const since = searchParams.get('since')
  const until = searchParams.get('until')
  const environment = searchParams.get('environment')
  if (!isUtcInstant(since) || !isUtcInstant(until)) return invalidFilter()
  if (!isBoundedFilterValue(environment)) return invalidFilter()
  const sinceMs = Date.parse(since)
  const untilMs = Date.parse(until)
  if (!(untilMs > sinceMs) || untilMs - sinceMs > MAX_WINDOW_MS) {
    return invalidFilter()
  }

  const filter = {
    since,
    until,
    environment,
  }
  for (const key of OPTIONAL_FILTERS) {
    if (!searchParams.has(key)) continue
    const value = searchParams.get(key)
    if (!isBoundedFilterValue(value)) return invalidFilter()
    // Dashboard CSV filters split session_id. This caller must not keep a
    // comma-separated value as one equality selection.
    if (key === 'session_id' && value.includes(',')) return invalidFilter()
    filter[key] = value
  }

  let details = false
  if (searchParams.has('details')) {
    const value = searchParams.get('details')
    if (value === 'true' || value === '1') details = true
    else if (value === 'false' || value === '0') details = false
    else return invalidFilter()
  }

  let limit = 50
  if (searchParams.has('limit')) {
    const parsed = parseBoundedInteger(searchParams.get('limit'), 1, 200)
    if (parsed === null) return invalidFilter()
    limit = parsed
  }

  filter.details = details
  filter.limit = limit
  if (searchParams.has('group_limit')) {
    const parsed = parseBoundedInteger(searchParams.get('group_limit'), 1, 2000)
    if (parsed === null) return invalidFilter()
    filter.group_limit = parsed
  }
  for (const key of INTEGER_FILTERS) {
    if (!searchParams.has(key)) continue
    const parsed = parseBoundedInteger(
      searchParams.get(key),
      0,
      MAX_LOOKBACK_SECONDS
    )
    if (parsed === null) return invalidFilter()
    filter[key] = parsed
  }
  return { ok: true, value: filter }
}

function parseBoundedInteger(value, minimum, maximum) {
  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) return null
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || String(parsed) !== value) return null
  if (parsed < minimum || parsed > maximum) return null
  return parsed
}

function sqlPathRejected() {
  return { ok: false, status: 400, error: 'sql_path_rejected' }
}

function sqlContractUnavailable() {
  return {
    ok: false,
    status: 503,
    error: 'prompt_cache_contract_unavailable',
  }
}

function containsForbiddenSqlRoot(filePath) {
  const normalized = String(filePath).replaceAll('\\', '/')
  if (
    normalized.includes('/.workspace/') ||
    normalized.includes('/worktrees/')
  ) {
    return true
  }
  const resolved = path.resolve(String(filePath))
  return (
    resolved === REPOSITORY_ROOT ||
    resolved.startsWith(`${REPOSITORY_ROOT}${path.sep}`)
  )
}

function isSingleSqlStatement(text) {
  if (typeof text !== 'string' || !text.trim()) return false
  const withoutTrailingSemicolon = text.trim().replace(/;\s*$/, '')
  if (!withoutTrailingSemicolon.trim()) return false
  return !withoutTrailingSemicolon.includes(';')
}

export function resolvePromptCacheSqlPath(env = process.env) {
  const configured = env?.PROMPT_CACHE_REPORT_SQL
  if (typeof configured === 'string' && configured.trim()) {
    return configured.trim()
  }
  return DEFAULT_PROMPT_CACHE_REPORT_SQL
}

export async function readPromptCacheSql(env = process.env) {
  const requestedPath = path.resolve(resolvePromptCacheSqlPath(env))
  if (path.basename(requestedPath) !== 'prompt_cache_report.sql') {
    return sqlPathRejected()
  }
  if (containsForbiddenSqlRoot(requestedPath)) return sqlPathRejected()

  let resolvedPath
  try {
    resolvedPath = await realpath(requestedPath)
  } catch (error) {
    if (error && error.code === 'ENOENT') return sqlContractUnavailable()
    return sqlContractUnavailable()
  }
  if (
    path.basename(resolvedPath) !== 'prompt_cache_report.sql' ||
    containsForbiddenSqlRoot(resolvedPath)
  ) {
    return sqlPathRejected()
  }

  let sql
  try {
    sql = await readFile(resolvedPath, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return sqlContractUnavailable()
    return sqlContractUnavailable()
  }
  if (!isSingleSqlStatement(sql)) {
    return { ok: false, status: 500, error: 'sql_contract_rejected' }
  }
  return { ok: true, sql }
}

function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function stringOrNull(value) {
  return typeof value === 'string' || value === null ? value : null
}

function groupRefOrNull(value) {
  return typeof value === 'string' && GROUP_REF_PATTERN.test(value)
    ? value
    : null
}

function shortStringOrNull(value) {
  if (typeof value !== 'string') return null
  if (value.length < 1 || value.length > MAX_SHORT_STRING_LENGTH) return null
  if (CONTROL_CHARACTER.test(value)) return null
  return value
}

function booleanOrNull(value) {
  return typeof value === 'boolean' || value === null ? value : null
}

function pushGap(gaps, gap) {
  if (!gaps.includes(gap)) gaps.push(gap)
}

function normalizeRatio(value, gaps) {
  if (value == null) return null
  if (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
  ) {
    return value
  }
  pushGap(gaps, 'ratio_rejected')
  return null
}

function sanitizeRoute(value) {
  if (value == null) return null
  if (typeof value !== 'object' || Array.isArray(value)) return null
  const route = {}
  for (const key of ROUTE_FLAGS) {
    const flag = value[key]
    route[key] = flag === undefined ? null : booleanOrNull(flag)
  }
  return route
}

function sanitizeShortStrings(value) {
  if (!Array.isArray(value)) return []
  const strings = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    if (entry.length < 1 || entry.length > MAX_SHORT_STRING_LENGTH) continue
    if (CONTROL_CHARACTER.test(entry)) continue
    strings.push(entry)
  }
  return strings
}

function sanitizeTokenCounts(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const counts = {}
  for (const key of TOKEN_COUNT_FIELDS) {
    counts[key] = finiteOrNull(value[key])
  }
  return counts
}

function sanitizeTiming(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return {
    start_time: stringOrNull(value.start_time),
    predecessor_end_time: stringOrNull(value.predecessor_end_time),
  }
}

function readFirstFollowup(value, gaps) {
  if (typeof value === 'boolean' || value === null) return value
  if (value === undefined) return null
  pushGap(gaps, 'first_followup_rejected')
  return null
}

function sanitizeGroup(source, gaps) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    pushGap(gaps, 'measured_rejected')
    return null
  }
  const measured = finiteOrNull(source.measured)
  const hits = finiteOrNull(source.hits)
  const misses = finiteOrNull(source.misses)
  const hitRate = normalizeRatio(source.hit_rate, gaps)
  const tokenReuse = normalizeRatio(source.token_reuse, gaps)
  const firstFollowup = readFirstFollowup(source.first_followup, gaps)
  if (
    measured === null ||
    hits === null ||
    misses === null ||
    measured !== hits + misses
  ) {
    pushGap(gaps, 'measured_rejected')
    return null
  }

  return {
    provider: stringOrNull(source.provider),
    model: stringOrNull(source.model),
    endpoint: stringOrNull(source.endpoint),
    workload: stringOrNull(source.workload),
    workload_source: stringOrNull(source.workload_source),
    phase: stringOrNull(source.phase),
    first_followup: firstFollowup,
    history_kind: stringOrNull(source.history_kind),
    history_confidence: stringOrNull(source.history_confidence),
    history_reason: stringOrNull(source.history_reason),
    attempt_class: stringOrNull(source.attempt_class),
    baseline: booleanOrNull(
      source.baseline === undefined ? null : source.baseline
    ),
    scope_break: booleanOrNull(
      source.scope_break === undefined ? null : source.scope_break
    ),
    route: sanitizeRoute(source.route),
    alias: stringOrNull(source.alias),
    account_scope: stringOrNull(source.account_scope),
    revision: stringOrNull(source.revision),
    group_ref: groupRefOrNull(source.group_ref),
    estimate_quality: stringOrNull(source.estimate_quality),
    attempts: finiteOrNull(source.attempts),
    measured,
    hits,
    misses,
    unknown: finiteOrNull(source.unknown),
    ineligible: finiteOrNull(source.ineligible),
    input_tokens: finiteOrNull(source.input_tokens),
    cached_tokens: finiteOrNull(source.cached_tokens),
    write_tokens: finiteOrNull(source.write_tokens),
    uncached_input_tokens: finiteOrNull(source.uncached_input_tokens),
    hit_rate: hitRate,
    hit_rate_numerator: finiteOrNull(source.hit_rate_numerator),
    hit_rate_denominator: finiteOrNull(source.hit_rate_denominator),
    token_reuse: tokenReuse,
    token_reuse_numerator: finiteOrNull(source.token_reuse_numerator),
    token_reuse_denominator: finiteOrNull(source.token_reuse_denominator),
    prefix_change_measured: finiteOrNull(source.prefix_change_measured),
    unexplained_prefix_changes: finiteOrNull(source.unexplained_prefix_changes),
    latency_ms: finiteOrNull(source.latency_ms),
    latency_samples: finiteOrNull(source.latency_samples),
    estimated_cost_usd: finiteOrNull(source.estimated_cost_usd),
    observed_cost_usd: finiteOrNull(source.observed_cost_usd),
    price_basis: stringOrNull(source.price_basis),
  }
}

function sanitizeDetail(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return null
  }
  return {
    call_id: stringOrNull(source.call_id),
    group_ref: groupRefOrNull(source.group_ref),
    attempt_id: stringOrNull(source.attempt_id),
    predecessor_call_id: stringOrNull(source.predecessor_call_id),
    session_id: stringOrNull(source.session_id),
    gap_seconds: finiteOrNull(source.gap_seconds),
    outcome: stringOrNull(source.outcome),
    miss_reason: stringOrNull(source.miss_reason),
    comparison_reason: shortStringOrNull(source.comparison_reason),
    attributed_cause: shortStringOrNull(source.attributed_cause),
    uncertainty: shortStringOrNull(source.uncertainty),
    observed_difference: shortStringOrNull(source.observed_difference),
    current: sanitizeTokenCounts(source.current),
    predecessor: sanitizeTokenCounts(source.predecessor),
    first_divergence_index: finiteOrNull(source.first_divergence_index),
    settings_changed: sanitizeShortStrings(source.settings_changed),
    route: sanitizeRoute(source.route),
    timing: sanitizeTiming(source.timing),
    evidence_limits: sanitizeShortStrings(source.evidence_limits),
  }
}

function sanitizeSummary(value, gaps) {
  if (value == null) return null
  if (typeof value !== 'object' || Array.isArray(value)) {
    pushGap(gaps, 'summary_rejected')
    return null
  }
  const summary = {}
  for (const key of SUMMARY_FIELDS) {
    summary[key] = finiteOrNull(value[key])
  }
  return summary
}

function sanitizeProducerGap(gap) {
  const preserved = {
    kind: stringOrNull(gap.kind),
  }
  if (Number.isInteger(gap.count)) preserved.count = gap.count
  return preserved
}

function sanitizeStringList(value) {
  if (!Array.isArray(value)) return []
  return sanitizeShortStrings(value)
}

function sanitizeGroupReference(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return {
    algorithm: shortStringOrNull(value.algorithm),
    join: shortStringOrNull(value.join),
    fields: sanitizeStringList(value.fields),
  }
}

function sanitizeCoverage(source, gaps) {
  const coverage =
    source && typeof source === 'object' && !Array.isArray(source) ? source : {}
  const completeness = coverage.completeness
  if (!COMPLETENESS_VALUES.has(completeness)) {
    pushGap(gaps, 'coverage_completeness_unrecognized')
  }
  const preservedGaps = []
  if (Array.isArray(coverage.gaps)) {
    for (const gap of coverage.gaps) {
      if (!gap || typeof gap !== 'object' || Array.isArray(gap)) {
        pushGap(gaps, 'coverage_gap_rejected')
        continue
      }
      preservedGaps.push(sanitizeProducerGap(gap))
    }
  } else if (coverage.gaps != null) {
    pushGap(gaps, 'coverage_gap_rejected')
  }
  for (const gap of gaps) {
    preservedGaps.push({ kind: gap })
  }
  const ordinaryBaseline = sanitizeStringList(
    coverage.ordinary_baseline_workloads
  )
  if (
    Array.isArray(coverage.ordinary_baseline_workloads) &&
    coverage.ordinary_baseline_workloads.some((entry) => entry !== 'ordinary')
  ) {
    pushGap(gaps, 'ordinary_baseline_rejected')
    if (
      !preservedGaps.some((gap) => gap.kind === 'ordinary_baseline_rejected')
    ) {
      preservedGaps.push({
        kind: 'ordinary_baseline_rejected',
      })
    }
  }
  const truncation =
    coverage.truncation &&
    typeof coverage.truncation === 'object' &&
    !Array.isArray(coverage.truncation)
      ? coverage.truncation
      : {}
  return {
    completeness: COMPLETENESS_VALUES.has(completeness)
      ? completeness
      : 'gapped',
    truncation: {
      groups: typeof truncation.groups === 'boolean' ? truncation.groups : null,
      details:
        typeof truncation.details === 'boolean' ? truncation.details : null,
    },
    gaps: preservedGaps,
    comparison_gap_seconds: finiteOrNull(coverage.comparison_gap_seconds),
    comparison_gap_is_provider_ttl: booleanOrNull(
      coverage.comparison_gap_is_provider_ttl === undefined
        ? null
        : coverage.comparison_gap_is_provider_ttl
    ),
    lookbehind_seconds: finiteOrNull(coverage.lookbehind_seconds),
    estimate_quality: stringOrNull(coverage.estimate_quality),
    producer_field_source: stringOrNull(coverage.producer_field_source),
    scanned_in_window: finiteOrNull(coverage.scanned_in_window),
    counted_sends: finiteOrNull(coverage.counted_sends),
    predecessor_context_rows: finiteOrNull(coverage.predecessor_context_rows),
    group_reference: sanitizeGroupReference(coverage.group_reference),
    ordinary_baseline_workloads: ordinaryBaseline,
    excluded_from_ordinary_baseline: sanitizeStringList(
      coverage.excluded_from_ordinary_baseline
    ),
  }
}

export function sanitizePromptCacheReport(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    const error = new Error('report_read_failed')
    error.code = 'report_read_failed'
    throw error
  }
  if (report.schema_version !== 1) {
    const error = new Error('schema_version_rejected')
    error.code = 'schema_version_rejected'
    throw error
  }
  const gaps = []
  const groups = []
  const groupSources = Array.isArray(report.groups) ? report.groups : []
  for (const source of groupSources) {
    const group = sanitizeGroup(source, gaps)
    if (group) groups.push(group)
  }
  const details = []
  const detailSources = Array.isArray(report.details) ? report.details : []
  for (const source of detailSources) {
    const detail = sanitizeDetail(source)
    if (detail) details.push(detail)
  }
  const summary = sanitizeSummary(report.summary, gaps)
  return {
    schema_version: 1,
    since: stringOrNull(report.since),
    until: stringOrNull(report.until),
    environment: stringOrNull(report.environment),
    groups,
    summary,
    details,
    coverage: sanitizeCoverage(report.coverage, gaps),
  }
}

function isTimeoutError(error) {
  const code =
    error && typeof error === 'object' && typeof error.code === 'string'
      ? error.code
      : ''
  const message =
    error instanceof Error ? error.message.toLowerCase() : String(error ?? '')
  return (
    code === '57014' ||
    message.includes('statement timeout') ||
    message.includes('query timeout') ||
    message.includes('query read timeout') ||
    message.includes('timeout exceeded')
  )
}

async function defaultSendJson(_req, res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

function reportFromRow(row) {
  if (!row || typeof row !== 'object' || !Object.hasOwn(row, 'report')) {
    return { ok: false, status: 502, error: 'report_column_missing' }
  }
  let report = row.report
  if (typeof report === 'string') {
    try {
      report = JSON.parse(report)
    } catch {
      return { ok: false, status: 502, error: 'report_read_failed' }
    }
  }
  try {
    return { ok: true, report: sanitizePromptCacheReport(report) }
  } catch (error) {
    const code =
      error &&
      typeof error === 'object' &&
      error.code === 'schema_version_rejected'
        ? 'schema_version_rejected'
        : 'report_read_failed'
    return { ok: false, status: 502, error: code }
  }
}

export async function handlePromptCacheReport(req, res, deps = {}) {
  const sendJson = deps.sendJson ?? defaultSendJson
  const requestUrl = new URL(
    req.url ?? '/',
    `http://${req.headers?.host ?? 'localhost'}`
  )
  const filters = parsePromptCacheFilters(requestUrl.searchParams)
  if (!filters.ok) {
    await sendJson(req, res, filters.status, { error: filters.error })
    return
  }
  const loaded = await readPromptCacheSql(deps.env ?? process.env)
  if (!loaded.ok) {
    await sendJson(req, res, loaded.status, { error: loaded.error })
    return
  }
  if (typeof deps.queryReportDatabase !== 'function') {
    await sendJson(req, res, 502, { error: 'report_read_failed' })
    return
  }

  let result
  try {
    result = await deps.queryReportDatabase(
      loaded.sql,
      [JSON.stringify(filters.value)],
      { statementTimeoutMs: deps.statementTimeoutMs }
    )
  } catch (error) {
    if (isTimeoutError(error)) {
      await sendJson(req, res, 504, { error: 'report_timeout' })
      return
    }
    await sendJson(req, res, 502, { error: 'report_read_failed' })
    return
  }

  const parsed = reportFromRow(result?.rows?.[0])
  if (!parsed.ok) {
    await sendJson(req, res, parsed.status, { error: parsed.error })
    return
  }
  await sendJson(req, res, 200, parsed.report)
}
