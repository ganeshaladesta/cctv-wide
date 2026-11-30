-- Migration 016: Add asynchronous Power Automate 202 acceptance & callback tracking columns
-- Additive only. Do not execute against production without explicit review.

ALTER TABLE public.unras_outbound_jobs
  ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS callback_received_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS callback_result TEXT;

COMMENT ON COLUMN public.unras_outbound_jobs.accepted_at IS 'Timestamp when Power Automate returned HTTP 202 Accepted (processing in background)';
COMMENT ON COLUMN public.unras_outbound_jobs.callback_received_at IS 'Timestamp when authenticated outbound callback confirmed final Excel result';
COMMENT ON COLUMN public.unras_outbound_jobs.callback_result IS 'Final result reported by Power Automate callback: success, not_found, conflict, failed';

