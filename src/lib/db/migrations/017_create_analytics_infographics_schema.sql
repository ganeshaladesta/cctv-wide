-- ==============================================================================
-- SCC - EAGLE EYES: Migration 017 - Analytics & Infographics CSV Import Schema
-- Tables:
--   1. public.analytics_imports
--   2. public.analytics_alliance_records
--   3. public.analytics_issue_records
--   4. public.analytics_publications
-- RPCs:
--   - public.publish_analytics_version_atomic
--   - public.activate_analytics_publication_atomic
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Staging & Import Audit Table
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.analytics_imports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_type TEXT NOT NULL CHECK (dataset_type IN ('alliance', 'issue')),
  file_name TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes >= 0),
  encoding_detected TEXT NOT NULL,
  file_sha256 TEXT NOT NULL,
  row_count INTEGER NOT NULL CHECK (row_count >= 0),
  unique_id_unras_count INTEGER NOT NULL CHECK (unique_id_unras_count >= 0),
  validation_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'staged' CHECK (status IN ('staged', 'published', 'failed', 'expired', 'archived')),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
  uploaded_by_id UUID NOT NULL,
  uploaded_by_name TEXT NOT NULL,
  uploaded_by_role TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_analytics_imports_type_created
  ON public.analytics_imports (dataset_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_analytics_imports_status_expires
  ON public.analytics_imports (status, expires_at);
CREATE INDEX IF NOT EXISTS idx_analytics_imports_sha256
  ON public.analytics_imports (file_sha256);

-- ------------------------------------------------------------------------------
-- 2. Alliance CSV Records (aliansi.csv)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.analytics_alliance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id UUID NOT NULL REFERENCES public.analytics_imports(id) ON DELETE CASCADE,
  row_number INTEGER NOT NULL CHECK (row_number > 0),
  id_unras TEXT NOT NULL,
  kategori_aliansi TEXT,
  isu_yang_diangkat TEXT,
  tuntutan TEXT,
  jumlah_massa INTEGER,
  lokasi_unras_v2 TEXT,
  tahun INTEGER,
  urutan_bulan INTEGER,
  bulan TEXT,
  kategori_kejadian TEXT,
  kp_kpw TEXT,
  regional TEXT,
  provinsi TEXT,
  lokasi TEXT,
  tanggal_kejadian DATE,
  tanggal_raw TEXT,
  realisasi TEXT,
  tujuan TEXT,
  raw_row JSONB NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT uq_analytics_alliance_import_row UNIQUE (import_id, row_number)
);

CREATE INDEX IF NOT EXISTS idx_analytics_alliance_import_id_unras
  ON public.analytics_alliance_records (import_id, id_unras);
CREATE INDEX IF NOT EXISTS idx_analytics_alliance_import_tahun_tgl
  ON public.analytics_alliance_records (import_id, tahun, tanggal_kejadian);
CREATE INDEX IF NOT EXISTS idx_analytics_alliance_import_realisasi
  ON public.analytics_alliance_records (import_id, realisasi);
CREATE INDEX IF NOT EXISTS idx_analytics_alliance_import_reg_prov
  ON public.analytics_alliance_records (import_id, regional, provinsi);

-- ------------------------------------------------------------------------------
-- 3. Issue Detail CSV Records (isu.csv)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.analytics_issue_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id UUID NOT NULL REFERENCES public.analytics_imports(id) ON DELETE CASCADE,
  row_number INTEGER NOT NULL CHECK (row_number > 0),
  id_detail_isu TEXT,
  id_unras TEXT NOT NULL,
  urutan_tuntutan INTEGER,
  butir_tuntutan TEXT,
  kategori_isu TEXT,
  urutan_bulan INTEGER,
  bulan TEXT,
  tahun INTEGER,
  kp_kpw TEXT,
  regional TEXT,
  provinsi TEXT,
  lokasi TEXT,
  tanggal_kejadian DATE,
  tanggal_raw TEXT,
  realisasi TEXT,
  tujuan TEXT,
  kategori_aliansi TEXT,
  raw_row JSONB NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT uq_analytics_issue_import_row UNIQUE (import_id, row_number)
);

CREATE INDEX IF NOT EXISTS idx_analytics_issue_import_id_unras
  ON public.analytics_issue_records (import_id, id_unras);
CREATE INDEX IF NOT EXISTS idx_analytics_issue_import_kategori
  ON public.analytics_issue_records (import_id, kategori_isu);
CREATE INDEX IF NOT EXISTS idx_analytics_issue_import_tahun_tgl
  ON public.analytics_issue_records (import_id, tahun, tanggal_kejadian);
CREATE INDEX IF NOT EXISTS idx_analytics_issue_import_realisasi
  ON public.analytics_issue_records (import_id, realisasi);

-- ------------------------------------------------------------------------------
-- 4. Versioned Analytics Publications
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.analytics_publications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_number INTEGER NOT NULL UNIQUE,
  alliance_import_id UUID NOT NULL REFERENCES public.analytics_imports(id) ON DELETE RESTRICT,
  issue_import_id UUID NOT NULL REFERENCES public.analytics_imports(id) ON DELETE RESTRICT,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  summary_metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  validation_warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  published_by_id UUID NOT NULL,
  published_by_name TEXT NOT NULL,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Guarantees at most ONE active publication at any point in time
CREATE UNIQUE INDEX IF NOT EXISTS idx_analytics_publications_single_active
  ON public.analytics_publications (is_active)
  WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_analytics_publications_published_at
  ON public.analytics_publications (published_at DESC);

-- ------------------------------------------------------------------------------
-- 5. Row Level Security (Service Role / Server-Only Access)
-- ------------------------------------------------------------------------------
ALTER TABLE public.analytics_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_alliance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_issue_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_publications ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'analytics_imports' AND policyname = 'analytics_imports_service_role'
  ) THEN
    CREATE POLICY analytics_imports_service_role ON public.analytics_imports
      FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'analytics_alliance_records' AND policyname = 'analytics_alliance_records_service_role'
  ) THEN
    CREATE POLICY analytics_alliance_records_service_role ON public.analytics_alliance_records
      FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'analytics_issue_records' AND policyname = 'analytics_issue_records_service_role'
  ) THEN
    CREATE POLICY analytics_issue_records_service_role ON public.analytics_issue_records
      FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'analytics_publications' AND policyname = 'analytics_publications_service_role'
  ) THEN
    CREATE POLICY analytics_publications_service_role ON public.analytics_publications
      FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 6. Atomic Publication & Historical Rollback RPCs (Advisory-Locked)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.publish_analytics_version_atomic(
  p_alliance_import_id UUID,
  p_issue_import_id UUID,
  p_published_by_id UUID,
  p_published_by_name TEXT,
  p_summary_metrics JSONB DEFAULT '{}'::jsonb,
  p_validation_warnings JSONB DEFAULT '[]'::jsonb
)
RETURNS public.analytics_publications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_alliance public.analytics_imports%ROWTYPE;
  v_issue public.analytics_imports%ROWTYPE;
  v_next_version INTEGER;
  v_pub public.analytics_publications%ROWTYPE;
BEGIN
  -- Serialize concurrent publish & rollback operations
  PERFORM pg_advisory_xact_lock(hashtext('analytics_publications_lock'));

  SELECT * INTO v_alliance
  FROM public.analytics_imports
  WHERE id = p_alliance_import_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Alliance import % tidak ditemukan.', p_alliance_import_id;
  END IF;

  IF v_alliance.dataset_type <> 'alliance' OR v_alliance.status <> 'staged' OR v_alliance.expires_at <= NOW() OR v_alliance.row_count <= 0 THEN
    RAISE EXCEPTION 'Alliance import % tidak valid untuk publikasi (status=%, rows=%).', p_alliance_import_id, v_alliance.status, v_alliance.row_count;
  END IF;

  SELECT * INTO v_issue
  FROM public.analytics_imports
  WHERE id = p_issue_import_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Issue import % tidak ditemukan.', p_issue_import_id;
  END IF;

  IF v_issue.dataset_type <> 'issue' OR v_issue.status <> 'staged' OR v_issue.expires_at <= NOW() OR v_issue.row_count <= 0 THEN
    RAISE EXCEPTION 'Issue import % tidak valid untuk publikasi (status=%, rows=%).', p_issue_import_id, v_issue.status, v_issue.row_count;
  END IF;

  SELECT COALESCE(MAX(version_number), 0) + 1
  INTO v_next_version
  FROM public.analytics_publications;

  UPDATE public.analytics_publications
  SET is_active = FALSE
  WHERE is_active = TRUE;

  INSERT INTO public.analytics_publications (
    version_number,
    alliance_import_id,
    issue_import_id,
    is_active,
    summary_metrics,
    validation_warnings,
    published_by_id,
    published_by_name
  ) VALUES (
    v_next_version,
    p_alliance_import_id,
    p_issue_import_id,
    TRUE,
    COALESCE(p_summary_metrics, '{}'::jsonb),
    COALESCE(p_validation_warnings, '[]'::jsonb),
    p_published_by_id,
    p_published_by_name
  )
  RETURNING * INTO v_pub;

  UPDATE public.analytics_imports
  SET status = 'published'
  WHERE id IN (p_alliance_import_id, p_issue_import_id);

  RETURN v_pub;
END;
$$;

CREATE OR REPLACE FUNCTION public.activate_analytics_publication_atomic(
  p_publication_id UUID
)
RETURNS public.analytics_publications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_target public.analytics_publications%ROWTYPE;
BEGIN
  -- Share the exact same advisory lock with publish_analytics_version_atomic
  PERFORM pg_advisory_xact_lock(hashtext('analytics_publications_lock'));

  SELECT * INTO v_target
  FROM public.analytics_publications
  WHERE id = p_publication_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Publication % tidak ditemukan.', p_publication_id;
  END IF;

  UPDATE public.analytics_publications
  SET is_active = FALSE
  WHERE is_active = TRUE AND id <> p_publication_id;

  UPDATE public.analytics_publications
  SET is_active = TRUE
  WHERE id = p_publication_id
  RETURNING * INTO v_target;

  RETURN v_target;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_analytics_version_atomic(UUID, UUID, UUID, TEXT, JSONB, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.activate_analytics_publication_atomic(UUID) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.publish_analytics_version_atomic(UUID, UUID, UUID, TEXT, JSONB, JSONB) FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.activate_analytics_publication_atomic(UUID) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.publish_analytics_version_atomic(UUID, UUID, UUID, TEXT, JSONB, JSONB) FROM authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION public.activate_analytics_publication_atomic(UUID) FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.publish_analytics_version_atomic(UUID, UUID, UUID, TEXT, JSONB, JSONB) TO service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.activate_analytics_publication_atomic(UUID) TO service_role';
  END IF;
END $$;

