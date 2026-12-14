-- psql build script: create a new source view and populated shadow MV in
-- explicitly selected schemas. It never replaces, renames, or drops the
-- canonical provider_latency_health_5m relation and never changes cron.
-- Populate both identifiers explicitly, for example:
--   psql -v source_schema=public -v shadow_schema=public -f this-file.sql
-- This only creates *_source_candidate and *_shadow relations; live execution
-- still requires the operator-governed maintenance procedure.
-- Session-history scan savings require the separately prepared covering index
-- in create-provider-health-history-index.sql; the query alone is not proof.
\set ON_ERROR_STOP on
\if :{?source_schema}
\else
  DO $$
  BEGIN
    RAISE EXCEPTION 'required psql variable is missing: source_schema';
  END
  $$;
\endif
\if :{?shadow_schema}
\else
  DO $$
  BEGIN
    RAISE EXCEPTION 'required psql variable is missing: shadow_schema';
  END
  $$;
\endif
\echo Creating only *_source_candidate and *_shadow relations; canonical relation and cron are untouched.

BEGIN;

-- Based on pg_get_viewdef captured in
-- .analysis/d1-517-live/live-view-metadata.txt at baseline 3a838bbf.
-- Changes from the captured definition:
--   * share one provider/bucket aggregate across provider and control outputs;
--   * compute upstream p50/p95/p99 from one ordered-set percentile input.
CREATE VIEW :"shadow_schema".provider_latency_health_5m_source_candidate AS
WITH params AS (
  SELECT
    now() - '14 days'::interval AS from_ts,
    '00:05:00'::interval AS bucket_width,
    '2000-01-01 00:00:00+00'::timestamptz AS bucket_origin
), request_latency AS (
  SELECT
    date_bin(params.bucket_width, COALESCE(sh.start_time, sh.created_at), params.bucket_origin) AS bucket_start,
    'all'::text AS environment,
    sh.provider,
    sh.model,
    NULLIF(sh.model_group, ''::text) AS model_group,
    count(*) AS requests,
    (percentile_cont(ARRAY[0.50, 0.95, 0.99]::double precision[])
      WITHIN GROUP (ORDER BY sh.llm_upstream_elapsed_ms)
      FILTER (WHERE sh.llm_upstream_elapsed_ms IS NOT NULL))[1] AS upstream_p50_ms,
    (percentile_cont(ARRAY[0.50, 0.95, 0.99]::double precision[])
      WITHIN GROUP (ORDER BY sh.llm_upstream_elapsed_ms)
      FILTER (WHERE sh.llm_upstream_elapsed_ms IS NOT NULL))[2] AS upstream_p95_ms,
    (percentile_cont(ARRAY[0.50, 0.95, 0.99]::double precision[])
      WITHIN GROUP (ORDER BY sh.llm_upstream_elapsed_ms)
      FILTER (WHERE sh.llm_upstream_elapsed_ms IS NOT NULL))[3] AS upstream_p99_ms,
    percentile_cont(0.95::double precision)
      WITHIN GROUP (ORDER BY sh.total_server_elapsed_ms)
      FILTER (WHERE sh.total_server_elapsed_ms IS NOT NULL) AS total_p95_ms,
    percentile_cont(0.95::double precision)
      WITHIN GROUP (ORDER BY sh.litellm_processing_ms)
      FILTER (WHERE sh.litellm_processing_ms IS NOT NULL) AS proxy_processing_p95_ms,
    count(*) FILTER (WHERE sh.llm_upstream_elapsed_ms IS NULL) AS missing_upstream_latency,
    min(COALESCE(sh.start_time, sh.created_at)) AS request_period_start,
    max(COALESCE(sh.end_time, sh.created_at)) AS request_period_end
  FROM :"source_schema".session_history sh
  CROSS JOIN params
  WHERE COALESCE(sh.start_time, sh.created_at) >= params.from_ts
    AND sh.provider = ANY (ARRAY[
      'anthropic'::text,
      'gemini'::text,
      'google'::text,
      'nvidia_nim'::text,
      'openai'::text,
      'openrouter'::text,
      'xai'::text
    ])
  GROUP BY
    date_bin(params.bucket_width, COALESCE(sh.start_time, sh.created_at), params.bucket_origin),
    sh.provider,
    sh.model,
    NULLIF(sh.model_group, ''::text)
), provider_errors AS (
  SELECT
    date_bin(params.bucket_width, peo.observed_at, params.bucket_origin) AS bucket_start,
    'all'::text AS environment,
    peo.provider,
    peo.model,
    count(*) AS provider_error_events,
    count(*) FILTER (WHERE peo.error_class = ANY (ARRAY['rate_limited'::text, 'usage_limit_reached'::text])) AS rate_limit_events,
    count(*) FILTER (WHERE peo.error_class = 'capacity_exhausted'::text) AS capacity_events,
    count(*) FILTER (WHERE peo.error_class = 'provider_5xx'::text) AS provider_5xx_events,
    count(*) FILTER (WHERE peo.error_class = 'provider_timeout'::text) AS provider_timeout_events,
    count(*) FILTER (WHERE peo.error_class = 'network_error'::text) AS network_error_events,
    count(*) FILTER (WHERE peo.error_class = 'auth_failed'::text) AS auth_failed_events,
    count(*) FILTER (WHERE peo.error_class = 'adapter_error'::text) AS adapter_error_events,
    min(peo.expected_reset_at) FILTER (WHERE peo.expected_reset_at IS NOT NULL) AS next_error_expected_reset_at
  FROM :"source_schema".provider_error_observations peo
  CROSS JOIN params
  WHERE peo.observed_at >= params.from_ts
  GROUP BY date_bin(params.bucket_width, peo.observed_at, params.bucket_origin), peo.provider, peo.model
), status_probe_groups AS MATERIALIZED (
  SELECT
    date_bin(params.bucket_width, pso.observed_at, params.bucket_origin) AS bucket_start,
    'all'::text AS environment,
    pso.provider,
    count(*) AS status_probe_count,
    round((100.0 * count(*) FILTER (WHERE pso.success)::numeric)
      / NULLIF(count(*), 0)::numeric, 2) AS status_probe_success_pct,
    percentile_cont(0.95::double precision)
      WITHIN GROUP (ORDER BY pso.total_ms)
      FILTER (WHERE pso.total_ms IS NOT NULL) AS status_probe_p95_ms,
    avg(pso.icmp_rtt_avg_ms)
      FILTER (WHERE pso.probe_type = 'icmp_ping'::text AND pso.success AND pso.icmp_rtt_avg_ms IS NOT NULL) AS provider_ping_avg_ms,
    max(pso.packet_loss_pct)
      FILTER (WHERE pso.probe_type = 'icmp_ping'::text AND pso.packet_loss_pct IS NOT NULL) AS provider_ping_packet_loss_pct,
    count(*) FILTER (WHERE pso.probe_type = 'dns'::text AND NOT pso.success) AS dns_failures,
    count(*) FILTER (WHERE pso.probe_type = 'tcp_connect'::text AND NOT pso.success) AS tcp_failures,
    count(*) FILTER (WHERE pso.probe_type = 'tls_handshake'::text AND NOT pso.success) AS tls_failures,
    count(*) FILTER (WHERE pso.probe_type = 'icmp_ping'::text AND NOT pso.success) AS icmp_failures,
    string_agg(DISTINCT pso.endpoint_key, ', '::text ORDER BY pso.endpoint_key) AS probed_endpoints,
    string_agg(DISTINCT pso.error_class, ', '::text ORDER BY pso.error_class)
      FILTER (WHERE pso.error_class IS NOT NULL) AS status_error_classes
  FROM :"source_schema".provider_status_observations pso
  CROSS JOIN params
  WHERE pso.observed_at >= params.from_ts
  GROUP BY date_bin(params.bucket_width, pso.observed_at, params.bucket_origin), pso.provider
), status_probes AS (
  SELECT *
  FROM status_probe_groups
  WHERE provider <> 'control'::text
), control_probes AS (
  SELECT
    bucket_start,
    environment,
    provider_ping_avg_ms AS control_ping_avg_ms,
    provider_ping_packet_loss_pct AS control_packet_loss_pct,
    status_probe_success_pct AS control_probe_success_pct
  FROM status_probe_groups
  WHERE provider = 'control'::text
), keys AS (
  SELECT request_latency.bucket_start, request_latency.environment, request_latency.provider, request_latency.model
  FROM request_latency
  UNION
  SELECT provider_errors.bucket_start, provider_errors.environment, provider_errors.provider, provider_errors.model
  FROM provider_errors
  UNION
  SELECT status_probes.bucket_start, status_probes.environment, status_probes.provider, NULL::text AS model
  FROM status_probes
)
SELECT
  k.bucket_start,
  k.environment,
  k.provider,
  k.model,
  rl.model_group,
  COALESCE(rl.requests, 0::bigint) AS requests,
  CASE
    WHEN COALESCE(rl.requests, 0::bigint) = 0 THEN 'no_traffic'::text
    WHEN rl.requests < 5 THEN 'low_sample'::text
    ELSE 'normal'::text
  END AS passive_latency_sample_status,
  rl.upstream_p50_ms,
  rl.upstream_p95_ms,
  rl.upstream_p99_ms,
  rl.total_p95_ms,
  rl.proxy_processing_p95_ms,
  COALESCE(rl.missing_upstream_latency, 0::bigint) AS missing_upstream_latency,
  COALESCE(pe.provider_error_events, 0::bigint) AS provider_error_events,
  COALESCE(pe.rate_limit_events, 0::bigint) AS rate_limit_events,
  COALESCE(pe.capacity_events, 0::bigint) AS capacity_events,
  COALESCE(pe.provider_5xx_events, 0::bigint) AS provider_5xx_events,
  COALESCE(pe.provider_timeout_events, 0::bigint) AS provider_timeout_events,
  COALESCE(pe.network_error_events, 0::bigint) AS network_error_events,
  COALESCE(pe.auth_failed_events, 0::bigint) AS auth_failed_events,
  COALESCE(pe.adapter_error_events, 0::bigint) AS adapter_error_events,
  sp.status_probe_count,
  sp.status_probe_success_pct,
  sp.status_probe_p95_ms,
  sp.provider_ping_avg_ms,
  sp.provider_ping_packet_loss_pct,
  cp.control_ping_avg_ms,
  cp.control_packet_loss_pct,
  cp.control_probe_success_pct,
  CASE
    WHEN sp.provider_ping_avg_ms IS NOT NULL AND cp.control_ping_avg_ms IS NOT NULL
      THEN sp.provider_ping_avg_ms - cp.control_ping_avg_ms
    ELSE NULL::double precision
  END AS provider_ping_minus_control_ms,
  COALESCE(sp.dns_failures, 0::bigint) AS dns_failures,
  COALESCE(sp.tcp_failures, 0::bigint) AS tcp_failures,
  COALESCE(sp.tls_failures, 0::bigint) AS tls_failures,
  COALESCE(sp.icmp_failures, 0::bigint) AS icmp_failures,
  sp.probed_endpoints,
  sp.status_error_classes,
  NULL::double precision AS min_remaining_pct,
  NULL::double precision AS max_remaining_pct,
  NULL::timestamptz AS next_expected_reset_at,
  NULL::text AS quota_keys,
  rl.request_period_start,
  rl.request_period_end
FROM keys k
LEFT JOIN request_latency rl
  ON rl.bucket_start = k.bucket_start
  AND rl.environment = k.environment
  AND rl.provider = k.provider
  AND rl.model IS NOT DISTINCT FROM k.model
LEFT JOIN provider_errors pe
  ON pe.bucket_start = k.bucket_start
  AND pe.environment = k.environment
  AND pe.provider = k.provider
  AND pe.model IS NOT DISTINCT FROM k.model
LEFT JOIN status_probes sp
  ON sp.bucket_start = k.bucket_start
  AND sp.environment = k.environment
  AND sp.provider = k.provider
LEFT JOIN control_probes cp
  ON cp.bucket_start = k.bucket_start
  AND cp.environment = k.environment;

CREATE MATERIALIZED VIEW :"shadow_schema".provider_latency_health_5m_shadow AS
SELECT *
FROM :"shadow_schema".provider_latency_health_5m_source_candidate
WITH DATA;

CREATE INDEX provider_latency_health_5m_shadow_model_time_idx
  ON :"shadow_schema".provider_latency_health_5m_shadow USING btree (provider, model, bucket_start DESC);

CREATE INDEX provider_latency_health_5m_shadow_provider_time_idx
  ON :"shadow_schema".provider_latency_health_5m_shadow USING btree (provider, bucket_start DESC);

CREATE UNIQUE INDEX provider_latency_health_5m_shadow_unique_idx
  ON :"shadow_schema".provider_latency_health_5m_shadow USING btree (bucket_start, provider, model, model_group) NULLS NOT DISTINCT;

COMMIT;
