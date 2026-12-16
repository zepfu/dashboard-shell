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
  details: Array<Record<string, unknown>>
  coverage: Record<string, unknown>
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
      limit: 20,
    })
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

  test('rejects a window over 7 days and a sql parameter', async () => {
    let queried = false
    setQueryReportDatabaseTestImpl(async () => {
      queried = true
      return { rows: [{ report: fixture }] }
    })
    const overWindow = await request(
      '/api/shell/reports/prompt-cache?since=2026-12-09T00:00:00.000Z&until=2026-12-16T00:00:00.001Z&environment=litellm-alpha'
    )
    expect(overWindow.status).toBe(400)
    expect(overWindow.body).toBe('{"error":"invalid_filter"}')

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
    expect(queried).toBe(false)
  })

  test('sanitize keeps route, follow-up text, gapped coverage, and drops secrets', () => {
    const poisoned = structuredClone(fixture)
    poisoned.details[0].prompt = 'SECRET PROMPT'
    poisoned.details[0].api_key = 'sk-secret'
    poisoned.details[0].messages = ['hidden']
    poisoned.details[0].content = 'hidden content'
    poisoned.details[0].authorization = 'Bearer secret'
    poisoned.details[0].secret = 'secret'
    const sanitized = sanitizePromptCacheReport(poisoned)
    expect(sanitized.groups[0]?.route).toBe('codex-via-grok')
    expect(typeof sanitized.groups[0]?.route).toBe('string')
    expect(sanitized.groups[0]?.first_followup).toBe('later')
    expect(sanitized.groups[2]?.first_followup).toBe('first_followup')
    expect(sanitized.coverage.completeness).toBe('gapped')
    expect(sanitized.coverage.gaps).toEqual(['missing_counters'])
    const body = JSON.stringify(sanitized)
    expect(body).not.toContain('SECRET PROMPT')
    expect(body).not.toContain('sk-secret')
    expect(body).not.toContain('hidden content')
    expect(body).not.toContain('Bearer secret')
    expect(sanitized.details[0]).not.toHaveProperty('prompt')
    expect(sanitized.details[0]).not.toHaveProperty('api_key')
  })

  test('keeps measured counts, null tokens, and in-range ratios', () => {
    const sanitized = sanitizePromptCacheReport(fixture)
    for (const group of sanitized.groups) {
      expect(group.measured).toBe(
        (group.hits as number) + (group.misses as number)
      )
    }
    expect(sanitized.groups[1]?.input_tokens).toBeNull()
    expect(sanitized.groups[1]?.misses).toBe(0)
    expect(sanitized.groups[1]?.measured).toBe(0)
    expect(sanitized.groups[2]?.hit_rate).toBe(0.25)
    expect(sanitized.groups[2]?.token_reuse).toBe(0)
    expect(sanitized.groups[0]?.hit_rate).toBe(fixture.groups[0]?.hit_rate)
    expect(sanitized.groups[0]?.token_reuse).toBe(
      fixture.groups[0]?.token_reuse
    )
  })

  test('preserves a boolean first_followup without stringifying it', () => {
    const report = structuredClone(fixture)
    report.groups = [structuredClone(fixture.groups[0])]
    report.groups[0].first_followup = true
    const sanitized = sanitizePromptCacheReport(report)
    expect(sanitized.groups[0]?.first_followup).toBe(true)
    expect(typeof sanitized.groups[0]?.first_followup).toBe('boolean')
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
})
