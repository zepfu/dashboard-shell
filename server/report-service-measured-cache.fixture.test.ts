/**
 * Executes buildSummaryQuery and buildUsageQuery against one throwaway
 * PostgreSQL database. The container is removed when the file finishes.
 */
import { execFileSync } from 'node:child_process'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { buildSummaryQuery, buildUsageQuery } from './report-service.mjs'

const FROM = '2026-05-01'
const TO = '2026-05-08'
const STARTED = '2026-05-02T15:00:00.000Z'
const ENDED = '2026-05-02T15:00:01.000Z'

const BOOLEAN_COLUMNS = new Set([
  'provider_cache_attempted',
  'provider_cache_miss',
  'empty_completion_failure',
  'invalid_tool_call_error',
  'destructive_checkout_after_work',
  'large_tool_result_payload_risk',
  'is_compact_summary',
  'changed_pre_commit_config',
  'changed_env_file',
  'changed_pyproject_toml',
  'changed_gitignore',
])

type MeasuredExpectation = {
  model: string
  read: number | null
  measuredInput: number | null
  tokenIn: number
}

type FixtureRow = {
  model: string
  provider?: string
  input_tokens: number
  cache_read_input_tokens: number | null
  end_time: string | null
  provider_cache_status?: string | null
  provider_cache_miss?: boolean | null
  provider_cache_miss_reason?: string | null
  metadata?: Record<string, unknown>
}

const measuredCases: MeasuredExpectation[] = [
  { model: 'valid-singleton', read: 40, measuredInput: 100, tokenIn: 100 },
  { model: 'clockless-map', read: 40, measuredInput: 100, tokenIn: 100 },
  { model: 'xai-real', read: 128, measuredInput: 200, tokenIn: 200 },
  { model: 'xai-compat', read: 16, measuredInput: 64, tokenIn: 64 },
  {
    model: 'unfinished-historical',
    read: null,
    measuredInput: null,
    tokenIn: 100,
  },
  { model: 'clock-null', read: null, measuredInput: null, tokenIn: 50 },
  { model: 'clock-invalid', read: null, measuredInput: null, tokenIn: 51 },
  { model: 'historical-positive', read: 5, measuredInput: 8, tokenIn: 8 },
  { model: 'historical-miss', read: 0, measuredInput: 3, tokenIn: 3 },
  { model: 'column-zero', read: null, measuredInput: null, tokenIn: 5 },
  { model: 'historical-retry', read: null, measuredInput: null, tokenIn: 10 },
  { model: 'historical-proxy', read: null, measuredInput: null, tokenIn: 11 },
  { model: 'side-channel', read: null, measuredInput: null, tokenIn: 12 },
  { model: 'xai-hit-other', read: null, measuredInput: 999, tokenIn: 200 },
  { model: 'non-xai-hit', read: null, measuredInput: 999, tokenIn: 200 },
]

const nullsTheGroup = new Set(['xai-hit-other', 'non-xai-hit'])

function evidenceInput(count: number) {
  return { presence: 'present', count }
}

function evidenceRead(count: number) {
  return { presence: 'present', count }
}

const fixtureRows: FixtureRow[] = [
  {
    model: 'valid-singleton',
    input_tokens: 100,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: {
      pc16_cache_evidence_v1: {
        schema_version: 1,
        input: evidenceInput(100),
        cached_read: evidenceRead(40),
      },
    },
  },
  {
    model: 'clockless-map',
    input_tokens: 100,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: {
      pc16_cache_evidence_v1: {
        schema_version: 1,
        attempts: {
          primary: {
            dispatch_kind: 'primary',
            terminal_outcome: 'completed',
            input: evidenceInput(100),
            cached_read: evidenceRead(40),
          },
          retry: {
            dispatch_kind: 'retry',
            terminal_outcome: 'completed',
            input: evidenceInput(999),
            cached_read: evidenceRead(999),
          },
        },
      },
    },
  },
  {
    model: 'xai-real',
    provider: 'xai',
    input_tokens: 200,
    cache_read_input_tokens: 128,
    end_time: ENDED,
    provider_cache_status: 'hit',
    provider_cache_miss: true,
    provider_cache_miss_reason: 'partial_cache_hit',
    metadata: {
      pc16_cache_evidence_v1: {
        schema_version: 1,
        input: evidenceInput(999),
      },
    },
  },
  {
    model: 'xai-compat',
    provider: 'xai',
    input_tokens: 64,
    cache_read_input_tokens: 16,
    end_time: ENDED,
    provider_cache_status: 'partial_cache_hit',
    metadata: {
      pc16_cache_evidence_v1: {
        schema_version: 1,
        input: evidenceInput(999),
      },
    },
  },
  {
    model: 'unfinished-historical',
    input_tokens: 100,
    cache_read_input_tokens: 60,
    end_time: null,
    metadata: {},
  },
  {
    model: 'clock-null',
    input_tokens: 50,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: {
      pc16_cache_evidence_v1: {
        schema_version: 1,
        attempts: {
          primary: {
            dispatch_kind: 'primary',
            completed_at: null,
            input: evidenceInput(88),
            cached_read: evidenceRead(77),
          },
        },
      },
    },
  },
  {
    model: 'clock-invalid',
    input_tokens: 51,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: {
      pc16_cache_evidence_v1: {
        schema_version: 1,
        attempts: {
          primary: {
            dispatch_kind: 'primary',
            completed_at: 'not-a-clock',
            input: evidenceInput(88),
            cached_read: evidenceRead(77),
          },
        },
      },
    },
  },
  {
    model: 'historical-positive',
    input_tokens: 8,
    cache_read_input_tokens: 5,
    end_time: ENDED,
    metadata: {},
  },
  {
    model: 'historical-miss',
    input_tokens: 3,
    cache_read_input_tokens: 0,
    end_time: ENDED,
    provider_cache_status: 'miss',
    provider_cache_miss: true,
    provider_cache_miss_reason: 'cached_tokens_reported_zero',
    metadata: {},
  },
  {
    model: 'column-zero',
    input_tokens: 5,
    cache_read_input_tokens: 0,
    end_time: ENDED,
    metadata: {},
  },
  {
    model: 'historical-retry',
    input_tokens: 10,
    cache_read_input_tokens: 60,
    end_time: ENDED,
    metadata: { dispatch_kind: 'retry' },
  },
  {
    model: 'historical-proxy',
    input_tokens: 11,
    cache_read_input_tokens: 60,
    end_time: ENDED,
    metadata: { native_state: 'proxy_response_cache' },
  },
  {
    model: 'side-channel',
    input_tokens: 12,
    cache_read_input_tokens: 60,
    end_time: ENDED,
    metadata: { grok_side_channel: true },
  },
  {
    model: 'xai-hit-other',
    provider: 'xai',
    input_tokens: 200,
    cache_read_input_tokens: 128,
    end_time: ENDED,
    provider_cache_status: 'hit',
    provider_cache_miss: true,
    provider_cache_miss_reason: 'other',
    metadata: {
      pc16_cache_evidence_v1: {
        schema_version: 1,
        input: evidenceInput(999),
      },
    },
  },
  {
    model: 'non-xai-hit',
    provider: 'anthropic',
    input_tokens: 200,
    cache_read_input_tokens: 128,
    end_time: ENDED,
    provider_cache_status: 'hit',
    provider_cache_miss: true,
    provider_cache_miss_reason: 'partial_cache_hit',
    metadata: {
      pc16_cache_evidence_v1: {
        schema_version: 1,
        input: evidenceInput(999),
      },
    },
  },
]

function docker(args: string[], allowFailure = false) {
  try {
    return execFileSync('docker', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    if (allowFailure) return ''
    throw error
  }
}

function columnType(name: string) {
  if (name === 'metadata') return 'jsonb'
  if (BOOLEAN_COLUMNS.has(name)) return 'boolean'
  if (name === 'created_at' || name === 'start_time' || name === 'end_time') {
    return 'timestamptz'
  }
  if (
    name !== 'reasoning_tokens_source' &&
    /_(tokens|count|ms|usd|score|pct)($|_)/.test(name)
  ) {
    return 'double precision'
  }
  return 'text'
}

function sessionHistoryColumns(sqlText: string) {
  const names = new Set<string>(['metadata'])
  for (const match of sqlText.matchAll(/\bsh\.([a-z_][a-z0-9_]*)/g)) {
    names.add(match[1])
  }
  return [...names]
}

function assertSqlIdentifier(name: string) {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
    throw new Error(`unexpected column ${name}`)
  }
}

function numberOrNull(value: unknown) {
  if (value === null || value === undefined) return null
  const number = Number(value)
  if (!Number.isFinite(number)) {
    throw new Error(`non-finite SQL number ${String(value)}`)
  }
  return number
}

function measuredFields(row: Record<string, unknown>) {
  return {
    read: numberOrNull(row.token_cache_input),
    measuredInput: numberOrNull(row.token_cache_measured_input),
    tokenIn: numberOrNull(row.token_in),
  }
}

describe('measured cache builders on throwaway PostgreSQL', () => {
  const containerName = `pc16-d1519-cache-${process.pid}-${Math.random().toString(16).slice(2)}`
  let client: pg.Client | null = null

  beforeAll(async () => {
    docker(['rm', '-f', containerName], true)
    docker([
      'run',
      '-d',
      '--name',
      containerName,
      '--rm',
      '-e',
      'POSTGRES_HOST_AUTH_METHOD=trust',
      '-e',
      'POSTGRES_PASSWORD=postgres',
      '-p',
      '127.0.0.1::5432',
      'postgres:17-alpine',
    ])
    let ready = false
    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        docker([
          'exec',
          containerName,
          'pg_isready',
          '-U',
          'postgres',
          '-d',
          'postgres',
        ])
        ready = true
        break
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    }
    if (!ready) {
      throw new Error(
        `throwaway PostgreSQL ${containerName} did not become ready`
      )
    }
    const mapping = docker(['port', containerName, '5432/tcp']).trim()
    const port = Number(mapping.split(':').at(-1))
    if (!Number.isInteger(port) || port < 1) {
      throw new Error(
        `could not read throwaway PostgreSQL port from ${mapping}`
      )
    }
    client = new pg.Client({
      host: '127.0.0.1',
      port,
      user: 'postgres',
      password: 'postgres',
      database: 'postgres',
    })
    await client.connect()
    await client.query("SET statement_timeout = '60s'")
    const probe = buildSummaryQuery(
      new URLSearchParams({ from: FROM, to: TO, model: 'valid-singleton' })
    )
    const usage = buildUsageQuery(
      new URLSearchParams({
        from: FROM,
        to: TO,
        model: 'valid-singleton',
        group_by: 'model',
        limit: '20',
      })
    )
    const columns = sessionHistoryColumns(`${probe.sql}\n${usage.sql}`)
    const definitions = columns.map((name) => {
      assertSqlIdentifier(name)
      return `${name} ${columnType(name)}`
    })
    await client.query(
      `CREATE TABLE public.session_history (\n${definitions.join(',\n')}\n)`
    )
    for (const row of fixtureRows) {
      await client.query(
        `INSERT INTO public.session_history (
          created_at, start_time, end_time, provider, model, call_type,
          input_tokens, output_tokens, cache_read_input_tokens,
          provider_cache_status, provider_cache_miss, provider_cache_miss_reason,
          metadata
        ) VALUES (
          $1, $1, $2, $3, $4, 'responses',
          $5, 0, $6,
          $7, $8, $9,
          $10::jsonb
        )`,
        [
          STARTED,
          row.end_time,
          row.provider ?? 'anthropic',
          row.model,
          row.input_tokens,
          row.cache_read_input_tokens,
          row.provider_cache_status ?? null,
          row.provider_cache_miss ?? null,
          row.provider_cache_miss_reason ?? null,
          JSON.stringify(row.metadata ?? {}),
        ]
      )
    }
  }, 60_000)

  afterAll(async () => {
    if (client) {
      await client.end().catch(() => undefined)
      client = null
    }
    docker(['rm', '-f', containerName], true)
  })

  function requireClient() {
    if (!client) throw new Error('throwaway PostgreSQL client is not connected')
    return client
  }

  async function runQuery(sql: string, values: unknown[]) {
    return requireClient().query(sql, values)
  }

  async function summaryFor(models: string[]) {
    const query = buildSummaryQuery(
      new URLSearchParams({
        from: FROM,
        to: TO,
        model: models.join(','),
      })
    )
    const result = await runQuery(query.sql, query.values)
    expect(result.rows).toHaveLength(1)
    return result.rows[0] as Record<string, unknown>
  }

  async function usageByModel(models: string[]) {
    const query = buildUsageQuery(
      new URLSearchParams({
        from: FROM,
        to: TO,
        model: models.join(','),
        group_by: 'model',
        limit: '100',
      })
    )
    const result = await runQuery(query.sql, query.values)
    const byModel = new Map<string, Record<string, unknown>>()
    for (const row of result.rows) {
      const record = row as Record<string, unknown>
      byModel.set(String(record.model), record)
    }
    return byModel
  }

  test('summary and usage keep the measured rows and the general token column', async () => {
    const models = measuredCases.map((entry) => entry.model)
    const usage = await usageByModel(models)
    expect([...usage.keys()].sort()).toEqual([...models].sort())
    for (const entry of measuredCases) {
      const summary = measuredFields(await summaryFor([entry.model]))
      const grouped = measuredFields(usage.get(entry.model) ?? {})
      expect(summary, entry.model).toEqual({
        read: entry.read,
        measuredInput: entry.measuredInput,
        tokenIn: entry.tokenIn,
      })
      expect(grouped, entry.model).toEqual(summary)
    }

    const retained = measuredCases.filter(
      (entry) => !nullsTheGroup.has(entry.model)
    )
    const combined = measuredFields(
      await summaryFor(retained.map((entry) => entry.model))
    )
    const combinedUsage = await usageByModel(
      retained.map((entry) => entry.model)
    )
    const usageTotals = {
      read: 0,
      measuredInput: 0,
      tokenIn: 0,
    }
    for (const row of combinedUsage.values()) {
      const fields = measuredFields(row)
      usageTotals.read += fields.read ?? 0
      usageTotals.measuredInput += fields.measuredInput ?? 0
      usageTotals.tokenIn += fields.tokenIn ?? 0
    }
    expect(combined).toEqual({
      read: retained.reduce((sum, entry) => sum + (entry.read ?? 0), 0),
      measuredInput: retained.reduce(
        (sum, entry) => sum + (entry.measuredInput ?? 0),
        0
      ),
      tokenIn: retained.reduce((sum, entry) => sum + entry.tokenIn, 0),
    })
    expect(combined.read).toBe(229)
    expect(combined.measuredInput).toBe(475)
    expect(combined.tokenIn).toBe(714)
    expect(usageTotals).toEqual(combined)
    expect(combined.read).not.toBe(229 + 60)
    expect(combined.measuredInput).not.toBe(475 + 100)
  }, 60_000)
})
