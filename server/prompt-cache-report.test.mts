import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, test } from 'vitest'
import { sanitizePromptCacheReport } from './prompt-cache-report.mjs'
import {
  __envTestHelpers,
  __usageReportTestHelpers,
  handleRequest,
} from './report-service.mjs'

const { REPORT_DB_STATEMENT_TIMEOUT_MS } = __envTestHelpers
const { resetQueryReportDatabaseTestImpl, setQueryReportDatabaseTestImpl } =
  __usageReportTestHelpers

const fixturePath = fileURLToPath(
  new URL('./prompt-cache-report.fixture.json', import.meta.url)
)
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
  groups: Array<Record<string, unknown>>
  summary: Record<string, number | null>
  details: Array<Record<string, unknown>>
  coverage: {
    gaps: Array<Record<string, unknown>>
    [key: string]: unknown
  }
  schema_version: number
  since: string
  until: string
  environment: string
}

const tempDirs: string[] = []
const originalSqlPath = process.env.PROMPT_CACHE_REPORT_SQL

function responseRecorder() {
  const recorded: {
    status: number
    headers: Record<string, string>
    body: string
  } = { status: 0, headers: {}, body: '' }
  const res = {
    writeHead(status: number, headers: Record<string, string>) {
      recorded.status = status
      recorded.headers = headers
    },
    end(body: string | Uint8Array) {
      recorded.body =
        typeof body === 'string' ? body : Buffer.from(body).toString('utf8')
    },
  }
  return { res, recorded }
}

async function writeSqlFile(root: string, sql: string) {
  const dir = await mkdtemp(path.join(root, 'pc16-prompt-cache-'))
  tempDirs.push(dir)
  const sqlPath = path.join(dir, 'prompt_cache_report.sql')
  await writeFile(sqlPath, sql)
  return sqlPath
}

function request(url: string) {
  const { res, recorded } = responseRecorder()
  return handleRequest(
    {
      method: 'GET',
      url,
      headers: { host: 'localhost' },
    },
    res
  ).then(() => recorded)
}

afterEach(async () => {
  resetQueryReportDatabaseTestImpl()
  if (originalSqlPath === undefined) {
    delete process.env.PROMPT_CACHE_REPORT_SQL
  } else {
    process.env.PROMPT_CACHE_REPORT_SQL = originalSqlPath
  }
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  )
})

describe('prompt cache report API', () => {
  test('dispatcher runs the temp SQL file once with one JSON filter', async () => {
    const sql = '-- prompt-cache-contract\nselect $1::jsonb as report;\n'
    const sqlPath = await writeSqlFile(tmpdir(), sql)
    process.env.PROMPT_CACHE_REPORT_SQL = sqlPath
    const poisoned = structuredClone(fixture)
    poisoned.details[0].prompt = 'SECRET PROMPT'
    poisoned.details[0].api_key = 'sk-secret'
    const calls: Array<{
      sql: string
      values: unknown[]
      statementTimeoutMs: unknown
    }> = []
    setQueryReportDatabaseTestImpl(
      async (
        querySql: string,
        values: unknown,
        options: { statementTimeoutMs?: number } = {}
      ) => {
        calls.push({
          sql: querySql,
          values: Array.isArray(values) ? values : [],
          statementTimeoutMs: options.statementTimeoutMs,
        })
        return { rows: [{ report: JSON.stringify(poisoned) }] }
      }
    )

    const recorded = await request(
      '/api/shell/reports/prompt-cache?since=2026-12-15T12:00:00.000Z&until=2026-12-16T12:00:00.000Z&environment=litellm-alpha&provider=muse&details=true'
    )

    expect(calls).toHaveLength(1)
    expect(calls[0]?.sql).toBe(await readFile(sqlPath, 'utf8'))
    expect(calls[0]?.sql).toBe(sql)
    expect(calls[0]?.values).toHaveLength(1)
    expect(JSON.parse(String(calls[0]?.values[0]))).toEqual({
      since: '2026-12-15T12:00:00.000Z',
      until: '2026-12-16T12:00:00.000Z',
      environment: 'litellm-alpha',
      provider: 'muse',
      details: true,
      limit: 50,
    })
    expect(JSON.parse(String(calls[0]?.values[0]))).not.toHaveProperty(
      'lookbehind_seconds'
    )
    expect(JSON.parse(String(calls[0]?.values[0]))).not.toHaveProperty(
      'comparison_gap_seconds'
    )
    expect(calls[0]?.statementTimeoutMs).toBe(REPORT_DB_STATEMENT_TIMEOUT_MS)
    expect(recorded.status).toBe(200)
    const payload = JSON.parse(recorded.body) as {
      groups: Array<Record<string, unknown>>
      details: Array<Record<string, unknown>>
    }
    expect(payload).toEqual(sanitizePromptCacheReport(poisoned))
    expect(recorded.body).not.toContain(sql)
    expect(recorded.body).not.toContain('postgresql://')
    expect(recorded.body).not.toContain('SECRET PROMPT')
    expect(recorded.body).not.toContain('sk-secret')
  })

  test('rejects a second statement before querying and keeps one trailing semicolon', async () => {
    const calls: string[] = []
    setQueryReportDatabaseTestImpl(async (querySql: string) => {
      calls.push(querySql)
      return { rows: [{ report: fixture }] }
    })
    const rejectedPath = await writeSqlFile(
      tmpdir(),
      "select 'postgresql://leak.example/app';\nselect 1;\n"
    )
    process.env.PROMPT_CACHE_REPORT_SQL = rejectedPath
    const rejected = await request(
      '/api/shell/reports/prompt-cache?since=2026-12-15T12:00:00.000Z&until=2026-12-16T12:00:00.000Z&environment=litellm-alpha'
    )
    expect(rejected.status).toBe(500)
    expect(rejected.body).toBe('{"error":"sql_contract_rejected"}')
    expect(rejected.body).not.toContain('postgresql://')
    expect(rejected.body).not.toContain('select')
    expect(calls).toEqual([])

    const acceptedSql = 'select $1::jsonb as report;\n'
    process.env.PROMPT_CACHE_REPORT_SQL = await writeSqlFile(
      tmpdir(),
      acceptedSql
    )
    const accepted = await request(
      '/api/shell/reports/prompt-cache?since=2026-12-15T12:00:00.000Z&until=2026-12-16T12:00:00.000Z&environment=litellm-alpha'
    )
    expect(accepted.status).toBe(200)
    expect(calls).toEqual([acceptedSql])
  })

  test('rejects a worktree SQL path and a missing contract file', async () => {
    let queried = false
    setQueryReportDatabaseTestImpl(async () => {
      queried = true
      return { rows: [{ report: fixture }] }
    })
    const worktreePath = await writeSqlFile(
      path.resolve('server'),
      "select 'postgresql://worktree.example/app';\n"
    )
    process.env.PROMPT_CACHE_REPORT_SQL = worktreePath
    const rejected = await request(
      '/api/shell/reports/prompt-cache?since=2026-12-15T12:00:00.000Z&until=2026-12-16T12:00:00.000Z&environment=litellm-alpha'
    )
    expect(rejected.status).toBe(400)
    expect(rejected.body).toBe('{"error":"sql_path_rejected"}')
    expect(rejected.body).not.toContain('postgresql://')
    expect(rejected.body).not.toContain(worktreePath)

    process.env.PROMPT_CACHE_REPORT_SQL =
      '/tmp/pc16-missing/prompt_cache_report.sql'
    const missing = await request(
      '/api/shell/reports/prompt-cache?since=2026-12-15T12:00:00.000Z&until=2026-12-16T12:00:00.000Z&environment=litellm-alpha'
    )
    expect(missing.status).toBe(503)
    expect(missing.body).toBe('{"error":"prompt_cache_contract_unavailable"}')
    expect(queried).toBe(false)
  })

  test('accepts a 31-day window and rejects 32 days or a sql parameter', async () => {
    const calls: unknown[][] = []
    setQueryReportDatabaseTestImpl(async (_sql: string, values: unknown) => {
      calls.push(Array.isArray(values) ? values : [])
      return { rows: [{ report: fixture }] }
    })
    process.env.PROMPT_CACHE_REPORT_SQL = await writeSqlFile(
      tmpdir(),
      'select $1::jsonb as report;\n'
    )
    const accepted = await request(
      '/api/shell/reports/prompt-cache?since=2026-11-15T00:00:00.000Z&until=2026-12-16T00:00:00.000Z&environment=litellm-alpha&lookbehind_seconds=1800&comparison_gap_seconds=0'
    )
    expect(accepted.status).toBe(200)
    expect(JSON.parse(String(calls[0]?.[0]))).toMatchObject({
      since: '2026-11-15T00:00:00.000Z',
      until: '2026-12-16T00:00:00.000Z',
      lookbehind_seconds: 1800,
      comparison_gap_seconds: 0,
      limit: 50,
    })

    const overWindow = await request(
      '/api/shell/reports/prompt-cache?since=2026-11-14T00:00:00.000Z&until=2026-12-16T00:00:00.000Z&environment=litellm-alpha'
    )
    expect(overWindow.status).toBe(400)
    expect(overWindow.body).toBe('{"error":"invalid_filter"}')
    expect(calls).toHaveLength(1)

    const withRoute = await request(
      '/api/shell/reports/prompt-cache?since=2026-12-15T12:00:00.000Z&until=2026-12-16T12:00:00.000Z&environment=litellm-alpha&route=direct'
    )
    expect(withRoute.status).toBe(400)
    expect(withRoute.body).toBe('{"error":"invalid_filter"}')

    const injected = 'postgresql://user:pass@db/app; select 1'
    const withSql = await request(
      `/api/shell/reports/prompt-cache?since=2026-12-15T12:00:00.000Z&until=2026-12-16T12:00:00.000Z&environment=litellm-alpha&sql=${encodeURIComponent(injected)}`
    )
    expect(withSql.status).toBe(400)
    expect(withSql.body).toBe('{"error":"invalid_filter"}')
    expect(withSql.body).not.toContain('postgresql://')
    expect(withSql.body).not.toContain('select')

    const withSemicolon = await request(
      '/api/shell/reports/prompt-cache?since=2026-12-15T12:00:00.000Z&until=2026-12-16T12:00:00.000Z&environment=alpha;beta'
    )
    expect(withSemicolon.status).toBe(400)
    expect(withSemicolon.body).toBe('{"error":"invalid_filter"}')
    expect(calls).toHaveLength(1)
  })

  test('forwards group_limit independently of the detail limit', async () => {
    const calls: unknown[][] = []
    setQueryReportDatabaseTestImpl(async (_sql: string, values: unknown) => {
      calls.push(Array.isArray(values) ? values : [])
      return { rows: [{ report: fixture }] }
    })
    process.env.PROMPT_CACHE_REPORT_SQL = await writeSqlFile(
      tmpdir(),
      'select $1::jsonb as report;\n'
    )
    const base =
      '/api/shell/reports/prompt-cache?since=2026-12-15T12:00:00.000Z&until=2026-12-16T12:00:00.000Z&environment=litellm-alpha'
    const accepted = await request(`${base}&limit=200&group_limit=1000`)
    expect(accepted.status).toBe(200)
    const forwarded = JSON.parse(String(calls[0]?.[0])) as Record<
      string,
      unknown
    >
    expect(forwarded.limit).toBe(200)
    expect(forwarded.group_limit).toBe(1000)
    expect(forwarded.limit).not.toBe(forwarded.group_limit)

    const omitted = await request(base)
    expect(omitted.status).toBe(200)
    const omittedFilter = JSON.parse(String(calls[1]?.[0])) as Record<
      string,
      unknown
    >
    expect(omittedFilter.limit).toBe(50)
    expect(omittedFilter).not.toHaveProperty('group_limit')

    for (const groupLimit of ['2001', '0']) {
      const rejected = await request(`${base}&group_limit=${groupLimit}`)
      expect(rejected.status).toBe(400)
      expect(rejected.body).toBe('{"error":"invalid_filter"}')
    }
    expect(calls).toHaveLength(2)
  })

  test('sanitize keeps the route object, boolean follow-up, and drops secrets', () => {
    const poisoned = structuredClone(fixture)
    poisoned.details[0].prompt = 'SECRET PROMPT'
    poisoned.details[0].api_key = 'sk-secret'
    poisoned.details[0].attempt_id = 'attempt-public'
    poisoned.details[0].trace_id = 'tr-secret'
    poisoned.details[0].field_changes = ['toolset']
    poisoned.details[0].cause = 'hidden cause'
    poisoned.details[0].evidence_gap = 'hidden gap'
    poisoned.details[0].counts = { input_tokens: 1 }
    poisoned.groups[0].native_provider = 'muse'
    poisoned.groups[0].cost_basis = 'published-list'
    poisoned.groups[0].route.prompt = 'SECRET PROMPT'
    const sanitized = sanitizePromptCacheReport(poisoned)
    expect(sanitized.groups[0]?.route).toEqual({
      paid: null,
      free: false,
      direct: true,
      aliased: false,
      codex_via_grok: false,
    })
    expect(typeof sanitized.groups[0]?.route).toBe('object')
    expect(sanitized.groups[0]?.first_followup).toBe(true)
    expect(typeof sanitized.groups[0]?.first_followup).toBe('boolean')
    expect(sanitized.groups[0]).not.toHaveProperty('native_provider')
    expect(sanitized.groups[0]).not.toHaveProperty('cost_basis')
    expect(sanitized.coverage.completeness).toBe('gapped')
    expect(sanitized.coverage).not.toHaveProperty('truncated')
    expect(sanitized.coverage.gaps).toEqual([
      { kind: 'null_start_time', count: 1 },
    ])
    expect(sanitized.coverage.gaps[0]).not.toHaveProperty('call_id')
    expect(sanitized.coverage.gaps[0]).not.toHaveProperty('session_id')
    expect(sanitized.coverage.ordinary_baseline_workloads).toEqual(['ordinary'])
    expect(sanitized.details[0]?.call_id).toBe('call-9')
    expect(sanitized.details[0]?.attempt_id).toBe('attempt-public')
    expect(sanitized.details[0]?.predecessor_call_id).toBe('call-8')
    expect(sanitized.details[0]?.settings_changed).toEqual(['toolset'])
    expect(sanitized.details[0]?.evidence_limits).toContain('no_raw_content')
    const body = JSON.stringify(sanitized)
    expect(body).not.toContain('SECRET PROMPT')
    expect(body).not.toContain('sk-secret')
    expect(body).not.toContain('hidden cause')
    expect(sanitized.details[0]).not.toHaveProperty('prompt')
    expect(sanitized.details[0]).not.toHaveProperty('api_key')
    expect(sanitized.details[0]).not.toHaveProperty('trace_id')
    expect(sanitized.details[0]).not.toHaveProperty('counts')
    expect(sanitized.groups[0]?.group_ref).toBe(
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    )
    expect(sanitized.details[0]?.group_ref).toBe(sanitized.groups[0]?.group_ref)
    expect(JSON.stringify(sanitized.groups[0]?.group_ref)).not.toContain(
      'SECRET'
    )
    expect(JSON.stringify(sanitized.details[0]?.group_ref)).not.toContain(
      'sk-secret'
    )
  })

  test('keeps an md5 group_ref and does not echo other strings', () => {
    const report = structuredClone(fixture)
    const groupRef = '0123456789abcdef0123456789abcdef'
    report.groups[0].group_ref = groupRef
    report.groups[0].prompt = 'SECRET PROMPT'
    report.groups[0].api_key = 'sk-secret'
    report.details[0].group_ref = groupRef
    report.details[0].prompt = 'SECRET PROMPT'
    report.details[0].api_key = 'sk-secret'
    const sanitized = sanitizePromptCacheReport(report)
    expect(sanitized.groups[0]?.group_ref).toBe(groupRef)
    expect(sanitized.details[0]?.group_ref).toBe(groupRef)
    expect(sanitized.groups[0]).not.toHaveProperty('prompt')
    expect(sanitized.groups[0]).not.toHaveProperty('api_key')
    expect(sanitized.details[0]).not.toHaveProperty('prompt')
    expect(sanitized.details[0]).not.toHaveProperty('api_key')
    const body = JSON.stringify(sanitized)
    expect(body).toContain(groupRef)
    expect(body).not.toContain('SECRET PROMPT')
    expect(body).not.toContain('sk-secret')

    delete report.groups[1].group_ref
    report.groups[0].group_ref = 'group-public-supplied'
    report.groups[2].group_ref = { id: 'invented' }
    report.details[0].group_ref = 'ABCDEFABCDEFABCDEFABCDEFABCDEFAB'
    const rejected = sanitizePromptCacheReport(report)
    expect(rejected.groups[0]?.group_ref).toBeNull()
    expect(rejected.groups[1]?.group_ref).toBeNull()
    expect(rejected.groups[2]?.group_ref).toBeNull()
    expect(rejected.details[0]?.group_ref).toBeNull()
    const rejectedBody = JSON.stringify(rejected)
    expect(rejectedBody).not.toContain('group-public-supplied')
    expect(rejectedBody).not.toContain('ABCDEFABCDEFABCDEFABCDEFABCDEFAB')
    expect(rejectedBody).not.toContain('invented')
  })

  test('round-trips published summary, attempt id, and gap counts', () => {
    const expected = structuredClone(fixture)
    const publishedGap = expected.coverage.gaps[0]
    delete publishedGap?.call_id
    delete publishedGap?.session_id
    const sanitized = sanitizePromptCacheReport(fixture)
    expect(sanitized).toEqual(expected)
    expect(sanitized.groups[0]?.history_reason).toBeNull()
    expect(sanitized.groups[0]?.prefix_change_measured).toBe(2)
    expect(sanitized.groups[1]?.prefix_change_measured).toBeNull()
    expect(sanitized.groups[1]?.unexplained_prefix_changes).toBeNull()
    expect(sanitized.summary).toMatchObject({
      attempts: 11,
      measured: 7,
      conflict_attempts: null,
      prefix_change_measured: 2,
      unexplained_prefix_changes: 1,
    })
    expect(sanitized.summary?.conflict_attempts).not.toBe(0)
    expect(sanitized.groups[0]?.group_ref).toMatch(/^[0-9a-f]{32}$/)
    expect(sanitized.details[0]?.group_ref).toBe(sanitized.groups[0]?.group_ref)
    expect(sanitized.coverage.group_reference).toEqual({
      algorithm: 'md5-postgresql-jsonb-text-v1',
      join: 'group_ref',
      fields: ['provider', 'model'],
    })
    expect(sanitized.details[0]).toMatchObject({
      call_id: 'call-9',
      attempt_id: 'attempt-9',
      comparison_reason: 'prefix_changed',
      attributed_cause: 'toolset',
      uncertainty: 'partial_history',
      observed_difference: 'tool_order',
    })
    expect(sanitized.coverage.gaps).toEqual([
      { kind: 'null_start_time', count: 1 },
    ])
    expect(JSON.stringify(sanitized)).not.toContain('call-1')
    expect(JSON.stringify(sanitized)).not.toContain('select ')
    expect(JSON.stringify(sanitized)).not.toContain('prompt_cache_report')

    const report = structuredClone(fixture)
    delete report.summary
    const absent = sanitizePromptCacheReport(report)
    expect(absent.summary).toBeNull()
    expect(absent.coverage.gaps).toEqual([
      { kind: 'null_start_time', count: 1 },
    ])

    report.summary = null
    const nullSummary = sanitizePromptCacheReport(report)
    expect(nullSummary.summary).toBeNull()
    expect(nullSummary.coverage.gaps).not.toContainEqual({
      kind: 'summary_rejected',
    })

    report.summary = ['not-an-object']
    const rejected = sanitizePromptCacheReport(report)
    expect(rejected.summary).toBeNull()
    expect(rejected.coverage.gaps).toEqual([
      { kind: 'null_start_time', count: 1 },
      { kind: 'summary_rejected' },
    ])

    report.summary = {
      attempts: null,
      measured: 3,
      prefix_change_measured: null,
    }
    const partial = sanitizePromptCacheReport(report)
    expect(partial.summary).toMatchObject({
      attempts: null,
      measured: 3,
      hits: null,
      misses: null,
      unknown: null,
      ineligible: null,
      groups_total: null,
      groups_returned: null,
      details_total: null,
      details_returned: null,
      conflict_attempts: null,
      prefix_change_measured: null,
      unexplained_prefix_changes: null,
    })
    expect(partial.summary?.attempts).not.toBe(0)
    expect(partial.summary?.hits).not.toBe(0)
    expect(partial.summary?.prefix_change_measured).not.toBe(0)
    expect(partial.summary?.unexplained_prefix_changes).not.toBe(0)
    expect(partial.summary?.conflict_attempts).toBeNull()
    expect(partial.summary?.conflict_attempts).not.toBe(0)

    report.summary = structuredClone(fixture.summary)
    report.coverage.gaps = [
      {
        kind: 'null_start_time',
        count: 4,
        call_id: 'call-hidden',
        session_id: 'sess-hidden',
      },
      { kind: 'missing_bounds' },
      { kind: 'bad_count', count: 1.5, call_id: 'call-fraction' },
    ]
    const mixed = sanitizePromptCacheReport(report)
    expect(mixed.coverage.gaps).toEqual([
      { kind: 'null_start_time', count: 4 },
      { kind: 'missing_bounds' },
      { kind: 'bad_count' },
    ])
    expect(JSON.stringify(mixed.coverage.gaps)).not.toContain('call_id')
    expect(JSON.stringify(mixed.coverage.gaps)).not.toContain('session_id')
    expect(JSON.stringify(mixed.coverage.gaps)).not.toContain('call-hidden')
    expect(JSON.stringify(mixed.coverage.gaps)).not.toContain('call-fraction')
  })

  test('keeps short detail strings and drops objects, prompts, and keys', () => {
    const sanitized = sanitizePromptCacheReport(fixture)
    expect(sanitized.details[0]).toMatchObject({
      comparison_reason: 'prefix_changed',
      attributed_cause: 'toolset',
      uncertainty: 'partial_history',
      observed_difference: 'tool_order',
    })

    const report = structuredClone(fixture)
    const detail = report.details[0]
    detail.comparison_reason = `prefix\nchanged`
    detail.attributed_cause = 'x'.repeat(129)
    detail.uncertainty = { note: 'hidden' }
    detail.observed_difference = { prompt: 'SECRET PROMPT', key: 'sk-secret' }
    detail.prompt = 'SECRET PROMPT'
    detail.api_key = 'sk-secret'
    const rejected = sanitizePromptCacheReport(report)
    expect(rejected.details[0]).toMatchObject({
      comparison_reason: null,
      attributed_cause: null,
      uncertainty: null,
      observed_difference: null,
    })
    expect(rejected.details[0]).not.toHaveProperty('prompt')
    expect(rejected.details[0]).not.toHaveProperty('api_key')
    expect(JSON.stringify(rejected.details[0])).not.toContain('SECRET PROMPT')
    expect(JSON.stringify(rejected.details[0])).not.toContain('sk-secret')

    delete detail.comparison_reason
    delete detail.attributed_cause
    delete detail.uncertainty
    delete detail.observed_difference
    const missing = sanitizePromptCacheReport(report)
    expect(missing.details[0]).toMatchObject({
      comparison_reason: null,
      attributed_cause: null,
      uncertainty: null,
      observed_difference: null,
    })
  })

  test('rejects a comma-separated session_id instead of one selection', async () => {
    const calls: unknown[][] = []
    setQueryReportDatabaseTestImpl(
      async (querySql: string, values: unknown) => {
        calls.push([querySql, values])
        return { rows: [{ report: fixture }] }
      }
    )
    process.env.PROMPT_CACHE_REPORT_SQL = await writeSqlFile(
      tmpdir(),
      'select $1::jsonb as report;\n'
    )
    const rejected = await request(
      '/api/shell/reports/prompt-cache?since=2026-12-15T12:00:00.000Z&until=2026-12-16T12:00:00.000Z&environment=litellm-alpha&session_id=sess-a,sess-b'
    )
    expect(rejected.status).toBe(400)
    expect(rejected.body).toBe('{"error":"invalid_filter"}')
    expect(calls).toEqual([])

    const accepted = await request(
      '/api/shell/reports/prompt-cache?since=2026-12-15T12:00:00.000Z&until=2026-12-16T12:00:00.000Z&environment=litellm-alpha&session_id=sess-1'
    )
    expect(accepted.status).toBe(200)
    expect(calls).toHaveLength(1)
    const values = calls[0]?.[1]
    expect(Array.isArray(values)).toBe(true)
    const forwarded = JSON.parse(String((values as unknown[])[0])) as {
      session_id?: string
    }
    expect(forwarded.session_id).toBe('sess-1')
    expect(forwarded.session_id).not.toContain(',')
  })

  test('keeps measured counts, null tokens, and in-range ratios', () => {
    const sanitized = sanitizePromptCacheReport(fixture)
    for (const group of sanitized.groups) {
      expect(group.measured).toBe(
        (group.hits as number) + (group.misses as number)
      )
    }
    expect(sanitized.groups[1]?.input_tokens).toBeNull()
    expect(sanitized.groups[1]?.cached_tokens).toBeNull()
    expect(sanitized.groups[1]?.unknown).toBe(2)
    expect(sanitized.groups[1]?.misses).toBe(0)
    expect(sanitized.groups[1]?.measured).toBe(0)
    expect(sanitized.groups[1]?.hit_rate).toBeNull()
    expect(sanitized.groups[2]?.hit_rate).toBe(0.25)
    expect(sanitized.groups[2]?.token_reuse).toBe(0)
    expect(sanitized.groups[2]?.cached_tokens).toBe(0)
    expect(sanitized.groups[0]?.hit_rate).toBe(fixture.groups[0]?.hit_rate)
    expect(sanitized.groups[0]?.token_reuse).toBe(
      fixture.groups[0]?.token_reuse
    )
  })

  test('preserves boolean first_followup and rejects other types', () => {
    const report = structuredClone(fixture)
    report.groups = [structuredClone(fixture.groups[0])]
    report.groups[0].first_followup = true
    const preserved = sanitizePromptCacheReport(report)
    expect(preserved.groups[0]?.first_followup).toBe(true)
    expect(typeof preserved.groups[0]?.first_followup).toBe('boolean')

    report.groups[0].first_followup = 'later'
    report.coverage.gaps = ['missing_counters']
    const rejected = sanitizePromptCacheReport(report)
    expect(rejected.groups[0]?.first_followup).toBeNull()
    expect(rejected.coverage.gaps).toEqual([
      { kind: 'first_followup_rejected' },
      { kind: 'coverage_gap_rejected' },
    ])
  })

  test('database failures omit SQL text and connection strings', async () => {
    const sql = "select 'postgresql://db.example/app' as report;\n"
    process.env.PROMPT_CACHE_REPORT_SQL = await writeSqlFile(tmpdir(), sql)
    setQueryReportDatabaseTestImpl(async () => {
      const error = new Error(
        `statement timeout while running ${sql} postgresql://db.example/app`
      )
      ;(error as Error & { code?: string }).code = '57014'
      throw error
    })
    const timedOut = await request(
      '/api/shell/reports/prompt-cache?since=2026-12-15T12:00:00.000Z&until=2026-12-16T12:00:00.000Z&environment=litellm-alpha'
    )
    expect(timedOut.status).toBe(504)
    expect(timedOut.body).toBe('{"error":"report_timeout"}')
    expect(timedOut.body).not.toContain(sql)
    expect(timedOut.body).not.toContain('postgresql://')

    setQueryReportDatabaseTestImpl(async () => {
      throw new Error(`connect postgresql://db.example/app failed near ${sql}`)
    })
    const failed = await request(
      '/api/shell/reports/prompt-cache?since=2026-12-15T12:00:00.000Z&until=2026-12-16T12:00:00.000Z&environment=litellm-alpha'
    )
    expect(failed.status).toBe(502)
    expect(failed.body).toBe('{"error":"report_read_failed"}')
    expect(failed.body).not.toContain('postgresql://')
    expect(failed.body).not.toContain('select')
  })

  test('keeps linked and unlinked group refs from an in-memory report', () => {
    const linkedRef = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
    const otherGroupRef = '0123456789abcdef0123456789abcdef'
    const unlinkedRef = 'fedcba9876543210fedcba9876543210'
    const identityFields = ['provider', 'model', 'route']
    const summary = {
      attempts: 6,
      measured: 4,
      hits: 3,
      misses: 1,
      unknown: 1,
      ineligible: 1,
      groups_total: 2,
      groups_returned: 2,
      details_total: 3,
      details_returned: 2,
      conflict_attempts: 1,
      prefix_change_measured: 1,
      unexplained_prefix_changes: 1,
    }
    const report = {
      schema_version: 1,
      since: '2026-12-15T00:00:00.000Z',
      until: '2026-12-16T00:00:00.000Z',
      environment: 'synthetic',
      groups: [
        {
          provider: 'alpha',
          model: 'model-a',
          group_ref: linkedRef,
          measured: 2,
          hits: 1,
          misses: 1,
        },
        {
          provider: 'beta',
          model: 'model-b',
          group_ref: otherGroupRef,
          measured: 1,
          hits: 1,
          misses: 0,
        },
      ],
      details: [
        { call_id: 'call-linked', group_ref: linkedRef, outcome: 'hit' },
        {
          call_id: 'call-unlinked',
          group_ref: unlinkedRef,
          outcome: 'miss',
        },
      ],
      summary,
      coverage: {
        completeness: 'truncated',
        truncation: { groups: false, details: true },
        group_reference: {
          algorithm: 'md5-postgresql-jsonb-text-v1',
          join: 'group_ref',
          fields: identityFields,
        },
      },
    }
    const sanitized = sanitizePromptCacheReport(report)
    expect(sanitized.summary).toEqual(summary)
    expect(sanitized.coverage.completeness).toBe('truncated')
    expect(sanitized.coverage.truncation).toEqual({
      groups: false,
      details: true,
    })
    expect(sanitized.coverage.group_reference).toEqual({
      algorithm: 'md5-postgresql-jsonb-text-v1',
      join: 'group_ref',
      fields: identityFields,
    })
    expect(sanitized.groups.map((group) => group.group_ref)).toEqual([
      linkedRef,
      otherGroupRef,
    ])
    for (const groupRef of [linkedRef, otherGroupRef, unlinkedRef]) {
      expect(groupRef).toMatch(/^[0-9a-f]{32}$/)
    }
    expect(sanitized.details[0]?.group_ref).toBe(sanitized.groups[0]?.group_ref)
    expect(sanitized.details[1]?.group_ref).toBe(unlinkedRef)
    expect(
      sanitized.groups.some(
        (group) => group.group_ref === sanitized.details[1]?.group_ref
      )
    ).toBe(false)
    const body = JSON.stringify(sanitized)
    expect(body).not.toContain('/tmp')
    expect(body).not.toContain('/')
    expect(body).not.toContain('postgresql://')
    expect(body).not.toContain('postgres://')
  })
})
