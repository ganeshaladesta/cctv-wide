-- ==============================================================================
-- SCC - EAGLE EYES: Migration 018 - Authoritative User Roles & RLS
-- Maps Supabase Auth users (auth.users) to application RBAC roles.
-- Never trust client-provided headers or user_metadata for role authorization.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.user_roles (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'operator', 'viewer')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_roles_role_active
  ON public.user_roles(role, is_active);

-- ------------------------------------------------------------------------------
-- Automatic updated_at trigger
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_user_roles_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_user_roles_updated_at ON public.user_roles;
CREATE TRIGGER trg_user_roles_updated_at
  BEFORE UPDATE ON public.user_roles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_user_roles_updated_at();

-- ------------------------------------------------------------------------------
-- Row Level Security & Privilege Hardening
-- ------------------------------------------------------------------------------
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

-- Prevent any direct writes from PUBLIC, anon, or authenticated roles (defense-in-depth)
REVOKE ALL ON public.user_roles FROM PUBLIC;
REVOKE ALL ON public.user_roles FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.user_roles FROM authenticated;
GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_roles'
      AND policyname = 'user_roles_select_own'
  ) THEN
    CREATE POLICY user_roles_select_own ON public.user_roles
      FOR SELECT TO authenticated
      USING (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_roles'
      AND policyname = 'user_roles_service_role_all'
  ) THEN
    CREATE POLICY user_roles_service_role_all ON public.user_roles
      FOR ALL TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

