import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'

const repoRoot = process.cwd()
const overlay = readFileSync(
  resolve(repoRoot, 'docker-compose.prompt-cache.yml'),
  'utf8'
)
const doc = readFileSync(
  resolve(repoRoot, 'docs/prompt-cache-report.md'),
  'utf8'
)

describe('prompt-cache report install', () => {
  test('overlay binds the persistent LiteLLM SQL read-only', () => {
    expect(overlay).toContain('dashboard-shell-reports')
    expect(overlay).toContain('PROMPT_CACHE_REPORT_SQL')
    expect(overlay).toContain('/opt/litellm/prompt_cache_report.sql')
    expect(overlay).toContain('prompt_cache_report.sql')
    expect(overlay).not.toContain('/.workspace/')
  })

  test('doc states the route and report contract', () => {
    expect(doc).toContain('/api/shell/reports/prompt-cache')
    expect(doc).toContain('uncached_input_tokens')
    expect(doc).toContain('gapped')
    expect(doc).toContain('first_followup')
    expect(doc).toContain('codex_via_grok')
    expect(doc).toContain('call_id')
  })
})
