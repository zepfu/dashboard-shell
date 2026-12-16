/**
 * Prompt-cache windows, populations, and published-field miss drill-down.
 * Rates come from the report. This module does not read the clock.
 */
import { useMemo, useState, type ReactElement } from 'react'

export type PromptCacheLoadError = 'prompt_cache_contract_unavailable'

const ROUTE_FLAGS = [
  'direct',
  'aliased',
  'codex_via_grok',
  'free',
  'paid',
] as const

type RouteFlag = (typeof ROUTE_FLAGS)[number]

export interface PromptCacheRoute {
  direct?: boolean | null
  aliased?: boolean | null
  codex_via_grok?: boolean | null
  free?: boolean | null
  paid?: boolean | null
}

export interface PromptCacheGroup {
  provider: string
  model: string
  alias: string | null
  route: PromptCacheRoute
  workload: string
  phase: string
  first_followup: boolean | null
  history_kind: string
  attempts: number
  measured: number
  hits: number
  misses: number
  unknown: number
  ineligible?: number | null
  input_tokens: number | null
  cached_tokens: number | null
  write_tokens: number | null
  uncached_input_tokens: number | null
  hit_rate: number | null
  hit_rate_numerator: number | null
  hit_rate_denominator: number | null
  token_reuse: number | null
  token_reuse_numerator: number | null
  token_reuse_denominator: number | null
  latency_ms?: number | null
  estimated_cost_usd: number | null
  price_basis?: string | null
  observed_cost_usd?: number | null
  prefix_change_measured?: number | null
  unexplained_prefix_changes?: number | null
  environment?: string | null
}

export interface PromptCacheTokenCounts {
  input_tokens: number | null
  cached_tokens: number | null
  write_tokens: number | null
  uncached_input_tokens: number | null
}

/**
 * Published details have no provider. prompt, messages, and api_key may be
 * present on a raw row and are never rendered.
 */
export interface PromptCacheDetail {
  call_id: string
  predecessor_call_id: string | null
  session_id: string
  gap_seconds: number | null
  outcome: string
  miss_reason: string | null
  settings_changed: string[]
  evidence_limits: string[]
  current: PromptCacheTokenCounts | null
  predecessor: PromptCacheTokenCounts | null
  timing: { start_time: string | null }
  route: PromptCacheRoute
  prompt?: string
  messages?: unknown
  api_key?: string
}

export interface PromptCacheGap {
  kind: string
  call_id?: string | null
  session_id?: string | null
}

export interface PromptCacheCoverage {
  completeness: string
  truncation?: { groups?: boolean; details?: boolean }
  gaps: PromptCacheGap[]
  sample_size?: number
}

export interface PromptCacheReport {
  schema_version?: number
  environment?: string | null
  groups: PromptCacheGroup[]
  details: PromptCacheDetail[]
  coverage?: PromptCacheCoverage
}

export interface PromptCachePanelProps {
  report: PromptCacheReport | null
  now: string
  loadError?: PromptCacheLoadError
}

type WindowId = '1h' | '24h' | '48h' | '7d'

const WINDOW_MS: Record<WindowId, number> = {
  '1h': 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '48h': 48 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
}

const WINDOW_IDS: readonly WindowId[] = ['1h', '24h', '48h', '7d']

const POPULATIONS: readonly { label: string; workload: string }[] = [
  { label: 'ordinary', workload: 'ordinary' },
  { label: 'validation', workload: 'validation' },
  { label: 'subagent', workload: 'subagent' },
  { label: 'review', workload: 'auto_review' },
  { label: 'memory', workload: 'memory' },
]

const PHASES = [
  'warm',
  'cold',
  'compaction',
  'post_compaction',
  'overlap',
  'unknown',
] as const

const HISTORY_KINDS = ['new', 'idle', 'continuing', 'unknown'] as const

interface FilterState {
  workloads: string[]
  provider: string
  model: string
  alias: string
  routeFlag: string
  environment: string
  phase: string
  firstFollowup: string
  historyKind: string
}

function followupLabel(value: boolean | null | undefined): string {
  if (value === true) return 'first follow-up'
  if (value === false) return 'later'
  return 'unknown'
}

function matchesFollowup(
  value: boolean | null | undefined,
  filter: string
): boolean {
  if (filter === 'all') return true
  if (filter === 'first') return value === true
  if (filter === 'later') return value === false
  if (filter === 'unknown') return value == null
  return false
}

function formatWindow(
  nowIso: string,
  durationMs: number
): { since: string; until: string } {
  const untilMs = Date.parse(nowIso)
  if (!Number.isFinite(untilMs)) {
    return { since: nowIso, until: nowIso }
  }
  return {
    since: new Date(untilMs - durationMs).toISOString(),
    until: new Date(untilMs).toISOString(),
  }
}

function asRoute(route: PromptCacheRoute | null | undefined): PromptCacheRoute {
  if (route === null || route === undefined || typeof route !== 'object') {
    return {}
  }
  return route
}

function trueRouteFlags(
  route: PromptCacheRoute | null | undefined
): RouteFlag[] {
  const value = asRoute(route)
  return ROUTE_FLAGS.filter((flag) => value[flag] === true)
}

function routeFlagKey(route: PromptCacheRoute | null | undefined): string {
  return trueRouteFlags(route).join('|')
}

function countText(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value))
    return 'not recorded'
  return String(value)
}

function isNoTrafficGroup(group: PromptCacheGroup): boolean {
  const ineligible = group.ineligible ?? 0
  return (
    group.attempts === 0 &&
    group.measured === 0 &&
    group.hits === 0 &&
    group.unknown === 0 &&
    ineligible === 0 &&
    group.hit_rate_numerator == null &&
    group.hit_rate_denominator == null
  )
}

function ratioText(
  numerator: number | null,
  denominator: number | null,
  noTraffic: boolean
): { text: string; smallSample: boolean } {
  if (noTraffic) return { text: 'no traffic', smallSample: false }
  if (numerator == null || denominator == null || denominator <= 0) {
    return { text: 'partial', smallSample: false }
  }
  return {
    text: `${numerator}/${denominator}`,
    smallSample: denominator > 0 && denominator < 5,
  }
}

function coverageIsPartial(coverage: PromptCacheCoverage | undefined): boolean {
  if (coverage === undefined) return false
  return (
    coverage.completeness === 'gapped' ||
    coverage.completeness === 'partial' ||
    coverage.truncation?.groups === true ||
    coverage.truncation?.details === true
  )
}

function coverageIsTruncated(
  coverage: PromptCacheCoverage | undefined
): boolean {
  return (
    coverage?.truncation?.groups === true ||
    coverage?.truncation?.details === true
  )
}

function groupEnvironment(
  group: PromptCacheGroup,
  report: PromptCacheReport
): string | null {
  if (group.environment !== undefined && group.environment !== null) {
    return group.environment
  }
  return report.environment ?? null
}

function matchesBase(
  group: PromptCacheGroup,
  report: PromptCacheReport,
  filters: FilterState
): boolean {
  if (!filters.workloads.includes(group.workload)) return false
  if (
    filters.environment !== 'all' &&
    groupEnvironment(group, report) !== filters.environment
  ) {
    return false
  }
  if (filters.phase !== 'all' && group.phase !== filters.phase) return false
  if (!matchesFollowup(group.first_followup, filters.firstFollowup))
    return false
  if (
    filters.historyKind !== 'all' &&
    group.history_kind !== filters.historyKind
  ) {
    return false
  }
  return true
}

function uniqueSorted(values: Array<string | null | undefined>): string[] {
  const found = new Set<string>()
  for (const value of values) {
    if (value !== null && value !== undefined && value !== '') found.add(value)
  }
  return [...found].sort((left, right) => left.localeCompare(right))
}

function groupKey(group: PromptCacheGroup): string {
  return [
    group.provider,
    group.model,
    group.workload,
    group.phase,
    group.history_kind,
    routeFlagKey(group.route),
  ].join('\u0000')
}

function TokenCounts({
  label,
  counts,
}: {
  label: string
  counts: PromptCacheTokenCounts | null
}): ReactElement {
  if (counts === null) return <p>{label} not recorded</p>
  return (
    <p>
      {label} input {countText(counts.input_tokens)} cached{' '}
      {countText(counts.cached_tokens)} write {countText(counts.write_tokens)}{' '}
      uncached {countText(counts.uncached_input_tokens)}
    </p>
  )
}

function GroupCard({
  group,
  selected,
  onSelect,
}: {
  group: PromptCacheGroup
  selected: boolean
  onSelect: () => void
}): ReactElement {
  const noTraffic = isNoTrafficGroup(group)
  const hitRate = ratioText(
    group.hit_rate_numerator,
    group.hit_rate_denominator,
    noTraffic
  )
  const tokenReuse = ratioText(
    group.token_reuse_numerator,
    group.token_reuse_denominator,
    noTraffic
  )
  const flags = trueRouteFlags(group.route)
  return (
    <article
      aria-label={`${group.provider} ${group.model}`}
      data-provider={group.provider}
      data-model={group.model}
      data-workload={group.workload}
      style={{ borderTop: '1px solid var(--border)', padding: '6px 0' }}
    >
      <button type='button' aria-pressed={selected} onClick={onSelect}>
        Select {group.provider} {group.model}
      </button>
      <p>Provider {group.provider}</p>
      <p>Model {group.model}</p>
      <p>
        Alias {group.alias == null || group.alias === '' ? 'none' : group.alias}
      </p>
      <p>Route flags {flags.length > 0 ? flags.join(', ') : 'none'}</p>
      <p>Workload {group.workload}</p>
      <p>Phase {group.phase}</p>
      <p>History {group.history_kind}</p>
      <p>First follow-up {followupLabel(group.first_followup)}</p>
      <p>
        Request hit rate{' '}
        <span data-testid='request-hit-rate'>{hitRate.text}</span>
      </p>
      {hitRate.smallSample ? <p>small sample</p> : null}
      <p>
        Input-token reuse{' '}
        <span data-testid='input-token-reuse'>{tokenReuse.text}</span>
      </p>
      {tokenReuse.smallSample ? <p>small sample</p> : null}
      <p>Unknown {countText(group.unknown)}</p>
      <p>Ineligible {countText(group.ineligible)}</p>
      <p>Uncached input tokens {countText(group.uncached_input_tokens)}</p>
      <p>Write tokens {countText(group.write_tokens)}</p>
      <p>Cached tokens {countText(group.cached_tokens)}</p>
      <p>
        Latency{' '}
        {typeof group.latency_ms === 'number'
          ? `${group.latency_ms} ms`
          : 'not recorded'}
      </p>
      <p>
        Estimated cost{' '}
        <span data-testid='estimated-cost'>
          {group.estimated_cost_usd == null
            ? 'unavailable'
            : String(group.estimated_cost_usd)}
        </span>
      </p>
      {group.price_basis != null && group.price_basis !== '' ? (
        <p>
          Price basis <span data-testid='price-basis'>{group.price_basis}</span>
        </p>
      ) : null}
      {typeof group.observed_cost_usd === 'number' ? (
        <p>Observed cost {String(group.observed_cost_usd)}</p>
      ) : null}
    </article>
  )
}

function DetailCard({ detail }: { detail: PromptCacheDetail }): ReactElement {
  const limits = detail.evidence_limits ?? []
  const settings = detail.settings_changed ?? []
  return (
    <article aria-label={`Call ${detail.call_id}`}>
      <p>Call {detail.call_id}</p>
      <p>
        {detail.predecessor_call_id
          ? `Predecessor ${detail.predecessor_call_id}`
          : 'no predecessor'}
      </p>
      <p>Gap seconds {countText(detail.gap_seconds)}</p>
      <TokenCounts label='Current tokens' counts={detail.current} />
      <TokenCounts label='Predecessor tokens' counts={detail.predecessor} />
      <p>
        Settings changed {settings.length > 0 ? settings.join(', ') : 'none'}
      </p>
      {detail.miss_reason != null && detail.miss_reason !== '' ? (
        <p>Miss reason {detail.miss_reason}</p>
      ) : null}
      {limits.length > 0 ? <p>Evidence limits {limits.join(', ')}</p> : null}
      {(detail.miss_reason == null || detail.miss_reason === '') &&
      limits.length === 0 ? (
        <p>Evidence limits not recorded</p>
      ) : null}
      <p>Session {detail.session_id}</p>
      <p>Start time {detail.timing?.start_time ?? 'not recorded'}</p>
      <p>Route flags {trueRouteFlags(detail.route).join(', ') || 'none'}</p>
    </article>
  )
}

export function PromptCachePanel({
  report,
  now,
  loadError,
}: PromptCachePanelProps): ReactElement {
  const [windowId, setWindowId] = useState<WindowId>('24h')
  const [workloads, setWorkloads] = useState<string[]>(['ordinary'])
  const [provider, setProvider] = useState('all')
  const [model, setModel] = useState('all')
  const [alias, setAlias] = useState('all')
  const [routeFlag, setRouteFlag] = useState('all')
  const [environment, setEnvironment] = useState('all')
  const [phase, setPhase] = useState('all')
  const [firstFollowup, setFirstFollowup] = useState('all')
  const [historyKind, setHistoryKind] = useState('all')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)

  const range = formatWindow(now, WINDOW_MS[windowId])
  const filters = useMemo<FilterState>(
    () => ({
      workloads,
      provider,
      model,
      alias,
      routeFlag,
      environment,
      phase,
      firstFollowup,
      historyKind,
    }),
    [
      workloads,
      provider,
      model,
      alias,
      routeFlag,
      environment,
      phase,
      firstFollowup,
      historyKind,
    ]
  )

  const populationGroups = useMemo(() => {
    if (report === null || loadError !== undefined) return []
    return report.groups.filter((group) => matchesBase(group, report, filters))
  }, [report, loadError, filters])

  const visibleGroups = useMemo(
    () =>
      populationGroups.filter((group) => {
        if (filters.provider !== 'all' && group.provider !== filters.provider) {
          return false
        }
        if (filters.model !== 'all' && group.model !== filters.model)
          return false
        if (filters.alias !== 'all' && group.alias !== filters.alias)
          return false
        if (
          filters.routeFlag !== 'all' &&
          asRoute(group.route)[filters.routeFlag as RouteFlag] !== true
        ) {
          return false
        }
        return true
      }),
    [populationGroups, filters]
  )

  const selectedGroup = useMemo(() => {
    const clicked = visibleGroups.find(
      (group) => groupKey(group) === selectedKey
    )
    if (clicked !== undefined) return clicked
    if (filters.provider === 'all' || filters.model === 'all') return undefined
    const pair = visibleGroups.filter(
      (group) =>
        group.provider === filters.provider && group.model === filters.model
    )
    return pair.length === 1 ? pair[0] : undefined
  }, [visibleGroups, selectedKey, filters.provider, filters.model])

  const details = useMemo(() => {
    if (
      report === null ||
      loadError !== undefined ||
      selectedGroup === undefined
    ) {
      return []
    }
    const flags = routeFlagKey(selectedGroup.route)
    return report.details.filter(
      (detail) =>
        detail.outcome === 'miss' && routeFlagKey(detail.route) === flags
    )
  }, [report, loadError, selectedGroup])

  const providerOptions = uniqueSorted(
    populationGroups.map((group) => group.provider)
  )
  const modelOptions = uniqueSorted(
    populationGroups
      .filter(
        (group) =>
          filters.provider === 'all' || group.provider === filters.provider
      )
      .map((group) => group.model)
  )
  const aliasOptions = uniqueSorted(
    populationGroups.map((group) => group.alias)
  )
  const environmentOptions = uniqueSorted(
    report === null
      ? []
      : [
          report.environment,
          ...report.groups.map((group) => groupEnvironment(group, report)),
        ]
  )

  function toggleWorkload(workload: string): void {
    setWorkloads((current) =>
      current.includes(workload)
        ? current.filter((item) => item !== workload)
        : [...current, workload]
    )
  }

  const contractMissing = loadError === 'prompt_cache_contract_unavailable'
  const showGroups = report !== null && !contractMissing
  const coverage = report?.coverage

  return (
    <section
      aria-label='Prompt cache'
      style={{
        marginTop: '10px',
        fontFamily: 'var(--font-mono)',
        fontSize: '12px',
        color: 'var(--fg)',
      }}
    >
      <h3
        style={{
          fontSize: 'clamp(9px, 0.5vw, 12px)',
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          color: 'var(--accent-chrome)',
        }}
      >
        Prompt cache
      </h3>
      <div role='group' aria-label='Window'>
        {WINDOW_IDS.map((id) => (
          <button
            key={id}
            type='button'
            aria-pressed={windowId === id}
            onClick={() => setWindowId(id)}
          >
            {id}
          </button>
        ))}
      </div>
      <p data-testid='prompt-cache-window'>
        since <span data-testid='prompt-cache-since'>{range.since}</span> until{' '}
        <span data-testid='prompt-cache-until'>{range.until}</span>
      </p>
      {contractMissing ? (
        <p>The published report is unavailable.</p>
      ) : (
        <>
          <div role='group' aria-label='Workload'>
            {POPULATIONS.map((population) => (
              <label key={population.workload}>
                <input
                  type='checkbox'
                  name='prompt-cache-workload'
                  value={population.workload}
                  checked={workloads.includes(population.workload)}
                  onChange={() => toggleWorkload(population.workload)}
                />
                {population.label}
              </label>
            ))}
          </div>
          <label>
            Provider
            <select
              aria-label='Provider'
              value={provider}
              onChange={(event) => setProvider(event.target.value)}
            >
              <option value='all'>All providers</option>
              {providerOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label>
            Model
            <select
              aria-label='Model'
              value={model}
              onChange={(event) => setModel(event.target.value)}
            >
              <option value='all'>All models</option>
              {modelOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label>
            Alias
            <select
              aria-label='Alias'
              value={alias}
              onChange={(event) => setAlias(event.target.value)}
            >
              <option value='all'>All aliases</option>
              {aliasOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label>
            Route flag
            <select
              aria-label='Route flag'
              value={routeFlag}
              onChange={(event) => setRouteFlag(event.target.value)}
            >
              <option value='all'>All route flags</option>
              {ROUTE_FLAGS.map((flag) => (
                <option key={flag} value={flag}>
                  {flag}
                </option>
              ))}
            </select>
          </label>
          <label>
            Environment
            <select
              aria-label='Environment'
              value={environment}
              onChange={(event) => setEnvironment(event.target.value)}
            >
              <option value='all'>All environments</option>
              {environmentOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label>
            Phase
            <select
              aria-label='Phase'
              value={phase}
              onChange={(event) => setPhase(event.target.value)}
            >
              <option value='all'>All phases</option>
              {PHASES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label>
            First follow-up
            <select
              aria-label='First follow-up'
              value={firstFollowup}
              onChange={(event) => setFirstFollowup(event.target.value)}
            >
              <option value='all'>All follow-ups</option>
              <option value='first'>first follow-up</option>
              <option value='later'>later</option>
              <option value='unknown'>unknown</option>
            </select>
          </label>
          <label>
            History
            <select
              aria-label='History'
              value={historyKind}
              onChange={(event) => setHistoryKind(event.target.value)}
            >
              <option value='all'>All history kinds</option>
              {HISTORY_KINDS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          {showGroups && coverage !== undefined ? (
            <div data-testid='prompt-cache-coverage'>
              <p>Completeness {coverage.completeness}</p>
              <p>
                {coverageIsTruncated(coverage) ? 'truncated' : 'not truncated'}
              </p>
              <p>
                Gaps{' '}
                {coverage.gaps.length > 0
                  ? coverage.gaps.map((gap) => gap.kind).join(', ')
                  : 'none'}
              </p>
              {coverageIsPartial(coverage) ? <p>partial</p> : null}
            </div>
          ) : null}
          {showGroups && visibleGroups.length > 0 ? (
            visibleGroups.map((group) => (
              <GroupCard
                key={groupKey(group)}
                group={group}
                selected={
                  selectedGroup !== undefined &&
                  groupKey(selectedGroup) === groupKey(group)
                }
                onSelect={() => {
                  const key = groupKey(group)
                  setSelectedKey((current) => (current === key ? null : key))
                }}
              />
            ))
          ) : (
            <p>no traffic</p>
          )}
          {showGroups && details.length > 0 ? (
            <div aria-label='Miss drill-down'>
              <h4>Miss drill-down</h4>
              {details.map((detail) => (
                <DetailCard
                  key={`${detail.call_id}:${detail.timing?.start_time ?? ''}`}
                  detail={detail}
                />
              ))}
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}
