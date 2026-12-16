/**
 * D1-451 Wave 4 — provider-metrics (C3 headline p95, C4 packet_loss).
 */
import { describe, expect, test } from 'vitest'
import type {
  UsageReportProviderLatencyHealthRow,
  UsageReportRow,
  UsageReportSummary,
} from '../api/usage-report'
import { padHealthCells } from './health-cells'
import { buildAggregateMetrics, buildProviderMetrics } from './provider-metrics'

function healthRow(
  overrides: Partial<UsageReportProviderLatencyHealthRow>
): UsageReportProviderLatencyHealthRow {
  return {
    bucket_start: '2026-05-20T12:00:00.000Z',
    environment: 'production',
    provider: 'openai',
    model: 'gpt-a',
    model_group: 'gpt',
    requests: 10,
    passive_latency_sample_status: 'ok',
    upstream_p50_ms: 100,
    upstream_p95_ms: 200,
    upstream_p99_ms: 300,
    total_p95_ms: 200,
    proxy_processing_p95_ms: null,
    missing_upstream_latency: 0,
    provider_error_events: 0,
    rate_limit_events: 0,
    capacity_events: 0,
    provider_5xx_events: 0,
    provider_timeout_events: 0,
    network_error_events: 0,
    auth_failed_events: 0,
    adapter_error_events: 0,
    status_probe_count: 0,
    status_probe_success_pct: null,
    status_probe_p95_ms: null,
    provider_ping_avg_ms: null,
    provider_ping_packet_loss_pct: null,
    control_ping_avg_ms: null,
    control_packet_loss_pct: null,
    control_probe_success_pct: null,
    provider_ping_minus_control_ms: null,
    dns_failures: 0,
    tcp_failures: 0,
    tls_failures: 0,
    icmp_failures: 0,
    probed_endpoints: null,
    status_error_classes: null,
    min_remaining_pct: null,
    max_remaining_pct: null,
    next_expected_reset_at: null,
    quota_keys: null,
    request_period_start: null,
    request_period_end: null,
    ...overrides,
  }
}

describe('D1-451 C3 — headline p95 = newest-bucket max', () => {
  test('test_build_provider_metrics_p95_max_in_newest_bucket_not_first_tuple', () => {
    const newest = '2026-05-20T12:00:00.000Z'
    const older = '2026-05-20T11:55:00.000Z'
    const rows = [
      healthRow({
        bucket_start: newest,
        model: 'tuple-first',
        upstream_p95_ms: 100,
        total_p95_ms: 100,
      }),
      healthRow({
        bucket_start: newest,
        model: 'tuple-second',
        upstream_p95_ms: 900,
        total_p95_ms: 900,
      }),
      healthRow({
        bucket_start: older,
        model: 'old-high',
        upstream_p95_ms: 5000,
        total_p95_ms: 5000,
      }),
    ]

    const metrics = buildProviderMetrics('openai', rows, [])
    const cells = padHealthCells(rows, 'openai')

    expect(metrics.p95_ms).toBe(900)
    const newestCell = cells.at(-1)
    expect(newestCell?.rawP95Ms).toBe(900)
  })
})

describe('D1-451 C4 — packet_loss weighting or documented window', () => {
  test('test_packet_loss_recent_buckets_weighted_not_flat_mean', () => {
    const recent = '2026-05-20T12:00:00.000Z'
    const stale = '2026-05-19T00:00:00.000Z'
    const rows = [
      healthRow({
        bucket_start: recent,
        provider_ping_packet_loss_pct: 80,
        requests: 1,
      }),
      healthRow({
        bucket_start: stale,
        provider_ping_packet_loss_pct: 0,
        requests: 1,
      }),
      healthRow({
        bucket_start: stale,
        model: 'dup-stale',
        provider_ping_packet_loss_pct: 0,
        requests: 1,
      }),
    ]

    const metrics = buildProviderMetrics('openai', rows, [])
    const flatMean = (80 + 0 + 0) / 3
    expect(metrics.packet_loss_pct).not.toBeCloseTo(flatMean, 5)
    expect(metrics.packet_loss_pct).toBeGreaterThan(50)
  })
})

test('D1-498 aggregate metrics retain Anthropic health contributions', () => {
  const healthRows = [
    healthRow({
      provider: 'openai',
      requests: 3,
      upstream_p95_ms: 100,
      total_p95_ms: 100,
    }),
    healthRow({
      provider: 'anthropic',
      requests: 7,
      upstream_p95_ms: 200,
      total_p95_ms: 200,
      provider_error_events: 2,
    }),
  ]
  const summary: UsageReportSummary = {
    traces: 12,
    token_in: 1200,
    token_out: 600,
    token_cache_input: 40,
    token_cache_measured_input: 30,
    token_cache_creation: 20,
    token_reasoning_reported: 10,
    token_reasoning_estimated: 5,
    token_total: 1800,
    usd_cost: 1.25,
    cache_miss_usd_cost: 0.15,
    tool_calls: 0,
    git_commit: 0,
    git_push: 0,
    period_start: '2026-05-20',
    period_end: '2026-05-21',
    latest_record_at: '2026-05-21T00:00:00.000Z',
  }

  const metrics = buildAggregateMetrics(healthRows, summary)

  expect(metrics.requests).toBe(10)
  expect(metrics.errors).toBe(2)
  expect(metrics.tokens_in).toBe(summary.token_in)
  expect(metrics.tokens_out).toBe(summary.token_out)
  expect(metrics.cost_usd).toBe(summary.usd_cost)
  expect(metrics.traces).toBe(summary.traces)
  expect(metrics.cache_input).toBe(summary.token_cache_input)
  expect(metrics.cache_creation).toBe(summary.token_cache_creation)
  expect(metrics.token_coverage).toEqual({
    tokens_in: 'complete',
    tokens_out: 'complete',
    cache_input: 'complete',
    cache_creation: 'complete',
  })
})

function usageRow(overrides: Partial<UsageReportRow> = {}): UsageReportRow {
  return {
    provider: 'openai',
    model: 'gpt-a',
    token_in: 0,
    token_out: 0,
    token_cache_input: 0,
    token_cache_creation: 0,
    traces: 1,
    usd_cost: 0,
    cache_miss_usd_cost: 0,
    token_reasoning_reported: 0,
    token_reasoning_estimated: 0,
    ...overrides,
  } as UsageReportRow
}

function summaryWith(
  overrides: Partial<UsageReportSummary>
): UsageReportSummary {
  return {
    traces: 1,
    token_in: 0,
    token_out: 0,
    token_cache_input: 0,
    token_cache_measured_input: 0,
    token_cache_creation: 0,
    token_reasoning_reported: 0,
    token_reasoning_estimated: 0,
    token_total: 0,
    usd_cost: 0,
    cache_miss_usd_cost: 0,
    tool_calls: 0,
    git_commit: 0,
    git_push: 0,
    period_start: '2026-05-20',
    period_end: '2026-05-21',
    latest_record_at: '2026-05-21T00:00:00.000Z',
    ...overrides,
  }
}

test('measured zero provider token totals stay zero', () => {
  const metrics = buildProviderMetrics(
    'openai',
    [],
    [usageRow(), usageRow({ model: 'gpt-b', token_in: -2 })]
  )

  expect(metrics.tokens_in).toBe(-2)
  expect(metrics.tokens_out).toBe(0)
  expect(metrics.cache_input).toBe(0)
  expect(metrics.cache_creation).toBe(0)
  expect(metrics.token_coverage).toEqual({
    tokens_in: 'complete',
    tokens_out: 'complete',
    cache_input: 'complete',
    cache_creation: 'complete',
  })
})

test('fully missing provider token totals stay null and are not zero', () => {
  const empty = buildProviderMetrics('openai', [], [])
  expect(empty.tokens_in).toBeNull()
  expect(empty.tokens_out).toBeNull()
  expect(empty.cache_input).toBeNull()
  expect(empty.cache_creation).toBeNull()
  expect(empty.tokens_in).not.toBe(0)
  expect(empty.cache_creation).not.toBe(0)
  expect(empty.token_coverage).toEqual({
    tokens_in: 'missing',
    tokens_out: 'missing',
    cache_input: 'missing',
    cache_creation: 'missing',
  })

  const missing = buildProviderMetrics(
    'openai',
    [],
    [
      usageRow({
        token_in: null,
        token_out: null,
        token_cache_input: null,
        token_cache_creation: null,
      }),
      usageRow({
        token_in: Number.NaN,
        token_out: Number.POSITIVE_INFINITY,
        token_cache_input: undefined,
        token_cache_creation: null,
      }),
    ]
  )
  expect(missing.tokens_in).toBeNull()
  expect(missing.tokens_out).toBeNull()
  expect(missing.cache_input).toBeNull()
  expect(missing.cache_creation).toBeNull()
  expect(missing.tokens_in).not.toBe(0)
  expect(missing.cache_creation).not.toBe(0)
  expect(missing.token_coverage.tokens_in).toBe('missing')
  expect(missing.token_coverage.cache_creation).toBe('missing')
})

test('mixed provider token totals keep the measured sum and stay partial', () => {
  const metrics = buildProviderMetrics(
    'openai',
    [],
    [
      usageRow({
        token_in: 0,
        token_out: null,
        token_cache_input: 4,
        token_cache_creation: Number.NaN,
      }),
      usageRow({
        token_in: null,
        token_out: 3,
        token_cache_input: null,
        token_cache_creation: 2,
      }),
    ]
  )

  expect(metrics.tokens_in).toBe(0)
  expect(metrics.tokens_out).toBe(3)
  expect(metrics.cache_input).toBe(4)
  expect(metrics.cache_creation).toBe(2)
  expect(metrics.token_coverage).toEqual({
    tokens_in: 'partial',
    tokens_out: 'partial',
    cache_input: 'partial',
    cache_creation: 'partial',
  })
  expect(metrics.token_coverage.tokens_in).not.toBe('complete')
  expect(metrics.token_coverage.cache_creation).not.toBe('complete')
})

test('tokens_in stays the general token_in when measured cache input differs', () => {
  const metrics = buildProviderMetrics(
    'openai',
    [],
    [
      usageRow({
        token_in: 200,
        token_cache_measured_input: 20,
      }),
    ]
  )
  expect(metrics.tokens_in).toBe(200)
  expect(metrics.tokens_in).not.toBe(20)

  const aggregate = buildAggregateMetrics(
    [],
    summaryWith({
      token_in: 200,
      token_cache_measured_input: 20,
    })
  )
  expect(aggregate.tokens_in).toBe(200)
  expect(aggregate.tokens_in).not.toBe(20)
})

test('aggregate summary token totals do not coerce missing values to zero', () => {
  const absent = buildAggregateMetrics([], undefined)
  expect(absent.tokens_in).toBeNull()
  expect(absent.tokens_out).toBeNull()
  expect(absent.cache_input).toBeNull()
  expect(absent.cache_creation).toBeNull()
  expect(absent.tokens_in).not.toBe(0)
  expect(absent.cache_creation).not.toBe(0)
  expect(absent.token_coverage).toEqual({
    tokens_in: 'missing',
    tokens_out: 'missing',
    cache_input: 'missing',
    cache_creation: 'missing',
  })

  const missing = buildAggregateMetrics(
    [],
    summaryWith({
      token_in: null,
      token_out: null,
      token_cache_input: null,
      token_cache_creation: Number.NaN,
    })
  )
  expect(missing.tokens_in).toBeNull()
  expect(missing.tokens_out).toBeNull()
  expect(missing.cache_input).toBeNull()
  expect(missing.cache_creation).toBeNull()
  expect(missing.tokens_in).not.toBe(0)
  expect(missing.cache_creation).not.toBe(0)
  expect(missing.token_coverage.cache_creation).toBe('missing')

  const zero = buildAggregateMetrics([], summaryWith({}))
  expect(zero.tokens_in).toBe(0)
  expect(zero.tokens_out).toBe(0)
  expect(zero.cache_input).toBe(0)
  expect(zero.cache_creation).toBe(0)
  expect(zero.token_coverage).toEqual({
    tokens_in: 'complete',
    tokens_out: 'complete',
    cache_input: 'complete',
    cache_creation: 'complete',
  })
})
