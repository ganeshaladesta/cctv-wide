-- Migration 015: Additive composite indexes for high-frequency UNRAS dashboard, daily-situation, and camera-link queries.
-- Additive only. Does not drop existing indexes. Do not execute against production without explicit review.

CREATE INDEX IF NOT EXISTS idx_protests_deleted_tanggal
  ON public.protests(deleted_at, tanggal);

CREATE INDEX IF NOT EXISTS idx_protests_deleted_archived_status
  ON public.protests(deleted_at, is_archived, status);

CREATE INDEX IF NOT EXISTS idx_protests_deleted_status_sumber
  ON public.protests(deleted_at, status_sumber);

CREATE INDEX IF NOT EXISTS idx_protest_cameras_protest_distance
  ON public.protest_camera_links(protest_id, distance_meters);
