import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import {
  PromptCachePanel,
  type PromptCacheDetail,
  type PromptCacheGroup,
  type PromptCacheReport,
} from './prompt-cache-panel'
import fixtureJson from './prompt-cache-panel.fixture.json'

const NOW = '2026-12-16T12:00:00.000Z'
const fixture = fixtureJson as PromptCacheReport

const fetchMock = vi.fn()
let expectNoFetch = true

beforeEach(() => {
  expectNoFetch = true
  fetchMock.mockReset()
  fetchMock.mockImplementation(() => {
    throw new Error('unexpected fetch')
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  if (expectNoFetch) expect(fetchMock).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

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

test('default population shows muse and alias and hides validation', async () => {
  const user = userEvent.setup()
  renderPanel()

  const muse = groupArticle('muse', 'muse-2')
  expect(muse).toHaveTextContent('alias-muse')
  expect(muse).toHaveTextContent('Model muse-2')
  expect(muse).toHaveTextContent('Route flags direct')
  expect(muse).toHaveTextContent('History continuing')
  expect(muse).toHaveTextContent('First follow-up later')
  expect(screen.queryByRole('article', { name: 'nous nous-free' })).toBeNull()
  expect(muse.textContent).not.toMatch(/\bfalse\b/)

  await user.click(screen.getByRole('checkbox', { name: 'validation' }))

  const nous = groupArticle('nous', 'nous-free')
  expect(within(nous).getByTestId('request-hit-rate')).toHaveTextContent(
    'partial'
  )
  expect(within(nous).getByTestId('request-hit-rate')).not.toHaveTextContent(
    '0'
  )
  expect(within(nous).getByTestId('input-token-reuse')).not.toHaveTextContent(
    '0'
  )
  expect(nous).not.toHaveTextContent('0/0')
  expect(nous).not.toHaveTextContent('no traffic')
})

test('shows hit rate and token reuse numerators and denominators', () => {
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
  expect(screen.getByTestId('prompt-cache-coverage')).toHaveTextContent(
    'not truncated'
  )
})

test('muse cost is unavailable and the subagent row shows 0.12', async () => {
  const user = userEvent.setup()
  renderPanel()

  expect(
    within(groupArticle('muse', 'muse-2')).getByTestId('estimated-cost')
  ).toHaveTextContent('unavailable')
  expect(screen.queryByText('0.12')).toBeNull()
  expect(screen.queryByRole('article', { name: 'xai grok-3' })).toBeNull()

  await user.click(screen.getByRole('checkbox', { name: 'subagent' }))

  const grok = groupArticle('xai', 'grok-3')
  expect(grok).toHaveTextContent('Alias grok')
  expect(grok).toHaveTextContent('Route flags codex_via_grok')
  expect(grok).toHaveTextContent('first follow-up')
  expect(within(grok).getByTestId('estimated-cost')).toHaveTextContent('0.12')
  expect(within(grok).getByTestId('price-basis')).toHaveTextContent(
    'observed_response_cost'
  )
  expect(within(grok).getByTestId('request-hit-rate')).toHaveTextContent('1/4')
  expect(within(grok).getByTestId('input-token-reuse')).toHaveTextContent(
    '0/400'
  )
  expect(grok.textContent).not.toMatch(/\btrue\b/)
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
    hit_rate_numerator: 0,
    hit_rate_denominator: 2,
    token_reuse_numerator: 0,
    token_reuse_denominator: 20,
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
      truncation: { groups: false, details: false },
      gaps: [],
    },
  })

  const muse = groupArticle('muse', 'muse-2')
  expect(within(muse).getByTestId('request-hit-rate')).toHaveTextContent('0/2')
  expect(muse).not.toHaveTextContent('no traffic')
  expect(muse).toHaveTextContent('small sample')
})

test('same route flags and different attempt classes do not share call ids', async () => {
  const user = userEvent.setup()
  const primary: PromptCacheGroup = {
    ...fixture.groups[0]!,
    attempt_class: 'primary',
  }
  const retry: PromptCacheGroup = {
    ...fixture.groups[0]!,
    attempt_class: 'retry',
  }
  const primaryDetail: PromptCacheDetail = {
    ...fixture.details[0]!,
    provider: 'muse',
    model: 'muse-2',
    attempt_class: 'primary',
    prompt: 'INJECTED_PROMPT_TEXT',
    api_key: 'sk-INJECTED_KEY',
    messages: [{ role: 'user', content: 'INJECTED_MESSAGE_TEXT' }],
  }
  const retryDetail: PromptCacheDetail = {
    ...fixture.details[0]!,
    call_id: 'call-retry',
    predecessor_call_id: 'pred-retry',
    session_id: 'sess-retry',
    provider: 'muse',
    model: 'muse-2',
    attempt_class: 'retry',
    prompt: 'OTHER_SESSION_PROMPT',
    api_key: 'sk-OTHER_KEY',
  }
  renderPanel({
    ...fixture,
    groups: [primary, retry],
    details: [primaryDetail, retryDetail],
  })

  const cards = screen.getAllByRole('article', { name: 'muse muse-2' })
  expect(cards).toHaveLength(2)
  const primaryCard = cards.find((card) =>
    card.textContent?.includes('Attempt class primary')
  )
  expect(primaryCard).toBeTruthy()
  await user.click(
    within(primaryCard as HTMLElement).getByRole('button', {
      name: 'Select muse muse-2',
    })
  )

  const detail = screen.getByRole('article', { name: 'Call att-9' })
  expect(detail).toHaveTextContent('att-8')
  expect(detail).toHaveTextContent('att-9')
  expect(screen.queryByRole('article', { name: 'Call call-retry' })).toBeNull()
  expect(document.body.textContent).not.toContain('pred-retry')
  expect(document.body.textContent).not.toContain('sess-retry')
  expect(document.body.textContent).not.toContain('INJECTED_PROMPT_TEXT')
  expect(document.body.textContent).not.toContain('INJECTED_MESSAGE_TEXT')
  expect(document.body.textContent).not.toContain('sk-INJECTED_KEY')
  expect(document.body.textContent).not.toContain('OTHER_SESSION_PROMPT')
  expect(document.body.textContent).not.toContain('sk-OTHER_KEY')
})

test('a single-group report shows att-8 and att-9', async () => {
  const user = userEvent.setup()
  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [
      {
        ...fixture.details[0]!,
        prompt: 'INJECTED_PROMPT_TEXT',
        api_key: 'sk-INJECTED_KEY',
        messages: [{ role: 'user', content: 'INJECTED_MESSAGE_TEXT' }],
      },
    ],
  })

  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))

  const detail = screen.getByRole('article', { name: 'Call att-9' })
  expect(detail).toHaveTextContent('att-8')
  expect(detail).toHaveTextContent('att-9')
  expect(detail).toHaveTextContent('120')
  expect(detail).toHaveTextContent('toolset')
  expect(detail).toHaveTextContent('sess-1')
  expect(detail).toHaveTextContent('2026-12-16T01:00:00.000Z')
  expect(detail).toHaveTextContent('no_raw_content')
  expect(detail).toHaveTextContent('divergence not recorded')
  expect(screen.getByRole('link', { name: /sess-1/ })).toHaveAccessibleName(
    /att-9/
  )
  expect(document.body.textContent).not.toContain('INJECTED_PROMPT_TEXT')
  expect(document.body.textContent).not.toContain('INJECTED_MESSAGE_TEXT')
  expect(document.body.textContent).not.toContain('sk-INJECTED_KEY')
})

test('an unscoped detail in a multi-group report does not reveal call ids', async () => {
  const user = userEvent.setup()
  renderPanel()
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  expect(screen.getByText('detail scope is not unique')).toBeTruthy()
  expect(screen.queryByRole('article', { name: 'Call att-9' })).toBeNull()
  expect(document.body.textContent).not.toContain('att-8')
  expect(document.body.textContent).not.toContain('att-9')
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
})

test('boolean first_followup true renders as first follow-up', () => {
  const { container } = renderPanel({
    ...fixture,
    groups: [{ ...fixture.groups[0]!, first_followup: true }],
    details: [],
  })
  const row = groupArticle('muse', 'muse-2')
  expect(row).toHaveTextContent('First follow-up first follow-up')
  expect(container.textContent).not.toMatch(/\btrue\b/)
  cleanup()

  const { container: unknownContainer } = renderPanel({
    ...fixture,
    groups: [{ ...fixture.groups[0]!, first_followup: null }],
    details: [],
  })
  expect(groupArticle('muse', 'muse-2')).toHaveTextContent(
    'First follow-up unknown'
  )
  expect(unknownContainer.textContent).not.toMatch(/\bnull\b/)
})

test('review selects auto_review and phase filters the visible rows', async () => {
  const user = userEvent.setup()
  const reviewGroup: PromptCacheGroup = {
    ...fixture.groups[0]!,
    provider: 'reviewer',
    model: 'review-model',
    alias: null,
    workload: 'auto_review',
    phase: 'compaction',
    history_kind: 'unknown',
    route: {
      direct: false,
      aliased: true,
      codex_via_grok: false,
      free: false,
      paid: null,
    },
  }
  const mislabeled: PromptCacheGroup = {
    ...reviewGroup,
    provider: 'plain',
    model: 'plain-review',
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

test('null report does not fetch', () => {
  renderPanel(null)
  expect(screen.getByText('no traffic')).toBeTruthy()
  expect(screen.queryByTestId('request-hit-rate')).toBeNull()
})

test('undefined report loads the published prompt-cache report', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const workload = new URL(
      String(input),
      'http://localhost'
    ).searchParams.get('workload')
    const groups =
      workload === 'ordinary'
        ? [
            {
              ...fixture.groups[0],
              provider: 'live',
              model: 'live-model',
              workload: 'ordinary',
            },
          ]
        : []
    return Promise.resolve(
      new Response(JSON.stringify({ schema_version: 1, groups, details: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    )
  })

  render(<PromptCachePanel now={NOW} />)

  expect(
    await screen.findByRole('article', { name: 'live live-model' })
  ).toBeTruthy()
  const urls = () => fetchMock.mock.calls.map((call) => String(call[0]))
  expect(
    urls().some((url) => url.includes('/api/shell/reports/prompt-cache'))
  ).toBe(true)
  expect(urls().some((url) => url.includes('environment=litellm-alpha'))).toBe(
    true
  )
  expect(urls().some((url) => url.includes('details=true'))).toBe(true)
  expect(urls().some((url) => url.includes('workload=ordinary'))).toBe(true)

  const callsBeforeWindow = fetchMock.mock.calls.length
  await user.click(screen.getByRole('button', { name: '1h' }))
  await waitFor(() => {
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBeforeWindow)
  })
  expect(
    urls().some((url) => url.includes('2026-12-16T11%3A00%3A00.000Z'))
  ).toBe(true)

  await user.click(screen.getByRole('checkbox', { name: 'review' }))
  await waitFor(() => {
    expect(urls().some((url) => url.includes('workload=auto_review'))).toBe(
      true
    )
  })
})

test('changing the environment changes the prompt-cache fetch URL', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  fetchMock.mockImplementation(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          schema_version: 1,
          groups: [
            {
              ...fixture.groups[0],
              provider: 'live',
              model: 'live-model',
              workload: 'ordinary',
            },
          ],
          details: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
  )

  render(<PromptCachePanel now={NOW} />)
  expect(
    await screen.findByRole('article', { name: 'live live-model' })
  ).toBeTruthy()
  const urls = () => fetchMock.mock.calls.map((call) => String(call[0]))
  expect(urls().some((url) => url.includes('environment=litellm-alpha'))).toBe(
    true
  )
  expect(urls().some((url) => url.includes('details=true'))).toBe(true)

  const environment = screen.getByRole('textbox', { name: 'Environment' })
  await user.clear(environment)
  await user.type(environment, 'litellm-beta')
  await waitFor(() => {
    expect(urls().some((url) => url.includes('environment=litellm-beta'))).toBe(
      true
    )
  })
})

test('a truncated summary says the cards are a limited slice', () => {
  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [],
    summary: {
      attempts: 20,
      measured: 17,
      hits: 9,
      misses: 8,
      unknown: 1,
      ineligible: 0,
      groups_total: 4,
      groups_returned: 1,
      details_total: 6,
      details_returned: 0,
      prefix_change_measured: 0,
      unexplained_prefix_changes: 0,
    },
  })

  const slice = screen.getByTestId('prompt-cache-limited-slice')
  expect(slice).toHaveTextContent('limited slice')
  expect(slice).toHaveTextContent('Measured 17')
  expect(slice).toHaveTextContent('Hits 9')
  expect(slice).toHaveTextContent('Misses 8')
  expect(slice).toHaveTextContent('Groups 1/4')
})

test('a detail attempt id is shown with the call id', async () => {
  const user = userEvent.setup()
  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [
      {
        ...fixture.details[0]!,
        call_id: 'call-9',
        attempt_id: 'att-9',
      },
    ],
  })

  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))

  const detail = screen.getByRole('article', { name: 'Call call-9' })
  expect(detail).toHaveTextContent('Attempt att-9')
  expect(detail).toHaveTextContent('Call call-9')
  expect(screen.getByRole('link', { name: /sess-1/ })).toHaveAccessibleName(
    'Session sess-1 call call-9 Attempt att-9'
  )
})

test('coverage gaps do not render call or session ids', () => {
  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [],
    coverage: {
      completeness: 'gapped',
      truncation: { groups: false, details: false },
      gaps: [
        {
          kind: 'null_start_time',
          count: 3,
          call_id: 'secret',
          session_id: 'sess',
        },
      ],
    },
  })

  expect(screen.getByTestId('prompt-cache-coverage')).toHaveTextContent(
    'null_start_time'
  )
  expect(document.body.textContent).not.toContain('secret')
  expect(document.body.textContent).not.toContain('sess')
})

test('null predecessor renders the words no predecessor', async () => {
  const user = userEvent.setup()
  const detail: PromptCacheDetail = {
    ...fixture.details[0]!,
    predecessor_call_id: null,
  }
  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [detail],
  })
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  expect(screen.getByRole('article', { name: 'Call att-9' })).toHaveTextContent(
    'no predecessor'
  )
})
