import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

const SQL_TARGET = '/opt/litellm/prompt_cache_report.sql'
const SQL_ASSIGNMENT = `PROMPT_CACHE_REPORT_SQL=${SQL_TARGET}`

type ComposeVolume = {
  target?: string
  read_only?: boolean
  source?: string
}

type ComposeService = {
  environment?: Record<string, string | null> | string[]
  volumes?: Array<ComposeVolume | string>
}

type ComposeConfig = {
  services?: Record<string, ComposeService>
}

let hostDir: string
let hostSql: string

function renderCompose(files: string[]): ComposeConfig {
  const result = spawnSync(
    'docker',
    [
      'compose',
      ...files.flatMap((file) => ['-f', file]),
      'config',
      '--format',
      'json',
    ],
    {
      cwd: process.cwd(),
      env: { ...process.env, PROMPT_CACHE_REPORT_SQL_HOST: hostSql },
      encoding: 'utf8',
    }
  )
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw new Error(
      result.stderr || result.stdout || `docker compose exited ${result.status}`
    )
  }
  return JSON.parse(result.stdout) as ComposeConfig
}

function environmentAssignments(service: ComposeService): string[] {
  const environment = service.environment ?? {}
  if (Array.isArray(environment)) return environment
  return Object.entries(environment).map(
    ([key, value]) => `${key}=${value ?? ''}`
  )
}

function hasReadOnlySqlMount(service: ComposeService): boolean {
  return (service.volumes ?? []).some((volume) => {
    if (typeof volume === 'string') {
      return volume.endsWith(`:${SQL_TARGET}:ro`)
    }
    return volume.target === SQL_TARGET && volume.read_only === true
  })
}

beforeAll(() => {
  hostDir = mkdtempSync(join(tmpdir(), 'prompt-cache-report-'))
  hostSql = join(hostDir, 'prompt_cache_report.sql')
  writeFileSync(hostSql, '-- prompt cache report\n')
})

afterAll(() => {
  if (hostDir) rmSync(hostDir, { recursive: true, force: true })
})

describe('prompt-cache report compose mount', () => {
  test('prod overlay mounts the SQL into dashboard-shell-reports', () => {
    const config = renderCompose([
      'docker-compose.yml',
      'docker-compose.prompt-cache.yml',
    ])
    const service = config.services?.['dashboard-shell-reports']
    expect(
      service,
      'dashboard-shell-reports missing from prod render'
    ).toBeTruthy()
    expect(config.services).not.toHaveProperty('dashboard-shell-reports-dev')
    expect(environmentAssignments(service!)).toContain(SQL_ASSIGNMENT)
    expect(hasReadOnlySqlMount(service!)).toBe(true)
  })

  test('dev overlay mounts the SQL into dashboard-shell-reports-dev', () => {
    const config = renderCompose([
      'docker-compose.dev.yml',
      'docker-compose.dev.prompt-cache.yml',
    ])
    const service = config.services?.['dashboard-shell-reports-dev']
    expect(
      service,
      'dashboard-shell-reports-dev missing from dev render'
    ).toBeTruthy()
    expect(environmentAssignments(service!)).toContain(SQL_ASSIGNMENT)
    expect(hasReadOnlySqlMount(service!)).toBe(true)
  })
})
