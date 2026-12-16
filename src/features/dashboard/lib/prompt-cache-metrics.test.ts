import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  aggregateGroups,
  explainCacheSample,
  filterGroups,
  ratioOrNull,
  REQUEST_HIT_RATE_LABEL,
  TOKEN_REUSE_LABEL,
  type PromptCacheGroup,
  type PromptCacheReport,
} from './prompt-cache-metrics'

const fixture = JSON.parse(
  readFileSync(
    path.join(
      process.cwd(),
      'src/features/dashboard/lib/prompt-cache-report.fixture.json'
    ),
    'utf8'
  )
) as PromptCacheReport

function groups(): PromptCacheGroup[] {
  return structuredClone(fixture.groups)
}

describe('prompt cache metric arithmetic', () => {
  test('ratios stay null instead of coercing null or a non-positive denominator', () => {
    expect(REQUEST_HIT_RATE_LABEL).toBe('Request hit rate')
    expect(TOKEN_REUSE_LABEL).toBe('Input-token reuse')
    expect(ratioOrNull(null, 4)).toBeNull()
    expect(ratioOrNull(1, null)).toBeNull()
    expect(ratioOrNull(Number.NaN, 4)).toBeNull()
    expect(ratioOrNull(1, 0)).toBeNull()
    expect(ratioOrNull(1, 4)).toBe(0.25)
    expect(ratioOrNull(0, 4)).toBe(0)
  })

  test('aggregates summed counters and does not average child hit rates', () => {
    const source = groups()
    const aggregated = aggregateGroups(source)
    const childRateMean = (0.6666666667 + 0.25) / 2

    expect(aggregated.measured).toBe(7)
    expect(aggregated.hits).toBe(3)
    expect(aggregated.misses).toBe(4)
    expect(aggregated.unknown).toBe(3)
    expect(aggregated.hit_rate).toBeCloseTo(3 / 7, 10)
    expect(aggregated.hit_rate).not.toBeCloseTo(childRateMean, 2)
    expect(aggregated.token_reuse).toBeCloseTo(250 / 1400, 10)
    expect(aggregated.write_tokens).toBe(120)
    expect(aggregated.cached_tokens).toBe(250)
    expect(aggregated.uncached_input_tokens).toBe(1150)
    expect(aggregated.input_tokens).toBe(1400)
    expect(aggregated.gaps).toEqual(['partial_token_sums'])
    expect(source.map((group) => group.first_followup)).toEqual([
      'later',
      'none',
      'first_followup',
    ])
  })

  test('unknown counters are not misses', () => {
    const aggregated = aggregateGroups(groups())
    expect(aggregated.misses).toBe(4)
    expect(aggregated.unknown).toBe(3)
  })

  test('filters by workload and route without treating an empty filter as a constraint', () => {
    const source = groups()
    expect(filterGroups(source, {}).map((group) => group.provider)).toEqual([
      'muse',
      'nous',
      'grok',
    ])
    expect(
      filterGroups(source, { workload: 'ordinary' }).map(
        (group) => group.provider
      )
    ).toEqual(['muse'])
    expect(
      filterGroups(source, { route: 'aliased' }).map((group) => group.provider)
    ).toEqual(['grok'])
    expect(
      filterGroups(source, { alias: 'grok' }).map((group) => group.alias)
    ).toEqual(['grok'])
  })

  test('empty groups and a zero input-token sum have null rates', () => {
    expect(aggregateGroups([]).hit_rate).toBeNull()
    expect(aggregateGroups([]).token_reuse).toBeNull()
    expect(aggregateGroups([]).input_tokens).toBeNull()

    const zeroInput = groups()[0]
    if (zeroInput === undefined) throw new Error('missing muse group')
    zeroInput.input_tokens = 0
    zeroInput.cached_tokens = 10
    expect(aggregateGroups([zeroInput]).token_reuse).toBeNull()
  })

  test('hit rate and token reuse stay distinct on a group', () => {
    const grok = groups().find((group) => group.provider === 'grok')
    if (grok === undefined) throw new Error('missing grok group')
    expect(grok.hit_rate).toBe(0.25)
    expect(grok.token_reuse).toBe(0)
    expect(grok.hit_rate).not.toBe(grok.token_reuse)

    const aggregated = aggregateGroups([grok])
    expect(aggregated.hit_rate).toBe(0.25)
    expect(aggregated.token_reuse).toBe(0)
    expect(grok.first_followup).toBe('first_followup')
  })

  test('boolean first_followup is not coerced', () => {
    const grok = groups().find((group) => group.provider === 'grok')
    if (grok === undefined) throw new Error('missing grok group')
    const flagged: PromptCacheGroup = { ...grok, first_followup: true }
    aggregateGroups([flagged])
    expect(flagged.first_followup).toBe(true)
    expect(
      filterGroups([flagged], { route: 'aliased' })[0]?.first_followup
    ).toBe(true)
  })

  test('explains empty, partial, small, and measured zero hit-rate samples', () => {
    expect(
      explainCacheSample({
        attempts: 0,
        measured: 0,
        hits: 0,
        unknown: 0,
        coverageCompleteness: 'complete',
      })
    ).toBe('no-traffic')

    expect(
      explainCacheSample({
        attempts: 2,
        measured: 0,
        hits: 0,
        unknown: 2,
        coverageCompleteness: 'gapped',
      })
    ).toBe('partial')

    expect(
      explainCacheSample({
        attempts: 4,
        measured: 3,
        hits: 2,
        unknown: 1,
        coverageCompleteness: 'gapped',
      })
    ).toBe('small-sample')

    const measuredZero = explainCacheSample({
      attempts: 4,
      measured: 4,
      hits: 0,
      unknown: 0,
      coverageCompleteness: 'complete',
    })
    expect(measuredZero).not.toBe('no-traffic')
    expect(measuredZero).toBe('small-sample')

    expect(
      explainCacheSample({
        attempts: 6,
        measured: 6,
        hits: 0,
        unknown: 0,
        coverageCompleteness: 'complete',
      })
    ).toBe('measured')
  })
})
