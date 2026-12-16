import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import {
  PromptCachePanel,
  type PromptCacheGroup,
  type PromptCacheReport,
} from './prompt-cache-panel'
import fixtureJson from './prompt-cache-panel.fixture.json'

const NOW = '2026-12-16T12:00:00.000Z'
const fixture = fixtureJson as PromptCacheReport

function renderPanel(
  report: PromptCacheReport | null = fixture,
  loadError?: 'prompt_cache_contract_unavailable'
) {
  return render(
    <PromptCachePanel report={report} now={NOW} loadError={loadError} />
  )
}

function groupArticle(provider: string, model: string) {
  return screen.getByRole('article', { name: `${provider} ${model}` })
}

test('default population shows muse and hides validation rows until selected', async () => {
  const user = userEvent.setup()
  renderPanel()

  expect(groupArticle('muse', 'muse-2')).toBeTruthy()
  expect(screen.queryByText('nous-free')).toBeNull()
  expect(screen.queryByText('client-nous')).toBeNull()

  await user.click(screen.getByRole('checkbox', { name: 'validation' }))

  const nous = groupArticle('nous', 'nous-free')
  expect(nous).toBeTruthy()
  expect(within(nous).getByTestId('request-hit-rate')).toHaveTextContent(
    'partial'
  )
  expect(within(nous).getByTestId('request-hit-rate')).not.toHaveTextContent(
    '0'
  )
  expect(nous).not.toHaveTextContent('0/0')
  expect(nous).not.toHaveTextContent('no traffic')
})

test('shows native provider, resolved model, and client model alias', () => {
  renderPanel()
  const muse = groupArticle('muse', 'muse-2')

  expect(muse).toHaveTextContent('Native provider muse')
  expect(muse).toHaveTextContent('Resolved model muse-2')
  expect(muse).toHaveTextContent('Client model alias-muse')
})

test('shows request hit rate and input-token reuse numerators and denominators', () => {
  renderPanel()
  const muse = groupArticle('muse', 'muse-2')

  expect(within(muse).getByTestId('request-hit-rate')).toHaveTextContent('2/3')
  expect(within(muse).getByTestId('input-token-reuse')).toHaveTextContent(
    '250/1000'
  )
  expect(muse).toHaveTextContent('small sample')
  expect(muse).toHaveTextContent('Write tokens 40')
  expect(muse).toHaveTextContent('Cached tokens 250')
  expect(muse).toHaveTextContent('Uncached input tokens 750')
  expect(muse).toHaveTextContent('Unknown 1')
  expect(screen.getByTestId('prompt-cache-coverage')).toHaveTextContent(
    'gapped'
  )
  expect(screen.getByTestId('prompt-cache-coverage')).toHaveTextContent(
    'missing_counters'
  )
  expect(screen.getByTestId('prompt-cache-coverage')).toHaveTextContent(
    'partial'
  )
})

test('muse miss cost is unavailable and grok shows 0.12 when subagent is included', async () => {
  const user = userEvent.setup()
  renderPanel()

  expect(
    within(groupArticle('muse', 'muse-2')).getByTestId('estimated-miss-cost')
  ).toHaveTextContent('unavailable')
  expect(screen.queryByText('0.12')).toBeNull()
  expect(screen.queryByText('grok-3')).toBeNull()

  await user.click(screen.getByRole('checkbox', { name: 'subagent' }))

  const grok = groupArticle('grok', 'grok-3')
  expect(grok).toHaveTextContent('Native provider xai')
  expect(grok).toHaveTextContent('Resolved model grok-3')
  expect(within(grok).getByTestId('estimated-miss-cost')).toHaveTextContent(
    '0.12'
  )
  expect(within(grok).getByTestId('cost-basis')).toHaveTextContent(
    'published-list'
  )
  expect(within(grok).getByTestId('request-hit-rate')).toHaveTextContent('1/4')
  expect(within(grok).getByTestId('input-token-reuse')).toHaveTextContent(
    '0/400'
  )
  expect(
    within(groupArticle('muse', 'muse-2')).getByTestId('estimated-miss-cost')
  ).toHaveTextContent('unavailable')
})

test('empty groups show no traffic and no fake zero rate', () => {
  renderPanel({
    ...fixture,
    groups: [],
    details: [],
  })

  expect(screen.getByText('no traffic')).toBeTruthy()
  expect(screen.queryByTestId('request-hit-rate')).toBeNull()
  expect(screen.queryByText('0/0')).toBeNull()
  expect(screen.queryByText('0%')).toBeNull()
})

test('a measured zero hit rate displays 0 and is not no traffic', () => {
  const zeroHits: PromptCacheGroup = {
    ...fixture.groups[0]!,
    hits: 0,
    misses: 2,
    measured: 2,
    hit_rate: 0,
    cached_tokens: 0,
    input_tokens: 20,
    token_reuse: 0,
  }
  renderPanel({
    ...fixture,
    groups: [zeroHits],
    details: [],
    coverage: {
      completeness: 'complete',
      truncated: false,
      gaps: [],
    },
  })

  const muse = groupArticle('muse', 'muse-2')
  expect(within(muse).getByTestId('request-hit-rate')).toHaveTextContent('0/2')
  expect(muse).not.toHaveTextContent('no traffic')
  expect(muse).toHaveTextContent('small sample')
})

test('drill-down shows predecessor, gap, field change, and evidence without secrets', async () => {
  const user = userEvent.setup()
  renderPanel({
    ...fixture,
    details: [
      {
        ...fixture.details[0]!,
        prompt: 'INJECTED_PROMPT_TEXT',
        api_key: 'sk-INJECTED_KEY',
        messages: [{ role: 'user', content: 'INJECTED_MESSAGE_TEXT' }],
      },
      {
        session_id: 'sess-other',
        attempt_id: 'att-other',
        trace_id: 'tr-other',
        provider: 'grok',
        model: 'grok-3',
        workload: 'subagent',
        phase: 'post_compaction',
        at: '2026-12-16T02:00:00.000Z',
        gap_seconds: 9,
        predecessor: null,
        counts: {
          input_tokens: 1,
          cached_tokens: 0,
          write_tokens: 0,
          uncached_input_tokens: 1,
        },
        field_changes: ['instructions'],
        cause: null,
        evidence_gap: 'other session gap',
        prompt: 'OTHER_SESSION_PROMPT',
        api_key: 'sk-OTHER_KEY',
      },
    ],
  })

  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Provider' }),
    'muse'
  )
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Model' }),
    'muse-2'
  )

  const detail = screen.getByRole('article', { name: 'Attempt att-9' })
  expect(detail).toHaveTextContent('att-8')
  expect(detail).toHaveTextContent('att-9')
  expect(detail).toHaveTextContent('120')
  expect(detail).toHaveTextContent('toolset')
  expect(detail).toHaveTextContent('miss reason not recorded')
  expect(detail).toHaveTextContent('sess-1')
  expect(detail).toHaveTextContent('tr-9')
  expect(detail).toHaveTextContent('2026-12-16T00:58:00.000Z')
  expect(screen.queryByText('sess-other')).toBeNull()
  expect(screen.queryByText('INJECTED_PROMPT_TEXT')).toBeNull()
  expect(screen.queryByText('INJECTED_MESSAGE_TEXT')).toBeNull()
  expect(screen.queryByText('sk-INJECTED_KEY')).toBeNull()
  expect(screen.queryByText('OTHER_SESSION_PROMPT')).toBeNull()
  expect(screen.queryByText('sk-OTHER_KEY')).toBeNull()
})

test('switching the window from 24h to 1h changes the visible since', async () => {
  const user = userEvent.setup()
  const nowSpy = vi.spyOn(Date, 'now')
  renderPanel()

  const since = screen.getByTestId('prompt-cache-since')
  const until = screen.getByTestId('prompt-cache-until')
  expect(since).toHaveTextContent('2026-12-15T12:00:00.000Z')
  expect(until).toHaveTextContent(NOW)
  expect(nowSpy).not.toHaveBeenCalled()
  nowSpy.mockRestore()

  await user.click(screen.getByRole('button', { name: '1h' }))

  expect(since).toHaveTextContent('2026-12-16T11:00:00.000Z')
  expect(since).not.toHaveTextContent('2026-12-15T12:00:00.000Z')
  expect(until).toHaveTextContent(NOW)

  await user.click(screen.getByRole('button', { name: '48h' }))
  expect(since).toHaveTextContent('2026-12-14T12:00:00.000Z')

  await user.click(screen.getByRole('button', { name: '7d' }))
  expect(since).toHaveTextContent('2026-12-09T12:00:00.000Z')
})

test('boolean first_followup renders as first follow-up or later, not a raw boolean', () => {
  const { container: trueContainer } = renderPanel({
    ...fixture,
    groups: [{ ...fixture.groups[0]!, first_followup: true }],
    details: [],
  })
  const trueRow = groupArticle('muse', 'muse-2')
  expect(trueRow).toHaveTextContent('First follow-up first follow-up')
  expect(trueContainer.textContent).not.toMatch(/\btrue\b/)

  cleanup()

  const { container: falseContainer } = renderPanel({
    ...fixture,
    groups: [{ ...fixture.groups[0]!, first_followup: false }],
    details: [],
  })
  const falseRow = groupArticle('muse', 'muse-2')
  expect(falseRow).toHaveTextContent('First follow-up later')
  expect(falseContainer.textContent).not.toMatch(/\bfalse\b/)
})

test('review selects auto_review and phase filters the visible rows', async () => {
  const user = userEvent.setup()
  const reviewGroup: PromptCacheGroup = {
    ...fixture.groups[0]!,
    provider: 'reviewer',
    native_provider: 'reviewer',
    model: 'review-model',
    resolved_model: 'review-model',
    client_model: 'review-model',
    alias: null,
    route: 'review-route',
    workload: 'auto_review',
    phase: 'compaction',
  }
  const mislabeled: PromptCacheGroup = {
    ...reviewGroup,
    provider: 'plain',
    model: 'plain-review',
    native_provider: 'plain',
    resolved_model: 'plain-review',
    client_model: 'plain-review',
    workload: 'review',
  }
  renderPanel({
    ...fixture,
    groups: [...fixture.groups, reviewGroup, mislabeled],
    details: [],
  })

  expect(screen.queryByText('review-model')).toBeNull()
  expect(screen.queryByText('plain-review')).toBeNull()

  await user.click(screen.getByRole('checkbox', { name: 'review' }))

  const review = groupArticle('reviewer', 'review-model')
  expect(review).toHaveTextContent('Workload auto_review')
  expect(screen.queryByText('plain-review')).toBeNull()

  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Phase' }),
    'warm'
  )
  expect(
    screen.queryByRole('article', { name: 'reviewer review-model' })
  ).toBeNull()
  expect(groupArticle('muse', 'muse-2')).toBeTruthy()
})

test('published report unavailable invents no cache numbers', () => {
  renderPanel(fixture, 'prompt_cache_contract_unavailable')

  expect(screen.getByText(/published report is unavailable/i)).toBeTruthy()
  expect(screen.queryByText('muse-2')).toBeNull()
  expect(screen.queryByText('2/3')).toBeNull()
  expect(screen.queryByText('no traffic')).toBeNull()
  expect(screen.queryByTestId('request-hit-rate')).toBeNull()
  expect(screen.queryByText('0.12')).toBeNull()
})
