/**
 * Wave 20-Comparison — ComparisonPanel tests.
 *
 * Component path: src/features/dashboard/components/comparison-panel.tsx
 * Expected export: ComparisonPanel (named)
 */
/**
 *
 * Primary regression coverage for ⚠-W19-3:
 *   burn = totalCost / 7 was hardcoded; now burn = totalCost / periodDays
 *   with periodDays defaulting to 1 (the Wave 16-V default window).
 */
import { render, screen } from '@testing-library/react'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { formatUsd } from '../lib/usage-report-display'
import {
  buildCurrentStats,
  ComparisonPanel,
  computeDeltaPct,
  deltaColor,
  formatDeltaPct,
  formatDeltaPctWithPrior,
  type ProviderCurrentStats,
} from './comparison-panel'
import type { ModelRow } from './master-ledger-aggregation'
import type { TrendBucket } from './token-trend-chart'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeRow(
  provider: string,
  cost_usd: number | null,
  overrides: Partial<ModelRow> = {}
): ModelRow {
  return {
    model: `${provider}-model`,
    provider,
    tokens_in: 1000,
    tokens_out: 500,
    requests: 10,
    p50_ms: 100,
    p95_ms: 300,
    error_pct: 0,
    cost_usd,
    quota_pct: 0,
    ...overrides,
  }
}

const PROVIDERS = ['anthropic', 'openai']

const MODEL_ROWS: ModelRow[] = [
  makeRow('anthropic', 70), // 70 USD for the period
  makeRow('openai', 14), // 14 USD for the period
]

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('test_comparison_panel_renders_provider_rows', () => {
  render(<ComparisonPanel providers={PROVIDERS} modelRows={MODEL_ROWS} />)

  // Both provider names should use their stable display labels.
  expect(screen.getByText('Anthropic')).toBeTruthy()
  expect(screen.getByText('OpenAI')).toBeTruthy()
})

test('test_comparison_panel_burn_defaults_to_period_1_day', () => {
  // Without periodDays prop (default=1), burn = totalCost / 1 = totalCost
  render(<ComparisonPanel providers={PROVIDERS} modelRows={MODEL_ROWS} />)

  // Anthropic burn = 70 / 1 = 70.00
  expect(screen.getByText(formatUsd(70))).toBeTruthy()
  // OpenAI burn = 14 / 1 = 14.00
  expect(screen.getByText(formatUsd(14))).toBeTruthy()
})

test('test_comparison_panel_burn_uses_period_days_when_provided', () => {
  // With periodDays=7, burn = totalCost / 7
  render(
    <ComparisonPanel
      providers={PROVIDERS}
      modelRows={MODEL_ROWS}
      periodDays={7}
    />
  )

  // Anthropic burn = 70 / 7 = 10.00
  expect(screen.getByText(formatUsd(10))).toBeTruthy()
  // OpenAI burn = 14 / 7 = 2.00
  expect(screen.getByText(formatUsd(2))).toBeTruthy()
})

test('test_comparison_panel_burn_divides_by_14_day_window', () => {
  // 14-day window: burn = totalCost / 14
  render(
    <ComparisonPanel
      providers={PROVIDERS}
      modelRows={MODEL_ROWS}
      periodDays={14}
    />
  )

  // Anthropic burn = 70 / 14 = 5.00
  expect(screen.getByText(formatUsd(5))).toBeTruthy()
  // OpenAI burn = 14 / 14 = 1.00
  expect(screen.getByText(formatUsd(1))).toBeTruthy()
})

test('test_comparison_panel_title_reflects_period_days_1', () => {
  render(<ComparisonPanel providers={PROVIDERS} modelRows={MODEL_ROWS} />)

  // Default 1-day: title should contain "1-day"
  const title = screen.getByText(/provider comparison/i)
  expect(title.textContent?.toLowerCase()).toContain('1-day')
})

test('test_comparison_panel_title_reflects_period_days_7', () => {
  render(
    <ComparisonPanel
      providers={PROVIDERS}
      modelRows={MODEL_ROWS}
      periodDays={7}
    />
  )

  // 7-day window: title should contain "7-day"
  const title = screen.getByText(/provider comparison/i)
  expect(title.textContent?.toLowerCase()).toContain('7-day')
})

test('test_comparison_panel_footer_reflects_period_label', () => {
  render(
    <ComparisonPanel
      providers={PROVIDERS}
      modelRows={MODEL_ROWS}
      periodDays={30}
    />
  )

  // 30-day window: footer should include "30-day"
  const footer = document.querySelector('.comparison-footer')
  expect(footer?.textContent?.toLowerCase()).toContain('30-day')
  expect(footer?.textContent?.toLowerCase()).toContain(
    'cache % is input-token reuse from summed tokens'
  )
  expect(footer?.textContent?.toLowerCase()).toContain(
    'separate from request hit rate (hits/measured)'
  )
  expect(footer?.textContent).not.toContain('cache = prompt-cache hit ratio')
  expect(footer?.textContent?.toLowerCase()).not.toContain(
    'cache % is request hit rate'
  )
})

test('test_comparison_panel_does_not_mount_prompt_cache_panel', () => {
  render(<ComparisonPanel providers={PROVIDERS} modelRows={MODEL_ROWS} />)

  expect(screen.queryByRole('region', { name: 'Prompt cache' })).toBeNull()
  expect(screen.queryByText('no traffic')).toBeNull()
})

test('test_comparison_panel_renders_eight_columns', () => {
  const { container } = render(
    <ComparisonPanel providers={PROVIDERS} modelRows={MODEL_ROWS} />
  )

  const headers = container.querySelectorAll('th')
  // Provider, Δ Cost, Δ Tok, Δ p95, Δ Err, Cache %, Burn, Trend
  expect(headers.length).toBe(8)
})

test('test_comparison_panel_empty_providers_renders_no_rows', () => {
  const { container } = render(
    <ComparisonPanel providers={[]} modelRows={MODEL_ROWS} />
  )

  const bodyRows = container.querySelectorAll('tbody tr')
  expect(bodyRows.length).toBe(0)
})

test('test_comparison_panel_zero_cost_burn_is_zero', () => {
  const zeroRows: ModelRow[] = [makeRow('anthropic', 0)]

  render(
    <ComparisonPanel
      providers={['anthropic']}
      modelRows={zeroRows}
      periodDays={7}
    />
  )

  // burn = 0 / 7 = 0.00
  expect(screen.getByText(formatUsd(0))).toBeTruthy()
})

test('D1-497_missing_persisted_cost_differs_from_zero_and_cache_miss_stays_numeric', () => {
  const rows: ModelRow[] = [
    makeRow('anthropic', null, {
      cache_miss_usd_cost: 0.12,
      cache_miss_pct: undefined,
    }),
    makeRow('anthropic', 2),
    makeRow('openai', 0),
  ]

  const stats = buildCurrentStats(PROVIDERS, rows, 7)

  const anthropic = stats.find((stat) => stat.provider === 'anthropic')
  const openai = stats.find((stat) => stat.provider === 'openai')
  expect(anthropic?.totalCost).toBe(2)
  expect(anthropic?.burn).toBeCloseTo(2 / 7)
  expect(openai?.totalCost).toBe(0)
  expect(openai?.burn).toBe(0)

  const unavailable = buildCurrentStats(
    ['google'],
    [makeRow('google', null)],
    7
  )[0]
  expect(unavailable?.totalCost).toBeNull()
  expect(unavailable?.burn).toBeNull()
})

test('D1-497_comparison_cost_delta_hides_only_when_either_period_lacks_persisted_cost', () => {
  const currentRows: ModelRow[] = [
    makeRow('anthropic', null, {
      cache_miss_usd_cost: 0.12,
      cache_miss_pct: undefined,
    }),
  ]
  const priorStats: ProviderCurrentStats[] = [
    {
      provider: 'anthropic',
      totalCost: 4,
      totalTokens: 1500,
      avgP95: 300,
      avgErrPct: 0,
      avgCachePct: 0,
      burn: 4,
    },
  ]

  render(
    <ComparisonPanel
      providers={['anthropic']}
      modelRows={currentRows}
      priorStats={priorStats}
    />
  )

  const costCell = document.querySelectorAll('tbody td')[1]
  expect(costCell?.textContent).toBe('—')
  expect(costCell?.getAttribute('title')).toBe('Current period cost: —')
  const burnCell = document.querySelectorAll('tbody td')[6]
  expect(burnCell?.textContent).toBe('—')
})

// ---------------------------------------------------------------------------
// Wave 32-Deltas: delta helper unit tests
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// computeDeltaPct
// ---------------------------------------------------------------------------

test('test_compute_delta_pct_positive_increase', () => {
  // 100 → 150 = +50%
  expect(computeDeltaPct(150, 100)).toBeCloseTo(50)
})

test('test_compute_delta_pct_negative_decrease', () => {
  // 100 → 80 = -20%
  expect(computeDeltaPct(80, 100)).toBeCloseTo(-20)
})

test('test_compute_delta_pct_zero_change', () => {
  expect(computeDeltaPct(100, 100)).toBeCloseTo(0)
})

test('test_compute_delta_pct_prior_zero_returns_null', () => {
  // Division by zero — must return null, not Infinity
  expect(computeDeltaPct(50, 0)).toBeNull()
})

test('test_compute_delta_pct_both_zero_returns_null', () => {
  expect(computeDeltaPct(0, 0)).toBeNull()
})

// ---------------------------------------------------------------------------
// formatDeltaPct
// ---------------------------------------------------------------------------

test('test_format_delta_pct_positive_has_plus_sign', () => {
  expect(formatDeltaPct(50)).toBe('+50.0%')
})

test('test_format_delta_pct_negative_has_minus_sign', () => {
  expect(formatDeltaPct(-20.5)).toBe('-20.5%')
})

test('test_format_delta_pct_zero_has_plus_sign', () => {
  expect(formatDeltaPct(0)).toBe('+0.0%')
})

test('test_format_delta_pct_null_returns_dash', () => {
  expect(formatDeltaPct(null)).toBe('—')
})

// ---------------------------------------------------------------------------
// deltaColor
// ---------------------------------------------------------------------------

test('test_delta_color_positive_is_hot', () => {
  expect(deltaColor(10)).toBe('var(--accent-hot)')
})

/** P07-F03 — positive cost delta stays hot for whole and fractional percent values. */
test('test_delta_color_cost_polarity_deterministic', () => {
  expect(deltaColor(10, 'cost')).toBe('var(--accent-hot)')
  expect(deltaColor(10.5, 'cost')).toBe('var(--accent-hot)')
  expect(deltaColor(0.124, 'cost')).toBe('var(--accent-hot)')
})

test('test_delta_color_negative_is_teal', () => {
  expect(deltaColor(-5)).toBe('var(--accent-teal)')
})

test('test_delta_color_zero_is_muted', () => {
  expect(deltaColor(0)).toBe('var(--fg-muted)')
})

test('test_delta_color_null_is_muted', () => {
  expect(deltaColor(null)).toBe('var(--fg-muted)')
})

// ---------------------------------------------------------------------------
// ComparisonPanel — priorStats prop integration
// ---------------------------------------------------------------------------

const PRIOR_STATS: ProviderCurrentStats[] = [
  {
    provider: 'anthropic',
    totalCost: 50, // prior cost — current is 70, so +40%
    totalTokens: 1000,
    avgP95: 200,
    avgErrPct: 0,
    avgCachePct: 0,
    burn: 50,
  },
  {
    provider: 'openai',
    totalCost: 20, // prior cost — current is 14, so -30%
    totalTokens: 2000,
    avgP95: 400,
    avgErrPct: 2,
    avgCachePct: 0,
    burn: 20,
  },
]

test('test_comparison_panel_delta_cost_renders_signed_pct_when_prior_provided', () => {
  render(
    <ComparisonPanel
      providers={PROVIDERS}
      modelRows={MODEL_ROWS}
      priorStats={PRIOR_STATS}
    />
  )
  // anthropic: (70 - 50) / 50 * 100 = +40.0%
  expect(screen.getByText('+40.0%')).toBeTruthy()
  // openai: (14 - 20) / 20 * 100 = -30.0%
  expect(screen.getByText('-30.0%')).toBeTruthy()
})

test('test_comparison_panel_falls_back_to_dash_when_no_prior_stats', () => {
  const { container } = render(
    <ComparisonPanel providers={PROVIDERS} modelRows={MODEL_ROWS} />
  )
  // All four Δ columns render '—' when priorStats absent.
  // These rows omit cache_toks, so cache reuse is unknown and also '—'.
  const allTds = Array.from(container.querySelectorAll('tbody td'))
  const dashCount = allTds.filter((td) => td.textContent === '—').length
  // 4 delta columns × 2 providers, plus 2 unknown cache cells.
  expect(dashCount).toBe(10)
  expect(screen.queryAllByText('0.0%')).toHaveLength(0)

  // Per-cell localization: count dashes per row independently to verify
  // each provider row has the correct fallback count (not a global table sum).
  const rows = Array.from(container.querySelectorAll('tbody tr'))
  expect(rows).toHaveLength(2)

  for (const row of rows) {
    const cells = Array.from(row.querySelectorAll('td'))
    const rowDashCount = cells.filter((td) => td.textContent === '—').length
    // Each provider row: 4 delta dashes plus an unknown cache cell.
    expect(rowDashCount).toBe(5)
  }
})

test('test_comparison_panel_falls_back_to_dash_for_missing_provider_in_prior', () => {
  // Only anthropic has prior data; openai is absent
  const partialPrior: ProviderCurrentStats[] = [PRIOR_STATS[0]]
  const { container: partialContainer } = render(
    <ComparisonPanel
      providers={PROVIDERS}
      modelRows={MODEL_ROWS}
      priorStats={partialPrior}
    />
  )
  // anthropic gets computed values
  expect(screen.getByText('+40.0%')).toBeTruthy()

  // Per-cell localization: count dashes per row independently.
  const rows = Array.from(partialContainer.querySelectorAll('tbody tr'))
  expect(rows).toHaveLength(2)

  // Find the anthropic and openai rows by their provider name cell (first td)
  const anthropicRow = rows.find((r) =>
    r
      .querySelectorAll('td')[0]
      ?.textContent?.toUpperCase()
      .includes('ANTHROPIC')
  )
  const openaiRow = rows.find((r) =>
    r.querySelectorAll('td')[0]?.textContent?.toUpperCase().includes('OPENAI')
  )

  expect(anthropicRow).toBeDefined()
  expect(openaiRow).toBeDefined()

  // anthropic: Δ Err prior=0 is '—'. Cache toks are omitted, so cache is '—' too.
  const anthropicDashes = Array.from(
    anthropicRow!.querySelectorAll('td')
  ).filter((td) => td.textContent === '—').length
  expect(anthropicDashes).toBe(2)

  // openai: 4 delta dashes plus an unknown cache cell.
  const openaiDashes = Array.from(openaiRow!.querySelectorAll('td')).filter(
    (td) => td.textContent === '—'
  ).length
  expect(openaiDashes).toBe(5)

  const allTds = Array.from(partialContainer.querySelectorAll('tbody td'))
  const totalDashCount = allTds.filter((td) => td.textContent === '—').length
  expect(totalDashCount).toBe(7)
  expect(screen.queryAllByText('0.0%')).toHaveLength(0)

  const measuredZero = render(
    <ComparisonPanel
      providers={['openai']}
      modelRows={[
        makeRow('openai', 1, {
          tokens_in: 1000,
          cache_measured_input: 1000,
          cache_toks: 0,
        }),
      ]}
    />
  )
  expect(measuredZero.getByText('0.0%')).toBeTruthy()
})

// ---------------------------------------------------------------------------
// buildCurrentStats export
// ---------------------------------------------------------------------------

test('test_build_current_stats_exported_aggregates_correctly', () => {
  const stats = buildCurrentStats(PROVIDERS, MODEL_ROWS, 1)
  const anthropic = stats.find((s) => s.provider === 'anthropic')
  const openai = stats.find((s) => s.provider === 'openai')

  expect(anthropic?.totalCost).toBeCloseTo(70)
  expect(openai?.totalCost).toBeCloseTo(14)

  // tokens: 1000 + 500 = 1500 per row
  expect(anthropic?.totalTokens).toBe(1500)
  expect(openai?.totalTokens).toBe(1500)

  // burn = totalCost / 1 (periodDays = 1)
  expect(anthropic?.burn).toBeCloseTo(70)
  expect(openai?.burn).toBeCloseTo(14)
})

test('test_buildCurrentStats_keeps_incomplete_token_totals_unavailable', () => {
  const stats = buildCurrentStats(
    ['openai'],
    [
      makeRow('openai', 1, {
        tokens_in: undefined,
        tokens_out: 40,
      }),
    ],
    1
  )

  expect(stats[0]?.totalTokens).toBeUndefined()
})

// ---------------------------------------------------------------------------
// S5-1: buildCurrentStats weighted error excludes only undefined cache%
// ---------------------------------------------------------------------------

/**
 * S5-1 — request-weighted error rate must not be inflated by 0% models.
 *
 * Scenario: 9 models at 0% error + 1 model at 10% error. The simple average
 * would be 10/10 = 1%. A weighted-by-request average over equal request counts
 * is also ~1%. The cache% calculation must include genuine 0% hits (not filter
 * them out). Measured zero cache is 0 cached tokens over a positive input
 * sum, not an average of cache percents.
 *
 * The current implementation filters `filter((v) => v > 0)` for errPct, which
 * causes avgErrPct = 10/1 = 10% (only the one non-zero value counted) — WRONG.
 *
 * This test verifies the expected behaviour where:
 *  - avgErrPct ≈ 1% (request-weighted over all 10 models)
 *  - avgCachePct = 0 when cached tokens sum to 0 and input tokens sum to > 0
 *
 * EXPECTED FAIL: current implementation produces avgErrPct=10 (only 1 non-zero
 * model counted), not ≈1.
 */
test('test_buildCurrentStats_weighted_excludes_only_undefined', () => {
  // 9 models at 0% error + 1 model at 10% error, equal request counts → ~1%
  const rows: ModelRow[] = [
    ...Array.from({ length: 9 }, (_, i) => ({
      model: `model-zero-${i}`,
      provider: 'openai',
      tokens_in: 1000,
      tokens_out: 500,
      requests: 100,
      p50_ms: 100,
      p95_ms: 200,
      error_pct: 0,
      cost_usd: 1,
      quota_pct: 0,
      cache_pct: 0,
      cache_toks: 0,
      cache_measured_input: 1000,
    })),
    {
      model: 'model-error',
      provider: 'openai',
      tokens_in: 1000,
      tokens_out: 500,
      requests: 100,
      p50_ms: 100,
      p95_ms: 200,
      error_pct: 10,
      cost_usd: 1,
      quota_pct: 0,
      cache_pct: 0,
      cache_toks: 0,
      cache_measured_input: 1000,
    },
  ]

  const stats = buildCurrentStats(['openai'], rows, 1)
  const openai = stats.find((s) => s.provider === 'openai')

  // Request-weighted average: (9×0 + 1×10) / 10 = 1%
  // Current impl filters > 0 → only 1 value counted → returns 10%
  // This assertion will FAIL against current implementation.
  expect(openai?.avgErrPct).toBeCloseTo(1, 0)

  // Zero cached tokens over a positive input sum is 0, not null and not NaN.
  expect(openai?.avgCachePct).toBeDefined()
  expect(Number.isNaN(openai?.avgCachePct)).toBe(false)
  expect(openai?.avgCachePct).toBeCloseTo(0)
})

test('provider cache percent sums tokens instead of averaging percents', () => {
  const rows: ModelRow[] = [
    makeRow('openai', 1, {
      requests: 10,
      tokens_in: 1,
      cache_measured_input: 1,
      cache_toks: 0,
      cache_pct: 0,
    }),
    makeRow('openai', 1, {
      requests: 10,
      tokens_in: 100,
      cache_measured_input: 100,
      cache_toks: 100,
      cache_pct: 100,
    }),
  ]

  const pct = buildCurrentStats(['openai'], rows, 1)[0]?.avgCachePct
  expect(pct).toBeCloseTo((100 / 101) * 100, 5)
  expect(pct).not.toBeCloseTo(50, 0)

  const missing = buildCurrentStats(
    ['openai'],
    [
      makeRow('openai', 1, {
        tokens_in: 200,
        cache_measured_input: undefined,
        cache_toks: 40,
      }),
    ],
    1
  )[0]
  expect(missing?.avgCachePct).toBeNull()
  expect(missing?.avgCachePct).not.toBe(20)

  const measuredZero = buildCurrentStats(
    ['openai'],
    [
      makeRow('openai', 1, {
        tokens_in: 200,
        cache_measured_input: 100,
        cache_toks: 0,
      }),
    ],
    1
  )[0]
  expect(measuredZero?.avgCachePct).toBe(0)

  const missingRead = buildCurrentStats(
    ['openai'],
    [
      makeRow('openai', 1, {
        tokens_in: 10,
        cache_measured_input: 10,
        cache_toks: 0,
      }),
      makeRow('openai', 1, {
        tokens_in: 10,
        cache_measured_input: 10,
        cache_toks: undefined,
      }),
    ],
    1
  )[0]
  expect(missingRead?.avgCachePct).toBeNull()

  const measuredDenominator = buildCurrentStats(
    ['openai'],
    [
      makeRow('openai', 4, {
        tokens_in: 200,
        tokens_out: 7,
        requests: 2,
        cache_toks: 40,
        cache_measured_input: 100,
        cache_writes: 8,
      }),
      makeRow('openai', 6, {
        tokens_in: 514,
        tokens_out: 9,
        requests: 3,
        cache_toks: 189,
        cache_measured_input: 375,
        cache_writes: 0,
      }),
    ],
    2
  )[0]
  expect(measuredDenominator?.avgCachePct).toBeCloseTo((229 / 475) * 100, 5)
  expect(measuredDenominator?.avgCachePct).not.toBeCloseTo((229 / 714) * 100, 1)
  expect(measuredDenominator?.avgCachePct).not.toBe(40)
  expect(measuredDenominator?.totalCost).toBe(10)
  expect(measuredDenominator?.totalTokens).toBe(714 + 16)
  expect(measuredDenominator?.burn).toBe(5)
})

// ---------------------------------------------------------------------------
// S5-2: 0%→5% delta shows "new" / "↑ from 0" instead of "—"
// ---------------------------------------------------------------------------

/**
 * S5-2 — when prior value is zero, delta should render "new" or "↑ from 0",
 * NOT the generic "—" fallback.
 *
 * computeDeltaPct(5, 0) returns null (division-by-zero guard) which causes
 * formatDeltaPct(null) → "—". But semantically, going from 0 to any positive
 * value should surface a "new"/"↑ from 0" label rather than silence.
 *
 * EXPECTED FAIL: current formatDeltaPct(null) returns "—", not "new".
 */
test('test_delta_zero_prior_renders_new_not_dash', () => {
  // Prior cost = 0, current cost = 5 → 0%→5% transition
  const priorStats: ProviderCurrentStats[] = [
    {
      provider: 'anthropic',
      totalCost: 0,
      totalTokens: 0,
      avgP95: 0,
      avgErrPct: 0,
      avgCachePct: 0,
      burn: 0,
    },
  ]
  const currentRows: ModelRow[] = [makeRow('anthropic', 5)]

  render(
    <ComparisonPanel
      providers={['anthropic']}
      modelRows={currentRows}
      priorStats={priorStats}
    />
  )

  // Should render "new" or "↑ from 0" — not "—"
  // The cost delta cell (Δ Cost column) should NOT show just "—"
  const allCells = Array.from(document.querySelectorAll('tbody td'))
  const deltaCostCell = allCells[1] // second column = Δ Cost
  expect(deltaCostCell?.textContent).not.toBe('—')
  // Must explicitly signal a "new" value or "from 0" context
  const text = deltaCostCell?.textContent ?? ''
  const signalsNew =
    text.toLowerCase().includes('new') ||
    text.toLowerCase().includes('from 0') ||
    text.includes('↑')
  expect(signalsNew).toBe(true)
})

// ---------------------------------------------------------------------------
// S5-3: sparkline color must be per-provider, not a constant
// ---------------------------------------------------------------------------

/**
 * S5-3 — each provider's sparkline must use a distinct per-provider color.
 *
 * Current implementation hardcodes `const providerColor = 'var(--accent-cool)'`
 * for every row. A table with 2+ providers should have different stroke colors
 * on their sparkline polylines.
 *
 * EXPECTED FAIL: current code sets providerColor = 'var(--accent-cool)' for
 * all providers, so both polylines will have the same stroke.
 */
test('test_comparison_sparkline_color_per_provider', () => {
  // 24 buckets with different totals per provider
  const trendBuckets: TrendBucket[] = Array.from({ length: 24 }, (_, i) => ({
    label: `${i.toString()}h`,
    totals: { anthropic: i * 100, openai: i * 50 },
  }))

  const rows: ModelRow[] = [makeRow('anthropic', 10), makeRow('openai', 5)]

  const { container } = render(
    <ComparisonPanel
      providers={['anthropic', 'openai']}
      modelRows={rows}
      trendBuckets={trendBuckets}
    />
  )

  // Each row's sparkline polyline should carry a stroke attribute
  const polylines = container.querySelectorAll('polyline')
  expect(polylines.length).toBeGreaterThanOrEqual(2)

  // The two polylines must have DIFFERENT stroke colors (per-provider)
  const strokes = Array.from(polylines).map((p) => p.getAttribute('stroke'))
  const uniqueStrokes = new Set(strokes)
  expect(uniqueStrokes.size).toBeGreaterThan(1)
})

// ---------------------------------------------------------------------------
// D1-451 Wave 3 — comparison-panel.helpers (G-1, G-2) + E-3 fixture contract
// ---------------------------------------------------------------------------

/**
 * G-1: Δ Tok increases should not use the same "hot" polarity as cost/errors unless
 * product explicitly treats token growth as bad. Pass column='tokens' (production does).
 */
test('D1-451_G1_delta_tok_increase_uses_neutral_or_non_hot_color', () => {
  const deltaTokUp = 12.5
  expect(deltaColor(deltaTokUp, 'tokens')).not.toBe('var(--accent-hot)')
})

/**
 * G-2: prior=0 on Δ p95 must not show the generic "new" label (latency semantics).
 */
test('D1-451_G2_prior_zero_p95_delta_not_labeled_new', () => {
  const label = formatDeltaPctWithPrior(120, 0, null, 'p95')
  expect(label).not.toBe('new')
  expect(label.length).toBeGreaterThan(0)
})

// ---------------------------------------------------------------------------
// Fork-review Wave 3 — P07-F01 money-as-ms (RED)
// ---------------------------------------------------------------------------

test('cost_from_zero_prior_renders_new_not_ms', () => {
  const label = formatDeltaPctWithPrior(42, 0, null, 'cost')
  expect(label).toBe('new')
  expect(label).not.toMatch(/ms/i)
})

test('D1-451_E3_sparkline_trendBuckets_fixture_satisfies_TrendBucket_type', () => {
  const buckets: TrendBucket[] = [
    { label: '0h', totals: { anthropic: 1 } },
    { label: '1h', totals: { openai: 2 } },
  ]
  expect(buckets.every((b) => typeof b.label === 'string')).toBe(true)
  expect(buckets.every((b) => b.totals !== undefined)).toBe(true)
})

/**
 * P07-F05 — after barrel rename/removal, `./comparison-panel` must resolve to the
 * intended module (barrel re-exports helpers + ComparisonPanel, not .tsx-only).
 */
test('test_comparison_panel_import_resolves_unambiguously', async () => {
  const indexBarrel = path.join(
    import.meta.dirname,
    'comparison-panel.index.ts'
  )
  expect(existsSync(indexBarrel)).toBe(true)
  const resolved = await import('./comparison-panel')
  expect(typeof resolved.computeDeltaPct).toBe('function')
  expect(typeof resolved.ComparisonPanel).toBe('function')
  expect(resolved.ComparisonPanel.name).toBe('ComparisonPanel')
})
