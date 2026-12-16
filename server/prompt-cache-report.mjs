import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'

const DEFAULT_PROMPT_CACHE_REPORT_SQL =
  '/home/zepfu/projects/litellm/scripts/prompt_cache_report.sql'
const MAX_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
const MAX_FILTER_LENGTH = 128
const MAX_FIELD_CHANGE_LENGTH = 128
const CONTROL_CHARACTER = /[\u0000-\u001F\u007F]/
const UTC_INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:Z|\+00:00)$/

const OPTIONAL_FILTERS = [
  'provider',
  'model',
  'endpoint',
  'workload',
  'phase',
  'session_id',
  'route',
  'alias',
]
const ALLOWED_PARAMETERS = new Set([
  'since',
  'until',
  'environment',
  'details',
  'limit',
  ...OPTIONAL_FILTERS,
])
const COMPLETENESS_VALUES = new Set(['complete', 'truncated', 'gapped'])
const GROUP_STRING_FIELDS = [
  'provider',
  'native_provider',
  'model',
  'resolved_model',
  'client_model',
  'alias',
  'endpoint',
  'account_scope',
  'revision',
  'workload',
  'phase',
  'gap_class',
  'cost_basis',
]
const GROUP_NUMBER_FIELDS = [
  'attempts',
  'unknown',
  'ineligible',
  'input_tokens',
  'cached_tokens',
  'write_tokens',
  'uncached_input_tokens',
  'latency_ms',
  'estimated_miss_cost',
  'unexplained_prefix_changes',
  'prefix_change_measured',
]
const COUNT_FIELDS = [
  'input_tokens',
  'cached_tokens',
  'write_tokens',
  'uncached_input_tokens',
]
const DETAIL_STRING_FIELDS = [
  'session_id',
  'attempt_id',
  'trace_id',
  'provider',
  'model',
  'workload',
  'phase',
  'at',
  'cause',
  'evidence_gap',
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
    filter[key] = value
  }

  let details = false
  if (searchParams.has('details')) {
    const value = searchParams.get('details')
    if (value === 'true' || value === '1') details = true
    else if (value === 'false' || value === '0') details = false
    else return invalidFilter()
  }

  let limit = 20
  if (searchParams.has('limit')) {
    const value = searchParams.get('limit')
    if (!/^[0-9]+$/.test(value ?? '')) return invalidFilter()
    limit = Number(value)
    if (!Number.isSafeInteger(limit) || String(limit) !== value) {
      return invalidFilter()
    }
    if (limit < 1 || limit > 50) return invalidFilter()
  }

  filter.details = details
  filter.limit = limit
  return { ok: true, value: filter }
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
  return (
    normalized.includes('/.workspace/') || normalized.includes('/worktrees/')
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
  if (
    measured === null ||
    hits === null ||
    misses === null ||
    measured !== hits + misses
  ) {
    pushGap(gaps, 'measured_rejected')
    return null
  }

  const group = {}
  for (const key of GROUP_STRING_FIELDS) {
    group[key] = stringOrNull(source[key])
  }
  group.route = stringOrNull(source.route)
  const firstFollowup = source.first_followup
  group.first_followup =
    typeof firstFollowup === 'string' ||
    typeof firstFollowup === 'boolean' ||
    firstFollowup === null
      ? firstFollowup
      : null
  group.attempts = finiteOrNull(source.attempts)
  group.measured = measured
  group.hits = hits
  group.misses = misses
  for (const key of GROUP_NUMBER_FIELDS) {
    if (key === 'attempts') continue
    group[key] = finiteOrNull(source[key])
  }
  group.hit_rate = hitRate
  group.token_reuse = tokenReuse
  return group
}

function sanitizeCounts(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const counts = {}
  for (const key of COUNT_FIELDS) {
    counts[key] = finiteOrNull(value[key])
  }
  return counts
}

function sanitizePredecessor(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return {
    attempt_id: stringOrNull(value.attempt_id),
    at: stringOrNull(value.at),
  }
}

function sanitizeFieldChanges(value) {
  if (!Array.isArray(value)) return []
  const changes = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    if (entry.length < 1 || entry.length > MAX_FIELD_CHANGE_LENGTH) continue
    if (CONTROL_CHARACTER.test(entry)) continue
    changes.push(entry)
  }
  return changes
}

function sanitizeDetail(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return null
  }
  const detail = {}
  for (const key of DETAIL_STRING_FIELDS) {
    detail[key] = stringOrNull(source[key])
  }
  detail.gap_seconds = finiteOrNull(source.gap_seconds)
  detail.predecessor = sanitizePredecessor(source.predecessor)
  detail.counts = sanitizeCounts(source.counts)
  detail.field_changes = sanitizeFieldChanges(source.field_changes)
  detail.cause = stringOrNull(source.cause)
  detail.evidence_gap = stringOrNull(source.evidence_gap)
  return detail
}

function sanitizeCoverage(source, gaps) {
  const coverage = source && typeof source === 'object' ? source : {}
  const completeness = coverage.completeness
  if (!COMPLETENESS_VALUES.has(completeness)) {
    pushGap(gaps, 'coverage_completeness_unrecognized')
  }
  const preservedGaps = []
  if (Array.isArray(coverage.gaps)) {
    for (const gap of coverage.gaps) {
      if (typeof gap !== 'string' || gap.length < 1 || gap.length > 128) {
        continue
      }
      if (CONTROL_CHARACTER.test(gap)) continue
      pushGap(preservedGaps, gap)
    }
  }
  for (const gap of gaps) pushGap(preservedGaps, gap)
  return {
    completeness: COMPLETENESS_VALUES.has(completeness)
      ? completeness
      : 'gapped',
    truncated:
      typeof coverage.truncated === 'boolean' ? coverage.truncated : null,
    gaps: preservedGaps,
    sample_size: finiteOrNull(coverage.sample_size),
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
  return {
    schema_version: 1,
    since: stringOrNull(report.since),
    until: stringOrNull(report.until),
    environment: stringOrNull(report.environment),
    groups,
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
