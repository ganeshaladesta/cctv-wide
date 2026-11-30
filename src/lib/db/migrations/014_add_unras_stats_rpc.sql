-- Migration 014: Consolidate 18 Supabase KPI queries in fetchStatsFromSupabase() into a single SECURITY INVOKER RPC.
-- Additive only. Do not execute against production without explicit review.

CREATE OR REPLACE FUNCTION public.get_unras_protest_stats(
  p_today_wib TEXT,
  p_start_utc TIMESTAMPTZ,
  p_end_utc TIMESTAMPTZ
)
RETURNS TABLE (
  total_events BIGINT,
  scheduled_events BIGINT,
  ongoing_events BIGINT,
  monitoring_events BIGINT,
  completed_events BIGINT,
  cancelled_events BIGINT,
  high_critical_urgency BIGINT,
  events_without_coords BIGINT,
  pending_validation_count BIGINT,
  verified_locations_count BIGINT,
  today_events BIGINT,
  completed_today BIGINT,
  total_camera_links BIGINT,
  last_successful_sync TIMESTAMPTZ,
  source_status_scheduled BIGINT,
  source_status_ongoing BIGINT,
  source_status_completed BIGINT,
  source_status_unspecified BIGINT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT
    COUNT(*) FILTER (WHERE p.deleted_at IS NULL) AS total_events,
    COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.status = 'scheduled' AND p.is_archived = false) AS scheduled_events,
    COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.status = 'ongoing' AND p.is_archived = false) AS ongoing_events,
    COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.status = 'monitoring' AND p.is_archived = false) AS monitoring_events,
    COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.status = 'completed') AS completed_events,
    COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.status = 'cancelled') AS cancelled_events,
    COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.urgency IN ('high', 'critical') AND p.is_archived = false) AS high_critical_urgency,
    COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND (p.validated_lat IS NULL OR p.validated_lng IS NULL) AND p.is_archived = false) AS events_without_coords,
    COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.location_validation_status = 'pending_validation' AND p.is_archived = false) AS pending_validation_count,
    COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.location_validation_status = 'verified') AS verified_locations_count,
    COUNT(*) FILTER (
      WHERE p.deleted_at IS NULL
        AND (
          p.tanggal::TEXT = p_today_wib
          OR (p.tanggal IS NULL AND p.event_datetime >= p_start_utc AND p.event_datetime < p_end_utc)
        )
    ) AS today_events,
    COUNT(*) FILTER (
      WHERE p.deleted_at IS NULL
        AND p.status = 'completed'
        AND (
          p.tanggal::TEXT = p_today_wib
          OR p.completed_at >= p_start_utc
        )
    ) AS completed_today,
    (SELECT COUNT(*) FROM public.protest_camera_links) AS total_camera_links,
    (
      SELECT l.completed_at
      FROM public.protest_sync_logs l
      WHERE l.status = 'success'
      ORDER BY l.completed_at DESC
      LIMIT 1
    ) AS last_successful_sync,
    COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.status_sumber = 'Belum Berlangsung') AS source_status_scheduled,
    COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.status_sumber = 'Sedang Berlangsung') AS source_status_ongoing,
    COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.status_sumber = 'Selesai') AS source_status_completed,
    COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.status_sumber IS NULL) AS source_status_unspecified
  FROM public.protests p;
$$;
