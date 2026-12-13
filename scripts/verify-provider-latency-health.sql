-- Run only in the disposable PostgreSQL 18 fixture database:
-- psql -X -v ON_ERROR_STOP=1 -f scripts/verify-provider-latency-health.sql
-- All source relations and views below are temporary; no production relation is read.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '1s';

SELECT version();

CREATE TEMP TABLE fixture_clock AS
SELECT
  date_bin('00:05:00'::interval, now(), '2000-01-01 00:00:00+00'::timestamptz) AS bucket_start,
  now() - '14 days'::interval AS cutoff;

CREATE TEMP TABLE session_history (
  created_at timestamptz NOT NULL,
  start_time timestamptz,
  end_time timestamptz,
  provider text NOT NULL,
  model text,
  model_group text,
  llm_upstream_elapsed_ms double precision,
  total_server_elapsed_ms double precision,
  litellm_processing_ms double precision
);

INSERT INTO session_history (
  created_at,
  start_time,
  end_time,
  provider,
  model,
  model_group,
  llm_upstream_elapsed_ms,
  total_server_elapsed_ms,
  litellm_processing_ms
)
SELECT v.*
FROM fixture_clock f
CROSS JOIN LATERAL (VALUES
  (f.bucket_start + interval '10 seconds', f.bucket_start + interval '10 seconds', f.bucket_start + interval '12 seconds', 'openai'::text, 'gpt-5'::text, ''::text, 100::double precision, 110::double precision, 10::double precision),
  (f.bucket_start + interval '20 seconds', f.bucket_start + interval '20 seconds', NULL::timestamptz, 'openai'::text, 'gpt-5'::text, NULL::text, 200::double precision, 220::double precision, 20::double precision),
  (f.bucket_start + interval '30 seconds', f.bucket_start + interval '30 seconds', f.bucket_start + interval '35 seconds', 'openai'::text, 'gpt-5'::text, NULL::text, 300::double precision, 330::double precision, 30::double precision),
  (f.bucket_start + interval '40 seconds', f.bucket_start + interval '40 seconds', f.bucket_start + interval '45 seconds', 'openai'::text, 'gpt-5'::text, NULL::text, 400::double precision, 440::double precision, 40::double precision),
  (f.bucket_start + interval '50 seconds', f.bucket_start + interval '50 seconds', NULL::timestamptz, 'openai'::text, 'gpt-5'::text, NULL::text, NULL::double precision, 550::double precision, NULL::double precision),
  (f.bucket_start + interval '70 seconds', f.bucket_start + interval '70 seconds', NULL::timestamptz, 'openai'::text, 'gpt-5-mini'::text, 'low'::text, 75::double precision, 95::double precision, 15::double precision),
  (f.bucket_start + interval '80 seconds', f.bucket_start + interval '80 seconds', NULL::timestamptz, 'openai'::text, 'gpt-5-mini'::text, 'low'::text, 85::double precision, 105::double precision, 25::double precision),
  (f.bucket_start + interval '2 minutes', NULL::timestamptz, NULL::timestamptz, 'gemini'::text, 'gemini-2.5-pro'::text, 'reasoning'::text, 125::double precision, 155::double precision, 35::double precision),
  (f.cutoff, f.cutoff, NULL::timestamptz, 'xai'::text, 'grok-build'::text, NULL::text, 210::double precision, 240::double precision, 30::double precision),
  (f.cutoff - interval '1 second', f.cutoff - interval '1 second', NULL::timestamptz, 'xai'::text, 'grok-old'::text, NULL::text, 999::double precision, 999::double precision, 999::double precision),
  (f.bucket_start + interval '90 seconds', f.bucket_start + interval '90 seconds', NULL::timestamptz, 'other'::text, 'excluded-provider'::text, NULL::text, 10::double precision, 20::double precision, 5::double precision),
  (f.bucket_start + interval '100 seconds', f.bucket_start + interval '100 seconds', NULL::timestamptz, 'openai'::text, NULL::text, NULL::text, 60::double precision, 80::double precision, 15::double precision),
  (f.bucket_start + interval '110 seconds', f.bucket_start + interval '110 seconds', NULL::timestamptz, 'openai'::text, ''::text, NULL::text, 65::double precision, 85::double precision, 16::double precision),
  (f.bucket_start + interval '3 minutes', f.bucket_start + interval '3 minutes', NULL::timestamptz, 'openrouter'::text, 'all-null'::text, ''::text, NULL::double precision, NULL::double precision, NULL::double precision),
  (f.bucket_start + interval '3 minutes 30 seconds', f.bucket_start + interval '3 minutes 30 seconds', NULL::timestamptz, 'openrouter'::text, 'all-null'::text, ''::text, NULL::double precision, NULL::double precision, NULL::double precision)
) AS v(
  created_at,
  start_time,
  end_time,
  provider,
  model,
  model_group,
  llm_upstream_elapsed_ms,
  total_server_elapsed_ms,
  litellm_processing_ms
);

-- A modest single bucket exercises the three upstream percentile positions
-- against one common ordered input without approaching live table scale.
INSERT INTO session_history (
  created_at,
  start_time,
  end_time,
  provider,
  model,
  model_group,
  llm_upstream_elapsed_ms,
  total_server_elapsed_ms,
  litellm_processing_ms
)
SELECT
  now() - interval '2 days',
  now() - interval '2 days',
  now() - interval '2 days' + interval '1 second',
  'openai',
  'fixture-model',
  NULL,
  i::double precision,
  (i + 25)::double precision,
  (i / 2.0)::double precision
FROM generate_series(1, 5000) AS i;

CREATE TEMP TABLE provider_error_observations (
  observed_at timestamptz NOT NULL,
  provider text NOT NULL,
  model text,
  error_class text,
  expected_reset_at timestamptz
);

INSERT INTO provider_error_observations
SELECT v.*
FROM fixture_clock f
CROSS JOIN LATERAL (VALUES
  (f.bucket_start + interval '15 seconds', 'openai'::text, 'gpt-5'::text, 'rate_limited'::text, f.bucket_start + interval '1 hour'),
  (f.bucket_start + interval '16 seconds', 'openai'::text, 'gpt-5'::text, 'provider_5xx'::text, NULL::timestamptz),
  (f.bucket_start + interval '25 seconds', 'openai'::text, NULL::text, 'network_error'::text, NULL::timestamptz),
  (f.bucket_start + interval '26 seconds', 'openai'::text, ''::text, 'adapter_error'::text, NULL::timestamptz),
  (f.bucket_start + interval '2 minutes', 'custom'::text, 'error-only'::text, 'auth_failed'::text, NULL::timestamptz),
  (f.cutoff, 'xai'::text, 'grok-build'::text, 'capacity_exhausted'::text, f.cutoff + interval '1 hour'),
  (f.cutoff - interval '1 second', 'xai'::text, 'grok-old'::text, 'provider_timeout'::text, NULL::timestamptz)
) AS v(observed_at, provider, model, error_class, expected_reset_at);

CREATE TEMP TABLE provider_status_observations (
  observed_at timestamptz NOT NULL,
  provider text,
  probe_type text,
  success boolean,
  total_ms double precision,
  icmp_rtt_avg_ms double precision,
  packet_loss_pct double precision,
  endpoint_key text,
  error_class text
);

INSERT INTO provider_status_observations
SELECT v.*
FROM fixture_clock f
CROSS JOIN LATERAL (VALUES
  (f.bucket_start + interval '10 seconds', 'openai'::text, 'icmp_ping'::text, true, 10::double precision, 2::double precision, 0::double precision, 'https://b.example'::text, NULL::text),
  (f.bucket_start + interval '20 seconds', 'openai'::text, 'dns'::text, false, 30::double precision, NULL::double precision, 10::double precision, 'https://a.example'::text, 'timeout'::text),
  (f.bucket_start + interval '30 seconds', 'openai'::text, 'tcp_connect'::text, true, NULL::double precision, NULL::double precision, NULL::double precision, 'https://a.example'::text, 'connect_error'::text),
  (f.bucket_start + interval '40 seconds', 'openai'::text, 'icmp_ping'::text, false, 50::double precision, NULL::double precision, 100::double precision, 'https://b.example'::text, 'timeout'::text),
  (f.bucket_start + interval '45 seconds', 'openai'::text, 'tls_handshake'::text, false, 70::double precision, NULL::double precision, NULL::double precision, NULL::text, NULL::text),
  (f.bucket_start + interval '15 seconds', 'control'::text, 'icmp_ping'::text, true, 4::double precision, 4::double precision, 1::double precision, 'control://gateway'::text, NULL::text),
  (f.bucket_start + interval '25 seconds', 'control'::text, 'icmp_ping'::text, false, 8::double precision, NULL::double precision, 2::double precision, 'control://gateway'::text, 'timeout'::text),
  (f.bucket_start + interval '50 seconds', 'control'::text, 'dns'::text, true, 6::double precision, NULL::double precision, NULL::double precision, 'control://dns'::text, NULL::text),
  (f.bucket_start + interval '2 minutes', 'custom'::text, 'tcp_connect'::text, false, 80::double precision, NULL::double precision, NULL::double precision, 'custom://endpoint'::text, 'refused'::text),
  (f.bucket_start + interval '10 minutes', 'control'::text, 'icmp_ping'::text, true, 5::double precision, 5::double precision, 0::double precision, 'control://only'::text, NULL::text),
  (f.cutoff, 'xai'::text, 'dns'::text, true, 12::double precision, NULL::double precision, NULL::double precision, 'https://xai.example'::text, NULL::text),
  (f.cutoff - interval '1 second', 'xai'::text, 'dns'::text, false, 999::double precision, NULL::double precision, NULL::double precision, 'https://old.example'::text, 'old'::text)
) AS v(observed_at, provider, probe_type, success, total_ms, icmp_rtt_avg_ms, packet_loss_pct, endpoint_key, error_class);

ANALYZE session_history;
ANALYZE provider_error_observations;
ANALYZE provider_status_observations;

CREATE TEMP VIEW dashboard_shell_provider_latency_health_captured AS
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
    percentile_cont(0.50::double precision) WITHIN GROUP (ORDER BY sh.llm_upstream_elapsed_ms)
      FILTER (WHERE sh.llm_upstream_elapsed_ms IS NOT NULL) AS upstream_p50_ms,
    percentile_cont(0.95::double precision) WITHIN GROUP (ORDER BY sh.llm_upstream_elapsed_ms)
      FILTER (WHERE sh.llm_upstream_elapsed_ms IS NOT NULL) AS upstream_p95_ms,
    percentile_cont(0.99::double precision) WITHIN GROUP (ORDER BY sh.llm_upstream_elapsed_ms)
      FILTER (WHERE sh.llm_upstream_elapsed_ms IS NOT NULL) AS upstream_p99_ms,
    percentile_cont(0.95::double precision) WITHIN GROUP (ORDER BY sh.total_server_elapsed_ms)
      FILTER (WHERE sh.total_server_elapsed_ms IS NOT NULL) AS total_p95_ms,
    percentile_cont(0.95::double precision) WITHIN GROUP (ORDER BY sh.litellm_processing_ms)
      FILTER (WHERE sh.litellm_processing_ms IS NOT NULL) AS proxy_processing_p95_ms,
    count(*) FILTER (WHERE sh.llm_upstream_elapsed_ms IS NULL) AS missing_upstream_latency,
    min(COALESCE(sh.start_time, sh.created_at)) AS request_period_start,
    max(COALESCE(sh.end_time, sh.created_at)) AS request_period_end
  FROM session_history sh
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
  FROM provider_error_observations peo
  CROSS JOIN params
  WHERE peo.observed_at >= params.from_ts
  GROUP BY date_bin(params.bucket_width, peo.observed_at, params.bucket_origin), peo.provider, peo.model
), status_probes AS (
  SELECT
    date_bin(params.bucket_width, pso.observed_at, params.bucket_origin) AS bucket_start,
    'all'::text AS environment,
    pso.provider,
    count(*) AS status_probe_count,
    round((100.0 * count(*) FILTER (WHERE pso.success)::numeric)
      / NULLIF(count(*), 0)::numeric, 2) AS status_probe_success_pct,
    percentile_cont(0.95::double precision) WITHIN GROUP (ORDER BY pso.total_ms)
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
  FROM provider_status_observations pso
  CROSS JOIN params
  WHERE pso.observed_at >= params.from_ts
    AND pso.provider <> 'control'::text
  GROUP BY date_bin(params.bucket_width, pso.observed_at, params.bucket_origin), pso.provider
), control_probes AS (
  SELECT
    date_bin(params.bucket_width, pso.observed_at, params.bucket_origin) AS bucket_start,
    'all'::text AS environment,
    avg(pso.icmp_rtt_avg_ms)
      FILTER (WHERE pso.probe_type = 'icmp_ping'::text AND pso.success AND pso.icmp_rtt_avg_ms IS NOT NULL) AS control_ping_avg_ms,
    max(pso.packet_loss_pct)
      FILTER (WHERE pso.probe_type = 'icmp_ping'::text AND pso.packet_loss_pct IS NOT NULL) AS control_packet_loss_pct,
    round((100.0 * count(*) FILTER (WHERE pso.success)::numeric)
      / NULLIF(count(*), 0)::numeric, 2) AS control_probe_success_pct
  FROM provider_status_observations pso
  CROSS JOIN params
  WHERE pso.observed_at >= params.from_ts
    AND pso.provider = 'control'::text
  GROUP BY date_bin(params.bucket_width, pso.observed_at, params.bucket_origin)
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

\ir provider-latency-health-candidate.sql

WITH differences AS (
  (SELECT * FROM dashboard_shell_provider_latency_health_captured
   EXCEPT ALL
   SELECT * FROM dashboard_shell_provider_latency_health_candidate)
  UNION ALL
  (SELECT * FROM dashboard_shell_provider_latency_health_candidate
   EXCEPT ALL
   SELECT * FROM dashboard_shell_provider_latency_health_captured)
)
SELECT count(*) AS symmetric_difference_rows FROM differences;

DO $$
DECLARE
  difference_count bigint;
BEGIN
  SELECT count(*) INTO difference_count
  FROM (
    (SELECT * FROM dashboard_shell_provider_latency_health_captured
     EXCEPT ALL
     SELECT * FROM dashboard_shell_provider_latency_health_candidate)
    UNION ALL
    (SELECT * FROM dashboard_shell_provider_latency_health_candidate
     EXCEPT ALL
     SELECT * FROM dashboard_shell_provider_latency_health_captured)
  ) AS differences;
  IF difference_count <> 0 THEN
    RAISE EXCEPTION 'captured and candidate provider-health outputs differ by % rows', difference_count;
  END IF;
  RAISE NOTICE 'captured and candidate provider-health outputs are identical';
END
$$;

EXPLAIN (ANALYZE, BUFFERS, VERBOSE, SUMMARY)
SELECT * FROM dashboard_shell_provider_latency_health_captured;

EXPLAIN (ANALYZE, BUFFERS, VERBOSE, SUMMARY)
SELECT * FROM dashboard_shell_provider_latency_health_candidate;

ROLLBACK;
