-- Add only the fixture-tested provider-health source index to an explicit
-- schema. Run in a dedicated psql session outside a transaction block.
-- Example: psql -v source_schema=public -f this-file.sql
-- This does not alter any view, materialized view, scheduler, or canonical name.
-- The partial predicate covers all retained rows for these providers; the
-- COALESCE timestamp key supplies the rolling 14-day range. The 2026-12-13
-- live capture reports 3,485,075 session_history rows, 22,901,719,040 bytes,
-- and 413,180 all-visible pages out of 534,122 (~77.4%). No live index size,
-- build cost, or heap-fetch rate is established. The fixture's 4,152 kB index
-- covered a narrow synthetic row shape and must not be linearly extrapolated.
-- If a concurrent build fails, inspect its catalog state before retrying.
\set ON_ERROR_STOP on
\if :{?source_schema}
\else
  DO $$
  BEGIN
    RAISE EXCEPTION 'required psql variable is missing: source_schema';
  END
  $$;
\endif

CREATE INDEX CONCURRENTLY session_history_provider_health_14d_cover_candidate_idx
  ON :"source_schema".session_history USING btree (COALESCE(start_time, created_at))
  INCLUDE (
    provider,
    model,
    model_group,
    start_time,
    created_at,
    end_time,
    llm_upstream_elapsed_ms,
    total_server_elapsed_ms,
    litellm_processing_ms
  )
  WHERE provider = ANY (ARRAY[
    'anthropic'::text,
    'gemini'::text,
    'google'::text,
    'nvidia_nim'::text,
    'openai'::text,
    'openrouter'::text,
    'xai'::text
  ]);
