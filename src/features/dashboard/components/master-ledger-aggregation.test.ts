/**
 * Wave 4 (P05-F04, P05-F05) — master-ledger-aggregation unit tests (RED phase).
 */
import { expect, test } from 'vitest'
import { cachePctFromTokens } from '../lib/ledger-math'
import {
  _aggregateRowsForTest,
  aggregateRows,
  _sumSparkForTest,
  type ModelRow,
} from './master-ledger-aggregation'

function makeRow(overrides: Partial<ModelRow> = {}): ModelRow {
  return {
    model: 'claude-3',
    provider: 'anthropic',
    tokens_in: 1000,
    tokens_out: 2000,
    requests: 100,
    p50_ms: 200,
    p95_ms: 500,
    error_pct: 0.5,
    cost_usd: 0.1,
    ...overrides,
  }
}

test('test_aggregate_p95_labeled_or_true_percentile', () => {
  const lowTrafficHighTail = makeRow({
    model: 'a',
    requests: 10,
    p95_ms: 900,
    latencySummary: {
      sampleRows: 10,
      totalServerP95Ms: 900,
      totalServerCount: 10,
    },
  })
  const highTrafficLowTail = makeRow({
    model: 'b',
    requests: 990,
    p95_ms: 100,
    latencySummary: {
      sampleRows: 990,
      totalServerP95Ms: 100,
      totalServerCount: 990,
    },
  })

  const aggregated = _aggregateRowsForTest(
    [lowTrafficHighTail, highTrafficLowTail],
    {
      ledgerLevel: 'provider',
      ledgerId: 'provider:anthropic',
      ledgerLabel: 'Anthropic',
      providerKey: 'anthropic',
      childCount: 2,
      exactModelCount: 2,
      isExpandable: true,
    }
  )

  const countWeightedP95 = (900 * 10 + 100 * 990) / (10 + 990)
  const maxChildP95 = Math.max(900, 100)

  const derivedFromSummary =
    aggregated.latencySummary?.totalServerP95Ms ?? aggregated.p95_ms

  const matchesWeighted = Math.abs(derivedFromSummary - countWeightedP95) < 0.01
  const matchesMax = derivedFromSummary === maxChildP95

  expect(matchesWeighted || matchesMax).toBe(true)
  if (!matchesWeighted) {
    expect(aggregated.p95_ms).toBe(maxChildP95)
  }
})

test('test_sumSpark_mixed_axes_aligns_by_date', () => {
  const bucketed = makeRow({
    model: 'bucketed',
    spark: [10, 20],
    sparkBuckets: ['2026-06-01', '2026-06-02'],
  })
  const bucketless = makeRow({
    model: 'bucketless',
    spark: [1000],
  })

  const result = _sumSparkForTest([bucketed, bucketless])

  expect(result).toEqual([10, 20])
  expect(result).not.toEqual([1010, 20])
})

test('test_aggregateRows_preserves_unavailable_and_measured_zero_tokens', () => {
  const overrides = {
    ledgerLevel: 'provider' as const,
    ledgerId: 'provider:anthropic',
    ledgerLabel: 'Anthropic',
    providerKey: 'anthropic',
    childCount: 2,
    exactModelCount: 2,
    isExpandable: true,
  }
  const aggregated = _aggregateRowsForTest(
    [
      makeRow({ tokens_in: undefined, tokens_out: 0 }),
      makeRow({ tokens_in: 0, tokens_out: undefined }),
    ],
    overrides
  )

  expect(aggregated.tokens_in).toBe(0)
  expect(aggregated.tokens_out).toBe(0)

  const unavailable = _aggregateRowsForTest(
    [makeRow({ tokens_in: undefined, tokens_out: undefined })],
    { ...overrides, childCount: 1, exactModelCount: 1 }
  )
  expect(unavailable.tokens_in).toBeUndefined()
  expect(unavailable.tokens_out).toBeUndefined()
})

const cacheRollupOverrides = {
  ledgerLevel: 'provider' as const,
  ledgerId: 'provider:anthropic',
  ledgerLabel: 'Anthropic',
  providerKey: 'anthropic',
  childCount: 2,
  exactModelCount: 2,
  isExpandable: true,
}

test('cache rollups use measured cache input instead of tokens_in', () => {
  const reads40 = makeRow({
    model: 'reads-40',
    tokens_in: 200,
    tokens_out: 7,
    requests: 2,
    cost_usd: 1,
    cache_toks: 40,
    cache_measured_input: 100,
    cache_writes: 8,
  })
  const reads189 = makeRow({
    model: 'reads-189',
    tokens_in: 514,
    tokens_out: 9,
    requests: 3,
    cost_usd: 2,
    cache_toks: 189,
    cache_measured_input: 375,
    cache_writes: 0,
  })

  const model = aggregateRows([reads40, reads189], {
    ...cacheRollupOverrides,
    ledgerLevel: 'model',
    ledgerId: 'model:anthropic:claude',
    ledgerLabel: 'claude',
  })
  expect(model.tokens_in).toBe(714)
  expect(model.tokens_out).toBe(16)
  expect(model.requests).toBe(5)
  expect(model.cost_usd).toBe(3)
  expect(model.cache_writes).toBe(8)
  expect(model.cache_toks).toBe(229)
  expect(model.cache_toks).not.toBe(229 + 8)
  expect(model.cache_measured_input).toBe(475)
  expect(model.cache_pct).toBe(cachePctFromTokens(229, 475))
  expect(model.cache_pct).not.toBe(cachePctFromTokens(229, 714))

  const single = aggregateRows([reads40], {
    ...cacheRollupOverrides,
    childCount: 1,
    exactModelCount: 1,
  })
  expect(single.tokens_in).toBe(200)
  expect(single.tokens_out).toBe(7)
  expect(single.requests).toBe(2)
  expect(single.cost_usd).toBe(1)
  expect(single.cache_writes).toBe(8)
  expect(single.cache_toks).toBe(40)
  expect(single.cache_measured_input).toBe(100)
  expect(single.cache_pct).toBe(40)
  expect(single.cache_pct).not.toBe(20)

  const family = aggregateRows([model], {
    ...cacheRollupOverrides,
    ledgerLevel: 'family',
    ledgerId: 'family:anthropic:claude',
    ledgerLabel: 'Claude',
    childCount: 1,
    exactModelCount: 1,
  })
  const provider = aggregateRows([family], cacheRollupOverrides)
  expect(provider.cache_measured_input).toBe(475)
  expect(provider.cache_toks).toBe(229)
  expect(provider.tokens_in).toBe(714)
  expect(provider.tokens_out).toBe(16)
  expect(provider.requests).toBe(5)
  expect(provider.cost_usd).toBe(3)
  expect(provider.cache_writes).toBe(8)
  expect(provider.cache_pct).toBe(cachePctFromTokens(229, 475))
  expect(provider.cache_pct).not.toBe(cachePctFromTokens(229, 714))
})

test('a missing measured cache input unpublishes cache totals only', () => {
  const aggregated = aggregateRows(
    [
      makeRow({
        tokens_in: 200,
        tokens_out: 4,
        requests: 2,
        cost_usd: 1,
        cache_toks: 40,
        cache_measured_input: undefined,
        cache_writes: 1,
      }),
      makeRow({
        tokens_in: 50,
        tokens_out: 6,
        requests: 3,
        cost_usd: 3,
        cache_toks: 10,
        cache_measured_input: 50,
        cache_writes: 2,
      }),
    ],
    cacheRollupOverrides
  )

  expect(aggregated.cache_toks).toBeUndefined()
  expect(aggregated.cache_pct).toBeUndefined()
  expect(aggregated.cache_measured_input).toBeUndefined()
  expect(aggregated.tokens_in).toBe(250)
  expect(aggregated.tokens_out).toBe(10)
  expect(aggregated.requests).toBe(5)
  expect(aggregated.cost_usd).toBe(4)
  expect(aggregated.cache_writes).toBe(3)
})

test('an explicit zero measured cache input stays zero', () => {
  const aggregated = aggregateRows(
    [
      makeRow({
        tokens_in: 200,
        cache_toks: 0,
        cache_measured_input: 0,
        cache_writes: 0,
      }),
    ],
    { ...cacheRollupOverrides, childCount: 1, exactModelCount: 1 }
  )

  expect(aggregated.cache_toks).toBe(0)
  expect(aggregated.cache_measured_input).toBe(0)
  expect(aggregated.cache_writes).toBe(0)
  expect(aggregated.cache_pct).toBeUndefined()
  expect(aggregated.tokens_in).toBe(200)
})
