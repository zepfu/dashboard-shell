-- Full-history ordered input path for public.rate_limit_intervals refreshes.
-- Run with psql in autocommit mode; CREATE INDEX CONCURRENTLY cannot run inside
-- a transaction block. This adds an access path only: it does not change the
-- materialized-view definition or truncate its observation history.
\set ON_ERROR_STOP on

CREATE INDEX CONCURRENTLY rate_limit_observations_quota_interval_order_idx
ON public.rate_limit_observations USING btree (
  provider,
  (
    COALESCE(
      CASE
        WHEN provider = 'google' THEN regexp_replace(
          quota_key,
          '^.*(gemini-\d+(?:\.\d+)?-[^-:]+(?:-[^-:]+)*).*',
          '\1',
          'i'
        )
        WHEN provider = 'xai' THEN COALESCE(NULLIF(model, ''), 'grok-build')
        WHEN provider = 'openrouter' THEN COALESCE(NULLIF(model, ''), '')
        WHEN provider = 'antigravity' THEN NULL::text
        ELSE ''::text
      END,
      ''::text
    )
  ),
  quota_key,
  quota_type,
  observed_at,
  id
)
INCLUDE (model, expected_reset_at, remaining_pct)
WHERE provider = ANY (
    ARRAY['openai', 'anthropic', 'google', 'xai', 'openrouter', 'antigravity']::text[]
  )
  AND remaining_pct >= 0
  AND (
    remaining_pct < 100
    OR (
      provider = 'antigravity'
      AND quota_key = ANY (
        ARRAY['antigravity_code_assist:gemini_pool', 'antigravity_code_assist:vertex_pool']::text[]
      )
    )
    OR (provider = 'xai' AND quota_key = 'xai_grok_build_weekly_credits:credits')
  )
  AND (
    quota_key = ANY (
      ARRAY[
        'codex:secondary', 'codex:primary',
        'codex_bengalfox:secondary', 'codex_bengalfox:primary',
        'anthropic_unified_7d:7d', 'anthropic_unified_7d_oi:7d_oi',
        'anthropic_unified_7d_sonnet:7d_sonnet', 'anthropic_unified_5h:5h',
        'antigravity_code_assist:gemini_pool', 'antigravity_code_assist:vertex_pool',
        'xai_grok_build_weekly_credits:credits'
      ]::text[]
    )
    OR (provider <> 'antigravity' AND quota_type = 'requests')
  );
