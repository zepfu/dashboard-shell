/**
 * Prompt-cache window, population filters, and miss drill-down.
 * Rates come from the published report. This module does not read the clock.
 */
import { useId, useMemo, useState, type ReactElement } from 'react'

export type PromptCacheLoadError = 'prompt_cache_contract_unavailable'

export interface PromptCacheGroup {
  provider: string
  native_provider: string
  model: string
  resolved_model: string
  client_model: string
  alias: string | null
  endpoint?: string
  route: string | null
  account_scope?: string
  revision?: string
  environment?: string | null
  workload: string
  phase: string
  first_followup: string | boolean | null
  gap_class: string | null
  attempts: number
  measured: number
  hits: number
  misses: number
  unknown: number
  ineligible: number
  input_tokens: number | null
  cached_tokens: number | null
  write_tokens: number | null
  uncached_input_tokens: number | null
  hit_rate: number | null
  token_reuse: number | null
  latency_ms: number | null
  estimated_miss_cost: number | null
  cost_basis: string | null
  unexplained_prefix_changes?: number | null
  prefix_change_measured?: number | null
}

export interface PromptCacheDetailCounts {
  input_tokens: number | null
  cached_tokens: number | null
  write_tokens: number | null
  uncached_input_tokens: number | null
}

export interface PromptCachePredecessor {
  attempt_id: string
  at: string
}

/**
 * Raw detail rows may carry prompt, messages, or api_key. Those fields are
 * accepted so the published payload can be passed through, and are never rendered.
 */
export interface PromptCacheDetail {
  session_id: string
  attempt_id: string
  trace_id: string
  provider: string
  model: string
  workload: string
  phase: string
  at: string
  gap_seconds: number | null
  predecessor: PromptCachePredecessor | null
  counts: PromptCacheDetailCounts | null
  field_changes: string[]
  cause: string | null
  evidence_gap: string | null
  prompt?: string
  messages?: unknown
  api_key?: string
}

export interface PromptCacheCoverage {
  completeness: string
  truncated: boolean
  gaps: string[]
  sample_size?: number
}

export interface PromptCacheReport {
  schema_version?: number
  since?: string
  until?: string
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

const PHASES = ['warm', 'cold', 'compaction', 'post_compaction'] as const

const FOLLOWUP_FILTERS = [
  { value: 'first_followup', label: 'first follow-up' },
  { value: 'later', label: 'later' },
  { value: 'none', label: 'none' },
] as const

const GAP_CLASSES = ['new', 'idle', 'none'] as const

interface FilterState {
  workloads: string[]
  provider: string
  model: string
  routeOrAlias: string
  environment: string
  phase: string
  firstFollowup: string
  gapClass: string
}

function followupKind(
  value: string | boolean | null | undefined
): 'first_followup' | 'later' | 'none' | 'unknown' {
  if (value === true || value === 'first_followup') return 'first_followup'
  if (value === false || value === 'later') return 'later'
  if (value === 'none' || value === null) return 'none'
  return 'unknown'
}

function followupLabel(value: string | boolean | null | undefined): string {
  const kind = followupKind(value)
  if (kind === 'first_followup') return 'first follow-up'
  if (kind === 'later') return 'later'
  if (kind === 'none') return 'none'
  return 'unknown'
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

function isNoTrafficGroup(group: PromptCacheGroup): boolean {
  return (
    group.attempts === 0 &&
    group.measured === 0 &&
    group.hits === 0 &&
    group.unknown === 0 &&
    group.ineligible === 0
  )
}

function hitRateText(group: PromptCacheGroup): {
  text: string
  smallSample: boolean
} {
  if (isNoTrafficGroup(group)) {
    return { text: 'no traffic', smallSample: false }
  }
  if (group.measured <= 0) {
    return { text: 'partial', smallSample: false }
  }
  return {
    text: `${group.hits}/${group.measured}`,
    smallSample: group.measured > 0 && group.measured < 5,
  }
}

function tokenReuseText(group: PromptCacheGroup): string {
  if (isNoTrafficGroup(group)) return 'no traffic'
  const cached = group.cached_tokens
  const input = group.input_tokens
  if (cached === null || input === null || input <= 0) return 'not recorded'
  return `${cached}/${input}`
}

function countText(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value))
    return 'not recorded'
  return String(value)
}

function coverageIsPartial(coverage: PromptCacheCoverage | undefined): boolean {
  if (coverage === undefined) return false
  return coverage.completeness === 'gapped' || coverage.truncated === true
}

function groupEnvironment(
  group: PromptCacheGroup,
  report: PromptCacheReport
): string | null {
  if (group.environment !== undefined) return group.environment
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
  if (
    filters.firstFollowup !== 'all' &&
    followupKind(group.first_followup) !== filters.firstFollowup
  ) {
    return false
  }
  if (
    filters.gapClass !== 'all' &&
    (group.gap_class ?? 'none') !== filters.gapClass
  ) {
    return false
  }
  return true
}

function matchesRouteOrAlias(
  group: PromptCacheGroup,
  selected: string
): boolean {
  if (selected === 'all') return true
  return group.route === selected || group.alias === selected
}

function uniqueSorted(values: Array<string | null | undefined>): string[] {
  const found = new Set<string>()
  for (const value of values) {
    if (value !== null && value !== undefined && value !== '') found.add(value)
  }
  return [...found].sort((left, right) => left.localeCompare(right))
}

function GroupCard({ group }: { group: PromptCacheGroup }): ReactElement {
  const hitRate = hitRateText(group)
  return (
    <article
      aria-label={`${group.provider} ${group.model}`}
      data-provider={group.provider}
      data-model={group.model}
      data-workload={group.workload}
      style={{
        borderTop: '1px solid var(--border)',
        padding: '6px 0',
      }}
    >
      <p>Provider {group.provider}</p>
      <p>Model {group.model}</p>
      <p>Native provider {group.native_provider}</p>
      <p>Resolved model {group.resolved_model}</p>
      <p>Client model {group.client_model}</p>
      <p>Alias {group.alias ?? 'none'}</p>
      <p>Route {group.route ?? 'none'}</p>
      <p>Workload {group.workload}</p>
      <p>Phase {group.phase}</p>
      <p>First follow-up {followupLabel(group.first_followup)}</p>
      <p>Gap class {group.gap_class ?? 'none'}</p>
      <p>
        Request hit rate{' '}
        <span data-testid='request-hit-rate'>{hitRate.text}</span>
      </p>
      {hitRate.smallSample ? <p>small sample</p> : null}
      <p>
        Input-token reuse{' '}
        <span data-testid='input-token-reuse'>{tokenReuseText(group)}</span>
      </p>
      <p>Unknown {countText(group.unknown)}</p>
      <p>Ineligible {countText(group.ineligible)}</p>
      <p>Uncached input tokens {countText(group.uncached_input_tokens)}</p>
      <p>Write tokens {countText(group.write_tokens)}</p>
      <p>Cached tokens {countText(group.cached_tokens)}</p>
      <p>
        Latency{' '}
        {group.latency_ms === null ? 'not recorded' : `${group.latency_ms} ms`}
      </p>
      <p>
        Estimated miss cost{' '}
        <span data-testid='estimated-miss-cost'>
          {group.estimated_miss_cost === null
            ? 'unavailable'
            : String(group.estimated_miss_cost)}
        </span>
      </p>
      {group.cost_basis !== null && group.cost_basis !== '' ? (
        <p>
          Cost basis <span data-testid='cost-basis'>{group.cost_basis}</span>
        </p>
      ) : null}
    </article>
  )
}

function DetailCard({ detail }: { detail: PromptCacheDetail }): ReactElement {
  const counts = detail.counts
  return (
    <article aria-label={`Attempt ${detail.attempt_id}`}>
      <p>Attempt {detail.attempt_id}</p>
      <p>At {detail.at}</p>
      {detail.predecessor !== null ? (
        <p>
          Predecessor attempt {detail.predecessor.attempt_id} at{' '}
          {detail.predecessor.at}
        </p>
      ) : (
        <p>Predecessor evidence gap {detail.evidence_gap ?? 'not recorded'}</p>
      )}
      <p>Gap seconds {countText(detail.gap_seconds)}</p>
      <p>
        Counts input {countText(counts?.input_tokens)} cached{' '}
        {countText(counts?.cached_tokens)} write{' '}
        {countText(counts?.write_tokens)} uncached{' '}
        {countText(counts?.uncached_input_tokens)}
      </p>
      <p>
        Field changes{' '}
        {detail.field_changes.length > 0
          ? detail.field_changes.join(', ')
          : 'none'}
      </p>
      {detail.cause !== null && detail.cause !== '' ? (
        <p>Cause {detail.cause}</p>
      ) : null}
      {detail.evidence_gap !== null && detail.evidence_gap !== '' ? (
        <p>Evidence gap {detail.evidence_gap}</p>
      ) : null}
      {detail.cause === null && detail.evidence_gap === null ? (
        <p>Evidence gap not recorded</p>
      ) : null}
      <p>Session {detail.session_id}</p>
      <p>Trace {detail.trace_id}</p>
    </article>
  )
}

export function PromptCachePanel({
  report,
  now,
  loadError,
}: PromptCachePanelProps): ReactElement {
  const baseId = useId()
  const [windowId, setWindowId] = useState<WindowId>('24h')
  const [workloads, setWorkloads] = useState<string[]>(['ordinary'])
  const [provider, setProvider] = useState('all')
  const [model, setModel] = useState('all')
  const [routeOrAlias, setRouteOrAlias] = useState('all')
  const [environment, setEnvironment] = useState('all')
  const [phase, setPhase] = useState('all')
  const [firstFollowup, setFirstFollowup] = useState('all')
  const [gapClass, setGapClass] = useState('all')

  const range = formatWindow(now, WINDOW_MS[windowId])
  const filters = useMemo<FilterState>(
    () => ({
      workloads,
      provider,
      model,
      routeOrAlias,
      environment,
      phase,
      firstFollowup,
      gapClass,
    }),
    [
      workloads,
      provider,
      model,
      routeOrAlias,
      environment,
      phase,
      firstFollowup,
      gapClass,
    ]
  )

  const populationGroups = useMemo(() => {
    if (report === null || loadError !== undefined) return []
    return report.groups.filter((group) => matchesBase(group, report, filters))
  }, [report, loadError, filters])

  const visibleGroups = useMemo(
    () =>
      populationGroups.filter(
        (group) =>
          (filters.provider === 'all' || group.provider === filters.provider) &&
          (filters.model === 'all' || group.model === filters.model) &&
          matchesRouteOrAlias(group, filters.routeOrAlias)
      ),
    [populationGroups, filters]
  )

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
  const routeOptions = uniqueSorted(
    populationGroups.flatMap((group) => [group.route, group.alias])
  )
  const environmentOptions = uniqueSorted(
    report === null
      ? []
      : [
          report.environment,
          ...report.groups.map((group) => groupEnvironment(group, report)),
        ]
  )

  const details = useMemo(() => {
    if (report === null || loadError !== undefined) return []
    const pairSelected = filters.provider !== 'all' && filters.model !== 'all'
    return report.details.filter((detail) => {
      if (!filters.workloads.includes(detail.workload)) return false
      if (filters.phase !== 'all' && detail.phase !== filters.phase)
        return false
      const pairVisible = visibleGroups.some(
        (group) =>
          group.provider === detail.provider && group.model === detail.model
      )
      if (!pairVisible) return false
      if (pairSelected) {
        return (
          detail.provider === filters.provider && detail.model === filters.model
        )
      }
      if (filters.provider !== 'all' && detail.provider !== filters.provider) {
        return false
      }
      if (filters.model !== 'all' && detail.model !== filters.model)
        return false
      return true
    })
  }, [report, loadError, filters, visibleGroups])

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
            Route or alias
            <select
              aria-label='Route or alias'
              value={routeOrAlias}
              onChange={(event) => setRouteOrAlias(event.target.value)}
            >
              <option value='all'>All routes or aliases</option>
              {routeOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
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
              id={`${baseId}-followup`}
              aria-label='First follow-up'
              value={firstFollowup}
              onChange={(event) => setFirstFollowup(event.target.value)}
            >
              <option value='all'>All follow-ups</option>
              {FOLLOWUP_FILTERS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Gap class
            <select
              aria-label='Gap class'
              value={gapClass}
              onChange={(event) => setGapClass(event.target.value)}
            >
              <option value='all'>All gap classes</option>
              {GAP_CLASSES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          {showGroups && coverage !== undefined ? (
            <div data-testid='prompt-cache-coverage'>
              <p>Completeness {coverage.completeness}</p>
              <p>{coverage.truncated ? 'truncated' : 'not truncated'}</p>
              <p>
                Gaps{' '}
                {coverage.gaps.length > 0 ? coverage.gaps.join(', ') : 'none'}
              </p>
              {coverageIsPartial(coverage) ? <p>partial</p> : null}
            </div>
          ) : null}
          {showGroups && visibleGroups.length > 0 ? (
            visibleGroups.map((group) => (
              <GroupCard
                key={`${group.provider}:${group.model}:${group.workload}:${group.phase}:${group.route ?? ''}`}
                group={group}
              />
            ))
          ) : showGroups ? (
            <p>no traffic</p>
          ) : (
            <p>no traffic</p>
          )}
          {showGroups && details.length > 0 ? (
            <div aria-label='Miss drill-down'>
              <h4>Miss drill-down</h4>
              {details.map((detail) => (
                <DetailCard
                  key={`${detail.attempt_id}:${detail.at}`}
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
