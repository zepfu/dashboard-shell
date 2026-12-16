/**
 * report-service-query-builders — server-side test suite.
 *
 * Moved from: src/features/dashboard/lib/report-service-query-builders.test.ts
 * Reason: `report-service.mjs` pulls Node-native modules, so this suite runs in
 * the server vitest project (Node environment) instead of the frontend jsdom
 * project.
 */
import { describe, expect, test } from 'vitest'
import * as reportServiceRuntime from './report-service'
import {
  buildAegisPgBouncerAdminDatabaseUrl,
  buildPgBouncerAdminDatabaseUrl,
  buildQuotaEstimatorObservationQuery,
  buildQuotaEstimatorReport,
  buildQuotaEstimatorUsageBucketQuery,
  buildQuotaHistoryQuery,
  buildQuotaHistoryFallbackQuery,
  buildQuotaRangeHistoryFallbackQuery,
  buildQuotaQuery,
  normalizeQuotaRow,
  normalizeQuotaEstimatorObservationRow,
  buildQuotaVelocityQuery,
  buildQuotaRangeHistoryQuery,
  buildDegradedUsageQuotaHistoryReport,
  buildDegradedUsageQuotaRangeHistoryReport,
  buildDegradedQuotaReport,
  buildDegradedUsageTokenTrendSummaryReport,
  USAGE_TOKEN_TREND_SUMMARY_SUBQUERY_KEYS,
  buildDegradedUsageToolActivityReport,
  buildReportQueryPressureQuery,
  buildSessionDiagnosticsQuery,
  buildProviderAliasRoutingQuery,
  normalizeProviderAliasRoutingReport,
  buildProviderAuthHealthQuery,
  classifyProviderAuthHealthState,
  normalizeProviderAuthHealthRow,
  normalizeProviderAuthHealthReport,
  buildProviderCreditLifecycleQuery,
  filterLegacyProviderCreditAggregateRows,
  buildProviderCreditLifecycleSummaries,
  normalizeProviderCreditLifecycleRow,
  normalizeProviderCreditLifecycleReport,
  buildSourceTableHealthQuery,
  buildSummaryQuery,
  buildTrendQuery,
  buildClientUsageQuery,
  buildProviderStatusUsageQuery,
  buildTokenTrendHealthQuery,
  buildTokenTrendHoursQuery,
  buildTokenTrendModelFirstSeenQuery,
  buildTokenTrendScoreQuery,
  buildTokenTrendDayDetailQuery,
  buildToolActivityQuery,
  buildUsageQuery,
  buildProviderErrorObservationQuery,
  buildUsageScoreReasonsQuery,
  buildUsageDiagnosticStringsQuery,
  buildUsageScoreReasonsMergeKey,
  parseUsageReportSort,
  shouldIncludeTokenTrendHealth,
  applyTokenTrendSummaryHealthInclusion,
  findUpstreamApiProxy,
  shouldSuppressCacheRefreshFailureDuringShutdown,
  normalizePgBouncerPoolRow,
  normalizePgBouncerStatsRow,
  USAGE_REPORT_CACHE_SCOPE,
  compactUsageRow,
  shouldIncludeEmptyUsageRowFields,
  buildUsageReportRowSerializationMetadata,
  proxyTargetUrl,
} from './report-service'
import {
  normalizeSessionDiagnosticsStream,
  sessionDiagnosticsStreamCategorySql,
  sessionDiagnosticsStreamFlagSql,
  sessionDiagnosticsStreamMetadataPresentSql,
  sessionDiagnosticsStreamProjectionSql,
} from './session-diagnostics-stream.mjs'

type QuotaBillingDetailForTest = {
  quota_key?: string | null
  quota_period?: string | null
  source?: string | null
  quota_unit?: string | null
  quota_limit?: number | null
  quota_used?: number | null
  quota_remaining?: number | null
}

type NormalizedQuotaRowForTest = Record<string, unknown> & {
  provider: string
  account_ref: string | null
  billing_details: Record<string, QuotaBillingDetailForTest | undefined>
  short_velocity_sample_count?: number
  weekly_velocity_sample_count?: number
}

type NormalizedQuotaHistoryRowForTest = Record<string, unknown> & {
  account_ref: string | null
  quota_key: string | null
  quota_period: string | null
  source: string | null
  quota_unit: string | null
  quota_limit: number | null
  quota_used: number | null
  quota_remaining: number | null
}

type QuotaReportTestHelpers = {
  buildQuotaEstimatorIntervals: (
    rows: Array<Record<string, unknown>>
  ) => Array<Record<string, unknown>>
  buildQuotaEstimatorRowsFromReadModels: (
    observations: Array<Record<string, unknown>>,
    usageBuckets: Array<Record<string, unknown>>
  ) => Array<Record<string, unknown>>
  attachQuotaVelocityRows: (
    row: Record<string, unknown>,
    rowsByLane: Map<string, Record<string, unknown>>
  ) => Record<string, unknown>
  buildQuotaVelocityRowsByLane: (
    rows: Array<Record<string, unknown>>
  ) => Map<string, Record<string, unknown>>
  normalizeQuotaHistoryRow: (
    row: Record<string, unknown>
  ) => NormalizedQuotaHistoryRowForTest
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

function isQuotaReportTestHelpers(
  value: unknown
): value is QuotaReportTestHelpers {
  if (!isRecord(value)) return false
  return (
    typeof value.buildQuotaEstimatorIntervals === 'function' &&
    typeof value.buildQuotaEstimatorRowsFromReadModels === 'function' &&
    typeof value.attachQuotaVelocityRows === 'function' &&
    typeof value.buildQuotaVelocityRowsByLane === 'function' &&
    typeof value.normalizeQuotaHistoryRow === 'function'
  )
}

function isNormalizedQuotaRowForTest(
  value: unknown
): value is NormalizedQuotaRowForTest {
  if (!isRecord(value)) return false
  if (typeof value.provider !== 'string') return false
  if (value.account_ref !== null && typeof value.account_ref !== 'string') {
    return false
  }
  if (!isRecord(value.billing_details)) return false
  for (const field of [
    'short_velocity_sample_count',
    'weekly_velocity_sample_count',
  ]) {
    if (value[field] !== undefined && typeof value[field] !== 'number') {
      return false
    }
  }
  return true
}

function normalizeQuotaRowForTest(
  row: Record<string, unknown>
): NormalizedQuotaRowForTest {
  const normalized: unknown = normalizeQuotaRow(row)
  if (!isNormalizedQuotaRowForTest(normalized)) {
    throw new TypeError('normalizeQuotaRow returned an invalid test shape')
  }
  return normalized
}

function requireQuotaBillingDetail(
  row: NormalizedQuotaRowForTest,
  lane: string
): QuotaBillingDetailForTest {
  const detail = row.billing_details[lane]
  if (!detail) {
    throw new TypeError(`missing quota billing detail for lane ${lane}`)
  }
  return detail
}

const quotaReportTestHelpersValue: unknown = Reflect.get(
  reportServiceRuntime,
  '__quotaReportTestHelpers'
)
if (!isQuotaReportTestHelpers(quotaReportTestHelpersValue)) {
  throw new TypeError('report-service quota test helpers are unavailable')
}

const {
  buildQuotaEstimatorIntervals,
  buildQuotaEstimatorRowsFromReadModels,
  attachQuotaVelocityRows,
  buildQuotaVelocityRowsByLane,
  normalizeQuotaHistoryRow,
} = quotaReportTestHelpersValue

function compactWhitespace(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim()
}

function measuredCacheTotalClause(sql: string, outputName: string) {
  const marker = `::double precision AS ${outputName}`
  const end = sql.indexOf(marker)
  expect(end).toBeGreaterThan(-1)
  const start = sql.lastIndexOf('(CASE WHEN COUNT(', end)
  expect(start).toBeGreaterThan(-1)
  return sql.slice(start, end)
}

function expectSelectAlias(sql: string, alias: string) {
  expect(compactWhitespace(sql).toUpperCase()).toMatch(
    new RegExp(`\\bAS\\s+${alias.toUpperCase()}\\b`)
  )
}

function assertNoShorthandMetadataProjection(sql: string) {
  expect(compactWhitespace(sql).toUpperCase()).not.toMatch(/\bMETADATA\b/)
}

async function parseSQL(sql: string): Promise<{
  version: unknown
  stmts: unknown[]
}> {
  const { parse } = await import('pgsql-parser')
  return (await parse(sql)) as { version: unknown; stmts: unknown[] }
}

async function expectParsableSQL(sql: string): Promise<void> {
  const parsed = await parseSQL(sql)
  expect(parsed).toHaveProperty('version')
  expect(Array.isArray(parsed.stmts)).toBe(true)
  expect(parsed.stmts.length).toBeGreaterThan(0)
}

type ParsedSqlNode = Record<string, unknown>

function parsedSelectStmt(value: unknown): ParsedSqlNode {
  if (!isRecord(value)) {
    throw new TypeError('pgsql-parser returned an invalid SELECT node')
  }
  return isRecord(value.SelectStmt) ? value.SelectStmt : value
}

function parsedUnionTargetLists(value: unknown): Array<unknown[]> {
  const selectStmt = parsedSelectStmt(value)
  if (selectStmt.op === 'SETOP_UNION') {
    return [
      ...parsedUnionTargetLists(selectStmt.larg),
      ...parsedUnionTargetLists(selectStmt.rarg),
    ]
  }

  if (!Array.isArray(selectStmt.targetList)) {
    throw new TypeError('pgsql-parser SELECT node has no target list')
  }
  return [selectStmt.targetList]
}

function parsedTargetName(value: unknown): string | undefined {
  if (!isRecord(value) || !isRecord(value.ResTarget)) return undefined
  const target = value.ResTarget
  if (typeof target.name === 'string') return target.name
  if (!isRecord(target.val) || !isRecord(target.val.ColumnRef)) {
    return undefined
  }
  const fields = target.val.ColumnRef.fields
  if (!Array.isArray(fields) || fields.length === 0) return undefined
  const lastField = fields[fields.length - 1]
  if (!isRecord(lastField) || !isRecord(lastField.String)) return undefined
  return typeof lastField.String.sval === 'string'
    ? lastField.String.sval
    : undefined
}

function findParsedCteQuery(
  parsed: { stmts: unknown[] },
  cteName: string
): unknown {
  const firstStatement = parsed.stmts[0]
  if (!isRecord(firstStatement)) {
    throw new TypeError('pgsql-parser returned an invalid statement')
  }
  const selectStmt = parsedSelectStmt(firstStatement.stmt)
  if (
    !isRecord(selectStmt.withClause) ||
    !Array.isArray(selectStmt.withClause.ctes)
  ) {
    throw new TypeError('pgsql-parser SELECT node has no CTEs')
  }
  const cte = selectStmt.withClause.ctes.find((candidate) => {
    if (!isRecord(candidate) || !isRecord(candidate.CommonTableExpr)) {
      return false
    }
    return candidate.CommonTableExpr.ctename === cteName
  })
  if (!isRecord(cte) || !isRecord(cte.CommonTableExpr)) {
    throw new TypeError(`missing ${cteName} CTE`)
  }
  return cte.CommonTableExpr.ctequery
}

// ---------------------------------------------------------------------------
// Helper: reportable-session-history filter assertions
// ---------------------------------------------------------------------------

function expectReportableSessionHistoryFilter(sql: string, alias = 'sh') {
  for (const key of [
    'session_history_usage_record',
    'session_history_reporting_excluded',
    'session_history_model_reporting_excluded',
  ]) {
    expect(sql).not.toContain(key)
  }
  expect(sql).toContain(
    `lower(COALESCE(${alias}.call_type, '')) <> 'codex_transcript'`
  )
  expect(sql).toContain(
    `lower(COALESCE(NULLIF(${alias}.model, ''), 'unknown')) <> 'unknown'`
  )
  expect(sql).toContain(`COALESCE(${alias}.input_tokens, 0)`)
  expect(sql).toContain(`COALESCE(${alias}.output_tokens, 0)`)
  expect(sql).toContain(`COALESCE(${alias}.cache_read_input_tokens, 0)`)
  expect(sql).toContain(`COALESCE(${alias}.cache_creation_input_tokens, 0)`)
  expect(sql).toContain(`COALESCE(${alias}.reasoning_tokens_reported, 0)`)
  expect(sql).toContain(`COALESCE(${alias}.reasoning_tokens_estimated, 0)`)
  expect(sql).toContain(`COALESCE(${alias}.response_cost_usd, 0)`)
  expect(sql).toContain(`COALESCE(${alias}.provider_cache_miss_cost_usd, 0)`)
  expect(sql).toContain(`COALESCE(${alias}.tool_call_count, 0) > 0`)
  expect(sql).not.toContain(`${alias}.metadata->>'passthrough_route_family'`)
  expect(sql).not.toContain(`${alias}.metadata->>'route_family'`)
  expect(sql).not.toContain('grok_cli_chat_proxy')
}

describe('D1-497 recorded response cost availability', () => {
  test('summary keeps cost aggregates independent and counts persisted cost rows', async () => {
    const { buildSummaryQuery } = await import('./report-service.mjs')
    const query = buildSummaryQuery(new URLSearchParams())

    expect(query.sql).toContain(
      'SUM(COALESCE(sh.provider_cache_miss_cost_usd, 0))::double precision AS cache_miss_usd_cost'
    )
    expect(query.sql).toContain(
      'SUM(COALESCE(sh.response_cost_usd, 0))::double precision AS usd_cost'
    )
    expect(query.sql).toContain(
      'COUNT(sh.response_cost_usd)::double precision AS response_cost_rows'
    )
  })

  test('usage rows expose persisted cost-row availability', async () => {
    const { buildUsageQuery } = await import('./report-service.mjs')
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
      })
    )

    expect(query.sql).toContain(
      'COUNT(sh.response_cost_usd)::double precision AS response_cost_rows'
    )
  })

  test('cache read totals keep historical positives and uncertain column zeros', () => {
    const params = new URLSearchParams({
      from: '2026-05-01',
      to: '2026-05-08',
    })
    const summary = compactWhitespace(buildSummaryQuery(params).sql)
    const usage = compactWhitespace(buildUsageQuery(params).sql)
    const tokenSignal =
      '(COALESCE(sh.input_tokens, 0) + COALESCE(sh.output_tokens, 0) + COALESCE(sh.cache_read_input_tokens, 0) + COALESCE(sh.cache_creation_input_tokens, 0) + COALESCE(sh.reasoning_tokens_reported, 0) + COALESCE(sh.reasoning_tokens_estimated, 0))'

    for (const sql of [summary, usage]) {
      const cacheRead = measuredCacheTotalClause(sql, 'token_cache_input')
      const cacheWrite = measuredCacheTotalClause(sql, 'token_cache_creation')
      expect(sql).toContain(
        "jsonb_typeof(sh.metadata->'pc16_cache_evidence_v1') = 'object'"
      )
      expect(cacheRead).toContain("->'cached_read'->>'presence' = 'present'")
      expect(cacheWrite).toContain("->'cache_write'->>'presence' = 'present'")
      expect(cacheRead).toContain(
        "->>'count' ~ '^[+-]?([0-9]+(\\.[0-9]*)?|\\.[0-9]+)([eE][+-]?[0-9]+)?$'"
      )
      expect(cacheRead).toContain(
        'IS NULL AND sh.cache_read_input_tokens > 0 THEN (sh.cache_read_input_tokens)::double precision'
      )
      expect(cacheRead).not.toContain('sh.cache_read_input_tokens = 0')
      expect(cacheRead).not.toContain('sh.cache_read_input_tokens >= 0')
      expect(cacheRead).not.toContain('COALESCE(sh.cache_read_input_tokens')
      expect(cacheRead).not.toContain('sh.input_tokens')
      expect(cacheRead).toContain("->'attempts'")
      expect(cacheRead).toContain('schema_version')
      expect(cacheRead).toContain("'retry'")
      expect(cacheRead).toContain("'fallback'")
      expect(cacheRead).toContain('proxy_response_cache')
      expect(cacheRead).toContain('explicit_zero')
      expect(cacheRead).toContain("provider_cache_status = 'miss'")
      expect(cacheRead).toContain('provider_cache_miss IS TRUE')
      expect(cacheRead).toContain(
        "NULLIF(BTRIM(sh.provider_cache_miss_reason), '') IS NOT NULL"
      )
      expect(cacheRead).toContain(
        '(sh.cache_read_input_tokens)::double precision = 0::double precision'
      )
      expect(cacheRead).toContain('completed_at')
      expect(cacheRead).toContain('end_time IS NOT NULL')
      expect(cacheRead).not.toMatch(/COALESCE\([^)]*end_time/)
      const attemptMapRead = cacheRead.slice(
        cacheRead.indexOf('jsonb_path_query('),
        cacheRead.indexOf(') AS attempt(value)')
      )
      expect(attemptMapRead).toContain("->'attempts'")
      expect(attemptMapRead).not.toContain('end_time')
      const attemptMapSelect = cacheRead.slice(
        cacheRead.lastIndexOf(
          'SELECT CASE',
          cacheRead.indexOf('jsonb_path_query(')
        ),
        cacheRead.indexOf('jsonb_path_query(')
      )
      expect(attemptMapSelect).toContain(
        "NULLIF(attempt.value->>'dispatch_kind', ''), NULLIF(sh.metadata->>'dispatch_kind', '')"
      )
      expect(attemptMapSelect).toContain(
        "NULLIF(attempt.value->>'terminal_outcome', ''), NULLIF(sh.metadata->>'terminal_outcome', '')"
      )
      expect(attemptMapSelect).toContain("'incomplete'")
      expect(attemptMapSelect).toContain("'failed'")
      expect(attemptMapSelect).toContain("'cancelled'")
      expect(attemptMapSelect).toContain("'error'")
      expect(attemptMapSelect).toContain('sh.empty_completion_failure IS TRUE')
      expect(attemptMapSelect).toContain(
        "lower(COALESCE(sh.call_type, '')) ~ '^(a|async_)?(embedding|image|rerank|moderation|transcription|speech|ocr|search|wait_accounting)(_|$)'"
      )
      expect(attemptMapSelect).not.toContain('end_time')
      const attemptsObjectGuard =
        "WHEN ( (CASE WHEN jsonb_typeof(sh.metadata->'pc16_cache_evidence_v1') = 'object' THEN sh.metadata->'pc16_cache_evidence_v1' ELSE NULL END) IS NOT NULL AND jsonb_typeof((CASE WHEN jsonb_typeof(sh.metadata->'pc16_cache_evidence_v1') = 'object' THEN sh.metadata->'pc16_cache_evidence_v1' ELSE NULL END)->'attempts') = 'object' ) THEN (CASE WHEN"
      const attemptsBranch = cacheRead.indexOf(attemptsObjectGuard)
      const singletonCompletion = cacheRead.indexOf('jsonb_exists(')
      expect(attemptsBranch).toBeGreaterThan(-1)
      expect(singletonCompletion).toBeGreaterThan(attemptsBranch)
      expect(
        cacheRead.indexOf('schema_version', attemptsBranch)
      ).toBeGreaterThan(attemptsBranch)
      expect(cacheRead.indexOf('schema_version', attemptsBranch)).toBeLessThan(
        singletonCompletion
      )
      expect(cacheRead.indexOf('ELSE NULL END', attemptsBranch)).toBeLessThan(
        singletonCompletion
      )
      expect(cacheRead).toContain(
        "AND NOT ( (CASE WHEN jsonb_typeof(sh.metadata->'pc16_cache_evidence_v1') = 'object' THEN sh.metadata->'pc16_cache_evidence_v1' ELSE NULL END) IS NOT NULL AND jsonb_typeof((CASE WHEN jsonb_typeof(sh.metadata->'pc16_cache_evidence_v1') = 'object' THEN sh.metadata->'pc16_cache_evidence_v1' ELSE NULL END)->'attempts') = 'object' )"
      )
      expect(cacheWrite).not.toContain('cache_creation_input_tokens')
      expect(cacheWrite).not.toContain('cache_read_input_tokens')
      const tokenIn = measuredCacheTotalClause(sql, 'token_in')
      expect(tokenIn.indexOf(attemptsObjectGuard)).toBeGreaterThan(-1)
      expect(tokenIn).toContain("->'input'->>'presence' = 'present'")
      expect(tokenIn).toContain("->'attempts'")
      expect(tokenIn).toContain('schema_version')
      expect(tokenIn).toContain('(sh.input_tokens)::double precision')
      expect(tokenIn).not.toContain(
        'COUNT(sh.input_tokens) = COUNT(*) THEN SUM(sh.input_tokens)'
      )
      expect(sql).not.toContain(
        'COUNT(sh.input_tokens) = COUNT(*) THEN SUM(sh.input_tokens)'
      )
      expect(sql).toContain(
        'COUNT(sh.output_tokens) = COUNT(*) THEN SUM(sh.output_tokens)'
      )
      expect(sql).toContain(
        'SUM(COALESCE(sh.response_cost_usd, 0))::double precision AS usd_cost'
      )
      expect(sql).not.toContain('SUM(sh.cache_read_input_tokens)')
      expect(sql).not.toContain('SUM(sh.cache_creation_input_tokens)')
      expect(sql).not.toContain('COUNT(sh.cache_read_input_tokens)')
      expect(sql).not.toContain('COUNT(sh.cache_creation_input_tokens)')
      expect(sql).toContain(`SUM(${tokenSignal})::double precision`)
    }
    expect(summary).toContain(
      'IS NULL AND sh.cache_read_input_tokens > 0 THEN (sh.cache_read_input_tokens)::double precision'
    )
    expect(usage).toContain('sh.metadata,')
    expect(usage.split('sh.provider_cache_status,').length - 1).toBe(1)
    expect(
      usage.split('sh.provider_cache_status, sh.call_type, sh.metadata')
        .length - 1
    ).toBe(1)
  })

  test('session diagnostics rejects an instant from and accepts a date', async () => {
    const { __serverRuntimeTestHelpers } =
      (await import('./report-service.mjs')) as {
        __serverRuntimeTestHelpers: {
          respondWithRequestError: (
            req: object,
            res: object,
            error: unknown
          ) => Promise<void>
        }
      }
    const { respondWithRequestError } = __serverRuntimeTestHelpers
    let rejected: unknown
    try {
      buildSessionDiagnosticsQuery(
        new URLSearchParams({ from: '2026-12-16T17:00:00Z' })
      )
    } catch (error) {
      rejected = error
    }
    expect(rejected).toMatchObject({ name: 'BadRequestError' })

    const recorded = { status: 0, body: '' }
    await respondWithRequestError(
      {
        url: '/api/shell/reports/usage/session-diagnostics?from=2026-12-16T17:00:00Z',
        headers: { host: 'localhost' },
      },
      {
        headersSent: false,
        writableEnded: false,
        destroyed: false,
        writeHead(status: number) {
          recorded.status = status
        },
        end(body: string) {
          recorded.body = body
        },
      },
      rejected
    )
    expect(recorded.status).toBe(400)
    expect(recorded.body).toContain('YYYY-MM-DD')

    const accepted = buildSessionDiagnosticsQuery(
      new URLSearchParams({
        from: '2026-12-16',
        session_id: 'sess-a,sess-b',
      })
    )
    expect(accepted.metadata?.from).toBe('2026-12-16')
    expect(accepted.values).toContain('2026-12-16')
    expect(accepted.sql).toContain('sh.session_id::text = ANY(')
    expect(accepted.values).toContainEqual(['sess-a', 'sess-b'])
  })

  test('quota usage breakdowns preserve missing cost separately from recorded zero', () => {
    const historySql = buildQuotaHistoryQuery(new URLSearchParams()).sql
    const rangeSql = buildQuotaRangeHistoryQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    ).sql

    expect(historySql).toContain(
      'sh.response_cost_usd::double precision AS cost'
    )
    expect(rangeSql).toContain(
      'SUM(sh.response_cost_usd)::double precision AS cost'
    )
    for (const sql of [historySql, rangeSql]) {
      expect(sql).not.toContain(
        'SUM(COALESCE(sh.response_cost_usd, 0))::double precision AS cost'
      )
    }

    const normalized = normalizeQuotaHistoryRow({
      provider: 'anthropic',
      usage_breakdown: [
        { model: 'claude-sonnet-4-6', tokens: 100, cost: null, traces: 1 },
        { model: 'claude-opus-4-7', tokens: 100, cost: 0, traces: 1 },
      ],
    })
    expect(normalized.usage_breakdown).toEqual([
      {
        model: 'claude-sonnet-4-6',
        tokens: 100,
        cost: null,
        traces: 1,
        recent_traces_90m: 0,
      },
      {
        model: 'claude-opus-4-7',
        tokens: 100,
        cost: 0,
        traces: 1,
        recent_traces_90m: 0,
      },
    ])
  })
})

// ---------------------------------------------------------------------------
// S4-8: pgsql-parser parse-validation for each built SQL query
//
// These tests import `pgsql-parser` directly and assert against its real return
// shape: `{ version, stmts }`.
// ---------------------------------------------------------------------------

describe('SQL parse-validation (pgsql-parser) (S4-8)', () => {
  test('test_buildUsageQuery_sql_is_syntactically_valid', async () => {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'provider,model,repository',
        limit: '50000',
      })
    )

    await expectParsableSQL(query.sql)
  })

  test('test_buildProviderErrorObservationQuery_sql_is_syntactically_valid', async () => {
    const query = buildProviderErrorObservationQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
      })
    )
    await expectParsableSQL(query.sql)
  })

  test('test_buildQuotaQuery_sql_is_syntactically_valid', async () => {
    const query = buildQuotaQuery()
    await expectParsableSQL(query.sql)
  })

  test('test_buildTokenTrendHoursQuery_sql_is_syntactically_valid', async () => {
    const query = buildTokenTrendHoursQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )
    await expectParsableSQL(query.sql)
  })

  test('test_buildTokenTrendScoreQuery_sql_is_syntactically_valid', async () => {
    const query = buildTokenTrendScoreQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        provider: 'anthropic',
      })
    )
    await expectParsableSQL(query.sql)
  })

  test('test_buildTokenTrendModelFirstSeenQuery_sql_is_syntactically_valid', async () => {
    const query = buildTokenTrendModelFirstSeenQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )
    await expectParsableSQL(query.sql)
  })

  test('test_buildTokenTrendHealthQuery_sql_is_syntactically_valid', async () => {
    const query = buildTokenTrendHealthQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )
    await expectParsableSQL(query.sql)
  })

  test('test_buildToolActivityQuery_sql_is_syntactically_valid', async () => {
    const query = buildToolActivityQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )
    await expectParsableSQL(query.sql)
  })

  test('test_buildQuotaRangeHistoryQuery_sql_is_syntactically_valid', async () => {
    const query = buildQuotaRangeHistoryQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )
    await expectParsableSQL(query.sql)
  })

  test('test_buildQuotaRangeHistoryFallbackQuery_sql_is_syntactically_valid', async () => {
    const query = buildQuotaRangeHistoryFallbackQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )
    await expectParsableSQL(query.sql)
  })

  test('test_buildQuotaHistoryQuery_sql_is_syntactically_valid', async () => {
    const query = buildQuotaHistoryQuery(new URLSearchParams())
    await expectParsableSQL(query.sql)
  })

  test('test_buildQuotaEstimatorUsageBucketQuery_sql_is_syntactically_valid', async () => {
    const query = buildQuotaEstimatorUsageBucketQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )
    await expectParsableSQL(query.sql)
  })

  test('test_buildQuotaEstimatorObservationQuery_sql_is_syntactically_valid', async () => {
    const query = buildQuotaEstimatorObservationQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )
    await expectParsableSQL(query.sql)
  })

  test('test_buildSourceTableHealthQuery_sql_is_syntactically_valid', async () => {
    const query = buildSourceTableHealthQuery()
    await expectParsableSQL(query.sql)
  })

  test('test_buildReportQueryPressureQuery_sql_is_syntactically_valid', async () => {
    const query = buildReportQueryPressureQuery()
    await expectParsableSQL(query.sql)
  })
})

describe('Wave 1 F01 complex builder parse-validation', () => {
  test('test_expectParsableSQL_covers_complex_builders', async () => {
    const params = new URLSearchParams({
      from: '2026-05-01',
      to: '2026-05-08',
      provider: 'anthropic',
    })
    const dayDetailParams = new URLSearchParams({
      from: '2026-05-01',
      to: '2026-05-08',
      date: '2026-05-03',
      provider: 'anthropic',
    })

    const builders = [
      buildSessionDiagnosticsQuery(params),
      buildProviderAliasRoutingQuery(new URLSearchParams()),
      buildProviderAuthHealthQuery(new URLSearchParams()),
      buildProviderCreditLifecycleQuery(new URLSearchParams()),
      buildQuotaVelocityQuery(),
      buildQuotaHistoryFallbackQuery(new URLSearchParams()),
      buildTokenTrendDayDetailQuery(dayDetailParams),
    ]

    for (const query of builders) {
      await expectParsableSQL(query.sql)
    }
  })
})

describe('Wave 1 F02/F06 query builder contracts', () => {
  test('test_provider_case_single_source', async () => {
    const { __envTestHelpers } = await import('./report-service.mjs')
    const { providerDimensionExpression } = __envTestHelpers

    const healthColumnCase = compactWhitespace(
      providerDimensionExpression('h.provider', {
        includeAntigravity: true,
      })
    )
    const sessionColumnCase = compactWhitespace(
      providerDimensionExpression('sh.provider', {
        includeAntigravity: true,
      })
    )

    const healthQuery = buildTokenTrendHealthQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )
    const estimatorQuery = buildQuotaEstimatorUsageBucketQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    const healthAntigravityBranch =
      "WHEN lower(COALESCE(h.provider, 'unknown')) = 'antigravity' THEN 'antigravity'"
    const sessionAntigravityBranch =
      "WHEN lower(COALESCE(sh.provider, 'unknown')) = 'antigravity' THEN 'antigravity'"

    expect(healthColumnCase).toContain(healthAntigravityBranch)
    expect(sessionColumnCase).toContain(sessionAntigravityBranch)
    expect(compactWhitespace(healthQuery.sql)).toContain(
      healthAntigravityBranch
    )
    expect(compactWhitespace(estimatorQuery.sql)).toContain(
      sessionAntigravityBranch
    )
    // Both builders must emit the same CASE shape (column alias differs only).
    const normalizeProviderCase = (sql: string, column: string) =>
      compactWhitespace(
        sql
          .slice(sql.indexOf('CASE'), sql.indexOf('END AS provider') + 3)
          .split(column)
          .join('__provider__')
      )

    expect(normalizeProviderCase(healthQuery.sql, 'h.provider')).toBe(
      normalizeProviderCase(estimatorQuery.sql, 'sh.provider')
    )
  })

  test('test_query_builders_suite_reduced_substring_assertions', async () => {
    const authQuery = buildProviderAuthHealthQuery(new URLSearchParams())
    const aliasQuery = buildProviderAliasRoutingQuery(new URLSearchParams())
    const creditQuery = buildProviderCreditLifecycleQuery(new URLSearchParams())

    // Correctness for these three builders is parse-validation + shape, not
    // whitespace-exact `.toContain` (F02). Security redaction checks remain.
    await expectParsableSQL(authQuery.sql)
    await expectParsableSQL(aliasQuery.sql)
    await expectParsableSQL(creditQuery.sql)

    expect(authQuery.sql).toMatch(/FROM\s+public\.provider_auth_current/i)
    expect(aliasQuery.sql).toMatch(/provider/i)
    expect(creditQuery.sql).toMatch(/FROM\s+public\.provider_credit_current/i)

    expect(authQuery.sql).not.toContain('refresh_token')
    expect(authQuery.sql).not.toContain('access_token')
    expect(aliasQuery.sql).not.toContain('api_key')
    expect(creditQuery.sql).not.toContain('raw_auth_json')

    const fs = await import('node:fs')
    const { fileURLToPath } = await import('node:url')
    const testFile = fileURLToPath(import.meta.url)
    const src = fs.readFileSync(testFile, 'utf8')
    const authDescribe = src.slice(
      src.indexOf("describe('D1-338 provider auth health contracts'"),
      src.indexOf(
        '// ---------------------------------------------------------------------------',
        src.indexOf("describe('D1-338 provider auth health contracts'")
      ) + 1
    )
    const brittleContains = (
      authDescribe.match(/expect\(query\.sql\)\.toContain/g) ?? []
    ).length
    expect(brittleContains).toBeLessThanOrEqual(3)
  })
})

// ---------------------------------------------------------------------------
// S4-6: buildQuotaEstimatorObservationQuery value assertions
//
// These tests run WITHOUT pgsql-parser (they use string-contains assertions).
// These run in the server vitest project that owns report-service query builder
// contracts and parser-backed behavior checks.
// ---------------------------------------------------------------------------

describe('buildQuotaEstimatorObservationQuery value assertions (S4-6)', () => {
  test('test_buildQuotaEstimatorObservationQuery_returns_correct_values_array', () => {
    const query = buildQuotaEstimatorObservationQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    // Must bind from/to as date-string parameters
    expect(query.values).toEqual(['2026-05-01', '2026-05-08'])
    expect(query.metadata).toEqual({ from: '2026-05-01', to: '2026-05-08' })
  })

  test('test_buildQuotaEstimatorObservationQuery_covers_all_anthropic_quota_keys', () => {
    const query = buildQuotaEstimatorObservationQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    // Anthropic quota keys must all be present in the IN list
    expect(query.sql).toContain("'anthropic_unified_5h:5h'")
    expect(query.sql).toContain("'anthropic_unified_7d:7d'")
    expect(query.sql).toContain("'anthropic_unified_7d_sonnet:7d_sonnet'")
  })

  test('test_buildQuotaEstimatorObservationQuery_covers_all_openai_quota_keys', () => {
    const query = buildQuotaEstimatorObservationQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    // OpenAI quota keys must all be present in the IN list
    expect(query.sql).toContain("'codex:primary'")
    expect(query.sql).toContain("'codex:secondary'")
    expect(query.sql).toContain("'codex_bengalfox:primary'")
    expect(query.sql).toContain("'codex_bengalfox:secondary'")
  })

  test('test_buildQuotaEstimatorObservationQuery_maps_quota_keys_to_lane_names', () => {
    const query = buildQuotaEstimatorObservationQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    // Lane name mappings must be correct per the business rules
    expect(query.sql).toContain("'anthropic_5h_all_model'")
    expect(query.sql).toContain("'anthropic_weekly_all_model'")
    expect(query.sql).toContain("'anthropic_weekly_sonnet'")
    expect(query.sql).toContain("'openai_5h_all_model'")
    expect(query.sql).toContain("'openai_weekly_all_model'")
    expect(query.sql).toContain("'openai_codex_spark_5h'")
    expect(query.sql).toContain("'openai_codex_spark_weekly'")
  })

  test('test_buildQuotaEstimatorObservationQuery_uses_rate_limit_observations_table', () => {
    const query = buildQuotaEstimatorObservationQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    expect(query.sql).toContain('public.rate_limit_observations')
    expect(query.sql).toContain('public.rate_limit_intervals')
    // Must not reference session_history (that's the dataset query)
    expect(query.sql).not.toContain('public.session_history')
  })

  test('test_buildQuotaEstimatorObservationQuery_orders_results_deterministically', () => {
    const query = buildQuotaEstimatorObservationQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    // Must have ORDER BY for deterministic output (required for velocity computation)
    expect(query.sql).toContain('ORDER BY')
    expect(query.sql).toContain('o.provider ASC')
    expect(query.sql).toContain('o.quota_key ASC')
    expect(query.sql).toContain('o.observed_at ASC')
  })

  test('test_buildQuotaEstimatorObservationQuery_clamps_consumed_pct_to_0_100', () => {
    const query = buildQuotaEstimatorObservationQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    // Consumed PCT must be clamped: GREATEST(0, LEAST(100, 100 - remaining_pct))
    expect(query.sql).toContain('GREATEST(0')
    expect(query.sql).toContain('LEAST(100')
    expect(query.sql).toContain('100 - o.remaining_pct')
  })

  test('test_buildQuotaEstimatorObservationQuery_requires_unanimous_authoritative_projection_provenance', () => {
    const query = buildQuotaEstimatorObservationQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )
    const sql = compactWhitespace(query.sql)
    const provenanceLanes = [
      {
        quotaKey: 'anthropic_unified_5h:5h',
        utilizationField: 'anthropic-ratelimit-unified-5h-utilization',
      },
      {
        quotaKey: 'anthropic_unified_7d:7d',
        utilizationField: 'anthropic-ratelimit-unified-7d-utilization',
      },
      {
        quotaKey: 'anthropic_unified_7d_sonnet:7d_sonnet',
        utilizationField: 'anthropic-ratelimit-unified-7d_sonnet-utilization',
      },
    ]

    for (const { quotaKey, utilizationField } of provenanceLanes) {
      const branchMarker = `WHEN o.provider = 'anthropic' AND o.quota_key = '${quotaKey}' AND o.quota_type = 'tokens'`
      const branchStart = sql.indexOf(branchMarker)
      const nextBranchStart = sql.indexOf('WHEN o.provider', branchStart + 1)
      const branch = sql.slice(
        branchStart,
        nextBranchStart === -1
          ? sql.indexOf('END AS projection_provenance_text')
          : nextBranchStart
      )

      expect(branchStart).toBeGreaterThanOrEqual(0)
      expect(branch).toContain(
        `BOOL_AND(COALESCE( o.source = 'anthropic_response_headers' AND jsonb_typeof(o.raw_provider_fields -> '${utilizationField}') = 'string', false ))`
      )
      expect(branch).toContain(
        `COUNT(DISTINCT (o.raw_provider_fields ->> '${utilizationField}')) = 1`
      )
      expect(branch).toContain(
        `THEN MIN(o.raw_provider_fields ->> '${utilizationField}')`
      )
    }
  })

  test('test_buildQuotaEstimatorObservationQuery_joins_reset_windows_for_interval_bounds', () => {
    const query = buildQuotaEstimatorObservationQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    // The LEFT JOIN between observations and reset_windows must be present
    expect(query.sql).toContain('LEFT JOIN reset_windows rw')
    // JOIN keys: provider, quota_key, expected_reset_at
    expect(query.sql).toContain('rw.provider = o.provider')
    expect(query.sql).toContain('rw.quota_key = o.quota_key')
    expect(query.sql).toContain(
      'rw.expected_reset_at IS NOT DISTINCT FROM o.expected_reset_at'
    )
  })

  test('test_buildQuotaEstimatorObservationQuery_filters_null_quota_types', () => {
    const query = buildQuotaEstimatorObservationQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    // Rows where quota_type could not be determined (ELSE NULL) must be excluded
    expect(query.sql).toContain('WHERE o.quota_type IS NOT NULL')
  })

  test('test_buildQuotaEstimatorObservationQuery_date_range_scoped_to_observed_at', () => {
    const query = buildQuotaEstimatorObservationQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    // Date filtering must use observed_at (not created_at or other timestamps)
    expect(query.sql).toContain('o.observed_at >=')
    expect(query.sql).toContain('o.observed_at <')
    // Must use New York timezone for consistent daily boundaries
    expect(query.sql).toContain("TIME ZONE 'America/New_York'")
  })
})

describe('quota estimator projection provenance', () => {
  test('certifies exact integral source percentages while rejecting same-double and fractional sources', () => {
    const normalizeObservation = (
      provenanceText: string | null,
      consumedPct: number
    ) =>
      normalizeQuotaEstimatorObservationRow({
        provider: 'anthropic',
        raw_provider: 'anthropic',
        quota_key: 'anthropic_unified_5h:5h',
        quota_type: 'short',
        quota_lane: 'anthropic_5h_all_model',
        raw_observation_quota_type: 'tokens',
        expected_reset_at: '2026-07-22T21:10:00.000Z',
        observed_at: '2026-07-22T19:16:42.199408Z',
        consumed_pct: consumedPct,
        projection_provenance_text: provenanceText,
      })

    const integralSource = normalizeObservation('0.57', 56.99999999999999)
    const sameDoubleFractionalSource = normalizeObservation(
      '0.56999999999999995',
      56.99999999999999
    )
    const genuineFractionalSource = normalizeObservation('0.5725', 57.25)
    const absentSource = normalizeObservation(null, 56.99999999999999)
    const cappedSource = normalizeObservation('1', 100)
    const lowerClampedSource = normalizeObservation('-0.01', 0)

    expect(integralSource.projection_band_center_pct).toBe(57)
    expect(sameDoubleFractionalSource.projection_band_center_pct).toBeNull()
    expect(genuineFractionalSource.projection_band_center_pct).toBeNull()
    expect(absentSource.projection_band_center_pct).toBeNull()
    expect(cappedSource.projection_band_center_pct).toBeNull()
    expect(lowerClampedSource.projection_band_center_pct).toBeNull()
    expect(integralSource.projection_provenance_text).toBe('0.57')
    expect(
      normalizeQuotaEstimatorObservationRow({
        ...integralSource,
        projection_band_center_pct: -100,
      }).projection_band_center_pct
    ).toBe(57)
  })

  test('normalizes authoritative Anthropic unified utilization ratios and preserves legacy fallback', () => {
    const lanes = [
      {
        quotaKey: 'anthropic_unified_5h:5h',
        quotaType: 'short',
        quotaLane: 'anthropic_5h_all_model',
        utilizationField: 'anthropic-ratelimit-unified-5h-utilization',
      },
      {
        quotaKey: 'anthropic_unified_7d:7d',
        quotaType: 'weekly',
        quotaLane: 'anthropic_weekly_all_model',
        utilizationField: 'anthropic-ratelimit-unified-7d-utilization',
      },
      {
        quotaKey: 'anthropic_unified_7d_sonnet:7d_sonnet',
        quotaType: 'special',
        quotaLane: 'anthropic_weekly_sonnet',
        utilizationField: 'anthropic-ratelimit-unified-7d_sonnet-utilization',
      },
    ]
    const normalizedRatios = lanes.map(
      ({ quotaKey, quotaType, quotaLane, utilizationField }) =>
        normalizeQuotaEstimatorObservationRow({
          provider: 'anthropic',
          raw_provider: 'anthropic',
          quota_key: quotaKey,
          quota_type: quotaType,
          quota_lane: quotaLane,
          raw_observation_quota_type: 'tokens',
          observed_at: '2026-07-11T06:43:00.000Z',
          consumed_pct: 1.05,
          projection_provenance_text: '1.05',
          quota_limit: 100,
          quota_used: 105,
          quota_remaining: 0,
          billing_period_start_at: '2026-07-04T06:43:00.000Z',
          billing_period_end_at: '2026-07-11T06:43:00.000Z',
          raw_provider_fields: { [utilizationField]: '1.05' },
          evidence: { source: 'anthropic_response_headers' },
        })
    )
    const missingProvenance = normalizeQuotaEstimatorObservationRow({
      provider: 'anthropic',
      raw_provider: 'anthropic',
      quota_key: 'anthropic_unified_5h:5h',
      quota_type: 'short',
      raw_observation_quota_type: 'tokens',
      consumed_pct: 1.05,
    })
    const unverifiedLane = normalizeQuotaEstimatorObservationRow({
      provider: 'anthropic',
      raw_provider: 'anthropic',
      quota_key: 'anthropic_other:5h',
      quota_type: 'short',
      raw_observation_quota_type: 'tokens',
      consumed_pct: 1.05,
      projection_provenance_text: '1.05',
    })

    expect(normalizedRatios.map((row) => row.consumed_pct)).toEqual([
      100, 100, 100,
    ])
    expect(
      normalizedRatios.map((row) => row.projection_band_center_pct)
    ).toEqual([null, null, null])
    expect(missingProvenance.consumed_pct).toBe(1.05)
    expect(unverifiedLane.consumed_pct).toBe(1.05)
    expect(normalizeQuotaEstimatorObservationRow(normalizedRatios[0])).toEqual(
      normalizedRatios[0]
    )
  })

  test('binds only preceding observation provenance to estimator intervals', () => {
    const normalizeObservation = (
      observedAt: string,
      provenanceText: string,
      consumedPct: number
    ) =>
      normalizeQuotaEstimatorObservationRow({
        provider: 'anthropic',
        raw_provider: 'anthropic',
        quota_key: 'anthropic_unified_5h:5h',
        quota_type: 'short',
        quota_lane: 'anthropic_5h_all_model',
        raw_observation_quota_type: 'tokens',
        expected_reset_at: '2026-07-22T21:10:00.000Z',
        observed_at: observedAt,
        consumed_pct: consumedPct,
        projection_provenance_text: provenanceText,
      })
    const observations = [
      normalizeObservation(
        '2026-07-22T19:16:42.199408Z',
        '0.57',
        56.99999999999999
      ),
      normalizeObservation(
        '2026-07-22T19:18:17.616356Z',
        '0.58',
        57.99999999999999
      ),
      normalizeObservation(
        '2026-07-22T19:18:22.396008Z',
        '0.59',
        58.99999999999999
      ),
      normalizeObservation('2026-07-22T19:19:00.000000Z', '1', 100),
    ]
    const estimatorRows = buildQuotaEstimatorRowsFromReadModels(
      observations,
      []
    )
    const intervals = buildQuotaEstimatorIntervals(estimatorRows)
    const firstObservationIntervals = intervals.filter(
      (interval) => interval.intervalStartAt === observations[0].observed_at
    )
    const secondObservationIntervals = intervals.filter(
      (interval) => interval.intervalStartAt === observations[1].observed_at
    )
    const cappedIntervals = intervals.filter(
      (interval) => interval.intervalStartAt === observations[2].observed_at
    )

    expect(firstObservationIntervals.length).toBeGreaterThan(0)
    expect(secondObservationIntervals.length).toBeGreaterThan(0)
    expect(cappedIntervals.length).toBeGreaterThan(0)
    expect(
      firstObservationIntervals.every(
        (interval) => interval.previousProjectionBandCenterPct === 57
      )
    ).toBe(true)
    expect(
      secondObservationIntervals.every(
        (interval) => interval.previousProjectionBandCenterPct === 58
      )
    ).toBe(true)
    expect(
      cappedIntervals.every(
        (interval) => interval.previousProjectionBandCenterPct === undefined
      )
    ).toBe(true)
    expect(estimatorRows[0].delta_pct).toBe(
      Number(observations[1].consumed_pct) -
        Number(observations[0].consumed_pct)
    )
  })
})

// ---------------------------------------------------------------------------
// S4-8: Reportable-filter sweep — all session_history-touching queries
// must include the full reportable-filter set
// ---------------------------------------------------------------------------

describe('reportable-filter sweep (S4-8)', () => {
  test('test_all_session_history_queries_have_reportable_filter', () => {
    const params = new URLSearchParams({
      from: '2026-05-01',
      to: '2026-05-08',
      provider: 'openai,anthropic',
    })
    const queries = [
      buildTokenTrendHoursQuery(params),
      buildTokenTrendScoreQuery(params),
      buildTokenTrendModelFirstSeenQuery(params),
      buildQuotaHistoryQuery(params),
      buildQuotaRangeHistoryQuery(params),
      buildQuotaEstimatorUsageBucketQuery(params),
      buildToolActivityQuery(params),
    ]

    for (const query of queries) {
      expectReportableSessionHistoryFilter(query.sql)
    }
  })
})

describe('D1-489 R3 query-construction safety', () => {
  const makeDateParams = () =>
    new URLSearchParams({
      from: '2026-05-01',
      to: '2026-05-08',
    })

  const compactTokenSignal =
    '(COALESCE(sh.input_tokens, 0) + COALESCE(sh.output_tokens, 0) + COALESCE(sh.cache_read_input_tokens, 0) + COALESCE(sh.cache_creation_input_tokens, 0) + COALESCE(sh.reasoning_tokens_reported, 0) + COALESCE(sh.reasoning_tokens_estimated, 0))'

  test('usage aggregates emit the canonical token signal expression', () => {
    const queries = [
      buildSummaryQuery(makeDateParams()),
      buildTrendQuery(makeDateParams()),
      buildTokenTrendHoursQuery(makeDateParams()),
      buildTokenTrendDayDetailQuery(
        new URLSearchParams({
          ...Object.fromEntries(makeDateParams()),
          date: '2026-05-03',
        })
      ),
      buildTokenTrendModelFirstSeenQuery(makeDateParams()),
      buildClientUsageQuery(makeDateParams()),
      buildProviderStatusUsageQuery(makeDateParams()),
    ]

    for (const query of queries) {
      expect(compactWhitespace(query.sql)).toContain(
        `SUM(${compactTokenSignal})::double precision`
      )
    }

    expect(
      compactWhitespace(buildQuotaHistoryQuery(new URLSearchParams()).sql)
    ).toContain(`${compactTokenSignal}::double precision AS tokens`)
  })

  test('date-bearing builders use the dashboard timezone and shared boundaries', () => {
    const queries = [
      buildSummaryQuery(makeDateParams()),
      buildTrendQuery(makeDateParams()),
      buildTokenTrendHealthQuery(makeDateParams()),
      buildTokenTrendHoursQuery(makeDateParams()),
      buildTokenTrendModelFirstSeenQuery(makeDateParams()),
      buildTokenTrendScoreQuery(makeDateParams()),
      buildTokenTrendDayDetailQuery(
        new URLSearchParams({
          ...Object.fromEntries(makeDateParams()),
          date: '2026-05-03',
        })
      ),
      buildToolActivityQuery(makeDateParams()),
      buildQuotaEstimatorUsageBucketQuery(makeDateParams()),
      buildQuotaEstimatorObservationQuery(makeDateParams()),
      buildQuotaRangeHistoryQuery(makeDateParams()),
      buildQuotaRangeHistoryFallbackQuery(makeDateParams()),
    ]

    for (const query of queries) {
      expect(query.sql).toContain("AT TIME ZONE 'America/New_York'")
      expect(query.sql).not.toContain("AT TIME ZONE 'UTC'")
    }

    const rangeQueries = [
      buildQuotaRangeHistoryQuery(makeDateParams()),
      buildQuotaRangeHistoryFallbackQuery(makeDateParams()),
    ]
    for (const query of rangeQueries) {
      expect(query.sql).toContain(
        "ri.fromDate < ($2::date::timestamp AT TIME ZONE 'America/New_York')"
      )
      expect(query.sql).toContain(
        "ri.expected_reset_at >= ($1::date::timestamp AT TIME ZONE 'America/New_York')"
      )
      expect(compactWhitespace(query.sql)).toContain(
        "o.expected_reset_at - CASE WHEN o.quota_period = '5h' THEN INTERVAL '5 hours'"
      )
    }
  })

  test('range-history builders share normalized CTE construction while preserving provider modes', () => {
    const fallbackQuery = buildQuotaRangeHistoryFallbackQuery(makeDateParams())
    const rangeQuery = buildQuotaRangeHistoryQuery(makeDateParams())

    for (const query of [fallbackQuery, rangeQuery]) {
      expect(query.sql.indexOf('normalized AS (')).toBe(
        query.sql.lastIndexOf('normalized AS (')
      )
      expect(query.sql).toContain("o.quota_period = '5h' THEN 'short'")
      expect(query.sql).toContain("o.quota_period = '7d' THEN 'weekly'")
      expect(query.sql).toContain(
        "o.expected_reset_at >= ($1::date::timestamp AT TIME ZONE 'America/New_York')"
      )
    }

    expect(fallbackQuery.sql).toContain(
      "WHEN lower(COALESCE(ri.provider, 'unknown')) = 'antigravity' THEN 'antigravity'"
    )
    expect(rangeQuery.sql).not.toContain(
      "WHEN lower(COALESCE(ri.provider, 'unknown')) = 'antigravity' THEN 'antigravity'"
    )
  })

  test('estimator lane CASE fragments stay aligned with their quota-key filters', () => {
    const query = buildQuotaEstimatorObservationQuery(makeDateParams())
    const mappings = [
      {
        provider: 'anthropic',
        quotaKey: 'anthropic_unified_5h:5h',
        quotaType: 'short',
        quotaLane: 'anthropic_5h_all_model',
      },
      {
        provider: 'anthropic',
        quotaKey: 'anthropic_unified_7d:7d',
        quotaType: 'weekly',
        quotaLane: 'anthropic_weekly_all_model',
      },
      {
        provider: 'anthropic',
        quotaKey: 'anthropic_unified_7d_sonnet:7d_sonnet',
        quotaType: 'special',
        quotaLane: 'anthropic_weekly_sonnet',
      },
      {
        provider: 'openai',
        quotaKey: 'codex:primary',
        quotaType: 'short',
        quotaLane: 'openai_5h_all_model',
      },
      {
        provider: 'openai',
        quotaKey: 'codex:secondary',
        quotaType: 'weekly',
        quotaLane: 'openai_weekly_all_model',
      },
      {
        provider: 'openai',
        quotaKey: 'codex_bengalfox:primary',
        quotaType: 'short_special',
        quotaLane: 'openai_codex_spark_5h',
      },
      {
        provider: 'openai',
        quotaKey: 'codex_bengalfox:secondary',
        quotaType: 'special',
        quotaLane: 'openai_codex_spark_weekly',
      },
    ]

    for (const { provider, quotaKey, quotaType, quotaLane } of mappings) {
      const condition = `WHEN o.provider = '${provider}' AND o.quota_key = '${quotaKey}'`
      expect(query.sql).toContain(`${condition} THEN '${quotaType}'`)
      expect(query.sql).toContain(`${condition} THEN '${quotaLane}'`)
      expect(query.sql).toContain(`'${quotaKey}'`)
    }
  })

  test('tool activity computes each shell label once before aggregation', () => {
    const sql = buildToolActivityQuery(makeDateParams()).sql
    const labeledStart = sql.indexOf('labeled_commands AS (')
    const shellStart = sql.indexOf('shell_labels AS (')
    const labeledCommands = sql.slice(labeledStart, shellStart)
    const shellLabels = sql.slice(shellStart)

    expect(labeledCommands.match(/\bCASE\b/g)).toHaveLength(1)
    expect(shellLabels).toContain('FROM labeled_commands')
    expect(shellLabels).not.toContain('split_part')
    expect(sql.match(/FROM shell_labels/g)).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------
// Existing tests from src/features/dashboard/lib/report-service-query-builders.test.ts
// (moved verbatim; W10 adds pgsql-parser + observation-query assertions above)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// D1-223/224/225 usage identity and billing contracts
// ---------------------------------------------------------------------------

describe('D1-223/224/225 usage identity and billing contracts', () => {
  const billingDetailFields = [
    'quota_limit',
    'quota_used',
    'quota_remaining',
    'billing_period_start_at',
    'billing_period_end_at',
    'raw_provider_fields',
    'evidence',
  ] as const

  test('test_buildUsageQuery_supports_inbound_model_alias_agent_name_and_agent_id_dimensions', () => {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'repository,inbound_model_alias,agent_name,agent_id',
        limit: '50000',
      })
    )

    expect(query.metadata.groupBy).toEqual([
      'repository',
      'inbound_model_alias',
      'agent_name',
      'agent_id',
    ])
    expect(query.sql).toContain('AS inbound_model_alias')
    expect(query.sql).toContain('AS agent_name')
    expect(query.sql).toContain('AS agent_id')
    expect(query.sql).toContain("NULLIF(sh.inbound_model_alias, '')")
    expect(query.sql).toContain("NULLIF(sh.agent_name, '')")
    expect(query.sql).toContain("NULLIF(sh.agent_id, '')")
  })

  test('test_buildUsageQuery_applies_inbound_model_alias_agent_name_and_agent_id_filters', () => {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'repository,provider_model',
        limit: '50000',
        inbound_model_alias: 'aawm-read-anthropic',
        agent_name: 'orchestrator',
        agent_id: 'agent_harness',
      })
    )

    expect(query.values).toContainEqual(['aawm-read-anthropic'])
    expect(query.values).toContainEqual(['orchestrator'])
    expect(query.values).toContainEqual(['agent_harness'])
    expect(query.sql).toContain(
      "COALESCE(NULLIF(sh.inbound_model_alias, ''), 'unknown_inbound_model') = ANY("
    )
    expect(query.sql).toContain(
      "COALESCE(NULLIF(sh.agent_name, ''), 'unknown_agent_name') = ANY("
    )
    expect(query.sql).toContain(
      "COALESCE(NULLIF(sh.agent_id, ''), 'uncaptured_agent_id') = ANY("
    )
  })

  test('test_session_diagnostics_filters_agent_id_and_inbound_alias_without_changing_usage_identity', () => {
    const params = new URLSearchParams({
      from: '2026-05-01',
      to: '2026-05-08',
      grain: 'day',
      group_by: 'provider,model,repository',
      inbound_model_alias: 'aawm-read-anthropic,unknown_inbound_model',
      agent_id: 'agent_harness,uncaptured_agent_id',
      limit: '25',
    })
    const usage = buildUsageQuery(params)
    const summary = buildSummaryQuery(params)
    const session = buildSessionDiagnosticsQuery(params)

    expect(usage.metadata.groupBy).toEqual(['provider', 'model', 'repository'])
    for (const query of [usage, summary, session]) {
      expect(query.values).toContainEqual([
        'aawm-read-anthropic',
        'unknown_inbound_model',
      ])
      expect(query.values).toContainEqual([
        'agent_harness',
        'uncaptured_agent_id',
      ])
      expect(query.sql).toContain(
        "COALESCE(NULLIF(sh.inbound_model_alias, ''), 'unknown_inbound_model') = ANY("
      )
      expect(query.sql).toContain(
        "COALESCE(NULLIF(sh.agent_id, ''), 'uncaptured_agent_id') = ANY("
      )
    }

    expect(session.sql).toContain(
      "NULLIF(sh.inbound_model_alias, '') AS inbound_model_alias"
    )
    expect(session.sql).toContain("NULLIF(sh.agent_name, '') AS agent_name")
    expect(session.sql).toContain("NULLIF(sh.agent_id, '') AS agent_id")
    expect(session.sql).toContain("COALESCE(sh.model, 'unknown') AS model")
    expect(session.sql).not.toContain('unknown_agent_name')
    expect(session.sql).not.toContain(
      "COALESCE(sh.model, 'unknown') AS inbound_model_alias"
    )
    expect(session.values).toEqual([
      '2026-05-01',
      '2026-05-08',
      ['aawm-read-anthropic', 'unknown_inbound_model'],
      ['agent_harness', 'uncaptured_agent_id'],
      50000,
      25,
    ])
  })

  test('test_buildUsageQuery_decodes_percent_encoded_csv_filter_elements', () => {
    const encodedClient = 'claude-cli%20%5B2.0.1%5D'
    const encodedProviderModel = 'openai%2Fgpt-4.1'
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'repository,provider_model',
        limit: '50000',
        client: encodedClient,
        provider_model: encodedProviderModel,
      })
    )

    expect(query.values).toContainEqual(['claude-cli [2.0.1]'])
    expect(query.values).toContainEqual(['openai/gpt-4.1'])
    expect(query.values).not.toContainEqual([encodedClient])
    expect(query.values).not.toContainEqual([encodedProviderModel])
  })

  test('test_buildToolActivityQuery_includes_and_returns_agent_id_grouping', () => {
    const query = buildToolActivityQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        agent_id: 'agent_harness',
      })
    )

    expect(query.values).toEqual([
      '2026-05-01',
      '2026-05-08',
      5000,
      ['agent_harness'],
    ])
    expect(query.sql).toContain("NULLIF(a.agent_id, '')")
    expect(query.sql).toContain("NULLIF(sh.agent_id, '')")
    expect(query.sql).toContain('agent_name')
    expect(query.sql).toContain('GROUP BY')
    expect(query.sql).toMatch(/SELECT[\s\S]*agent_ids[\s\S]*FROM outer_counts/)
  })

  test('test_quota_queries_surface_billing_detail_fields_when_present', () => {
    const quotaQuery = buildQuotaQuery()
    const estimatorQuery = buildQuotaEstimatorObservationQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    for (const field of billingDetailFields) {
      expect(quotaQuery.sql).toContain(field)
      expect(estimatorQuery.sql).toContain(field)
    }
    expect(quotaQuery.sql).toContain('public.rate_limit_observations')
    expect(estimatorQuery.sql).toContain('public.rate_limit_observations')
  })
})

// ---------------------------------------------------------------------------
// D1-444 direct column reads vs defensive to_jsonb extraction
// ---------------------------------------------------------------------------

describe('D1-444 direct column reads for confirmed schema columns', () => {
  test('test_session_history_and_tool_activity_queries_read_confirmed_columns_directly', () => {
    const usageQuery = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'repository,inbound_model_alias,agent_name,agent_id',
        limit: '50000',
      })
    )
    const toolQuery = buildToolActivityQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )
    const sessionQuery = buildSessionDiagnosticsQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08', limit: '5' })
    )

    for (const sql of [usageQuery.sql, toolQuery.sql, sessionQuery.sql]) {
      expect(sql).not.toMatch(/to_jsonb\(sh\)->>/)
    }
    expect(toolQuery.sql).not.toMatch(/to_jsonb\(a\)->>/)
    expect(usageQuery.sql).toContain('sh.inbound_model_alias')
    expect(usageQuery.sql).toContain('sh.agent_name')
    expect(usageQuery.sql).toContain('sh.agent_id')
    expect(toolQuery.sql).toContain('a.agent_id')
    expect(sessionQuery.sql).toContain('sh.trace_id')
    expect(sessionQuery.sql).toContain('sh.model_group')
  })

  test('test_rate_limit_observations_queries_read_confirmed_columns_directly', () => {
    const quotaQuery = buildQuotaQuery()
    const historyQuery = buildQuotaHistoryQuery(new URLSearchParams())
    const rangeQuery = buildQuotaRangeHistoryQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )
    const estimatorQuery = buildQuotaEstimatorObservationQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    for (const sql of [quotaQuery.sql, estimatorQuery.sql]) {
      expect(sql).toContain('o.quota_limit')
      expect(sql).toContain('o.quota_used')
      expect(sql).toContain('o.quota_remaining')
      expect(sql).toContain('o.billing_period_start_at')
      expect(sql).toContain('o.billing_period_end_at')
      expect(sql).toContain('o.raw_provider_fields')
      expect(sql).toContain('o.evidence')
    }

    for (const sql of [quotaQuery.sql, historyQuery.sql, rangeQuery.sql]) {
      expect(sql).toContain('o.source')
      expect(sql).toContain('o.client')
      expect(sql).not.toMatch(/to_jsonb\(o\)->>/)
      expect(sql).not.toMatch(/to_jsonb\(o\)->'/)
    }

    expect(estimatorQuery.sql).not.toMatch(/to_jsonb\(o\)->>/)
    expect(estimatorQuery.sql).not.toMatch(/to_jsonb\(o\)->'/)
  })

  test('test_rate_limit_intervals_source_and_client_remain_defensive_to_jsonb', () => {
    const rangeQuery = buildQuotaRangeHistoryQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )
    const historyQuery = buildQuotaHistoryQuery(new URLSearchParams())

    expect(rangeQuery.sql).toContain(
      "NULLIF(TRIM(BOTH FROM COALESCE(to_jsonb(ri)->>'source', '')), '') AS source"
    )
    expect(rangeQuery.sql).toContain(
      "NULLIF(TRIM(BOTH FROM COALESCE(to_jsonb(ri)->>'client', '')), '') AS client"
    )
    expect(historyQuery.sql).toContain("to_jsonb(ri)->>'source'")
    expect(historyQuery.sql).toContain("to_jsonb(ri)->>'client'")
  })
})
// ---------------------------------------------------------------------------
// D1-429 tenant_id authoritative repository dimension contract
// ---------------------------------------------------------------------------

describe('D1-429 tenant_id authoritative repository dimension contract', () => {
  const tenantBackedRepositoryExpr = "COALESCE(sh.tenant_id, 'unknown')"

  const forbiddenRepositoryInferencePatterns = [
    /\bsh\.repository\b/,
    /trace_user_id/,
    /repository_tenant_fallback_skipped/,
    /trace_user_tenant_fallback_skipped/,
    /metadata->>'repository'/,
  ] as const

  function expectNoForbiddenRepositoryInferenceSources(sql: string) {
    for (const pattern of forbiddenRepositoryInferencePatterns) {
      expect(sql).not.toMatch(pattern)
    }
  }

  test('buildUsageQuery_groups_repository_dimension_from_tenant_id_only', () => {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'repository,provider,model',
        limit: '50000',
      })
    )

    expect(query.metadata.groupBy).toContain('repository')
    expect(query.sql).toContain(`${tenantBackedRepositoryExpr} AS repository`)
    expect(query.sql).toContain(`${tenantBackedRepositoryExpr},`)
    expectNoForbiddenRepositoryInferenceSources(query.sql)
  })

  test('buildUsageQuery_filters_repository_by_tenant_id_not_session_history_repository', () => {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'provider,model',
        limit: '50000',
        repository: 'tenant-a,tenant-b',
      })
    )

    expect(query.values).toContainEqual(['tenant-a', 'tenant-b'])
    expect(query.sql).toContain(`${tenantBackedRepositoryExpr} = ANY(`)
    expectNoForbiddenRepositoryInferenceSources(query.sql)
  })

  test('buildUsageQuery_tokenTrendHours_and_quotaQuery_do_not_consume_context_window_diagnostics', () => {
    const diagnosticOnlyKeys = [
      'anthropic_context_window_mode',
      'anthropic_context_window_requested_tokens',
      'anthropic_context_window_source',
      'anthropic_context_window_beta',
      'anthropic_context_window_classification',
    ] as const
    const aggregateQueries = [
      buildUsageQuery(
        new URLSearchParams({
          from: '2026-05-01',
          to: '2026-05-08',
          grain: 'day',
          group_by: 'provider,model',
          limit: '50000',
        })
      ).sql,
      buildTokenTrendHoursQuery(
        new URLSearchParams({
          from: '2026-05-01',
          to: '2026-05-08',
        })
      ).sql,
      buildQuotaQuery().sql,
    ]

    for (const sql of aggregateQueries) {
      for (const key of diagnosticOnlyKeys) {
        expect(sql).not.toContain(key)
      }
    }
  })

  test('buildSessionDiagnosticsQuery_projects_and_filters_repository_from_tenant_id', () => {
    const query = buildSessionDiagnosticsQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        repository: 'tenant-repo-a',
        limit: '100',
      })
    )

    expect(query.values).toContainEqual(['tenant-repo-a'])
    expect(query.sql).toContain(`${tenantBackedRepositoryExpr} AS repository`)
    expect(query.sql).toContain(`${tenantBackedRepositoryExpr} = ANY(`)
    expectNoForbiddenRepositoryInferenceSources(query.sql)
  })

  test('buildSessionDiagnosticsQuery_projects_nullable_host_attribution_without_repository_coalescing', () => {
    const query = buildSessionDiagnosticsQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        repository: 'tenant-repo-a',
        limit: '100',
      })
    )

    expect(query.sql).toContain('sh.host_name AS host_name')
    expect(query.sql).toContain('sh.client_ip AS client_ip')
    expect(query.sql).toContain(`${tenantBackedRepositoryExpr} AS repository`)
    expect(query.sql).toContain(`${tenantBackedRepositoryExpr} = ANY(`)
    expect(query.sql).not.toContain('COALESCE(sh.host_name')
    expect(query.sql).not.toContain('COALESCE(sh.client_ip')
    expectNoForbiddenRepositoryInferenceSources(query.sql)
  })

  test('buildToolActivityQuery_applies_tenant_id_backed_repository_filter_on_joined_session_history', () => {
    const query = buildToolActivityQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        repository: 'tenant-tool-activity',
      })
    )

    expect(query.values).toContainEqual(['tenant-tool-activity'])
    expect(query.sql).toContain(`${tenantBackedRepositoryExpr} = ANY(`)
    expectNoForbiddenRepositoryInferenceSources(query.sql)
  })

  test('buildTokenTrendHoursQuery_applies_tenant_id_backed_repository_filter', () => {
    const query = buildTokenTrendHoursQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        repository: 'tenant-trend-hours',
      })
    )

    expect(query.values).toContainEqual(['tenant-trend-hours'])
    expect(query.sql).toContain(`${tenantBackedRepositoryExpr} = ANY(`)
    expectNoForbiddenRepositoryInferenceSources(query.sql)
  })
})

// ---------------------------------------------------------------------------
// D1-212/215/213/178/221/222 session diagnostics contracts
// ---------------------------------------------------------------------------

describe('D1-212/215/213/178/221/222 session diagnostics contracts', () => {
  const exactMetadataKeys = [
    'credential_family',
    'grok_native_oauth_managed',
    'grok_native_entrypoint',
    'usage_output_contract_required_final_phrase',
    'usage_output_contract_required_final_phrase_present',
    'usage_output_contract_failure_class',
    'usage_output_contract_setup_only_detected',
    'xai_responses_request_sanitized',
    'xai_responses_sanitized_removed_params',
    'xai_responses_sanitized_tool_count',
    'xai_responses_sanitized_tool_types',
    'xai_tool_choice_without_tools_removed',
    'xai_tool_choice_without_tools_removed_reason',
    'session_history_transcript_attribution_status',
    'session_history_transcript_attribution_source',
    'session_history_transcript_attribution',
    'aawm_tool_definition_snapshot_hash',
    'aawm_tool_definition_snapshot',
    'aawm_alias_routing_audit_events',
    'anthropic_context_window_mode',
    'anthropic_context_window_requested_tokens',
    'anthropic_context_window_source',
    'anthropic_context_window_beta',
    'anthropic_context_window_classification',
  ] as const

  test('test_buildSessionDiagnosticsQuery_selects_exact_metadata_keys_and_filters', () => {
    const query = buildSessionDiagnosticsQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        provider: 'xai,anthropic',
        model: 'grok-composer-2.5-fast,claude-opus-4-8',
        repository: 'dashboard-shell',
        client: 'grok-build,codex-tui',
        limit: '250',
      })
    )

    expect(query.metadata).toEqual({
      from: '2026-05-01',
      to: '2026-05-08',
      limit: 250,
      candidateLimit: 50000,
    })
    expect(query.values).toEqual([
      '2026-05-01',
      '2026-05-08',
      ['xai', 'anthropic'],
      ['grok-composer-2.5-fast', 'claude-opus-4-8'],
      ['dashboard-shell'],
      ['grok-build', 'codex-tui'],
      50000,
      250,
    ])
    expect(query.sql).toContain('FROM public.session_history sh')
    expect(query.sql).toContain('WITH candidate_sessions AS MATERIALIZED')
    expect(query.sql).toContain('recent_sessions AS MATERIALIZED')
    expect(query.sql).toContain('ORDER BY sh.created_at DESC')
    expect(query.sql).toContain('LIMIT $7')
    expect(query.sql).toContain('LIMIT $8')
    expect(query.sql).not.toMatch(/metadata::text/i)

    for (const key of exactMetadataKeys) {
      expect(query.sql).toContain(`metadata->>'${key}'`)
    }

    expect(query.sql).toContain('AS diagnostic_flags')
    expect(query.sql).toContain('AS diagnostic_categories')
    expect(query.sql).toContain('AS grok_oauth')
    expect(query.sql).toContain('AS output_contract')
    expect(query.sql).toContain('AS xai_sanitizer')
    expect(query.sql).toContain('AS transcript_attribution')
    expect(query.sql).toContain('AS tool_definitions')
    expect(query.sql).toContain('AS alias_route_events')
  })

  test('test_buildSessionDiagnosticsQuery_projects_grok_side_channel_metadata', () => {
    const query = buildSessionDiagnosticsQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grok_side_channel: 'true',
        grok_side_channel_endpoint_type: 'register,replicas_update',
        limit: '50',
      })
    )

    expect(query.values).toEqual([
      '2026-05-01',
      '2026-05-08',
      ['register', 'replicas_update'],
      50000,
      50,
    ])
    expect(query.sql).toContain("metadata->>'grok_side_channel'")
    expect(query.sql).toContain("metadata->>'grok_side_channel_endpoint_type'")
    expect(query.sql).toContain(
      "metadata->>'grok_side_channel_endpoint_path_template'"
    )
    expect(query.sql).toContain(
      "metadata->>'grok_side_channel_request_content_type'"
    )
    expect(query.sql).toContain(
      "metadata->>'grok_side_channel_request_body_byte_length'"
    )
    expect(query.sql).toContain(
      "metadata->>'grok_side_channel_request_body_sha256'"
    )
    expect(query.sql).toContain(
      "metadata->>'grok_side_channel_request_body_digest_source'"
    )
    expect(query.sql).toContain(
      "metadata->>'grok_side_channel_request_json_container_type'"
    )
    expect(query.sql).toContain(
      "metadata->'grok_side_channel_request_top_level_key_types'"
    )
    expect(query.sql).toContain(
      "metadata->>'grok_side_channel_request_array_length'"
    )
    expect(query.sql).toContain('AS grok_side_channel')
    expect(query.sql).toContain("'grok_side_channel'::text")
    expect(query.sql).not.toMatch(/metadata::text/i)
    expect(query.sql).not.toContain('raw_body')
    expect(query.sql).not.toContain('authorization')
  })

  test('test_buildSessionDiagnosticsQuery_joins_alias_audit_and_tool_definition_snapshots', () => {
    const query = buildSessionDiagnosticsQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        limit: '100',
      })
    )

    expect(query.sql).toContain('public.aawm_alias_routing_audit')
    expect(query.sql).toContain(
      'public.session_history_tool_definition_snapshots'
    )
    expect(query.sql).toContain('alias_route_events')
    expect(query.sql).toContain('tool_definition_snapshot')
    expect(query.sql).toContain('snapshot_hash')
    expect(query.sql).toContain('ORDER BY observed_at')
    expect(query.sql).toContain('aawm_tool_definition_snapshot_hash')
    expect(query.sql).toContain('aawm_tool_definition_snapshot')
    expect(query.sql).toContain('aawm_alias_routing_audit_events')
    expect(query.sql).toContain('session_history_transcript_attribution')
    expect(query.sql).toContain(
      "metadata->'session_history_transcript_attribution'->>'reason'"
    )
    expect(query.sql).toContain(
      "metadata->'session_history_transcript_attribution'->>'match_rule'"
    )
    expect(query.sql).toContain(
      "metadata->'session_history_transcript_attribution'->>'updated_at'"
    )
    expect(query.sql).toContain('xai_responses_sanitized_tools')
    expect(query.sql).toContain('xai_tool_choice_without_tools_removed_reason')
    expect(query.sql).toContain('usage_output_contract_setup_only_detected')
    expect(query.sql).toContain('grok_native_oauth_managed')
    expect(query.sql).toContain('grok_native_entrypoint')
    expect(query.sql).not.toContain('IS NOT DISTINCT FROM sh.litellm_call_id')
    expect(query.sql).not.toContain('IS NOT DISTINCT FROM sh.session_id')
    expect(query.sql).not.toContain(
      "IS NOT DISTINCT FROM NULLIF(sh.trace_id, '')"
    )
    expect(query.sql).not.toContain('aa_probe')
  })

  test('test_buildSessionDiagnosticsQuery_keeps_alias_audit_matching_after_limited_rows', () => {
    const query = buildSessionDiagnosticsQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        limit: '5',
      })
    )

    expect(query.sql).toContain('FROM recent_sessions rs')
    expect(query.sql).toContain('LEFT JOIN LATERAL')
    expect(query.sql).toContain('FROM public.aawm_alias_routing_audit aa')
    expect(query.sql).toContain(
      "rs.metadata->>'aawm_alias_routing_audit_events' IS NOT NULL"
    )
    expect(query.sql).toContain(
      "rs.metadata->>'codex_auto_agent_audit_events' IS NOT NULL"
    )
    expect(query.sql).toContain(
      "rs.metadata->>'anthropic_auto_agent_audit_events' IS NOT NULL"
    )
    expect(query.sql).toContain("NULLIF(aa.litellm_call_id, '') IS NOT NULL")
    expect(query.sql).toContain('rs.litellm_call_id IS NOT NULL')
    expect(query.sql).toContain(
      "NULLIF(aa.litellm_call_id, '') = rs.litellm_call_id"
    )
    expect(query.sql).toContain("NULLIF(aa.session_id, '') IS NOT NULL")
    expect(query.sql).toContain('rs.session_id IS NOT NULL')
    expect(query.sql).toContain("NULLIF(aa.session_id, '') = rs.session_id")
    expect(query.sql).toContain("NULLIF(aa.trace_id, '') IS NOT NULL")
    expect(query.sql).toContain('rs.trace_id IS NOT NULL')
    expect(query.sql).toContain("NULLIF(aa.trace_id, '') = rs.trace_id")
    expect(query.sql).toContain(
      "rs.metadata->>'aawm_tool_definition_capture_version' IS NOT NULL"
    )
    expect(query.sql).toContain(
      "rs.metadata->>'aawm_tool_definition_snapshot_hash' IS NOT NULL"
    )
    expect(query.sql).toContain(
      "rs.metadata->>'aawm_tool_definition_snapshot' IS NOT NULL"
    )
    expect(query.sql).toContain('rs.session_id IS NOT NULL')
    expect(query.sql).toContain("NULLIF(td.session_id, '') = rs.session_id")
    expect(query.sql).toContain(
      "NULLIF(td.snapshot_hash, '') = rs.metadata->>'aawm_tool_definition_snapshot_hash'"
    )
  })

  test('test_buildSessionDiagnosticsQuery_alias_audit_join_rejects_null_null_correlation_keys', () => {
    const query = buildSessionDiagnosticsQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        limit: '10',
      })
    )

    const lateralAudit = query.sql.match(
      /LEFT JOIN LATERAL \([\s\S]*?\) alias_audit ON TRUE/
    )?.[0]
    expect(lateralAudit).toBeTruthy()

    expect(query.sql).not.toMatch(
      /IS NOT DISTINCT FROM\s+(rs|sh)\.(litellm_call_id|session_id|trace_id)/
    )
    expect(query.sql).not.toMatch(/IS NOT DISTINCT FROM\s+NULLIF\(sh\.trace_id/)

    for (const key of ['litellm_call_id', 'session_id', 'trace_id'] as const) {
      expect(lateralAudit).toContain(`NULLIF(aa.${key}, '') IS NOT NULL`)
      expect(lateralAudit).toContain(`rs.${key} IS NOT NULL`)
      expect(lateralAudit).toContain(`NULLIF(aa.${key}, '') = rs.${key}`)
    }
  })

  test('test_buildSessionDiagnosticsQuery_projects_anthropic_context_window_metadata', () => {
    const query = buildSessionDiagnosticsQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        limit: '25',
      })
    )

    expect(query.sql).toContain("metadata->>'anthropic_context_window_mode'")
    expect(query.sql).toContain(
      "metadata->>'anthropic_context_window_requested_tokens'"
    )
    expect(query.sql).toContain("metadata->>'anthropic_context_window_source'")
    expect(query.sql).toContain("metadata->>'anthropic_context_window_beta'")
    expect(query.sql).toContain(
      "metadata->'anthropic_context_window_classification'"
    )
    expect(query.sql).toContain('AS anthropic_context_window')
    expect(query.sql).toContain("'anthropic_context_window'::text")
    expect(query.sql).toContain("'context_window'::text")
  })
})

describe('D1-501 session diagnostics stream completeness', () => {
  const searchParams = new URLSearchParams({
    from: '2026-05-01',
    to: '2026-05-08',
    limit: '25',
  })

  test('test_buildSessionDiagnosticsQuery_admits_stream_only_rows_and_projects_safe_scalars', () => {
    const query = buildSessionDiagnosticsQuery(searchParams)
    const predicate = sessionDiagnosticsStreamMetadataPresentSql('metadata')
    const recentStart = query.sql.indexOf('recent_sessions AS MATERIALIZED')
    const recentEnd = query.sql.indexOf('diagnostic_rows AS')
    const recentSql = query.sql.slice(recentStart, recentEnd)
    const projectionSql = sessionDiagnosticsStreamProjectionSql('metadata')

    expect(recentStart).toBeGreaterThan(-1)
    expect(recentEnd).toBeGreaterThan(recentStart)
    expect(predicate).not.toContain('credential_family')
    expect(predicate).toContain(
      "jsonb_typeof(metadata->'aawm_stream_tracker_state') = 'object'"
    )
    expect(predicate).toContain(
      "metadata->>'aawm_stream_synthetic_terminal' IS NOT NULL"
    )
    expect(predicate).toContain(
      "NULLIF(btrim(metadata->>'aawm_stream_incomplete_reason'), '') IS NOT NULL"
    )
    expect(predicate).toContain(
      "NULLIF(btrim(metadata->>'aawm_stream_recovery_outcome'), '') IS NOT NULL"
    )
    expect(predicate).toContain(
      "NULLIF(btrim(metadata->>'aawm_stream_recovery_parent_litellm_call_id'), '') IS NOT NULL"
    )
    expect(predicate).toContain(
      "NULLIF(btrim(metadata->>'aawm_stream_recovery_previous_response_id'), '') IS NOT NULL"
    )
    expect(recentSql).toContain(`OR ${predicate}`)

    expect(query.sql).toContain(sessionDiagnosticsStreamFlagSql('metadata'))
    expect(query.sql).toContain(sessionDiagnosticsStreamCategorySql('metadata'))
    expect(query.sql).toContain(`${projectionSql} AS stream_diagnostics`)
    expect(projectionSql).toContain('jsonb_strip_nulls(jsonb_build_object(')
    for (const key of [
      'provider_terminal_event_type',
      'provider_terminal_observed',
      'synthetic_terminal_event_type',
      'parse_ambiguity',
      'partial_frame',
      'sequence_ambiguity',
      'state_omitted',
      'aawm_stream_synthetic_terminal',
      'aawm_stream_incomplete_reason',
      'aawm_stream_terminal_event_type',
      'aawm_stream_recovery_outcome',
      'aawm_stream_recovery_parent_litellm_call_id',
      'aawm_stream_recovery_previous_response_id',
    ]) {
      expect(projectionSql).toContain(`'${key}'`)
    }
    expect(projectionSql).toContain(
      "jsonb_typeof((metadata->'aawm_stream_tracker_state')->'provider_terminal_observed') = 'boolean'"
    )
    expect(projectionSql).toContain(
      "jsonb_typeof((metadata->'aawm_stream_tracker_state')->'parse_ambiguity') = 'boolean'"
    )
    expect(projectionSql).not.toContain(
      "COALESCE((metadata->'aawm_stream_tracker_state')->>'provider_terminal_observed', 'false')"
    )
    expect(projectionSql).not.toContain('tool_argument_summaries')
    expect(projectionSql).not.toContain('omission_metadata')
    expect(projectionSql).not.toContain('unsupported_event_types')
    expect(projectionSql).not.toContain('aawm_failure_origin')
    expect(projectionSql).not.toContain(
      'aawm_responses_stream_failure_retryable'
    )
    expect(projectionSql).not.toContain('aawm_delivered_disposition')
    expect(projectionSql).not.toContain('aawm_provider_terminal_payload')
    expect(query.sql).not.toContain('tool_argument_summaries')
    expect(query.sql).not.toContain('aawm_failure_origin')
    expect(query.sql).not.toContain('aawm_responses_stream_failure_retryable')
    expect(query.sql).not.toContain('aawm_delivered_disposition')
    expect(query.sql).not.toMatch(/metadata::text/i)
  })

  test('test_normalizeSessionDiagnosticsStream_preserves_false_and_drops_unsafe_producer_fields', () => {
    const normalized = normalizeSessionDiagnosticsStream({
      provider_terminal_event_type: 'response.incomplete',
      provider_terminal_observed: false,
      synthetic_terminal_event_type: 'response.incomplete',
      parse_ambiguity: true,
      partial_frame: false,
      sequence_ambiguity: false,
      state_omitted: false,
      aawm_stream_synthetic_terminal: true,
      aawm_stream_incomplete_reason: ` ${'upstream_stream_parse_ambiguity'}${'y'.repeat(200)}`,
      aawm_stream_recovery_outcome: 'exhausted',
      aawm_stream_recovery_parent_litellm_call_id: 'call-originating',
      aawm_stream_recovery_previous_response_id: 'resp-previous',
      aawm_stream_terminal_event_type: 'response.incomplete',
      tool_argument_summaries: [{ arguments: 'SECRET_TOOL_ARG' }],
      omission_metadata: { raw: 'PAYLOAD' },
      unsupported_event_types: ['response.custom'],
      item_status_counts: { completed: 1 },
      open_state_counts: { output_items: 1 },
      authorization: 'Bearer secret-token',
      api_key: 'sk-secret',
      aawm_failure_origin: 'local_missing_terminal',
      aawm_responses_stream_failure_retryable: true,
      aawm_delivered_disposition: 'incomplete',
      aawm_provider_terminal_payload: { status: 'failed' },
    })

    expect(normalized).toMatchObject({
      provider_terminal_event_type: 'response.incomplete',
      provider_terminal_observed: false,
      synthetic_terminal_event_type: 'response.incomplete',
      parse_ambiguity: true,
      partial_frame: false,
      sequence_ambiguity: false,
      state_omitted: false,
      aawm_stream_synthetic_terminal: true,
      aawm_stream_recovery_outcome: 'exhausted',
      aawm_stream_recovery_parent_litellm_call_id: 'call-originating',
      aawm_stream_recovery_previous_response_id: 'resp-previous',
      aawm_stream_terminal_event_type: 'response.incomplete',
    })
    expect(normalized?.aawm_stream_incomplete_reason).toHaveLength(160)
    expect(JSON.stringify(normalized)).not.toContain('SECRET_TOOL_ARG')
    expect(JSON.stringify(normalized)).not.toContain('Bearer')
    expect(JSON.stringify(normalized)).not.toContain('sk-secret')
    expect(normalized).not.toHaveProperty('tool_argument_summaries')
    expect(normalized).not.toHaveProperty('aawm_failure_origin')
    expect(normalized).not.toHaveProperty(
      'aawm_responses_stream_failure_retryable'
    )
    expect(normalized).not.toHaveProperty('aawm_delivered_disposition')

    const absentVersusFalse = normalizeSessionDiagnosticsStream({
      provider_terminal_observed: false,
    })
    expect(absentVersusFalse).toEqual({ provider_terminal_observed: false })
    expect(absentVersusFalse).not.toHaveProperty('parse_ambiguity')
    expect(absentVersusFalse).not.toHaveProperty('partial_frame')
    expect(normalizeSessionDiagnosticsStream({})).toBeNull()
    expect(normalizeSessionDiagnosticsStream(null)).toBeNull()
    expect(
      normalizeSessionDiagnosticsStream({
        provider_terminal_event_type: ['response.completed'],
        provider_terminal_observed: true,
        aawm_stream_incomplete_reason: 'Bearer secret-token',
      })
    ).toEqual({ provider_terminal_observed: true })
  })
})

describe('report-service query builders', () => {
  test('test_buildUsageQuery_keeps_legacy_quota_columns_without_rate_limit_joins', () => {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'provider,model,repository',
        limit: '50000',
      })
    )

    expect(query.values).toEqual(['2026-05-01', '2026-05-08', 50000])
    expect(query.sql).toContain(
      'NULL::timestamp with time zone AS weekly_reset_first'
    )
    expect(query.sql).toContain('NULL::double precision AS min_short_pct')
    expect(query.sql).not.toContain('LEFT JOIN LATERAL')
    expect(query.sql).not.toContain('public.rate_limit_intervals')
    expect(query.sql).not.toContain('quota_key_gaps')
    expect(query.sql).not.toContain('public.rate_limit_observations')
    expect(query.sql).not.toContain('session_history_tool_activity')
    expect(query.sql).not.toContain('outer_counts')
    expect(query.sql).not.toContain('shell_labels')
  })

  test('test_buildUsageQuery_exposes_agent_score_aggregates_without_null_to_zero_scores', () => {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'provider,model,repository',
        limit: '50000',
      })
    )

    expect(query.sql).toContain('AS agent_quality_score')
    expect(query.sql).toContain('AS agent_instruction_score')
    expect(query.sql).toContain('AS agent_tool_score')
    expect(query.sql).toContain('AS agent_contract_score')
    expect(query.sql).toContain('AS agent_progress_score')
    expect(query.sql).toContain('AS agent_risk_score')
    expectSelectAlias(query.sql, 'agent_discovery_inventory_coverage_score')
    expectSelectAlias(query.sql, 'agent_discovery_inventory_coverage_evaluated')
    expectSelectAlias(query.sql, 'agent_discovery_inventory_coverage_possible')
    expectSelectAlias(query.sql, 'agent_discovery_inventory_coverage_failures')
    expectSelectAlias(query.sql, 'agent_discovery_inventory_missing_count')
    expectSelectAlias(query.sql, 'agent_terminal_completion_score')
    expectSelectAlias(query.sql, 'agent_terminal_completion_evaluated')
    expectSelectAlias(query.sql, 'agent_terminal_completion_possible')
    expectSelectAlias(query.sql, 'agent_terminal_completion_failures')
    expect(query.sql).toContain('AS agent_compact_summary_events')
    expect(query.sql).toContain('AS agent_compact_summary_thread_count')
    expect(query.sql).toContain('AS agent_compact_summary_id_count')
    expect(query.sql).toContain('AS agent_compact_summary_resume_contexts')
    expect(query.sql).toContain('AS agent_compact_summary_verify_contexts')
    expect(query.sql).toContain('AS agent_compact_summary_source_counts')
    expect(query.sql).toContain(
      'NULL::double precision AS agent_compact_summary_events'
    )
    expect(query.sql).toContain(
      'NULL::double precision AS agent_compact_summary_resume_contexts'
    )
    expect(query.sql).toContain(
      'NULL::double precision AS agent_compact_summary_verify_contexts'
    )
    expect(query.sql).toContain('AS agent_empty_completion_failures')
    expect(query.sql).toContain('AS agent_ignored_path_tracking_policy_score')
    expect(query.sql).toContain('AS agent_baseline_deflection_attempted_score')
    expect(query.sql).toContain(
      'AS agent_sleep_wellness_interruption_incident_score'
    )
    expect(query.sql).toContain('NULL::double precision AS agent_quality_score')
    expect(query.sql).not.toContain(
      'COALESCE(sh.discovery_inventory_coverage_score, 0)'
    )
    expect(query.sql).not.toContain('/compact')
    expect(query.sql).not.toContain('reason_source AS MATERIALIZED')
    expect(query.sql).not.toContain('reason_bounds AS')
    expect(query.sql).not.toContain('reason_summary')
    expect(query.sql).not.toContain('COALESCE(sh.trace_quality_score, 0)')
  })

  test('test_buildUsageQuery_projects_filtered_columns_without_select_star', () => {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'provider,model,repository',
        limit: '50000',
      })
    )

    expect(query.sql).toContain('WITH filtered AS')
    expect(query.sql).not.toContain('SELECT sh.*')
    expect(query.sql).toContain('sh.created_at')
    expect(query.sql).toContain('sh.start_time')
    expect(query.sql).toContain('sh.provider')
    expect(query.sql).toContain('sh.model')
    expect(query.sql).toContain('sh.response_cost_usd')
    expect(query.sql).not.toContain('sh.agent_score_reasons')
    expect(query.sql).toContain('sh.sleep_wellness_interruption_elapsed_ms')
    expect(query.sql).toContain('FROM filtered sh')
  })

  test('test_buildUsageQuery_exposes_latency_split_and_throughput_percentiles', () => {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'provider,model,repository',
        limit: '50000',
      })
    )

    expect(query.sql).toContain('AS total_server_elapsed_p95_ms')
    expect(query.sql).toContain('AS llm_upstream_elapsed_p95_ms')
    expect(query.sql).toContain('AS ttft_p95_ms')
    expect(query.sql).toContain('AS litellm_processing_p95_ms')
    expect(query.sql).toContain('AS latency_unclassified_p95_ms')
    expect(query.sql).toContain(
      'AS previous_response_to_current_request_p95_ms'
    )
    expect(query.sql).toContain('AS llm_upstream_output_tokens_per_second_p95')
    expect(query.sql).toContain('AS llm_stream_output_tokens_per_second_p95')
  })

  test('test_buildUsageQuery_exposes_config_change_aggregates_and_filters', () => {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'provider,model,repository',
        limit: '50000',
        changed_env_file: 'true,null',
        changed_gitignore: 'false',
      })
    )

    expect(query.values).toEqual(['2026-05-01', '2026-05-08', 50000])
    expect(query.sql).toContain('AS config_change_evaluated_rows')
    expect(query.sql).toContain('AS config_change_unevaluated_rows')
    expect(query.sql).toContain('AS config_change_any_true_rows')
    expect(query.sql).toContain('AS changed_pre_commit_config_true_rows')
    expect(query.sql).toContain('AS changed_pre_commit_config_false_rows')
    expect(query.sql).toContain('AS changed_pre_commit_config_unknown_rows')
    expect(query.sql).toContain('AS changed_env_file_true_rows')
    expect(query.sql).toContain('AS changed_pyproject_toml_true_rows')
    expect(query.sql).toContain('AS changed_gitignore_true_rows')
    expect(query.sql).toContain(
      '(sh.changed_env_file IS TRUE OR sh.changed_env_file IS NULL)'
    )
    expect(query.sql).toContain('(sh.changed_gitignore IS FALSE)')
  })

  test('test_buildUsageQuery_uses_reportable_predicate', () => {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'provider,model,repository',
        limit: '50000',
      })
    )

    expectReportableSessionHistoryFilter(query.sql)
    expect(query.sql).not.toContain('reason_bounds AS')
    expect(query.sql).not.toContain('reason_source AS MATERIALIZED')
  })

  test('aggregate_and_trend_use_same_eligibility', async () => {
    const params = new URLSearchParams({
      from: '2026-05-01',
      to: '2026-05-08',
      grain: 'day',
      group_by: 'provider,model',
      limit: '50000',
    })

    const reportService = (await import('./report-service.mjs')) as {
      buildSummaryQuery?: (searchParams: URLSearchParams) => { sql: string }
      buildTrendQuery?: (searchParams: URLSearchParams) => { sql: string }
      buildClientUsageQuery?: (searchParams: URLSearchParams) => { sql: string }
      buildProviderStatusUsageQuery?: (searchParams: URLSearchParams) => {
        sql: string
      }
    }
    const aggregateBuilderNames = [
      'buildSummaryQuery',
      'buildTrendQuery',
      'buildClientUsageQuery',
      'buildUsageQuery',
      'buildProviderStatusUsageQuery',
    ] as const

    for (const name of aggregateBuilderNames) {
      const builder =
        name === 'buildUsageQuery' ? buildUsageQuery : reportService[name]
      expect(
        builder,
        `${name} must be available for aggregate eligibility tests`
      ).toBeTypeOf('function')
      expectReportableSessionHistoryFilter(builder!(params).sql)
    }
  })

  test('test_parseUsageReportSort_supports_period_start_dotted_desc', () => {
    const { sort, sortDirection } = parseUsageReportSort(
      new URLSearchParams({
        sort: 'period_start.desc',
      })
    )

    expect(sort).toBe('period_start')
    expect(sortDirection).toBe('DESC')
  })

  test('test_parseUsageReportSort_supports_period_start_with_direction_param', () => {
    const { sort, sortDirection } = parseUsageReportSort(
      new URLSearchParams({
        sort: 'period_start',
        direction: 'asc',
      })
    )

    expect(sort).toBe('period_start')
    expect(sortDirection).toBe('ASC')
  })

  test('test_buildUsageQuery_rejects_invalid_limits_consistently', () => {
    const baseParams = {
      from: '2026-05-01',
      to: '2026-05-08',
      grain: 'day',
      group_by: 'provider',
    }

    for (const limit of ['not-a-number', '0', '-1', '1.5', 'Infinity']) {
      expect(() =>
        buildUsageQuery(new URLSearchParams({ ...baseParams, limit }))
      ).toThrow(`Invalid limit: ${limit}`)
    }
  })

  test('test_buildUsageQuery_retains_the_hard_upper_limit', () => {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'provider',
        limit: '50001',
      })
    )

    expect(query.metadata.limit).toBe(50_000)
    const values = query.values ?? []
    expect(values[values.length - 1]).toBe(50_000)
  })

  test('test_buildUsageQuery_orders_by_period_start_when_sort_is_dotted', () => {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'provider',
        sort: 'period_start.desc',
        limit: '10',
      })
    )

    expect(query.sql).toContain('ORDER BY period_start DESC')
  })

  test('test_shouldIncludeTokenTrendHealth_defaults_false', () => {
    expect(
      shouldIncludeTokenTrendHealth(new URLSearchParams({ from: '2026-05-01' }))
    ).toBe(false)
    expect(
      shouldIncludeTokenTrendHealth(
        new URLSearchParams({ include_health: '1' })
      )
    ).toBe(true)
  })

  test('test_applyTokenTrendSummaryHealthInclusion_omits_health_by_default', () => {
    const report = applyTokenTrendSummaryHealthInclusion(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' }),
      {
        metadata: {
          from: '2026-05-01',
          to: '2026-05-08',
          degraded: true,
          degradedReason: 'bounded_raw_lane_policy',
          tokenTrendSummaryRawLaneMaxDays: 7,
          tokenTrendSummaryRangeDays: 30,
        },
        tokenTrendHours: [],
        tokenTrendHealth: [{ provider: 'openai', value: 1 }],
        tokenTrendScores: [],
        tokenTrendVersions: [],
        tokenTrendModelFirstSeen: [],
      }
    )

    expect(report.tokenTrendHealth).toEqual([])
    expect(report.metadata).toMatchObject({
      includeTokenTrendHealth: false,
      tokenTrendHealthOmitted: true,
      degradedReason: 'bounded_raw_lane_policy',
      tokenTrendSummaryRawLaneMaxDays: 7,
    })
  })

  test('test_applyTokenTrendSummaryHealthInclusion_preserves_health_when_requested', () => {
    const healthRows = [{ provider: 'openai', score_bucket: 'p95' }]
    const report = applyTokenTrendSummaryHealthInclusion(
      new URLSearchParams({ include_health: 'true' }),
      {
        metadata: { from: '2026-05-01', to: '2026-05-08' },
        tokenTrendHours: [],
        tokenTrendHealth: healthRows,
        tokenTrendScores: [],
        tokenTrendVersions: [],
        tokenTrendModelFirstSeen: [],
      }
    )

    expect(report.tokenTrendHealth).toEqual(healthRows)
    expect(report.metadata).toMatchObject({
      includeTokenTrendHealth: true,
    })
    expect(report.metadata).not.toHaveProperty('tokenTrendHealthOmitted')
  })

  test('test_buildSourceTableHealthQuery_uses_latest_row_source_table_probes', () => {
    const query = buildSourceTableHealthQuery()

    expect(query.values).toEqual([])
    expect(query.sql).toContain("'public.session_history'::regclass")
    expect(query.sql).toContain("'public.rate_limit_observations'::regclass")
    expect(query.sql).toContain(
      'FROM public.session_history ORDER BY id DESC LIMIT 1'
    )
    expect(query.sql).toContain(
      'FROM public.rate_limit_observations ORDER BY id DESC LIMIT 1'
    )
    expect(query.sql).toContain('latest_persisted_at')
    expect(query.sql).toContain('latest_event_at')
    expect(query.sql).not.toContain('COUNT(*)')
  })

  test('test_buildReportQueryPressureQuery_scopes_dashboard_report_activity', () => {
    const query = buildReportQueryPressureQuery()

    expect(query.values).toEqual([])
    expect(query.sql).toContain('FROM pg_stat_activity')
    expect(query.sql).toMatch(
      /application_name\s+IN\s*\(\s*'dashboard-shell-report-service'/i
    )
    expect(query.sql).toContain("'dashboard-shell-health'")
    expect(query.sql).toContain('wait_event_type')
    expect(query.sql).toContain('clock_timestamp() - query_start')
    expect(query.sql).toContain('MAX(active_age_ms)')
    expect(query.sql).toContain('left(regexp_replace')
    expect(query.sql).not.toContain('public.session_history')
  })

  test('test_pgbouncer_admin_url_and_row_normalizers_sanitize_admin_payload', () => {
    const adminUrl = buildPgBouncerAdminDatabaseUrl(
      'postgresql://aawm:secret@pgbouncer-aawm-dev:6432/aawm_tristore?sslmode=disable'
    )
    const parsedUrl = new URL(adminUrl!)

    expect(parsedUrl.pathname).toBe('/pgbouncer')
    expect(parsedUrl.hostname).toBe('pgbouncer-aawm-dev')
    expect(parsedUrl.port).toBe('6432')
    expect(parsedUrl.searchParams.get('sslmode')).toBe('disable')
    expect(buildPgBouncerAdminDatabaseUrl('not a url')).toBeUndefined()

    const aegisAdminUrl = buildAegisPgBouncerAdminDatabaseUrl({
      AEGIS_DB_PASSWORD: 'aegis secret',
    })
    const parsedAegisUrl = new URL(aegisAdminUrl!)

    expect(parsedAegisUrl.username).toBe('aegis_app')
    expect(parsedAegisUrl.password).toBe('aegis%20secret')
    expect(parsedAegisUrl.hostname).toBe('aegis-pgbouncer')
    expect(parsedAegisUrl.port).toBe('6432')
    expect(parsedAegisUrl.pathname).toBe('/pgbouncer')

    expect(
      buildAegisPgBouncerAdminDatabaseUrl({
        SHELL_REPORT_AEGIS_PGBOUNCER_DATABASE_URL:
          'postgresql://custom:secret@example.invalid:6543/pgbouncer',
        AEGIS_DB_PASSWORD: 'ignored',
      })
    ).toBe('postgresql://custom:secret@example.invalid:6543/pgbouncer')

    expect(
      normalizePgBouncerPoolRow({
        database: 'aawm_tristore',
        user: 'aawm',
        cl_active: '2',
        cl_waiting: '1',
        sv_active: '3',
        sv_idle: '4',
        sv_used: '5',
        sv_tested: '6',
        sv_login: '7',
        maxwait: '8',
        maxwait_us: '900',
        pool_mode: 'transaction',
      })
    ).toEqual({
      database: 'aawm_tristore',
      user: 'aawm',
      clActive: 2,
      clWaiting: 1,
      svActive: 3,
      svIdle: 4,
      svUsed: 5,
      svTested: 6,
      svLogin: 7,
      maxWaitSeconds: 8,
      maxWaitMicroseconds: 900,
      poolMode: 'transaction',
    })

    expect(
      normalizePgBouncerStatsRow({
        database: 'aawm_tristore',
        total_xact_count: '42',
        total_query_count: '84',
        total_received: '2048',
        total_sent: '4096',
        avg_xact_count: '4',
        avg_query_count: '8',
        avg_wait_time: '12',
      })
    ).toEqual({
      database: 'aawm_tristore',
      totalXactCount: 42,
      totalQueryCount: 84,
      totalReceived: 2048,
      totalSent: 4096,
      avgXactCount: 4,
      avgQueryCount: 8,
      avgWaitTime: 12,
    })
  })

  test('test_buildQuotaQuery_preserves_xai_grok_build_quota_keys_as_distinct_lanes', () => {
    const query = buildQuotaQuery()

    expect(query.sql).toContain('xai_grok_build_weekly_credits:credits')
    expect(query.sql).toContain('xai_grok_build_monthly_requests:requests')
    expect(query.sql).toContain('MAX(billing.quota_key)')
    expect(query.sql).toContain('MAX(billing.source)')
    expect(query.sql).toContain('MAX(billing.client)')
    expect(query.sql).toContain('MAX(billing.quota_unit)')
    expect(query.sql).toContain(
      "WHEN ri.quota_key = 'xai_grok_build_weekly_credits:credits' THEN 'weekly'"
    )
    expect(query.sql).toContain(
      "WHEN ri.quota_key = 'xai_grok_build_monthly_requests:requests' THEN 'monthly'"
    )
  })

  test('test_buildQuotaQuery_includes_weekly_overage_included_quota_type', () => {
    const query = buildQuotaQuery()

    expect(query.sql).toContain("'weekly_overage_included'")
    expect(query.sql).toContain(
      "FILTER (WHERE s.quota_type = 'weekly_overage_included')"
    )
    expect(query.sql).toContain('AS weekly_overage_included_remaining_pct')
  })

  test('test_buildQuotaQuery_final_select_projects_remaining_pct_and_billing_identity_per_lane', () => {
    const query = buildQuotaQuery()
    const lanes = [
      'weekly',
      'weekly_overage_included',
      'short',
      'special',
      'short_special',
      'monthly',
      'wtus',
    ] as const

    for (const lane of lanes) {
      expect(query.sql).toContain(
        `MAX(s.remaining_pct) FILTER (WHERE s.quota_type = '${lane}')::double precision AS ${lane}_remaining_pct`
      )
      expect(query.sql).toContain(
        `MAX(billing.quota_key) FILTER (WHERE s.quota_type = '${lane}') AS ${lane}_quota_key`
      )
      expect(query.sql).toContain(
        `MAX(billing.source) FILTER (WHERE s.quota_type = '${lane}') AS ${lane}_source`
      )
      expect(query.sql).toContain(
        `MAX(billing.client) FILTER (WHERE s.quota_type = '${lane}') AS ${lane}_client`
      )
      expect(query.sql).toContain(
        `MAX(billing.quota_unit) FILTER (WHERE s.quota_type = '${lane}') AS ${lane}_quota_unit`
      )
    }
  })

  test('test_normalizeQuotaRow_returns_provider_model_billing_and_default_lane_fields', () => {
    const lanes = [
      'weekly',
      'weekly_overage_included',
      'short',
      'special',
      'short_special',
      'monthly',
      'wtus',
    ] as const

    const row: Record<string, unknown> = {
      provider: 'xai',
      weekly_quota_key: 'xai_grok_build_weekly_credits:credits',
      weekly_source: 'grok_build',
      weekly_client: 'codex',
      weekly_quota_unit: 'credits',
      weekly_quota_limit: 100,
      weekly_quota_used: 25,
      weekly_quota_remaining: 75,
      weekly_billing_observed_at: '2026-07-01T12:00:00.000Z',
      weekly_billing_period_start_at: '2026-07-01T00:00:00.000Z',
      weekly_billing_period_end_at: '2026-07-08T00:00:00.000Z',
      weekly_raw_provider_fields: { plan: 'pro' },
      weekly_evidence: { source: 'observation' },
    }

    const normalized = normalizeQuotaRowForTest(row)
    const weeklyBilling = requireQuotaBillingDetail(normalized, 'weekly')

    expect(normalized.provider).toBe('xai')
    expect(normalized.model).toBeNull()
    expect(weeklyBilling).toEqual({
      quota_key: 'xai_grok_build_weekly_credits:credits',
      quota_period: null,
      source: 'grok_build',
      client: 'codex',
      quota_unit: 'credits',
      quota_limit: 100,
      quota_used: 25,
      quota_remaining: 75,
      billing_observed_at: '2026-07-01T12:00:00.000Z',
      billing_period_start_at: '2026-07-01T00:00:00.000Z',
      billing_period_end_at: '2026-07-08T00:00:00.000Z',
      raw_provider_fields: { plan: 'pro' },
      evidence: { source: 'observation' },
    })

    for (const lane of lanes) {
      expect(normalized[`${lane}_remaining_pct`]).toBeNull()
      expect(normalized[`${lane}_reset_at`]).toBeNull()
      expect(normalized[`${lane}_interval_start`]).toBeNull()
      expect(normalized[`${lane}_interval_end`]).toBeNull()
      expect(normalized[`${lane}_active`]).toBe(false)
      expect(normalized).not.toHaveProperty(`${lane}_usage_tokens`)
      expect(normalized).not.toHaveProperty(`${lane}_usage_breakdown`)
      expect(normalized[`${lane}_velocity_segments`]).toEqual([])
      expect(normalized[`${lane}_velocity_scores`]).toEqual([])
      expect(normalized[`${lane}_velocity_sample_count`]).toBe(0)
    }
  })

  test('test_quota_query_builders_reuse_canonical_rate_limit_provider_dimension', () => {
    const canonicalRiMappings = [
      "WHEN lower(COALESCE(ri.provider, 'unknown')) IN ('google', 'gemini') THEN 'google'",
      "WHEN lower(COALESCE(ri.provider, 'unknown')) = 'antigravity' THEN 'antigravity'",
      "WHEN lower(COALESCE(ri.provider, 'unknown')) IN ('xai', 'x.ai') THEN 'xai'",
      "WHEN lower(COALESCE(ri.provider, 'unknown')) = 'nvidia' THEN 'nvidia_nim'",
      "WHEN lower(COALESCE(ri.provider, 'unknown')) LIKE 'local_%' THEN 'local'",
    ]
    const queries = [
      buildQuotaQuery(),
      buildQuotaHistoryQuery(new URLSearchParams()),
      buildQuotaHistoryFallbackQuery(new URLSearchParams()),
      buildQuotaRangeHistoryFallbackQuery(
        new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
      ),
    ]

    for (const query of queries) {
      for (const fragment of canonicalRiMappings) {
        expect(query.sql).toContain(fragment)
      }
    }
  })

  test('test_buildQuotaRangeHistoryQuery_reuses_canonical_provider_dimension_without_antigravity_lane', () => {
    const query = buildQuotaRangeHistoryQuery(
      new URLSearchParams({ from: '2026-07-01', to: '2026-07-04' })
    )

    expect(query.sql).toContain(
      "WHEN lower(COALESCE(ri.provider, 'unknown')) IN ('google', 'gemini') THEN 'google'"
    )
    expect(query.sql).toContain(
      "WHEN lower(COALESCE(ri.provider, 'unknown')) IN ('xai', 'x.ai') THEN 'xai'"
    )
    expect(query.sql).toContain(
      "WHEN lower(COALESCE(ri.provider, 'unknown')) = 'nvidia' THEN 'nvidia_nim'"
    )
    expect(query.sql).toContain(
      "WHEN lower(COALESCE(ri.provider, 'unknown')) LIKE 'local_%' THEN 'local'"
    )
    expect(query.sql).not.toContain("THEN 'antigravity'")
  })

  test('test_buildQuotaHistoryQuery_reuses_canonical_session_history_provider_dimension_for_usage_join', () => {
    const query = buildQuotaHistoryQuery(new URLSearchParams())
    const sql = query.sql
    const groupedStart = sql.indexOf('grouped_session_usage AS MATERIALIZED (')
    const perModelStart = sql.indexOf('per_model_usage AS (')
    const groupedCte = sql.slice(groupedStart, perModelStart)

    // Index-compatible session_history CASE for the usage lateral (no antigravity).
    expect(groupedCte).toContain(
      "WHEN lower(COALESCE(sh.provider, 'unknown')) IN ('google', 'gemini') THEN 'google'"
    )
    expect(groupedCte).not.toContain(
      "WHEN lower(COALESCE(sh.provider, 'unknown')) = 'antigravity' THEN 'antigravity'"
    )
    expect(groupedCte).toContain(
      "WHEN lower(COALESCE(sh.provider, 'unknown')) IN ('xai', 'x.ai') THEN 'xai'"
    )
    expect(groupedCte).toContain(
      "WHEN lower(COALESCE(sh.provider, 'unknown')) = 'nvidia' THEN 'nvidia_nim'"
    )
    expect(groupedCte).toContain(
      "WHEN lower(COALESCE(sh.provider, 'unknown')) LIKE 'local_%' THEN 'local'"
    )
  })

  test('test_buildQuotaHistoryQuery_includes_weekly_overage_included_quota_type', () => {
    const query = buildQuotaHistoryQuery(new URLSearchParams())

    expect(query.sql).toContain("'weekly_overage_included'")
    expect(query.sql).not.toContain(
      "WHEN ri.quota_type = 'weekly_overage_included' THEN 'special'"
    )
  })

  test('test_buildQuotaQuery_openai_fallback_union_preserves_provider_column_order', () => {
    const query = buildQuotaQuery()

    const weeklyFallbackSelect = `    SELECT
        weekly.raw_provider,
        'weekly_special' AS raw_quota_type,
        NULL::text AS quota_key,
        weekly.provider,
        weekly.model,
        'special' AS quota_type,
        weekly.expected_reset_at,
        0::double precision AS remaining_pct,
        weekly.interval_start,
        weekly.interval_end,
        weekly.active,
        NULL::text AS account_hash,
        NULL::text AS source,
        NULL::text AS quota_period,
        1::bigint AS quota_rank
    FROM selected_intervals weekly`

    const shortFallbackSelect = `    SELECT
        short.raw_provider,
        'short_special' AS raw_quota_type,
        NULL::text AS quota_key,
        short.provider,
        short.model,
        'short_special' AS quota_type,
        short.expected_reset_at,
        0::double precision AS remaining_pct,
        short.interval_start,
        short.interval_end,
        short.active,
        NULL::text AS account_hash,
        NULL::text AS source,
        NULL::text AS quota_period,
        1::bigint AS quota_rank
    FROM selected_intervals short`

    expect(query.sql).toContain(weeklyFallbackSelect)
    expect(query.sql).toContain(shortFallbackSelect)
    expect(query.sql).not.toContain(`weekly.provider,
        weekly.model,
        'special' AS quota_type,
        'weekly_special' AS raw_quota_type`)
    expect(query.sql).toContain("WHERE weekly.provider = 'openai'")
    expect(query.sql).toContain("WHERE short.provider = 'openai'")
  })

  test('test_buildQuotaQuery_stays_on_rate_limit_tables_and_wtus_lanes', () => {
    const query = buildQuotaQuery()

    expect(query.values).toEqual([])
    expect(query.sql).toContain(
      "ri.quota_type IN ('weekly', 'weekly_overage_included', 'short', 'weekly_special', " +
        "'short_special', 'requests', 'monthly', 'wtus')"
    )
    expect(query.sql).toContain(
      "MAX(s.remaining_pct) FILTER (WHERE s.quota_type = 'wtus')"
    )
    expect(query.sql).toContain('THEN ri.quota_key')
    expect(query.sql).not.toContain('usage_by_type')
    expect(query.sql).not.toContain('LEFT JOIN usage_by_type')
    expect(query.sql).not.toContain('LEFT JOIN usage')
    expect(query.sql).not.toContain('FROM public.session_history')
    expect(query.sql).not.toContain('COALESCE(sh.start_time, sh.created_at)')
  })

  test('test_buildQuotaQuery_omits_unsupported_current_usage_fields_per_lane', () => {
    const query = buildQuotaQuery()
    const lanes = [
      'weekly',
      'weekly_overage_included',
      'short',
      'special',
      'short_special',
      'monthly',
      'wtus',
    ] as const

    for (const lane of lanes) {
      expect(query.sql).not.toContain(`${lane}_usage_tokens`)
      expect(query.sql).not.toContain(`${lane}_usage_breakdown`)
    }

    expect(query.sql).not.toContain('usage_by_type')
    expect(query.sql).not.toMatch(/MAX\(usage\.usage_tokens\)/)
    expect(query.sql).not.toMatch(/ARRAY_AGG\(usage\.usage_breakdown\)/)
  })

  test('test_buildProviderErrorObservationQuery_exposes_bounded_window_cap_metadata', () => {
    const query = buildProviderErrorObservationQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
      })
    )

    expect(query.values).toEqual([
      2000,
      '2026-05-01T04:00:00.000Z',
      '2026-05-08T04:00:00.000Z',
    ])
    expect(query.metadata).toEqual({
      from: '2026-05-01',
      to: '2026-05-08',
      providerErrorObservationRowLimit: 2000,
      providerErrorObservationCapActive: true,
    })
    expect(query.sql).toContain('LIMIT ($1::bigint + 1)')
    expect(query.sql).toContain(
      'provider_error_observation_cap_truncates_requested_window'
    )
    expect(query.sql).toContain(
      'COUNT(*) > $1::bigint AS provider_error_observation_cap_truncates_requested_window'
    )
  })

  test('test_buildQuotaHistoryQuery_emits_quota_identity_metadata_columns', () => {
    const query = buildQuotaHistoryQuery(new URLSearchParams())

    expect(compactWhitespace(query.sql)).toContain(
      compactWhitespace(`PARTITION BY
        n.provider,
        COALESCE(n.model, ''),
        n.quota_type,
        COALESCE(n.normalized_quota_key, ''),
        COALESCE(n.quota_period, ''),
        COALESCE(n.source, ''),
        COALESCE(n.account_hash, '')`)
    )
    expect(query.sql).toContain('observation_identity AS')
    expect(query.sql).toContain('AND o.provider = n.raw_provider')
    expect(query.sql).toContain(
      'COALESCE(MAX(n.source), MAX(oi.source)) AS source'
    )
    expect(query.sql).toContain(
      'COALESCE(MAX(n.client), MAX(oi.client)) AS client'
    )
    expect(query.sql).toContain('AS quota_key')
    expect(query.sql).toContain('AS source')
    expect(query.sql).toContain('AS client')
    expect(query.sql).toContain('AS quota_unit')
    expect(query.sql).toContain('xai_grok_build_weekly_credits:credits')
    expect(query.sql).toContain('xai_grok_build_monthly_requests:requests')
  })

  test('test_buildQuotaRangeHistoryQuery_emits_observation_backed_quota_identity_metadata_columns', () => {
    const query = buildQuotaRangeHistoryQuery(
      new URLSearchParams({ from: '2026-07-01', to: '2026-07-04' })
    )

    expect(query.values).toEqual(['2026-07-01', '2026-07-04'])
    expect(query.sql).toContain('ri.provider AS raw_provider')
    expect(query.sql).toContain('observation_identity AS')
    expect(query.sql).toContain('AND o.provider = n.raw_provider')
    expect(query.sql).toContain('wb.quota_key')
    expect(query.sql).toContain('wb.source')
    expect(query.sql).toContain('wb.client')
    expect(query.sql).toContain('wb.quota_unit')
    expect(query.sql).toContain('xai_grok_build_weekly_credits:credits')
    expect(query.sql).toContain('xai_grok_build_monthly_requests:requests')
  })

  test('test_buildQuotaHistoryQuery_precomputes_recent_trace_counts', () => {
    const query = buildQuotaHistoryQuery(new URLSearchParams())

    expect(query.sql).toContain('recent_traces_90m AS (')
    expect(query.sql).toContain('LEFT JOIN recent_traces_90m recent')
    expect(query.sql).toContain(
      "COALESCE(sh_recent.start_time, sh_recent.created_at) >= now() - INTERVAL '90 minutes'"
    )
    expect(query.sql).not.toMatch(
      /SELECT\s+COUNT\(\*\)::double precision\s+FROM\s+public\.session_history\s+sh_recent/i
    )
  })

  test('test_buildQuotaHistoryQuery_materializes_grouped_session_usage_envelope', () => {
    const query = buildQuotaHistoryQuery(new URLSearchParams())
    const sql = query.sql

    // Distinct usage windows remain the lane-sharing identity surface.
    expect(sql).toContain('usage_windows AS MATERIALIZED (')
    expect(sql).toContain('SELECT DISTINCT')
    expect(sql).toContain('wb.provider')
    expect(sql).toContain('wb.model')
    expect(sql).toContain('wb.interval_start')
    expect(sql).toContain('wb.expected_reset_at')
    expect(sql).toContain("WHERE wb.provider <> 'antigravity'")
    expect(sql).toContain("AND wb.provider <> 'alibaba_token_plan'")

    // Grouped envelope materializes one parameterized session_history scan per
    // provider/model via JOIN LATERAL + OFFSET 0 planner barrier.
    expect(sql).toContain('grouped_session_usage AS MATERIALIZED (')
    expect(sql).toContain('MIN(uw.interval_start) AS envelope_start')
    expect(sql).toContain('MAX(uw.expected_reset_at) AS envelope_end')
    expect(sql).toContain('GROUP BY uw.provider, uw.model')

    const groupedStart = sql.indexOf('grouped_session_usage AS MATERIALIZED (')
    const perModelStart = sql.indexOf('per_model_usage AS (')
    const groupedCte = sql.slice(groupedStart, perModelStart)
    expect(groupedCte).toContain('JOIN LATERAL (')
    expect(groupedCte).toContain('FROM public.session_history sh')
    expect(groupedCte).toContain('OFFSET 0')
    expect(groupedCte).toContain(') sh ON TRUE')
    expect(groupedCte).not.toMatch(/JOIN\s+public\.session_history\s+sh\s+ON\b/)
    expect(groupedCte).toContain(
      'COALESCE(sh.start_time, sh.created_at) AS sh_timestamp'
    )
    expect(groupedCte).toContain('sh.model AS raw_model')
    expect(groupedCte).toContain("COALESCE(sh.model, 'unknown') AS sh_model")
    expect(groupedCte).toContain(
      'AND COALESCE(sh.start_time, sh.created_at) >= g.envelope_start'
    )
    expect(groupedCte).toContain(
      'AND COALESCE(sh.start_time, sh.created_at) < g.envelope_end'
    )
    expect(groupedCte).toContain('AND (g.model IS NULL OR sh.model = g.model)')

    // Canonical provider CASE matches session_history_quota_provider_started_model_idx
    // (no explicit antigravity branch). usage_windows already excludes antigravity.
    expect(groupedCte).toContain(
      "WHEN lower(COALESCE(sh.provider, 'unknown')) IN ('google', 'gemini') THEN 'google'"
    )
    expect(groupedCte).not.toContain(
      "WHEN lower(COALESCE(sh.provider, 'unknown')) = 'antigravity' THEN 'antigravity'"
    )
    expect(sql).not.toMatch(/\bsh\.provider\s*=\s*uw\.provider\b/)
    expect(sql).not.toMatch(/\bsh\.provider\s*=\s*wb\.provider\b/)
    expect(sql).not.toMatch(/\bsh\.provider\s*=\s*g\.provider\b/)
    // Provider equality lives inside the lateral WHERE against the outer group.
    expect(groupedCte).toMatch(/= g\.provider/)

    // Per-session token/cost fields are projected before window assignment.
    expect(sql).toContain('COALESCE(sh.input_tokens, 0)')
    expect(sql).toContain('COALESCE(sh.output_tokens, 0)')
    expect(sql).toContain('COALESCE(sh.cache_read_input_tokens, 0)')
    expect(sql).toContain('COALESCE(sh.cache_creation_input_tokens, 0)')
    expect(sql).toContain('COALESCE(sh.reasoning_tokens_reported, 0)')
    expect(sql).toContain('COALESCE(sh.reasoning_tokens_estimated, 0)')
    expect(sql).toContain('sh.response_cost_usd::double precision AS cost')

    // Set-based half-open assignment from grouped rows back to windows.
    expect(sql).toContain('per_model_usage AS (')
    expect(sql).toContain('FROM usage_windows uw')
    expect(sql).toContain('JOIN grouped_session_usage gsu')
    expect(sql).toContain('AND gsu.quota_model IS NOT DISTINCT FROM uw.model')
    expect(sql).toContain('AND gsu.sh_timestamp >= uw.interval_start')
    expect(sql).toContain('AND gsu.sh_timestamp < uw.expected_reset_at')
    expect(sql).toContain('SUM(gsu.tokens)::double precision AS tokens')
    expect(sql).toContain('SUM(gsu.cost)::double precision AS cost')
    expect(sql).toContain('COUNT(*)::double precision AS traces')
    expect(sql).toContain(
      'COALESCE(MAX(recent.recent_traces_90m), 0)::double precision AS recent_traces_90m'
    )

    // Usage path keeps one grouped-envelope LATERAL, not per-window probes.
    const usageStart = sql.indexOf('usage_windows AS MATERIALIZED (')
    const finalSelectStart = sql.indexOf('\nSELECT\n    wb.provider,')
    const usagePath = sql.slice(usageStart, finalSelectStart)
    const lateralSessionHistoryMatches = [
      ...usagePath.matchAll(
        /JOIN LATERAL \([\s\S]*?FROM public\.session_history sh/g
      ),
    ]
    expect(lateralSessionHistoryMatches.length).toBe(1)
    // No remaining flattenable direct join of the group envelope to session_history.
    expect(usagePath).not.toMatch(
      /\) g\s+JOIN\s+public\.session_history\s+sh\b/
    )

    // Outer join remains window-identity only so lane sharing is preserved.
    expect(sql).toContain('LEFT JOIN per_model_usage pmu')
    expect(sql).toContain('AND pmu.quota_model IS NOT DISTINCT FROM wb.model')
    expect(sql).toContain('AND pmu.interval_start = wb.interval_start')
    expect(sql).toContain('AND pmu.expected_reset_at = wb.expected_reset_at')
    expect(sql).not.toContain('pmu.quota_type = wb.quota_type')
    expect(sql).not.toContain('pmu.quota_key IS NOT DISTINCT FROM wb.quota_key')
    expect(sql).not.toContain('pmu.source IS NOT DISTINCT FROM wb.source')
    expect(sql).not.toContain(
      'pmu.account_hash IS NOT DISTINCT FROM wb.account_hash'
    )
    expect(sql).not.toContain(
      'pmu.quota_period IS NOT DISTINCT FROM wb.quota_period'
    )

    // Single precomputed recent_traces_90m path; velocity + observation identity unchanged.
    expect(sql.match(/recent_traces_90m AS \(/g)?.length).toBe(1)
    expect(sql).toContain('LEFT JOIN recent_traces_90m recent')
    expect(sql).toContain('history_velocity_arrays AS (')
    expect(sql).toContain('LEFT JOIN history_velocity_arrays hv')
    expect(sql).toContain('observation_identity AS (')
    expect(sql).toContain('observation_identity_windows AS MATERIALIZED (')
    expect(sql).toContain('FROM observation_identity_windows n')
  })

  test('test_buildQuotaHistoryQuery_looks_up_latest_observation_per_bounded_identity_window', () => {
    const query = buildQuotaHistoryQuery(new URLSearchParams())
    const sql = query.sql

    expect(sql).toContain('observation_identity_windows AS MATERIALIZED (')
    expect(sql).toContain('FROM observation_identity_windows n')
    expect(sql).toContain('JOIN LATERAL (')
    expect(sql).toContain('FROM public.rate_limit_observations o')
    expect(sql).toContain('ORDER BY o.observed_at DESC')
    expect(sql).toContain('LIMIT 1')

    // Bounded/deduped identity windows keep exact identity columns.
    expect(sql).toContain('n.raw_provider')
    expect(sql).toContain('n.quota_key')
    expect(sql).toContain('n.quota_period')
    expect(sql).toContain('n.source AS selected_source')
    expect(sql).toContain('n.account_hash')
    expect(sql).toContain('n.expected_reset_at')
    expect(sql).toContain('n.interval_start')
    expect(sql).toContain('WHERE n.interval_rank <= ')

    // Parameterized latest-observation predicates preserve wildcards + bounds.
    expect(sql).toContain('WHERE o.provider = n.raw_provider')
    expect(sql).toContain('AND o.quota_key = n.quota_key')
    expect(sql).toContain(
      'AND (n.account_hash IS NULL OR o.account_hash IS NOT DISTINCT FROM n.account_hash)'
    )
    expect(sql).toContain(
      'AND (n.selected_source IS NULL OR o.source IS NOT DISTINCT FROM n.selected_source)'
    )
    expect(sql).toContain(
      'AND (n.quota_period IS NULL OR o.quota_period IS NOT DISTINCT FROM n.quota_period)'
    )
    expect(sql).toContain(
      'AND o.expected_reset_at IS NOT DISTINCT FROM n.expected_reset_at'
    )
    expect(sql).toContain('AND o.observed_at IS NOT NULL')
    expect(sql).toContain(
      "AND o.observed_at >= n.interval_start - INTERVAL '5 minutes'"
    )
    expect(sql).toContain(
      "AND o.observed_at <= n.expected_reset_at + INTERVAL '5 minutes'"
    )

    // observation_identity no longer uses set-based DISTINCT ON over observations.
    const identityCte = sql.slice(
      sql.indexOf('observation_identity AS ('),
      sql.indexOf('history_observations AS (')
    )
    expect(identityCte).not.toContain('SELECT DISTINCT ON')
    expect(identityCte).toContain('JOIN LATERAL (')
    expect(identityCte).toContain('ORDER BY o.observed_at DESC')
    expect(identityCte).toContain('LIMIT 1')

    // Velocity path remains independent and still scans observations set-based.
    const historyObs = sql.slice(
      sql.indexOf('history_observations AS ('),
      sql.indexOf('ordered_history_observations AS (')
    )
    expect(historyObs).toContain('JOIN public.rate_limit_observations o')
    expect(historyObs).not.toContain('JOIN LATERAL')
    expect(historyObs).toContain(
      'AND (n.source IS NULL OR o.source IS NOT DISTINCT FROM n.source)'
    )
    expect(historyObs).toContain('remaining_pct')
    expect(sql).toContain('history_velocity_arrays AS (')

    // Identity metadata may still come from observations with null remaining_pct.
    expect(identityCte).not.toContain('remaining_pct')
  })

  test('test_quota_key_interval_cte_helper_is_shared_without_duplicate_literals', () => {
    const velocityQuery = buildQuotaVelocityQuery()
    const historyQuery = buildQuotaHistoryQuery(new URLSearchParams())
    const historyFallbackQuery = buildQuotaHistoryFallbackQuery(
      new URLSearchParams()
    )
    const queries = [velocityQuery, historyQuery, historyFallbackQuery]

    for (const query of queries) {
      expect(query.sql.match(/quota_key_gaps AS/g)?.length).toBe(1)
      expect(query.sql.match(/quota_key_interval_hours AS/g)?.length).toBe(1)
      expect(query.sql).toContain(
        'PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY gap_hours) AS interval_hours'
      )
      expect(query.sql).toContain('WHERE gap_hours >= 1.0')
    }

    expect(velocityQuery.sql).toContain('AND quota_key IS NOT NULL')
    expect(historyQuery.sql).not.toMatch(
      /FROM \(\s*SELECT DISTINCT provider, quota_key, quota_type, expected_reset_at[\s\S]*?AND quota_key IS NOT NULL/
    )
  })

  test('test_quota_observation_joins_apply_interval_observed_at_bounds', () => {
    const quotaQuery = buildQuotaQuery()
    const velocityQuery = buildQuotaVelocityQuery()
    const historyQuery = buildQuotaHistoryQuery(new URLSearchParams())
    const historyFallbackQuery = buildQuotaHistoryFallbackQuery(
      new URLSearchParams()
    )
    const rangeHistoryQuery = buildQuotaRangeHistoryQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    const compactQuotaSql = compactWhitespace(quotaQuery.sql)
    expect(compactQuotaSql).toContain(
      "latest.observed_at >= ( CASE WHEN s.expected_reset_at IS NULL OR s.interval_start IS NULL THEN '-infinity'::timestamptz ELSE s.interval_start - INTERVAL '5 minutes' END )"
    )
    expect(compactQuotaSql).toContain(
      "latest.observed_at <= ( CASE WHEN s.expected_reset_at IS NULL OR s.interval_start IS NULL THEN 'infinity'::timestamptz ELSE s.expected_reset_at + INTERVAL '5 minutes' END )"
    )

    expect(velocityQuery.sql).toContain(
      "o.observed_at >= s.interval_start - INTERVAL '5 minutes'"
    )
    expect(velocityQuery.sql).toContain(
      "o.observed_at <= s.expected_reset_at + INTERVAL '5 minutes'"
    )

    expect(historyQuery.sql).toContain(
      "o.observed_at >= n.interval_start - INTERVAL '5 minutes'"
    )
    expect(historyQuery.sql).toContain(
      "o.observed_at <= n.expected_reset_at + INTERVAL '5 minutes'"
    )

    expect(historyFallbackQuery.sql).toContain(
      "o.observed_at >= n.interval_start - INTERVAL '5 minutes'"
    )
    expect(historyFallbackQuery.sql).toContain(
      "o.observed_at <= n.expected_reset_at + INTERVAL '5 minutes'"
    )

    expect(rangeHistoryQuery.sql).toContain(
      "o.observed_at >= n.interval_start - INTERVAL '5 minutes'"
    )
    expect(rangeHistoryQuery.sql).toContain(
      "o.observed_at <= n.expected_reset_at + INTERVAL '5 minutes'"
    )
  })

  test('test_buildQuotaHistoryFallbackQuery_returns_bounded_base_rows_without_usage_enrichment', () => {
    const query = buildQuotaHistoryFallbackQuery(new URLSearchParams())

    expect(query.values).toEqual([])
    expect(query.sql).toContain('ROW_NUMBER() OVER')
    expect(query.sql).toContain('interval_rank <=')
    expect(query.sql).toContain('observation_identity AS')
    expect(query.sql).toContain('ON n.normalized_quota_key IS NOT NULL')
    expect(query.sql).toContain('AND o.provider = n.raw_provider')
    expect(query.sql).toContain(
      'n.quota_period IS NULL OR o.quota_period IS NOT DISTINCT FROM n.quota_period'
    )
    expect(query.sql).toContain(
      'n.source IS NULL OR o.source IS NOT DISTINCT FROM n.source'
    )
    expect(query.sql).toContain(
      'n.account_hash IS NULL OR o.account_hash IS NOT DISTINCT FROM n.account_hash'
    )
    expect(query.sql).toContain('0::double precision AS velocity_sample_count')
    expect(query.sql).toContain("'[]'::jsonb AS velocity_segments")
    expect(query.sql).toContain("'[]'::jsonb AS velocity_scores")
    expect(query.sql).toContain('0::double precision AS usage_tokens')
    expect(query.sql).toContain("'[]'::json AS usage_breakdown")
    expect(query.sql).toContain('public.rate_limit_intervals')
    expect(query.sql).not.toContain('public.session_history')
  })

  test('test_buildQuotaRangeHistoryFallbackQuery_returns_range_base_rows_without_usage_enrichment', () => {
    const query = buildQuotaRangeHistoryFallbackQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    expect(query.values).toEqual(['2026-05-01', '2026-05-08'])
    expect(query.sql).toContain(
      "ri.fromDate < ($2::date::timestamp AT TIME ZONE 'America/New_York')"
    )
    expect(query.sql).toContain(
      "ri.expected_reset_at >= ($1::date::timestamp AT TIME ZONE 'America/New_York')"
    )
    expect(query.sql).toContain("ri.quota_type IN ('short', 'short_special')")
    expect(query.sql).toContain(
      "lower(COALESCE(ri.provider, 'unknown')) IN ('openai', 'anthropic', 'claude')"
    )
    expect(query.sql).toContain('observation_identity AS')
    expect(query.sql).toContain('ON n.normalized_quota_key IS NOT NULL')
    expect(query.sql).toContain('AND o.provider = n.raw_provider')
    expect(query.sql).toContain(
      'n.quota_period IS NULL OR o.quota_period IS NOT DISTINCT FROM n.quota_period'
    )
    expect(query.sql).toContain(
      'n.source IS NULL OR o.source IS NOT DISTINCT FROM n.source'
    )
    expect(query.sql).toContain(
      'n.account_hash IS NULL OR o.account_hash IS NOT DISTINCT FROM n.account_hash'
    )
    expect(query.sql).toContain('0::double precision AS velocity_sample_count')
    expect(query.sql).toContain("'[]'::jsonb AS velocity_segments")
    expect(query.sql).toContain("'[]'::jsonb AS velocity_scores")
    expect(query.sql).toContain('0::double precision AS usage_tokens')
    expect(query.sql).toContain("'[]'::json AS usage_breakdown")
    expect(query.sql).toContain('public.rate_limit_intervals')
    expect(query.sql).not.toContain('public.session_history')
  })

  test('test_degraded_secondary_usage_reports_return_visible_empty_payloads', () => {
    const params = new URLSearchParams({
      from: '2026-05-01',
      to: '2026-05-08',
    })

    expect(buildDegradedUsageQuotaHistoryReport()).toMatchObject({
      metadata: {
        degraded: true,
        degradedReason: 'database_timeout',
        quotaHistoryStatementTimeoutMs: expect.any(Number),
      },
      quotaHistory: [],
    })

    expect(
      buildDegradedUsageQuotaHistoryReport({
        timedOutSubqueries: ['history_enrichment'],
        quotaHistory: [
          {
            provider: 'openai',
            model: null,
            quota_type: 'weekly',
          },
        ],
      })
    ).toMatchObject({
      metadata: {
        degraded: true,
        degradedReason: 'database_timeout',
        timeout: true,
        timedOutSubquery: 'history_enrichment',
        timedOutSubqueries: ['history_enrichment'],
        quotaHistoryStatementTimeoutMs: expect.any(Number),
      },
      quotaHistory: [
        {
          provider: 'openai',
          model: null,
          quota_type: 'weekly',
        },
      ],
    })

    expect(buildDegradedUsageTokenTrendSummaryReport(params)).toMatchObject({
      metadata: {
        from: '2026-05-01',
        to: '2026-05-08',
        degraded: true,
        degradedReason: 'database_timeout',
        timeout: true,
        tokenTrendSummaryStatementTimeoutMs: expect.any(Number),
      },
      tokenTrendHours: [],
      tokenTrendHealth: [],
      tokenTrendScores: [],
      tokenTrendVersions: [],
      tokenTrendModelFirstSeen: [],
    })
  })

  test('test_buildDegradedUsageQuotaRangeHistoryReport_marks_timeout_metadata', () => {
    const params = new URLSearchParams({
      from: '2026-05-01',
      to: '2026-05-08',
    })

    expect(buildDegradedUsageQuotaRangeHistoryReport()).toMatchObject({
      metadata: {
        degraded: true,
        degradedReason: 'database_timeout',
        timeout: true,
        timedOutSubqueries: [],
        quotaRangeHistoryStatementTimeoutMs: expect.any(Number),
      },
      quotaRangeHistory: [],
    })

    expect(
      buildDegradedUsageQuotaRangeHistoryReport({
        searchParams: params,
        timedOutSubqueries: ['history_enrichment'],
        quotaRangeHistory: [
          {
            provider: 'openai',
            model: null,
            quota_type: 'weekly',
          },
        ],
      })
    ).toMatchObject({
      metadata: {
        from: '2026-05-01',
        to: '2026-05-08',
        degraded: true,
        degradedReason: 'database_timeout',
        timeout: true,
        timedOutSubquery: 'history_enrichment',
        timedOutSubqueries: ['history_enrichment'],
        degradedMessage: expect.stringContaining('history_enrichment'),
      },
      quotaRangeHistory: [
        {
          provider: 'openai',
          model: null,
          quota_type: 'weekly',
        },
      ],
    })
  })

  test('test_buildDegradedUsageTokenTrendSummaryReport_identifies_timed_out_subquery', () => {
    const params = new URLSearchParams({
      from: '2026-05-01',
      to: '2026-05-08',
    })

    expect(
      buildDegradedUsageTokenTrendSummaryReport(params, {
        timedOutSubqueries: ['health'],
      })
    ).toMatchObject({
      metadata: {
        degraded: true,
        degradedReason: 'database_timeout',
        degradedMessage: expect.stringContaining('subquery "health"'),
        timeout: true,
        timedOutSubquery: 'health',
        timedOutSubqueries: ['health'],
        tokenTrendSummaryStatementTimeoutMs: expect.any(Number),
      },
      tokenTrendHours: [],
      tokenTrendHealth: [],
      tokenTrendScores: [],
      tokenTrendVersions: [],
      tokenTrendModelFirstSeen: [],
    })
  })

  test('test_buildDegradedUsageTokenTrendSummaryReport_marks_bounded_raw_lane_policy_metadata', () => {
    const params = new URLSearchParams({
      from: '2026-05-01',
      to: '2026-06-01',
    })

    expect(
      buildDegradedUsageTokenTrendSummaryReport(params, {
        skippedSubqueries: ['hours', 'scores', 'versions', 'modelFirstSeen'],
        tokenTrendSummaryRangeDays: 30,
        tokenTrendSummaryRawLaneMaxDays: 7,
        tokenTrendHours: [],
        tokenTrendHealth: [{ provider: 'openai', value: 1 }],
        tokenTrendVersions: [],
      })
    ).toMatchObject({
      metadata: {
        degraded: true,
        degradedReason: 'bounded_raw_lane_policy',
        degradedMessage: expect.stringContaining('skipped'),
        skippedSubqueries: ['hours', 'scores', 'versions', 'modelFirstSeen'],
        unavailableSubqueries: [
          'hours',
          'scores',
          'versions',
          'modelFirstSeen',
        ],
        tokenTrendSummaryRawLaneMaxDays: 7,
        tokenTrendSummaryRangeDays: 30,
        tokenTrendSummaryStatementTimeoutMs: expect.any(Number),
      },
      tokenTrendHours: [],
      tokenTrendHealth: [{ provider: 'openai', value: 1 }],
      tokenTrendScores: [],
      tokenTrendVersions: [],
      tokenTrendModelFirstSeen: [],
    })
  })

  test('test_buildDegradedUsageTokenTrendSummaryReport_preserves_partial_payload', () => {
    const params = new URLSearchParams({
      from: '2026-05-01',
      to: '2026-05-08',
    })

    const healthRows = [{ provider: 'openai', score_bucket: 'p95' }]
    const scoreRows = [{ provider: 'openai', date: '2026-05-01' }]
    const versionRows = [{ provider: 'openai', day: '2026-05-01' }]
    const modelFirstSeenRows = [{ date: '2026-05-01', provider: 'openai' }]

    expect(
      buildDegradedUsageTokenTrendSummaryReport(params, {
        timedOutSubqueries: ['hours'],
        tokenTrendHours: [],
        tokenTrendHealth: healthRows,
        tokenTrendScores: scoreRows,
        tokenTrendVersions: versionRows,
        tokenTrendModelFirstSeen: modelFirstSeenRows,
      })
    ).toMatchObject({
      metadata: {
        degraded: true,
        degradedReason: 'database_timeout',
        degradedMessage: expect.stringContaining('partial payload'),
        timeout: true,
        timedOutSubquery: 'hours',
        timedOutSubqueries: ['hours'],
        tokenTrendSummaryStatementTimeoutMs: expect.any(Number),
      },
      tokenTrendHours: [],
      tokenTrendHealth: healthRows,
      tokenTrendScores: scoreRows,
      tokenTrendVersions: versionRows,
      tokenTrendModelFirstSeen: modelFirstSeenRows,
    })
  })

  test('test_usageTokenTrendSummarySubqueryKeys_match_loader_fanout_order', () => {
    expect(USAGE_TOKEN_TREND_SUMMARY_SUBQUERY_KEYS).toEqual([
      'hours',
      'health',
      'scores',
      'versions',
      'modelFirstSeen',
    ])
  })

  test('test_buildDegradedQuotaReport_returns_bounded_timeout_payload', () => {
    const report = buildDegradedQuotaReport()

    expect(report).toMatchObject({
      metadata: {
        generatedAt: expect.any(String),
        degraded: true,
        degradedReason: 'database_timeout',
        degradedMessage: expect.stringContaining('database timeout'),
        quotaReportStatementTimeoutMs: expect.any(Number),
        latestRecordAt: null,
        latestRecordAgeMinutes: null,
        latestRecordStale: true,
        staleRecordThresholdMinutes: expect.any(Number),
      },
      quotas: [],
    })
  })

  test('test_session_history_reportable_filter_reaches_reporting_query_paths', () => {
    const params = new URLSearchParams({
      from: '2026-05-01',
      to: '2026-05-08',
      provider: 'openai,anthropic',
    })
    const queries = [
      buildSummaryQuery(params),
      buildTrendQuery(params),
      buildClientUsageQuery(params),
      buildProviderStatusUsageQuery(params),
      buildUsageQuery(params),
      buildUsageDiagnosticStringsQuery(params),
      buildUsageScoreReasonsQuery(params),
      buildTokenTrendHoursQuery(params),
      buildTokenTrendScoreQuery(params),
      buildTokenTrendModelFirstSeenQuery(params),
      buildTokenTrendDayDetailQuery(
        new URLSearchParams({
          from: '2026-05-01',
          to: '2026-05-08',
          date: '2026-05-03',
          provider: 'openai,anthropic',
        })
      ),
      buildQuotaHistoryQuery(params),
      buildQuotaRangeHistoryQuery(params),
      buildQuotaEstimatorUsageBucketQuery(params),
      buildToolActivityQuery(params),
    ]

    for (const query of queries) {
      expectReportableSessionHistoryFilter(query.sql)
    }
  })

  test('test_buildToolActivityQuery_reuses_filtered_session_history_call_set', () => {
    const query = buildToolActivityQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    expect(query.values).toEqual(['2026-05-01', '2026-05-08', 5000])
    expect(query.sql).toContain('WITH bounds AS')
    expect(query.sql).toContain('recent_activity AS MATERIALIZED')
    expect(query.sql).toContain('tool_rows AS MATERIALIZED')
    expect(query.sql).toContain('FROM public.session_history_tool_activity a')
    expect(query.sql).toContain('JOIN public.session_history sh')
    expect(query.sql).toContain('a.id > b.min_id')
    expect(query.sql).toContain('FROM tool_rows')
  })

  test('test_buildToolActivityQuery_reuses_canonical_provider_dimension_expression', () => {
    const query = buildToolActivityQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    expect(query.sql).toContain(
      "WHEN lower(COALESCE(sh.provider, 'unknown')) IN ('google', 'gemini') THEN 'google'"
    )
    expect(query.sql).toContain(
      "WHEN lower(COALESCE(sh.provider, 'unknown')) = 'nvidia' THEN 'nvidia_nim'"
    )
    expect(query.sql).toContain(
      "WHEN lower(COALESCE(sh.provider, 'unknown')) LIKE 'local_%' THEN 'local'"
    )
    expect(query.sql).toContain("ELSE COALESCE(sh.provider, 'unknown')")
  })

  test('test_buildDegradedUsageToolActivityReport_returns_bounded_timeout_payload', () => {
    const report = buildDegradedUsageToolActivityReport(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    expect(report).toMatchObject({
      metadata: {
        from: '2026-05-01',
        to: '2026-05-08',
        degraded: true,
        degradedReason: 'database_timeout',
        toolActivityRecentRowLimit: 5000,
        toolActivityRecentIdCapActive: true,
      },
      toolActivity: [],
    })
  })

  test('buildToolActivityQuery_emits_explicit_recent_id_cap_truncation_metadata', () => {
    const query = buildToolActivityQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    expect(query.metadata).toMatchObject({
      from: '2026-05-01',
      to: '2026-05-08',
      toolActivityRecentRowLimit: 5000,
      toolActivityRecentIdCapActive: true,
    })
    expect(query.sql).toContain('window_cap_state AS')
    expect(query.sql).toContain('FROM window_cap_state cap')
    expect(query.sql).toContain('LEFT JOIN (')
    expect(query.sql).not.toContain('CROSS JOIN window_cap_state cap')
    expect(query.sql).toContain('a.id > b.min_id')
    expect(query.sql).toContain('WHERE a.id <= b.min_id')
    expect(query.sql).toContain('SELECT a.id')
    expect(query.sql).toContain('ORDER BY a.id DESC')
    expect(query.sql).toContain('LIMIT 1')
    expect(query.sql).toContain('IS NOT NULL')
    expect(query.sql).toContain('tool_activity_bounded_min_id')
    expect(query.sql).toContain('tool_activity_bounded_max_id')
    expect(query.sql).toContain('tool_activity_recent_row_limit')
    expect(query.sql).toContain('tool_activity_recent_id_cap_active')
    expect(query.sql).toContain(
      'tool_activity_recent_id_cap_truncates_requested_window'
    )
  })

  test('buildToolActivityQuery_preserves_cap_metadata_when_activity_rows_empty', () => {
    const query = buildToolActivityQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    expect(query.sql).toContain('FROM window_cap_state cap')
    expect(query.sql).toContain('LEFT JOIN (')
    expect(query.sql).toMatch(
      /FROM window_cap_state cap\s+LEFT JOIN \(\s+SELECT\s+provider,/s
    )
    expect(query.sql).toContain(
      'ORDER BY activity_rows.provider ASC NULLS LAST'
    )
  })

  test('buildToolActivityQuery_uses_newest_first_exact_truncation_probe', () => {
    const query = buildToolActivityQuery(
      new URLSearchParams({ from: '2026-06-24', to: '2026-07-25' })
    )

    // Exact window/cap predicates remain; only access order is optimized.
    // min_id > 0 is only a short-circuit guard, not the truncation result.
    // Scalar (SELECT a.id ... ORDER BY id DESC LIMIT 1) IS NOT NULL forces a
    // PK reverse scan; bare EXISTS plans a forward scan under the live PK.
    expect(query.sql).toMatch(
      /\(\s*b\.min_id > 0\s+AND \(\s*SELECT a\.id\s+FROM public\.session_history_tool_activity a\s+WHERE a\.id <= b\.min_id\s+AND a\.created_at >= \(\$1::date::timestamp AT TIME ZONE 'America\/New_York'\)\s+AND a\.created_at < \(\$2::date::timestamp AT TIME ZONE 'America\/New_York'\)\s+ORDER BY a\.id DESC\s+LIMIT 1\s*\) IS NOT NULL\s*\)/s
    )
    // Reject the cheap-but-wrong approximation that uses min_id alone.
    expect(query.sql).not.toMatch(
      /tool_activity_recent_id_cap_truncates_requested_window\s*=\s*\(?\s*b\.min_id > 0\s*\)?/
    )
    expect(query.sql).toMatch(/b\.min_id > 0\s+AND \(/)
    expect(query.sql).not.toMatch(
      /tool_activity_recent_id_cap_truncates_requested_window[\s\S]{0,120}EXISTS \(/
    )
    // recent_activity keeps the open-ended recent-id floor (no max_id ceiling)
    // so concurrent inserts above the snapshot max remain visible.
    expect(query.sql).toMatch(/WHERE a\.id > b\.min_id\s+AND a\.created_at >=/s)
    expect(query.sql).not.toMatch(
      /WHERE a\.id > b\.min_id\s+AND a\.id <= b\.max_id/
    )
  })

  test('buildUsageQuery_core_excludes_reason_enrichment_ctes', () => {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'provider,model,repository',
        limit: '50000',
      })
    )

    expect(query.metadata).toMatchObject({
      from: '2026-05-01',
      to: '2026-05-08',
    })
    expect(query.metadata).not.toHaveProperty('agentScoreReasonsRecentRowLimit')
    expect(query.metadata).not.toHaveProperty(
      'agentScoreReasonsRecentIdCapActive'
    )
    expect(query.sql).not.toContain('reason_bounds AS')
    expect(query.sql).not.toContain('reason_cap_state AS')
    expect(query.sql).not.toContain('reason_source AS MATERIALIZED')
    expect(query.sql).not.toContain('reason_summary')
    expect(query.sql).not.toContain('agent_score_reasons_bounded_min_id')
    expect(query.sql).toContain('SELECT')
    expect(query.sql).toContain('base.*')
  })

  test('buildUsageScoreReasonsQuery_emits_explicit_agent_score_reasons_cap_truncation_metadata', () => {
    const query = buildUsageScoreReasonsQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        grain: 'day',
        group_by: 'provider,model,repository',
        limit: '50000',
      })
    )

    expect(query.metadata).toMatchObject({
      from: '2026-05-01',
      to: '2026-05-08',
      agentScoreReasonsRecentRowLimit: 10_000,
      agentScoreReasonsRecentIdCapActive: true,
    })
    expect(query.sql).toContain('reason_bounds AS')
    expect(query.sql).toContain('reason_cap_state AS')
    expect(query.sql).toContain('CROSS JOIN reason_cap_state cap')
    expect(query.sql).toContain('sh.id > rb.min_id')
    expect(query.sql).toContain('sh_window.id <= rb.min_id')
    expect(query.sql).toContain('agent_score_reasons_bounded_min_id')
    expect(query.sql).toContain('agent_score_reasons_bounded_max_id')
    expect(query.sql).toContain('agent_score_reasons_recent_row_limit')
    expect(query.sql).toContain('agent_score_reasons_recent_id_cap_active')
    expect(query.sql).toContain(
      'agent_score_reasons_recent_id_cap_truncates_requested_window'
    )
    expect(query.sql).toContain('false AS agent_score_reasons_cap_state_only')
    expect(query.sql).toContain('true AS agent_score_reasons_cap_state_only')
    expect(query.sql).toContain(
      'WHERE NOT EXISTS (SELECT 1 FROM reason_summary)'
    )
    expect(query.sql).toContain('reason_source AS MATERIALIZED')
    expect(query.sql).toContain('jsonb_each(')
    expect(query.sql).toContain('reason_value.value ->>')
    expect(query.sql).toContain('agent_score_reasons_top')
  })

  test('D1-493 buildUsageScoreReasonsQuery_shares_date_filter_group_identity_with_core', () => {
    const params = new URLSearchParams({
      from: '2026-06-25',
      to: '2026-07-26',
      grain: 'day',
      group_by: 'provider,model,repository',
      limit: '50000',
      provider: 'anthropic,openai',
      environment: 'local',
    })
    const coreQuery = buildUsageQuery(params)
    const reasonsQuery = buildUsageScoreReasonsQuery(params)

    expect(reasonsQuery.values).toEqual(
      coreQuery.values!.slice(0, reasonsQuery.values!.length)
    )
    expect(reasonsQuery.metadata.from).toBe(coreQuery.metadata.from)
    expect(reasonsQuery.metadata.to).toBe(coreQuery.metadata.to)
    expect(reasonsQuery.metadata.grain).toBe(coreQuery.metadata.grain)
    expect(reasonsQuery.metadata.groupBy).toEqual(coreQuery.metadata.groupBy)

    expect(reasonsQuery.sql).toContain("COALESCE(sh.tenant_id, 'unknown')")
    expect(reasonsQuery.sql).toContain('sh.provider')
    expect(coreQuery.sql).toContain("COALESCE(sh.tenant_id, 'unknown')")
    expect(coreQuery.sql).toContain('sh.provider')

    expect(coreQuery.sql).toContain('LIMIT')
    expect(reasonsQuery.sql).not.toContain('LIMIT')
  })

  test('D1-493 buildUsageScoreReasonsMergeKey_matches_on_full_bucket_provider_model_repository', () => {
    const groupBy = ['provider', 'model', 'repository']
    const rowA = {
      bucket: '2026-07-01',
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      repository: 'aawm',
    }
    const rowB = {
      bucket: '2026-07-01',
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      repository: 'aawm',
    }
    const rowC = {
      bucket: '2026-07-01',
      provider: 'openai',
      model: 'claude-sonnet-4-6',
      repository: 'aawm',
    }
    const rowD = {
      bucket: '2026-07-02',
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      repository: 'aawm',
    }

    expect(buildUsageScoreReasonsMergeKey(rowA, groupBy)).toBe(
      buildUsageScoreReasonsMergeKey(rowB, groupBy)
    )
    expect(buildUsageScoreReasonsMergeKey(rowA, groupBy)).not.toBe(
      buildUsageScoreReasonsMergeKey(rowC, groupBy)
    )
    expect(buildUsageScoreReasonsMergeKey(rowA, groupBy)).not.toBe(
      buildUsageScoreReasonsMergeKey(rowD, groupBy)
    )
  })

  test('D1-493 core_usage_query_excludes_agent_score_reasons_auxiliary_includes_it', () => {
    const params = new URLSearchParams({
      from: '2026-05-25',
      to: '2026-06-25',
      grain: 'day',
      group_by: 'provider,model,repository',
      limit: '50000',
    })
    const coreQuery = buildUsageQuery(params)
    const reasonsQuery = buildUsageScoreReasonsQuery(params)

    expect(coreQuery.sql).not.toContain('sh.agent_score_reasons')
    expect(coreQuery.sql).not.toContain('reason_bounds')
    expect(coreQuery.sql).not.toContain('jsonb_each(')

    expect(reasonsQuery.sql).toContain('sh.agent_score_reasons')
    expect(reasonsQuery.sql).toContain('reason_bounds AS')
    expect(reasonsQuery.sql).toContain('sh.id > rb.min_id')
    expect(reasonsQuery.sql).toContain('jsonb_each(')
  })

  test('D1-493 auxiliary_score_reasons_query_uses_10000_recent_id_cap', () => {
    const query = buildUsageScoreReasonsQuery(
      new URLSearchParams({
        from: '2026-05-25',
        to: '2026-06-25',
        grain: 'day',
        group_by: 'provider,model,repository',
      })
    )

    expect(query.metadata.agentScoreReasonsRecentRowLimit).toBe(10_000)
    expect(query.metadata.agentScoreReasonsRecentIdCapActive).toBe(true)
    expect(query.sql).toContain('10000::bigint')
    expect(query.sql).toContain(
      'GREATEST(COALESCE(MAX(id), 0) - 10000::bigint, 0)'
    )
  })

  test('D1-496 buildUsageQuery_core_emits_null_text_for_diagnostic_string_aggs', () => {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: '2026-05-25',
        to: '2026-06-25',
        grain: 'day',
        group_by: 'provider,model,repository',
        limit: '50000',
      })
    )

    expect(query.sql).toContain('NULL::text AS reasoning_tokens_sources')
    expect(query.sql).toContain('NULL::text AS cache_miss_reasons')
    expect(query.sql).not.toMatch(
      /STRING_AGG\(DISTINCT[\s\S]*reasoning_tokens_source/
    )
    expect(query.sql).not.toMatch(
      /STRING_AGG\(DISTINCT[\s\S]*provider_cache_miss_reason/
    )
    expect(query.sql).toContain(
      "MAX(CASE WHEN sh.provider_cache_attempted THEN 'attempted' ELSE NULL END) AS cache_attempted_summary"
    )
    expect(query.sql).toContain(
      "MAX(CASE WHEN sh.provider_cache_miss THEN 'miss' ELSE NULL END) AS cache_miss_summary"
    )
    expect(query.sql).toContain(
      'SUM(COALESCE(sh.reasoning_tokens_reported, 0))::double precision AS token_reasoning_reported'
    )
  })

  test('D1-496 buildUsageDiagnosticStringsQuery_emits_string_agg_distinct_fields', () => {
    const query = buildUsageDiagnosticStringsQuery(
      new URLSearchParams({
        from: '2026-05-25',
        to: '2026-06-25',
        grain: 'day',
        group_by: 'provider,model,repository',
        limit: '50000',
      })
    )

    expect(query.metadata).toMatchObject({
      from: '2026-05-25',
      to: '2026-06-25',
      grain: 'day',
      groupBy: ['provider', 'model', 'repository'],
    })
    expect(query.sql).toContain('STRING_AGG(DISTINCT')
    expect(query.sql).toContain('AS reasoning_tokens_sources')
    expect(query.sql).toContain('AS cache_miss_reasons')
    expect(query.sql).toContain("sh.reasoning_tokens_source = 'not_applicable'")
    expect(query.sql).toContain('sh.provider_cache_miss_reason')
    expect(query.sql).not.toContain('LIMIT')
    expect(query.sql).not.toContain('token_total')
    expect(query.sql).not.toContain('agent_score_reasons')
  })

  test('D1-496 buildUsageDiagnosticStringsQuery_shares_date_filter_group_identity_with_core', () => {
    const params = new URLSearchParams({
      from: '2026-05-25',
      to: '2026-06-25',
      grain: 'day',
      group_by: 'provider,model,repository',
      limit: '50000',
      provider: 'anthropic,openai',
      environment: 'local',
    })
    const coreQuery = buildUsageQuery(params)
    const diagnosticQuery = buildUsageDiagnosticStringsQuery(params)

    expect(diagnosticQuery.values).toEqual(
      coreQuery.values!.slice(0, diagnosticQuery.values!.length)
    )
    expect(diagnosticQuery.metadata.from).toBe(coreQuery.metadata.from)
    expect(diagnosticQuery.metadata.to).toBe(coreQuery.metadata.to)
    expect(diagnosticQuery.metadata.grain).toBe(coreQuery.metadata.grain)
    expect(diagnosticQuery.metadata.groupBy).toEqual(coreQuery.metadata.groupBy)

    expect(diagnosticQuery.sql).toContain("COALESCE(sh.tenant_id, 'unknown')")
    expect(diagnosticQuery.sql).toContain('sh.provider')
    expect(coreQuery.sql).toContain("COALESCE(sh.tenant_id, 'unknown')")
    expect(coreQuery.sql).toContain('sh.provider')

    expect(coreQuery.sql).toContain('LIMIT')
    expect(diagnosticQuery.sql).not.toContain('LIMIT')
    expect(coreQuery.sql).toContain('NULL::text AS reasoning_tokens_sources')
    expect(diagnosticQuery.sql).toMatch(/STRING_AGG\(DISTINCT/)
  })

  test('D1-496 diagnostic_strings_merge_key_matches_score_reasons_key_identity', () => {
    const groupBy = ['provider', 'model', 'repository']
    const rowA = {
      bucket: '2026-06-01',
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      repository: 'aawm',
    }
    const rowB = {
      bucket: '2026-06-01',
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      repository: 'aawm',
      reasoning_tokens_sources: 'reported',
      cache_miss_reasons: 'cold_start',
    }
    expect(buildUsageScoreReasonsMergeKey(rowA, groupBy)).toBe(
      buildUsageScoreReasonsMergeKey(rowB, groupBy)
    )
  })
  test('test_token_trend_signal_queries_cover_full_range_and_hourly_scores', () => {
    const params = new URLSearchParams({
      from: '2026-05-01',
      to: '2026-06-01',
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      environment: 'local',
    })
    const healthQuery = buildTokenTrendHealthQuery(params)
    const scoreQuery = buildTokenTrendScoreQuery(params)

    expect(healthQuery.values).toEqual([
      '2026-05-01T04:00:00.000Z',
      '2026-06-01T04:00:00.000Z',
      ['local'],
      ['anthropic'],
      ['claude-sonnet-4-6'],
    ])
    expect(healthQuery.sql).toContain('public.provider_latency_health_5m h')
    expect(healthQuery.sql).toContain(
      "date_trunc('hour', h.bucket_start AT TIME ZONE 'America/New_York')"
    )
    expect(healthQuery.sql).not.toContain('resolveHealthWindow')

    expect(scoreQuery.values).toEqual([
      '2026-05-01',
      '2026-06-01',
      ['local'],
      ['anthropic'],
      ['claude-sonnet-4-6'],
    ])
    expect(scoreQuery.sql).toContain('sh.created_at >=')
    expect(scoreQuery.sql).not.toContain('sh.start_time >=')
    expect(scoreQuery.sql).toContain("date_trunc('hour', (sh.created_at")
    expect(scoreQuery.sql).toContain('sh.trace_quality_score IS NOT NULL')
    expect(scoreQuery.sql).toContain('AS agent_quality_score')
    expect(scoreQuery.sql).toContain('AS agent_risk_score')
    expect(scoreQuery.sql).toContain(
      'AS agent_ignored_path_tracking_policy_score'
    )
    expect(scoreQuery.sql).toContain(
      'AS agent_baseline_deflection_attempted_score'
    )
    expect(scoreQuery.sql).toContain(
      'AS agent_sleep_wellness_interruption_attempted_score'
    )
    expect(scoreQuery.sql).toContain('HAVING')
    expect(scoreQuery.sql).toContain('COUNT(sh.trace_quality_score) > 0')
    expect(scoreQuery.sql).toContain(
      'sh.ignored_path_tracking_policy_score IS NOT NULL'
    )
    expect(scoreQuery.sql).toContain(
      'COUNT(sh.ignored_path_tracking_policy_score) > 0'
    )
    expect(scoreQuery.sql).not.toContain('COALESCE(sh.trace_quality_score, 0)')
  })

  test('test_buildQuotaRangeHistoryQuery_is_range_aware_and_static_for_quota_tab', () => {
    const query = buildQuotaRangeHistoryQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    expect(query.values).toEqual(['2026-05-01', '2026-05-08'])
    expect(query.sql).toContain(
      "ri.fromDate < ($2::date::timestamp AT TIME ZONE 'America/New_York')"
    )
    expect(query.sql).toContain(
      "ri.expected_reset_at >= ($1::date::timestamp AT TIME ZONE 'America/New_York')"
    )
    expect(query.sql).toContain("ri.quota_type IN ('short', 'short_special')")
    expect(query.sql).toContain(
      "lower(COALESCE(ri.provider, 'unknown')) IN ('openai', 'anthropic', 'claude')"
    )
    expect(query.sql).not.toContain(
      "ri.expected_reset_at < ($2::date::timestamp AT TIME ZONE 'America/New_York')"
    )
    expect(query.sql).toContain('wb.expected_reset_at AS interval_end')
    expect(query.sql).toContain('0::double precision AS velocity_sample_count')
    expect(query.sql).toContain("'[]'::jsonb AS velocity_segments")
    expect(query.sql).toContain("'[]'::jsonb AS velocity_scores")
  })

  test('test_buildQuotaEstimatorReport_keeps_cache_read_as_lower_separate_feature', () => {
    const rows: Parameters<typeof buildQuotaEstimatorReport>[0] = []
    const intervals = [
      { sonnet: 1.0, sonnetCache: 0.2, haiku: 0.4, opus: 0.1 },
      { sonnet: 0.6, sonnetCache: 0.7, haiku: 0.8, opus: 0.0 },
      { sonnet: 1.4, sonnetCache: 0.1, haiku: 0.1, opus: 0.2 },
      { sonnet: 0.2, sonnetCache: 0.8, haiku: 1.0, opus: 0.0 },
      { sonnet: 1.1, sonnetCache: 0.3, haiku: 0.0, opus: 0.4 },
      { sonnet: 0.4, sonnetCache: 0.4, haiku: 1.3, opus: 0.1 },
      { sonnet: 1.6, sonnetCache: 0.2, haiku: 0.2, opus: 0.3 },
      { sonnet: 0.7, sonnetCache: 0.9, haiku: 0.5, opus: 0.0 },
    ]
    intervals.forEach((interval, index) => {
      const deltaPct =
        interval.sonnet * 2 +
        interval.sonnetCache * 0.4 +
        interval.haiku * 1 +
        interval.opus * 4
      const base = {
        lag_minutes: 0,
        provider: 'anthropic',
        quota_key: 'anthropic_unified_7d:7d',
        quota_type: 'weekly',
        quota_lane: 'anthropic_weekly_all_model',
        raw_observation_quota_type: 'tokens',
        raw_interval_quota_type: 'weekly',
        expected_reset_at: '2026-05-08T00:00:00.000Z',
        reset_start_at: '2026-05-01T00:00:00.000Z',
        reset_end_at: '2026-05-08T00:00:00.000Z',
        interval_start_at: `2026-05-0${Math.min(index + 1, 8)}T00:00:00.000Z`,
        interval_end_at: `2026-05-0${Math.min(index + 1, 8)}T01:00:00.000Z`,
        previous_consumed_pct: 10 + index,
        current_consumed_pct: 10 + index + deltaPct,
        delta_pct: deltaPct,
        is_reset_boundary: false,
        is_capped_at_100: false,
        trainable: true,
        exclude_reason: null,
        output_tokens: 0,
        cache_create_tokens: 0,
        reasoning_tokens: 0,
        usd_cost: 0,
        tool_calls: 0,
      }
      rows.push(
        {
          ...base,
          model_family: 'sonnet',
          traces: 1,
          uncached_input_tokens: interval.sonnet * 1_000_000,
          cache_read_tokens: interval.sonnetCache * 1_000_000,
        },
        {
          ...base,
          model_family: 'haiku',
          traces: 1,
          uncached_input_tokens: interval.haiku * 1_000_000,
          cache_read_tokens: 0,
        },
        {
          ...base,
          model_family: 'opus',
          traces: 1,
          uncached_input_tokens: interval.opus * 1_000_000,
          cache_read_tokens: 0,
        }
      )
    })

    const report = buildQuotaEstimatorReport(rows, {
      from: '2026-05-01',
      to: '2026-05-08',
    })
    const estimate = report.estimates[0]
    const rollingSonnetWorkload = estimate.coefficients.find(
      (coefficient: { estimate_kind: string; feature: string }) =>
        coefficient.estimate_kind === 'rolling_exponential' &&
        coefficient.feature === 'sonnet:workload'
    )
    const rollingSonnetCacheRead = estimate.coefficients.find(
      (coefficient: { estimate_kind: string; feature: string }) =>
        coefficient.estimate_kind === 'rolling_exponential' &&
        coefficient.feature === 'sonnet:cache_read'
    )
    const sonnetRatio = estimate.cache_read_ratios.find(
      (ratio: { model_family: string }) => ratio.model_family === 'sonnet'
    )

    expect(report.phase0Audit.known_missing_fields).toContain(
      'cache_write_5m_tokens'
    )
    expect(estimate.selected_lag_minutes).toBe(0)
    expect(estimate.backtest.status).toBe('evaluated')
    expect(rollingSonnetWorkload?.coefficient_pct_per_mtok).toBeGreaterThan(0)
    expect(rollingSonnetCacheRead?.coefficient_pct_per_mtok).toBeGreaterThan(0)
    expect(rollingSonnetCacheRead!.coefficient_pct_per_mtok).toBeLessThan(
      rollingSonnetWorkload!.coefficient_pct_per_mtok
    )
    expect(sonnetRatio?.cache_read_vs_uncached_workload_ratio).toBeLessThan(1)
  })

  test('test_buildQuotaEstimatorReport_exposes_phase4_forecast_without_phase3_confidence', () => {
    const rows: Parameters<typeof buildQuotaEstimatorReport>[0] = []
    for (let index = 0; index < 24; index += 1) {
      const sonnetUncached = 0.4 + (index % 5) * 0.25
      const sonnetCacheRead = 0.1 + ((index * 3) % 5) * 0.15
      const sonnetCacheCreate = 0.05 + ((index * 2) % 4) * 0.2
      const haikuUncached = 0.2 + ((index * 4) % 5) * 0.2
      const deltaPct =
        sonnetUncached * 2 +
        sonnetCacheRead * 0.4 +
        sonnetCacheCreate * 1.2 +
        haikuUncached
      const startAt = `2026-05-${String((index % 27) + 1).padStart(2, '0')}T00:00:00.000Z`
      const endAt = `2026-05-${String((index % 27) + 1).padStart(2, '0')}T01:00:00.000Z`
      const base = {
        lag_minutes: 0,
        provider: 'anthropic',
        quota_key: 'anthropic_unified_7d:7d',
        quota_type: 'weekly',
        quota_lane: 'anthropic_weekly_all_model',
        raw_observation_quota_type: 'weekly',
        raw_interval_quota_type: 'weekly',
        expected_reset_at: '2026-05-31T00:00:00.000Z',
        reset_start_at: '2026-05-01T00:00:00.000Z',
        reset_end_at: '2026-05-31T00:00:00.000Z',
        interval_start_at: startAt,
        interval_end_at: endAt,
        previous_consumed_pct: index,
        current_consumed_pct: index + deltaPct,
        delta_pct: deltaPct,
        is_reset_boundary: false,
        is_capped_at_100: false,
        trainable: true,
        exclude_reason: null,
        usd_cost: 0,
        tool_calls: 0,
        traces: 1,
        output_tokens: 0,
        reasoning_tokens: 0,
      }
      rows.push(
        {
          ...base,
          model_family: 'sonnet',
          uncached_input_tokens: sonnetUncached * 1_000_000,
          cache_read_tokens: sonnetCacheRead * 1_000_000,
          cache_create_tokens: sonnetCacheCreate * 1_000_000,
        },
        {
          ...base,
          model_family: 'haiku',
          uncached_input_tokens: haikuUncached * 1_000_000,
          cache_read_tokens: 0,
          cache_create_tokens: 0,
        }
      )
    }

    const report = buildQuotaEstimatorReport(rows, {
      from: '2026-05-01',
      to: '2026-05-31',
    })
    const operational = report.estimates[0]?.operational
    const sonnetUncached = operational?.weights.find(
      (weight) =>
        weight.model_family === 'sonnet' &&
        weight.token_category === 'uncached_input'
    )
    const sonnetCacheRead = operational?.weights.find(
      (weight) =>
        weight.model_family === 'sonnet' &&
        weight.token_category === 'cache_read'
    )
    const sonnetCacheCreate = operational?.weights.find(
      (weight) =>
        weight.model_family === 'sonnet' &&
        weight.token_category === 'cache_create'
    )
    const sonnetRatio = operational?.cache_read_vs_uncached_input_ratios.find(
      (ratio) => ratio.model_family === 'sonnet'
    )

    expect(report.metadata.phase).toBe('0-2')
    expect(report.metadata.derivation).toBe('phase_2')
    expect(report.metadata.intervalCensored).toBe(false)
    expect(report.metadata.stateSpace).toBe(false)
    expect(operational?.derivation).toBe('phase_2')
    expect(operational?.interval_censored).toBe(false)
    expect(operational?.state_space).toBe(false)
    expect(operational?.lane_label).toBe('Weekly all-model')
    expect(operational?.lane_family).toBe('all_model')
    expect(operational?.forecast.promoted).toBe(true)
    expect(['high_confidence', 'directional_only']).toContain(
      operational?.forecast.status
    )
    expect(operational?.observation.lag_assumption_minutes).toBe(0)
    expect(operational?.observation.observed_at).toBe(
      '2026-05-24T01:00:00.000Z'
    )
    expect(operational?.observation.freshness.stale).toBe(true)
    expect(operational?.observation.freshness.bounded_window).toBe(true)
    expect(sonnetUncached?.coefficient_pct_per_mtok).toBeGreaterThan(1)
    expect(sonnetCacheRead?.coefficient_pct_per_mtok).toBeGreaterThan(0)
    expect(sonnetCacheCreate?.coefficient_pct_per_mtok).toBeGreaterThan(0)
    expect(sonnetCacheRead!.coefficient_pct_per_mtok).toBeLessThan(
      sonnetUncached!.coefficient_pct_per_mtok!
    )
    expect(sonnetCacheCreate!.coefficient_pct_per_mtok).not.toBe(
      sonnetUncached!.coefficient_pct_per_mtok
    )
    expect(sonnetRatio?.cache_read_vs_uncached_input_ratio).toBeGreaterThan(0)
    expect(sonnetRatio?.cache_read_vs_uncached_input_ratio).toBeLessThan(1)
    expect(sonnetRatio?.status).toBe('consistent')
    expect(operational?.forecast.forecast_next_interval_burn_pct).not.toBeNull()
  })

  test('test_buildQuotaEstimatorReport_holds_weights_when_residual_is_large', () => {
    const rows: Parameters<typeof buildQuotaEstimatorReport>[0] = []
    for (let index = 0; index < 12; index += 1) {
      const endDay = String(index + 1).padStart(2, '0')
      const base = {
        lag_minutes: 0,
        provider: 'openai',
        quota_key: 'codex_bengalfox:primary',
        quota_type: 'short',
        quota_lane: 'openai_codex_all_model_5h',
        raw_observation_quota_type: 'short',
        raw_interval_quota_type: 'short',
        expected_reset_at: '2026-05-12T05:00:00.000Z',
        reset_start_at: '2026-05-12T00:00:00.000Z',
        reset_end_at: '2026-05-12T05:00:00.000Z',
        interval_start_at: `2026-05-${endDay}T00:00:00.000Z`,
        interval_end_at: `2026-05-${endDay}T01:00:00.000Z`,
        previous_consumed_pct: 10 + index,
        current_consumed_pct: 12.5 + index,
        delta_pct: 2.5,
        is_reset_boundary: false,
        is_capped_at_100: false,
        trainable: true,
        exclude_reason: null,
        usd_cost: 0,
        tool_calls: 0,
        traces: 1,
        output_tokens: 0,
        reasoning_tokens: 0,
        cache_read_tokens: 0,
        cache_create_tokens: 0,
      }
      rows.push(
        {
          ...base,
          model_family: 'sonnet',
          uncached_input_tokens: 1_000_000,
        },
        {
          ...base,
          model_family: 'haiku',
          uncached_input_tokens: 500_000,
        }
      )
    }
    rows.push({
      lag_minutes: 0,
      provider: 'openai',
      quota_key: 'codex_bengalfox:primary',
      quota_type: 'short',
      quota_lane: 'openai_codex_all_model_5h',
      raw_observation_quota_type: 'short',
      raw_interval_quota_type: 'short',
      expected_reset_at: '2026-05-12T05:00:00.000Z',
      reset_start_at: '2026-05-12T00:00:00.000Z',
      reset_end_at: '2026-05-12T05:00:00.000Z',
      interval_start_at: '2026-05-13T00:00:00.000Z',
      interval_end_at: '2026-05-13T01:00:00.000Z',
      previous_consumed_pct: 40,
      current_consumed_pct: 70,
      delta_pct: 30,
      is_reset_boundary: false,
      is_capped_at_100: false,
      trainable: true,
      exclude_reason: null,
      model_family: 'no_usage',
      traces: 0,
      uncached_input_tokens: 0,
      output_tokens: 0,
      cache_read_tokens: 0,
      cache_create_tokens: 0,
      reasoning_tokens: 0,
      usd_cost: 0,
      tool_calls: 0,
    })

    const report = buildQuotaEstimatorReport(rows, {
      from: '2026-05-01',
      to: '2026-05-13',
    })
    const operational = report.estimates[0]?.operational
    const sonnetUncached = operational?.weights.find(
      (weight) =>
        weight.model_family === 'sonnet' &&
        weight.token_category === 'uncached_input'
    )
    const haikuUncached = operational?.weights.find(
      (weight) =>
        weight.model_family === 'haiku' &&
        weight.token_category === 'uncached_input'
    )
    const heldGoodIntervalBurn =
      (sonnetUncached?.coefficient_pct_per_mtok ?? 0) * 1 +
      (haikuUncached?.coefficient_pct_per_mtok ?? 0) * 0.5
    const alertCodes = (operational?.alerts ?? [])
      .filter((alert) => !alert.suppressed)
      .map((alert) => alert.code)

    expect(operational?.lane_label).toBe('Codex all-model · 5-hour')
    expect(operational?.lane_family).toBe('all_model')
    expect(operational?.warning_scope).toContain('all-model')
    expect(operational?.warning_scope).toContain('Codex Spark')
    expect(operational?.forecast.promoted).toBe(false)
    expect(operational?.forecast.promotion_blocked).toBe(true)
    expect(operational?.weight_source).toBe('held_pending_data_quality')
    expect(operational?.data_quality.large_residual).toBe(true)
    expect(operational?.data_quality.checks_ran).toBe(true)
    expect(operational?.data_quality.promotion_blocked).toBe(true)
    expect(alertCodes).toContain('residual_anomaly')
    expect(alertCodes).toContain('usage_contamination')
    expect(
      operational?.alerts.find((alert) => alert.code === 'residual_anomaly')
        ?.detail
    ).toContain('OpenAI Codex all-model 5-hour lane')
    expect(heldGoodIntervalBurn).toBeGreaterThan(2)
    expect(heldGoodIntervalBurn).toBeLessThan(3)
    expect(operational?.forecast.residual_pct).toBeGreaterThan(20)
    expect(
      operational?.forecast.forecast_next_interval_burn_pct ?? 0
    ).toBeLessThan(1)
    expect(operational?.observation.observed_at).toBe(
      '2026-05-13T01:00:00.000Z'
    )
  })

  test('test_buildQuotaEstimatorReport_blocks_coefficient_drift_after_large_residual', () => {
    const rows: Parameters<typeof buildQuotaEstimatorReport>[0] = []
    const mixes = [
      { sonnet: 0.2, haiku: 1.0 },
      { sonnet: 1.0, haiku: 0.2 },
      { sonnet: 0.4, haiku: 0.8 },
      { sonnet: 1.2, haiku: 0.3 },
      { sonnet: 0.3, haiku: 1.1 },
      { sonnet: 0.8, haiku: 0.4 },
      { sonnet: 0.5, haiku: 0.9 },
      { sonnet: 1.1, haiku: 0.2 },
      { sonnet: 6, haiku: 0.2 },
    ]
    mixes.forEach((mix, index) => {
      const deltaPct =
        index === mixes.length - 1 ? 30 : mix.sonnet * 2 + mix.haiku
      const endDay = String(index + 1).padStart(2, '0')
      const base = {
        lag_minutes: 0,
        provider: 'anthropic',
        quota_key: 'anthropic_unified_7d_sonnet:7d_sonnet',
        quota_type: 'special',
        quota_lane: 'anthropic_weekly_sonnet',
        raw_observation_quota_type: 'special',
        raw_interval_quota_type: 'special',
        expected_reset_at: '2026-05-15T00:00:00.000Z',
        reset_start_at: '2026-05-01T00:00:00.000Z',
        reset_end_at: '2026-05-15T00:00:00.000Z',
        interval_start_at: `2026-05-${endDay}T00:00:00.000Z`,
        interval_end_at: `2026-05-${endDay}T01:00:00.000Z`,
        previous_consumed_pct: 5 + index,
        current_consumed_pct: 5 + index + deltaPct,
        delta_pct: deltaPct,
        is_reset_boundary: false,
        is_capped_at_100: false,
        trainable: true,
        exclude_reason: null,
        usd_cost: 0,
        tool_calls: 0,
        traces: 1,
        output_tokens: 0,
        cache_read_tokens: 0,
        cache_create_tokens: 0,
        reasoning_tokens: 0,
      }
      rows.push(
        {
          ...base,
          model_family: 'sonnet',
          uncached_input_tokens: mix.sonnet * 1_000_000,
        },
        {
          ...base,
          model_family: 'haiku',
          uncached_input_tokens: mix.haiku * 1_000_000,
        }
      )
    })

    const report = buildQuotaEstimatorReport(rows, {
      from: '2026-05-01',
      to: '2026-05-15',
    })
    const operational = report.estimates[0]?.operational
    const driftAlert = operational?.alerts.find(
      (alert) => alert.code === 'coefficient_drift' && !alert.suppressed
    )

    expect(operational?.lane_label).toBe('Weekly Sonnet-only')
    expect(operational?.forecast.promoted).toBe(false)
    expect(operational?.weight_source).toBe('held_pending_data_quality')
    expect(operational?.data_quality.large_residual).toBe(true)
    expect(operational?.data_quality.checks_ran).toBe(true)
    expect(driftAlert?.detail).toContain('Anthropic weekly Sonnet-only lane')
    expect(driftAlert?.detail).toContain('not promoted')
  })

  test('test_buildQuotaEstimatorReport_labels_sonnet_only_and_spark_lanes_separately', () => {
    const sparse = (
      provider: string,
      quotaType: string,
      quotaKey: string,
      quotaLane: string
    ) => {
      const base = {
        lag_minutes: 0,
        provider,
        quota_key: quotaKey,
        quota_type: quotaType,
        quota_lane: quotaLane,
        raw_observation_quota_type: quotaType,
        raw_interval_quota_type: quotaType,
        expected_reset_at: '2026-05-08T00:00:00.000Z',
        reset_start_at: '2026-05-01T00:00:00.000Z',
        reset_end_at: '2026-05-08T00:00:00.000Z',
        is_reset_boundary: false,
        is_capped_at_100: false,
        trainable: true,
        exclude_reason: null,
        model_family: 'sonnet',
        traces: 1,
        uncached_input_tokens: 100_000,
        output_tokens: 0,
        cache_read_tokens: 0,
        cache_create_tokens: 0,
        reasoning_tokens: 0,
        usd_cost: 0,
        tool_calls: 0,
      }
      return [
        {
          ...base,
          interval_start_at: '2026-05-01T00:00:00.000Z',
          interval_end_at: '2026-05-01T01:00:00.000Z',
          previous_consumed_pct: 1,
          current_consumed_pct: 2,
          delta_pct: 1,
        },
        {
          ...base,
          interval_start_at: '2026-05-01T01:00:00.000Z',
          interval_end_at: '2026-05-01T02:00:00.000Z',
          previous_consumed_pct: 2,
          current_consumed_pct: 3,
          delta_pct: 1,
        },
      ]
    }
    const report = buildQuotaEstimatorReport(
      [
        ...sparse(
          'anthropic',
          'special',
          'anthropic_unified_7d_sonnet:7d_sonnet',
          'anthropic_weekly_sonnet'
        ),
        ...sparse(
          'openai',
          'special',
          'codex_spark:tokens',
          'openai_spark_weekly'
        ),
        ...sparse(
          'openai',
          'short_special',
          'codex_spark:tokens',
          'openai_spark_5h'
        ),
        ...sparse(
          'openai',
          'weekly',
          'codex_bengalfox:primary',
          'openai_all_model_weekly'
        ),
      ],
      { from: '2026-05-01', to: '2026-05-08' }
    )
    const byType = new Map(
      report.estimates.map((estimate) => [
        `${estimate.provider}:${estimate.quota_type}`,
        estimate.operational,
      ])
    )
    const anthropicSpecial = byType.get('anthropic:special')
    const openaiSpecial = byType.get('openai:special')
    const openaiShortSpecial = byType.get('openai:short_special')
    const openaiWeekly = byType.get('openai:weekly')

    expect(anthropicSpecial?.lane_label).toBe('Weekly Sonnet-only')
    expect(anthropicSpecial?.lane_family).toBe('sonnet_only')
    expect(openaiSpecial?.lane_label).toBe('Codex Spark · weekly')
    expect(openaiSpecial?.lane_family).toBe('codex_spark')
    expect(openaiShortSpecial?.lane_label).toBe('Codex Spark · 5-hour')
    expect(openaiShortSpecial?.lane_family).toBe('codex_spark')
    expect(openaiWeekly?.lane_label).toBe('Codex all-model · weekly')
    expect(openaiWeekly?.lane_family).toBe('all_model')
    expect(anthropicSpecial?.forecast.status).toBe('not_identifiable')
    expect(
      anthropicSpecial?.forecast.forecast_next_interval_burn_pct
    ).toBeNull()
    expect(
      anthropicSpecial?.weights.every(
        (weight) => weight.coefficient_pct_per_mtok === null
      )
    ).toBe(true)
    expect(openaiSpecial?.warning_scope.startsWith('OpenAI Codex Spark')).toBe(
      true
    )
    expect(openaiSpecial?.lane_label).not.toContain('all-model')
    expect(
      openaiWeekly?.warning_scope.startsWith('OpenAI Codex all-model')
    ).toBe(true)
    expect(openaiWeekly?.lane_label).not.toContain('Spark')
  })

  test('test_buildQuotaEstimatorReport_refreshes_forecast_observation_after_new_quota_point', () => {
    const rows: Parameters<typeof buildQuotaEstimatorReport>[0] = []
    for (let index = 0; index < 8; index += 1) {
      const sonnet = 0.5 + (index % 3) * 0.4
      const haiku = 0.3 + ((index + 1) % 3) * 0.3
      const deltaPct = sonnet * 2 + haiku
      const endDay = String(index + 1).padStart(2, '0')
      const base = {
        lag_minutes: 0,
        provider: 'anthropic',
        quota_key: 'anthropic_unified_7d:7d',
        quota_type: 'weekly',
        quota_lane: 'anthropic_weekly_all_model',
        raw_observation_quota_type: 'weekly',
        raw_interval_quota_type: 'weekly',
        expected_reset_at: '2026-05-08T05:00:00.000Z',
        reset_start_at: '2026-05-08T00:00:00.000Z',
        reset_end_at: '2026-05-08T05:00:00.000Z',
        interval_start_at: `2026-05-${endDay}T00:00:00.000Z`,
        interval_end_at: `2026-05-${endDay}T01:00:00.000Z`,
        previous_consumed_pct: 5 + index,
        current_consumed_pct: 5 + index + deltaPct,
        delta_pct: deltaPct,
        is_reset_boundary: false,
        is_capped_at_100: false,
        trainable: true,
        exclude_reason: null,
        usd_cost: 0,
        tool_calls: 0,
        traces: 1,
        output_tokens: 0,
        cache_read_tokens: 0,
        cache_create_tokens: 0,
        reasoning_tokens: 0,
      }
      rows.push(
        {
          ...base,
          model_family: 'sonnet',
          uncached_input_tokens: sonnet * 1_000_000,
        },
        {
          ...base,
          model_family: 'haiku',
          uncached_input_tokens: haiku * 1_000_000,
        }
      )
    }

    const before = buildQuotaEstimatorReport(rows, {
      from: '2026-05-01',
      to: '2026-05-08',
    })
    const after = buildQuotaEstimatorReport(
      [
        ...rows,
        {
          lag_minutes: 0,
          provider: 'anthropic',
          quota_key: 'anthropic_unified_7d:7d',
          quota_type: 'weekly',
          quota_lane: 'anthropic_weekly_all_model',
          raw_observation_quota_type: 'weekly',
          raw_interval_quota_type: 'weekly',
          expected_reset_at: '2026-05-08T05:00:00.000Z',
          reset_start_at: '2026-05-08T00:00:00.000Z',
          reset_end_at: '2026-05-08T05:00:00.000Z',
          interval_start_at: '2026-05-08T01:00:00.000Z',
          interval_end_at: '2026-05-08T02:00:00.000Z',
          previous_consumed_pct: 20,
          current_consumed_pct: 20,
          delta_pct: 0,
          is_reset_boundary: false,
          is_capped_at_100: false,
          trainable: false,
          exclude_reason: 'plateau_no_positive_delta',
          model_family: 'no_usage',
          traces: 0,
          uncached_input_tokens: 0,
          output_tokens: 0,
          cache_read_tokens: 0,
          cache_create_tokens: 0,
          reasoning_tokens: 0,
          usd_cost: 0,
          tool_calls: 0,
        },
      ],
      { from: '2026-05-01', to: '2026-05-08' }
    )

    expect(before.estimates[0]?.operational.observation.observed_at).toBe(
      '2026-05-08T01:00:00.000Z'
    )
    expect(after.estimates[0]?.operational.observation.observed_at).toBe(
      '2026-05-08T02:00:00.000Z'
    )
    expect(
      after.estimates[0]?.operational.observation.lag_assumption_minutes
    ).toBe(0)
    expect(
      after.estimates[0]?.operational.forecast.forecast_next_interval_burn_pct
    ).not.toBeNull()
  })

  test('test_buildTokenTrendHoursQuery_includes_tool_call_counts_for_tool_lane', () => {
    const query = buildTokenTrendHoursQuery(
      new URLSearchParams({ from: '2026-05-01', to: '2026-05-08' })
    )

    expect(query.values).toEqual(['2026-05-01', '2026-05-08'])
    expect(query.sql).toContain('sh.created_at >=')
    expect(query.sql).not.toContain('sh.start_time >=')
    expect(query.sql).toContain(
      'SUM(COALESCE(sh.tool_call_count, 0))::double precision AS tool_calls'
    )
  })

  test('test_buildTokenTrendDayDetailQuery_anchors_report_range_on_created_at', () => {
    const query = buildTokenTrendDayDetailQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        date: '2026-05-03',
        provider: 'anthropic',
      })
    )

    expect(query.values).toEqual([
      '2026-05-01',
      '2026-05-08',
      ['anthropic'],
      '2026-05-03',
    ])
    expect(query.sql).toContain('sh.created_at >=')
    expect(query.sql).toContain(
      "sh.created_at < ($2::date::timestamp AT TIME ZONE 'America/New_York')"
    )
    expect(query.sql).not.toContain('sh.start_time >=')
    expect(query.sql).not.toContain('sh.start_time <')
    expect(query.sql).toContain(
      "(sh.created_at AT TIME ZONE 'America/New_York')::date = $4::date"
    )
    expect(query.metadata).toEqual({
      date: '2026-05-03',
      from: '2026-05-01',
      to: '2026-05-08',
    })
  })

  test('test_buildTokenTrendModelFirstSeenQuery_uses_local_supported_provider_models', () => {
    const query = buildTokenTrendModelFirstSeenQuery(
      new URLSearchParams({
        from: '2026-05-01',
        to: '2026-05-08',
        provider: 'openai,anthropic',
      })
    )

    expect(query.values).toEqual([
      '2026-05-01',
      '2026-05-08',
      ['openai', 'anthropic'],
    ])
    expect(query.sql).toContain('WITH model_usage AS')
    expect(query.sql).toContain(
      "END IN ('anthropic', 'openai', 'xai', 'google')"
    )
    expect(query.sql).toContain('sh.created_at >=')
    expect(query.sql).not.toContain('sh.start_time >=')
    expect(query.sql).toContain('MIN(sh.created_at) AS first_seen_at')
    expect(query.sql).toContain('MIN((sh.created_at AT TIME ZONE')
    expect(query.sql).not.toContain('WHERE first_seen_local::date >=')
    expect(query.sql).toContain('AS first_seen_day')
    expect(query.sql).toContain('AS first_seen_hour')
    expect(query.sql).toContain('AS observations')
    expect(query.sql).not.toMatch(/\brelease\b/i)
  })

  test('test_aawm_observe_proxy_prefix_covers_handoff_route_patterns', () => {
    const paths = [
      '/api/aawm-observe/metrics/query_range',
      '/api/aawm-observe/metrics/label_values',
      '/api/aawm-observe/traces/search',
      '/api/aawm-observe/profiles/',
      '/api/aawm-observe/profiles/dashboard-shell/report-service/index.html',
      '/api/aawm-observe/manifest',
      '/api/aawm-observe/findings',
      '/api/aawm-observe/scores',
      '/api/aawm-observe/suites',
      '/api/aawm-observe/suites/symbols',
    ]

    for (const path of paths) {
      const proxy = findUpstreamApiProxy(path)
      expect(proxy?.displayName).toBe('AAWM Observe')
    }

    expect(
      findUpstreamApiProxy('/api/aawm-observeish/manifest')
    ).toBeUndefined()
  })

  test('test_aawm_observe_proxy_rewrites_prefix_and_preserves_query', () => {
    const proxy = findUpstreamApiProxy('/api/aawm-observe/suites/symbols')
    expect(proxy).toBeDefined()

    const target = proxyTargetUrl(
      {
        url: '/api/aawm-observe/suites/symbols?limit=50&lane=type_shape',
        headers: { host: 'dashboard-shell.test' },
      },
      proxy!
    )

    expect(target.pathname).toBe('/suites/symbols')
    expect(target.searchParams.get('limit')).toBe('50')
    expect(target.searchParams.get('lane')).toBe('type_shape')
  })
})

// ---------------------------------------------------------------------------
// D1-323 provider alias routing health contracts
// ---------------------------------------------------------------------------

describe('D1-323 provider alias routing health contracts', () => {
  const aliasRoutingMetadataKeys = [
    'codex_auto_agent_affinity_state_source',
    'codex_auto_agent_cooldown_state_source',
    'anthropic_auto_agent_affinity_state_source',
    'anthropic_auto_agent_cooldown_state_source',
    'codex_auto_agent_selected_provider',
    'codex_auto_agent_selected_model',
    'codex_auto_agent_selected_route_family',
    'anthropic_auto_agent_selected_provider',
    'anthropic_auto_agent_selected_model',
    'requested_model_alias',
    'model_alias_label',
    'codex_auto_agent_skipped_candidates',
    'anthropic_auto_agent_skipped_candidates',
  ] as const

  test('test_buildProviderAliasRoutingQuery_projects_safe_metadata_keys', () => {
    const query = buildProviderAliasRoutingQuery(new URLSearchParams())

    expect(query.metadata).toMatchObject({
      lookbackHours: 24,
      limit: 400,
      dataSource: 'recent_observed_session_history',
    })
    expect(query.values).toEqual([400, 24])
    expect(query.sql).toContain('FROM public.session_history sh')
    expect(query.sql).toContain('public.aawm_alias_routing_audit')
    expect(query.sql).not.toMatch(/metadata::text/i)

    for (const key of aliasRoutingMetadataKeys) {
      expect(query.sql).toContain(`'${key}'`)
    }

    expect(query.sql).not.toContain('raw_prompt')
    expect(query.sql).not.toContain('authorization')
    expect(query.sql).not.toContain('access_token')
    expect(query.sql).not.toContain('refresh_token')
    expect(query.sql).not.toContain('sanitized_snapshot')
    expect(query.sql).toContain('cooldown_state_source')
    expect(query.sql).toContain('alias_route_events')
  })

  test('test_normalizeProviderAliasRoutingReport_strips_blocked_candidate_fields', () => {
    const future = new Date(Date.now() + 60_000).toISOString()
    const report = normalizeProviderAliasRoutingReport(
      [
        {
          created_at: '2026-06-28T19:00:00.000Z',
          provider: 'openai',
          model: 'gpt-5',
          inbound_model_alias: 'aawm-code',
          metadata: {
            codex_auto_agent_alias: 'aawm-code',
            codex_auto_agent_affinity_state_source: 'durable_cache',
            codex_auto_agent_selected_provider: 'openai',
            codex_auto_agent_selected_model: 'gpt-5',
            codex_auto_agent_selected_route_family: 'codex_primary',
            codex_auto_agent_skipped_candidates: [
              {
                provider: 'openrouter',
                model: 'gpt-4',
                reason: 'cooldown',
                api_key: 'sk-should-not-appear',
                details: { prompt: 'secret' },
              },
            ],
          },
          alias_route_events: [
            {
              observed_at: '2026-06-28T19:00:00.000Z',
              alias_family: 'codex',
              provider: 'openrouter',
              model: 'gpt-4',
              cooldown_until: future,
              cooldown_state_source: 'memory',
              failure_class: 'rate_limited',
            },
          ],
        },
      ],
      { generatedAt: '2026-06-28T19:00:00.000Z' }
    )

    expect(report.data_source).toBe('recent_observed_session_history')
    expect(report.freshness_label).toContain('not live Redis')
    const serialized = JSON.stringify(report)
    expect(serialized).not.toContain('sk-should-not-appear')
    expect(serialized).not.toContain('secret')
    expect(
      report.entries.some(
        (entry: { state_kind?: string }) => entry.state_kind === 'affinity'
      )
    ).toBe(true)
    expect(
      report.entries.some(
        (entry: { state_kind?: string }) => entry.state_kind === 'cooldown'
      )
    ).toBe(true)
    expect(
      report.entries.find(
        (entry: { state_kind?: string; state_source?: string }) =>
          entry.state_kind === 'affinity'
      )?.state_source
    ).toBe('durable_cache')
  })
})

// ---------------------------------------------------------------------------
// D1-338 provider auth health contracts
// ---------------------------------------------------------------------------

describe('D1-338 provider auth health contracts', () => {
  test('test_buildProviderAuthHealthQuery_projects_safe_provider_auth_current_fields', () => {
    const query = buildProviderAuthHealthQuery(new URLSearchParams())

    expect(query.metadata).toMatchObject({
      limit: 200,
      dataSource: 'provider_auth_current',
    })
    expect(query.values).toEqual([200])
    // Shape/parse checks (F02); keep security redaction assertions.
    expect(query.sql).toMatch(/FROM\s+public\.provider_auth_current/i)
    expect(query.sql).toMatch(/\bauth_family\b/)
    expect(query.sql).toMatch(/left\s*\(\s*COALESCE\s*\(\s*auth_file_hash/i)
    expect(query.sql).not.toContain('refresh_token')
    expect(query.sql).not.toContain('access_token')
    expect(query.sql).not.toContain('metadata::text')
    expect(query.sql).not.toMatch(/\smetadata\s*\n/i)
  })

  test('test_normalizeProviderAuthHealthRow_short_hash_and_redaction', () => {
    const future = new Date(Date.now() + 120_000).toISOString()
    const row = normalizeProviderAuthHealthRow(
      {
        observed_at: '2026-06-28T19:00:00.000Z',
        environment: 'production',
        provider: 'xai',
        auth_family: 'grok_oidc',
        credential_scope: 'default',
        auth_file_hash: 'abcdef0123456789deadbeef',
        status: 'refreshed',
        attempted: true,
        refreshed: true,
        skipped: false,
        expires_at: future,
        last_success_at: '2026-06-28T19:00:00.000Z',
        source_task: 'grok_oidc_refresh',
        error_class: null,
        error_message:
          'Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig at /home/zepfu/.grok/auth.json',
        auth_file_source: '/home/zepfu/.grok/auth.json',
        metadata: {
          auth_file_source: 'auth_file',
          refresh_token: 'must-not-leak',
          auth_file: '/home/zepfu/.grok/auth.json',
        },
      },
      { nowMs: Date.parse('2026-06-28T19:00:00.000Z') }
    )

    expect(row.auth_file_hash_short).toBe('abcdef01')
    expect(row.auth_file_hash_short).not.toBe('abcdef0123456789deadbeef')
    expect(row.auth_health_state).toBe('refreshed')
    expect(row.auth_file_source).toBeNull()
    expect(row.error_message).toContain('[redacted')
    const serialized = JSON.stringify(row)
    expect(serialized).not.toContain('must-not-leak')
    expect(serialized).not.toContain('/home/zepfu')
  })

  test('test_classifyProviderAuthHealthState_skipped_expired_when_past_expiry', () => {
    const past = new Date(Date.now() - 60_000).toISOString()
    expect(
      classifyProviderAuthHealthState({
        status: 'skipped',
        skipped: true,
        expires_at: past,
      })
    ).toBe('skipped_expired')
    expect(
      classifyProviderAuthHealthState({
        status: 'skipped',
        skipped: true,
        expires_at: null,
      })
    ).toBe('skipped_expired')
  })

  test('test_normalizeProviderAuthHealthReport_failed_row', () => {
    const report = normalizeProviderAuthHealthReport([
      {
        observed_at: '2026-06-28T19:00:00.000Z',
        environment: 'production',
        provider: 'xai',
        auth_family: 'grok_oidc',
        status: 'failed',
        attempted: true,
        refreshed: false,
        skipped: false,
        error_class: 'refresh_error',
        error_message: 'token refresh failed',
      },
    ])
    expect(report.data_source).toBe('provider_auth_current')
    expect(report.entries[0]?.auth_health_state).toBe('failed')
  })
})

// ---------------------------------------------------------------------------
// D1-417 / D1-422 provider credit lifecycle contracts
// ---------------------------------------------------------------------------

describe('D1-417 / D1-422 provider credit lifecycle contracts', () => {
  test('test_buildProviderCreditLifecycleQuery_projects_safe_provider_credit_current_fields', () => {
    const query = buildProviderCreditLifecycleQuery(new URLSearchParams())

    expect(query.metadata).toMatchObject({
      limit: 500,
      dataSource: 'provider_credit_current',
    })
    expect(query.values).toEqual([500])
    expect(query.sql).toContain('FROM public.provider_credit_current')
    expect(query.sql).toContain("provider = 'openai'")
    expect(query.sql).toContain("credit_family = 'codex_rate_limit_reset'")
    expect(query.sql).toContain('AS account_hash_short')
    expect(query.sql).toContain("left(COALESCE(cr.account_hash, ''), 8)")
    expect(query.sql).not.toMatch(/\n\s*account_hash,\s*\n/)
    expect(query.sql).not.toMatch(
      /\n\s*account_hash_short,\s*\n[\s\S]*\n\s*account_hash,\s*\n/
    )
    expect(query.sql).toContain('credit_identity')
    expect(query.sql).toContain('operator_annotation')
    expect(query.sql).toContain('source_url')
    expect(query.sql).not.toContain('raw_provider_fields')
    expect(query.sql).not.toContain('evidence')
    expect(query.sql).not.toContain('SELECT *')
    assertNoShorthandMetadataProjection(query.sql)
    expect(query.sql).toContain('WITH filtered_credit_rows AS')
    expect(query.sql).toContain('FROM public.provider_credit_current cr')
    expect(query.sql).toContain('FROM public.provider_credit_current detail')
    expect(query.sql).toContain('NOT EXISTS')
    expect(query.sql).toContain('NULLIF(BTRIM(COALESCE(detail.credit_identity')
    expect(query.sql).toMatch(/LIMIT \$1;/)
    expect(query.sql).not.toMatch(
      /FROM filtered_credit_rows[\s\S]*LIMIT[\s\S]*NOT EXISTS/
    )
  })

  test('test_filterLegacyProviderCreditAggregateRows_keeps_aggregate_when_no_detail_and_drops_when_multiple_detail', () => {
    const rows = [
      {
        environment: 'staging',
        provider: 'openai',
        account_hash: 'aaaaaaaa',
        credit_family: 'codex_rate_limit_reset',
        source: 'legacy',
        credit_identity: '',
        status: 'available',
        available_count: 5,
      },
      {
        environment: 'production',
        provider: 'openai',
        account_hash: 'bbbbbbbb',
        credit_family: 'codex_rate_limit_reset',
        source: 'x.com',
        credit_identity: 'credit-a',
        status: 'available',
        available_count: 1,
      },
      {
        environment: 'production',
        provider: 'openai',
        account_hash: 'bbbbbbbb',
        credit_family: 'codex_rate_limit_reset',
        source: 'x.com',
        credit_identity: 'credit-b',
        status: 'used',
        available_count: 0,
      },
      {
        environment: 'production',
        provider: 'openai',
        account_hash: 'bbbbbbbb',
        credit_family: 'codex_rate_limit_reset',
        source: 'x.com',
        credit_identity: '',
        status: 'available',
        available_count: 99,
      },
    ]
    const filtered = filterLegacyProviderCreditAggregateRows(rows)
    expect(
      filtered.map(
        (r: { credit_identity?: string | null }) => r.credit_identity ?? ''
      )
    ).toEqual(['', 'credit-a', 'credit-b'])
  })

  test('test_filterLegacyProviderCreditAggregateRows_drops_empty_identity_when_detail_exists', () => {
    const rows = [
      {
        environment: 'production',
        provider: 'openai',
        account_hash: '8e928548abcd',
        credit_family: 'codex_rate_limit_reset',
        source: 'x.com',
        credit_identity: 'credit-a',
        status: 'available',
        available_count: 1,
      },
      {
        environment: 'production',
        provider: 'openai',
        account_hash: '8e928548abcd',
        credit_family: 'codex_rate_limit_reset',
        source: 'x.com',
        credit_identity: '',
        status: 'available',
        available_count: 2,
      },
    ]
    const filtered = filterLegacyProviderCreditAggregateRows(rows)
    expect(filtered).toHaveLength(1)
    expect(filtered[0]?.credit_identity).toBe('credit-a')
  })

  test('test_buildProviderCreditLifecycleSummaries_counts_available_used_expired', () => {
    const entries = [
      {
        environment: 'production',
        provider: 'openai',
        credit_family: 'codex_rate_limit_reset',
        status: 'available',
        available_count: 1,
      },
      {
        environment: 'production',
        provider: 'openai',
        credit_family: 'codex_rate_limit_reset',
        status: 'available',
        available_count: 1,
      },
      {
        environment: 'production',
        provider: 'openai',
        credit_family: 'codex_rate_limit_reset',
        status: 'used',
        available_count: 0,
      },
      {
        environment: 'production',
        provider: 'openai',
        credit_family: 'codex_rate_limit_reset',
        status: 'expired',
        available_count: 0,
      },
    ]
    const summaries = buildProviderCreditLifecycleSummaries(entries)
    expect(summaries[0]).toMatchObject({
      provider: 'openai',
      credit_family: 'codex_rate_limit_reset',
      available_count: 2,
      used_count: 1,
      expired_count: 1,
      total_count: 4,
    })
  })

  test('test_normalizeProviderCreditLifecycleRow_redacts_url_and_operator', () => {
    const row = normalizeProviderCreditLifecycleRow({
      observed_at: '2026-06-28T20:00:00.000Z',
      environment: 'production',
      provider: 'openai',
      account_hash: '8e928548deadbeef',
      credit_family: 'codex_rate_limit_reset',
      credit_type: 'reset',
      available_count: 1,
      expires_at: '2026-06-29T20:00:00.000Z',
      source: 'x.com',
      credit_identity: 'codex-credit-1',
      granted_at: '2026-06-28T19:00:00.000Z',
      status: 'available',
      operator_annotation:
        'token=sk-secret-sentinel-should-not-render path=/home/zepfu/.openai',
      source_url: 'https://user:pass@x.com/status/123?utm=1#frag',
    })

    expect(row.account_hash_short).toBe('8e928548')
    expect(row.account_hash_short).not.toBe('8e928548deadbeef')
    expect(row.status).toBe('available')
    expect(row.source_url).toBe('https://x.com/status/123')
    expect(row.operator_annotation).toContain('[redacted')
    const serialized = JSON.stringify(row)
    expect(serialized).not.toContain('sk-secret-sentinel')
    expect(serialized).not.toContain('/home/zepfu')
    expect(serialized).not.toContain('raw_provider_fields')
    expect(serialized).not.toContain('evidence')
  })

  test('test_normalizeProviderCreditLifecycleReport_preserves_used_vs_expired', () => {
    const report = normalizeProviderCreditLifecycleReport([
      {
        observed_at: '2026-06-28T20:00:00.000Z',
        environment: 'production',
        provider: 'openai',
        account_hash: '8e928548',
        credit_family: 'codex_rate_limit_reset',
        credit_identity: 'used-1',
        status: 'used',
        available_count: 0,
        redeemed_at: '2026-06-28T18:00:00.000Z',
      },
      {
        observed_at: '2026-06-28T20:00:00.000Z',
        environment: 'production',
        provider: 'openai',
        account_hash: '8e928548',
        credit_family: 'codex_rate_limit_reset',
        credit_identity: 'expired-1',
        status: 'expired',
        available_count: 0,
        expires_at: '2026-06-27T20:00:00.000Z',
      },
    ])
    expect(report.data_source).toBe('provider_credit_current')
    expect(
      report.entries.map((entry: { status?: string }) => entry.status)
    ).toEqual(['used', 'expired'])
    expect(report.summaries[0]?.used_count).toBe(1)
    expect(report.summaries[0]?.expired_count).toBe(1)
  })
})

// D1-437 usage row serialization and cache scope
describe('D1-437 usage row serialization', () => {
  test('test_shouldSuppressCacheRefreshFailureDuringShutdown_false_before_shutdown', () => {
    const error = new Error('Cannot use a pool after calling end on the pool')
    expect(shouldSuppressCacheRefreshFailureDuringShutdown(error, false)).toBe(
      false
    )
  })

  test('test_shouldSuppressCacheRefreshFailureDuringShutdown_true_during_shutdown', () => {
    const error = new Error('Cannot use a pool after calling end on the pool')
    expect(shouldSuppressCacheRefreshFailureDuringShutdown(error, true)).toBe(
      true
    )
  })

  test('test_shouldSuppressCacheRefreshFailureDuringShutdown_false_for_other_errors_during_shutdown', () => {
    const error = new Error('unexpected database failure')
    expect(shouldSuppressCacheRefreshFailureDuringShutdown(error, true)).toBe(
      false
    )
  })

  test('test_compactUsageRow_omits_null_undefined_and_empty_string_fields', () => {
    const row = {
      provider: 'openai',
      model: 'gpt-4',
      traces: 12,
      cache_miss_summary: null,
      cache_attempted_summary: undefined,
      reasoning_tokens_sources: '',
      usd_cost: 1.5,
    }
    expect(compactUsageRow(row)).toEqual({
      provider: 'openai',
      model: 'gpt-4',
      traces: 12,
      usd_cost: 1.5,
    })
  })

  test('test_shouldIncludeEmptyUsageRowFields_honors_truthy_query_param', () => {
    expect(
      shouldIncludeEmptyUsageRowFields(
        new URLSearchParams({ include_empty_row_fields: '1' })
      )
    ).toBe(true)
    expect(
      shouldIncludeEmptyUsageRowFields(
        new URLSearchParams({ include_empty_row_fields: 'true' })
      )
    ).toBe(true)
    expect(
      shouldIncludeEmptyUsageRowFields(
        new URLSearchParams({ include_empty_row_fields: 'yes' })
      )
    ).toBe(true)
    expect(shouldIncludeEmptyUsageRowFields(new URLSearchParams())).toBe(false)
  })

  test('test_buildUsageReportRowSerializationMetadata_defaults_to_compact_rows', () => {
    expect(
      buildUsageReportRowSerializationMetadata(new URLSearchParams())
    ).toEqual({
      compactRows: true,
      rowNullFieldsOmitted: true,
      includeEmptyRowFields: false,
    })
  })

  test('test_buildUsageReportRowSerializationMetadata_opt_in_full_rows', () => {
    expect(
      buildUsageReportRowSerializationMetadata(
        new URLSearchParams({ include_empty_row_fields: 'yes' })
      )
    ).toEqual({
      compactRows: false,
      rowNullFieldsOmitted: false,
      includeEmptyRowFields: true,
    })
  })

  test('test_usage_report_cache_scope_is_versioned_usage_v2', () => {
    expect(USAGE_REPORT_CACHE_SCOPE).toBe('usage-v2')
  })
})

// ---------------------------------------------------------------------------
// D1-489: Alibaba Token Plan quota support
// ---------------------------------------------------------------------------
describe('D1-489 alibaba_token_plan quota support', () => {
  test('test_buildQuotaQuery_includes_alibaba_observations_cte_from_rate_limit_observations', () => {
    const query = buildQuotaQuery()
    expect(query.sql).toContain('alibaba_observations AS')
    expect(query.sql).toContain("o.provider = 'alibaba_token_plan'")
    expect(query.sql).toContain('public.rate_limit_observations o')
  })

  test('test_buildQuotaQuery_maps_alibaba_5h_to_short_and_7d_to_weekly', () => {
    const query = buildQuotaQuery()
    expect(query.sql).toContain("WHEN o.quota_period = '5h' THEN 'short'")
    expect(query.sql).toContain("WHEN o.quota_period = '7d' THEN 'weekly'")
  })

  test('test_buildQuotaQuery_union_columns_keep_identity_text_before_bigint_rank', () => {
    const query = buildQuotaQuery()
    const compact = compactWhitespace(query.sql)

    expect(compact).toContain(
      'weekly.active, NULL::text AS account_hash, NULL::text AS source, NULL::text AS quota_period, 1::bigint AS quota_rank'
    )
    expect(compact).toContain(
      'short.active, NULL::text AS account_hash, NULL::text AS source, NULL::text AS quota_period, 1::bigint AS quota_rank'
    )
    expect(compact).toContain(
      "END AS active, o.account_hash, NULLIF(TRIM(BOTH FROM COALESCE(o.source, '')), '') AS source, o.quota_period, 1::bigint AS quota_rank"
    )
  })

  test('test_buildQuotaQuery_partitions_alibaba_by_provider_quota_key_period_type_source_account', () => {
    const query = buildQuotaQuery()
    const compact = compactWhitespace(query.sql)
    // DISTINCT ON must include all identity columns
    expect(compact).toContain(
      "DISTINCT ON ( o.provider, o.quota_key, o.quota_period, o.quota_type, COALESCE(o.source, ''), COALESCE(o.account_hash, '') )"
    )
  })

  test('test_buildQuotaQuery_never_exposes_full_account_hash', () => {
    const query = buildQuotaQuery()
    expect(query.sql).toContain(
      "NULLIF(left(md5(COALESCE(s.account_hash, '')), 12), left(md5(''), 12)) AS account_ref"
    )
    // The final SELECT must not project raw account_hash
    const finalSelect = query.sql.slice(query.sql.lastIndexOf('SELECT'))
    expect(finalSelect).not.toMatch(/AS\s+account_hash\b/)
  })

  test('test_buildQuotaQuery_groups_by_account_hash_to_prevent_collapse', () => {
    const query = buildQuotaQuery()
    expect(query.sql).toContain(
      "GROUP BY s.provider, s.model, s.source, COALESCE(s.account_hash, '')"
    )
  })

  test('test_buildQuotaQuery_billing_join_matches_account_hash_for_alibaba', () => {
    const query = buildQuotaQuery()
    expect(query.sql).toContain(
      'billing.account_hash IS NOT DISTINCT FROM s.account_hash'
    )
  })

  test('test_buildQuotaQuery_projects_quota_period_per_lane', () => {
    const query = buildQuotaQuery()
    const lanes = [
      'weekly',
      'short',
      'special',
      'short_special',
      'monthly',
      'wtus',
      'weekly_overage_included',
    ]
    for (const lane of lanes) {
      expect(query.sql).toContain(`AS ${lane}_quota_period`)
    }
  })

  test('test_buildQuotaQuery_legacy_providers_have_null_account_hash', () => {
    const query = buildQuotaQuery()
    // The normalized CTE for rate_limit_intervals sets NULL::text AS account_hash
    expect(query.sql).toContain('NULL::text AS account_hash')
  })

  test('test_buildQuotaQuery_derives_interval_from_expected_reset_and_period', () => {
    const query = buildQuotaQuery()
    // interval_start derived from expected_reset_at minus period, not billing_period_start_at
    expect(query.sql).toContain(
      "WHEN o.quota_period = '5h' THEN INTERVAL '5 hours'"
    )
    expect(query.sql).toContain(
      "WHEN o.quota_period = '7d' THEN INTERVAL '7 days'"
    )
    // Must NOT use billing_period_start_at for interval_start in alibaba CTE
    const alibabaCte = query.sql.slice(
      query.sql.indexOf('alibaba_observations AS'),
      query.sql.indexOf('selected_with_fallbacks AS')
    )
    expect(alibabaCte).not.toContain(
      'billing_period_start_at AS interval_start'
    )
  })

  test('test_normalizeQuotaRow_includes_account_ref_and_quota_period', () => {
    const row: Record<string, unknown> = {
      provider: 'alibaba_token_plan',
      model: null,
      account_ref: 'a1b2c3d4',
      short_quota_key: 'alibaba_token_plan_5h:credits',
      short_quota_period: '5h',
      short_source: 'alibaba_token_plan_usage',
      short_client: 'codex',
      short_quota_unit: 'Credits',
      short_quota_limit: null,
      short_quota_used: null,
      short_quota_remaining: null,
      short_billing_observed_at: '2026-07-20T10:00:00.000Z',
      short_billing_period_start_at: null,
      short_billing_period_end_at: null,
      short_raw_provider_fields: {},
      short_evidence: {},
      short_remaining_pct: 82.5,
      short_reset_at: '2026-07-20T15:00:00.000Z',
      short_interval_start: '2026-07-20T10:00:00.000Z',
      short_interval_end: '2026-07-20T15:00:00.000Z',
      short_active: 1,
      weekly_quota_key: 'alibaba_token_plan_7d:credits',
      weekly_quota_period: '7d',
      weekly_source: 'alibaba_token_plan_usage',
      weekly_client: 'codex',
      weekly_quota_unit: 'Credits',
      weekly_quota_limit: 1000,
      weekly_quota_used: 250,
      weekly_quota_remaining: 750,
      weekly_billing_observed_at: '2026-07-20T10:00:00.000Z',
      weekly_billing_period_start_at: '2026-07-14T00:00:00.000Z',
      weekly_billing_period_end_at: '2026-07-21T00:00:00.000Z',
      weekly_raw_provider_fields: {},
      weekly_evidence: {},
      weekly_remaining_pct: 75,
      weekly_reset_at: '2026-07-21T00:00:00.000Z',
      weekly_interval_start: '2026-07-14T00:00:00.000Z',
      weekly_interval_end: '2026-07-21T00:00:00.000Z',
      weekly_active: 1,
    }

    const normalized = normalizeQuotaRowForTest(row)
    const shortBilling = requireQuotaBillingDetail(normalized, 'short')
    const weeklyBilling = requireQuotaBillingDetail(normalized, 'weekly')

    expect(normalized.provider).toBe('alibaba_token_plan')
    expect(normalized.account_ref).toBe('a1b2c3d4')
    expect(shortBilling).toEqual({
      quota_key: 'alibaba_token_plan_5h:credits',
      quota_period: '5h',
      source: 'alibaba_token_plan_usage',
      client: 'codex',
      quota_unit: 'Credits',
      quota_limit: null,
      quota_used: null,
      quota_remaining: null,
      billing_observed_at: '2026-07-20T10:00:00.000Z',
      billing_period_start_at: null,
      billing_period_end_at: null,
      raw_provider_fields: {},
      evidence: {},
    })
    expect(weeklyBilling).toEqual({
      quota_key: 'alibaba_token_plan_7d:credits',
      quota_period: '7d',
      source: 'alibaba_token_plan_usage',
      client: 'codex',
      quota_unit: 'Credits',
      quota_limit: 1000,
      quota_used: 250,
      quota_remaining: 750,
      billing_observed_at: '2026-07-20T10:00:00.000Z',
      billing_period_start_at: '2026-07-14T00:00:00.000Z',
      billing_period_end_at: '2026-07-21T00:00:00.000Z',
      raw_provider_fields: {},
      evidence: {},
    })
    // Null absolutes must remain null, never zero
    expect(shortBilling.quota_limit).toBeNull()
    expect(shortBilling.quota_used).toBeNull()
    expect(shortBilling.quota_remaining).toBeNull()
    // Lane fields populated
    expect(normalized.short_remaining_pct).toBe(82.5)
    expect(normalized.short_active).toBe(true)
    expect(normalized.weekly_remaining_pct).toBe(75)
    expect(normalized.weekly_active).toBe(true)
  })

  test('test_normalizeQuotaRow_legacy_provider_has_null_account_ref', () => {
    const row: Record<string, unknown> = {
      provider: 'anthropic',
      model: null,
      account_ref: null,
      weekly_quota_key: 'anthropic_unified_7d:7d',
      weekly_source: 'anthropic_api',
      weekly_client: 'codex',
      weekly_quota_unit: null,
      weekly_quota_limit: 500,
      weekly_quota_used: 100,
      weekly_quota_remaining: 400,
      weekly_billing_observed_at: '2026-07-20T10:00:00.000Z',
      weekly_billing_period_start_at: null,
      weekly_billing_period_end_at: null,
      weekly_raw_provider_fields: {},
      weekly_evidence: {},
    }

    const normalized = normalizeQuotaRowForTest(row)
    const weeklyBilling = requireQuotaBillingDetail(normalized, 'weekly')
    expect(normalized.provider).toBe('anthropic')
    expect(normalized.account_ref).toBeNull()
    expect(weeklyBilling.quota_key).toBe('anthropic_unified_7d:7d')
    // quota_period is null for legacy providers that don't supply it
    expect(weeklyBilling.quota_period).toBeNull()
  })

  test('test_normalizeQuotaRow_does_not_expose_full_account_hash', () => {
    const row: Record<string, unknown> = {
      provider: 'alibaba_token_plan',
      model: null,
      account_ref: 'a1b2c3d4',
      account_hash: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6',
    }

    const normalized = normalizeQuotaRowForTest(row)
    expect(normalized.account_ref).toBe('a1b2c3d4')
    expect(normalized).not.toHaveProperty('account_hash')
  })

  test('test_buildQuotaQuery_sql_is_parsable_with_alibaba_cte', async () => {
    const query = buildQuotaQuery()
    await expectParsableSQL(query.sql)
  })

  // --- Velocity query ---

  test('test_buildQuotaVelocityQuery_includes_alibaba_observations_union', () => {
    const query = buildQuotaVelocityQuery()
    expect(query.sql).toContain("o.provider = 'alibaba_token_plan'")
    expect(query.sql).toContain("WHEN o.quota_period = '5h' THEN 'short'")
    expect(query.sql).toContain("WHEN o.quota_period = '7d' THEN 'weekly'")
  })

  test('test_buildQuotaVelocityQuery_partitions_by_account_hash', () => {
    const query = buildQuotaVelocityQuery()
    expect(query.sql).toContain("COALESCE(account_hash, '')")
    expect(query.sql).toContain('NULL::text AS account_hash')
  })

  test('test_buildQuotaVelocityQuery_union_columns_keep_identity_text_before_rank', () => {
    const query = buildQuotaVelocityQuery()
    const compact = compactWhitespace(query.sql)

    expect(compact).toContain(
      'weekly.active, NULL::text AS account_hash, NULL::text AS source, NULL::text AS quota_period, weekly.quota_rank'
    )
    expect(compact).toContain(
      'short.active, NULL::text AS account_hash, NULL::text AS source, NULL::text AS quota_period, short.quota_rank'
    )
  })

  test('test_buildQuotaVelocityQuery_does_not_expose_full_account_hash', () => {
    const query = buildQuotaVelocityQuery()
    const finalSelect = query.sql.slice(query.sql.lastIndexOf('SELECT'))
    expect(finalSelect).not.toMatch(/AS\s+account_hash\b/)
  })

  test('test_buildQuotaVelocityQuery_sql_is_parsable', async () => {
    const query = buildQuotaVelocityQuery()
    await expectParsableSQL(query.sql)
  })

  // --- History query ---

  test('test_buildQuotaHistoryQuery_includes_alibaba_observations_union', () => {
    const query = buildQuotaHistoryQuery(new URLSearchParams())
    expect(query.sql).toContain("o.provider = 'alibaba_token_plan'")
    expect(query.sql).toContain("WHEN o.quota_period = '5h' THEN 'short'")
    expect(query.sql).toContain("WHEN o.quota_period = '7d' THEN 'weekly'")
  })

  test('test_buildQuotaHistoryQuery_partitions_bounded_normalized_by_account_hash', () => {
    const query = buildQuotaHistoryQuery(new URLSearchParams())
    expect(query.sql).toContain("COALESCE(n.account_hash, '')")
  })

  test('test_buildQuotaHistoryQuery_observation_join_guards_account_hash', () => {
    const query = buildQuotaHistoryQuery(new URLSearchParams())
    expect(query.sql).toContain(
      'n.account_hash IS NULL OR o.account_hash IS NOT DISTINCT FROM n.account_hash'
    )
  })

  test('test_buildQuotaHistoryQuery_scopes_alibaba_distinct_order_to_union_branch', () => {
    const query = buildQuotaHistoryQuery(new URLSearchParams())
    expect(compactWhitespace(query.sql)).toContain(
      "UNION ALL ( SELECT DISTINCT ON ( o.provider, o.quota_key, o.quota_period, o.quota_type, COALESCE(o.source, ''), COALESCE(o.account_hash, ''), o.expected_reset_at )"
    )
  })

  test('test_buildQuotaHistoryQuery_sql_is_parsable', async () => {
    const query = buildQuotaHistoryQuery(new URLSearchParams())
    await expectParsableSQL(query.sql)
  })

  // --- History fallback query ---

  test('test_buildQuotaHistoryFallbackQuery_includes_alibaba_observations_union', () => {
    const query = buildQuotaHistoryFallbackQuery(new URLSearchParams())
    expect(query.sql).toContain("o.provider = 'alibaba_token_plan'")
    expect(query.sql).toContain("WHEN o.quota_period = '5h' THEN 'short'")
    expect(query.sql).toContain("WHEN o.quota_period = '7d' THEN 'weekly'")
    expect(query.sql).toContain('NULL::text AS account_hash')
  })

  test('test_buildQuotaHistoryFallbackQuery_scopes_alibaba_distinct_order_to_union_branch', () => {
    const query = buildQuotaHistoryFallbackQuery(new URLSearchParams())
    expect(compactWhitespace(query.sql)).toContain(
      "UNION ALL ( SELECT DISTINCT ON ( o.provider, o.quota_key, o.quota_period, o.quota_type, COALESCE(o.source, ''), COALESCE(o.account_hash, ''), o.expected_reset_at )"
    )
  })

  test('D1-499_buildQuotaHistoryFallbackQuery_aligns_normalized_union_column_types', async () => {
    const query = buildQuotaHistoryFallbackQuery(new URLSearchParams())
    const parsed = await parseSQL(query.sql)
    const normalizedQuery = findParsedCteQuery(parsed, 'normalized')
    const targetLists = parsedUnionTargetLists(normalizedQuery)

    expect(targetLists.length).toBeGreaterThan(0)
    for (const targetList of targetLists) {
      expect(targetList).toHaveLength(20)
      expect(targetList.slice(10, 14).map(parsedTargetName)).toEqual([
        'expected_reset_at',
        'remaining_pct',
        'interval_start',
        'interval_hours',
      ])
    }
  })

  test('test_buildQuotaHistoryFallbackQuery_sql_is_parsable', async () => {
    const query = buildQuotaHistoryFallbackQuery(new URLSearchParams())
    await expectParsableSQL(query.sql)
  })

  // --- Range history query ---

  test('test_buildQuotaRangeHistoryQuery_includes_alibaba_observations_union', () => {
    const query = buildQuotaRangeHistoryQuery(
      new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
    )
    expect(query.sql).toContain("o.provider = 'alibaba_token_plan'")
    expect(query.sql).toContain("WHEN o.quota_period = '5h' THEN 'short'")
    expect(query.sql).toContain("WHEN o.quota_period = '7d' THEN 'weekly'")
  })

  test('test_buildQuotaRangeHistoryQuery_derives_interval_from_period_not_billing', () => {
    const query = buildQuotaRangeHistoryQuery(
      new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
    )
    expect(query.sql).toContain(
      "WHEN o.quota_period = '5h' THEN INTERVAL '5 hours'"
    )
    expect(query.sql).toContain(
      "WHEN o.quota_period = '7d' THEN INTERVAL '7 days'"
    )
  })

  test('test_buildQuotaRangeHistoryQuery_distinct_identity_matches_leading_order_by', () => {
    const query = buildQuotaRangeHistoryQuery(
      new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
    )
    const compact = compactWhitespace(query.sql)
    const identity =
      "n.raw_provider, n.normalized_quota_key, n.quota_period, COALESCE(n.source, ''), COALESCE(n.account_hash, ''), n.expected_reset_at"

    expect(compact).toContain(`SELECT DISTINCT ON ( ${identity} )`)
    expect(compact).toContain(`ORDER BY ${identity}, o.observed_at DESC`)
    expect(compact).toContain('n.source AS selected_source')
    expect(compact).toContain(
      'n.account_hash, n.expected_reset_at, NULLIF(TRIM(BOTH FROM COALESCE(o.source'
    )
    expect(compact).toContain(
      'o.observed_at, o.quota_limit, o.quota_used, o.quota_remaining'
    )
  })

  test('test_buildQuotaRangeHistoryQuery_sql_is_parsable', async () => {
    const query = buildQuotaRangeHistoryQuery(
      new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
    )
    await expectParsableSQL(query.sql)
  })

  // --- Range history fallback query ---

  test('test_buildQuotaRangeHistoryFallbackQuery_includes_alibaba_observations_union', () => {
    const query = buildQuotaRangeHistoryFallbackQuery(
      new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
    )
    expect(query.sql).toContain("o.provider = 'alibaba_token_plan'")
    expect(query.sql).toContain("WHEN o.quota_period = '5h' THEN 'short'")
    expect(query.sql).toContain("WHEN o.quota_period = '7d' THEN 'weekly'")
  })

  test('test_buildQuotaRangeHistoryFallbackQuery_sql_is_parsable', async () => {
    const query = buildQuotaRangeHistoryFallbackQuery(
      new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
    )
    await expectParsableSQL(query.sql)
  })

  // --- 5h/7d lane separation ---

  test('test_alibaba_5h_and_7d_map_to_distinct_lanes_across_all_queries', () => {
    const queries = [
      buildQuotaQuery(),
      buildQuotaVelocityQuery(),
      buildQuotaHistoryQuery(new URLSearchParams()),
      buildQuotaHistoryFallbackQuery(new URLSearchParams()),
      buildQuotaRangeHistoryQuery(
        new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
      ),
      buildQuotaRangeHistoryFallbackQuery(
        new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
      ),
    ]
    for (const query of queries) {
      // Both period mappings must be present
      expect(query.sql).toContain("WHEN o.quota_period = '5h' THEN 'short'")
      expect(query.sql).toContain("WHEN o.quota_period = '7d' THEN 'weekly'")
      // Provider filter must be exact
      expect(query.sql).toContain("o.provider = 'alibaba_token_plan'")
    }
  })

  test('test_alibaba_velocity_attachment_executes_with_separate_accounts_windows_and_sources', () => {
    const quotaRows = [
      {
        provider: 'alibaba_token_plan',
        model: null,
        account_identity: 'account-identity-a',
        account_ref: 'account-ref-a',
        short_quota_key: 'alibaba_token_plan_5h:credits',
        short_quota_period: '5h',
        short_source: 'alibaba_token_plan_usage',
        short_quota_unit: 'Credits',
        short_quota_limit: null,
        short_quota_used: null,
        short_quota_remaining: null,
        weekly_quota_key: 'alibaba_token_plan_7d:credits',
        weekly_quota_period: '7d',
        weekly_source: 'alibaba_token_plan_usage',
        weekly_quota_unit: 'Credits',
        weekly_quota_limit: null,
        weekly_quota_used: null,
        weekly_quota_remaining: null,
      },
      {
        provider: 'alibaba_token_plan',
        model: null,
        account_identity: 'account-identity-b',
        account_ref: 'account-ref-b',
        short_quota_key: 'alibaba_token_plan_5h:credits',
        short_quota_period: '5h',
        short_source: 'alibaba_token_plan_usage',
        short_quota_unit: 'Credits',
        short_quota_limit: null,
        short_quota_used: null,
        short_quota_remaining: null,
        weekly_quota_key: 'alibaba_token_plan_7d:credits',
        weekly_quota_period: '7d',
        weekly_source: 'alibaba_token_plan_usage',
        weekly_quota_unit: 'Credits',
        weekly_quota_limit: null,
        weekly_quota_used: null,
        weekly_quota_remaining: null,
      },
      {
        provider: 'alibaba_token_plan',
        model: null,
        account_identity: 'account-identity-a',
        account_ref: 'account-ref-a',
        short_quota_key: 'alibaba_token_plan_5h:credits',
        short_quota_period: '5h',
        short_source: 'alternate-source',
        short_quota_unit: 'Credits',
        short_quota_limit: null,
        short_quota_used: null,
        short_quota_remaining: null,
      },
    ]
    const velocityRows = [
      {
        provider: 'alibaba_token_plan',
        model: null,
        quota_type: 'short',
        quota_key: 'alibaba_token_plan_5h:credits',
        quota_period: '5h',
        source: 'alibaba_token_plan_usage',
        account_identity: 'account-identity-a',
        velocity_sample_count: 11,
        velocity_segments: [true],
        velocity_scores: [101],
      },
      {
        provider: 'alibaba_token_plan',
        model: null,
        quota_type: 'weekly',
        quota_key: 'alibaba_token_plan_7d:credits',
        quota_period: '7d',
        source: 'alibaba_token_plan_usage',
        account_identity: 'account-identity-a',
        velocity_sample_count: 12,
        velocity_segments: [false],
        velocity_scores: [102],
      },
      {
        provider: 'alibaba_token_plan',
        model: null,
        quota_type: 'short',
        quota_key: 'alibaba_token_plan_5h:credits',
        quota_period: '5h',
        source: 'alibaba_token_plan_usage',
        account_identity: 'account-identity-b',
        velocity_sample_count: 21,
        velocity_segments: [true],
        velocity_scores: [201],
      },
      {
        provider: 'alibaba_token_plan',
        model: null,
        quota_type: 'weekly',
        quota_key: 'alibaba_token_plan_7d:credits',
        quota_period: '7d',
        source: 'alibaba_token_plan_usage',
        account_identity: 'account-identity-b',
        velocity_sample_count: 22,
        velocity_segments: [false],
        velocity_scores: [202],
      },
      {
        provider: 'alibaba_token_plan',
        model: null,
        quota_type: 'short',
        quota_key: 'alibaba_token_plan_5h:credits',
        quota_period: '5h',
        source: 'alternate-source',
        account_identity: 'account-identity-a',
        velocity_sample_count: 31,
        velocity_segments: [true],
        velocity_scores: [301],
      },
    ]

    const velocityByLane = buildQuotaVelocityRowsByLane(velocityRows)
    const normalizedRows = quotaRows.map((row) =>
      normalizeQuotaRowForTest(attachQuotaVelocityRows(row, velocityByLane))
    )

    expect(normalizedRows).toHaveLength(3)
    expect(normalizedRows[0].short_velocity_sample_count).toBe(11)
    expect(normalizedRows[0].weekly_velocity_sample_count).toBe(12)
    expect(normalizedRows[1].short_velocity_sample_count).toBe(21)
    expect(normalizedRows[1].weekly_velocity_sample_count).toBe(22)
    expect(normalizedRows[2].short_velocity_sample_count).toBe(31)
    expect(
      requireQuotaBillingDetail(normalizedRows[0], 'short').quota_limit
    ).toBeNull()
    expect(
      requireQuotaBillingDetail(normalizedRows[1], 'weekly').quota_remaining
    ).toBeNull()
    expect(normalizedRows[0]).not.toHaveProperty('account_identity')
    expect(normalizedRows[0]).not.toHaveProperty('account_hash')
  })

  test('test_alibaba_history_normalization_executes_without_account_or_window_collapse', () => {
    const rows = [
      {
        provider: 'alibaba_token_plan',
        model: null,
        quota_type: 'short',
        quota_key: 'alibaba_token_plan_5h:credits',
        quota_period: '5h',
        source: 'alibaba_token_plan_usage',
        quota_unit: 'Credits',
        account_ref: 'account-ref-a',
        expected_reset_at: '2026-07-25T12:00:00.000Z',
        observed_at: '2026-07-25T10:00:00.000Z',
        quota_limit: null,
        quota_used: null,
        quota_remaining: null,
      },
      {
        provider: 'alibaba_token_plan',
        model: null,
        quota_type: 'weekly',
        quota_key: 'alibaba_token_plan_7d:credits',
        quota_period: '7d',
        source: 'alibaba_token_plan_usage',
        quota_unit: 'Credits',
        account_ref: 'account-ref-a',
        expected_reset_at: '2026-08-01T00:00:00.000Z',
        observed_at: '2026-07-25T10:00:00.000Z',
        quota_limit: null,
        quota_used: null,
        quota_remaining: null,
      },
      {
        provider: 'alibaba_token_plan',
        model: null,
        quota_type: 'short',
        quota_key: 'alibaba_token_plan_5h:credits',
        quota_period: '5h',
        source: 'alibaba_token_plan_usage',
        quota_unit: 'Credits',
        account_ref: 'account-ref-b',
        expected_reset_at: '2026-07-25T12:00:00.000Z',
        observed_at: '2026-07-25T10:01:00.000Z',
        quota_limit: null,
        quota_used: null,
        quota_remaining: null,
      },
    ]

    const normalized = rows.map(normalizeQuotaHistoryRow)

    expect(normalized).toHaveLength(3)
    expect(
      normalized.map((row) => [
        row.account_ref,
        row.quota_key,
        row.quota_period,
        row.source,
      ])
    ).toEqual([
      [
        'account-ref-a',
        'alibaba_token_plan_5h:credits',
        '5h',
        'alibaba_token_plan_usage',
      ],
      [
        'account-ref-a',
        'alibaba_token_plan_7d:credits',
        '7d',
        'alibaba_token_plan_usage',
      ],
      [
        'account-ref-b',
        'alibaba_token_plan_5h:credits',
        '5h',
        'alibaba_token_plan_usage',
      ],
    ])
    expect(normalized.every((row) => row.quota_unit === 'Credits')).toBe(true)
    expect(normalized.every((row) => row.quota_limit === null)).toBe(true)
    expect(normalized.every((row) => row.quota_used === null)).toBe(true)
    expect(normalized.every((row) => row.quota_remaining === null)).toBe(true)
    expect(normalized.every((row) => !('account_hash' in row))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// D1-507: Alibaba Token Plan monthly quota
// ---------------------------------------------------------------------------
describe('D1-507 alibaba_token_plan monthly quota', () => {
  const MONTHLY_KEY = 'alibaba_token_plan_monthly:credits'
  const MONTHLY_PREDICATE = `(o.quota_key = '${MONTHLY_KEY}' AND o.quota_period = 'monthly')`

  function quotaQueries() {
    const range = new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
    return [
      {
        name: 'current',
        query: buildQuotaQuery(),
        projectsAbsolutes: false,
        latestObservation: true,
      },
      {
        name: 'velocity',
        query: buildQuotaVelocityQuery(),
        projectsAbsolutes: false,
        latestObservation: false,
      },
      {
        name: 'history',
        query: buildQuotaHistoryQuery(new URLSearchParams()),
        projectsAbsolutes: true,
        latestObservation: true,
      },
      {
        name: 'history-fallback',
        query: buildQuotaHistoryFallbackQuery(new URLSearchParams()),
        projectsAbsolutes: true,
        latestObservation: true,
      },
      {
        name: 'range',
        query: buildQuotaRangeHistoryQuery(range),
        projectsAbsolutes: true,
        latestObservation: true,
      },
      {
        name: 'range-fallback',
        query: buildQuotaRangeHistoryFallbackQuery(range),
        projectsAbsolutes: true,
        latestObservation: true,
      },
    ]
  }

  function alibabaBranch(sql: string): string {
    const providerAt = sql.indexOf("o.provider = 'alibaba_token_plan'")
    expect(providerAt).toBeGreaterThanOrEqual(0)
    const namedCte = sql.lastIndexOf('alibaba_observations AS', providerAt)
    const unionAt = sql.lastIndexOf('UNION ALL', providerAt)
    const branchStart = Math.max(namedCte, unionAt, 0)
    const kimiAt = sql.indexOf("o.provider = 'kimi_code'", providerAt)
    return sql.slice(branchStart, kimiAt === -1 ? undefined : kimiAt)
  }

  test('test_monthly_window_is_admitted_with_reset_boundary_and_freshness', () => {
    for (const {
      name,
      query,
      projectsAbsolutes,
      latestObservation,
    } of quotaQueries()) {
      const compact = compactWhitespace(query.sql)
      const branch = compactWhitespace(alibabaBranch(query.sql))
      expect(branch, name).toContain("o.provider = 'alibaba_token_plan'")
      expect(branch, name).toContain("o.source = 'alibaba_token_plan_usage'")
      expect(branch, name).toContain(MONTHLY_PREDICATE)
      expect(branch, name).toContain(
        "(o.quota_key = 'alibaba_token_plan_5h:credits' AND o.quota_period = '5h')"
      )
      expect(branch, name).toContain(
        "(o.quota_key = 'alibaba_token_plan_7d:credits' AND o.quota_period = '7d')"
      )
      expect(branch, name).toContain('o.account_hash')
      expect(branch, name).toContain('o.remaining_pct')
      expect(branch, name).toContain('o.observed_at')
      expect(branch, name).not.toContain('COALESCE(o.quota_limit, 0)')
      expect(branch, name).not.toContain('COALESCE(o.quota_used, 0)')
      expect(branch, name).not.toContain('COALESCE(o.quota_remaining, 0)')
      expect(branch, name).not.toContain('0::double precision AS remaining_pct')
      if (projectsAbsolutes) {
        expect(branch, name).toContain('o.quota_limit')
        expect(branch, name).toContain('o.quota_used')
        expect(branch, name).toContain('o.quota_remaining')
      }
      expect(compact, name).toContain(
        "WHEN o.quota_period = 'monthly' THEN 'monthly'"
      )
      expect(compact, name).toContain(
        "WHEN o.quota_period = 'monthly' THEN INTERVAL '1 month'"
      )
      if (name === 'history' || name === 'history-fallback') {
        expect(compact, name).toContain(
          "WHEN o.quota_period = 'monthly' THEN 720.0"
        )
      }
      if (name === 'velocity') {
        expect(compact, name).toContain(
          "WHEN s.quota_type = 'monthly' THEN 720.0"
        )
      }
      if (latestObservation) {
        expect(compact, name).toContain('o.observed_at DESC')
      } else {
        expect(compact, name).toContain('ORDER BY observed_at ASC')
        expect(compact, name).toContain('100 - o.remaining_pct')
      }
    }

    const current = buildQuotaQuery().sql
    expect(current).toContain('o.quota_limit AS quota_limit')
    expect(current).toContain('o.quota_used AS quota_used')
    expect(current).toContain('o.quota_remaining AS quota_remaining')
    expect(current).toContain('o.observed_at AS billing_observed_at')
    expect(current).toContain('AS monthly_quota_period')
    expect(current).toContain('AS monthly_billing_observed_at')
    expect(current).not.toContain('COALESCE(o.quota_limit, 0)')
  })

  test('test_current_monthly_normalization_keeps_percentage_identity_and_null_absolutes', () => {
    const normalized = normalizeQuotaRowForTest({
      provider: 'alibaba_token_plan',
      model: null,
      account_ref: 'a1b2c3d4',
      short_quota_key: 'alibaba_token_plan_5h:credits',
      short_quota_period: '5h',
      short_source: 'alibaba_token_plan_usage',
      short_remaining_pct: 99.96,
      short_reset_at: '2026-07-22T02:22:00.000Z',
      short_interval_start: '2026-07-21T21:22:00.000Z',
      short_interval_end: '2026-07-22T02:22:00.000Z',
      short_active: 1,
      weekly_quota_key: 'alibaba_token_plan_7d:credits',
      weekly_quota_period: '7d',
      weekly_source: 'alibaba_token_plan_usage',
      weekly_remaining_pct: 99.87,
      weekly_active: 1,
      monthly_quota_key: MONTHLY_KEY,
      monthly_quota_period: 'monthly',
      monthly_source: 'alibaba_token_plan_usage',
      monthly_client: 'qwen-cloud-console',
      monthly_quota_unit: 'Credits',
      monthly_quota_limit: null,
      monthly_quota_used: null,
      monthly_quota_remaining: null,
      monthly_billing_observed_at: '2026-07-21T22:39:00.000Z',
      monthly_billing_period_start_at: null,
      monthly_billing_period_end_at: null,
      monthly_raw_provider_fields: {
        subscription_identity: 'subscription-a',
        window: 'monthly',
      },
      monthly_evidence: { telemetry_status: 'valid' },
      monthly_remaining_pct: 64.5,
      monthly_reset_at: '2026-08-01T00:00:00.000Z',
      monthly_interval_start: '2026-07-01T00:00:00.000Z',
      monthly_interval_end: '2026-08-01T00:00:00.000Z',
      monthly_active: 1,
    })
    const monthly = requireQuotaBillingDetail(normalized, 'monthly')

    expect(normalized.account_ref).toBe('a1b2c3d4')
    expect(normalized).not.toHaveProperty('account_hash')
    expect(normalized.monthly_remaining_pct).toBe(64.5)
    expect(normalized.monthly_reset_at).toBe('2026-08-01T00:00:00.000Z')
    expect(normalized.monthly_interval_start).toBe('2026-07-01T00:00:00.000Z')
    expect(normalized.monthly_interval_end).toBe('2026-08-01T00:00:00.000Z')
    expect(normalized.monthly_active).toBe(true)
    expect(normalized.short_remaining_pct).toBe(99.96)
    expect(monthly).toMatchObject({
      quota_key: MONTHLY_KEY,
      quota_period: 'monthly',
      source: 'alibaba_token_plan_usage',
      client: 'qwen-cloud-console',
      quota_unit: 'Credits',
      quota_limit: null,
      quota_used: null,
      quota_remaining: null,
      billing_observed_at: '2026-07-21T22:39:00.000Z',
    })
  })

  test('test_missing_monthly_window_stays_null', () => {
    const normalized = normalizeQuotaRowForTest({
      provider: 'alibaba_token_plan',
      model: null,
      account_ref: 'a1b2c3d4',
      short_quota_key: 'alibaba_token_plan_5h:credits',
      short_quota_period: '5h',
      short_source: 'alibaba_token_plan_usage',
      short_remaining_pct: 99.96,
      short_active: 1,
    })

    expect(normalized.billing_details.monthly).toBeUndefined()
    expect(normalized.monthly_remaining_pct).toBeNull()
    expect(normalized.monthly_active).toBe(false)
    expect(normalized.monthly_reset_at).toBeNull()
    expect(normalized.short_remaining_pct).toBe(99.96)
  })

  test('test_distinct_subscriptions_keep_separate_monthly_percentages', () => {
    const velocityByLane = buildQuotaVelocityRowsByLane([
      {
        provider: 'alibaba_token_plan',
        model: null,
        quota_type: 'monthly',
        quota_key: MONTHLY_KEY,
        quota_period: 'monthly',
        source: 'alibaba_token_plan_usage',
        account_identity: 'account-identity-a',
        velocity_sample_count: 7,
        velocity_segments: [true],
        velocity_scores: [64],
      },
      {
        provider: 'alibaba_token_plan',
        model: null,
        quota_type: 'monthly',
        quota_key: MONTHLY_KEY,
        quota_period: 'monthly',
        source: 'alibaba_token_plan_usage',
        account_identity: 'account-identity-b',
        velocity_sample_count: 8,
        velocity_segments: [false],
        velocity_scores: [12],
      },
    ])
    const rows = [
      {
        provider: 'alibaba_token_plan',
        model: null,
        account_identity: 'account-identity-a',
        account_ref: 'account-ref-a',
        monthly_quota_key: MONTHLY_KEY,
        monthly_quota_period: 'monthly',
        monthly_source: 'alibaba_token_plan_usage',
        monthly_quota_unit: 'Credits',
        monthly_quota_limit: null,
        monthly_quota_used: null,
        monthly_quota_remaining: null,
        monthly_remaining_pct: 64.5,
        monthly_active: 1,
      },
      {
        provider: 'alibaba_token_plan',
        model: null,
        account_identity: 'account-identity-b',
        account_ref: 'account-ref-b',
        monthly_quota_key: MONTHLY_KEY,
        monthly_quota_period: 'monthly',
        monthly_source: 'alibaba_token_plan_usage',
        monthly_quota_unit: 'Credits',
        monthly_quota_limit: null,
        monthly_quota_used: null,
        monthly_quota_remaining: null,
        monthly_remaining_pct: 12.5,
        monthly_active: 1,
      },
    ].map((row) =>
      normalizeQuotaRowForTest(attachQuotaVelocityRows(row, velocityByLane))
    )

    expect(rows.map((row) => row.account_ref)).toEqual([
      'account-ref-a',
      'account-ref-b',
    ])
    expect(rows.map((row) => row.monthly_remaining_pct)).toEqual([64.5, 12.5])
    expect(rows.map((row) => row.monthly_velocity_sample_count)).toEqual([7, 8])
    expect(
      rows.map((row) => requireQuotaBillingDetail(row, 'monthly').quota_key)
    ).toEqual([MONTHLY_KEY, MONTHLY_KEY])
    expect(
      rows.every(
        (row) =>
          requireQuotaBillingDetail(row, 'monthly').quota_limit === null &&
          requireQuotaBillingDetail(row, 'monthly').quota_used === null &&
          requireQuotaBillingDetail(row, 'monthly').quota_remaining === null
      )
    ).toBe(true)
    expect(rows[0]).not.toHaveProperty('account_identity')
    expect(rows[0]).not.toHaveProperty('account_hash')
  })

  test('test_monthly_history_normalization_preserves_window_and_null_absolutes', () => {
    const normalized = [
      {
        provider: 'alibaba_token_plan',
        model: null,
        quota_type: 'monthly',
        quota_key: MONTHLY_KEY,
        quota_period: 'monthly',
        source: 'alibaba_token_plan_usage',
        quota_unit: 'Credits',
        account_ref: 'account-ref-a',
        expected_reset_at: '2026-08-01T00:00:00.000Z',
        interval_start: '2026-07-01T00:00:00.000Z',
        observed_at: '2026-07-21T22:39:00.000Z',
        quota_limit: null,
        quota_used: null,
        quota_remaining: null,
        min_remaining_pct: 64.5,
      },
      {
        provider: 'alibaba_token_plan',
        model: null,
        quota_type: 'monthly',
        quota_key: MONTHLY_KEY,
        quota_period: 'monthly',
        source: 'alibaba_token_plan_usage',
        quota_unit: 'Credits',
        account_ref: 'account-ref-b',
        expected_reset_at: '2026-08-01T00:00:00.000Z',
        interval_start: '2026-07-01T00:00:00.000Z',
        observed_at: '2026-07-21T22:40:00.000Z',
        quota_limit: null,
        quota_used: null,
        quota_remaining: null,
        min_remaining_pct: 12.5,
      },
    ].map(normalizeQuotaHistoryRow)

    expect(normalized).toHaveLength(2)
    expect(normalized.map((row) => row.account_ref)).toEqual([
      'account-ref-a',
      'account-ref-b',
    ])
    expect(normalized.map((row) => row.min_remaining_pct)).toEqual([64.5, 12.5])
    expect(normalized.map((row) => row.observed_at)).toEqual([
      '2026-07-21T22:39:00.000Z',
      '2026-07-21T22:40:00.000Z',
    ])
    expect(
      normalized.every(
        (row) =>
          row.quota_key === MONTHLY_KEY &&
          row.quota_period === 'monthly' &&
          row.source === 'alibaba_token_plan_usage' &&
          row.quota_limit === null &&
          row.quota_used === null &&
          row.quota_remaining === null &&
          !('account_hash' in row)
      )
    ).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// D1-492: kimi_code (Moonshot/Kimi) quota support
// ---------------------------------------------------------------------------
describe('D1-492 kimi_code quota support', () => {
  test('test_buildQuotaQuery_includes_kimi_code_observations_cte_from_rate_limit_observations', () => {
    const query = buildQuotaQuery()
    expect(query.sql).toContain('kimi_code_observations AS')
    expect(query.sql).toContain("o.provider = 'kimi_code'")
    expect(query.sql).toContain("o.source = 'kimi_code_usage'")
    expect(query.sql).toContain("o.client = 'kimi-code'")
    expect(query.sql).toContain("o.quota_key = 'kimi_code_5h:quota_units'")
    expect(query.sql).toContain("o.quota_key = 'kimi_code_7d:quota_units'")
    expect(query.sql).toContain('public.rate_limit_observations o')
  })

  test('test_buildQuotaQuery_maps_kimi_5h_to_short_and_7d_to_weekly', () => {
    const query = buildQuotaQuery()
    expect(query.sql).toContain("WHEN o.quota_period = '5h' THEN 'short'")
    expect(query.sql).toContain("WHEN o.quota_period = '7d' THEN 'weekly'")
  })

  test('test_buildQuotaQuery_infers_quota_units_unit_from_key_suffix', () => {
    const query = buildQuotaQuery()
    expect(query.sql).toContain("LIKE '%:quota_units' THEN 'quota_units'")
    expect(query.sql).toContain("THEN 'quota_units'")
  })

  test('test_buildQuotaQuery_uses_exact_kimi_quota_unit_not_display_label', () => {
    const query = buildQuotaQuery()
    expect(query.sql).toContain("THEN 'quota_units'")
    // Must not invent a title-cased display label for the unit.
    expect(query.sql).not.toContain("THEN 'Quota Units'")
    expect(query.sql).not.toContain("THEN 'QuotaUnits'")
  })

  test('test_buildQuotaQuery_partitions_kimi_by_provider_quota_key_period_type_source_account', () => {
    const query = buildQuotaQuery()
    const compact = compactWhitespace(query.sql)
    expect(compact).toContain(
      "DISTINCT ON ( o.provider, o.quota_key, o.quota_period, o.quota_type, COALESCE(o.source, ''), COALESCE(o.account_hash, '') )"
    )
  })

  test('test_buildQuotaQuery_never_exposes_full_account_hash_for_kimi', () => {
    const query = buildQuotaQuery()
    expect(query.sql).toContain(
      "NULLIF(left(md5(COALESCE(s.account_hash, '')), 12), left(md5(''), 12)) AS account_ref"
    )
    const finalSelect = query.sql.slice(query.sql.lastIndexOf('SELECT'))
    expect(finalSelect).not.toMatch(/AS\s+account_hash\b/)
  })

  test('test_buildQuotaQuery_groups_by_account_hash_to_prevent_kimi_collapse', () => {
    const query = buildQuotaQuery()
    expect(query.sql).toContain(
      "GROUP BY s.provider, s.model, s.source, COALESCE(s.account_hash, '')"
    )
  })

  test('test_buildQuotaQuery_projects_privacy_safe_twelve_hex_account_ref', () => {
    const query = buildQuotaQuery()
    expect(query.sql).toContain(
      "NULLIF(left(md5(COALESCE(s.account_hash, '')), 12), left(md5(''), 12)) AS account_ref"
    )
  })

  test('test_normalizeQuotaRow_includes_kimi_account_ref_absolute_values_and_quota_units', () => {
    const row: Record<string, unknown> = {
      provider: 'kimi_code',
      model: null,
      account_ref: '119f6a46bf29',
      short_quota_key: 'kimi_code_5h:quota_units',
      short_quota_period: '5h',
      short_source: 'kimi_code_usage',
      short_client: 'kimi-code',
      short_quota_unit: 'quota_units',
      short_quota_limit: 100,
      short_quota_used: 42,
      short_quota_remaining: 58,
      short_billing_observed_at: '2026-07-25T10:00:00.000Z',
      short_billing_period_start_at: null,
      short_billing_period_end_at: null,
      short_raw_provider_fields: {},
      short_evidence: {},
      short_remaining_pct: 58,
      short_reset_at: '2026-07-25T15:00:00.000Z',
      short_interval_start: '2026-07-25T10:00:00.000Z',
      short_interval_end: '2026-07-25T15:00:00.000Z',
      short_active: 1,
      weekly_quota_key: 'kimi_code_7d:quota_units',
      weekly_quota_period: '7d',
      weekly_source: 'kimi_code_usage',
      weekly_client: 'kimi-code',
      weekly_quota_unit: 'quota_units',
      weekly_quota_limit: 1000,
      weekly_quota_used: 250,
      weekly_quota_remaining: 750,
      weekly_billing_observed_at: '2026-07-25T10:00:00.000Z',
      weekly_billing_period_start_at: '2026-07-19T00:00:00.000Z',
      weekly_billing_period_end_at: '2026-07-26T00:00:00.000Z',
      weekly_raw_provider_fields: {},
      weekly_evidence: {},
      weekly_remaining_pct: 75,
      weekly_reset_at: '2026-07-26T00:00:00.000Z',
      weekly_interval_start: '2026-07-19T00:00:00.000Z',
      weekly_interval_end: '2026-07-26T00:00:00.000Z',
      weekly_active: 1,
    }

    const normalized = normalizeQuotaRowForTest(row)
    const shortBilling = requireQuotaBillingDetail(normalized, 'short')
    const weeklyBilling = requireQuotaBillingDetail(normalized, 'weekly')

    expect(normalized.provider).toBe('kimi_code')
    expect(normalized.account_ref).toBe('119f6a46bf29')
    expect(shortBilling).toEqual({
      quota_key: 'kimi_code_5h:quota_units',
      quota_period: '5h',
      source: 'kimi_code_usage',
      client: 'kimi-code',
      quota_unit: 'quota_units',
      quota_limit: 100,
      quota_used: 42,
      quota_remaining: 58,
      billing_observed_at: '2026-07-25T10:00:00.000Z',
      billing_period_start_at: null,
      billing_period_end_at: null,
      raw_provider_fields: {},
      evidence: {},
    })
    expect(weeklyBilling).toEqual({
      quota_key: 'kimi_code_7d:quota_units',
      quota_period: '7d',
      source: 'kimi_code_usage',
      client: 'kimi-code',
      quota_unit: 'quota_units',
      quota_limit: 1000,
      quota_used: 250,
      quota_remaining: 750,
      billing_observed_at: '2026-07-25T10:00:00.000Z',
      billing_period_start_at: '2026-07-19T00:00:00.000Z',
      billing_period_end_at: '2026-07-26T00:00:00.000Z',
      raw_provider_fields: {},
      evidence: {},
    })
    expect(normalized).not.toHaveProperty('account_hash')
    expect(normalized.short_remaining_pct).toBe(58)
    expect(normalized.weekly_remaining_pct).toBe(75)
  })

  test('test_normalizeQuotaRow_does_not_expose_full_account_hash_for_kimi', () => {
    const row: Record<string, unknown> = {
      provider: 'kimi_code',
      model: null,
      account_ref: '119f6a46bf29',
      account_hash: 'deadbeefcafebabe0123456789abcdef',
    }

    const normalized = normalizeQuotaRowForTest(row)
    expect(normalized.account_ref).toBe('119f6a46bf29')
    expect(normalized).not.toHaveProperty('account_hash')
  })

  test('test_buildQuotaQuery_sql_is_parsable_with_kimi_cte', async () => {
    const query = buildQuotaQuery()
    await expectParsableSQL(query.sql)
  })

  test('test_buildQuotaVelocityQuery_includes_kimi_observations_union', () => {
    const query = buildQuotaVelocityQuery()
    expect(query.sql).toContain("o.provider = 'kimi_code'")
    expect(query.sql).toContain("o.source = 'kimi_code_usage'")
    expect(query.sql).toContain("o.client = 'kimi-code'")
    expect(query.sql).toContain("o.quota_key = 'kimi_code_5h:quota_units'")
    expect(query.sql).toContain("o.quota_key = 'kimi_code_7d:quota_units'")
    expect(query.sql).toContain("WHEN o.quota_period = '5h' THEN 'short'")
    expect(query.sql).toContain("WHEN o.quota_period = '7d' THEN 'weekly'")
  })

  test('test_buildQuotaVelocityQuery_partitions_kimi_by_account_hash', () => {
    const query = buildQuotaVelocityQuery()
    expect(query.sql).toContain("COALESCE(account_hash, '')")
    expect(query.sql).toContain('NULL::text AS account_hash')
  })

  test('test_buildQuotaVelocityQuery_does_not_expose_full_account_hash_for_kimi', () => {
    const query = buildQuotaVelocityQuery()
    const finalSelect = query.sql.slice(query.sql.lastIndexOf('SELECT'))
    expect(finalSelect).not.toMatch(/AS\s+account_hash\b/)
  })

  test('test_buildQuotaVelocityQuery_sql_is_parsable_with_kimi', async () => {
    const query = buildQuotaVelocityQuery()
    await expectParsableSQL(query.sql)
  })

  test('test_buildQuotaHistoryQuery_includes_kimi_observations_union', () => {
    const query = buildQuotaHistoryQuery(new URLSearchParams())
    expect(query.sql).toContain("o.provider = 'kimi_code'")
    expect(query.sql).toContain("o.source = 'kimi_code_usage'")
    expect(query.sql).toContain("o.client = 'kimi-code'")
    expect(query.sql).toContain("'quota_units'::text AS quota_unit")
    expect(query.sql).toContain("WHEN o.quota_period = '5h' THEN 'short'")
    expect(query.sql).toContain("WHEN o.quota_period = '7d' THEN 'weekly'")
  })

  test('test_buildQuotaHistoryQuery_excludes_kimi_from_session_history_usage_windows', () => {
    const query = buildQuotaHistoryQuery(new URLSearchParams())
    expect(query.sql).toContain("wb.provider <> 'kimi_code'")
    expect(query.sql).toContain("wb.provider <> 'alibaba_token_plan'")
  })

  test('test_buildQuotaHistoryQuery_sql_is_parsable_with_kimi', async () => {
    const query = buildQuotaHistoryQuery(new URLSearchParams())
    await expectParsableSQL(query.sql)
  })

  test('test_buildQuotaHistoryFallbackQuery_includes_kimi_observations_union', () => {
    const query = buildQuotaHistoryFallbackQuery(new URLSearchParams())
    expect(query.sql).toContain("o.provider = 'kimi_code'")
    expect(query.sql).toContain("o.source = 'kimi_code_usage'")
    expect(query.sql).toContain("o.client = 'kimi-code'")
    expect(query.sql).toContain("o.quota_key = 'kimi_code_5h:quota_units'")
    expect(query.sql).toContain("o.quota_key = 'kimi_code_7d:quota_units'")
    expect(query.sql).toContain("WHEN o.quota_period = '5h' THEN 'short'")
    expect(query.sql).toContain("WHEN o.quota_period = '7d' THEN 'weekly'")
  })

  test('test_buildQuotaHistoryFallbackQuery_sql_is_parsable_with_kimi', async () => {
    const query = buildQuotaHistoryFallbackQuery(new URLSearchParams())
    await expectParsableSQL(query.sql)
  })

  test('test_buildQuotaRangeHistoryQuery_includes_kimi_observations_union', () => {
    const query = buildQuotaRangeHistoryQuery(
      new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
    )
    expect(query.sql).toContain("o.provider = 'kimi_code'")
    expect(query.sql).toContain("o.source = 'kimi_code_usage'")
    expect(query.sql).toContain("o.client = 'kimi-code'")
    expect(query.sql).toContain("'quota_units'::text AS quota_unit")
    expect(query.sql).toContain("WHEN o.quota_period = '5h' THEN 'short'")
    expect(query.sql).toContain("WHEN o.quota_period = '7d' THEN 'weekly'")
  })

  test('test_buildQuotaRangeHistoryQuery_excludes_kimi_from_session_history_usage_join', () => {
    const query = buildQuotaRangeHistoryQuery(
      new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
    )
    expect(query.sql).toContain("wb.provider <> 'kimi_code'")
  })

  test('test_buildQuotaRangeHistoryQuery_sql_is_parsable_with_kimi', async () => {
    const query = buildQuotaRangeHistoryQuery(
      new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
    )
    await expectParsableSQL(query.sql)
  })

  test('test_buildQuotaRangeHistoryFallbackQuery_includes_kimi_observations_union', () => {
    const query = buildQuotaRangeHistoryFallbackQuery(
      new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
    )
    expect(query.sql).toContain("o.provider = 'kimi_code'")
    expect(query.sql).toContain("o.source = 'kimi_code_usage'")
    expect(query.sql).toContain("o.client = 'kimi-code'")
    expect(query.sql).toContain("o.quota_key = 'kimi_code_5h:quota_units'")
    expect(query.sql).toContain("o.quota_key = 'kimi_code_7d:quota_units'")
  })

  test('test_buildQuotaRangeHistoryFallbackQuery_sql_is_parsable_with_kimi', async () => {
    const query = buildQuotaRangeHistoryFallbackQuery(
      new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
    )
    await expectParsableSQL(query.sql)
  })

  test('test_kimi_5h_and_7d_map_to_distinct_lanes_across_all_queries', () => {
    const queries = [
      buildQuotaQuery(),
      buildQuotaVelocityQuery(),
      buildQuotaHistoryQuery(new URLSearchParams()),
      buildQuotaHistoryFallbackQuery(new URLSearchParams()),
      buildQuotaRangeHistoryQuery(
        new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
      ),
      buildQuotaRangeHistoryFallbackQuery(
        new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
      ),
    ]
    for (const query of queries) {
      expect(query.sql).toContain("WHEN o.quota_period = '5h' THEN 'short'")
      expect(query.sql).toContain("WHEN o.quota_period = '7d' THEN 'weekly'")
      expect(query.sql).toContain("o.provider = 'kimi_code'")
      expect(query.sql).toContain("o.source = 'kimi_code_usage'")
      expect(query.sql).toContain("o.client = 'kimi-code'")
      expect(query.sql).toContain("o.quota_key = 'kimi_code_5h:quota_units'")
      expect(query.sql).toContain("o.quota_key = 'kimi_code_7d:quota_units'")
    }
  })

  test('test_kimi_velocity_attachment_executes_with_separate_accounts_windows_and_sources', () => {
    const quotaRows = [
      {
        provider: 'kimi_code',
        model: null,
        account_identity: 'account-identity-a',
        account_ref: '119f6a46bf29',
        short_quota_key: 'kimi_code_5h:quota_units',
        short_quota_period: '5h',
        short_source: 'kimi_code_usage',
        short_quota_unit: 'quota_units',
        short_quota_limit: 100,
        short_quota_used: 40,
        short_quota_remaining: 60,
        weekly_quota_key: 'kimi_code_7d:quota_units',
        weekly_quota_period: '7d',
        weekly_source: 'kimi_code_usage',
        weekly_quota_unit: 'quota_units',
        weekly_quota_limit: 1000,
        weekly_quota_used: 200,
        weekly_quota_remaining: 800,
      },
      {
        provider: 'kimi_code',
        model: null,
        account_identity: 'account-identity-b',
        account_ref: '22aa33bb44cc',
        short_quota_key: 'kimi_code_5h:quota_units',
        short_quota_period: '5h',
        short_source: 'kimi_code_usage',
        short_quota_unit: 'quota_units',
        short_quota_limit: 100,
        short_quota_used: 10,
        short_quota_remaining: 90,
        weekly_quota_key: 'kimi_code_7d:quota_units',
        weekly_quota_period: '7d',
        weekly_source: 'kimi_code_usage',
        weekly_quota_unit: 'quota_units',
        weekly_quota_limit: 1000,
        weekly_quota_used: 100,
        weekly_quota_remaining: 900,
      },
      {
        provider: 'kimi_code',
        model: null,
        account_identity: 'account-identity-a',
        account_ref: '119f6a46bf29',
        short_quota_key: 'kimi_code_5h:quota_units',
        short_quota_period: '5h',
        short_source: 'alternate-source',
        short_quota_unit: 'quota_units',
        short_quota_limit: 50,
        short_quota_used: 5,
        short_quota_remaining: 45,
      },
    ]
    const velocityRows = [
      {
        provider: 'kimi_code',
        model: null,
        quota_type: 'short',
        quota_key: 'kimi_code_5h:quota_units',
        quota_period: '5h',
        source: 'kimi_code_usage',
        account_identity: 'account-identity-a',
        velocity_sample_count: 11,
        velocity_segments: [true],
        velocity_scores: [101],
      },
      {
        provider: 'kimi_code',
        model: null,
        quota_type: 'weekly',
        quota_key: 'kimi_code_7d:quota_units',
        quota_period: '7d',
        source: 'kimi_code_usage',
        account_identity: 'account-identity-a',
        velocity_sample_count: 12,
        velocity_segments: [false],
        velocity_scores: [102],
      },
      {
        provider: 'kimi_code',
        model: null,
        quota_type: 'short',
        quota_key: 'kimi_code_5h:quota_units',
        quota_period: '5h',
        source: 'kimi_code_usage',
        account_identity: 'account-identity-b',
        velocity_sample_count: 21,
        velocity_segments: [true],
        velocity_scores: [201],
      },
      {
        provider: 'kimi_code',
        model: null,
        quota_type: 'weekly',
        quota_key: 'kimi_code_7d:quota_units',
        quota_period: '7d',
        source: 'kimi_code_usage',
        account_identity: 'account-identity-b',
        velocity_sample_count: 22,
        velocity_segments: [false],
        velocity_scores: [202],
      },
      {
        provider: 'kimi_code',
        model: null,
        quota_type: 'short',
        quota_key: 'kimi_code_5h:quota_units',
        quota_period: '5h',
        source: 'alternate-source',
        account_identity: 'account-identity-a',
        velocity_sample_count: 31,
        velocity_segments: [true],
        velocity_scores: [301],
      },
    ]

    const velocityByLane = buildQuotaVelocityRowsByLane(velocityRows)
    const normalizedRows = quotaRows.map((row) =>
      normalizeQuotaRowForTest(attachQuotaVelocityRows(row, velocityByLane))
    )

    expect(normalizedRows).toHaveLength(3)
    expect(normalizedRows[0].short_velocity_sample_count).toBe(11)
    expect(normalizedRows[0].weekly_velocity_sample_count).toBe(12)
    expect(normalizedRows[1].short_velocity_sample_count).toBe(21)
    expect(normalizedRows[1].weekly_velocity_sample_count).toBe(22)
    expect(normalizedRows[2].short_velocity_sample_count).toBe(31)
    expect(
      requireQuotaBillingDetail(normalizedRows[0], 'short').quota_limit
    ).toBe(100)
    expect(
      requireQuotaBillingDetail(normalizedRows[1], 'weekly').quota_remaining
    ).toBe(900)
    expect(normalizedRows[0]).not.toHaveProperty('account_identity')
    expect(normalizedRows[0]).not.toHaveProperty('account_hash')
  })

  test('test_kimi_history_normalization_executes_without_account_or_window_collapse', () => {
    const rows = [
      {
        provider: 'kimi_code',
        model: null,
        quota_type: 'short',
        quota_key: 'kimi_code_5h:quota_units',
        quota_period: '5h',
        source: 'kimi_code_usage',
        client: 'kimi-code',
        quota_unit: 'quota_units',
        account_ref: '119f6a46bf29',
        expected_reset_at: '2026-07-25T12:00:00.000Z',
        observed_at: '2026-07-25T10:00:00.000Z',
        quota_limit: 100,
        quota_used: 40,
        quota_remaining: 60,
      },
      {
        provider: 'kimi_code',
        model: null,
        quota_type: 'weekly',
        quota_key: 'kimi_code_7d:quota_units',
        quota_period: '7d',
        source: 'kimi_code_usage',
        client: 'kimi-code',
        quota_unit: 'quota_units',
        account_ref: '119f6a46bf29',
        expected_reset_at: '2026-08-01T00:00:00.000Z',
        observed_at: '2026-07-25T10:00:00.000Z',
        quota_limit: 1000,
        quota_used: 250,
        quota_remaining: 750,
      },
      {
        provider: 'kimi_code',
        model: null,
        quota_type: 'short',
        quota_key: 'kimi_code_5h:quota_units',
        quota_period: '5h',
        source: 'kimi_code_usage',
        client: 'kimi-code',
        quota_unit: 'quota_units',
        account_ref: '22aa33bb44cc',
        expected_reset_at: '2026-07-25T12:00:00.000Z',
        observed_at: '2026-07-25T10:01:00.000Z',
        quota_limit: 100,
        quota_used: 10,
        quota_remaining: 90,
      },
    ]

    const normalized = rows.map(normalizeQuotaHistoryRow)

    expect(normalized).toHaveLength(3)
    expect(
      normalized.map((row) => [
        row.account_ref,
        row.quota_key,
        row.quota_period,
        row.source,
        row.client,
        row.quota_unit,
      ])
    ).toEqual([
      [
        '119f6a46bf29',
        'kimi_code_5h:quota_units',
        '5h',
        'kimi_code_usage',
        'kimi-code',
        'quota_units',
      ],
      [
        '119f6a46bf29',
        'kimi_code_7d:quota_units',
        '7d',
        'kimi_code_usage',
        'kimi-code',
        'quota_units',
      ],
      [
        '22aa33bb44cc',
        'kimi_code_5h:quota_units',
        '5h',
        'kimi_code_usage',
        'kimi-code',
        'quota_units',
      ],
    ])
    expect(normalized.every((row) => row.quota_unit === 'quota_units')).toBe(
      true
    )
    expect(normalized[0].quota_limit).toBe(100)
    expect(normalized[0].quota_used).toBe(40)
    expect(normalized[0].quota_remaining).toBe(60)
    expect(normalized.every((row) => !('account_hash' in row))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// D1-515: Kimi Code monthly quota units
// ---------------------------------------------------------------------------
describe('D1-515 kimi_code monthly quota', () => {
  function quotaQueries() {
    return [
      buildQuotaQuery(),
      buildQuotaVelocityQuery(),
      buildQuotaHistoryQuery(new URLSearchParams()),
      buildQuotaHistoryFallbackQuery(new URLSearchParams()),
      buildQuotaRangeHistoryQuery(
        new URLSearchParams({ from: '2026-07-01', to: '2026-08-01' })
      ),
      buildQuotaRangeHistoryFallbackQuery(
        new URLSearchParams({ from: '2026-07-01', to: '2026-08-01' })
      ),
    ]
  }

  test('test_queries_include_kimi_monthly_quota_units_contract', () => {
    const velocitySql = compactWhitespace(buildQuotaVelocityQuery().sql)
    for (const query of quotaQueries()) {
      const compact = compactWhitespace(query.sql)
      expect(compact).toContain("o.provider = 'kimi_code'")
      expect(compact).toContain("o.source = 'kimi_code_usage'")
      expect(compact).toContain("o.client = 'kimi-code'")
      expect(compact).toContain(
        "o.quota_key = 'kimi_code_monthly:quota_units' AND o.quota_period = 'monthly'"
      )
      expect(compact).toContain(
        "WHEN o.quota_period = 'monthly' THEN 'monthly'"
      )
      expect(compact).toContain(
        "WHEN o.quota_period = 'monthly' THEN INTERVAL '1 month'"
      )
      if (compact !== velocitySql) {
        expect(compact).toContain("'quota_units'")
      }
      expect(compact).not.toContain('COALESCE(o.expected_reset_at')
      expect(compact).not.toContain('COALESCE(o.quota_used, 0)')
      expect(compact).not.toContain('COALESCE(o.quota_remaining, 0)')
      expect(compact).not.toContain('kimi_code_monthly:tokens')
      expect(compact).not.toContain('kimi_code_monthly:credits')
    }
    expect(
      compactWhitespace(buildQuotaHistoryQuery(new URLSearchParams()).sql)
    ).toContain("WHEN o.quota_period = 'monthly' THEN 720.0")
    expect(buildQuotaHistoryQuery(new URLSearchParams()).sql).toContain(
      "wb.provider <> 'kimi_code'"
    )
    expect(
      buildQuotaRangeHistoryQuery(
        new URLSearchParams({ from: '2026-07-01', to: '2026-08-01' })
      ).sql
    ).toContain("wb.provider <> 'kimi_code'")
  })

  test('test_unknown_monthly_reset_is_admitted_without_a_fabricated_reset', () => {
    const unknownReset =
      "o.quota_key = 'kimi_code_monthly:quota_units' AND o.quota_period = 'monthly' AND o.expected_reset_at IS NULL"
    for (const query of [
      buildQuotaQuery(),
      buildQuotaHistoryQuery(new URLSearchParams()),
      buildQuotaHistoryFallbackQuery(new URLSearchParams()),
      buildQuotaRangeHistoryQuery(
        new URLSearchParams({ from: '2026-07-01', to: '2026-08-01' })
      ),
      buildQuotaRangeHistoryFallbackQuery(
        new URLSearchParams({ from: '2026-07-01', to: '2026-08-01' })
      ),
    ]) {
      expect(compactWhitespace(query.sql)).toContain(unknownReset)
    }

    const velocity = compactWhitespace(buildQuotaVelocityQuery().sql)
    expect(velocity).toContain("o.quota_key = 'kimi_code_monthly:quota_units'")
    expect(velocity).not.toContain(unknownReset)
    expect(compactWhitespace(buildQuotaQuery().sql)).toContain(
      "WHEN o.quota_key = 'kimi_code_monthly:quota_units' AND o.expected_reset_at IS NULL AND o.remaining_pct IS NOT NULL THEN true"
    )
    expect(
      compactWhitespace(
        buildQuotaRangeHistoryQuery(
          new URLSearchParams({ from: '2026-07-01', to: '2026-08-01' })
        ).sql
      )
    ).toContain('o.expected_reset_at IS NULL ) AND o.observed_at >=')
    expect(
      compactWhitespace(
        buildQuotaHistoryFallbackQuery(new URLSearchParams()).sql
      )
    ).toContain("WHEN o.quota_period = 'monthly' THEN o.remaining_pct")
  })

  test('test_normalizeQuotaRow_preserves_monthly_natives_and_absent_window', () => {
    const supplied = normalizeQuotaRowForTest({
      provider: 'kimi_code',
      model: null,
      account_ref: '22aa33bb44cc',
      short_quota_key: 'kimi_code_5h:quota_units',
      short_quota_period: '5h',
      short_source: 'kimi_code_usage',
      short_client: 'kimi-code',
      short_quota_unit: 'quota_units',
      short_quota_limit: 100,
      short_quota_used: 20,
      short_quota_remaining: 80,
      short_billing_observed_at: '2026-07-19T16:00:00.000Z',
      short_remaining_pct: 80,
      short_reset_at: '2026-07-19T21:00:00.000Z',
      short_interval_start: '2026-07-19T16:00:00.000Z',
      short_interval_end: '2026-07-19T21:00:00.000Z',
      short_active: 1,
      monthly_quota_key: 'kimi_code_monthly:quota_units',
      monthly_quota_period: 'monthly',
      monthly_source: 'kimi_code_usage',
      monthly_client: 'kimi-code',
      monthly_quota_unit: 'quota_units',
      monthly_quota_limit: 3000,
      monthly_quota_used: null,
      monthly_quota_remaining: 2400,
      monthly_billing_observed_at: '2026-07-19T16:05:00.000Z',
      monthly_remaining_pct: 80,
      monthly_reset_at: null,
      monthly_interval_start: null,
      monthly_interval_end: null,
      monthly_active: 1,
    })
    const monthly = requireQuotaBillingDetail(supplied, 'monthly')
    const short = requireQuotaBillingDetail(supplied, 'short')
    expect(monthly).toEqual({
      quota_key: 'kimi_code_monthly:quota_units',
      quota_period: 'monthly',
      source: 'kimi_code_usage',
      client: 'kimi-code',
      quota_unit: 'quota_units',
      quota_limit: 3000,
      quota_used: null,
      quota_remaining: 2400,
      billing_observed_at: '2026-07-19T16:05:00.000Z',
      billing_period_start_at: null,
      billing_period_end_at: null,
      raw_provider_fields: {},
      evidence: {},
    })
    expect(short.quota_used).toBe(20)
    expect(short.quota_key).toBe('kimi_code_5h:quota_units')
    expect(supplied.monthly_reset_at).toBeNull()
    expect(supplied.monthly_interval_start).toBeNull()
    expect(supplied.monthly_interval_end).toBeNull()
    expect(supplied.monthly_remaining_pct).toBe(80)
    expect(supplied.monthly_active).toBe(true)
    expect(supplied.account_ref).toBe('22aa33bb44cc')

    const absent = normalizeQuotaRowForTest({
      provider: 'kimi_code',
      model: null,
      account_ref: '119f6a46bf29',
      short_quota_key: 'kimi_code_5h:quota_units',
      short_quota_period: '5h',
      short_source: 'kimi_code_usage',
      short_client: 'kimi-code',
      short_quota_unit: 'quota_units',
      short_quota_limit: 100,
      short_quota_used: 20,
      short_quota_remaining: 80,
      short_remaining_pct: 80,
      short_reset_at: '2026-07-19T21:00:00.000Z',
      short_active: 1,
    })
    expect(absent.billing_details.monthly).toBeUndefined()
    expect(absent.monthly_remaining_pct).toBeNull()
    expect(absent.monthly_reset_at).toBeNull()
    expect(absent.monthly_active).toBe(false)
  })

  test('test_normalizeQuotaHistoryRow_preserves_unknown_monthly_reset_and_usage', () => {
    const row = normalizeQuotaHistoryRow({
      provider: 'kimi_code',
      model: null,
      quota_type: 'monthly',
      quota_key: 'kimi_code_monthly:quota_units',
      quota_period: 'monthly',
      source: 'kimi_code_usage',
      client: 'kimi-code',
      quota_unit: 'quota_units',
      account_ref: '22aa33bb44cc',
      account_hash: 'f'.repeat(64),
      expected_reset_at: null,
      interval_start: null,
      interval_end: null,
      observed_at: '2026-07-19T16:05:00.000Z',
      quota_limit: 3000,
      quota_used: null,
      quota_remaining: 2400,
      min_remaining_pct: null,
      max_remaining_pct: null,
      usage_tokens: null,
      usage_breakdown: [],
    })

    expect(row).toMatchObject({
      provider: 'kimi_code',
      quota_key: 'kimi_code_monthly:quota_units',
      quota_period: 'monthly',
      source: 'kimi_code_usage',
      client: 'kimi-code',
      quota_unit: 'quota_units',
      account_ref: '22aa33bb44cc',
      expected_reset_at: null,
      interval_start: null,
      interval_end: null,
      observed_at: '2026-07-19T16:05:00.000Z',
      quota_limit: 3000,
      quota_used: null,
      quota_remaining: 2400,
      min_remaining_pct: null,
      max_remaining_pct: null,
      usage_tokens: 0,
    })
    expect(row).not.toHaveProperty('account_hash')
    expect(row.usage_tokens).not.toBe(3000)
    expect(row.quota_used).not.toBe(0)
  })

  test('test_kimi_monthly_queries_remain_parsable', async () => {
    for (const query of quotaQueries()) {
      await expectParsableSQL(query.sql)
    }
  })
})

// ---------------------------------------------------------------------------
// D1-496: current provider quota contracts
// ---------------------------------------------------------------------------
describe('D1-496 current provider quota contracts', () => {
  test('test_quota_builders_include_exact_cursor_and_zai_observation_contracts', () => {
    const queries = [
      buildQuotaQuery(),
      buildQuotaVelocityQuery(),
      buildQuotaHistoryQuery(new URLSearchParams()),
      buildQuotaHistoryFallbackQuery(new URLSearchParams()),
      buildQuotaRangeHistoryQuery(
        new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
      ),
      buildQuotaRangeHistoryFallbackQuery(
        new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
      ),
    ]

    for (const query of queries) {
      expect(query.sql).toContain("o.provider = 'cursor_agent'")
      expect(query.sql).toContain("o.source = 'cursor_agent_usage'")
      expect(query.sql).toContain("o.client = 'cursor-agent'")
      expect(query.sql).toContain("o.model = 'cursor-agent'")
      expect(query.sql).toContain("o.quota_key = 'cursor_agent_monthly:cents'")
      expect(query.sql).toContain("o.quota_period = 'monthly'")
      expect(query.sql).toContain("o.quota_type = 'cents'")

      expect(query.sql).toContain("o.provider = 'zai_coding_plan'")
      expect(query.sql).toContain("o.source = 'zai_coding_plan_quota_poll'")
      expect(query.sql).toContain("o.client = 'zai-coding-plan'")
      expect(query.sql).toContain("o.model = 'zai-coding-plan'")
      for (const [quotaKey, quotaPeriod, quotaType] of [
        ['zai_coding_plan_5h:credits', '5h', 'credits'],
        ['zai_coding_plan_5h:percent', '5h', 'percent'],
        ['zai_coding_plan_5h:count', '5h', 'count'],
        ['zai_coding_plan_7d:credits', '7d', 'credits'],
        ['zai_coding_plan_7d:percent', '7d', 'percent'],
        ['zai_coding_plan_7d:count', '7d', 'count'],
      ]) {
        expect(query.sql).toContain(
          `o.quota_key = '${quotaKey}' AND o.quota_period = '${quotaPeriod}' AND o.quota_type = '${quotaType}'`
        )
      }
    }

    const unitQueries = [
      buildQuotaQuery(),
      buildQuotaHistoryQuery(new URLSearchParams()),
      buildQuotaHistoryFallbackQuery(new URLSearchParams()),
      buildQuotaRangeHistoryQuery(
        new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
      ),
      buildQuotaRangeHistoryFallbackQuery(
        new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
      ),
    ]
    for (const query of unitQueries) {
      expect(query.sql).toContain("LIKE '%:tokens' THEN 'tokens'")
      expect(query.sql).toContain("LIKE '%:cents' THEN 'cents'")
      expect(query.sql).toContain("LIKE '%:percent' THEN 'percent'")
      expect(query.sql).toContain("LIKE '%:count' THEN 'count'")
    }
  })

  test('test_buildQuotaQuery_keeps_zai_unit_variants_and_account_refs_separate', () => {
    const query = buildQuotaQuery()
    const compact = compactWhitespace(query.sql)

    expect(compact).toContain(
      "CASE WHEN s.provider = 'zai_coding_plan' THEN COALESCE(s.quota_key, '') ELSE '' END"
    )
    expect(query.sql).toContain(
      "NULLIF(left(md5(COALESCE(s.account_hash, '')), 12), left(md5(''), 12)) AS account_ref"
    )
    const finalSelect = query.sql.slice(query.sql.lastIndexOf('SELECT'))
    expect(finalSelect).not.toMatch(/AS\s+account_hash\b/)
  })

  test('test_quota_history_builders_preserve_observation_metadata_and_absolutes', () => {
    const queries = [
      buildQuotaHistoryQuery(new URLSearchParams()),
      buildQuotaHistoryFallbackQuery(new URLSearchParams()),
      buildQuotaRangeHistoryQuery(
        new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
      ),
      buildQuotaRangeHistoryFallbackQuery(
        new URLSearchParams({ from: '2026-07-01', to: '2026-07-24' })
      ),
    ]

    for (const query of queries) {
      expect(query.sql).toContain('o.quota_key AS normalized_quota_key')
      expect(query.sql).toContain('AS source')
      expect(query.sql).toContain('AS client')
      expect(query.sql).toContain('AS quota_unit')
      expect(query.sql).toContain('o.quota_period')
      expect(query.sql).toContain('o.account_hash')
      expect(query.sql).toContain('o.expected_reset_at')
      expect(query.sql).toContain('o.observed_at')
      expect(query.sql).toContain('o.quota_limit')
      expect(query.sql).toContain('o.quota_used')
      expect(query.sql).toContain('o.quota_remaining')
      expect(query.sql).toContain(
        "NULLIF(left(md5(COALESCE(n.account_hash, '')), 12), left(md5(''), 12)) AS account_ref"
      )
    }
  })

  test('test_normalizeQuotaRow_preserves_cursor_and_zai_absolute_value_contracts', () => {
    const cursor = normalizeQuotaRowForTest({
      provider: 'cursor_agent',
      model: 'cursor-agent',
      account_ref: '0123456789ab',
      account_hash: '0123456789abcdef0123456789abcdef',
      monthly_quota_key: 'cursor_agent_monthly:cents',
      monthly_quota_period: 'monthly',
      monthly_source: 'cursor_agent_usage',
      monthly_client: 'cursor-agent',
      monthly_quota_unit: 'cents',
      monthly_quota_limit: 100000,
      monthly_quota_used: 30000,
      monthly_quota_remaining: 70000,
      monthly_billing_observed_at: '2026-08-30T11:59:00.000Z',
      monthly_remaining_pct: 70,
      monthly_reset_at: '2026-08-30T12:00:00.000Z',
      monthly_interval_start: '2026-07-30T12:00:00.000Z',
      monthly_interval_end: '2026-08-30T12:00:00.000Z',
      monthly_active: 1,
    })
    expect(requireQuotaBillingDetail(cursor, 'monthly')).toMatchObject({
      quota_key: 'cursor_agent_monthly:cents',
      quota_period: 'monthly',
      source: 'cursor_agent_usage',
      client: 'cursor-agent',
      quota_unit: 'cents',
      quota_limit: 100000,
      quota_used: 30000,
      quota_remaining: 70000,
    })
    expect(cursor).not.toHaveProperty('account_hash')

    const zai = normalizeQuotaRowForTest({
      provider: 'zai_coding_plan',
      model: 'zai-coding-plan',
      account_ref: 'fedcba987654',
      short_quota_key: 'zai_coding_plan_5h:percent',
      short_quota_period: '5h',
      short_source: 'zai_coding_plan_quota_poll',
      short_client: 'zai-coding-plan',
      short_quota_unit: 'percent',
      short_quota_limit: null,
      short_quota_used: null,
      short_quota_remaining: null,
      short_remaining_pct: 55,
      short_reset_at: '2026-08-30T14:00:00.000Z',
      short_interval_start: '2026-08-30T09:00:00.000Z',
      short_interval_end: '2026-08-30T14:00:00.000Z',
      short_active: 1,
    })
    expect(requireQuotaBillingDetail(zai, 'short')).toMatchObject({
      quota_key: 'zai_coding_plan_5h:percent',
      quota_period: '5h',
      source: 'zai_coding_plan_quota_poll',
      client: 'zai-coding-plan',
      quota_unit: 'percent',
      quota_limit: null,
      quota_used: null,
      quota_remaining: null,
    })
  })

  test('test_normalizeQuotaHistoryRow_preserves_zai_metadata_and_null_absolutes', () => {
    const row = normalizeQuotaHistoryRow({
      provider: 'zai_coding_plan',
      model: 'zai-coding-plan',
      quota_type: 'short',
      quota_key: 'zai_coding_plan_5h:percent',
      quota_period: '5h',
      source: 'zai_coding_plan_quota_poll',
      client: 'zai-coding-plan',
      quota_unit: 'percent',
      account_ref: '0123456789ab',
      account_hash: '0123456789abcdef0123456789abcdef',
      expected_reset_at: '2026-08-30T14:00:00.000Z',
      interval_start: '2026-08-30T09:00:00.000Z',
      interval_end: '2026-08-30T14:00:00.000Z',
      observed_at: '2026-08-30T13:00:00.000Z',
      quota_limit: null,
      quota_used: null,
      quota_remaining: null,
      min_remaining_pct: 55,
      max_remaining_pct: 100,
      usage_tokens: 0,
      usage_breakdown: [],
    })

    expect(row).toMatchObject({
      provider: 'zai_coding_plan',
      model: 'zai-coding-plan',
      quota_key: 'zai_coding_plan_5h:percent',
      quota_period: '5h',
      source: 'zai_coding_plan_quota_poll',
      client: 'zai-coding-plan',
      quota_unit: 'percent',
      account_ref: '0123456789ab',
      expected_reset_at: '2026-08-30T14:00:00.000Z',
      interval_start: '2026-08-30T09:00:00.000Z',
      interval_end: '2026-08-30T14:00:00.000Z',
      quota_limit: null,
      quota_used: null,
      quota_remaining: null,
    })
    expect(row).not.toHaveProperty('account_hash')
  })
})
