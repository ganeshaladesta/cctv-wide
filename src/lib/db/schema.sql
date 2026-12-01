-- SCC - EAGLE EYES — Modular SQLite / Cloudflare D1 Schema
-- Copyright: Developed by Ganesha Ladesta

CREATE TABLE IF NOT EXISTS provinces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    island TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    total_cameras INTEGER NOT NULL DEFAULT 0,
    online_cameras INTEGER NOT NULL DEFAULT 0,
    offline_cameras INTEGER NOT NULL DEFAULT 0,
    city_count INTEGER NOT NULL DEFAULT 0,
    source_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS cities (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    province_id TEXT NOT NULL REFERENCES provinces(id),
    province_name TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    total_cameras INTEGER NOT NULL DEFAULT 0,
    online_cameras INTEGER NOT NULL DEFAULT 0,
    offline_cameras INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_cities_province ON cities(province_id);

CREATE TABLE IF NOT EXISTS sources (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    province_id TEXT NOT NULL REFERENCES provinces(id),
    province_name TEXT NOT NULL,
    city_id TEXT NOT NULL REFERENCES cities(id),
    city_name TEXT NOT NULL,
    official_url TEXT NOT NULL,
    protocol TEXT NOT NULL,
    requires_proxy INTEGER NOT NULL DEFAULT 0,
    total_cameras INTEGER NOT NULL DEFAULT 0,
    online_cameras INTEGER NOT NULL DEFAULT 0,
    offline_cameras INTEGER NOT NULL DEFAULT 0,
    last_verified_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sources_province ON sources(province_id);

CREATE TABLE IF NOT EXISTS cameras (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    province_id TEXT NOT NULL REFERENCES provinces(id),
    province_name TEXT NOT NULL,
    city_id TEXT NOT NULL REFERENCES cities(id),
    city_name TEXT NOT NULL,
    source_id TEXT NOT NULL REFERENCES sources(id),
    source_name TEXT NOT NULL,
    location TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    stream_url TEXT NOT NULL,
    source_url TEXT NOT NULL,
    protocol TEXT NOT NULL CHECK (protocol IN ('HLS', 'MJPEG', 'SNAPSHOT', 'WEBSOCKET', 'MP4', 'EMBED')),
    status TEXT NOT NULL CHECK (status IN ('ONLINE', 'OFFLINE')),
    last_checked_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cameras_province ON cameras(province_id);
CREATE INDEX IF NOT EXISTS idx_cameras_city ON cameras(city_id);
CREATE INDEX IF NOT EXISTS idx_cameras_source ON cameras(source_id);
CREATE INDEX IF NOT EXISTS idx_cameras_status ON cameras(status);
CREATE INDEX IF NOT EXISTS idx_cameras_protocol ON cameras(protocol);
CREATE INDEX IF NOT EXISTS idx_cameras_coords ON cameras(latitude, longitude);

CREATE TABLE IF NOT EXISTS camera_status (
    camera_id TEXT PRIMARY KEY REFERENCES cameras(id),
    status TEXT NOT NULL CHECK (status IN ('ONLINE', 'OFFLINE')),
    http_status INTEGER,
    latency_ms INTEGER,
    error_reason TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS camera_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    camera_id TEXT NOT NULL REFERENCES cameras(id),
    status TEXT NOT NULL,
    http_status INTEGER,
    latency_ms INTEGER,
    checked_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_camera_checks_cam ON camera_checks(camera_id);

CREATE TABLE IF NOT EXISTS source_sync_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id TEXT NOT NULL REFERENCES sources(id),
    discovered_count INTEGER NOT NULL,
    online_count INTEGER NOT NULL,
    status TEXT NOT NULL,
    synced_at TEXT NOT NULL
);

-- =============================================================================
-- UNJUK RASA (PROTEST) MONITORING MODULE (SQLite Local Mirror)
-- =============================================================================

CREATE TABLE IF NOT EXISTS protest_categories (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT,
    color TEXT DEFAULT '#3B82F6',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS protests (
    id TEXT PRIMARY KEY,
    id_kejadian TEXT NOT NULL UNIQUE,
    kode_unras TEXT NOT NULL,
    tanggal TEXT NOT NULL,
    waktu_mulai TEXT,
    waktu_selesai TEXT,
    event_datetime TEXT,
    lokasi TEXT NOT NULL,
    titik_kumpul TEXT,
    sasaran_aksi TEXT,
    isu_tuntutan TEXT NOT NULL,
    estimasi_massa_source INTEGER,
    organisasi_kelompok TEXT,
    korlap_pimpinan TEXT,
    wilayah_hukum TEXT,
    provinsi TEXT,
    kota_kabupaten TEXT,
    keterangan_source TEXT,
    raw_source_payload TEXT DEFAULT '{}',
    status_sumber TEXT,

    -- Operator-Managed Fields
    status TEXT NOT NULL DEFAULT 'scheduled',
    urgency TEXT NOT NULL DEFAULT 'medium',
    category_id TEXT REFERENCES protest_categories(id),
    validated_lat REAL,
    validated_lng REAL,
    has_coordinates INTEGER NOT NULL DEFAULT 0,
    actual_crowd_size INTEGER,
    situation_summary TEXT,
    editorial_draft TEXT,
    editorial_final TEXT,
    is_archived INTEGER NOT NULL DEFAULT 0,
    completed_at TEXT,
    completed_by_id TEXT,
    completed_by_name TEXT,

    -- Geocoding Intelligence & Validation Workflow
    suggested_lat REAL,
    suggested_lng REAL,
    suggested_address TEXT,
    geocoding_provider TEXT,
    geocoding_confidence TEXT,
    location_validation_status TEXT NOT NULL DEFAULT 'unmapped',
    geocoding_alternatives TEXT DEFAULT '[]',
    validated_at TEXT,
    validated_by_id TEXT,
    validated_by_name TEXT,

    -- Excel C:AC Source Fields
    urutan_bulan INTEGER DEFAULT 1,
    tahun INTEGER,
    bulan TEXT,
    kategori_kejadian TEXT DEFAULT 'Unjuk Rasa',
    kp_kpw TEXT DEFAULT 'KPBI',
    regional TEXT DEFAULT 'Kantor Pusat',
    kategori_isu TEXT,
    dampak TEXT DEFAULT 'Tidak Ada',
    keterangan_dampak TEXT,
    nama_pelapor TEXT,
    info_awal TEXT,
    tindak_lanjut TEXT,
    progres_asistensi TEXT,
    realisasi TEXT DEFAULT 'Terealisasi',

    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    last_synced_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_protests_id_kejadian ON protests(id_kejadian);
CREATE INDEX IF NOT EXISTS idx_protests_kode_unras ON protests(kode_unras);
CREATE INDEX IF NOT EXISTS idx_protests_tanggal ON protests(tanggal);
CREATE INDEX IF NOT EXISTS idx_protests_status ON protests(status);
CREATE INDEX IF NOT EXISTS idx_protests_status_sumber ON protests(status_sumber);
CREATE INDEX IF NOT EXISTS idx_protests_urgency ON protests(urgency);
CREATE INDEX IF NOT EXISTS idx_protests_deleted ON protests(deleted_at);
CREATE INDEX IF NOT EXISTS idx_protests_deleted_tanggal ON protests(deleted_at, tanggal);
CREATE INDEX IF NOT EXISTS idx_protests_deleted_archived_status ON protests(deleted_at, is_archived, status);
CREATE INDEX IF NOT EXISTS idx_protests_deleted_status_sumber ON protests(deleted_at, status_sumber);
CREATE INDEX IF NOT EXISTS idx_protests_coords ON protests(validated_lat, validated_lng);

CREATE TABLE IF NOT EXISTS protest_operator_reports (
    id TEXT PRIMARY KEY,
    protest_id TEXT NOT NULL REFERENCES protests(id) ON DELETE CASCADE,
    report_type TEXT NOT NULL,
    author_id TEXT NOT NULL,
    author_name TEXT NOT NULL,
    author_role TEXT NOT NULL DEFAULT 'operator',
    content TEXT NOT NULL,
    crowd_estimate INTEGER,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_protest_reports_protest ON protest_operator_reports(protest_id);

CREATE TABLE IF NOT EXISTS protest_status_history (
    id TEXT PRIMARY KEY,
    protest_id TEXT NOT NULL REFERENCES protests(id) ON DELETE CASCADE,
    from_status TEXT,
    to_status TEXT NOT NULL,
    reason TEXT,
    changed_by_id TEXT NOT NULL,
    changed_by_name TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_protest_history_protest ON protest_status_history(protest_id);

CREATE TABLE IF NOT EXISTS protest_camera_links (
    id TEXT PRIMARY KEY,
    protest_id TEXT NOT NULL REFERENCES protests(id) ON DELETE CASCADE,
    camera_id TEXT NOT NULL,
    camera_name TEXT NOT NULL,
    camera_stream_url TEXT,
    camera_protocol TEXT,
    camera_status TEXT,
    distance_meters REAL NOT NULL DEFAULT 0,
    notes TEXT,
    is_recommended INTEGER NOT NULL DEFAULT 0,
    linked_by_id TEXT NOT NULL,
    linked_by_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (protest_id, camera_id)
);
CREATE INDEX IF NOT EXISTS idx_protest_cameras_protest ON protest_camera_links(protest_id);
CREATE INDEX IF NOT EXISTS idx_protest_cameras_protest_distance ON protest_camera_links(protest_id, distance_meters);

CREATE TABLE IF NOT EXISTS protest_attachments (
    id TEXT PRIMARY KEY,
    protest_id TEXT NOT NULL REFERENCES protests(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL,
    file_url TEXT NOT NULL,
    file_type TEXT NOT NULL,
    file_size_bytes INTEGER NOT NULL DEFAULT 0,
    uploaded_by_id TEXT NOT NULL,
    uploaded_by_name TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS protest_sync_logs (
    id TEXT PRIMARY KEY,
    started_at TEXT NOT NULL,
    completed_at TEXT,
    period_start TEXT,
    period_end TEXT,
    status TEXT NOT NULL,
    triggered_by TEXT NOT NULL,
    triggered_by_user TEXT,
    source_worksheet TEXT NOT NULL DEFAULT 'NEW UNRAS 2022-2026',
    records_received INTEGER NOT NULL DEFAULT 0,
    records_processed INTEGER NOT NULL DEFAULT 0,
    records_created INTEGER NOT NULL DEFAULT 0,
    records_updated INTEGER NOT NULL DEFAULT 0,
    records_skipped INTEGER NOT NULL DEFAULT 0,
    records_failed INTEGER NOT NULL DEFAULT 0,
    error_details TEXT,
    duration_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_protest_sync_logs_started ON protest_sync_logs(started_at);

-- UNRAS Hierarchical Master Data Tables
CREATE TABLE IF NOT EXISTS master_kp_kpw (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    normalized_name TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS master_regional (
    id TEXT PRIMARY KEY,
    kp_kpw_id TEXT NOT NULL REFERENCES master_kp_kpw(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    normalized_name TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (kp_kpw_id, normalized_name)
);
CREATE INDEX IF NOT EXISTS idx_regional_kp_kpw ON master_regional(kp_kpw_id);

CREATE TABLE IF NOT EXISTS master_provinsi (
    id TEXT PRIMARY KEY,
    regional_id TEXT NOT NULL REFERENCES master_regional(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    normalized_name TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (regional_id, normalized_name)
);
CREATE INDEX IF NOT EXISTS idx_provinsi_regional ON master_provinsi(regional_id);

CREATE TABLE IF NOT EXISTS master_lokasi (
    id TEXT PRIMARY KEY,
    provinsi_id TEXT NOT NULL REFERENCES master_provinsi(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    normalized_name TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (provinsi_id, normalized_name)
);
CREATE INDEX IF NOT EXISTS idx_lokasi_provinsi ON master_lokasi(provinsi_id);

CREATE TABLE IF NOT EXISTS master_data_audit_review (
    id TEXT PRIMARY KEY,
    row_number INTEGER,
    source_id_kejadian TEXT,
    raw_kp_kpw TEXT,
    raw_regional TEXT,
    raw_provinsi TEXT,
    raw_lokasi TEXT,
    normalized_kp_kpw TEXT,
    normalized_regional TEXT,
    normalized_provinsi TEXT,
    normalized_lokasi TEXT,
    issues TEXT NOT NULL,
    review_status TEXT NOT NULL DEFAULT 'pending_review',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_review_status ON master_data_audit_review(review_status);





-- Migration 008: Daily Multi-Point Monitoring, Mass Elements, and Crowd Observation History
CREATE TABLE IF NOT EXISTS protest_points (
    id TEXT PRIMARY KEY,
    protest_id TEXT NOT NULL REFERENCES protests(id) ON DELETE CASCADE,
    point_name TEXT NOT NULL,
    location_address TEXT,
    provinsi TEXT,
    kota_kabupaten TEXT,
    regional TEXT,
    latitude REAL,
    longitude REAL,
    status TEXT NOT NULL DEFAULT 'scheduled',
    urgency TEXT NOT NULL DEFAULT 'medium',
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_protest_points_protest_id ON protest_points(protest_id);
CREATE INDEX IF NOT EXISTS idx_protest_points_status ON protest_points(status);
CREATE INDEX IF NOT EXISTS idx_protest_points_coords ON protest_points(latitude, longitude);

CREATE TABLE IF NOT EXISTS protest_elements (
    id TEXT PRIMARY KEY,
    point_id TEXT NOT NULL REFERENCES protest_points(id) ON DELETE CASCADE,
    protest_id TEXT NOT NULL REFERENCES protests(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    leader_name TEXT,
    demand_summary TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_protest_elements_point_id ON protest_elements(point_id);
CREATE INDEX IF NOT EXISTS idx_protest_elements_protest_id ON protest_elements(protest_id);

CREATE TABLE IF NOT EXISTS protest_crowd_observations (
    id TEXT PRIMARY KEY,
    point_id TEXT NOT NULL REFERENCES protest_points(id) ON DELETE CASCADE,
    element_id TEXT REFERENCES protest_elements(id) ON DELETE SET NULL,
    element_name TEXT NOT NULL,
    crowd_estimate INTEGER NOT NULL,
    observation_timestamp TEXT NOT NULL,
    observer_source TEXT,
    verification_status TEXT NOT NULL DEFAULT 'unverified',
    notes TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_crowd_obs_point_id ON protest_crowd_observations(point_id);
CREATE INDEX IF NOT EXISTS idx_crowd_obs_element_id ON protest_crowd_observations(element_id);
CREATE INDEX IF NOT EXISTS idx_crowd_obs_timestamp ON protest_crowd_observations(observation_timestamp);


-- Migration 009: Bank Indonesia Offices Master Data
CREATE TABLE IF NOT EXISTS bi_offices (
    id TEXT PRIMARY KEY,
    office_id TEXT UNIQUE NOT NULL,
    office_name TEXT NOT NULL,
    short_name TEXT NOT NULL,
    office_type TEXT NOT NULL,
    regional TEXT NOT NULL,
    island_group TEXT NOT NULL,
    latitude REAL,
    longitude REAL,
    address TEXT NOT NULL,
    postal_code TEXT,
    phone TEXT,
    fax TEXT,
    administrative_code TEXT,
    source TEXT NOT NULL DEFAULT 'koordinat (1).csv',
    validation_status TEXT NOT NULL DEFAULT 'verified',
    validation_reason TEXT,
    raw_coordinates_text TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bi_offices_type ON bi_offices(office_type);
CREATE INDEX IF NOT EXISTS idx_bi_offices_regional ON bi_offices(regional);
CREATE INDEX IF NOT EXISTS idx_bi_offices_coords ON bi_offices(latitude, longitude);
CREATE INDEX IF NOT EXISTS idx_bi_offices_validation ON bi_offices(validation_status);

-- Migration 010: Persistent Incident Identity Registry & Ambiguous Review Queue
CREATE TABLE IF NOT EXISTS unras_identity_registry (
    id TEXT PRIMARY KEY,
    canonical_id TEXT NOT NULL,
    identity_type TEXT NOT NULL,
    identity_key TEXT NOT NULL UNIQUE,
    event_date TEXT NOT NULL,
    confidence TEXT NOT NULL DEFAULT 'confirmed',
    metadata TEXT DEFAULT '{}',
    created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_unras_identity_key ON unras_identity_registry(identity_key);
CREATE INDEX IF NOT EXISTS idx_unras_identity_canonical ON unras_identity_registry(canonical_id);
CREATE INDEX IF NOT EXISTS idx_unras_identity_date ON unras_identity_registry(event_date);

CREATE TABLE IF NOT EXISTS unras_review_queue (
    id TEXT PRIMARY KEY,
    source_row_hash TEXT NOT NULL,
    tanggal TEXT NOT NULL,
    waktu TEXT,
    lokasi TEXT NOT NULL,
    organisasi_kelompok TEXT,
    isu_tuntutan TEXT NOT NULL,
    raw_payload TEXT DEFAULT '{}',
    ambiguity_reason TEXT NOT NULL,
    matched_canonical_id TEXT,
    similarity_score REAL,
    status TEXT NOT NULL DEFAULT 'pending_review',
    created_at TEXT NOT NULL,
    reviewed_at TEXT,
    reviewed_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_unras_review_queue_date ON unras_review_queue(tanggal);
CREATE INDEX IF NOT EXISTS idx_unras_review_queue_status ON unras_review_queue(status);

-- ==============================================================================
-- Analytics & Infographics CSV Import Tables (Isolated from operational protests)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS analytics_imports (
    id TEXT PRIMARY KEY,
    dataset_type TEXT NOT NULL CHECK (dataset_type IN ('alliance', 'issue')),
    file_name TEXT NOT NULL,
    file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes >= 0),
    encoding_detected TEXT NOT NULL,
    file_sha256 TEXT NOT NULL,
    row_count INTEGER NOT NULL CHECK (row_count >= 0),
    unique_id_unras_count INTEGER NOT NULL CHECK (unique_id_unras_count >= 0),
    validation_summary TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'staged' CHECK (status IN ('staged', 'published', 'failed', 'expired', 'archived')),
    expires_at TEXT NOT NULL,
    uploaded_by_id TEXT NOT NULL,
    uploaded_by_name TEXT NOT NULL,
    uploaded_by_role TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_analytics_imports_type_created ON analytics_imports(dataset_type, created_at);
CREATE INDEX IF NOT EXISTS idx_analytics_imports_status_expires ON analytics_imports(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_analytics_imports_sha256 ON analytics_imports(file_sha256);

CREATE TABLE IF NOT EXISTS analytics_alliance_records (
    id TEXT PRIMARY KEY,
    import_id TEXT NOT NULL REFERENCES analytics_imports(id) ON DELETE CASCADE,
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
    tanggal_kejadian TEXT,
    tanggal_raw TEXT,
    realisasi TEXT,
    tujuan TEXT,
    raw_row TEXT NOT NULL DEFAULT '{}',
    UNIQUE (import_id, row_number)
);

CREATE INDEX IF NOT EXISTS idx_analytics_alliance_import_id_unras ON analytics_alliance_records(import_id, id_unras);
CREATE INDEX IF NOT EXISTS idx_analytics_alliance_import_tahun_tgl ON analytics_alliance_records(import_id, tahun, tanggal_kejadian);
CREATE INDEX IF NOT EXISTS idx_analytics_alliance_import_realisasi ON analytics_alliance_records(import_id, realisasi);
CREATE INDEX IF NOT EXISTS idx_analytics_alliance_import_reg_prov ON analytics_alliance_records(import_id, regional, provinsi);

CREATE TABLE IF NOT EXISTS analytics_issue_records (
    id TEXT PRIMARY KEY,
    import_id TEXT NOT NULL REFERENCES analytics_imports(id) ON DELETE CASCADE,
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
    tanggal_kejadian TEXT,
    tanggal_raw TEXT,
    realisasi TEXT,
    tujuan TEXT,
    kategori_aliansi TEXT,
    raw_row TEXT NOT NULL DEFAULT '{}',
    UNIQUE (import_id, row_number)
);

CREATE INDEX IF NOT EXISTS idx_analytics_issue_import_id_unras ON analytics_issue_records(import_id, id_unras);
CREATE INDEX IF NOT EXISTS idx_analytics_issue_import_kategori ON analytics_issue_records(import_id, kategori_isu);
CREATE INDEX IF NOT EXISTS idx_analytics_issue_import_tahun_tgl ON analytics_issue_records(import_id, tahun, tanggal_kejadian);
CREATE INDEX IF NOT EXISTS idx_analytics_issue_import_realisasi ON analytics_issue_records(import_id, realisasi);

CREATE TABLE IF NOT EXISTS analytics_publications (
    id TEXT PRIMARY KEY,
    version_number INTEGER NOT NULL UNIQUE,
    alliance_import_id TEXT NOT NULL REFERENCES analytics_imports(id) ON DELETE RESTRICT,
    issue_import_id TEXT NOT NULL REFERENCES analytics_imports(id) ON DELETE RESTRICT,
    is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
    summary_metrics TEXT NOT NULL DEFAULT '{}',
    validation_warnings TEXT NOT NULL DEFAULT '[]',
    published_by_id TEXT NOT NULL,
    published_by_name TEXT NOT NULL,
    published_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_analytics_publications_single_active
    ON analytics_publications(is_active)
    WHERE is_active = 1;
CREATE INDEX IF NOT EXISTS idx_analytics_publications_published_at ON analytics_publications(published_at);

-- ------------------------------------------------------------------------------
-- Authoritative User Roles (Safe Local Test Mode parity for Migration 018)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_roles (
    user_id TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('admin', 'operator', 'viewer')),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_user_roles_role_active
    ON user_roles(role, is_active);
