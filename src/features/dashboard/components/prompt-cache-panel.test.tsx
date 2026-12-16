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
  expect(muse).toHaveTextContent('Baseline true')
  expect(muse).toHaveTextContent('First follow-up false')
  expect(screen.queryByRole('article', { name: 'nous nous-free' })).toBeNull()

  await user.click(screen.getByRole('checkbox', { name: 'validation' }))

  const nous = groupArticle('nous', 'nous-free')
  expect(within(nous).getByTestId('request-hit-rate')).toHaveTextContent(
    'partial'
  )
  expect(within(nous).getByTestId('request-hit-rate')).not.toHaveTextContent(
    '0'
  )
  expect(within(nous).getByTestId('request-hit-rate')).not.toHaveTextContent(
    '%'
  )
  expect(within(nous).getByTestId('input-token-reuse')).not.toHaveTextContent(
    '0'
  )
  expect(within(nous).getByTestId('input-token-reuse')).not.toHaveTextContent(
    '%'
  )
  expect(nous).not.toHaveTextContent('0/0')
  expect(nous).not.toHaveTextContent('no traffic')
})

test('shows hit rate and token reuse numerators and denominators', () => {
  renderPanel()
  const muse = groupArticle('muse', 'muse-2')

  expect(within(muse).getByTestId('request-hit-rate')).toHaveTextContent('2/3')
  expect(within(muse).getByTestId('request-hit-rate')).toHaveTextContent(
    '66.7%'
  )
  expect(within(muse).getByTestId('input-token-reuse')).toHaveTextContent(
    '250/1000'
  )
  expect(within(muse).getByTestId('input-token-reuse')).toHaveTextContent('25%')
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
  expect(grok).toHaveTextContent('First follow-up true')
  expect(within(grok).getByTestId('estimated-cost')).toHaveTextContent('0.12')
  expect(within(grok).getByTestId('price-basis')).toHaveTextContent(
    'observed_response_cost'
  )
  expect(within(grok).getByTestId('request-hit-rate')).toHaveTextContent('1/4')
  expect(within(grok).getByTestId('request-hit-rate')).toHaveTextContent('25%')
  expect(within(grok).getByTestId('input-token-reuse')).toHaveTextContent(
    '0/400'
  )
  expect(within(grok).getByTestId('input-token-reuse')).toHaveTextContent('0%')
  expect(grok).toHaveTextContent('Baseline true')
})

test('empty ordinary baseline says there is no ordinary baseline traffic', () => {
  renderPanel({
    ...fixture,
    groups: [],
    details: [],
  })

  expect(screen.getByText('no ordinary baseline traffic')).toBeTruthy()
  expect(screen.queryByText('no traffic')).toBeNull()
  expect(screen.queryByText(/window has no traffic/i)).toBeNull()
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
  expect(within(muse).getByTestId('request-hit-rate')).toHaveTextContent('0%')
  expect(within(muse).getByTestId('input-token-reuse')).toHaveTextContent(
    '0/20'
  )
  expect(within(muse).getByTestId('input-token-reuse')).toHaveTextContent('0%')
  expect(muse).not.toHaveTextContent('no traffic')
  expect(muse).toHaveTextContent('small sample')
})

test('same route flags and different attempt classes do not share call ids', async () => {
  const user = userEvent.setup()
  const primary: PromptCacheGroup = {
    ...fixture.groups[0]!,
    endpoint: null,
    account_scope: null,
    revision: null,
    attempt_class: 'primary',
    estimate_quality: null,
  }
  const retry: PromptCacheGroup = {
    ...primary,
    attempt_class: 'retry',
  }
  const primaryDetail: PromptCacheDetail = {
    ...fixture.details[0]!,
    provider: primary.provider,
    model: primary.model,
    endpoint: null,
    alias: primary.alias,
    account_scope: null,
    revision: null,
    workload: primary.workload,
    phase: primary.phase,
    attempt_class: 'primary',
    baseline: primary.baseline,
    first_followup: primary.first_followup,
    history_kind: primary.history_kind,
    estimate_quality: null,
    route: primary.route,
    prompt: 'INJECTED_PROMPT_TEXT',
    api_key: 'sk-INJECTED_KEY',
    messages: [{ role: 'user', content: 'INJECTED_MESSAGE_TEXT' }],
  }
  const retryDetail: PromptCacheDetail = {
    ...primaryDetail,
    call_id: 'call-retry',
    predecessor_call_id: 'pred-retry',
    session_id: 'sess-retry',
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

  expect(screen.queryByRole('region', { name: 'Selected scope' })).toBeNull()
  expect(screen.queryByRole('article', { name: 'Call att-9' })).toBeNull()

  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))

  const scope = screen.getByRole('region', { name: 'Selected scope' })
  const groups = screen.getByRole('region', { name: 'Prompt cache groups' })
  expect(
    scope.compareDocumentPosition(groups) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  expect(groups.contains(scope)).toBe(false)
  expect(scope).toHaveTextContent('Provider muse')
  expect(scope).toHaveTextContent('Model muse-2')
  expect(scope).toHaveTextContent('Alias alias-muse')
  expect(scope).toHaveTextContent('Workload ordinary')
  expect(scope).toHaveTextContent('Phase warm')
  expect(scope).toHaveTextContent('measured/attempts 3/4')
  const detail = within(scope).getByRole('article', { name: 'Call att-9' })
  expect(
    within(scope).getByRole('heading', { name: 'Miss drill-down' })
  ).toBeTruthy()
  expect(detail).toHaveTextContent('att-8')
  expect(detail).toHaveTextContent('att-9')
  expect(detail).toHaveTextContent('120')
  expect(detail).toHaveTextContent('toolset')
  expect(detail).toHaveTextContent('sess-1')
  expect(detail).toHaveTextContent('2026-12-16T01:00:00.000Z')
  expect(detail).toHaveTextContent('no_raw_content')
  expect(detail).toHaveTextContent('divergence not recorded')
  expect(screen.getByRole('button', { name: /sess-1/ })).toHaveAccessibleName(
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

  expect(screen.getByRole('button', { name: '24h' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(screen.getByRole('button', { name: '1h' })).toHaveAttribute(
    'aria-pressed',
    'false'
  )

  await user.click(screen.getByRole('button', { name: '1h' }))

  expect(screen.getByRole('button', { name: '1h' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(screen.getByRole('button', { name: '24h' })).toHaveAttribute(
    'aria-pressed',
    'false'
  )

  expect(since).toHaveTextContent('2026-12-16T11:00:00.000Z')
  expect(since).not.toHaveTextContent('2026-12-15T12:00:00.000Z')
  expect(until).toHaveTextContent(NOW)
})

test('boolean first_followup true renders as the word true', () => {
  renderPanel({
    ...fixture,
    groups: [{ ...fixture.groups[0]!, first_followup: true }],
    details: [],
  })
  const row = groupArticle('muse', 'muse-2')
  expect(row).toHaveTextContent('First follow-up true')
  expect(row).toHaveTextContent('Baseline true')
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
  expect(screen.getByText('no ordinary baseline traffic')).toBeTruthy()
  expect(screen.queryByText('no traffic')).toBeNull()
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
  expect(urls().some((url) => url.includes('group_limit=1000'))).toBe(true)
  expect(urls().some((url) => url.includes('limit=200'))).toBe(true)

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
    expect(
      screen.getByRole('article', { name: 'live live-model' })
    ).toBeTruthy()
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
  expect(screen.getByRole('button', { name: /sess-1/ })).toHaveAccessibleName(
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

test('baseline false stays hidden until all baselines are shown', async () => {
  const user = userEvent.setup()
  renderPanel({
    ...fixture,
    groups: [
      fixture.groups[0]!,
      {
        ...fixture.groups[0]!,
        provider: 'other',
        model: 'other-model',
        baseline: false,
      },
    ],
    details: [],
  })

  expect(
    screen.queryByRole('article', { name: 'other other-model' })
  ).toBeNull()
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Baseline' }),
    'all'
  )
  const other = groupArticle('other', 'other-model')
  expect(other).toHaveTextContent('Baseline false')
  expect(other).toHaveTextContent('First follow-up false')
})

test('different first_followup values do not share call ids', async () => {
  const user = userEvent.setup()
  const later: PromptCacheGroup = {
    ...fixture.groups[0]!,
    endpoint: null,
    account_scope: null,
    revision: null,
    attempt_class: null,
    estimate_quality: null,
    first_followup: false,
  }
  const first: PromptCacheGroup = {
    ...later,
    first_followup: true,
  }
  const laterDetail: PromptCacheDetail = {
    ...fixture.details[0]!,
    provider: later.provider,
    model: later.model,
    endpoint: null,
    alias: later.alias,
    account_scope: null,
    revision: null,
    workload: later.workload,
    phase: later.phase,
    attempt_class: null,
    baseline: later.baseline,
    first_followup: false,
    history_kind: later.history_kind,
    estimate_quality: null,
    route: later.route,
    call_id: 'later-call',
  }
  const firstDetail: PromptCacheDetail = {
    ...laterDetail,
    first_followup: true,
    call_id: 'first-call',
    session_id: 'sess-first',
    predecessor_call_id: 'pred-first',
  }
  renderPanel({
    ...fixture,
    groups: [later, first],
    details: [laterDetail, firstDetail],
  })

  const cards = screen.getAllByRole('article', { name: 'muse muse-2' })
  const laterCard = cards.find((card) =>
    card.textContent?.includes('First follow-up false')
  )
  expect(laterCard).toBeTruthy()
  await user.click(
    within(laterCard as HTMLElement).getByRole('button', {
      name: 'Select muse muse-2',
    })
  )
  expect(screen.getByRole('article', { name: 'Call later-call' })).toBeTruthy()
  expect(screen.queryByRole('article', { name: 'Call first-call' })).toBeNull()
  expect(document.body.textContent).not.toContain('sess-first')
  expect(document.body.textContent).not.toContain('pred-first')
})

test('group_ref drill-down ignores the other group call ids', async () => {
  const user = userEvent.setup()
  renderPanel({
    ...fixture,
    groups: [
      { ...fixture.groups[0]!, group_ref: 'g-left' },
      {
        ...fixture.groups[0]!,
        model: 'muse-2b',
        group_ref: 'g-right',
      },
    ],
    details: [
      { ...fixture.details[0]!, group_ref: 'g-left', call_id: 'left-call' },
      {
        ...fixture.details[0]!,
        group_ref: 'g-right',
        call_id: 'right-call',
        session_id: 'sess-right',
      },
    ],
  })

  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  expect(screen.getByRole('article', { name: 'Call left-call' })).toBeTruthy()
  expect(screen.queryByRole('article', { name: 'Call right-call' })).toBeNull()
  expect(document.body.textContent).not.toContain('sess-right')
})

test('a truncated page with measured traffic and no cards does not say no traffic', () => {
  renderPanel({
    ...fixture,
    groups: [],
    details: [],
    summary: {
      measured: 4,
      hits: 1,
      misses: 3,
      groups_total: 4,
      groups_returned: 0,
    },
    coverage: {
      completeness: 'truncated',
      truncation: { groups: true, details: false },
      gaps: [],
    },
  })

  expect(
    screen.getByText('the returned page has no matching cards')
  ).toBeTruthy()
  expect(screen.queryByText('no traffic')).toBeNull()
  expect(screen.getByTestId('prompt-cache-limited-slice')).toHaveTextContent(
    'Measured 4'
  )
})

test('opening a session fetches diagnostics without rendering secrets', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = String(input)
    if (!url.includes('/api/shell/reports/usage/session-diagnostics')) {
      throw new Error(`unexpected fetch ${url}`)
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          sessionDiagnostics: [
            {
              id: 'row-1',
              session_id: 'sess-1',
              environment: 'litellm-alpha',
            },
            {
              id: 'row-2',
              session_id: 'sess-1',
              environment: 'litellm-alpha',
            },
          ],
          prompt: 'SECRET_PROMPT',
          api_key: 'sk-SECRET',
          messages: [{ content: 'SECRET_MESSAGE' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
  })
  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [fixture.details[0]!],
  })
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  await user.click(screen.getByRole('button', { name: /sess-1/ }))
  expect(await screen.findByText('Session sess-1 diagnostics 2')).toBeTruthy()
  const diagnosticUrl = fetchMock.mock.calls
    .map((call) => String(call[0]))
    .find((url) => url.includes('session-diagnostics'))
  const parsed = new URL(diagnosticUrl ?? '', 'http://localhost')
  expect(parsed.searchParams.get('session_id')).toBe('sess-1')
  expect(parsed.searchParams.get('from')).toBe('2026-12-15')
  expect(parsed.searchParams.get('to')).toBe('2026-12-17')
  expect(parsed.searchParams.get('environment')).toBe('litellm-alpha')
  expect(document.body.textContent).not.toContain('SECRET_PROMPT')
  expect(document.body.textContent).not.toContain('SECRET_MESSAGE')
  expect(document.body.textContent).not.toContain('sk-SECRET')
})

test('merged workloads do not keep the first workload summary', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const workload = new URL(
      String(input),
      'http://localhost'
    ).searchParams.get('workload')
    return Promise.resolve(
      new Response(
        JSON.stringify({
          schema_version: 1,
          environment: 'somewhere-else',
          summary: {
            measured: workload === 'ordinary' ? 99 : 1,
            hits: 1,
            misses: 1,
            groups_total: 2,
            groups_returned: 1,
          },
          groups: [
            {
              ...fixture.groups[0],
              provider: workload,
              model: `${workload}-model`,
              workload,
            },
          ],
          details: [],
          coverage: {
            completeness: 'truncated',
            truncation: { groups: true, details: false },
            gaps: [],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
  })

  render(<PromptCachePanel now={NOW} />)
  expect(await screen.findByText(/Measured 99/)).toBeTruthy()
  await user.click(screen.getByRole('checkbox', { name: 'validation' }))
  await screen.findByRole('article', { name: 'validation validation-model' })
  expect(screen.queryByText(/Measured 99/)).toBeNull()
  expect(screen.queryByTestId('prompt-cache-limited-slice')).toBeNull()
})

test('a null alias detail response with two groups is not unique', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  const group: PromptCacheGroup = {
    ...fixture.groups[0]!,
    provider: 'live',
    model: 'live-model',
    alias: null,
  }
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost')
    const isDetail = url.searchParams.get('provider') === 'live'
    return Promise.resolve(
      new Response(
        JSON.stringify({
          schema_version: 1,
          environment: 'litellm-alpha',
          groups: isDetail
            ? [group, { ...group, first_followup: true }]
            : [group],
          details: [{ ...fixture.details[0], call_id: 'should-not-show' }],
          coverage: {
            completeness: 'complete',
            truncation: { groups: false, details: false },
            gaps: [],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
  })

  render(<PromptCachePanel now={NOW} />)
  await user.click(
    await screen.findByRole('button', { name: 'Select live live-model' })
  )
  expect(await screen.findByText('detail scope is not unique')).toBeTruthy()
  expect(
    screen.queryByRole('article', { name: 'Call should-not-show' })
  ).toBeNull()
  const detailUrl = fetchMock.mock.calls
    .map((call) => String(call[0]))
    .find((url) => url.includes('provider=live'))
  const parsed = new URL(detailUrl ?? '', 'http://localhost')
  expect(parsed.searchParams.get('model')).toBe('live-model')
  expect(parsed.searchParams.has('endpoint')).toBe(false)
  expect(parsed.searchParams.get('workload')).toBe('ordinary')
  expect(parsed.searchParams.get('phase')).toBe('warm')
  expect(parsed.searchParams.has('alias')).toBe(false)
  expect(parsed.searchParams.has('account_scope')).toBe(false)
  expect(parsed.searchParams.has('revision')).toBe(false)
})

test('group and detail fetches send independent group_limit and limit', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  const group: PromptCacheGroup = {
    ...fixture.groups[0]!,
    provider: 'live',
    model: 'live-model',
    alias: 'alias-live',
    endpoint: 'https://example.test/v1',
    group_ref: 'a'.repeat(32),
  }
  fetchMock.mockImplementation(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          schema_version: 1,
          groups: [group],
          details: [],
          coverage: { completeness: 'complete', gaps: [] },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
  )

  render(<PromptCachePanel now={NOW} />)
  await screen.findByRole('article', { name: 'live live-model' })
  const groupUrl = new URL(
    String(fetchMock.mock.calls[0]?.[0]),
    'http://localhost'
  )
  expect(groupUrl.searchParams.get('group_limit')).toBe('1000')
  expect(groupUrl.searchParams.get('limit')).toBe('200')
  expect(groupUrl.searchParams.has('group_ref')).toBe(false)

  await user.click(
    screen.getByRole('button', { name: 'Select live live-model' })
  )
  await waitFor(() => {
    expect(
      fetchMock.mock.calls.some((call) =>
        String(call[0]).includes('provider=live')
      )
    ).toBe(true)
  })
  const detailUrl = new URL(
    fetchMock.mock.calls
      .map((call) => String(call[0]))
      .find((url) => url.includes('provider=live')) ?? '',
    'http://localhost'
  )
  expect(detailUrl.searchParams.get('group_limit')).toBe('1000')
  expect(detailUrl.searchParams.get('limit')).toBe('200')
  expect(detailUrl.searchParams.get('provider')).toBe('live')
  expect(detailUrl.searchParams.get('model')).toBe('live-model')
  expect(detailUrl.searchParams.get('endpoint')).toBe('https://example.test/v1')
  expect(detailUrl.searchParams.get('workload')).toBe('ordinary')
  expect(detailUrl.searchParams.get('phase')).toBe('warm')
  expect(detailUrl.searchParams.get('alias')).toBe('alias-live')
  expect(detailUrl.searchParams.has('group_ref')).toBe(false)
})

test('truncated details keep the selected group_ref call id and the limited slice', async () => {
  const user = userEvent.setup()
  renderPanel({
    ...fixture,
    groups: [
      { ...fixture.groups[0]!, group_ref: 'g-left' },
      {
        ...fixture.groups[0]!,
        model: 'muse-2b',
        group_ref: 'g-right',
      },
    ],
    details: [
      {
        ...fixture.details[0]!,
        group_ref: 'g-left',
        call_id: 'left-call',
        outcome: 'miss',
      },
      {
        ...fixture.details[0]!,
        group_ref: 'g-right',
        call_id: 'right-call',
        outcome: 'miss',
        session_id: 'sess-right',
      },
    ],
    summary: {
      measured: 9,
      hits: 2,
      misses: 7,
      groups_total: 2,
      groups_returned: 2,
      details_total: 249,
      details_returned: 200,
    },
    coverage: {
      completeness: 'truncated',
      truncation: { groups: false, details: true },
      gaps: [],
    },
  })

  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))

  expect(screen.getByRole('article', { name: 'Call left-call' })).toBeTruthy()
  expect(screen.queryByRole('article', { name: 'Call right-call' })).toBeNull()
  expect(document.body.textContent).not.toContain('sess-right')
  const slice = screen.getByTestId('prompt-cache-limited-slice')
  expect(slice).not.toHaveTextContent('limited slice')
  expect(slice).toHaveTextContent('The miss list is limited')
  expect(slice).toHaveTextContent('Details 200/249')
  expect(slice).toHaveTextContent('Groups 2/2')
  expect(slice).not.toHaveTextContent('Measured')
  expect(document.body.textContent?.toLowerCase()).not.toContain('full miss')
})

test('unknown and synthetic stay off ordinary until their controls are selected', async () => {
  const user = userEvent.setup()
  const unknownGroup: PromptCacheGroup = {
    ...fixture.groups[0]!,
    provider: 'shadow',
    model: 'shadow-model',
    workload: 'unknown',
    baseline: false,
  }
  const syntheticGroup: PromptCacheGroup = {
    ...unknownGroup,
    provider: 'synth',
    model: 'synth-model',
    workload: 'synthetic',
    baseline: true,
  }
  renderPanel({
    ...fixture,
    groups: [unknownGroup, syntheticGroup],
    details: [],
    summary: {
      measured: 145,
      hits: 10,
      misses: 20,
      groups_total: 2,
      groups_returned: 2,
      details_total: 2,
      details_returned: 2,
    },
  })

  expect(
    screen.queryByRole('article', { name: 'shadow shadow-model' })
  ).toBeNull()
  expect(
    screen.queryByRole('article', { name: 'synth synth-model' })
  ).toBeNull()
  expect(screen.getByText('no ordinary baseline traffic')).toBeTruthy()
  expect(screen.queryByText('no traffic')).toBeNull()
  expect(screen.queryByText(/window has no traffic/i)).toBeNull()
  expect(screen.getByText('The visible cards are filtered.')).toBeTruthy()
  expect(screen.queryByText(/Measured 145/)).toBeNull()

  await user.click(screen.getByRole('checkbox', { name: 'synthetic' }))
  expect(groupArticle('synth', 'synth-model')).toBeTruthy()
  expect(
    screen.queryByRole('article', { name: 'shadow shadow-model' })
  ).toBeNull()

  await user.click(screen.getByRole('checkbox', { name: 'unknown' }))
  expect(
    screen.queryByRole('article', { name: 'shadow shadow-model' })
  ).toBeNull()
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Baseline' }),
    'false'
  )
  expect(groupArticle('shadow', 'shadow-model')).toHaveTextContent(
    'Baseline false'
  )
  expect(
    screen.queryByRole('article', { name: 'synth synth-model' })
  ).toBeNull()
  expect(screen.getByRole('option', { name: 'non-baseline' })).toHaveValue(
    'false'
  )
})

test('merged workloads render each workload completeness', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const workload = new URL(
      String(input),
      'http://localhost'
    ).searchParams.get('workload')
    return Promise.resolve(
      new Response(
        JSON.stringify({
          schema_version: 1,
          groups: [
            {
              ...fixture.groups[0],
              provider: workload,
              model: `${workload}-model`,
              workload,
            },
          ],
          details: [],
          coverage: {
            completeness: workload === 'ordinary' ? 'complete' : 'gapped',
            truncation: { groups: false, details: false },
            gaps: [],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
  })

  render(<PromptCachePanel now={NOW} />)
  expect(await screen.findByTestId('prompt-cache-coverage')).toHaveTextContent(
    'complete'
  )
  await user.click(screen.getByRole('checkbox', { name: 'validation' }))
  await waitFor(() => {
    expect(screen.getAllByTestId('prompt-cache-coverage')).toHaveLength(2)
  })
  const blocks = screen.getAllByTestId('prompt-cache-coverage')
  const ordinary = blocks.find(
    (block) => block.getAttribute('data-workload') === 'ordinary'
  )
  const validation = blocks.find(
    (block) => block.getAttribute('data-workload') === 'validation'
  )
  expect(ordinary).toHaveTextContent('Completeness complete')
  expect(validation).toHaveTextContent('Completeness gapped')
})

test('session diagnostics sends New York covering dates', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = String(input)
    if (!url.includes('/api/shell/reports/usage/session-diagnostics')) {
      throw new Error(`unexpected fetch ${url}`)
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          sessionDiagnostics: [
            {
              id: 'row-1',
              session_id: 'sess-1',
              environment: 'litellm-beta',
            },
          ],
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      )
    )
  })
  renderPanel({
    ...fixture,
    since: '2026-12-16T11:00:00.000Z',
    until: '2026-12-16T12:00:00.000Z',
    groups: [fixture.groups[0]!],
    details: [fixture.details[0]!],
  })
  const environment = screen.getByRole('textbox', { name: 'Environment' })
  await user.clear(environment)
  await user.type(environment, 'litellm-beta')
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  await user.click(screen.getByRole('button', { name: /sess-1/ }))
  expect(await screen.findByText('Session sess-1 diagnostics 1')).toBeTruthy()
  const diagnosticUrl = fetchMock.mock.calls
    .map((call) => String(call[0]))
    .find((url) => url.includes('session-diagnostics'))
  const parsed = new URL(diagnosticUrl ?? '', 'http://localhost')
  expect(parsed.searchParams.get('from')).toBe('2026-12-16')
  expect(parsed.searchParams.get('to')).toBe('2026-12-17')
  expect(parsed.searchParams.get('environment')).toBe('litellm-beta')
  expect(parsed.searchParams.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  expect(parsed.searchParams.get('to')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
})

test('null provider, model, and endpoint filters are omitted', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  const group = {
    ...fixture.groups[0]!,
    provider: null,
    model: null,
    endpoint: null,
    phase: 'null',
    alias: null,
  } as PromptCacheGroup
  fetchMock.mockImplementation(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          schema_version: 1,
          groups: [group],
          details: [],
          coverage: {
            completeness: 'complete',
            truncation: { groups: false, details: false },
            gaps: [],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
  )

  render(<PromptCachePanel now={NOW} />)
  const card = await screen.findByRole('article', { name: 'null null' })
  await user.click(within(card).getByRole('button', { name: /Select/ }))
  await waitFor(() => {
    expect(fetchMock.mock.calls.length).toBeGreaterThan(1)
  })
  for (const call of fetchMock.mock.calls) {
    const params = new URL(String(call[0]), 'http://localhost').searchParams
    expect(params.has('provider')).toBe(false)
    expect(params.has('model')).toBe(false)
    expect(params.has('endpoint')).toBe(false)
    expect(params.has('phase')).toBe(false)
    expect(params.has('group_ref')).toBe(false)
    expect(params.toString()).not.toContain('=null')
  }
})

test('detail response attributes misses only to the selected group_ref', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  const selected: PromptCacheGroup = {
    ...fixture.groups[0]!,
    provider: 'live',
    model: 'live-model',
    endpoint: null,
    alias: 'alias-live',
    group_ref: 'g-left',
    misses: 4,
  }
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost')
    const isDetail = url.searchParams.get('provider') === 'live'
    return Promise.resolve(
      new Response(
        JSON.stringify({
          schema_version: 1,
          summary: {
            measured: 4,
            hits: 0,
            misses: 4,
            groups_total: 1,
            groups_returned: 1,
            details_total: 1,
            details_returned: 1,
          },
          groups: isDetail
            ? [
                selected,
                { ...selected, model: 'other-model', group_ref: 'g-right' },
              ]
            : [selected],
          details: isDetail
            ? [
                {
                  ...fixture.details[0],
                  group_ref: 'g-right',
                  call_id: 'other-call',
                  session_id: 'sess-other',
                  outcome: 'miss',
                },
              ]
            : [],
          coverage: {
            completeness: 'complete',
            truncation: { groups: false, details: false },
            gaps: [],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
  })

  render(<PromptCachePanel now={NOW} />)
  await user.click(
    await screen.findByRole('button', { name: 'Select live live-model' })
  )
  expect(await screen.findByText('The miss list is limited.')).toBeTruthy()
  expect(screen.queryByRole('article', { name: 'Call other-call' })).toBeNull()
  expect(screen.queryByText('detail scope is not unique')).toBeNull()
  expect(document.body.textContent).not.toContain('sess-other')
  expect(screen.queryByText(/window has no traffic/i)).toBeNull()
  expect(screen.queryByText('no traffic')).toBeNull()
  const detailUrl = fetchMock.mock.calls
    .map((call) => String(call[0]))
    .find((url) => url.includes('provider=live'))
  const parsed = new URL(detailUrl ?? '', 'http://localhost')
  expect(parsed.searchParams.has('endpoint')).toBe(false)
  expect(parsed.searchParams.has('group_ref')).toBe(false)
  expect(parsed.searchParams.get('endpoint')).not.toBe('')
})

test('a null session id does not fetch diagnostics', async () => {
  const user = userEvent.setup()
  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [{ ...fixture.details[0]!, session_id: null }],
  })
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  expect(screen.getByText('session not recorded')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: /session not recorded/ }))
  expect(await screen.findByText('diagnostics unavailable')).toBeTruthy()
  expect(fetchMock).not.toHaveBeenCalled()
})

test('session diagnostics shows safe fields and a scoped link', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = String(input)
    if (!url.includes('/api/shell/reports/usage/session-diagnostics')) {
      throw new Error(`unexpected fetch ${url}`)
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          prompt: 'SECRET_PROMPT',
          api_key: 'sk-SECRET',
          messages: [{ content: 'SECRET_MESSAGE' }],
          client_ip: '203.0.113.10',
          request_body_sha256: 'body-hash-secret',
          grok_oauth: { token: 'oauth-secret' },
          sessionDiagnostics: [
            {
              session_id: 'sess-1',
              environment: 'litellm-alpha',
              provider: 'diag-provider',
              model: 'diag-model',
              start_time: '2026-12-16T01:00:00.000Z',
              diagnostic_flags: [
                'alias_routing',
                { secret: true },
                'do not render this prompt',
              ],
              litellm_call_id: 'att-9',
              prompt: 'SECRET_PROMPT',
              client_ip: '203.0.113.10',
              messages: [{ content: 'SECRET_MESSAGE' }],
              api_key: 'sk-SECRET',
              grok_oauth: { access_token: 'oauth-secret' },
              request_body_sha256: 'body-hash-secret',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
  })
  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [fixture.details[0]!],
  })
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  await user.click(screen.getByRole('button', { name: /sess-1/ }))
  expect(await screen.findByText('Session sess-1 diagnostics 1')).toBeTruthy()
  expect(screen.getByText(/diag-provider/)).toBeTruthy()
  expect(screen.getByText(/diag-model/)).toBeTruthy()
  expect(screen.getByText('call id matches litellm_call_id')).toBeTruthy()
  const link = screen.getByRole('link', { name: 'Session diagnostics' })
  expect(link.getAttribute('href')).toMatch(/from=\d{4}-\d{2}-\d{2}/)
  expect(link.getAttribute('href')).toContain(
    '/api/shell/reports/usage/session-diagnostics'
  )
  expect(document.body.textContent).not.toContain('SECRET_PROMPT')
  expect(document.body.textContent).not.toContain('SECRET_MESSAGE')
  expect(document.body.textContent).not.toContain('sk-SECRET')
  expect(document.body.textContent).not.toContain('203.0.113.10')
  expect(document.body.textContent).not.toContain('oauth-secret')
  expect(document.body.textContent).not.toContain('body-hash-secret')
  expect(document.body.textContent).not.toContain('do not render this prompt')
})

test('a 48h window covers the last New York day', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = String(input)
    if (!url.includes('/api/shell/reports/usage/session-diagnostics')) {
      throw new Error(`unexpected fetch ${url}`)
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          sessionDiagnostics: [
            { session_id: 'sess-1', environment: 'litellm-alpha' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
  })
  renderPanel({
    ...fixture,
    since: '2026-12-14T12:00:00.000Z',
    until: '2026-12-16T12:00:00.000Z',
    groups: [fixture.groups[0]!],
    details: [fixture.details[0]!],
  })
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  await user.click(screen.getByRole('button', { name: /sess-1/ }))
  expect(await screen.findByText('Session sess-1 diagnostics 1')).toBeTruthy()
  const diagnosticUrl = fetchMock.mock.calls
    .map((call) => String(call[0]))
    .find((url) => url.includes('session-diagnostics'))
  const parsed = new URL(diagnosticUrl ?? '', 'http://localhost')
  expect(parsed.searchParams.get('from')).toBe('2026-12-14')
  expect(parsed.searchParams.get('to')).toBe('2026-12-17')
})

test('New York midnight is an exclusive session diagnostic date', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = String(input)
    if (!url.includes('/api/shell/reports/usage/session-diagnostics')) {
      throw new Error(`unexpected fetch ${url}`)
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          sessionDiagnostics: [
            { session_id: 'sess-1', environment: 'litellm-alpha' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
  })
  renderPanel({
    ...fixture,
    since: '2026-12-16T12:00:00.000Z',
    until: '2026-12-17T05:00:00.000Z',
    groups: [fixture.groups[0]!],
    details: [fixture.details[0]!],
  })
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  await user.click(screen.getByRole('button', { name: /sess-1/ }))
  expect(await screen.findByText('Session sess-1 diagnostics 1')).toBeTruthy()
  const diagnosticUrl = fetchMock.mock.calls
    .map((call) => String(call[0]))
    .find((url) => url.includes('session-diagnostics'))
  const parsed = new URL(diagnosticUrl ?? '', 'http://localhost')
  expect(parsed.searchParams.get('from')).toBe('2026-12-16')
  expect(parsed.searchParams.get('to')).toBe('2026-12-17')
  expect(parsed.searchParams.get('to')).not.toBe('2026-12-18')
})

test('session diagnostics keeps only the requested session and environment', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = String(input)
    if (!url.includes('/api/shell/reports/usage/session-diagnostics')) {
      throw new Error(`unexpected fetch ${url}`)
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          count: 2,
          sessionDiagnostics: [
            {
              session_id: 'sess-1',
              environment: 'litellm-alpha',
              provider: 'kept-provider',
              model: 'kept-model',
              litellm_call_id: 'other-call',
            },
            {
              session_id: 'sess-other',
              environment: 'litellm-other',
              provider: 'other-provider',
              model: 'other-model',
              litellm_call_id: 'att-9',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
  })
  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [fixture.details[0]!],
  })
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  await user.click(screen.getByRole('button', { name: /sess-1/ }))
  expect(await screen.findByText('Session sess-1 diagnostics 1')).toBeTruthy()
  expect(screen.queryByText(/kept-provider/)).toBeNull()
  expect(screen.queryByText(/kept-model/)).toBeNull()
  expect(screen.queryByText(/other-provider/)).toBeNull()
  expect(screen.queryByText(/other-model/)).toBeNull()
  expect(document.body.textContent).not.toContain('other-call')
  expect(screen.getByText('call diagnostics unavailable')).toBeTruthy()
  expect(document.body.textContent).not.toContain('sess-other')
  const link = screen.getByRole('link', { name: 'Session diagnostics' })
  const href = link.getAttribute('href') ?? ''
  const params = new URL(href, 'http://localhost').searchParams
  expect(href).not.toContain('sess-other')
  expect(params.get('session_id')).toBe('sess-1')
  expect(params.get('environment')).toBe('litellm-alpha')
  expect([...params.keys()].sort()).toEqual([
    'environment',
    'from',
    'session_id',
    'to',
  ])
})

test('session diagnostics shows only the selected call in that session', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = String(input)
    if (!url.includes('/api/shell/reports/usage/session-diagnostics')) {
      throw new Error(`unexpected fetch ${url}`)
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          sessionDiagnostics: [
            {
              session_id: 'sess-1',
              environment: 'litellm-alpha',
              provider: 'selected-provider',
              model: 'selected-model',
              start_time: '2026-12-16T01:00:00.000Z',
              diagnostic_flags: ['alias_routing'],
              litellm_call_id: 'att-9',
            },
            {
              session_id: 'sess-1',
              environment: 'litellm-alpha',
              provider: 'other-call-provider',
              model: 'other-call-model',
              start_time: '2026-12-16T02:00:00.000Z',
              diagnostic_flags: ['other_flag'],
              litellm_call_id: 'other-call',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
  })
  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [fixture.details[0]!],
  })
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  await user.click(screen.getByRole('button', { name: /sess-1/ }))
  expect(await screen.findByText(/selected-provider/)).toBeTruthy()
  expect(screen.queryByText(/other-call-provider/)).toBeNull()
  expect(screen.queryByText(/other-call-model/)).toBeNull()
  expect(document.body.textContent).not.toContain('other-call')
  expect(screen.getByText('call id matches litellm_call_id')).toBeTruthy()
  const link = screen.getByRole('link', { name: 'Session diagnostics' })
  const href = link.getAttribute('href') ?? ''
  const params = new URL(href, 'http://localhost').searchParams
  expect(params.get('session_id')).toBe('sess-1')
  expect(params.get('environment')).toBe('litellm-alpha')
  expect(href).not.toContain('other-call')
  expect(href).not.toContain('att-9')
  expect([...params.keys()].sort()).toEqual([
    'environment',
    'from',
    'session_id',
    'to',
  ])
})

test('a leading-space session id does not fetch diagnostics', async () => {
  const user = userEvent.setup()
  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [{ ...fixture.details[0]!, session_id: ' sess-1' }],
  })
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  await user.click(screen.getByRole('button', { name: /sess-1/ }))
  expect(await screen.findByText('diagnostics unavailable')).toBeTruthy()
  expect(fetchMock).not.toHaveBeenCalled()
})

test('a percent-encoded comma session id does not fetch diagnostics', async () => {
  const user = userEvent.setup()
  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [{ ...fixture.details[0]!, session_id: 'sess%2C1' }],
  })
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  await user.click(screen.getByRole('button', { name: /sess%2C1/ }))
  expect(await screen.findByText('diagnostics unavailable')).toBeTruthy()
  expect(fetchMock).not.toHaveBeenCalled()
})

test('clearing the environment keeps filters and does not fetch empty', async () => {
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
  const environmentParam = (url: string) =>
    new URL(url, 'http://localhost').searchParams.get('environment')
  const urls = () => fetchMock.mock.calls.map((call) => String(call[0]))
  expect(urls().some((url) => environmentParam(url) === 'litellm-alpha')).toBe(
    true
  )
  const environment = screen.getByRole('textbox', { name: 'Environment' })
  await user.clear(environment)
  expect(environment).toHaveValue('')
  expect(screen.getByRole('checkbox', { name: 'ordinary' })).toBeTruthy()
  expect(screen.getByRole('checkbox', { name: 'validation' })).toBeTruthy()
  expect(urls().some((url) => environmentParam(url) === '')).toBe(false)
  const callsAtClear = fetchMock.mock.calls.length
  await user.type(environment, 'litellm-alpha')
  await waitFor(() => {
    expect(
      urls()
        .slice(callsAtClear)
        .some((url) => environmentParam(url) === 'litellm-alpha')
    ).toBe(true)
  })
  expect(urls().some((url) => environmentParam(url) === '')).toBe(false)
})

test('a recoverable report error keeps the environment control', async () => {
  expectNoFetch = false
  fetchMock.mockImplementation(() =>
    Promise.resolve(
      new Response(JSON.stringify({ error: 'invalid_filter' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })
    )
  )
  render(<PromptCachePanel now={NOW} />)
  expect(await screen.findByText('Report error invalid_filter')).toBeTruthy()
  expect(screen.getByRole('textbox', { name: 'Environment' })).toBeTruthy()
  expect(screen.getByRole('checkbox', { name: 'ordinary' })).toBeTruthy()
  expect(screen.getByRole('group', { name: 'Window' })).toBeTruthy()
})

test('a comma session id does not fetch diagnostics', async () => {
  const user = userEvent.setup()
  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [{ ...fixture.details[0]!, session_id: 'sess-a,sess-b' }],
  })
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  await user.click(screen.getByRole('button', { name: /sess-a,sess-b/ }))
  expect(await screen.findByText('diagnostics unavailable')).toBeTruthy()
  expect(fetchMock).not.toHaveBeenCalled()
})

test('a failed session diagnostic shows the error code and not the body', async () => {
  expectNoFetch = false
  const user = userEvent.setup()
  fetchMock.mockImplementation(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          error: 'invalid_window',
          prompt: 'SECRET_PROMPT',
          api_key: 'sk-SECRET',
          messages: [{ content: 'SECRET_MESSAGE' }],
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )
    )
  )
  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [fixture.details[0]!],
  })
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  await user.click(screen.getByRole('button', { name: /sess-1/ }))
  expect(
    await screen.findByText('Session sess-1 error invalid_window')
  ).toBeTruthy()
  expect(document.body.textContent).not.toContain('SECRET_PROMPT')
  expect(document.body.textContent).not.toContain('SECRET_MESSAGE')
  expect(document.body.textContent).not.toContain('sk-SECRET')
})

test('detail comparison words render only when they are strings', async () => {
  const user = userEvent.setup()
  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [
      {
        ...fixture.details[0]!,
        comparison_reason: 'prefix shifted',
        attributed_cause: 'tool change',
        uncertainty: 'low sample',
        observed_difference: 'cached tokens dropped',
      },
    ],
  })
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  const present = screen.getByRole('article', { name: 'Call att-9' })
  expect(present).toHaveTextContent('prefix shifted')
  expect(present).toHaveTextContent('tool change')
  expect(present).toHaveTextContent('low sample')
  expect(present).toHaveTextContent('cached tokens dropped')
  cleanup()

  renderPanel({
    ...fixture,
    groups: [fixture.groups[0]!],
    details: [fixture.details[0]!],
  })
  await user.click(screen.getByRole('button', { name: 'Select muse muse-2' }))
  const absent = screen.getByRole('article', { name: 'Call att-9' })
  expect(absent).toHaveTextContent('Comparison reason not recorded')
  expect(absent).toHaveTextContent('Attributed cause not recorded')
  expect(absent).toHaveTextContent('Uncertainty not recorded')
  expect(absent).toHaveTextContent('Observed difference not recorded')
})

test('published ratios outside 0 to 1 and no traffic omit a percent', () => {
  const outOfRange: PromptCacheGroup = {
    ...fixture.groups[0]!,
    provider: 'wide',
    model: 'wide-model',
    hit_rate: 1.5,
    hit_rate_numerator: 2,
    hit_rate_denominator: 3,
    token_reuse: null,
    token_reuse_numerator: 250,
    token_reuse_denominator: 1000,
  }
  const partialZero: PromptCacheGroup = {
    ...fixture.groups[0]!,
    provider: 'part',
    model: 'part-model',
    hit_rate: 0,
    hit_rate_numerator: 0,
    hit_rate_denominator: 0,
    token_reuse: 0,
    token_reuse_numerator: null,
    token_reuse_denominator: 5,
  }
  const silent: PromptCacheGroup = {
    ...fixture.groups[0]!,
    provider: 'quiet',
    model: 'quiet-model',
    attempts: 0,
    measured: 0,
    hits: 0,
    misses: 0,
    unknown: 0,
    ineligible: 0,
    hit_rate: 0,
    hit_rate_numerator: null,
    hit_rate_denominator: null,
    token_reuse: 0,
    token_reuse_numerator: null,
    token_reuse_denominator: null,
  }
  renderPanel({
    ...fixture,
    groups: [outOfRange, partialZero, silent],
    details: [],
    coverage: {
      completeness: 'complete',
      truncation: { groups: false, details: false },
      gaps: [],
    },
  })

  const wideHit = within(groupArticle('wide', 'wide-model')).getByTestId(
    'request-hit-rate'
  )
  const wideReuse = within(groupArticle('wide', 'wide-model')).getByTestId(
    'input-token-reuse'
  )
  expect(wideHit).toHaveTextContent('2/3')
  expect(wideHit).not.toHaveTextContent('%')
  expect(wideReuse).toHaveTextContent('250/1000')
  expect(wideReuse).not.toHaveTextContent('%')

  const partialHit = within(groupArticle('part', 'part-model')).getByTestId(
    'request-hit-rate'
  )
  const partialReuse = within(groupArticle('part', 'part-model')).getByTestId(
    'input-token-reuse'
  )
  expect(partialHit).toHaveTextContent('partial')
  expect(partialHit).not.toHaveTextContent('0')
  expect(partialHit).not.toHaveTextContent('%')
  expect(partialReuse).toHaveTextContent('partial')
  expect(partialReuse).not.toHaveTextContent('0')
  expect(partialReuse).not.toHaveTextContent('%')
  expect(groupArticle('part', 'part-model')).not.toHaveTextContent('0/0')

  const quietHit = within(groupArticle('quiet', 'quiet-model')).getByTestId(
    'request-hit-rate'
  )
  const quietReuse = within(groupArticle('quiet', 'quiet-model')).getByTestId(
    'input-token-reuse'
  )
  expect(quietHit).toHaveTextContent('no traffic')
  expect(quietReuse).toHaveTextContent('no traffic')
  expect(quietHit).not.toHaveTextContent('0')
  expect(quietReuse).not.toHaveTextContent('0')
  expect(quietHit).not.toHaveTextContent('%')
  expect(quietReuse).not.toHaveTextContent('%')
})

test('many groups scroll inside the group region and the selected miss stays in scope', async () => {
  const user = userEvent.setup()
  const selected: PromptCacheGroup = {
    ...fixture.groups[0]!,
    provider: 'zai',
    model: 'glm-4.7',
    alias: 'zai-main',
    workload: 'ordinary',
    phase: 'warm',
    baseline: true,
    attempts: 1,
    measured: 1,
    hits: 0,
    misses: 1,
    unknown: 0,
    hit_rate: 0,
    hit_rate_numerator: 0,
    hit_rate_denominator: 1,
    token_reuse: 0,
    token_reuse_numerator: 0,
    token_reuse_denominator: 1,
    group_ref: 'zai-scope',
  }
  const fillers: PromptCacheGroup[] = Array.from(
    { length: 163 },
    (_, index) => ({
      ...fixture.groups[0]!,
      provider: 'bulk',
      model: `bulk-${index}`,
      alias: `bulk-alias-${index}`,
      attempts: 24,
      measured: 24,
      hits: 24,
      misses: 0,
      unknown: 0,
      hit_rate: 1,
      hit_rate_numerator: 24,
      hit_rate_denominator: 24,
      token_reuse: 1,
      token_reuse_numerator: 24,
      token_reuse_denominator: 24,
      group_ref: `bulk-${index}`,
    })
  )
  renderPanel({
    ...fixture,
    groups: [selected, ...fillers],
    details: [
      {
        ...fixture.details[0]!,
        group_ref: 'zai-scope',
        call_id: 'zai-miss',
        outcome: 'miss',
      },
    ],
    coverage: {
      completeness: 'complete',
      truncation: { groups: false, details: false },
      gaps: [],
    },
  })

  const groups = screen.getByRole('region', { name: 'Prompt cache groups' })
  expect(groups.style.overflowY).toBe('auto')
  expect(within(groups).getAllByRole('article')).toHaveLength(164)
  expect(groups.contains(screen.getByRole('group', { name: 'Window' }))).toBe(
    false
  )
  expect(groups.contains(screen.getByRole('combobox', { name: 'Phase' }))).toBe(
    false
  )
  expect(screen.queryByRole('region', { name: 'Selected scope' })).toBeNull()
  expect(screen.queryByRole('article', { name: 'Call zai-miss' })).toBeNull()

  await user.click(screen.getByRole('button', { name: 'Select zai glm-4.7' }))

  const scope = screen.getByRole('region', { name: 'Selected scope' })
  const later = within(groups).getByRole('article', { name: 'bulk bulk-162' })
  const miss = within(scope).getByRole('article', { name: 'Call zai-miss' })
  expect(scope).toHaveTextContent('Provider zai')
  expect(scope).toHaveTextContent('Model glm-4.7')
  expect(scope).toHaveTextContent('Alias zai-main')
  expect(scope).toHaveTextContent('Workload ordinary')
  expect(scope).toHaveTextContent('Phase warm')
  expect(scope).toHaveTextContent('measured/attempts 1/1')
  expect(scope).not.toHaveTextContent('bulk-162')
  expect(scope).not.toHaveTextContent('Provider bulk')
  expect(later).toHaveTextContent('24/24')
  expect(later.contains(miss)).toBe(false)
  expect(groups.contains(scope)).toBe(false)
  expect(groups.contains(miss)).toBe(false)
  expect(
    scope.compareDocumentPosition(groups) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  const drillDown = scope.querySelector('[aria-label="Miss drill-down"]')
  expect(drillDown).toBeTruthy()
  expect((drillDown as HTMLElement).style.overflowY).toBe('auto')
  expect((drillDown as HTMLElement).contains(miss)).toBe(true)
  expect(
    within(scope).getByRole('heading', { name: 'Miss drill-down' })
  ).toBeTruthy()
})
