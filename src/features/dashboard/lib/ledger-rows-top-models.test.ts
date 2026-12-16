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
import {
  aggregateRows,
  type ModelRow,
} from '../components/master-ledger-aggregation'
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
    expect(row?.cache_measured_input).toBe(20)
    expect(row?.repositoryChildren[0]?.cache_measured_input).toBe(20)
  })

  test('measured cache input stays the denominator through leaf rows and rollups', () => {
    const [row] = buildModelRows(
      status,
      [],
      [
        cacheUsageRow({
          repository: 'repo-a',
          token_in: 200,
          token_out: 7,
          token_cache_measured_input: 100,
          token_cache_input: 40,
          token_cache_creation: 8,
          traces: 2,
          usd_cost: 1,
        }),
        cacheUsageRow({
          repository: 'repo-b',
          token_in: 514,
          token_out: 9,
          token_cache_measured_input: 375,
          token_cache_input: 189,
          token_cache_creation: 0,
          traces: 3,
          usd_cost: 2,
        }),
      ],
      []
    )

    expect(row?.tokens_in).toBe(714)
    expect(row?.tokens_out).toBe(16)
    expect(row?.requests).toBe(2)
    expect(row?.cost_usd).toBe(0)
    expect(row?.cache_writes).toBe(8)
    expect(row?.cache_toks).toBe(229)
    expect(row?.cache_toks).not.toBe(229 + 8)
    expect(row?.cache_measured_input).toBe(475)
    expect(row?.cache_pct).toBe(cachePctFromTokens(229, 475))
    expect(row?.cache_pct).not.toBe(cachePctFromTokens(229, 714))

    const childA = row?.repositoryChildren?.find(
      (child) => child.model === 'repo-a'
    )
    const childB = row?.repositoryChildren?.find(
      (child) => child.model === 'repo-b'
    )
    expect(childA?.tokens_in).toBe(200)
    expect(childA?.tokens_out).toBe(7)
    expect(childA?.requests).toBe(2)
    expect(childA?.cost_usd).toBe(1)
    expect(childA?.cache_writes).toBe(8)
    expect(childA?.cache_toks).toBe(40)
    expect(childA?.cache_measured_input).toBe(100)
    expect(childA?.cache_pct).toBe(40)
    expect(childA?.cache_pct).not.toBe(20)
    expect(childB?.tokens_in).toBe(514)
    expect(childB?.cache_toks).toBe(189)
    expect(childB?.cache_measured_input).toBe(375)
    expect(childB?.cache_writes).toBe(0)

    const repositoryRollup = aggregateRows(row?.repositoryChildren ?? [], {
      ledgerLevel: 'repository',
      ledgerId: 'repository:anthropic',
      ledgerLabel: 'repositories',
      providerKey: 'anthropic',
      childCount: 2,
      exactModelCount: 2,
      isExpandable: true,
    })
    expect(repositoryRollup.tokens_in).toBe(714)
    expect(repositoryRollup.tokens_out).toBe(16)
    expect(repositoryRollup.requests).toBe(5)
    expect(repositoryRollup.cost_usd).toBe(3)
    expect(repositoryRollup.cache_writes).toBe(8)
    expect(repositoryRollup.cache_toks).toBe(229)
    expect(repositoryRollup.cache_measured_input).toBe(475)
    expect(repositoryRollup.cache_pct).toBe(cachePctFromTokens(229, 475))
    expect(repositoryRollup.cache_pct).not.toBe(cachePctFromTokens(229, 714))

    const providerRollup = aggregateRows([repositoryRollup], {
      ledgerLevel: 'provider',
      ledgerId: 'provider:anthropic',
      ledgerLabel: 'Anthropic',
      providerKey: 'anthropic',
      childCount: 1,
      exactModelCount: 1,
      isExpandable: true,
    })
    expect(providerRollup.cache_measured_input).toBe(475)
    expect(providerRollup.cache_toks).toBe(229)
    expect(providerRollup.tokens_in).toBe(714)
    expect(providerRollup.cache_pct).toBe(cachePctFromTokens(229, 475))
    expect(providerRollup.cost_usd).toBe(3)
    expect(providerRollup.requests).toBe(5)
    expect(providerRollup.tokens_out).toBe(16)

    const stats = buildCurrentStats(
      ['anthropic'],
      row === undefined ? [] : [row],
      1
    )
    const anthropic = stats.find((stat) => stat.provider === 'anthropic')
    expect(anthropic?.avgCachePct).toBeCloseTo((229 / 475) * 100, 5)
    expect(anthropic?.avgCachePct).not.toBeCloseTo((229 / 714) * 100, 1)
    expect(anthropic?.totalTokens).toBe(714 + 16)
    expect(anthropic?.totalCost).toBe(0)
  })

  test('a missing measured cache input unpublishes the stored denominator', () => {
    const [row] = buildModelRows(
      status,
      [],
      [
        cacheUsageRow({
          repository: 'repo-a',
          token_in: 200,
          token_out: 4,
          token_cache_measured_input: 100,
          token_cache_input: 40,
          token_cache_creation: 1,
          usd_cost: 1,
        }),
        cacheUsageRow({
          repository: 'repo-b',
          token_in: 50,
          token_out: 6,
          token_cache_measured_input: null,
          token_cache_input: 10,
          token_cache_creation: 2,
          usd_cost: 3,
        }),
      ],
      []
    )

    expect(row?.cache_toks).toBeUndefined()
    expect(row?.cache_pct).toBeUndefined()
    expect(row?.cache_measured_input).toBeUndefined()
    expect(row?.tokens_in).toBe(250)
    expect(row?.tokens_out).toBe(10)
    expect(row?.cache_writes).toBe(3)
    expect(row?.requests).toBe(2)
    expect(row?.cost_usd).toBe(0)
    expect(
      row?.repositoryChildren?.find((child) => child.model === 'repo-b')
        ?.cache_measured_input
    ).toBeUndefined()
    expect(
      row?.repositoryChildren?.find((child) => child.model === 'repo-a')
        ?.cache_measured_input
    ).toBe(100)
  })

  test('an explicit zero measured cache input stays zero on the row', () => {
    const [row] = buildModelRows(
      status,
      [],
      [
        cacheUsageRow({
          token_in: 200,
          token_cache_measured_input: 0,
          token_cache_input: 0,
          token_cache_creation: 0,
        }),
      ],
      []
    )
    expect(row?.cache_toks).toBe(0)
    expect(row?.cache_measured_input).toBe(0)
    expect(row?.cache_writes).toBe(0)
    expect(row?.cache_pct).toBeUndefined()
    expect(row?.tokens_in).toBe(200)
    expect(row?.repositoryChildren[0]?.cache_measured_input).toBe(0)
    expect(row?.repositoryChildren[0]?.cache_toks).toBe(0)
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
      cache_measured_input: 10,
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
