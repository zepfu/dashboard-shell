/**
 * Executes buildSummaryQuery and buildUsageQuery against one throwaway
 * PostgreSQL database. The container is removed when the file finishes.
 *
 * Default `pnpm test` loads this file and skips the suite. Opt in with:
 * PC16_MEASURED_CACHE_PG=1 pnpm exec vitest run --project server server/report-service-measured-cache.fixture.test.ts
 */
import { execFileSync } from 'node:child_process'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { buildSummaryQuery, buildUsageQuery } from './report-service.mjs'

const FROM = '2026-05-01'
const TO = '2026-05-08'
const STARTED = '2026-05-02T15:00:00.000Z'
const ENDED = '2026-05-02T15:00:01.000Z'
const VALID_CLOCK = 1_710_000_001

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
  nullsGroup?: boolean
}

type FixtureRow = {
  model: string
  provider?: string
  call_type?: string
  empty_completion_failure?: boolean | null
  input_tokens: number
  cache_read_input_tokens: number | null
  end_time: string | null
  provider_cache_status?: string | null
  provider_cache_miss?: boolean | null
  provider_cache_miss_reason?: string | null
  metadata?: Record<string, unknown>
}

const xaiExcludedModels = [
  'xai-kind-retry',
  'xai-kind-retry-map',
  'xai-kind-fallback',
  'xai-kind-fallback-map',
  'xai-outcome-failed',
  'xai-outcome-failed-map',
  'xai-outcome-incomplete',
  'xai-outcome-incomplete-map',
  'xai-outcome-unsent',
  'xai-outcome-unsent-map',
  'xai-native-proxy',
  'xai-native-proxy-map',
  'xai-timing-side-channel',
  'xai-timing-side-channel-map',
  'xai-empty-completion',
  'xai-empty-completion-map',
  'xai-call-embedding',
  'xai-call-embedding-map',
]

const measuredCases: MeasuredExpectation[] = [
  { model: 'valid-singleton', read: 40, measuredInput: 100, tokenIn: 100 },
  { model: 'clockless-map', read: 40, measuredInput: 100, tokenIn: 100 },
  { model: 'xai-real', read: 128, measuredInput: 200, tokenIn: 200 },
  { model: 'xai-compat', read: 16, measuredInput: 64, tokenIn: 64 },
  { model: 'grok-exact', read: 9, measuredInput: 30, tokenIn: 30 },
  {
    model: 'unfinished-historical',
    read: null,
    measuredInput: null,
    tokenIn: 100,
  },
  { model: 'clock-null', read: null, measuredInput: null, tokenIn: 50 },
  { model: 'clock-invalid', read: null, measuredInput: null, tokenIn: 51 },
  { model: 'started-null', read: null, measuredInput: null, tokenIn: 100 },
  { model: 'started-invalid', read: null, measuredInput: null, tokenIn: 100 },
  { model: 'historical-positive', read: 5, measuredInput: 8, tokenIn: 8 },
  { model: 'historical-miss', read: 0, measuredInput: 3, tokenIn: 3 },
  {
    model: 'historical-zero-open',
    read: null,
    measuredInput: null,
    tokenIn: 100,
  },
  { model: 'column-zero', read: null, measuredInput: null, tokenIn: 5 },
  { model: 'historical-retry', read: null, measuredInput: null, tokenIn: 10 },
  { model: 'historical-proxy', read: null, measuredInput: null, tokenIn: 11 },
  { model: 'side-channel', read: null, measuredInput: null, tokenIn: 12 },
  { model: 'xai-hit-other', read: null, measuredInput: null, tokenIn: 200 },
  { model: 'non-xai-hit', read: null, measuredInput: null, tokenIn: 200 },
  { model: 'provider-x-dot-ai', read: null, measuredInput: null, tokenIn: 200 },
  {
    model: 'provider-xai-prefix',
    read: null,
    measuredInput: null,
    tokenIn: 200,
  },
  {
    model: 'provider-grok-prefix',
    read: null,
    measuredInput: null,
    tokenIn: 200,
  },
  { model: 'resolved-xai', read: 128, measuredInput: 200, tokenIn: 200 },
  { model: 'resolved-openai', read: null, measuredInput: null, tokenIn: 200 },
  {
    model: 'zero-explicit-without-presence',
    read: null,
    measuredInput: null,
    tokenIn: 100,
  },
  {
    model: 'zero-present-not-explicit',
    read: null,
    measuredInput: null,
    tokenIn: 100,
  },
  { model: 'native-explicit-zero', read: 0, measuredInput: 100, tokenIn: 100 },
  {
    model: 'unknown-input-only',
    read: null,
    measuredInput: null,
    tokenIn: 100,
  },
  { model: 'map-hit-unknown', read: 40, measuredInput: 100, tokenIn: 250 },
  {
    model: 'hit-missing-input',
    read: null,
    measuredInput: null,
    tokenIn: 100,
    nullsGroup: true,
  },
  {
    model: 'map-incomplete-hit',
    read: null,
    measuredInput: null,
    tokenIn: 50,
    nullsGroup: true,
  },
  ...xaiExcludedModels.map((model) => ({
    model,
    read: null,
    measuredInput: null,
    tokenIn: 200,
  })),
  {
    model: 'absent-started-key',
    read: 40,
    measuredInput: 100,
    tokenIn: 100,
  },
  {
    model: 'absent-started-key-map',
    read: 40,
    measuredInput: 100,
    tokenIn: 100,
  },
]

function evidenceInput(count: number) {
  return { presence: 'present', count }
}

function evidenceRead(count: number) {
  return { presence: 'present', count }
}

function evidenceEnvelope(body: Record<string, unknown>) {
  return {
    pc16_cache_evidence_v1: {
      schema_version: 1,
      ...body,
    },
  }
}

function partialXaiMetadata(nativeInput: number, resolvedProvider?: string) {
  return evidenceEnvelope({
    ...(resolvedProvider ? { resolved_provider: resolvedProvider } : {}),
    input: evidenceInput(nativeInput),
  })
}

function excludedXaiRow(
  model: string,
  shape: 'singleton' | 'map',
  extra: {
    attempt?: Record<string, unknown>
    call_type?: string
    empty_completion_failure?: boolean
  } = {}
): FixtureRow {
  const body = {
    input: evidenceInput(999),
    ...extra.attempt,
  }
  return {
    model,
    provider: 'xai',
    call_type: extra.call_type,
    empty_completion_failure: extra.empty_completion_failure,
    input_tokens: 200,
    cache_read_input_tokens: 128,
    end_time: ENDED,
    provider_cache_status: 'hit',
    provider_cache_miss: true,
    provider_cache_miss_reason: 'partial_cache_hit',
    metadata:
      shape === 'map'
        ? evidenceEnvelope({ attempts: { only: body } })
        : evidenceEnvelope(body),
  }
}

const fixtureRows: FixtureRow[] = [
  {
    model: 'valid-singleton',
    input_tokens: 100,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: evidenceEnvelope({
      input: evidenceInput(100),
      cached_read: evidenceRead(40),
    }),
  },
  {
    model: 'clockless-map',
    input_tokens: 100,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: evidenceEnvelope({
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
    }),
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
    metadata: partialXaiMetadata(999),
  },
  {
    model: 'xai-compat',
    provider: 'xai',
    input_tokens: 64,
    cache_read_input_tokens: 16,
    end_time: ENDED,
    provider_cache_status: 'partial_cache_hit',
    metadata: partialXaiMetadata(999),
  },
  {
    model: 'grok-exact',
    provider: 'grok',
    input_tokens: 30,
    cache_read_input_tokens: 9,
    end_time: ENDED,
    provider_cache_status: 'hit',
    provider_cache_miss: true,
    provider_cache_miss_reason: 'partial_cache_hit',
    metadata: partialXaiMetadata(999),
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
    metadata: evidenceEnvelope({
      attempts: {
        primary: {
          dispatch_kind: 'primary',
          completed_at: null,
          input: evidenceInput(88),
          cached_read: evidenceRead(77),
        },
      },
    }),
  },
  {
    model: 'clock-invalid',
    input_tokens: 51,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: evidenceEnvelope({
      attempts: {
        primary: {
          dispatch_kind: 'primary',
          completed_at: 'not-a-clock',
          input: evidenceInput(88),
          cached_read: evidenceRead(77),
        },
      },
    }),
  },
  {
    model: 'started-null',
    input_tokens: 100,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: evidenceEnvelope({
      started_at: null,
      completed_at: VALID_CLOCK,
      input: evidenceInput(100),
      cached_read: evidenceRead(40),
    }),
  },
  {
    model: 'started-invalid',
    input_tokens: 100,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: evidenceEnvelope({
      started_at: 'not-a-clock',
      completed_at: VALID_CLOCK,
      input: evidenceInput(100),
      cached_read: evidenceRead(40),
    }),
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
    model: 'historical-zero-open',
    input_tokens: 100,
    cache_read_input_tokens: 0,
    end_time: null,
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
    metadata: partialXaiMetadata(999),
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
    metadata: partialXaiMetadata(999),
  },
  {
    model: 'provider-x-dot-ai',
    provider: 'x.ai',
    input_tokens: 200,
    cache_read_input_tokens: 128,
    end_time: ENDED,
    provider_cache_status: 'hit',
    provider_cache_miss: true,
    provider_cache_miss_reason: 'partial_cache_hit',
    metadata: partialXaiMetadata(999),
  },
  {
    model: 'provider-xai-prefix',
    provider: 'xai/models',
    input_tokens: 200,
    cache_read_input_tokens: 128,
    end_time: ENDED,
    provider_cache_status: 'hit',
    provider_cache_miss: true,
    provider_cache_miss_reason: 'partial_cache_hit',
    metadata: partialXaiMetadata(999),
  },
  {
    model: 'provider-grok-prefix',
    provider: 'grok/models',
    input_tokens: 200,
    cache_read_input_tokens: 128,
    end_time: ENDED,
    provider_cache_status: 'hit',
    provider_cache_miss: true,
    provider_cache_miss_reason: 'partial_cache_hit',
    metadata: partialXaiMetadata(999),
  },
  {
    model: 'resolved-xai',
    provider: 'openai',
    input_tokens: 200,
    cache_read_input_tokens: 128,
    end_time: ENDED,
    provider_cache_status: 'hit',
    provider_cache_miss: true,
    provider_cache_miss_reason: 'partial_cache_hit',
    metadata: partialXaiMetadata(999, 'xai'),
  },
  {
    model: 'resolved-openai',
    provider: 'xai',
    input_tokens: 200,
    cache_read_input_tokens: 128,
    end_time: ENDED,
    provider_cache_status: 'hit',
    provider_cache_miss: true,
    provider_cache_miss_reason: 'partial_cache_hit',
    metadata: partialXaiMetadata(999, 'openai'),
  },
  {
    model: 'zero-explicit-without-presence',
    input_tokens: 100,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: evidenceEnvelope({
      input: evidenceInput(100),
      cached_read: { state: 'explicit_zero', count: 0 },
    }),
  },
  {
    model: 'zero-present-not-explicit',
    input_tokens: 100,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: evidenceEnvelope({
      input: evidenceInput(100),
      cached_read: { presence: 'present', count: 0 },
    }),
  },
  {
    model: 'native-explicit-zero',
    input_tokens: 100,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: evidenceEnvelope({
      input: evidenceInput(100),
      cached_read: { presence: 'present', state: 'explicit_zero', count: 0 },
    }),
  },
  {
    model: 'unknown-input-only',
    input_tokens: 100,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: evidenceEnvelope({
      input: evidenceInput(100),
    }),
  },
  {
    model: 'map-hit-unknown',
    input_tokens: 250,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: evidenceEnvelope({
      attempts: {
        primary: {
          dispatch_kind: 'primary',
          input: evidenceInput(100),
          cached_read: evidenceRead(40),
        },
        other: {
          dispatch_kind: 'primary',
          input: evidenceInput(100),
          cached_read: { presence: 'present', count: 0 },
        },
      },
    }),
  },
  {
    model: 'hit-missing-input',
    input_tokens: 100,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: evidenceEnvelope({
      cached_read: evidenceRead(40),
    }),
  },
  {
    model: 'map-incomplete-hit',
    input_tokens: 50,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: evidenceEnvelope({
      attempts: {
        primary: {
          dispatch_kind: 'primary',
          input: evidenceInput(100),
          cached_read: evidenceRead(40),
        },
        second: {
          dispatch_kind: 'primary',
          cached_read: evidenceRead(5),
        },
      },
    }),
  },
  excludedXaiRow('xai-kind-retry', 'singleton', {
    attempt: { dispatch_kind: 'retry' },
  }),
  excludedXaiRow('xai-kind-retry-map', 'map', {
    attempt: { dispatch_kind: 'retry' },
  }),
  excludedXaiRow('xai-kind-fallback', 'singleton', {
    attempt: { dispatch_kind: 'fallback' },
  }),
  excludedXaiRow('xai-kind-fallback-map', 'map', {
    attempt: { dispatch_kind: 'fallback' },
  }),
  excludedXaiRow('xai-outcome-failed', 'singleton', {
    attempt: { terminal_outcome: 'failed' },
  }),
  excludedXaiRow('xai-outcome-failed-map', 'map', {
    attempt: { terminal_outcome: 'failed' },
  }),
  excludedXaiRow('xai-outcome-incomplete', 'singleton', {
    attempt: { terminal_outcome: 'incomplete' },
  }),
  excludedXaiRow('xai-outcome-incomplete-map', 'map', {
    attempt: { terminal_outcome: 'incomplete' },
  }),
  excludedXaiRow('xai-outcome-unsent', 'singleton', {
    attempt: { terminal_outcome: 'unsent' },
  }),
  excludedXaiRow('xai-outcome-unsent-map', 'map', {
    attempt: { terminal_outcome: 'unsent' },
  }),
  excludedXaiRow('xai-native-proxy', 'singleton', {
    attempt: { native_state: 'proxy_response_cache' },
  }),
  excludedXaiRow('xai-native-proxy-map', 'map', {
    attempt: { native_state: 'proxy_response_cache' },
  }),
  excludedXaiRow('xai-timing-side-channel', 'singleton', {
    attempt: {
      classification: { timing_only_side_channel: true },
    },
  }),
  excludedXaiRow('xai-timing-side-channel-map', 'map', {
    attempt: {
      classification: { timing_only_side_channel: true },
    },
  }),
  excludedXaiRow('xai-empty-completion', 'singleton', {
    empty_completion_failure: true,
  }),
  excludedXaiRow('xai-empty-completion-map', 'map', {
    empty_completion_failure: true,
  }),
  excludedXaiRow('xai-call-embedding', 'singleton', {
    call_type: 'embedding',
  }),
  excludedXaiRow('xai-call-embedding-map', 'map', {
    call_type: 'embedding',
  }),
  {
    model: 'absent-started-key',
    input_tokens: 100,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: evidenceEnvelope({
      completed_at: VALID_CLOCK,
      input: evidenceInput(100),
      cached_read: evidenceRead(40),
    }),
  },
  {
    model: 'absent-started-key-map',
    input_tokens: 100,
    cache_read_input_tokens: null,
    end_time: ENDED,
    metadata: evidenceEnvelope({
      attempts: {
        primary: {
          dispatch_kind: 'primary',
          completed_at: VALID_CLOCK,
          input: evidenceInput(100),
          cached_read: evidenceRead(40),
        },
      },
    }),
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

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

const runMeasuredCachePg = process.env.PC16_MEASURED_CACHE_PG === '1'

describe.runIf(runMeasuredCachePg)(
  'measured cache builders on throwaway PostgreSQL',
  () => {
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
      let lastError: unknown = null
      for (let attempt = 0; attempt < 60; attempt += 1) {
        let mapping: string
        try {
          mapping = docker(['port', containerName, '5432/tcp']).trim()
        } catch (error) {
          lastError = error
          await sleep(500)
          continue
        }
        const published = mapping.split('\n')[0]?.trim() ?? ''
        if (!published.startsWith('127.0.0.1:')) {
          throw new Error(
            `throwaway PostgreSQL must publish on 127.0.0.1 only, got ${published || 'no mapping'}`
          )
        }
        const port = Number(published.slice('127.0.0.1:'.length))
        if (!Number.isInteger(port) || port < 1) {
          throw new Error(
            `could not read throwaway PostgreSQL port from ${published}`
          )
        }
        const probe = new pg.Client({
          host: '127.0.0.1',
          port,
          user: 'postgres',
          password: 'postgres',
          database: 'postgres',
        })
        try {
          await probe.connect()
          await probe.query('SELECT 1')
          client = probe
          break
        } catch (error) {
          lastError = error
          await probe.end().catch(() => undefined)
          await sleep(500)
        }
      }
      if (!client) {
        throw new Error(
          `throwaway PostgreSQL ${containerName} did not accept SELECT 1: ${String(lastError)}`
        )
      }
      await client.query("SET statement_timeout = '60s'")
      const probeQuery = buildSummaryQuery(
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
      const columns = sessionHistoryColumns(`${probeQuery.sql}\n${usage.sql}`)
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
          empty_completion_failure,
          metadata
        ) VALUES (
          $1, $1, $2, $3, $4, $5,
          $6, 0, $7,
          $8, $9, $10,
          $11,
          $12::jsonb
        )`,
          [
            STARTED,
            row.end_time,
            row.provider ?? 'anthropic',
            row.model,
            row.call_type ?? 'responses',
            row.input_tokens,
            row.cache_read_input_tokens,
            row.provider_cache_status ?? null,
            row.provider_cache_miss ?? null,
            row.provider_cache_miss_reason ?? null,
            row.empty_completion_failure ?? null,
            JSON.stringify(row.metadata ?? {}),
          ]
        )
      }
    }, 120_000)

    afterAll(async () => {
      if (client) {
        await client.end().catch(() => undefined)
        client = null
      }
      docker(['rm', '-f', containerName], true)
    }, 120_000)

    function requireClient() {
      if (!client)
        throw new Error('throwaway PostgreSQL client is not connected')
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

    test('summary and usage keep measured hits and leave unknowns out', async () => {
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

      const combinedModels = measuredCases.filter((entry) => !entry.nullsGroup)
      const combined = measuredFields(
        await summaryFor(combinedModels.map((entry) => entry.model))
      )
      const combinedUsage = await usageByModel(
        combinedModels.map((entry) => entry.model)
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
        read: combinedModels.reduce((sum, entry) => sum + (entry.read ?? 0), 0),
        measuredInput: combinedModels.reduce(
          (sum, entry) => sum + (entry.measuredInput ?? 0),
          0
        ),
        tokenIn: combinedModels.reduce((sum, entry) => sum + entry.tokenIn, 0),
      })
      expect(usageTotals).toEqual(combined)
    }, 120_000)

    test('a hit missing input nulls the summary ratio and not a sibling model', async () => {
      const models = [
        'valid-singleton',
        'hit-missing-input',
        'map-incomplete-hit',
      ]
      const summary = measuredFields(await summaryFor(models))
      expect(summary).toEqual({
        read: null,
        measuredInput: null,
        tokenIn: 250,
      })
      const usage = await usageByModel(models)
      expect(measuredFields(usage.get('valid-singleton') ?? {})).toEqual({
        read: 40,
        measuredInput: 100,
        tokenIn: 100,
      })
      expect(measuredFields(usage.get('hit-missing-input') ?? {})).toEqual({
        read: null,
        measuredInput: null,
        tokenIn: 100,
      })
      expect(measuredFields(usage.get('map-incomplete-hit') ?? {})).toEqual({
        read: null,
        measuredInput: null,
        tokenIn: 50,
      })
    }, 120_000)
  }
)
