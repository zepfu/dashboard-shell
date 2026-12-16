/**
 * Unit tests for buildTopModels latency fallback (S1-11).
 *
 * Moved from phosphor-dashboard.test.tsx (fork-review E1).
 */
import { createElement } from 'react'
import { render } from '@testing-library/react'
import { describe, test, expect } from 'vitest'
import type {
  UsageReportProviderLatencyHealthRow,
  UsageReportProviderStatusUsageRow,
  UsageReportRow,
} from '../api/usage-report'
import { buildCurrentStats } from '../components/comparison-panel.helpers'
import type { ModelRow } from '../components/master-ledger-aggregation'
import { MasterLedgerTable } from '../components/master-ledger-table'
import { cachePctFromTokens } from './ledger-math'
import { buildModelRows, buildTopModels, deriveProviders } from './ledger-rows'

describe('S1-11 — buildTopModels falls back to total_p95_ms', () => {
  test('test_buildTopModels_falls_back_to_total_p95_ms', () => {
    const statusRows = [
      {
        provider: 'local',
        model: 'local-llama-3.3',
        traces: 20,
        token_total: 5000,
        usd_cost: 0.0,
      },
    ]
    const healthRows: UsageReportProviderLatencyHealthRow[] = [
      {
        bucket_start: '2026-05-18T23:00:00.000Z',
        environment: 'production',
        provider: 'local',
        model: 'local-llama-3.3',
        model_group: 'local',
        requests: 20,
        passive_latency_sample_status: 'ok',
        upstream_p50_ms: null,
        upstream_p95_ms: null,
        upstream_p99_ms: null,
        total_p95_ms: 150,
        proxy_processing_p95_ms: null,
        missing_upstream_latency: 20,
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
      },
    ]

    const top = buildTopModels(statusRows, 'local', healthRows)

    expect(top).toHaveLength(1)
    expect(top[0]?.model).toBe('local-llama-3.3')
    expect(top[0]?.p95_ms).toBe(150)
    expect(top[0]?.p95_ms).not.toBeNull()
  })
})

function cacheUsageRow(overrides: Partial<UsageReportRow>): UsageReportRow {
  const row = {
    provider: 'anthropic',
    model: 'claude',
    repository: 'repo',
    token_in: 100,
    token_cache_input: 0,
    token_cache_creation: 0,
    token_total: 100,
    traces: 1,
    usd_cost: 0,
    ...overrides,
  } as UsageReportRow
  if (!('token_cache_measured_input' in overrides)) {
    row.token_cache_measured_input = row.token_in
  }
  return row
}

describe('ledger cache reuse uses measured reads only', () => {
  const status = [
    {
      provider: 'anthropic',
      model: 'claude',
      traces: 2,
      token_total: 100,
      usd_cost: 0,
    },
  ] as UsageReportProviderStatusUsageRow[]

  test('cache creation does not increase the read ratio', () => {
    const [row] = buildModelRows(
      status,
      [],
      [
        cacheUsageRow({
          token_in: 100,
          token_cache_input: 25,
          token_cache_creation: 75,
        }),
      ],
      []
    )
    expect(row?.cache_toks).toBe(25)
    expect(row?.cache_pct).toBe(25)
    expect(row?.cache_pct).not.toBe(100)
    expect(row?.cache_writes).toBe(75)
    expect(row?.repositoryChildren[0]?.cache_toks).toBe(25)
    expect(row?.repositoryChildren[0]?.cache_pct).toBe(25)
    expect(row?.repositoryChildren[0]?.cache_writes).toBe(75)
  })

  test('a missing read stays unknown instead of becoming zero', () => {
    const [row] = buildModelRows(
      status,
      [],
      [
        cacheUsageRow({
          repository: 'repo-a',
          token_in: 100,
          token_cache_input: 40,
          token_cache_creation: 10,
        }),
        cacheUsageRow({
          repository: 'repo-a',
          token_in: 50,
          token_cache_input: null,
          token_cache_creation: 90,
        }),
      ],
      []
    )
    expect(row?.cache_toks).toBeUndefined()
    expect(row?.cache_pct).toBeUndefined()
    expect(row?.cache_writes).toBe(100)
    expect(row?.repositoryChildren[0]?.cache_toks).toBeUndefined()
    expect(row?.repositoryChildren[0]?.cache_pct).toBeUndefined()
    expect(row?.repositoryChildren[0]?.cache_writes).toBe(100)
  })

  test('an explicit zero read over positive input is zero', () => {
    const [row] = buildModelRows(
      status,
      [],
      [
        cacheUsageRow({
          token_in: 80,
          token_cache_input: 0,
          token_cache_creation: 40,
        }),
      ],
      []
    )
    expect(row?.cache_toks).toBe(0)
    expect(row?.cache_pct).toBe(0)
    expect(row?.cache_writes).toBe(40)
    expect(row?.repositoryChildren[0]?.cache_writes).toBe(40)
    expect(cachePctFromTokens(0, 80)).toBe(0)
    expect(cachePctFromTokens(0, 0)).toBeUndefined()
    expect(cachePctFromTokens(0, null)).toBeUndefined()
    expect(cachePctFromTokens(-1, 80)).toBeUndefined()
  })

  test('a missing input on any row leaves the cache percent unknown', () => {
    const [row] = buildModelRows(
      status,
      [],
      [
        cacheUsageRow({
          repository: 'repo-a',
          token_in: 100,
          token_cache_input: 10,
        }),
        cacheUsageRow({
          repository: 'repo-a',
          token_in: null,
          token_cache_input: 10,
        }),
      ],
      []
    )
    expect(row?.cache_pct).toBeUndefined()
    expect(row?.cache_pct).not.toBe(cachePctFromTokens(20, 100))
    expect(row?.cache_toks).toBeUndefined()
    expect(row?.repositoryChildren[0]?.cache_pct).toBeUndefined()
    expect(row?.repositoryChildren[0]?.cache_toks).toBeUndefined()
    expect(row?.tokens_in).toBe(100)
    expect(row?.cache_writes).toBe(0)
    expect(row?.repositoryChildren[0]?.cache_writes).toBe(0)
    const stats = buildCurrentStats(
      ['anthropic'],
      row === undefined ? [] : [row],
      1
    )
    expect(
      stats.find((stat) => stat.provider === 'anthropic')?.avgCachePct
    ).toBe(null)
  })

  test('an explicit zero write stays zero and is not added into reads', () => {
    const [row] = buildModelRows(
      status,
      [],
      [
        cacheUsageRow({
          token_in: 80,
          token_cache_input: 10,
          token_cache_creation: 0,
        }),
      ],
      []
    )
    expect(row?.cache_writes).toBe(0)
    expect(row?.cache_writes).not.toBeNull()
    expect(row?.cache_toks).toBe(10)
    expect(row?.cache_pct).toBe(cachePctFromTokens(10, 80))
    expect(row?.repositoryChildren[0]?.cache_writes).toBe(0)
    expect(row?.repositoryChildren[0]?.cache_toks).toBe(10)
  })

  test('a fully missing write stays null and is not zero', () => {
    const [row] = buildModelRows(
      status,
      [],
      [
        cacheUsageRow({
          token_in: 80,
          token_cache_input: 10,
          token_cache_creation: null,
        }),
      ],
      []
    )
    expect(row?.cache_writes).toBeNull()
    expect(row?.cache_writes).not.toBe(0)
    expect(row?.cache_toks).toBe(10)
    expect(row?.repositoryChildren[0]?.cache_writes).toBeNull()

    const [nonFinite] = buildModelRows(
      status,
      [],
      [
        cacheUsageRow({
          token_in: 10,
          token_cache_input: 1,
          token_cache_creation: Number.NaN,
        }),
      ],
      []
    )
    expect(nonFinite?.cache_writes).toBeNull()
    expect(nonFinite?.cache_writes).not.toBe(0)
    expect(nonFinite?.cache_toks).toBe(1)

    const [negative] = buildModelRows(
      status,
      [],
      [
        cacheUsageRow({
          token_in: 10,
          token_cache_input: 1,
          token_cache_creation: -3,
        }),
      ],
      []
    )
    expect(negative?.cache_writes).toBeNull()
    expect(negative?.cache_toks).toBe(1)
  })

  test('one missing write makes the accumulated write total unknown', () => {
    const [row] = buildModelRows(
      status,
      [],
      [
        cacheUsageRow({
          repository: 'repo-a',
          token_in: 10,
          token_cache_input: 1,
          token_cache_creation: 5,
        }),
        cacheUsageRow({
          repository: 'repo-b',
          token_in: 10,
          token_cache_input: 1,
          token_cache_creation: null,
        }),
      ],
      []
    )
    expect(row?.cache_writes).toBeNull()
    expect(row?.cache_writes).not.toBe(0)
    expect(row?.cache_writes).not.toBe(5)
    expect(row?.cache_toks).toBe(2)
    expect(row?.cache_pct).toBe(cachePctFromTokens(2, 20))
    expect(row?.repositoryChildren?.map((child) => child.cache_writes)).toEqual(
      expect.arrayContaining([5, null])
    )
  })

  test('cache percent uses measured cache input instead of general token_in', () => {
    const [row] = buildModelRows(
      status,
      [],
      [
        cacheUsageRow({
          token_in: 200,
          token_cache_measured_input: 20,
          token_cache_input: 10,
          token_cache_creation: 30,
        }),
      ],
      []
    )
    expect(row?.tokens_in).toBe(200)
    expect(row?.cache_pct).toBe(cachePctFromTokens(10, 20))
    expect(row?.cache_pct).not.toBe(cachePctFromTokens(10, 200))
    expect(row?.cache_toks).toBe(10)
    expect(row?.cache_writes).toBe(30)
    expect(row?.repositoryChildren[0]?.tokens_in).toBe(200)
    expect(row?.repositoryChildren[0]?.cache_pct).toBe(
      cachePctFromTokens(10, 20)
    )
    expect(row?.repositoryChildren[0]?.cache_toks).toBe(10)
  })
})

test('ledger cache writes render unknown as a dash and a measured zero as zero', () => {
  function ledgerModel(cache_writes: number | null): ModelRow {
    return {
      model: 'claude',
      provider: 'anthropic',
      requests: 1,
      p50_ms: 0,
      p95_ms: 0,
      cost_usd: 0,
      tokens_in: 10,
      cache_toks: 1,
      cache_writes,
    }
  }

  const unknown = render(
    createElement(MasterLedgerTable, { rows: [ledgerModel(null)] })
  )
  const unknownCell = unknown.container.querySelector(
    '[data-col-id="cache_writes"]'
  )
  expect(unknownCell?.textContent).toBe('—')
  expect(unknownCell?.textContent).not.toBe('0')
  expect(
    unknown.container.querySelector('[data-col-id="cache_toks"]')?.textContent
  ).toBe('1')
  unknown.unmount()

  const zero = render(
    createElement(MasterLedgerTable, { rows: [ledgerModel(0)] })
  )
  expect(
    zero.container.querySelector('[data-col-id="cache_writes"]')?.textContent
  ).toBe('0')
  expect(
    zero.container.querySelector('[data-col-id="cache_toks"]')?.textContent
  ).toBe('1')
})

describe('D1-495 — observed provider derivation', () => {
  test('test_deriveProviders_preserves_curated_order_and_appends_observed', () => {
    expect(
      deriveProviders(['cohere', 'google', 'Emerging_Provider', 'x.ai'])
    ).toEqual([
      'anthropic',
      'openai',
      'google',
      'antigravity',
      'xai',
      'openrouter',
      'nvidia_nim',
      'local',
      'cohere',
      'emerging_provider',
    ])
  })

  test('test_deriveProviders_excludes_non_self_identity_and_blank', () => {
    expect(
      deriveProviders(['', 'gemini', 'proxy_internal', 'aggregate'])
    ).toEqual([
      'anthropic',
      'openai',
      'google',
      'antigravity',
      'xai',
      'openrouter',
      'nvidia_nim',
      'local',
    ])
  })
})
