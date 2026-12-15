/**
 * SCC - EAGLE EYES — Unjuk Rasa (Protest) Monitoring Data Store
 * Copyright: Developed by Ganesha Ladesta
 *
 * Implements high-performance dual-mode persistence:
 * 1. Supabase (PostgreSQL) when credentials are provided in environment
 * 2. SQLite (node:sqlite) / In-Memory state fallback when Supabase is not configured
 *
 * Features:
 * - Strict separation of Excel source fields and operator fields
 * - Idempotent batch upserting (never overwrites operator notes)
 * - Complete audit history of status transitions
 * - Spatial distance calculation to 23,356 CCTV catalog
 * - Soft delete enforcement
 */

import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  ProtestEvent,
  ProtestStatus,
  ProtestUrgency,
  ProtestFilterParams,
  ProtestStats,
  ProtestOperatorReport,
  ProtestStatusHistory,
  ProtestCameraLink,
  ProtestSyncLog,
  UserProfile,
  ProtestPoint,
  ProtestElement,
  ProtestCrowdObservation,
  DailyUnrasSituationOverview,
  IdentityRegistryEntry,
  ReviewQueueItem,
  SourceStatusCategory,
  UnrasOutboundJob
} from "@/lib/types/protests";
import {
  generateExactFingerprint,
  generateSemanticFingerprint,
  generateSourceKey,
  ExistingProtestComparisonItem
} from "./unras-identity-registry";
import { getDataStore } from "@/lib/data-store";
import { Camera } from "@/lib/types";
import {
  isSupabaseConfigured,
  queryProtestsFromSupabase,
  getProtestByIdFromSupabase,
  getProtestSyncMetadataFromSupabase,
  ProtestSyncMetadata,
  createProtestInSupabase,
  updateProtestInSupabase,
  updateStatusInSupabase,
  fetchReportsFromSupabase,
  addReportInSupabase,
  fetchCameraLinksFromSupabase,
  linkCameraInSupabase,
  unlinkCameraInSupabase,
  fetchStatusHistoryFromSupabase,
  fetchStatsFromSupabase,
  fetchDailySituationOverviewFromSupabase,
  fetchSyncLogsFromSupabase,
  fetchSyncLogByIdFromSupabase,
  createSyncLogInSupabase,
  updateSyncLogInSupabase,
  upsertExcelBatchInSupabase,
  updateProtestSourceStatusInSupabase,
  fetchIdentityKeysFromSupabase,
  fetchProtestsByDateFromSupabase,
  registerIdentityEntriesInSupabase
} from "./supabase-protest-service";
import {
  compareProtestsByUnrasIdDesc,
  deriveTahunBulan,
  deriveEventTimestamps,
  generateIdKejadian,
  generateKodeUnras,
  normalizeProtestStatus,
  mapSourceStatusToProtestStatus
} from "./unras-helpers";

// Haversine distance in meters
export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371e3; // Earth radius in meters
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(R * c);
}

// Initial default seed protest events across key Indonesian locations
const SEED_PROTESTS: Array<Omit<ProtestEvent, "id"> & { id?: string }> = [
  {
    id: "evt-001-dki-dpr",
    id_kejadian: "UNRAS-2026-JKT-001",
    kode_unras: "KODE-001-DPR",
    tanggal: "2026-11-14",
    waktu_mulai: "09:00:00",
    waktu_selesai: "16:00:00",
    event_datetime: "2026-11-14T09:00:00+07:00",
    lokasi: "Gedung DPR/MPR RI, Jl. Gatot Subroto No.1",
    titik_kumpul: "Depan TVRI & Pintu Utama GBK Senayan",
    sasaran_aksi: "Gedung DPR/MPR RI & Gerbang Tol Senayan",
    isu_tuntutan: "Tuntutan Evaluasi Upah Minimum Provinsi (UMP) dan Kebijakan Ketenagakerjaan",
    estimasi_massa_source: 1500,
    organisasi_kelompok: "Konfederasi Serikat Pekerja Seluruh Indonesia (KSPSI) & Elemen Buruh",
    korlap_pimpinan: "Bambang Sudrajat (Koordinator Lapangan)",
    wilayah_hukum: "Polda Metro Jaya / Polres Metro Jakarta Pusat",
    provinsi: "DKI Jakarta",
    kota_kabupaten: "Jakarta Pusat",
    keterangan_source: "Aksi damai penyampaian aspirasi perihal UMP 2027",
    status: "scheduled",
    urgency: "high",
    category_id: null,
    category_name: "Ketenagakerjaan & Buruh",
    validated_lat: -6.2104,
    validated_lng: 106.8001,
    has_coordinates: true,
    actual_crowd_size: null,
    situation_summary: "Kordinasi dengan Polres Metro Jakpus sedang berlangsung. Titik kumpul di depan TVRI.",
    editorial_draft: null,
    editorial_final: null,
    is_archived: false,
    completed_at: null,
    completed_by_id: null,
    completed_by_name: null,
    created_at: "2026-11-10T08:00:00.000Z",
    updated_at: "2026-11-10T08:00:00.000Z",
    deleted_at: null,
    last_synced_at: "2026-11-12T05:00:00.000Z"
  },
  {
    id: "evt-002-dki-kpu",
    id_kejadian: "UNRAS-2026-JKT-002",
    kode_unras: "KODE-002-KPU",
    tanggal: "2026-11-13",
    waktu_mulai: "13:30:00",
    waktu_selesai: "18:00:00",
    event_datetime: "2026-11-13T13:30:00+07:00",
    lokasi: "Kantor KPU RI, Jl. Imam Bonjol No.29, Menteng",
    titik_kumpul: "Taman Suropati & Bunderan HI",
    sasaran_aksi: "Kantor KPU RI",
    isu_tuntutan: "Penyampaian aspirasi transparansi regulasi dan data publik",
    estimasi_massa_source: 350,
    organisasi_kelompok: "Aliansi Mahasiswa Peduli Demokrasi",
    korlap_pimpinan: "Rizky Firmansyah",
    wilayah_hukum: "Polda Metro Jaya / Polres Metro Jakarta Pusat",
    provinsi: "DKI Jakarta",
    kota_kabupaten: "Jakarta Pusat",
    keterangan_source: "Rencana massa berkumpul di Taman Suropati jam 13.00",
    status: "ongoing",
    urgency: "medium",
    category_id: null,
    category_name: "Mahasiswa & Pemuda",
    validated_lat: -6.1994,
    validated_lng: 106.8326,
    has_coordinates: true,
    actual_crowd_size: 400,
    situation_summary: "Massa terpantau bergerak dari Taman Suropati menuju gerbang KPU RI. Situasi lalu lintas padat lancar.",
    editorial_draft: "Jakarta, 13 November 2026 — Sekitar 400 massa dari Aliansi Mahasiswa berkumpul di depan Kantor KPU RI Jl. Imam Bonjol...",
    editorial_final: null,
    is_archived: false,
    completed_at: null,
    completed_by_id: null,
    completed_by_name: null,
    created_at: "2026-11-11T09:00:00.000Z",
    updated_at: "2026-11-13T06:30:00.000Z",
    deleted_at: null,
    last_synced_at: "2026-11-13T05:00:00.000Z"
  },
  {
    id: "evt-003-bdg-gedungsate",
    id_kejadian: "UNRAS-2026-JBR-001",
    kode_unras: "KODE-003-GSATE",
    tanggal: "2026-11-13",
    waktu_mulai: "10:00:00",
    waktu_selesai: "15:00:00",
    event_datetime: "2026-11-13T10:00:00+07:00",
    lokasi: "Gedung Sate Bandung, Jl. Diponegoro No.22",
    titik_kumpul: "Lapangan Gasibu",
    sasaran_aksi: "Kantor Gubernur Jawa Barat (Gedung Sate)",
    isu_tuntutan: "Penolakan alih fungsi lahan lindung dan tuntutan konservasi DAS Citarum",
    estimasi_massa_source: 800,
    organisasi_kelompok: "Koalisi Masyarakat Peduli Lingkungan Jawa Barat",
    korlap_pimpinan: "Asep Sunandar",
    wilayah_hukum: "Polda Jabar / Polrestabes Bandung",
    provinsi: "Jawa Barat",
    kota_kabupaten: "Bandung",
    keterangan_source: "Aksi long march dari Gasibu ke Gerbang Gedung Sate",
    status: "monitoring",
    urgency: "medium",
    category_id: null,
    category_name: "Agraria & Lingkungan",
    validated_lat: -6.9025,
    validated_lng: 107.6186,
    has_coordinates: true,
    actual_crowd_size: 750,
    situation_summary: "Massa tertib menggelar orasi dan teatrikal di depan gerbang utama Gedung Sate. Pengalihan arus lalu lintas oleh Dishub Kota Bandung.",
    editorial_draft: null,
    editorial_final: null,
    is_archived: false,
    completed_at: null,
    completed_by_id: null,
    completed_by_name: null,
    created_at: "2026-11-09T08:00:00.000Z",
    updated_at: "2026-11-13T04:15:00.000Z",
    deleted_at: null,
    last_synced_at: "2026-11-13T05:00:00.000Z"
  },
  {
    id: "evt-004-sby-grahadi",
    id_kejadian: "UNRAS-2026-JTM-001",
    kode_unras: "KODE-004-GRAHADI",
    tanggal: "2026-11-12",
    waktu_mulai: "08:30:00",
    waktu_selesai: "14:00:00",
    event_datetime: "2026-11-12T08:30:00+07:00",
    lokasi: "Gedung Negara Grahadi, Jl. Gubernur Suryo No.7",
    titik_kumpul: "Taman Apsari Surabaya",
    sasaran_aksi: "Gedung Negara Grahadi Surabaya",
    isu_tuntutan: "Aspirasi nelayan pesisir perihal zona tangkap dan subsidi bahan bakar",
    estimasi_massa_source: 500,
    organisasi_kelompok: "Serikat Nelayan Tradisional Pantura",
    korlap_pimpinan: "H. Sukirno",
    wilayah_hukum: "Polda Jatim / Polrestabes Surabaya",
    provinsi: "Jawa Timur",
    kota_kabupaten: "Surabaya",
    keterangan_source: "Perwakilan aksi diterima audiensi oleh Sekda Prov Jatim",
    status: "completed",
    urgency: "low",
    category_id: null,
    category_name: "Masyarakat & Warga",
    validated_lat: -7.2618,
    validated_lng: 112.7441,
    has_coordinates: true,
    actual_crowd_size: 450,
    situation_summary: "Aksi selesai dengan damai setelah audiensi diterima pukul 13.00. Massa membubarkan diri dengan tertib.",
    editorial_draft: null,
    editorial_final: "Surabaya, 12 November 2026 — Rangkaian aksi unjuk rasa Serikat Nelayan Tradisional di Gedung Grahadi berlangsung kondusif dan berakhir aman.",
    is_archived: true,
    completed_at: "2026-11-12T14:30:00.000Z",
    completed_by_id: "usr-operator-001",
    completed_by_name: "Operator Lapangan SCC",
    created_at: "2026-11-08T08:00:00.000Z",
    updated_at: "2026-11-12T14:30:00.000Z",
    deleted_at: null,
    last_synced_at: "2026-11-12T05:00:00.000Z"
  },
  {
    id: "evt-005-unmapped-semarang",
    id_kejadian: "UNRAS-2026-JTG-001",
    kode_unras: "KODE-005-SMG",
    tanggal: "2026-11-15",
    waktu_mulai: "10:00:00",
    waktu_selesai: "15:00:00",
    event_datetime: "2026-11-15T10:00:00+07:00",
    lokasi: "Kantor Disnakertrans Jawa Tengah, Semarang",
    titik_kumpul: null,
    sasaran_aksi: "Kantor Disnakertrans",
    isu_tuntutan: "Pengawasan keselamatan kerja K3 kawasan industri",
    estimasi_massa_source: 200,
    organisasi_kelompok: "Aliansi Pekerja Industri Jawa Tengah",
    korlap_pimpinan: "Suryono",
    wilayah_hukum: "Polda Jateng / Polrestabes Semarang",
    provinsi: "Jawa Tengah",
    kota_kabupaten: "Semarang",
    keterangan_source: "Data masuk via laporan intelijen daerah, koordinat GPS menunggu validasi",
    status: "scheduled",
    urgency: "low",
    category_id: null,
    category_name: "Ketenagakerjaan & Buruh",
    validated_lat: null,
    validated_lng: null,
    has_coordinates: false,
    actual_crowd_size: null,
    situation_summary: "Menunggu validasi titik koordinat GPS pasti oleh petugas monitor wilayah.",
    editorial_draft: null,
    editorial_final: null,
    is_archived: false,
    completed_at: null,
    completed_by_id: null,
    completed_by_name: null,
    created_at: "2026-11-11T10:00:00.000Z",
    updated_at: "2026-11-11T10:00:00.000Z",
    deleted_at: null,
    last_synced_at: "2026-11-12T05:00:00.000Z"
  }
];

class ProtestDataStore {
  private db: DatabaseSync | null = null;
  private dbInitialized = false;
  private memoryEvents = new Map<string, ProtestEvent>();
  private memoryReports = new Map<string, ProtestOperatorReport[]>();
  private memoryHistory = new Map<string, ProtestStatusHistory[]>();
  private memoryLinks = new Map<string, ProtestCameraLink[]>();
  private memoryPoints = new Map<string, ProtestPoint>();
  private memoryElements = new Map<string, ProtestElement>();
  private memoryObservations = new Map<string, ProtestCrowdObservation>();
  private memorySyncLogs: ProtestSyncLog[] = [];
  private memoryIdentityRegistry = new Map<string, IdentityRegistryEntry>();
  private memoryReviewQueue = new Map<string, ReviewQueueItem>();
  private customDbPath: string | null = null;

  constructor() {
    // Lazy SQLite initialization: do not open pantau-nusantara.sqlite during module evaluation
  }

  public isDbInitialized(): boolean {
    return this.dbInitialized;
  }

  /**
   * Test-only isolation: redirects SQLite to a temporary file before lazy init().
   */
  public setTestDatabasePath(dbPath: string): void {
    if (this.dbInitialized) {
      if (this.customDbPath === dbPath) return;
      throw new Error("Cannot switch SQLite database path after ProtestDataStore has been initialized.");
    }
    this.customDbPath = dbPath;
  }

  public getDatabasePathForTest(): string {
    return this.customDbPath || path.join(process.cwd(), "data", "pantau-nusantara.sqlite");
  }

  public closeForTest(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {}
      this.db = null;
      this.dbInitialized = false;
    }
  }

  private init() {
    if (this.dbInitialized) return;
    const dbPath = this.customDbPath || path.join(process.cwd(), "data", "pantau-nusantara.sqlite");
    const dbDir = path.dirname(dbPath);
    const schemaPath = path.join(process.cwd(), "src", "lib", "db", "schema.sql");

    try {
      if (!fs.existsSync(dbDir)) {
        fs.mkdirSync(dbDir, { recursive: true });
      }

      this.db = new DatabaseSync(dbPath);
      this.db.exec("PRAGMA journal_mode = WAL;");
      this.db.exec("PRAGMA synchronous = NORMAL;");

      if (fs.existsSync(schemaPath)) {
        const schemaSql = fs.readFileSync(schemaPath, "utf8");
        try {
          this.db.exec(schemaSql);
        } catch {
          // If bulk exec fails (e.g. index referencing not yet migrated column), execute per-statement
          const statements = schemaSql.split(";").map((s) => s.trim()).filter(Boolean);
          for (const stmt of statements) {
            try {
              this.db.exec(stmt + ";");
            } catch {
              // Ignore individual statement failure so remaining tables are created
            }
          }
        }
      }

      // Self-healing migration for SQLite columns
      try {
        const auditCols = (this.db.prepare("PRAGMA table_info(master_data_audit_review)").all() as Array<{ name: string }>).map((c) => c.name);
        if (auditCols.length > 0 && !auditCols.includes("review_status")) {
          this.db.exec("ALTER TABLE master_data_audit_review ADD COLUMN review_status TEXT NOT NULL DEFAULT 'pending_review';");
          this.db.exec("CREATE INDEX IF NOT EXISTS idx_audit_review_status ON master_data_audit_review(review_status);");
        }
      } catch {}
      const syncCols = (this.db.prepare("PRAGMA table_info(protest_sync_logs)").all() as Array<{ name: string }>).map((c) => c.name);
      if (!syncCols.includes("period_start")) {
        this.db.exec("ALTER TABLE protest_sync_logs ADD COLUMN period_start TEXT;");
      }
      if (!syncCols.includes("period_end")) {
        this.db.exec("ALTER TABLE protest_sync_logs ADD COLUMN period_end TEXT;");
      }
      if (!syncCols.includes("records_received")) {
        this.db.exec("ALTER TABLE protest_sync_logs ADD COLUMN records_received INTEGER DEFAULT 0;");
      }
      if (!syncCols.includes("records_failed")) {
        this.db.exec("ALTER TABLE protest_sync_logs ADD COLUMN records_failed INTEGER DEFAULT 0;");
      }

      const protestCols = (this.db.prepare("PRAGMA table_info(protests)").all() as Array<{ name: string }>).map((c) => c.name);
      if (!protestCols.includes("event_datetime")) {
        this.db.exec("ALTER TABLE protests ADD COLUMN event_datetime TEXT;");
        this.db.exec("CREATE INDEX IF NOT EXISTS idx_protests_event_datetime ON protests(event_datetime);");
      }
      if (!protestCols.includes("suggested_lat")) {
        this.db.exec("ALTER TABLE protests ADD COLUMN suggested_lat REAL;");
      }
      if (!protestCols.includes("suggested_lng")) {
        this.db.exec("ALTER TABLE protests ADD COLUMN suggested_lng REAL;");
      }
      if (!protestCols.includes("suggested_address")) {
        this.db.exec("ALTER TABLE protests ADD COLUMN suggested_address TEXT;");
      }
      if (!protestCols.includes("geocoding_provider")) {
        this.db.exec("ALTER TABLE protests ADD COLUMN geocoding_provider TEXT;");
      }
      if (!protestCols.includes("geocoding_confidence")) {
        this.db.exec("ALTER TABLE protests ADD COLUMN geocoding_confidence TEXT;");
      }
      if (!protestCols.includes("location_validation_status")) {
        this.db.exec("ALTER TABLE protests ADD COLUMN location_validation_status TEXT DEFAULT 'unmapped';");
      }
      if (!protestCols.includes("geocoding_alternatives")) {
        this.db.exec("ALTER TABLE protests ADD COLUMN geocoding_alternatives TEXT DEFAULT '[]';");
      }
      if (!protestCols.includes("validated_at")) {
        this.db.exec("ALTER TABLE protests ADD COLUMN validated_at TEXT;");
      }
      if (!protestCols.includes("validated_by_id")) {
        this.db.exec("ALTER TABLE protests ADD COLUMN validated_by_id TEXT;");
      }
      if (!protestCols.includes("validated_by_name")) {
        this.db.exec("ALTER TABLE protests ADD COLUMN validated_by_name TEXT;");
      }

      // Excel C:AC Source Attributes migration
      const cAcFields = [
        { name: "urutan_bulan", def: "INTEGER" },
        { name: "tahun", def: "INTEGER" },
        { name: "bulan", def: "TEXT" },
        { name: "kategori_kejadian", def: "TEXT DEFAULT 'Unjuk Rasa'" },
        { name: "kp_kpw", def: "TEXT" },
        { name: "regional", def: "TEXT" },
        { name: "kategori_isu", def: "TEXT" },
        { name: "dampak", def: "TEXT DEFAULT 'Tidak Ada'" },
        { name: "keterangan_dampak", def: "TEXT" },
        { name: "nama_pelapor", def: "TEXT" },
        { name: "info_awal", def: "TEXT" },
        { name: "tindak_lanjut", def: "TEXT" },
        { name: "progres_asistensi", def: "TEXT" },
        { name: "realisasi", def: "TEXT" },
        { name: "status_sumber", def: "TEXT" },
        { name: "tujuan", def: "TEXT" },
        { name: "jarak_lokasi_unras", def: "TEXT" },
        { name: "redaksi", def: "TEXT" },
        { name: "last_outbound_synced_at", def: "TEXT" },
        { name: "outbound_sync_status", def: "TEXT DEFAULT 'none'" }
      ];
      for (const col of cAcFields) {
        if (!protestCols.includes(col.name)) {
          this.db.exec(`ALTER TABLE protests ADD COLUMN ${col.name} ${col.def};`);
        }
      }
      this.db.exec("CREATE INDEX IF NOT EXISTS idx_protests_status_sumber ON protests(status_sumber);");

      // Migration 008 multi-point tables & columns self-healing
      try {
        this.db.exec(`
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
          CREATE INDEX IF NOT EXISTS idx_crowd_obs_timestamp ON protest_crowd_observations(observation_timestamp);
        `);

        const linkCols = (this.db.prepare("PRAGMA table_info(protest_camera_links)").all() as Array<{ name: string }>).map((c) => c.name);
        if (!linkCols.includes("point_id")) {
          this.db.exec("ALTER TABLE protest_camera_links ADD COLUMN point_id TEXT;");
          this.db.exec("CREATE INDEX IF NOT EXISTS idx_camera_links_point_id ON protest_camera_links(point_id);");
        }
      } catch (errMigration008) {
        console.warn("[ProtestDataStore] Migration 008 init notice:", errMigration008);
      }

      // Migration 010 persistent identity registry & review queue self-healing
      try {
        this.db.exec(`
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
        `);
      } catch (errMigration010) {
        console.warn("[ProtestDataStore] Migration 010 init notice:", errMigration010);
      }

      // Migration 013 persistent outbound job queue self-healing
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS unras_outbound_jobs (
            id TEXT PRIMARY KEY,
            protest_id TEXT,
            kode_unras TEXT NOT NULL,
            id_kejadian TEXT,
            payload TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            attempts INTEGER NOT NULL DEFAULT 0,
            max_attempts INTEGER NOT NULL DEFAULT 5,
            last_error TEXT,
            correlation_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            started_at TEXT,
            processed_at TEXT,
            next_retry_at TEXT,
            locked_at TEXT,
            accepted_at TEXT,
            callback_received_at TEXT,
            callback_result TEXT
          );
          CREATE INDEX IF NOT EXISTS idx_unras_outbound_jobs_status ON unras_outbound_jobs(status);
          CREATE INDEX IF NOT EXISTS idx_unras_outbound_jobs_protest_id ON unras_outbound_jobs(protest_id);
          CREATE INDEX IF NOT EXISTS idx_unras_outbound_jobs_kode_unras ON unras_outbound_jobs(kode_unras);
          CREATE INDEX IF NOT EXISTS idx_unras_outbound_jobs_created_at ON unras_outbound_jobs(created_at);
        `);
        const jobCols = (this.db.prepare("PRAGMA table_info(unras_outbound_jobs)").all() as Array<{ name: string }>).map((c) => c.name);
        if (!jobCols.includes("accepted_at")) {
          this.db.exec("ALTER TABLE unras_outbound_jobs ADD COLUMN accepted_at TEXT;");
        }
        if (!jobCols.includes("callback_received_at")) {
          this.db.exec("ALTER TABLE unras_outbound_jobs ADD COLUMN callback_received_at TEXT;");
        }
        if (!jobCols.includes("callback_result")) {
          this.db.exec("ALTER TABLE unras_outbound_jobs ADD COLUMN callback_result TEXT;");
        }
      } catch (errMigration013) {
        console.warn("[ProtestDataStore] Migration 013 init notice:", errMigration013);
      }

      // Only seed dummy data if explicitly enabled via SEED_DUMMY_DATA=true
      if (process.env.SEED_DUMMY_DATA === "true") {
        const row = this.db.prepare("SELECT COUNT(*) as count FROM protests").get() as { count: number };
        if (row.count === 0) {
          this.seedInitialData();
        }
      }

      this.dbInitialized = true;
    } catch (err) {
      console.warn("[ProtestDataStore] SQLite unavailable, falling back to In-Memory mode:", err);
      // Fallback in-memory seed (only if explicitly enabled)
      if (process.env.SEED_DUMMY_DATA === "true") {
        for (const p of SEED_PROTESTS) {
          const item: ProtestEvent = {
            ...p,
            id: p.id || crypto.randomUUID()
          };
          this.memoryEvents.set(item.id, item);
        }
      }
      this.dbInitialized = true;
    }
  }

  public clearAllProtests(): { deleted: number } {
    this.init();
    if (this.db) {
      const countRow = this.db.prepare("SELECT COUNT(*) as count FROM protests").get() as { count: number };
      const count = countRow?.count || 0;
      this.db.exec("DELETE FROM protest_crowd_observations;");
      this.db.exec("DELETE FROM protest_elements;");
      this.db.exec("DELETE FROM protest_points;");
      this.db.exec("DELETE FROM protest_operator_reports;");
      this.db.exec("DELETE FROM protest_status_history;");
      this.db.exec("DELETE FROM protest_camera_links;");
      this.db.exec("DELETE FROM protest_attachments;");
      this.db.exec("DELETE FROM protest_sync_logs;");
      this.db.exec("DELETE FROM protests;");
      return { deleted: count };
    } else {
      const count = this.memoryEvents.size;
      this.memoryEvents.clear();
      this.memoryReports.clear();
      this.memoryHistory.clear();
      this.memoryLinks.clear();
      this.memoryPoints.clear();
      this.memoryElements.clear();
      this.memoryObservations.clear();
      this.memorySyncLogs = [];
      return { deleted: count };
    }
  }

  private seedInitialData() {
    if (!this.db) return;
    const stmt = this.db.prepare(`
      INSERT INTO protests (
        id, id_kejadian, kode_unras, tanggal, waktu_mulai, waktu_selesai, event_datetime,
        lokasi, titik_kumpul, sasaran_aksi, isu_tuntutan, estimasi_massa_source,
        organisasi_kelompok, korlap_pimpinan, wilayah_hukum, provinsi, kota_kabupaten,
        keterangan_source, status, urgency, category_id, validated_lat, validated_lng,
        has_coordinates, actual_crowd_size, situation_summary, editorial_draft,
        editorial_final, is_archived, completed_at, completed_by_id, completed_by_name,
        created_at, updated_at, deleted_at, last_synced_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?
      )
    `);

    for (const p of SEED_PROTESTS) {
      const id = p.id || crypto.randomUUID();
      stmt.run(
        id,
        p.id_kejadian,
        p.kode_unras,
        p.tanggal,
        p.waktu_mulai,
        p.waktu_selesai,
        p.event_datetime || null,
        p.lokasi,
        p.titik_kumpul,
        p.sasaran_aksi,
        p.isu_tuntutan,
        p.estimasi_massa_source,
        p.organisasi_kelompok,
        p.korlap_pimpinan,
        p.wilayah_hukum,
        p.provinsi,
        p.kota_kabupaten,
        p.keterangan_source,
        p.status,
        p.urgency,
        p.category_id,
        p.validated_lat,
        p.validated_lng,
        p.has_coordinates ? 1 : 0,
        p.actual_crowd_size,
        p.situation_summary,
        p.editorial_draft,
        p.editorial_final,
        p.is_archived ? 1 : 0,
        p.completed_at,
        p.completed_by_id,
        p.completed_by_name,
        p.created_at,
        p.updated_at,
        p.deleted_at,
        p.last_synced_at
      );
    }

    // Link default camera for Event 1 (DPR RI -> nearby Jakarta camera)
    const linkStmt = this.db.prepare(`
      INSERT INTO protest_camera_links (
        id, protest_id, camera_id, camera_name, distance_meters, notes, is_recommended, linked_by_id, linked_by_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    linkStmt.run(
      crypto.randomUUID(),
      "evt-001-dki-dpr",
      "amg-cctv-sarinah",
      "CCTV Sarinah (Thamrin)",
      3200,
      "Kamera koridor utama pengalihan rute Thamrin-Sudirman",
      1,
      "usr-operator-001",
      "Operator Lapangan SCC",
      new Date().toISOString()
    );

    // Initial sync log
    const syncLogStmt = this.db.prepare(`
      INSERT INTO protest_sync_logs (
        id, started_at, completed_at, status, triggered_by, triggered_by_user,
        source_worksheet, records_processed, records_created, records_updated, records_skipped,
        error_details, duration_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    syncLogStmt.run(
      crypto.randomUUID(),
      "2026-11-13T05:00:00.000Z",
      "2026-11-13T05:00:02.140Z",
      "success",
      "scheduler_cron",
      "System Daily Cron (05:00 WIB)",
      "NEW UNRAS 2022-2026",
      5,
      5,
      0,
      0,
      null,
      2140
    );
  }

  // ---------------------------------------------------------------------------
  // Queries
  // ---------------------------------------------------------------------------

  async queryProtests(filters: ProtestFilterParams = {}): Promise<{
    total: number;
    page: number;
    limit: number;
    data: ProtestEvent[];
  }> {
    if (isSupabaseConfigured()) {
      try {
        return await queryProtestsFromSupabase(filters);
      } catch (err) {
        console.error("[ProtestDataStore] Supabase queryProtests failed, falling back to local SQLite:", err);
      }
    }
    return this.queryProtestsLocal(filters);
  }

  queryProtestsLocal(filters: ProtestFilterParams = {}): {
    total: number;
    page: number;
    limit: number;
    data: ProtestEvent[];
  } {
    this.init();
    const page = Math.max(1, Number(filters.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(filters.limit) || 20));
    const offset = (page - 1) * limit;

    if (this.db) {
      let whereClauses = ["deleted_at IS NULL"];
      const params: (string | number | null)[] = [];

      if (filters.status) {
        if (filters.status === "active") {
          whereClauses.push("status IN ('scheduled', 'ongoing', 'monitoring') AND is_archived = 0");
        } else if (filters.status === "completed") {
          // Tab Selesai (Arsip): status_sumber = 'Selesai' OR status = 'completed'
          whereClauses.push("(status_sumber = 'Selesai' OR status = 'completed')");
        } else if (filters.status === "ongoing") {
          // Tab Sedang Berlangsung: status_sumber = 'Sedang Berlangsung'
          whereClauses.push("status_sumber = 'Sedang Berlangsung'");
        } else if (filters.status === "scheduled") {
          // Tab Belum Berlangsung: status_sumber = 'Belum Berlangsung'
          whereClauses.push("status_sumber = 'Belum Berlangsung'");
        } else if (filters.status !== "all") {
          whereClauses.push("status = ?");
          params.push(filters.status);
        }
      }

      if (filters.status_sumber && filters.status_sumber !== "all") {
        whereClauses.push("status_sumber = ?");
        params.push(filters.status_sumber);
      }

      if (filters.is_archived !== undefined) {
        const isArch = filters.is_archived === true || filters.is_archived === "true";
        whereClauses.push("is_archived = ?");
        params.push(isArch ? 1 : 0);
      }

      if (filters.urgency) {
        whereClauses.push("urgency = ?");
        params.push(filters.urgency);
      }

      if (filters.has_coords !== undefined) {
        const hasCoords = filters.has_coords === true || filters.has_coords === "true";
        whereClauses.push(hasCoords ? "validated_lat IS NOT NULL" : "validated_lat IS NULL");
      }

      if (filters.province) {
        whereClauses.push("LOWER(provinsi) LIKE ?");
        params.push(`%${filters.province.toLowerCase()}%`);
      }

      if (filters.city) {
        whereClauses.push("LOWER(kota_kabupaten) LIKE ?");
        params.push(`%${filters.city.toLowerCase()}%`);
      }

      // Strict Operational Date Filter in Asia/Jakarta (WIB)
      const targetDate = (filters.operational_date || filters.date || "").trim();
      if (targetDate) {
        const dateWib = targetDate === "today"
          ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date())
          : targetDate.slice(0, 10);

        const startWib = new Date(`${dateWib}T00:00:00+07:00`);
        const endWib = new Date(startWib.getTime() + 86400000);
        const nextDateWib = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(endWib);

        const startWibIso = `${dateWib}T00:00:00+07:00`;
        const endWibIso = `${nextDateWib}T00:00:00+07:00`;
        const startUtcIso = startWib.toISOString();
        const endUtcIso = endWib.toISOString();

        whereClauses.push(`(
          tanggal = ?
          OR tanggal LIKE ?
          OR (
            (tanggal IS NULL OR trim(tanggal) = '')
            AND (
              (event_datetime >= ? AND event_datetime < ?)
              OR (event_datetime >= ? AND event_datetime < ?)
            )
          )
        )`);
        params.push(dateWib, `${dateWib}%`, startWibIso, endWibIso, startUtcIso, endUtcIso);
      } else {
        if (filters.date_from) {
          whereClauses.push("tanggal >= ?");
          params.push(filters.date_from);
        }

        if (filters.date_to) {
          whereClauses.push("tanggal <= ?");
          params.push(filters.date_to);
        }
      }

      if (filters.q && filters.q.trim()) {
        const term = `%${filters.q.trim().toLowerCase()}%`;
        whereClauses.push(
          "(LOWER(isu_tuntutan) LIKE ? OR LOWER(lokasi) LIKE ? OR LOWER(organisasi_kelompok) LIKE ? OR LOWER(korlap_pimpinan) LIKE ? OR LOWER(kategori_isu) LIKE ? OR LOWER(nama_pelapor) LIKE ? OR LOWER(id_kejadian) LIKE ? OR LOWER(kode_unras) LIKE ?)"
        );
        params.push(term, term, term, term, term, term, term, term);
      }

      const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

      const includeCount = filters.include_count !== false;
      const selectCols = filters.view === "summary"
        ? `id, id_kejadian, kode_unras, tanggal, waktu_mulai, waktu_selesai, event_datetime,
           lokasi, titik_kumpul, sasaran_aksi, isu_tuntutan, estimasi_massa_source,
           organisasi_kelompok, korlap_pimpinan, wilayah_hukum, provinsi, kota_kabupaten,
           keterangan_source, status, status_sumber, urgency, category_id,
           validated_lat, validated_lng, has_coordinates, actual_crowd_size, situation_summary,
           is_archived, completed_at, completed_by_id, completed_by_name,
           suggested_lat, suggested_lng, suggested_address, geocoding_provider,
           geocoding_confidence, location_validation_status, validated_at, validated_by_id,
           validated_by_name, created_at, updated_at, deleted_at, last_synced_at,
           urutan_bulan, tahun, bulan, kategori_kejadian, kp_kpw, regional, kategori_isu,
           dampak, keterangan_dampak, nama_pelapor, info_awal, tindak_lanjut,
           progres_asistensi, realisasi, tujuan, jarak_lokasi_unras,
           last_outbound_synced_at, outbound_sync_status`
        : "*";

      let total = 0;
      if (includeCount) {
        const countRow = this.db.prepare(`SELECT COUNT(*) as total FROM protests ${whereSql}`).get(...params) as { total: number };
        total = countRow ? countRow.total : 0;
      }

      const requestedSortBy = filters.sort_by || "kode_unras";
      if (requestedSortBy === "kode_unras") {
        const allRows = this.db.prepare(`
          SELECT ${selectCols} FROM protests
          ${whereSql}
          ORDER BY tanggal DESC, created_at DESC, id DESC
        `).all(...params) as Array<Record<string, unknown>>;

        const sorted = allRows.map((r) => this.mapRowToProtest(r)).sort((a, b) => {
          const cmp = compareProtestsByUnrasIdDesc(a, b);
          return filters.sort_order === "asc" ? -cmp : cmp;
        });

        const data = sorted.slice(offset, offset + limit);
        this.attachCameraLinksLocal(data);

        return { total: includeCount ? (total || sorted.length) : data.length, page, limit, data };
      }

      const orderCol = requestedSortBy === "urgency" ? "CASE urgency WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END" : requestedSortBy === "created_at" ? "created_at" : "tanggal";
      const orderDir = filters.sort_order === "asc" ? "ASC" : "DESC";

      const rows = this.db.prepare(`
        SELECT ${selectCols} FROM protests
        ${whereSql}
        ORDER BY ${orderCol} ${orderDir}, id DESC
        LIMIT ? OFFSET ?
      `).all(...params, limit, offset) as Array<Record<string, unknown>>;

      const data: ProtestEvent[] = rows.map((r) => this.mapRowToProtest(r));
      this.attachCameraLinksLocal(data);

      return { total: includeCount ? total : data.length, page, limit, data };
    }

    // Fallback Memory Query
    let items = Array.from(this.memoryEvents.values()).filter((e) => !e.deleted_at);

    if (filters.status) {
      if (filters.status === "active") {
        items = items.filter((e) => ["scheduled", "ongoing", "monitoring"].includes(e.status) && !e.is_archived);
      } else if (filters.status === "completed") {
        // Tab Selesai (Arsip): status_sumber = 'Selesai' OR status = 'completed'
        items = items.filter((e) => e.status_sumber === "Selesai" || e.status === "completed");
      } else if (filters.status === "ongoing") {
        // Tab Sedang Berlangsung: status_sumber = 'Sedang Berlangsung'
        items = items.filter((e) => e.status_sumber === "Sedang Berlangsung");
      } else if (filters.status === "scheduled") {
        // Tab Belum Berlangsung: status_sumber = 'Belum Berlangsung'
        items = items.filter((e) => e.status_sumber === "Belum Berlangsung");
      } else if (filters.status !== "all") {
        items = items.filter((e) => e.status === filters.status);
      }
    }

    if (filters.status_sumber && filters.status_sumber !== "all") {
      items = items.filter((e) => e.status_sumber === filters.status_sumber);
    }

    if (filters.is_archived !== undefined) {
      const isArch = filters.is_archived === true || filters.is_archived === "true";
      items = items.filter((e) => e.is_archived === isArch);
    }

    if (filters.urgency) {
      items = items.filter((e) => e.urgency === filters.urgency);
    }

    if (filters.has_coords !== undefined) {
      const hasCoords = filters.has_coords === true || filters.has_coords === "true";
      items = items.filter((e) => (hasCoords ? e.validated_lat !== null : e.validated_lat === null));
    }

    // Strict Operational Date Filter in Asia/Jakarta (WIB) for in-memory fallback
    const targetDateMem = (filters.operational_date || filters.date || "").trim();
    if (targetDateMem) {
      const dateWib = targetDateMem === "today"
        ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date())
        : targetDateMem.slice(0, 10);
      const startWibMs = new Date(`${dateWib}T00:00:00+07:00`).getTime();
      const endWibMs = startWibMs + 86400000;

      items = items.filter((e) => {
        if (e.tanggal && (e.tanggal === dateWib || e.tanggal.slice(0, 10) === dateWib)) return true;
        if (e.event_datetime) {
          const ms = new Date(e.event_datetime).getTime();
          return ms >= startWibMs && ms < endWibMs;
        }
        return false;
      });
    } else {
      if (filters.date_from) {
        items = items.filter((e) => e.tanggal >= filters.date_from!);
      }
      if (filters.date_to) {
        items = items.filter((e) => e.tanggal <= filters.date_to!);
      }
    }

    if (filters.q && filters.q.trim()) {
      const term = filters.q.trim().toLowerCase();
      items = items.filter(
        (e) =>
          e.isu_tuntutan.toLowerCase().includes(term) ||
          e.lokasi.toLowerCase().includes(term) ||
          (e.organisasi_kelompok && e.organisasi_kelompok.toLowerCase().includes(term)) ||
          (e.korlap_pimpinan && e.korlap_pimpinan.toLowerCase().includes(term)) ||
          (e.kategori_isu && e.kategori_isu.toLowerCase().includes(term)) ||
          (e.nama_pelapor && e.nama_pelapor.toLowerCase().includes(term)) ||
          e.id_kejadian.toLowerCase().includes(term) ||
          e.kode_unras.toLowerCase().includes(term)
      );
    }

    const total = items.length;
    items.sort((a, b) => compareProtestsByUnrasIdDesc(a, b));
    const data = items.slice(offset, offset + limit);
    this.attachCameraLinksLocal(data);

    return { total, page, limit, data };
  }

  async getProtestById(idOrIdentity: string): Promise<ProtestEvent | null> {
    if (isSupabaseConfigured()) {
      try {
        const item = await getProtestByIdFromSupabase(idOrIdentity);
        if (item) {
          item.points = await this.getPointsByProtestId(item.id);
          if (item.points.length === 0) item.points = this.synthesizePointsForLegacyEvent(item);
          return item;
        }
      } catch (err) {
        console.error("[ProtestDataStore] Supabase getProtestById failed, falling back to local SQLite:", err);
      }
    }
    const protest = this.getProtestByIdLocal(idOrIdentity);
    if (protest) {
      protest.points = await this.getPointsByProtestId(protest.id);
      if (protest.points.length === 0) protest.points = this.synthesizePointsForLegacyEvent(protest);
    }
    return protest;
  }

  getProtestByIdSync(idOrIdentity: string): ProtestEvent | null {
    return this.getProtestByIdLocal(idOrIdentity);
  }

  /**
   * Lightweight lookup for /api/protests/[id]/sync-status:
   * fetches only the 5 sync metadata fields without loading protest_points or cameras.json.
   */
  async getProtestSyncMetadataById(idOrIdentity: string): Promise<ProtestSyncMetadata | null> {
    if (isSupabaseConfigured()) {
      try {
        return await getProtestSyncMetadataFromSupabase(idOrIdentity);
      } catch (err) {
        console.error("[ProtestDataStore] Supabase getProtestSyncMetadataById failed, falling back to local SQLite:", err);
      }
    }
    return this.getProtestSyncMetadataByIdLocal(idOrIdentity);
  }

  getProtestSyncMetadataByIdLocal(idOrIdentity: string): ProtestSyncMetadata | null {
    this.init();
    if (this.db) {
      const row = this.db.prepare(`
        SELECT id, kode_unras, status_sumber, outbound_sync_status, last_outbound_synced_at
        FROM protests
        WHERE (id = ? OR id_kejadian = ? OR kode_unras = ?) AND deleted_at IS NULL
        LIMIT 1
      `).get(idOrIdentity, idOrIdentity, idOrIdentity) as Record<string, unknown> | undefined;

      if (!row) return null;
      return {
        id: String(row.id),
        kode_unras: row.kode_unras ? String(row.kode_unras) : null,
        status_sumber: (row.status_sumber as SourceStatusCategory) || null,
        outbound_sync_status: (row.outbound_sync_status as ProtestSyncMetadata["outbound_sync_status"]) || "none",
        last_outbound_synced_at: row.last_outbound_synced_at ? String(row.last_outbound_synced_at) : null
      };
    }

    const item = Array.from(this.memoryEvents.values()).find(
      (e) =>
        (e.id === idOrIdentity || e.id_kejadian === idOrIdentity || e.kode_unras === idOrIdentity) &&
        !e.deleted_at
    );
    if (!item) return null;
    return {
      id: item.id,
      kode_unras: item.kode_unras || null,
      status_sumber: (item.status_sumber as SourceStatusCategory) || null,
      outbound_sync_status: (item.outbound_sync_status as ProtestSyncMetadata["outbound_sync_status"]) || "none",
      last_outbound_synced_at: item.last_outbound_synced_at || null
    };
  }

  getProtestByIdLocal(idOrIdentity: string): ProtestEvent | null {
    this.init();
    if (this.db) {
      const row = this.db.prepare(`
        SELECT * FROM protests
        WHERE (id = ? OR id_kejadian = ? OR kode_unras = ?) AND deleted_at IS NULL
        LIMIT 1
      `).get(idOrIdentity, idOrIdentity, idOrIdentity) as Record<string, unknown> | undefined;

      if (!row) return null;
      const protest = this.mapRowToProtest(row);

      // Attach relations
      protest.reports = this.getOperatorReportsLocal(protest.id);
      protest.status_history = this.getStatusHistoryLocal(protest.id);
      protest.camera_links = this.getCameraLinksLocal(protest.id);
      return protest;
    }

    // In-Memory
    const item = Array.from(this.memoryEvents.values()).find(
      (e) =>
        (e.id === idOrIdentity || e.id_kejadian === idOrIdentity || e.kode_unras === idOrIdentity) &&
        !e.deleted_at
    );
    if (!item) return null;
    item.reports = this.memoryReports.get(item.id) || [];
    item.status_history = this.memoryHistory.get(item.id) || [];
    item.camera_links = this.memoryLinks.get(item.id) || [];
    return item;
  }

  // ---------------------------------------------------------------------------
  // Mutators & Operator Workflows
  // ---------------------------------------------------------------------------

  async createProtest(
    input: Partial<ProtestEvent> & {
      id_kejadian: string;
      tanggal: string;
      lokasi: string;
      isu_tuntutan: string;
    },
    user?: UserProfile
  ): Promise<ProtestEvent> {
    if (isSupabaseConfigured()) {
      try {
        const created = await createProtestInSupabase(input, user);
        if (this.db) {
          try { this.createProtestLocal(input, user); } catch {}
        }
        return created;
      } catch (err) {
        console.error("[ProtestDataStore] Supabase createProtest failed:", err);
        throw err;
      }
    }
    return this.createProtestLocal(input, user);
  }

  createProtestLocal(
    input: Partial<ProtestEvent> & {
      id_kejadian: string;
      tanggal: string;
      lokasi: string;
      isu_tuntutan: string;
    },
    user?: UserProfile
  ): ProtestEvent {
    this.init();
    const id = input.id || crypto.randomUUID();
    const now = new Date().toISOString();
    const hasCoords = input.validated_lat != null && input.validated_lng != null;
    const tb = deriveTahunBulan(input.tanggal || "");
    const timestamps = deriveEventTimestamps(input.tanggal || "", input.waktu_mulai || "09:00 WIB");
    const autoIdKejadian = input.id_kejadian || generateIdKejadian(input.provinsi, input.tanggal);
    const autoKodeUnras = input.kode_unras || generateKodeUnras(input.tanggal, input.lokasi);

    const newEvent: ProtestEvent = {
      id,
      id_kejadian: autoIdKejadian,
      kode_unras: autoKodeUnras,
      tanggal: input.tanggal,
      waktu_mulai: timestamps.normalizedTime,
      waktu_selesai: input.waktu_selesai || null,
      event_datetime: input.event_datetime || timestamps.eventDatetimeIso,
      lokasi: input.lokasi,
      titik_kumpul: input.titik_kumpul || null,
      sasaran_aksi: input.sasaran_aksi || null,
      isu_tuntutan: input.isu_tuntutan,
      estimasi_massa_source: input.estimasi_massa_source ?? null,
      organisasi_kelompok: input.organisasi_kelompok || null,
      korlap_pimpinan: input.korlap_pimpinan || null,
      wilayah_hukum: input.wilayah_hukum || null,
      provinsi: input.provinsi || null,
      kota_kabupaten: input.kota_kabupaten || null,
      keterangan_source: input.keterangan_source || null,
      raw_source_payload: input.raw_source_payload || {},
      status: input.status || "scheduled",
      status_sumber: input.status_sumber || null,
      urgency: input.urgency || "medium",
      category_id: input.category_id || null,
      category_name: input.category_name || null,
      validated_lat: input.validated_lat ?? null,
      validated_lng: input.validated_lng ?? null,
      has_coordinates: hasCoords,
      location_validation_status: input.location_validation_status || (hasCoords ? "verified" : (input.suggested_lat ? "pending_validation" : "unmapped")),
      suggested_lat: input.suggested_lat != null ? Number(input.suggested_lat) : null,
      suggested_lng: input.suggested_lng != null ? Number(input.suggested_lng) : null,
      suggested_address: input.suggested_address || null,
      geocoding_provider: input.geocoding_provider || null,
      geocoding_confidence: input.geocoding_confidence || null,
      geocoding_alternatives: input.geocoding_alternatives || [],
      validated_at: hasCoords ? now : null,
      validated_by_id: hasCoords ? (user?.id || null) : null,
      validated_by_name: hasCoords ? (user?.name || null) : null,
      actual_crowd_size: input.actual_crowd_size ?? null,
      situation_summary: input.situation_summary || null,
      editorial_draft: input.editorial_draft || null,
      editorial_final: input.editorial_final || null,
      is_archived: input.is_archived || false,
      completed_at: null,
      completed_by_id: null,
      completed_by_name: null,
      created_at: now,
      updated_at: now,
      deleted_at: null,
      last_synced_at: null,

      // Excel C:AC Source Attributes
      urutan_bulan: input.urutan_bulan ?? null,
      tahun: input.tahun || tb.tahun,
      bulan: input.bulan || tb.bulan,
      kategori_kejadian: input.kategori_kejadian || "Unjuk Rasa",
      kp_kpw: input.kp_kpw || (input.provinsi === "DKI Jakarta" ? "KPBI" : "KPwDN"),
      regional: input.regional || (input.provinsi === "DKI Jakarta" ? "Kantor Pusat" : "Jawa"),
      kategori_isu: input.kategori_isu || null,
      dampak: input.dampak || "Tidak Ada",
      keterangan_dampak: input.keterangan_dampak || null,
      nama_pelapor: input.nama_pelapor || user?.name || null,
      info_awal: input.info_awal || null,
      tindak_lanjut: input.tindak_lanjut || null,
      progres_asistensi: input.progres_asistensi || null,
      realisasi: input.realisasi || null,
      tujuan: input.tujuan || null,
      jarak_lokasi_unras: input.jarak_lokasi_unras || null,
      redaksi: input.redaksi || null,
      last_outbound_synced_at: input.last_outbound_synced_at || null,
      outbound_sync_status: input.outbound_sync_status || 'none'
    };

    if (this.db) {
      const stmt = this.db.prepare(`
        INSERT INTO protests (
          id, id_kejadian, kode_unras, tanggal, waktu_mulai, waktu_selesai, event_datetime,
          lokasi, titik_kumpul, sasaran_aksi, isu_tuntutan, estimasi_massa_source,
          organisasi_kelompok, korlap_pimpinan, wilayah_hukum, provinsi, kota_kabupaten,
          keterangan_source, raw_source_payload, status, status_sumber, urgency, category_id,
          validated_lat, validated_lng, has_coordinates, actual_crowd_size, situation_summary,
          editorial_draft, editorial_final, is_archived, completed_at, completed_by_id,
          completed_by_name, suggested_lat, suggested_lng, suggested_address, geocoding_provider,
          geocoding_confidence, location_validation_status, geocoding_alternatives, validated_at,
          validated_by_id, validated_by_name, created_at, updated_at, deleted_at, last_synced_at,
          urutan_bulan, tahun, bulan, kategori_kejadian, kp_kpw, regional,
          kategori_isu, dampak, keterangan_dampak, nama_pelapor, info_awal, tindak_lanjut,
          progres_asistensi, realisasi,
          tujuan, jarak_lokasi_unras, redaksi, last_outbound_synced_at, outbound_sync_status
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?,
          ?, ?, ?, ?, ?
        )
      `);

      stmt.run(
        newEvent.id,
        newEvent.id_kejadian,
        newEvent.kode_unras,
        newEvent.tanggal,
        newEvent.waktu_mulai ?? null,
        newEvent.waktu_selesai ?? null,
        newEvent.event_datetime || null,
        newEvent.lokasi,
        newEvent.titik_kumpul ?? null,
        newEvent.sasaran_aksi ?? null,
        newEvent.isu_tuntutan ?? null,
        newEvent.estimasi_massa_source ?? null,
        newEvent.organisasi_kelompok ?? null,
        newEvent.korlap_pimpinan ?? null,
        newEvent.wilayah_hukum ?? null,
        newEvent.provinsi ?? "DKI Jakarta",
        newEvent.kota_kabupaten ?? null,
        newEvent.keterangan_source ?? null,
        JSON.stringify(newEvent.raw_source_payload || {}),
        newEvent.status,
        newEvent.status_sumber ?? null,
        newEvent.urgency,
        newEvent.category_id ?? null,
        newEvent.validated_lat ?? null,
        newEvent.validated_lng ?? null,
        newEvent.has_coordinates ? 1 : 0,
        newEvent.actual_crowd_size ?? null,
        newEvent.situation_summary ?? null,
        newEvent.editorial_draft ?? null,
        newEvent.editorial_final ?? null,
        newEvent.is_archived ? 1 : 0,
        newEvent.completed_at ?? null,
        newEvent.completed_by_id ?? null,
        newEvent.completed_by_name ?? null,
        newEvent.suggested_lat ?? null,
        newEvent.suggested_lng ?? null,
        newEvent.suggested_address ?? null,
        newEvent.geocoding_provider ?? null,
        newEvent.geocoding_confidence ?? null,
        newEvent.location_validation_status ?? "unmapped",
        JSON.stringify(newEvent.geocoding_alternatives || []),
        newEvent.validated_at ?? null,
        newEvent.validated_by_id ?? null,
        newEvent.validated_by_name ?? null,
        newEvent.created_at,
        newEvent.updated_at,
        newEvent.deleted_at,
        newEvent.last_synced_at,
        newEvent.urutan_bulan ?? null,
        newEvent.tahun ?? null,
        newEvent.bulan ?? null,
        newEvent.kategori_kejadian ?? null,
        newEvent.kp_kpw ?? null,
        newEvent.regional ?? null,
        newEvent.kategori_isu ?? null,
        newEvent.dampak ?? null,
        newEvent.keterangan_dampak ?? null,
        newEvent.nama_pelapor ?? null,
        newEvent.info_awal ?? null,
        newEvent.tindak_lanjut ?? null,
        newEvent.progres_asistensi ?? null,
        newEvent.realisasi ?? null,
        newEvent.tujuan ?? null,
        newEvent.jarak_lokasi_unras ?? null,
        newEvent.redaksi ?? null,
        newEvent.last_outbound_synced_at ?? null,
        newEvent.outbound_sync_status ?? 'none'
      );
    } else {
      this.memoryEvents.set(newEvent.id, newEvent);
    }

    // Record initial status history
    this.recordStatusHistory({
      protest_id: newEvent.id,
      from_status: null,
      to_status: newEvent.status,
      reason: "Pembuatan data aksi baru oleh operator",
      user
    });

    return newEvent;
  }

  async updateProtest(
    id: string,
    updates: Partial<ProtestEvent>,
    user?: UserProfile
  ): Promise<ProtestEvent | null> {
    if (isSupabaseConfigured()) {
      try {
        const res = await updateProtestInSupabase(id, updates);
        if (this.db) {
          try { this.updateProtestLocal(id, updates, user); } catch {}
        }
        return res;
      } catch (err) {
        console.error("[ProtestDataStore] Supabase updateProtest failed:", err);
        throw err;
      }
    }
    return this.updateProtestLocal(id, updates, user);
  }

  updateProtestLocal(
    id: string,
    updates: Partial<ProtestEvent>,
    user?: UserProfile
  ): ProtestEvent | null {
    this.init();
    const existing = this.getProtestByIdLocal(id);
    if (!existing) return null;

    const now = new Date().toISOString();
    const updatedLat = updates.validated_lat !== undefined ? updates.validated_lat : existing.validated_lat;
    const updatedLng = updates.validated_lng !== undefined ? updates.validated_lng : existing.validated_lng;
    const hasCoords = updatedLat != null && updatedLng != null;

    const updatedStatus = updates.location_validation_status !== undefined
      ? updates.location_validation_status
      : (hasCoords ? "verified" : existing.location_validation_status || "unmapped");

    const tb = updates.tanggal ? deriveTahunBulan(updates.tanggal) : null;
    const timestamps = updates.tanggal ? deriveEventTimestamps(updates.tanggal, updates.waktu_mulai || existing.waktu_mulai || "09:00 WIB") : null;

    const updatedEvent: ProtestEvent = {
      ...existing,
      ...updates,
      id: existing.id,
      id_kejadian: existing.id_kejadian, // immutable source identity
      kode_unras: existing.kode_unras,
      event_datetime: updates.event_datetime || (timestamps ? timestamps.eventDatetimeIso : existing.event_datetime),
      urutan_bulan: updates.urutan_bulan !== undefined ? updates.urutan_bulan : existing.urutan_bulan,
      tahun: updates.tahun !== undefined ? updates.tahun : (tb ? tb.tahun : existing.tahun),
      bulan: updates.bulan !== undefined ? updates.bulan : (tb ? tb.bulan : existing.bulan),
      kategori_kejadian: updates.kategori_kejadian !== undefined ? updates.kategori_kejadian : (existing.kategori_kejadian || "Unjuk Rasa"),
      kp_kpw: updates.kp_kpw !== undefined ? updates.kp_kpw : existing.kp_kpw,
      regional: updates.regional !== undefined ? updates.regional : existing.regional,
      kategori_isu: updates.kategori_isu !== undefined ? updates.kategori_isu : existing.kategori_isu,
      dampak: updates.dampak !== undefined ? updates.dampak : (existing.dampak || "Tidak Ada"),
      keterangan_dampak: updates.keterangan_dampak !== undefined ? updates.keterangan_dampak : existing.keterangan_dampak,
      nama_pelapor: updates.nama_pelapor !== undefined ? updates.nama_pelapor : existing.nama_pelapor,
      info_awal: updates.info_awal !== undefined ? updates.info_awal : existing.info_awal,
      tindak_lanjut: updates.tindak_lanjut !== undefined ? updates.tindak_lanjut : existing.tindak_lanjut,
      progres_asistensi: updates.progres_asistensi !== undefined ? updates.progres_asistensi : existing.progres_asistensi,
      realisasi: updates.realisasi !== undefined ? updates.realisasi : existing.realisasi,
      status_sumber: updates.status_sumber !== undefined ? updates.status_sumber : existing.status_sumber,
      tujuan: updates.tujuan !== undefined ? updates.tujuan : existing.tujuan,
      jarak_lokasi_unras: updates.jarak_lokasi_unras !== undefined ? updates.jarak_lokasi_unras : existing.jarak_lokasi_unras,
      redaksi: updates.redaksi !== undefined ? updates.redaksi : existing.redaksi,
      last_outbound_synced_at: updates.last_outbound_synced_at !== undefined ? updates.last_outbound_synced_at : existing.last_outbound_synced_at,
      outbound_sync_status: updates.outbound_sync_status !== undefined ? updates.outbound_sync_status : existing.outbound_sync_status,
      validated_lat: updatedLat,
      validated_lng: updatedLng,
      has_coordinates: hasCoords,
      location_validation_status: updatedStatus,
      updated_at: now
    };

    if (this.db) {
      this.db.prepare(`
        UPDATE protests SET
          tanggal = ?,
          waktu_mulai = ?,
          waktu_selesai = ?,
          event_datetime = ?,
          lokasi = ?,
          titik_kumpul = ?,
          sasaran_aksi = ?,
          isu_tuntutan = ?,
          estimasi_massa_source = ?,
          organisasi_kelompok = ?,
          korlap_pimpinan = ?,
          wilayah_hukum = ?,
          provinsi = ?,
          kota_kabupaten = ?,
          keterangan_source = ?,
          status = ?,
          urgency = ?,
          category_id = ?,
          validated_lat = ?,
          validated_lng = ?,
          has_coordinates = ?,
          actual_crowd_size = ?,
          situation_summary = ?,
          editorial_draft = ?,
          editorial_final = ?,
          is_archived = ?,
          completed_at = ?,
          completed_by_id = ?,
          completed_by_name = ?,
          suggested_lat = ?,
          suggested_lng = ?,
          suggested_address = ?,
          geocoding_provider = ?,
          geocoding_confidence = ?,
          location_validation_status = ?,
          geocoding_alternatives = ?,
          validated_at = ?,
          validated_by_id = ?,
          validated_by_name = ?,
          urutan_bulan = ?,
          tahun = ?,
          bulan = ?,
          kategori_kejadian = ?,
          kp_kpw = ?,
          regional = ?,
          kategori_isu = ?,
          dampak = ?,
          keterangan_dampak = ?,
          nama_pelapor = ?,
          info_awal = ?,
          tindak_lanjut = ?,
          progres_asistensi = ?,
          realisasi = ?,
          status_sumber = ?,
          tujuan = ?,
          jarak_lokasi_unras = ?,
          redaksi = ?,
          last_outbound_synced_at = ?,
          outbound_sync_status = ?,
          updated_at = ?
        WHERE id = ?
      `).run(
        updatedEvent.tanggal,
        updatedEvent.waktu_mulai,
        updatedEvent.waktu_selesai,
        updatedEvent.event_datetime || null,
        updatedEvent.lokasi,
        updatedEvent.titik_kumpul,
        updatedEvent.sasaran_aksi,
        updatedEvent.isu_tuntutan,
        updatedEvent.estimasi_massa_source,
        updatedEvent.organisasi_kelompok,
        updatedEvent.korlap_pimpinan,
        updatedEvent.wilayah_hukum,
        updatedEvent.provinsi,
        updatedEvent.kota_kabupaten,
        updatedEvent.keterangan_source ?? null,
        updatedEvent.status,
        updatedEvent.urgency,
        updatedEvent.category_id,
        updatedEvent.validated_lat,
        updatedEvent.validated_lng,
        updatedEvent.has_coordinates ? 1 : 0,
        updatedEvent.actual_crowd_size,
        updatedEvent.situation_summary,
        updatedEvent.editorial_draft,
        updatedEvent.editorial_final,
        updatedEvent.is_archived ? 1 : 0,
        updatedEvent.completed_at ?? null,
        updatedEvent.completed_by_id ?? null,
        updatedEvent.completed_by_name ?? null,
        updatedEvent.suggested_lat ?? null,
        updatedEvent.suggested_lng ?? null,
        updatedEvent.suggested_address ?? null,
        updatedEvent.geocoding_provider ?? null,
        updatedEvent.geocoding_confidence ?? null,
        updatedEvent.location_validation_status ?? "unmapped",
        JSON.stringify(updatedEvent.geocoding_alternatives || []),
        updatedEvent.validated_at ?? null,
        updatedEvent.validated_by_id ?? null,
        updatedEvent.validated_by_name ?? null,
        updatedEvent.urutan_bulan ?? null,
        updatedEvent.tahun ?? null,
        updatedEvent.bulan ?? null,
        updatedEvent.kategori_kejadian ?? null,
        updatedEvent.kp_kpw ?? null,
        updatedEvent.regional ?? null,
        updatedEvent.kategori_isu ?? null,
        updatedEvent.dampak ?? null,
        updatedEvent.keterangan_dampak ?? null,
        updatedEvent.nama_pelapor ?? null,
        updatedEvent.info_awal ?? null,
        updatedEvent.tindak_lanjut ?? null,
        updatedEvent.progres_asistensi ?? null,
        updatedEvent.realisasi ?? null,
        updatedEvent.status_sumber ?? null,
        updatedEvent.tujuan ?? null,
        updatedEvent.jarak_lokasi_unras ?? null,
        updatedEvent.redaksi ?? null,
        updatedEvent.last_outbound_synced_at ?? null,
        updatedEvent.outbound_sync_status ?? 'none',
        now,
        existing.id
      );
    } else {
      this.memoryEvents.set(existing.id, updatedEvent);
    }

    if (updates.status && updates.status !== existing.status) {
      const effectiveUser = user || {
        id: "usr-system-admin",
        email: "admin@scc.go.id",
        name: "Petugas Operator SCC",
        role: "operator" as const,
        agency: "SCC - EAGLE EYES"
      };
      this.recordStatusHistory({
        protest_id: existing.id,
        from_status: existing.status,
        to_status: updates.status,
        reason: updates.situation_summary || `Perubahan status oleh ${effectiveUser.name}`,
        user: effectiveUser
      });
    }

    return updatedEvent;
  }

  async updateProtestStatus(
    id: string,
    newStatus: ProtestStatus,
    reason: string | null,
    user: UserProfile
  ): Promise<ProtestEvent | null> {
    if (isSupabaseConfigured()) {
      try {
        const res = await updateStatusInSupabase(id, newStatus, reason, user);
        if (this.db && res) {
          try { this.updateProtestStatusLocal(id, newStatus, reason, user); } catch {}
        }
        return res;
      } catch (err) {
        console.error("[ProtestDataStore] Supabase updateProtestStatus failed:", err);
        throw err;
      }
    }
    return this.updateProtestStatusLocal(id, newStatus, reason, user);
  }

  updateProtestStatusLocal(
    id: string,
    newStatus: ProtestStatus,
    reason: string | null,
    user: UserProfile
  ): ProtestEvent | null {
    const existing = this.getProtestByIdLocal(id);
    if (!existing) return null;

    const isArchived = newStatus === "completed" || newStatus === "cancelled";
    const completedAt = newStatus === "completed" ? new Date().toISOString() : existing.completed_at;

    const updated = this.updateProtestLocal(
      id,
      {
        status: newStatus,
        is_archived: isArchived,
        completed_at: completedAt,
        completed_by_id: newStatus === "completed" ? user.id : existing.completed_by_id,
        completed_by_name: newStatus === "completed" ? user.name : existing.completed_by_name
      },
      user
    );

    if (updated) {
      this.recordStatusHistory({
        protest_id: id,
        from_status: existing.status,
        to_status: newStatus,
        reason,
        user
      });
    }

    return updated;
  }

  softDeleteProtest(id: string, user?: UserProfile): boolean {
    this.init();
    const now = new Date().toISOString();
    if (this.db) {
      const res = this.db.prepare("UPDATE protests SET deleted_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
      return res.changes > 0;
    }
    const existing = this.memoryEvents.get(id);
    if (existing) {
      existing.deleted_at = now;
      return true;
    }
    return false;
  }

  /**
   * Updates ONLY the source-owned status field (status_sumber) for an existing incident.
   * Operator-managed fields (status, urgency, validated_lat, situation_summary, etc.) are 100% preserved.
   * Records an audit log in protest_status_history.
   * Idempotent: returns updated: false if the status has not changed.
   */
  async updateProtestSourceStatus(
    idOrIdKejadian: string,
    newStatusSumber: SourceStatusCategory,
    rawSourceStatus?: string | null,
    actorName: string = "Power Automate Sync"
  ): Promise<{ updated: boolean; previousStatus: string | null; currentStatus: SourceStatusCategory }> {
    const existing = await this.getProtestById(idOrIdKejadian);
    if (!existing) {
      return { updated: false, previousStatus: null, currentStatus: newStatusSumber };
    }

    const previous = existing.status_sumber || null;
    if (previous === newStatusSumber) {
      return { updated: false, previousStatus: previous, currentStatus: newStatusSumber };
    }

    const now = new Date().toISOString();
    const toProtestStatus = mapSourceStatusToProtestStatus(newStatusSumber);
    const fromProtestStatus = previous ? mapSourceStatusToProtestStatus(previous) : existing.status;

    if (isSupabaseConfigured()) {
      try {
        await updateProtestSourceStatusInSupabase(
          existing.id,
          newStatusSumber,
          rawSourceStatus,
          actorName
        );
      } catch (err) {
        console.error("[ProtestDataStore] Supabase updateProtestSourceStatus failed:", err);
      }
    }

    if (this.db) {
      try {
        this.db.prepare(`
          UPDATE protests
          SET status_sumber = ?, updated_at = ?
          WHERE id = ?
        `).run(newStatusSumber, now, existing.id);

        const historyId = crypto.randomUUID();
        this.db.prepare(`
          INSERT INTO protest_status_history
          (id, protest_id, from_status, to_status, reason, changed_by_id, changed_by_name, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          historyId,
          existing.id,
          fromProtestStatus,
          toProtestStatus,
          `Sinkronisasi status sumber Excel: '${rawSourceStatus || newStatusSumber}'`,
          "power_automate",
          actorName,
          now
        );
      } catch (err) {
        console.warn("[ProtestDataStore] updateProtestSourceStatus SQLite error:", err);
      }
    }

    // In-memory update
    const memEvent = this.memoryEvents.get(existing.id);
    if (memEvent) {
      memEvent.status_sumber = newStatusSumber;
      memEvent.updated_at = now;
    }
    const memHistList = this.memoryHistory.get(existing.id) || [];
    memHistList.push({
      id: crypto.randomUUID(),
      protest_id: existing.id,
      from_status: fromProtestStatus,
      to_status: toProtestStatus,
      reason: `Sinkronisasi status sumber Excel: '${rawSourceStatus || newStatusSumber}'`,
      changed_by_id: "power_automate",
      changed_by_name: actorName,
      created_at: now
    });
    this.memoryHistory.set(existing.id, memHistList);

    return { updated: true, previousStatus: previous, currentStatus: newStatusSumber };
  }

  // ---------------------------------------------------------------------------
  // Reports, CCTV Links & Status History
  // ---------------------------------------------------------------------------

  async addOperatorReport(
    input: {
      protest_id: string;
      report_type: "initial" | "progress" | "summary";
      content: string;
      crowd_estimate?: number | null;
      is_pinned?: boolean;
    },
    user: UserProfile
  ): Promise<ProtestOperatorReport> {
    if (isSupabaseConfigured()) {
      try {
        const res = await addReportInSupabase(input, user);
        if (this.db) {
          try { this.addOperatorReportLocal(input, user); } catch {}
        }
        return res;
      } catch (err) {
        console.error("[ProtestDataStore] Supabase addReport failed:", err);
        throw err;
      }
    }
    return this.addOperatorReportLocal(input, user);
  }

  addOperatorReportLocal(
    input: {
      protest_id: string;
      report_type: "initial" | "progress" | "summary";
      content: string;
      crowd_estimate?: number | null;
      is_pinned?: boolean;
    },
    user: UserProfile
  ): ProtestOperatorReport {
    this.init();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const report: ProtestOperatorReport = {
      id,
      protest_id: input.protest_id,
      report_type: input.report_type,
      author_id: user.id,
      author_name: user.name,
      author_role: user.role,
      content: input.content,
      crowd_estimate: input.crowd_estimate ?? null,
      is_pinned: input.is_pinned ?? false,
      created_at: now,
      updated_at: now
    };

    if (this.db) {
      this.db.prepare(`
        INSERT INTO protest_operator_reports (
          id, protest_id, report_type, author_id, author_name, author_role,
          content, crowd_estimate, is_pinned, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        report.id,
        report.protest_id,
        report.report_type,
        report.author_id,
        report.author_name,
        report.author_role,
        report.content,
        report.crowd_estimate,
        report.is_pinned ? 1 : 0,
        report.created_at,
        report.updated_at || null
      );
    } else {
      const list = this.memoryReports.get(input.protest_id) || [];
      list.unshift(report);
      this.memoryReports.set(input.protest_id, list);
    }

    // Update protest situation summary & crowd size if summary report
    if (input.report_type === "summary" || input.crowd_estimate) {
      this.updateProtest(
        input.protest_id,
        {
          ...(input.crowd_estimate ? { actual_crowd_size: input.crowd_estimate } : {}),
          situation_summary: input.content
        },
        user
      );
    }

    return report;
  }

  async getOperatorReports(protestId: string): Promise<ProtestOperatorReport[]> {
    if (isSupabaseConfigured()) {
      try {
        return await fetchReportsFromSupabase(protestId);
      } catch (err) {
        console.error("[ProtestDataStore] Supabase getOperatorReports failed, falling back to local SQLite:", err);
      }
    }
    return this.getOperatorReportsLocal(protestId);
  }

  getOperatorReportsLocal(protestId: string): ProtestOperatorReport[] {
    this.init();
    if (this.db) {
      const rows = this.db.prepare(`
        SELECT * FROM protest_operator_reports
        WHERE protest_id = ?
        ORDER BY is_pinned DESC, created_at DESC
      `).all(protestId) as Array<Record<string, unknown>>;

      return rows.map((r) => ({
        id: String(r.id),
        protest_id: String(r.protest_id),
        report_type: r.report_type as "initial" | "progress" | "summary",
        author_id: String(r.author_id),
        author_name: String(r.author_name),
        author_role: (r.author_role || "operator") as UserProfile["role"],
        content: String(r.content),
        crowd_estimate: r.crowd_estimate != null ? Number(r.crowd_estimate) : null,
        is_pinned: Boolean(r.is_pinned),
        created_at: String(r.created_at),
        updated_at: String(r.updated_at)
      }));
    }

    return this.memoryReports.get(protestId) || [];
  }

  private recordStatusHistory(params: {
    protest_id: string;
    from_status: ProtestStatus | null;
    to_status: ProtestStatus;
    reason: string | null;
    user?: UserProfile;
  }): void {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const history: ProtestStatusHistory = {
      id,
      protest_id: params.protest_id,
      from_status: params.from_status,
      to_status: params.to_status,
      reason: params.reason,
      changed_by_id: params.user?.id || "00000000-0000-0000-0000-000000000000",
      changed_by_name: params.user?.name || "System",
      created_at: now
    };

    if (this.db) {
      this.db.prepare(`
        INSERT INTO protest_status_history (
          id, protest_id, from_status, to_status, reason, changed_by_id, changed_by_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        history.id,
        history.protest_id,
        history.from_status,
        history.to_status,
        history.reason,
        history.changed_by_id,
        history.changed_by_name,
        history.created_at
      );
    } else {
      const list = this.memoryHistory.get(params.protest_id) || [];
      list.unshift(history);
      this.memoryHistory.set(params.protest_id, list);
    }
  }

  async getStatusHistory(protestId: string): Promise<ProtestStatusHistory[]> {
    if (isSupabaseConfigured()) {
      try {
        return await fetchStatusHistoryFromSupabase(protestId);
      } catch (err) {
        console.error("[ProtestDataStore] Supabase getStatusHistory failed, falling back to local SQLite:", err);
      }
    }
    return this.getStatusHistoryLocal(protestId);
  }

  getStatusHistoryLocal(protestId: string): ProtestStatusHistory[] {
    this.init();
    if (this.db) {
      const rows = this.db.prepare(`
        SELECT * FROM protest_status_history
        WHERE protest_id = ?
        ORDER BY created_at DESC
      `).all(protestId) as Array<Record<string, unknown>>;

      return rows.map((r) => ({
        id: String(r.id),
        protest_id: String(r.protest_id),
        from_status: r.from_status as ProtestStatus | null,
        to_status: r.to_status as ProtestStatus,
        reason: r.reason ? String(r.reason) : null,
        changed_by_id: String(r.changed_by_id),
        changed_by_name: String(r.changed_by_name),
        created_at: String(r.created_at)
      }));
    }

    return this.memoryHistory.get(protestId) || [];
  }

  async linkCamera(
    input: {
      protest_id: string;
      point_id?: string | null;
      camera_id: string;
      notes?: string | null;
      is_recommended?: boolean;
    },
    user: UserProfile
  ): Promise<ProtestCameraLink | null> {
    if (isSupabaseConfigured()) {
      try {
        const cctvStore = getDataStore();
        const camera = cctvStore.getCameraById(input.camera_id);
        const protest = await this.getProtestById(input.protest_id);
        let distanceMeters = 0;
        if (input.point_id) {
          const pt = await this.getPointById(input.point_id);
          if (pt && pt.latitude != null && pt.longitude != null && camera) {
            distanceMeters = calculateDistanceMeters(
              pt.latitude,
              pt.longitude,
              camera.latitude,
              camera.longitude
            );
          }
        } else if (protest && protest.validated_lat != null && protest.validated_lng != null && camera) {
          distanceMeters = calculateDistanceMeters(
            protest.validated_lat,
            protest.validated_lng,
            camera.latitude,
            camera.longitude
          );
        }
        const res = await linkCameraInSupabase({
          protest_id: input.protest_id,
          point_id: input.point_id,
          camera_id: input.camera_id,
          camera_name: camera?.name || input.camera_id,
          camera_stream_url: camera?.stream_url,
          camera_protocol: camera?.protocol,
          camera_status: camera?.status,
          distance_meters: distanceMeters,
          notes: input.notes,
          is_recommended: input.is_recommended,
          linked_by_id: user.id,
          linked_by_name: user.name
        });
        if (this.db) {
          try { this.linkCameraLocal(input, user); } catch {}
        }
        return res;
      } catch (err) {
        console.error("[ProtestDataStore] Supabase linkCamera failed:", err);
        throw err;
      }
    }
    return this.linkCameraLocal(input, user);
  }

  linkCameraLocal(
    input: {
      protest_id: string;
      point_id?: string | null;
      camera_id: string;
      notes?: string | null;
      is_recommended?: boolean;
    },
    user: UserProfile
  ): ProtestCameraLink | null {
    const cctvStore = getDataStore();
    const camera = cctvStore.getCameraById(input.camera_id);
    const protest = this.getProtestByIdLocal(input.protest_id);
    if (!protest) return null;

    let distanceMeters = 0;
    if (input.point_id) {
      const pt = this.getPointByIdLocal(input.point_id);
      if (pt && pt.latitude != null && pt.longitude != null && camera) {
        distanceMeters = calculateDistanceMeters(
          pt.latitude,
          pt.longitude,
          camera.latitude,
          camera.longitude
        );
      }
    } else if (protest.validated_lat != null && protest.validated_lng != null && camera) {
      distanceMeters = calculateDistanceMeters(
        protest.validated_lat,
        protest.validated_lng,
        camera.latitude,
        camera.longitude
      );
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const link: ProtestCameraLink = {
      id,
      protest_id: input.protest_id,
      point_id: input.point_id || null,
      camera_id: camera?.id || input.camera_id,
      camera_name: camera?.name || input.camera_id,
      camera_stream_url: camera?.stream_url || "",
      camera_protocol: camera?.protocol || "HLS",
      camera_status: camera?.status || "ONLINE",
      distance_meters: distanceMeters,
      notes: input.notes || null,
      is_recommended: input.is_recommended || false,
      linked_by_id: user.id,
      linked_by_name: user.name,
      created_at: now,
      camera
    };

    if (this.db) {
      this.db.prepare(`
        INSERT INTO protest_camera_links (
          id, protest_id, point_id, camera_id, camera_name, camera_stream_url, camera_protocol,
          camera_status, distance_meters, notes, is_recommended, linked_by_id, linked_by_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(protest_id, camera_id) DO UPDATE SET
          point_id = excluded.point_id,
          distance_meters = excluded.distance_meters,
          notes = excluded.notes,
          camera_status = excluded.camera_status
      `).run(
        link.id,
        link.protest_id,
        link.point_id || null,
        link.camera_id,
        link.camera_name,
        link.camera_stream_url || null,
        link.camera_protocol || null,
        link.camera_status || null,
        link.distance_meters,
        link.notes || null,
        link.is_recommended ? 1 : 0,
        link.linked_by_id,
        link.linked_by_name,
        link.created_at
      );
    } else {
      const targetCamId = camera?.id || input.camera_id;
      const list = this.memoryLinks.get(input.protest_id) || [];
      const filtered = list.filter((l) => l.camera_id !== targetCamId);
      filtered.push(link);
      this.memoryLinks.set(input.protest_id, filtered);
    }

    return link;
  }

  async unlinkCamera(protestId: string, cameraId: string): Promise<boolean> {
    if (isSupabaseConfigured()) {
      try {
        const res = await unlinkCameraInSupabase(protestId, cameraId);
        if (this.db) {
          try { this.unlinkCameraLocal(protestId, cameraId); } catch {}
        }
        return res;
      } catch (err) {
        console.error("[ProtestDataStore] Supabase unlinkCamera failed:", err);
        throw err;
      }
    }
    return this.unlinkCameraLocal(protestId, cameraId);
  }

  unlinkCameraLocal(protestId: string, cameraId: string): boolean {
    this.init();
    if (this.db) {
      const res = this.db.prepare("DELETE FROM protest_camera_links WHERE protest_id = ? AND camera_id = ?").run(protestId, cameraId);
      return res.changes > 0;
    }
    const list = this.memoryLinks.get(protestId) || [];
    const filtered = list.filter((l) => l.camera_id !== cameraId);
    this.memoryLinks.set(protestId, filtered);
    return true;
  }

  async getCameraLinks(protestId: string): Promise<ProtestCameraLink[]> {
    if (isSupabaseConfigured()) {
      try {
        return await fetchCameraLinksFromSupabase(protestId);
      } catch (err) {
        console.error("[ProtestDataStore] Supabase getCameraLinks failed, falling back to local SQLite:", err);
      }
    }
    return this.getCameraLinksLocal(protestId);
  }

  private resolveLinkRowWithCamera(
    r: Record<string, unknown>,
    getStore: () => ReturnType<typeof getDataStore> = getDataStore
  ): ProtestCameraLink | null {
    const camId = r.camera_id != null ? String(r.camera_id).trim() : "";
    const protestId = r.protest_id != null ? String(r.protest_id).trim() : "";
    if (!camId || !protestId) return null;

    const hasStoredName = Boolean(r.camera_name && String(r.camera_name).trim());
    const hasStoredStream = Boolean(r.camera_stream_url && String(r.camera_stream_url).trim());
    const cam = hasStoredName && hasStoredStream ? undefined : getStore().getCameraById(camId);
    const camName = r.camera_name ? String(r.camera_name) : cam?.name || camId;
    const streamUrl = r.camera_stream_url ? String(r.camera_stream_url) : cam?.stream_url || undefined;
    const protocol = r.camera_protocol ? String(r.camera_protocol) : cam?.protocol || undefined;
    const status = r.camera_status ? String(r.camera_status) : cam?.status || "ONLINE";
    const createdAt = r.created_at ? String(r.created_at) : new Date().toISOString();

    return {
      id: String(r.id),
      protest_id: protestId,
      point_id: r.point_id ? String(r.point_id) : null,
      camera_id: camId,
      camera_name: camName,
      camera_stream_url: streamUrl,
      camera_protocol: protocol,
      camera_status: status,
      distance_meters: Number(r.distance_meters || 0),
      notes: r.notes ? String(r.notes) : null,
      is_recommended: Boolean(r.is_recommended),
      linked_by_id: r.linked_by_id ? String(r.linked_by_id) : "system",
      linked_by_name: r.linked_by_name ? String(r.linked_by_name) : "Operator SCC",
      created_at: createdAt,
      camera: cam || {
        id: camId,
        name: camName,
        province_id: "",
        province_name: "",
        city_id: "",
        city_name: "",
        source_id: "",
        source_name: "",
        location: "",
        latitude: 0,
        longitude: 0,
        stream_url: streamUrl || "",
        source_url: "",
        protocol: (protocol as any) || "HLS",
        status: (status as any) || "ONLINE",
        last_checked_at: createdAt,
        created_at: createdAt,
        updated_at: createdAt
      }
    };
  }

  /**
   * Batch-attaches valid linked CCTV records from `protest_camera_links` to an array of ProtestEvents
   * in a single query without N+1 overhead.
   */
  attachCameraLinksLocal(protests: ProtestEvent[]): void {
    if (!protests || protests.length === 0) return;
    this.init();

    let cachedStore: ReturnType<typeof getDataStore> | null = null;
    const getLazyStore = () => (cachedStore ??= getDataStore());

    if (this.db) {
      const protestIds = Array.from(new Set(protests.map((p) => p.id).filter(Boolean)));
      if (protestIds.length === 0) return;

      const placeholders = protestIds.map(() => "?").join(", ");
      const rows = this.db
        .prepare(`SELECT * FROM protest_camera_links WHERE protest_id IN (${placeholders}) ORDER BY distance_meters ASC`)
        .all(...protestIds) as Array<Record<string, unknown>>;

      if (rows.length === 0) {
        for (const p of protests) {
          p.camera_links = [];
        }
        return;
      }

      const linksByProtest = new Map<string, ProtestCameraLink[]>();
      const seenPerProtest = new Map<string, Set<string>>();

      for (const r of rows) {
        const link = this.resolveLinkRowWithCamera(r, getLazyStore);
        if (!link) continue;

        let seen = seenPerProtest.get(link.protest_id);
        if (!seen) {
          seen = new Set<string>();
          seenPerProtest.set(link.protest_id, seen);
        }
        if (seen.has(link.camera_id)) continue;
        seen.add(link.camera_id);

        const list = linksByProtest.get(link.protest_id) || [];
        list.push(link);
        linksByProtest.set(link.protest_id, list);
      }

      for (const p of protests) {
        p.camera_links = linksByProtest.get(p.id) || [];
      }
      return;
    }

    for (const p of protests) {
      p.camera_links = this.getCameraLinksLocal(p.id);
    }
  }

  getCameraLinksLocal(protestId: string, pointId?: string): ProtestCameraLink[] {
    this.init();
    let cachedStore: ReturnType<typeof getDataStore> | null = null;
    const getLazyStore = () => (cachedStore ??= getDataStore());

    if (this.db) {
      let query = `
        SELECT * FROM protest_camera_links
        WHERE protest_id = ?
      `;
      const params: any[] = [protestId];
      if (pointId) {
        query += ` AND (point_id = ? OR point_id IS NULL)`;
        params.push(pointId);
      }
      query += ` ORDER BY distance_meters ASC`;

      const rows = this.db.prepare(query).all(...params) as Array<Record<string, unknown>>;
      if (rows.length === 0) return [];

      const seen = new Set<string>();
      const results: ProtestCameraLink[] = [];

      for (const r of rows) {
        const link = this.resolveLinkRowWithCamera(r, getLazyStore);
        if (!link || seen.has(link.camera_id)) continue;
        seen.add(link.camera_id);
        results.push(link);
      }

      return results;
    }

    const rawList = this.memoryLinks.get(protestId) || [];
    const filtered = pointId ? rawList.filter((l) => !l.point_id || l.point_id === pointId) : rawList;
    if (filtered.length === 0) return [];

    const seen = new Set<string>();
    const results: ProtestCameraLink[] = [];

    for (const l of filtered) {
      const link = this.resolveLinkRowWithCamera(l as unknown as Record<string, unknown>, getLazyStore);
      if (!link || seen.has(link.camera_id)) continue;
      seen.add(link.camera_id);
      results.push(link);
    }
    return results;
  }

  /**
   * Spatial CCTV Recommendation Engine:
   * Finds the nearest cameras from the 23,356 CCTV catalog to a given coordinate.
   */
  getNearbyCamerasForCoordinates(
    lat: number,
    lng: number,
    radiusMeters = 5000,
    limit = 10
  ): Array<any> {
    const cctvStore = getDataStore();
    const allCameras = cctvStore.getAllCameras();
    const matches: Array<any> = [];

    // Pre-filter bounding box (~0.05 degrees ~ 5.5km)
    const latDelta = radiusMeters / 111000;
    const lngDelta = radiusMeters / (111000 * Math.cos((lat * Math.PI) / 180));

    for (const cam of allCameras) {
      if (
        Math.abs(cam.latitude - lat) <= latDelta &&
        Math.abs(cam.longitude - lng) <= lngDelta
      ) {
        const d = calculateDistanceMeters(lat, lng, cam.latitude, cam.longitude);
        if (d <= radiusMeters) {
          matches.push({
            id: cam.id,
            name: cam.name,
            location: cam.location,
            latitude: cam.latitude,
            longitude: cam.longitude,
            city_id: cam.city_id,
            city_name: cam.city_name,
            source_id: cam.source_id,
            source_name: cam.source_name,
            stream_url: cam.stream_url,
            status: cam.status,
            distance_meters: Math.round(d),
            camera: cam
          });
        }
      }
    }

    matches.sort((a, b) => a.distance_meters - b.distance_meters);
    return matches.slice(0, limit);
  }

  // ---------------------------------------------------------------------------
  // Idempotent Excel Synchronization
  // ---------------------------------------------------------------------------

  /**
   * Upsert records parsed from OneDrive worksheet 'NEW UNRAS 2022-2026'
   * CRITICAL GUARANTEE: Never overwrites operator-managed fields!
   */
  async upsertFromExcelBatch(
    records: Array<{
      id_kejadian: string;
      kode_unras: string;
      tanggal: string;
      waktu_mulai?: string | null;
      waktu_selesai?: string | null;
      event_datetime?: string | null;
      lokasi: string;
      titik_kumpul?: string | null;
      sasaran_aksi?: string | null;
      isu_tuntutan: string;
      estimasi_massa_source?: number | null;
      organisasi_kelompok?: string | null;
      korlap_pimpinan?: string | null;
      wilayah_hukum?: string | null;
      provinsi?: string | null;
      kota_kabupaten?: string | null;
      keterangan_source?: string | null;
      raw_source_payload?: Record<string, unknown>;
    }>
  ): Promise<{
    processed: number;
    created: number;
    updated: number;
    skipped: number;
    failed?: number;
    error?: string | null;
    insertedByDate?: Record<string, number>;
  }> {
    if (isSupabaseConfigured()) {
      try {
        const res = await upsertExcelBatchInSupabase(records as any);
        if (this.db) {
          try { this.upsertFromExcelBatchLocal(records); } catch {}
        }
        return {
          processed: res.inserted + res.updated + res.skipped + (res.failed || 0),
          created: res.inserted,
          updated: res.updated,
          skipped: res.skipped,
          failed: res.failed,
          error: res.error
        };
      } catch (err) {
        console.error("[ProtestDataStore] Supabase upsertExcelBatch failed:", err);
        throw err;
      }
    }
    return this.upsertFromExcelBatchLocal(records);
  }

  upsertFromExcelBatchLocal(
    records: Array<{
      id_kejadian: string;
      kode_unras: string;
      tanggal: string;
      waktu_mulai?: string | null;
      waktu_selesai?: string | null;
      event_datetime?: string | null;
      lokasi: string;
      titik_kumpul?: string | null;
      sasaran_aksi?: string | null;
      isu_tuntutan: string;
      estimasi_massa_source?: number | null;
      organisasi_kelompok?: string | null;
      korlap_pimpinan?: string | null;
      wilayah_hukum?: string | null;
      provinsi?: string | null;
      kota_kabupaten?: string | null;
      keterangan_source?: string | null;
      raw_source_payload?: Record<string, unknown>;
    }>
  ): {
    processed: number;
    created: number;
    updated: number;
    skipped: number;
    insertedByDate: Record<string, number>;
  } {
    let created = 0;
    let updated = 0;
    let skipped = 0;
    const insertedByDate: Record<string, number> = {};
    const now = new Date().toISOString();

    for (const rec of records) {
      if (!rec.id_kejadian || !rec.isu_tuntutan || !rec.lokasi) {
        skipped++;
        continue;
      }

      const existing =
        (rec.kode_unras ? this.getProtestByIdLocal(rec.kode_unras) : null) ||
        this.getProtestByIdLocal(rec.id_kejadian);

      if (existing) {
        // FULL OVERWRITE FOR MATCHED RECORD (Strictly preserving immutable existing.id_kejadian and existing.kode_unras)
        const updates: Partial<ProtestEvent> = {
          ...rec,
          id: existing.id,
          id_kejadian: existing.id_kejadian,
          kode_unras: existing.kode_unras || rec.kode_unras
        };
        if ((rec as any).redaksi !== undefined) {
          updates.redaksi = (rec as any).redaksi;
          updates.editorial_draft = (rec as any).redaksi;
        }
        this.updateProtestLocal(existing.id, updates, { id: 'system-excel-sync', name: 'Excel Inbound Sync', email: 'system@scc.go.id', role: 'admin' });
        updated++;
        continue;
      }

      // CREATE NEW PROTEST FROM EXCEL
      const id = crypto.randomUUID();
      const newEvent: ProtestEvent = {
        id,
        id_kejadian: rec.id_kejadian,
        kode_unras: rec.kode_unras || "",
        tanggal: rec.tanggal,
        waktu_mulai: rec.waktu_mulai || null,
        waktu_selesai: rec.waktu_selesai || null,
        event_datetime: rec.event_datetime || null,
        lokasi: rec.lokasi,
        titik_kumpul: rec.titik_kumpul || null,
        sasaran_aksi: rec.sasaran_aksi || null,
        isu_tuntutan: rec.isu_tuntutan,
        estimasi_massa_source: rec.estimasi_massa_source ?? null,
        organisasi_kelompok: rec.organisasi_kelompok || null,
        korlap_pimpinan: rec.korlap_pimpinan || null,
        wilayah_hukum: rec.wilayah_hukum || null,
        provinsi: rec.provinsi || null,
        kota_kabupaten: rec.kota_kabupaten || null,
        keterangan_source: rec.keterangan_source || null,
        raw_source_payload: rec.raw_source_payload || {},
        status: (rec as any).status || "scheduled",
        status_sumber: (rec as any).status_sumber || null,
        urgency: (rec.estimasi_massa_source && rec.estimasi_massa_source >= 1000) ? "high" : "medium",
        category_id: null,
        category_name: null,
        validated_lat: null,
        validated_lng: null,
        has_coordinates: false,
        actual_crowd_size: null,
        situation_summary: null,
        editorial_draft: (rec as any).redaksi || null,
        editorial_final: null,
        is_archived: false,
        completed_at: null,
        completed_by_id: null,
        completed_by_name: null,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        last_synced_at: now,
        keterangan_dampak: (rec as any).keterangan_dampak || null,
        nama_pelapor: (rec as any).nama_pelapor || null,
        info_awal: (rec as any).info_awal || null,
        tindak_lanjut: (rec as any).tindak_lanjut || null,
        progres_asistensi: (rec as any).progres_asistensi || null,
        realisasi: (rec as any).realisasi || null,
        tujuan: (rec as any).tujuan || null,
        jarak_lokasi_unras: (rec as any).jarak_lokasi_unras || null,
        redaksi: (rec as any).redaksi || null,
        kp_kpw: (rec as any).kp_kpw || null
      };

      if (this.db) {
        try {
          this.db.prepare(`
            INSERT INTO protests (
              id, id_kejadian, kode_unras, tanggal, waktu_mulai, waktu_selesai, event_datetime,
              lokasi, titik_kumpul, sasaran_aksi, isu_tuntutan, estimasi_massa_source,
              organisasi_kelompok, korlap_pimpinan, wilayah_hukum, provinsi, kota_kabupaten,
              keterangan_source, raw_source_payload, status, urgency, category_id,
              validated_lat, validated_lng, has_coordinates, actual_crowd_size, situation_summary,
              editorial_draft, editorial_final, is_archived, completed_at, completed_by_id,
              completed_by_name, created_at, updated_at, deleted_at, last_synced_at,
              regional, kategori_isu, dampak, status_sumber,
              keterangan_dampak, nama_pelapor, info_awal, tindak_lanjut, progres_asistensi, realisasi,
              tujuan, jarak_lokasi_unras, redaksi, kp_kpw
            ) VALUES (
              ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?,
              ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?
            )
          `).run(
            newEvent.id,
            newEvent.id_kejadian,
            newEvent.kode_unras,
            newEvent.tanggal,
            newEvent.waktu_mulai,
            newEvent.waktu_selesai,
            newEvent.event_datetime || null,
            newEvent.lokasi,
            newEvent.titik_kumpul,
            newEvent.sasaran_aksi,
            newEvent.isu_tuntutan,
            newEvent.estimasi_massa_source,
            newEvent.organisasi_kelompok,
            newEvent.korlap_pimpinan,
            newEvent.wilayah_hukum,
            newEvent.provinsi,
            newEvent.kota_kabupaten,
            newEvent.keterangan_source,
            JSON.stringify(newEvent.raw_source_payload || {}),
            newEvent.status,
            newEvent.urgency,
            newEvent.category_id,
            newEvent.validated_lat,
            newEvent.validated_lng,
            newEvent.has_coordinates ? 1 : 0,
            newEvent.actual_crowd_size,
            newEvent.situation_summary,
            newEvent.editorial_draft,
            newEvent.editorial_final,
            newEvent.is_archived ? 1 : 0,
            newEvent.completed_at,
            newEvent.completed_by_id,
            newEvent.completed_by_name,
            newEvent.created_at,
            newEvent.updated_at,
            newEvent.deleted_at,
            newEvent.last_synced_at,
            (rec as any).regional ?? null,
            (rec as any).kategori_isu ?? null,
            (rec as any).dampak ?? null,
            newEvent.status_sumber ?? null,
            (rec as any).keterangan_dampak ?? null,
            (rec as any).nama_pelapor ?? null,
            (rec as any).info_awal ?? null,
            (rec as any).tindak_lanjut ?? null,
            (rec as any).progres_asistensi ?? null,
            (rec as any).realisasi ?? null,
            (rec as any).tujuan ?? null,
            (rec as any).jarak_lokasi_unras ?? null,
            (rec as any).redaksi ?? null,
            (rec as any).kp_kpw ?? null
          );
          created++;
          const tgl = rec.tanggal || (rec.event_datetime ? rec.event_datetime.slice(0, 10) : "unknown");
          insertedByDate[tgl] = (insertedByDate[tgl] || 0) + 1;

          // Register canonical identity and fingerprints in registry
          const idEntries: IdentityRegistryEntry[] = [
            {
              id: crypto.randomUUID(),
              canonical_id: rec.id_kejadian,
              identity_type: "alias",
              identity_key: `ID:${rec.id_kejadian}`,
              event_date: tgl,
              confidence: "confirmed"
            }
          ];
          if (rec.kode_unras) {
            const cleanKode = String(rec.kode_unras).trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
            if (cleanKode) {
              idEntries.push({
                id: crypto.randomUUID(),
                canonical_id: rec.id_kejadian,
                identity_type: "source_id",
                identity_key: `UNRAS:${cleanKode}`,
                event_date: tgl,
                confidence: "confirmed"
              });
              idEntries.push({
                id: crypto.randomUUID(),
                canonical_id: rec.id_kejadian,
                identity_type: "source_id",
                identity_key: `SRC:${cleanKode}`,
                event_date: tgl,
                confidence: "confirmed"
              });
            }
          }

          const idStmt = this.db.prepare(`
            INSERT OR IGNORE INTO unras_identity_registry
            (id, canonical_id, identity_type, identity_key, event_date, confidence, metadata, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `);
          for (const ie of idEntries) {
            try {
              idStmt.run(ie.id, ie.canonical_id, ie.identity_type, ie.identity_key, ie.event_date, ie.confidence, "{}", now);
            } catch {}
          }
        } catch (insertErr: any) {
          const msg = String(insertErr?.message || "");
          if (msg.includes("UNIQUE constraint failed") || msg.includes("duplicate") || msg.includes("conflict")) {
            try {
              const existingRow = this.db.prepare(
                `SELECT id, kode_unras FROM protests WHERE id_kejadian = ? OR (kode_unras IS NOT NULL AND kode_unras = ?) LIMIT 1`
              ).get(rec.id_kejadian, rec.kode_unras) as any;
              if (existingRow && existingRow.id) {
                const updates: Partial<ProtestEvent> = {
                  ...rec,
                  id: existingRow.id,
                  kode_unras: existingRow.kode_unras
                };
                if ((rec as any).redaksi !== undefined) {
                  updates.redaksi = (rec as any).redaksi;
                  updates.editorial_draft = (rec as any).redaksi;
                }
                this.updateProtestLocal(existingRow.id, updates, { id: 'system-excel-sync', name: 'Excel Inbound Sync', email: 'system@scc.go.id', role: 'admin' });
                updated++;
              } else {
                skipped++;
              }
            } catch {
              skipped++;
            }
          } else {
            throw insertErr;
          }
        }
      } else {
        this.memoryEvents.set(newEvent.id, newEvent);
        created++;
        const tgl = rec.tanggal || (rec.event_datetime ? rec.event_datetime.slice(0, 10) : "unknown");
        insertedByDate[tgl] = (insertedByDate[tgl] || 0) + 1;

        const fpExact = generateExactFingerprint(tgl, rec.lokasi, rec.organisasi_kelompok, rec.isu_tuntutan);
        const fpSem = generateSemanticFingerprint(tgl, rec.organisasi_kelompok, rec.isu_tuntutan);
        const srcKey = generateSourceKey(rec.kode_unras, rec.lokasi);

        this.memoryIdentityRegistry.set(`ID:${rec.id_kejadian}`, {
          id: crypto.randomUUID(),
          canonical_id: rec.id_kejadian,
          identity_type: "alias",
          identity_key: `ID:${rec.id_kejadian}`,
          event_date: tgl,
          confidence: "confirmed"
        });
        this.memoryIdentityRegistry.set(fpExact, {
          id: crypto.randomUUID(),
          canonical_id: rec.id_kejadian,
          identity_type: "fingerprint_exact",
          identity_key: fpExact,
          event_date: tgl,
          confidence: "confirmed"
        });
        if (fpSem) {
          this.memoryIdentityRegistry.set(fpSem, {
            id: crypto.randomUUID(),
            canonical_id: rec.id_kejadian,
            identity_type: "fingerprint_semantic",
            identity_key: fpSem,
            event_date: tgl,
            confidence: "confirmed"
          });
        }
        if (srcKey) {
          this.memoryIdentityRegistry.set(srcKey, {
            id: crypto.randomUUID(),
            canonical_id: rec.id_kejadian,
            identity_type: "source_id",
            identity_key: srcKey,
            event_date: tgl,
            confidence: "confirmed"
          });
        }
      }
    }

    return {
      processed: records.length,
      created,
      updated,
      skipped,
      insertedByDate
    };
  }

  // ---------------------------------------------------------------------------
  // Identity Registry & Review Queue
  // ---------------------------------------------------------------------------

  async getAllIdentityKeys(): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (isSupabaseConfigured()) {
      try {
        const supaMap = await fetchIdentityKeysFromSupabase();
        for (const [k, v] of supaMap.entries()) {
          map.set(k, v);
        }
        return map;
      } catch (err) {
        console.warn("[ProtestDataStore] Supabase getAllIdentityKeys failed, fallback to local:", err);
      }
    }

    this.init();
    if (this.db) {
      try {
        const rows = this.db.prepare("SELECT identity_key, canonical_id FROM unras_identity_registry").all() as Array<{ identity_key: string; canonical_id: string }>;
        for (const r of rows) {
          map.set(r.identity_key, r.canonical_id);
        }
        const protests = this.db.prepare("SELECT id_kejadian, kode_unras FROM protests WHERE deleted_at IS NULL").all() as Array<{ id_kejadian: string; kode_unras: string | null }>;
        for (const p of protests) {
          if (p.id_kejadian) {
            map.set(`ID:${p.id_kejadian}`, p.id_kejadian);
          }
          if (p.kode_unras) {
            const clean = String(p.kode_unras).trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
            if (clean) {
              map.set(`UNRAS:${clean}`, p.id_kejadian);
              map.set(`SRC:${clean}`, p.id_kejadian);
            }
          }
        }
      } catch (err) {
        console.warn("[ProtestDataStore] getAllIdentityKeys error:", err);
      }
    } else {
      for (const [key, entry] of this.memoryIdentityRegistry.entries()) {
        map.set(key, entry.canonical_id);
      }
    }
    return map;
  }

  async getProtestsByDate(dateStr: string): Promise<ExistingProtestComparisonItem[]> {
    if (isSupabaseConfigured()) {
      try {
        const supaProtests = await fetchProtestsByDateFromSupabase(dateStr);
        if (supaProtests && supaProtests.length > 0) {
          return supaProtests;
        }
      } catch (err) {
        console.warn("[ProtestDataStore] Supabase getProtestsByDate failed, fallback to local:", err);
      }
    }

    if (this.db) {
      try {
        const rows = this.db.prepare(`
          SELECT id, id_kejadian, kode_unras, tanggal, lokasi, organisasi_kelompok, isu_tuntutan, created_at
          FROM protests
          WHERE tanggal = ? AND deleted_at IS NULL
        `).all(dateStr) as unknown as ExistingProtestComparisonItem[];
        return rows;
      } catch (err) {
        console.warn("[ProtestDataStore] getProtestsByDate error:", err);
        return [];
      }
    } else {
      const items: ExistingProtestComparisonItem[] = [];
      for (const p of this.memoryEvents.values()) {
        if (p.tanggal === dateStr && !p.deleted_at) {
          items.push({
            id: p.id,
            id_kejadian: p.id_kejadian,
            kode_unras: p.kode_unras,
            tanggal: p.tanggal,
            lokasi: p.lokasi,
            organisasi_kelompok: p.organisasi_kelompok,
            isu_tuntutan: p.isu_tuntutan,
            created_at: p.created_at
          });
        }
      }
      return items;
    }
  }

  async registerIdentityEntries(entries: IdentityRegistryEntry[]): Promise<void> {
    const now = new Date().toISOString();
    if (isSupabaseConfigured()) {
      try {
        await registerIdentityEntriesInSupabase(entries);
      } catch (err) {
        console.warn("[ProtestDataStore] Supabase registerIdentityEntries warning:", err);
      }
    }

    if (this.db) {
      try {
        const stmt = this.db.prepare(`
          INSERT OR IGNORE INTO unras_identity_registry
          (id, canonical_id, identity_type, identity_key, event_date, confidence, metadata, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const entry of entries) {
          stmt.run(
            entry.id || crypto.randomUUID(),
            entry.canonical_id,
            entry.identity_type,
            entry.identity_key,
            entry.event_date,
            entry.confidence || "confirmed",
            JSON.stringify(entry.metadata || {}),
            entry.created_at || now
          );
        }
      } catch (err) {
        console.warn("[ProtestDataStore] registerIdentityEntries error:", err);
      }
    } else {
      for (const entry of entries) {
        if (!this.memoryIdentityRegistry.has(entry.identity_key)) {
          this.memoryIdentityRegistry.set(entry.identity_key, {
            ...entry,
            id: entry.id || crypto.randomUUID(),
            created_at: entry.created_at || now
          });
        }
      }
    }
  }

  async addToReviewQueue(item: ReviewQueueItem): Promise<void> {
    if (this.db) {
      try {
        this.db.prepare(`
          INSERT INTO unras_review_queue
          (id, source_row_hash, tanggal, waktu, lokasi, organisasi_kelompok, isu_tuntutan, raw_payload, ambiguity_reason, matched_canonical_id, similarity_score, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          item.id,
          item.source_row_hash,
          item.tanggal,
          item.waktu || null,
          item.lokasi,
          item.organisasi_kelompok || null,
          item.isu_tuntutan,
          JSON.stringify(item.raw_payload || {}),
          item.ambiguity_reason,
          item.matched_canonical_id || null,
          item.similarity_score ?? null,
          item.status || "pending_review",
          item.created_at
        );
      } catch (err) {
        console.warn("[ProtestDataStore] addToReviewQueue error:", err);
      }
    } else {
      this.memoryReviewQueue.set(item.id, item);
    }
  }

  async getReviewQueue(filter?: { status?: string }): Promise<ReviewQueueItem[]> {
    if (this.db) {
      try {
        let query = "SELECT * FROM unras_review_queue";
        const params: any[] = [];
        if (filter?.status) {
          query += " WHERE status = ?";
          params.push(filter.status);
        }
        query += " ORDER BY created_at DESC";
        const rows = this.db.prepare(query).all(...params) as any[];
        return rows.map((r) => ({
          ...r,
          raw_payload: typeof r.raw_payload === "string" ? JSON.parse(r.raw_payload) : (r.raw_payload || {})
        }));
      } catch (err) {
        console.warn("[ProtestDataStore] getReviewQueue error:", err);
        return [];
      }
    } else {
      let items = Array.from(this.memoryReviewQueue.values());
      if (filter?.status) {
        items = items.filter((i) => i.status === filter.status);
      }
      return items.sort((a, b) => b.created_at.localeCompare(a.created_at));
    }
  }

  // ---------------------------------------------------------------------------
  // Sync Logs
  // ---------------------------------------------------------------------------

  async createSyncLog(initial: {
    id?: string;
    started_at?: string;
    completed_at?: string | null;
    period_start?: string | null;
    period_end?: string | null;
    status?: ProtestSyncLog["status"];
    triggered_by: ProtestSyncLog["triggered_by"];
    triggered_by_user?: string | null;
    source_worksheet?: string;
    records_received?: number;
    records_processed?: number;
    records_created?: number;
    records_updated?: number;
    records_skipped?: number;
    records_failed?: number;
    error_details?: string | null;
    duration_ms?: number | null;
  }): Promise<ProtestSyncLog> {
    if (isSupabaseConfigured()) {
      const id = initial.id || crypto.randomUUID();
      const now = initial.started_at || new Date().toISOString();
      const remoteLog: ProtestSyncLog = {
        id,
        started_at: now,
        completed_at: initial.completed_at || null,
        period_start: initial.period_start || null,
        period_end: initial.period_end || null,
        status: initial.status || "running",
        triggered_by: initial.triggered_by,
        triggered_by_user: initial.triggered_by_user || null,
        source_worksheet: initial.source_worksheet || "NEW UNRAS 2022-2026",
        records_received: initial.records_received || 0,
        records_processed: initial.records_processed || 0,
        records_created: initial.records_created || 0,
        records_updated: initial.records_updated || 0,
        records_skipped: initial.records_skipped || 0,
        records_failed: initial.records_failed || 0,
        error_details: initial.error_details || null,
        duration_ms: initial.duration_ms ?? null
      };
      try {
        await createSyncLogInSupabase(remoteLog);
      } catch (err) {
        console.error("[ProtestDataStore] Supabase createSyncLog failed:", err);
      }
      if (this.db) {
        try { this.createSyncLogLocal({ ...initial, id, started_at: now }); } catch {}
      }
      return remoteLog;
    }
    return this.createSyncLogLocal(initial);
  }

  createSyncLogLocal(initial: {
    id?: string;
    started_at?: string;
    completed_at?: string | null;
    period_start?: string | null;
    period_end?: string | null;
    status?: ProtestSyncLog["status"];
    triggered_by: ProtestSyncLog["triggered_by"];
    triggered_by_user?: string | null;
    source_worksheet?: string;
    records_received?: number;
    records_processed?: number;
    records_created?: number;
    records_updated?: number;
    records_skipped?: number;
    records_failed?: number;
    error_details?: string | null;
    duration_ms?: number | null;
  }): ProtestSyncLog {
    this.init();
    const id = initial.id || crypto.randomUUID();
    const now = initial.started_at || new Date().toISOString();
    const log: ProtestSyncLog = {
      id,
      started_at: now,
      completed_at: initial.completed_at || null,
      period_start: initial.period_start || null,
      period_end: initial.period_end || null,
      status: initial.status || "running",
      triggered_by: initial.triggered_by,
      triggered_by_user: initial.triggered_by_user || null,
      source_worksheet: initial.source_worksheet || "NEW UNRAS 2022-2026",
      records_received: initial.records_received || 0,
      records_processed: initial.records_processed || 0,
      records_created: initial.records_created || 0,
      records_updated: initial.records_updated || 0,
      records_skipped: initial.records_skipped || 0,
      records_failed: initial.records_failed || 0,
      error_details: initial.error_details || null,
      duration_ms: initial.duration_ms ?? null
    };

    if (this.db) {
      this.db.prepare(`
        INSERT INTO protest_sync_logs (
          id, started_at, completed_at, period_start, period_end, status, triggered_by, triggered_by_user,
          source_worksheet, records_received, records_processed, records_created, records_updated, records_skipped,
          records_failed, error_details, duration_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        log.id,
        log.started_at,
        log.completed_at || null,
        log.period_start || null,
        log.period_end || null,
        log.status,
        log.triggered_by,
        log.triggered_by_user || null,
        log.source_worksheet,
        log.records_received || 0,
        log.records_processed,
        log.records_created,
        log.records_updated,
        log.records_skipped,
        log.records_failed || 0,
        log.error_details || null,
        log.duration_ms ?? null
      );
    } else {
      this.memorySyncLogs.unshift(log);
    }

    return log;
  }

  async updateSyncLog(
    id: string,
    updates: Partial<ProtestSyncLog>
  ): Promise<ProtestSyncLog | null> {
    if (isSupabaseConfigured()) {
      try {
        await updateSyncLogInSupabase(id, updates);
      } catch (err) {
        console.error("[ProtestDataStore] Supabase updateSyncLog failed:", err);
      }
      return this.db ? this.updateSyncLogLocal(id, updates) : null;
    }
    return this.updateSyncLogLocal(id, updates);
  }

  updateSyncLogLocal(
    id: string,
    updates: Partial<ProtestSyncLog>
  ): ProtestSyncLog | null {
    this.init();
    const now = new Date().toISOString();
    if (this.db) {
      const existing = this.db.prepare("SELECT * FROM protest_sync_logs WHERE id = ?").get(id) as Record<string, unknown> | undefined;
      if (!existing) return null;

      const startedAt = new Date(String(existing.started_at)).getTime();
      const completedAt = updates.completed_at || now;
      const durationMs = Math.round(new Date(completedAt).getTime() - startedAt);

      this.db.prepare(`
        UPDATE protest_sync_logs SET
          completed_at = ?,
          period_start = ?,
          period_end = ?,
          status = ?,
          records_received = ?,
          records_processed = ?,
          records_created = ?,
          records_updated = ?,
          records_skipped = ?,
          records_failed = ?,
          error_details = ?,
          duration_ms = ?
        WHERE id = ?
      `).run(
        completedAt,
        updates.period_start !== undefined ? updates.period_start : (existing.period_start ? String(existing.period_start) : null),
        updates.period_end !== undefined ? updates.period_end : (existing.period_end ? String(existing.period_end) : null),
        String(updates.status || existing.status),
        Number(updates.records_received ?? existing.records_received ?? 0),
        Number(updates.records_processed ?? existing.records_processed ?? 0),
        Number(updates.records_created ?? existing.records_created ?? 0),
        Number(updates.records_updated ?? existing.records_updated ?? 0),
        Number(updates.records_skipped ?? existing.records_skipped ?? 0),
        Number(updates.records_failed ?? existing.records_failed ?? 0),
        updates.error_details !== undefined ? updates.error_details : (existing.error_details ? String(existing.error_details) : null),
        durationMs,
        id
      );

      const updated = this.db.prepare("SELECT * FROM protest_sync_logs WHERE id = ?").get(id) as Record<string, unknown>;
      return {
        id: String(updated.id),
        started_at: String(updated.started_at),
        completed_at: updated.completed_at ? String(updated.completed_at) : null,
        period_start: updated.period_start ? String(updated.period_start) : null,
        period_end: updated.period_end ? String(updated.period_end) : null,
        status: updated.status as ProtestSyncLog["status"],
        triggered_by: updated.triggered_by as ProtestSyncLog["triggered_by"],
        triggered_by_user: updated.triggered_by_user ? String(updated.triggered_by_user) : null,
        source_worksheet: String(updated.source_worksheet),
        records_received: Number(updated.records_received || 0),
        records_processed: Number(updated.records_processed || 0),
        records_created: Number(updated.records_created || 0),
        records_updated: Number(updated.records_updated || 0),
        records_skipped: Number(updated.records_skipped || 0),
        records_failed: Number(updated.records_failed || 0),
        error_details: updated.error_details ? String(updated.error_details) : null,
        duration_ms: updated.duration_ms != null ? Number(updated.duration_ms) : null
      };
    }

    const log = this.memorySyncLogs.find((l) => l.id === id);
    if (!log) return null;
    Object.assign(log, updates);
    log.completed_at = updates.completed_at || now;
    log.duration_ms = new Date(log.completed_at).getTime() - new Date(log.started_at).getTime();
    return log;
  }

  async getSyncLogs(limit = 20): Promise<ProtestSyncLog[]> {
    if (isSupabaseConfigured()) {
      try {
        return await fetchSyncLogsFromSupabase(limit);
      } catch (err) {
        console.error("[ProtestDataStore] Supabase getSyncLogs failed, falling back to local SQLite:", err);
      }
    }
    return this.getSyncLogsLocal(limit);
  }

  getSyncLogsLocal(limit = 20): ProtestSyncLog[] {
    this.init();
    if (this.db) {
      const rows = this.db.prepare(`
        SELECT * FROM protest_sync_logs
        ORDER BY started_at DESC
        LIMIT ?
      `).all(limit) as Array<Record<string, unknown>>;

      return rows.map((r) => ({
        id: String(r.id),
        started_at: String(r.started_at),
        completed_at: r.completed_at ? String(r.completed_at) : null,
        period_start: r.period_start ? String(r.period_start) : null,
        period_end: r.period_end ? String(r.period_end) : null,
        status: r.status as ProtestSyncLog["status"],
        triggered_by: r.triggered_by as ProtestSyncLog["triggered_by"],
        triggered_by_user: r.triggered_by_user ? String(r.triggered_by_user) : null,
        source_worksheet: String(r.source_worksheet),
        records_received: Number(r.records_received || 0),
        records_processed: Number(r.records_processed || 0),
        records_created: Number(r.records_created || 0),
        records_updated: Number(r.records_updated || 0),
        records_skipped: Number(r.records_skipped || 0),
        records_failed: Number(r.records_failed || 0),
        error_details: r.error_details ? String(r.error_details) : null,
        duration_ms: r.duration_ms != null ? Number(r.duration_ms) : null
      }));
    }

    return this.memorySyncLogs.slice(0, limit);
  }

  async getSyncLogById(id: string): Promise<ProtestSyncLog | null> {
    if (isSupabaseConfigured()) {
      try {
        const remote = await fetchSyncLogByIdFromSupabase(id);
        if (remote) return remote;
      } catch (err) {
        console.error("[ProtestDataStore] Supabase getSyncLogById failed, fallback to local:", err);
      }
    }
    return this.getSyncLogByIdLocal(id);
  }

  getSyncLogByIdLocal(id: string): ProtestSyncLog | null {
    this.init();
    if (this.db) {
      const r = this.db.prepare("SELECT * FROM protest_sync_logs WHERE id = ?").get(id) as Record<string, unknown> | undefined;
      if (!r) return null;
      return {
        id: String(r.id),
        started_at: String(r.started_at),
        completed_at: r.completed_at ? String(r.completed_at) : null,
        period_start: r.period_start ? String(r.period_start) : null,
        period_end: r.period_end ? String(r.period_end) : null,
        status: r.status as ProtestSyncLog["status"],
        triggered_by: r.triggered_by as ProtestSyncLog["triggered_by"],
        triggered_by_user: r.triggered_by_user ? String(r.triggered_by_user) : null,
        source_worksheet: String(r.source_worksheet),
        records_received: Number(r.records_received || 0),
        records_processed: Number(r.records_processed || 0),
        records_created: Number(r.records_created || 0),
        records_updated: Number(r.records_updated || 0),
        records_skipped: Number(r.records_skipped || 0),
        records_failed: Number(r.records_failed || 0),
        error_details: r.error_details ? String(r.error_details) : null,
        duration_ms: r.duration_ms != null ? Number(r.duration_ms) : null
      };
    }
    const log = this.memorySyncLogs.find((l) => l.id === id);
    return log || null;
  }

  // ---------------------------------------------------------------------------
  // Statistics & KPIs
  // ---------------------------------------------------------------------------

  async getStats(): Promise<ProtestStats> {
    if (isSupabaseConfigured()) {
      try {
        return await fetchStatsFromSupabase();
      } catch (err) {
        console.error("[ProtestDataStore] Supabase getStats failed, falling back to local SQLite:", err);
      }
    }
    return this.getStatsLocal();
  }

  getStatsLocal(): ProtestStats {
    this.init();
    const todayStr = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

    if (this.db) {
      const row = this.db.prepare(`
        SELECT
          COUNT(*) as total_events,
          SUM(CASE WHEN status = 'scheduled' AND is_archived = 0 THEN 1 ELSE 0 END) as scheduled_events,
          SUM(CASE WHEN status = 'ongoing' AND is_archived = 0 THEN 1 ELSE 0 END) as ongoing_events,
          SUM(CASE WHEN status = 'monitoring' AND is_archived = 0 THEN 1 ELSE 0 END) as monitoring_events,
          SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_events,
          SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) as cancelled_events,
          SUM(CASE WHEN urgency IN ('high', 'critical') AND is_archived = 0 THEN 1 ELSE 0 END) as high_critical_urgency,
          SUM(CASE WHEN (validated_lat IS NULL OR validated_lng IS NULL) AND is_archived = 0 THEN 1 ELSE 0 END) as events_without_coords,
          SUM(CASE WHEN tanggal = ? THEN 1 ELSE 0 END) as today_events,
          SUM(CASE WHEN status = 'completed' AND SUBSTR(completed_at, 1, 10) = ? THEN 1 ELSE 0 END) as completed_today,
          SUM(CASE WHEN status_sumber = 'Belum Berlangsung' THEN 1 ELSE 0 END) as source_status_scheduled,
          SUM(CASE WHEN status_sumber = 'Sedang Berlangsung' THEN 1 ELSE 0 END) as source_status_ongoing,
          SUM(CASE WHEN status_sumber = 'Selesai' THEN 1 ELSE 0 END) as source_status_completed,
          SUM(CASE WHEN status_sumber IS NULL OR trim(status_sumber) = '' THEN 1 ELSE 0 END) as source_status_unspecified
        FROM protests
        WHERE deleted_at IS NULL
      `).get(todayStr, todayStr) as Record<string, number>;

      const linkRow = this.db.prepare("SELECT COUNT(*) as links FROM protest_camera_links").get() as { links: number };
      const lastSyncRow = this.db.prepare("SELECT completed_at FROM protest_sync_logs WHERE status = 'success' ORDER BY started_at DESC LIMIT 1").get() as { completed_at?: string } | undefined;

      return {
        total_events: Number(row.total_events || 0),
        scheduled_events: Number(row.scheduled_events || 0),
        ongoing_events: Number(row.ongoing_events || 0),
        monitoring_events: Number(row.monitoring_events || 0),
        completed_events: Number(row.completed_events || 0),
        cancelled_events: Number(row.cancelled_events || 0),
        high_critical_urgency: Number(row.high_critical_urgency || 0),
        events_without_coords: Number(row.events_without_coords || 0),
        today_events: Number(row.today_events || 0),
        completed_today: Number(row.completed_today || 0),
        total_camera_links: Number(linkRow?.links || 0),
        last_successful_sync: lastSyncRow?.completed_at || null,
        source_status_scheduled: Number(row.source_status_scheduled || 0),
        source_status_ongoing: Number(row.source_status_ongoing || 0),
        source_status_completed: Number(row.source_status_completed || 0),
        source_status_unspecified: Number(row.source_status_unspecified || 0)
      };
    }

    const items = Array.from(this.memoryEvents.values()).filter((e) => !e.deleted_at);
    let scheduled = 0;
    let ongoing = 0;
    let monitoring = 0;
    let completed = 0;
    let cancelled = 0;
    let highCritical = 0;
    let noCoords = 0;
    let todayCount = 0;
    let completedToday = 0;
    let srcScheduled = 0;
    let srcOngoing = 0;
    let srcCompleted = 0;
    let srcUnspecified = 0;

    for (const e of items) {
      if (e.status === "scheduled" && !e.is_archived) scheduled++;
      if (e.status === "ongoing" && !e.is_archived) ongoing++;
      if (e.status === "monitoring" && !e.is_archived) monitoring++;
      if (e.status === "completed") completed++;
      if (e.status === "cancelled") cancelled++;
      if (["high", "critical"].includes(e.urgency) && !e.is_archived) highCritical++;
      if (!e.validated_lat && !e.is_archived) noCoords++;
      if (e.tanggal === todayStr) todayCount++;
      if (e.status === "completed" && e.completed_at && e.completed_at.startsWith(todayStr)) completedToday++;

      if (e.status_sumber === "Belum Berlangsung") srcScheduled++;
      else if (e.status_sumber === "Sedang Berlangsung") srcOngoing++;
      else if (e.status_sumber === "Selesai") srcCompleted++;
      else srcUnspecified++;
    }

    return {
      total_events: items.length,
      scheduled_events: scheduled,
      ongoing_events: ongoing,
      monitoring_events: monitoring,
      completed_events: completed,
      cancelled_events: cancelled,
      high_critical_urgency: highCritical,
      events_without_coords: noCoords,
      today_events: todayCount,
      completed_today: completedToday,
      total_camera_links: this.memoryLinks.size,
      last_successful_sync: this.memorySyncLogs.find((l) => l.status === "success")?.completed_at || null,
      source_status_scheduled: srcScheduled,
      source_status_ongoing: srcOngoing,
      source_status_completed: srcCompleted,
      source_status_unspecified: srcUnspecified
    };
  }

  // ---------------------------------------------------------------------------
  // Multi-Point UNRAS & Crowd Observation Methods (Migration 008)
  // ---------------------------------------------------------------------------

  async createPoint(input: Partial<ProtestPoint> & { protest_id: string; point_name: string }): Promise<ProtestPoint> {
    this.init();
    const id = input.id || crypto.randomUUID();
    const now = new Date().toISOString();
    const point: ProtestPoint = {
      id,
      protest_id: input.protest_id,
      point_name: input.point_name,
      location_address: input.location_address || null,
      provinsi: input.provinsi || null,
      kota_kabupaten: input.kota_kabupaten || null,
      regional: input.regional || null,
      latitude: input.latitude != null ? Number(input.latitude) : null,
      longitude: input.longitude != null ? Number(input.longitude) : null,
      status: input.status || "scheduled",
      urgency: input.urgency || "medium",
      notes: input.notes || null,
      created_at: now,
      updated_at: now
    };

    if (this.db) {
      this.db.prepare(`
        INSERT INTO protest_points (
          id, protest_id, point_name, location_address, provinsi, kota_kabupaten,
          regional, latitude, longitude, status, urgency, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        point.id,
        point.protest_id,
        point.point_name,
        point.location_address ?? null,
        point.provinsi ?? null,
        point.kota_kabupaten ?? null,
        point.regional ?? null,
        point.latitude ?? null,
        point.longitude ?? null,
        point.status,
        point.urgency,
        point.notes ?? null,
        point.created_at,
        point.updated_at
      );
    } else {
      this.memoryPoints.set(point.id, point);
    }

    return point;
  }

  async getPointsByProtestId(protestId: string): Promise<ProtestPoint[]> {
    this.init();
    let points: ProtestPoint[] = [];

    if (this.db) {
      const rows = this.db.prepare(`
        SELECT * FROM protest_points
        WHERE protest_id = ?
        ORDER BY created_at ASC
      `).all(protestId) as Array<Record<string, unknown>>;

      points = rows.map((r) => ({
        id: String(r.id),
        protest_id: String(r.protest_id),
        point_name: String(r.point_name),
        location_address: r.location_address ? String(r.location_address) : null,
        provinsi: r.provinsi ? String(r.provinsi) : null,
        kota_kabupaten: r.kota_kabupaten ? String(r.kota_kabupaten) : null,
        regional: r.regional ? String(r.regional) : null,
        latitude: r.latitude != null ? Number(r.latitude) : null,
        longitude: r.longitude != null ? Number(r.longitude) : null,
        status: (r.status as ProtestStatus) || "scheduled",
        urgency: (r.urgency as ProtestUrgency) || "medium",
        notes: r.notes ? String(r.notes) : null,
        created_at: String(r.created_at),
        updated_at: String(r.updated_at)
      }));
    } else {
      points = Array.from(this.memoryPoints.values()).filter((p) => p.protest_id === protestId);
    }

    // Attach elements, crowd observations, and metrics for each point
    for (const pt of points) {
      const elements = await this.getElementsByPointId(pt.id);
      const observations = await this.getCrowdObservationsByPoint(pt.id);

      let totalPointCrowd = 0;
      let totalPointDelta = 0;
      const hasAnyObservations = observations.length > 0;

      for (const el of elements) {
        const elObs = observations
          .filter((o) => o.element_id === el.id || o.element_name.toLowerCase() === el.name.toLowerCase())
          .sort((a, b) => b.observation_timestamp.localeCompare(a.observation_timestamp));

        el.observations = elObs;
        if (elObs.length > 0) {
          el.latest_crowd = elObs[0].crowd_estimate;
          el.previous_crowd = elObs.length > 1 ? elObs[1].crowd_estimate : undefined;
          el.crowd_delta = el.previous_crowd !== undefined ? el.latest_crowd - el.previous_crowd : 0;
          el.verification_status = elObs[0].verification_status;
          el.last_observed_at = elObs[0].observation_timestamp;

          totalPointCrowd += el.latest_crowd;
          totalPointDelta += el.crowd_delta;
        } else {
          el.latest_crowd = 0;
          el.crowd_delta = 0;
          el.verification_status = "unverified";
        }
      }

      pt.elements = elements;
      pt.current_crowd_total = totalPointCrowd;
      pt.crowd_change_delta = totalPointDelta;
      pt.crowd_trend = !hasAnyObservations
        ? "none"
        : totalPointDelta > 0
        ? "up"
        : totalPointDelta < 0
        ? "down"
        : "stable";

      if (observations.length > 0) {
        pt.last_observation_at = observations[0].observation_timestamp;
      }
    }

    return points;
  }

  getPointByIdLocal(pointId: string): ProtestPoint | null {
    this.init();
    if (this.db) {
      const r = this.db.prepare("SELECT * FROM protest_points WHERE id = ?").get(pointId) as Record<string, unknown> | undefined;
      if (!r) return null;
      return {
        id: String(r.id),
        protest_id: String(r.protest_id),
        point_name: String(r.point_name),
        location_address: r.location_address ? String(r.location_address) : null,
        provinsi: r.provinsi ? String(r.provinsi) : null,
        kota_kabupaten: r.kota_kabupaten ? String(r.kota_kabupaten) : null,
        regional: r.regional ? String(r.regional) : null,
        latitude: r.latitude != null ? Number(r.latitude) : null,
        longitude: r.longitude != null ? Number(r.longitude) : null,
        status: (r.status as ProtestStatus) || "scheduled",
        urgency: (r.urgency as ProtestUrgency) || "medium",
        notes: r.notes ? String(r.notes) : null,
        created_at: String(r.created_at),
        updated_at: String(r.updated_at)
      };
    }
    return this.memoryPoints.get(pointId) || null;
  }

  async getPointById(pointId: string): Promise<ProtestPoint | null> {
    const pt = this.getPointByIdLocal(pointId);
    if (!pt) return null;

    const elements = await this.getElementsByPointId(pt.id);
    const observations = await this.getCrowdObservationsByPoint(pt.id);
    pt.elements = elements;

    let totalPointCrowd = 0;
    let totalPointDelta = 0;
    for (const el of elements) {
      const elObs = observations
        .filter((o) => o.element_id === el.id || o.element_name.toLowerCase() === el.name.toLowerCase())
        .sort((a, b) => b.observation_timestamp.localeCompare(a.observation_timestamp));
      el.observations = elObs;
      if (elObs.length > 0) {
        el.latest_crowd = elObs[0].crowd_estimate;
        el.previous_crowd = elObs.length > 1 ? elObs[1].crowd_estimate : undefined;
        el.crowd_delta = el.previous_crowd !== undefined ? el.latest_crowd - el.previous_crowd : 0;
        el.verification_status = elObs[0].verification_status;
        el.last_observed_at = elObs[0].observation_timestamp;

        totalPointCrowd += el.latest_crowd;
        totalPointDelta += el.crowd_delta;
      }
    }
    pt.current_crowd_total = totalPointCrowd;
    pt.crowd_change_delta = totalPointDelta;
    pt.crowd_trend = observations.length === 0 ? "none" : totalPointDelta > 0 ? "up" : totalPointDelta < 0 ? "down" : "stable";
    if (observations.length > 0) {
      pt.last_observation_at = observations[0].observation_timestamp;
    }
    return pt;
  }

  async updatePoint(pointId: string, updates: Partial<ProtestPoint>): Promise<ProtestPoint | null> {
    this.init();
    const existing = this.getPointByIdLocal(pointId);
    if (!existing) return null;

    const now = new Date().toISOString();
    const updated: ProtestPoint = {
      ...existing,
      ...updates,
      updated_at: now
    };

    if (this.db) {
      this.db.prepare(`
        UPDATE protest_points SET
          point_name = ?,
          location_address = ?,
          provinsi = ?,
          kota_kabupaten = ?,
          regional = ?,
          latitude = ?,
          longitude = ?,
          status = ?,
          urgency = ?,
          notes = ?,
          updated_at = ?
        WHERE id = ?
      `).run(
        updated.point_name,
        updated.location_address ?? null,
        updated.provinsi ?? null,
        updated.kota_kabupaten ?? null,
        updated.regional ?? null,
        updated.latitude != null ? Number(updated.latitude) : null,
        updated.longitude != null ? Number(updated.longitude) : null,
        updated.status,
        updated.urgency,
        updated.notes ?? null,
        updated.updated_at,
        pointId
      );
    } else {
      this.memoryPoints.set(pointId, updated);
    }

    return updated;
  }

  async deletePoint(pointId: string): Promise<boolean> {
    this.init();
    if (this.db) {
      this.db.prepare("DELETE FROM protest_crowd_observations WHERE point_id = ?").run(pointId);
      this.db.prepare("DELETE FROM protest_elements WHERE point_id = ?").run(pointId);
      const res = this.db.prepare("DELETE FROM protest_points WHERE id = ?").run(pointId);
      return res.changes > 0;
    }
    this.memoryPoints.delete(pointId);
    return true;
  }

  async createElement(input: Partial<ProtestElement> & { point_id: string; protest_id: string; name: string }): Promise<ProtestElement> {
    this.init();
    const id = input.id || crypto.randomUUID();
    const now = new Date().toISOString();
    const elem: ProtestElement = {
      id,
      point_id: input.point_id,
      protest_id: input.protest_id,
      name: input.name,
      leader_name: input.leader_name || null,
      demand_summary: input.demand_summary || null,
      status: input.status || "active",
      created_at: now,
      updated_at: now
    };

    if (this.db) {
      this.db.prepare(`
        INSERT INTO protest_elements (
          id, point_id, protest_id, name, leader_name, demand_summary, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        elem.id,
        elem.point_id,
        elem.protest_id,
        elem.name,
        elem.leader_name ?? null,
        elem.demand_summary ?? null,
        elem.status,
        elem.created_at,
        elem.updated_at
      );
    } else {
      this.memoryElements.set(elem.id, elem);
    }

    return elem;
  }

  async getElementsByPointId(pointId: string): Promise<ProtestElement[]> {
    this.init();
    if (this.db) {
      const rows = this.db.prepare(`
        SELECT * FROM protest_elements
        WHERE point_id = ?
        ORDER BY created_at ASC
      `).all(pointId) as Array<Record<string, unknown>>;

      return rows.map((r) => ({
        id: String(r.id),
        point_id: String(r.point_id),
        protest_id: String(r.protest_id),
        name: String(r.name),
        leader_name: r.leader_name ? String(r.leader_name) : null,
        demand_summary: r.demand_summary ? String(r.demand_summary) : null,
        status: (r.status as any) || "active",
        created_at: String(r.created_at),
        updated_at: String(r.updated_at)
      }));
    }

    return Array.from(this.memoryElements.values()).filter((e) => e.point_id === pointId);
  }

  async addCrowdObservation(input: Partial<ProtestCrowdObservation> & { point_id: string; element_name: string; crowd_estimate: number }): Promise<ProtestCrowdObservation> {
    this.init();
    const id = input.id || crypto.randomUUID();
    const now = new Date().toISOString();
    const obs: ProtestCrowdObservation = {
      id,
      point_id: input.point_id,
      element_id: input.element_id || null,
      element_name: input.element_name,
      crowd_estimate: Math.max(0, Number(input.crowd_estimate) || 0),
      observation_timestamp: input.observation_timestamp || now,
      observer_source: input.observer_source || "SCC Command Center",
      verification_status: input.verification_status || "unverified",
      notes: input.notes || null,
      created_at: now
    };

    if (this.db) {
      this.db.prepare(`
        INSERT INTO protest_crowd_observations (
          id, point_id, element_id, element_name, crowd_estimate,
          observation_timestamp, observer_source, verification_status, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        obs.id,
        obs.point_id,
        obs.element_id ?? null,
        obs.element_name,
        obs.crowd_estimate,
        obs.observation_timestamp,
        obs.observer_source ?? null,
        obs.verification_status,
        obs.notes ?? null,
        obs.created_at
      );
    } else {
      this.memoryObservations.set(obs.id, obs);
    }

    return obs;
  }

  async getCrowdObservationsByPoint(pointId: string): Promise<ProtestCrowdObservation[]> {
    this.init();
    if (this.db) {
      const rows = this.db.prepare(`
        SELECT * FROM protest_crowd_observations
        WHERE point_id = ?
        ORDER BY observation_timestamp DESC
      `).all(pointId) as Array<Record<string, unknown>>;

      return rows.map((r) => ({
        id: String(r.id),
        point_id: String(r.point_id),
        element_id: r.element_id ? String(r.element_id) : null,
        element_name: String(r.element_name),
        crowd_estimate: Number(r.crowd_estimate || 0),
        observation_timestamp: String(r.observation_timestamp),
        observer_source: r.observer_source ? String(r.observer_source) : null,
        verification_status: (r.verification_status as any) || "unverified",
        notes: r.notes ? String(r.notes) : null,
        created_at: String(r.created_at)
      }));
    }

    return Array.from(this.memoryObservations.values())
      .filter((o) => o.point_id === pointId)
      .sort((a, b) => b.observation_timestamp.localeCompare(a.observation_timestamp));
  }

  synthesizePointsForLegacyEvent(event: ProtestEvent): ProtestPoint[] {
    const rawElements = event.organisasi_kelompok
      ? event.organisasi_kelompok
          .split(/[,;\/\n]+/)
          .map((s) => s.trim())
          .filter((s) => s.length > 1)
      : [];

    const pointId = `point-${event.id}-primary`;
    const totalCrowd = event.actual_crowd_size ?? event.estimasi_massa_source ?? 0;

    const elements: ProtestElement[] = [];
    if (rawElements.length > 0) {
      const crowdPerElem = Math.round(totalCrowd / rawElements.length);
      for (let i = 0; i < rawElements.length; i++) {
        const elemName = rawElements[i];
        elements.push({
          id: `elem-${event.id}-${i}`,
          point_id: pointId,
          protest_id: event.id,
          name: elemName,
          leader_name: i === 0 ? event.korlap_pimpinan : null,
          status: "active",
          latest_crowd: i === 0 ? (totalCrowd - crowdPerElem * (rawElements.length - 1)) : crowdPerElem,
          previous_crowd: undefined,
          crowd_delta: 0,
          verification_status: event.actual_crowd_size != null ? "verified" : "unverified",
          last_observed_at: event.updated_at || event.created_at,
          created_at: event.created_at,
          updated_at: event.updated_at
        });
      }
    } else {
      elements.push({
        id: `elem-${event.id}-0`,
        point_id: pointId,
        protest_id: event.id,
        name: "Elemen Massa Teridentifikasi",
        leader_name: event.korlap_pimpinan,
        status: "active",
        latest_crowd: totalCrowd,
        previous_crowd: undefined,
        crowd_delta: 0,
        verification_status: event.actual_crowd_size != null ? "verified" : "unverified",
        last_observed_at: event.updated_at || event.created_at,
        created_at: event.created_at,
        updated_at: event.updated_at
      });
    }

    return [
      {
        id: pointId,
        protest_id: event.id,
        point_name: event.lokasi || "Titik Utama",
        location_address: event.lokasi,
        provinsi: event.provinsi,
        kota_kabupaten: event.kota_kabupaten,
        regional: event.regional,
        latitude: event.validated_lat,
        longitude: event.validated_lng,
        status: normalizeProtestStatus(event.status),
        urgency: event.urgency,
        notes: event.situation_summary,
        created_at: event.created_at,
        updated_at: event.updated_at,
        elements,
        current_crowd_total: totalCrowd,
        crowd_trend: "none",
        crowd_change_delta: 0,
        last_observation_at: event.updated_at || event.created_at,
        parent_title: event.isu_tuntutan,
        parent_kode_unras: event.kode_unras,
        parent_id_kejadian: event.id_kejadian,
        parent_tanggal: event.tanggal
      }
    ];
  }

  async getDailySituationOverview(dateStr: string): Promise<DailyUnrasSituationOverview> {
    if (isSupabaseConfigured()) {
      try {
        return await fetchDailySituationOverviewFromSupabase(dateStr);
      } catch (err) {
        console.error("[ProtestDataStore] Supabase getDailySituationOverview failed, falling back to local SQLite:", err);
      }
    }
    return await this.getDailySituationOverviewLocal(dateStr);
  }

  async getDailySituationOverviewLocal(dateStr: string): Promise<DailyUnrasSituationOverview> {
    this.init();
    const cleanDate = (dateStr || "").slice(0, 10) || new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
    const startWib = new Date(`${cleanDate}T00:00:00+07:00`);
    const endWib = new Date(startWib.getTime() + 86400000);
    const nextDateWib = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(endWib);

    const startWibIso = `${cleanDate}T00:00:00+07:00`;
    const endWibIso = `${nextDateWib}T00:00:00+07:00`;
    const startUtcIso = startWib.toISOString();
    const endUtcIso = endWib.toISOString();

    let protests: ProtestEvent[] = [];
    if (this.db) {
      const rows = this.db.prepare(`
        SELECT * FROM protests
        WHERE deleted_at IS NULL
          AND (
            tanggal = ?
            OR (
              (tanggal IS NULL OR trim(tanggal) = '')
              AND (
                (event_datetime >= ? AND event_datetime < ?)
                OR (event_datetime >= ? AND event_datetime < ?)
              )
            )
          )
      `).all(cleanDate, startWibIso, endWibIso, startUtcIso, endUtcIso) as Array<Record<string, unknown>>;
      protests = rows.map((r) => this.mapRowToProtest(r));
    } else {
      const startWibMs = startWib.getTime();
      const endWibMs = endWib.getTime();
      protests = Array.from(this.memoryEvents.values()).filter((e) => {
        if (e.deleted_at) return false;
        if (e.tanggal === cleanDate) return true;
        if (!e.tanggal && e.event_datetime) {
          const ms = new Date(e.event_datetime).getTime();
          return ms >= startWibMs && ms < endWibMs;
        }
        return false;
      });
    }

    const allPoints: ProtestPoint[] = [];
    const affectedProvincesSet = new Set<string>();
    const affectedRegionsSet = new Set<string>();
    const linkedCameraIdsSet = new Set<string>();
    let totalIdentifiedElements = 0;

    if (protests.length > 0) {
      const protestIds = Array.from(new Set(protests.map((p) => p.id).filter(Boolean)));
      const pointsByProtest = new Map<string, ProtestPoint[]>();
      const elementsByPoint = new Map<string, ProtestElement[]>();
      const obsByPoint = new Map<string, ProtestCrowdObservation[]>();

      if (this.db && protestIds.length > 0) {
        const pPlaceholders = protestIds.map(() => "?").join(", ");
        const pointRows = this.db
          .prepare(`SELECT * FROM protest_points WHERE protest_id IN (${pPlaceholders}) ORDER BY created_at ASC`)
          .all(...protestIds) as Array<Record<string, unknown>>;

        const pointIds: string[] = [];
        for (const r of pointRows) {
          const pt: ProtestPoint = {
            id: String(r.id),
            protest_id: String(r.protest_id),
            point_name: String(r.point_name),
            location_address: r.location_address ? String(r.location_address) : null,
            provinsi: r.provinsi ? String(r.provinsi) : null,
            kota_kabupaten: r.kota_kabupaten ? String(r.kota_kabupaten) : null,
            regional: r.regional ? String(r.regional) : null,
            latitude: r.latitude != null ? Number(r.latitude) : null,
            longitude: r.longitude != null ? Number(r.longitude) : null,
            status: (r.status as ProtestStatus) || "scheduled",
            urgency: (r.urgency as ProtestUrgency) || "medium",
            notes: r.notes ? String(r.notes) : null,
            created_at: String(r.created_at),
            updated_at: String(r.updated_at)
          };
          pointIds.push(pt.id);
          const list = pointsByProtest.get(pt.protest_id) || [];
          list.push(pt);
          pointsByProtest.set(pt.protest_id, list);
        }

        if (pointIds.length > 0) {
          const ptPlaceholders = pointIds.map(() => "?").join(", ");
          const elemRows = this.db
            .prepare(`SELECT * FROM protest_elements WHERE point_id IN (${ptPlaceholders}) ORDER BY created_at ASC`)
            .all(...pointIds) as Array<Record<string, unknown>>;

          for (const r of elemRows) {
            const el: ProtestElement = {
              id: String(r.id),
              point_id: String(r.point_id),
              protest_id: String(r.protest_id),
              name: String(r.name),
              leader_name: r.leader_name ? String(r.leader_name) : null,
              demand_summary: r.demand_summary ? String(r.demand_summary) : null,
              status: (r.status as any) || "active",
              created_at: String(r.created_at),
              updated_at: String(r.updated_at)
            };
            const list = elementsByPoint.get(el.point_id) || [];
            list.push(el);
            elementsByPoint.set(el.point_id, list);
          }

          const obsRows = this.db
            .prepare(`SELECT * FROM protest_crowd_observations WHERE point_id IN (${ptPlaceholders}) ORDER BY observation_timestamp DESC`)
            .all(...pointIds) as Array<Record<string, unknown>>;

          for (const r of obsRows) {
            const obs: ProtestCrowdObservation = {
              id: String(r.id),
              point_id: String(r.point_id),
              element_id: r.element_id ? String(r.element_id) : null,
              element_name: String(r.element_name),
              crowd_estimate: Number(r.crowd_estimate || 0),
              observation_timestamp: String(r.observation_timestamp),
              observer_source: r.observer_source ? String(r.observer_source) : null,
              verification_status: (r.verification_status as any) || "unverified",
              notes: r.notes ? String(r.notes) : null,
              created_at: String(r.created_at)
            };
            const list = obsByPoint.get(obs.point_id) || [];
            list.push(obs);
            obsByPoint.set(obs.point_id, list);
          }
        }
      } else {
        const protestIdSet = new Set(protestIds);
        for (const pt of this.memoryPoints.values()) {
          if (protestIdSet.has(pt.protest_id)) {
            const list = pointsByProtest.get(pt.protest_id) || [];
            list.push({ ...pt });
            pointsByProtest.set(pt.protest_id, list);
          }
        }
        for (const el of this.memoryElements.values()) {
          const list = elementsByPoint.get(el.point_id) || [];
          list.push({ ...el });
          elementsByPoint.set(el.point_id, list);
        }
        for (const obs of this.memoryObservations.values()) {
          const list = obsByPoint.get(obs.point_id) || [];
          list.push({ ...obs });
          obsByPoint.set(obs.point_id, list);
        }
        for (const [ptId, list] of obsByPoint.entries()) {
          list.sort((a, b) => b.observation_timestamp.localeCompare(a.observation_timestamp));
          obsByPoint.set(ptId, list);
        }
      }

      // Single batch query for all protest camera links (respects lazy getDataStore)
      this.attachCameraLinksLocal(protests);

      for (const p of protests) {
        if (p.provinsi) affectedProvincesSet.add(p.provinsi);
        if (p.regional) affectedRegionsSet.add(p.regional);

        let points = pointsByProtest.get(p.id) || [];
        if (points.length === 0) {
          points = this.synthesizePointsForLegacyEvent(p);
        } else {
          for (const pt of points) {
            const elements = elementsByPoint.get(pt.id) || [];
            const observations = obsByPoint.get(pt.id) || [];

            let totalPointCrowd = 0;
            let totalPointDelta = 0;
            const hasAnyObservations = observations.length > 0;

            for (const el of elements) {
              const elObs = observations
                .filter((o) => o.element_id === el.id || o.element_name.toLowerCase() === el.name.toLowerCase())
                .sort((a, b) => b.observation_timestamp.localeCompare(a.observation_timestamp));

              el.observations = elObs;
              if (elObs.length > 0) {
                el.latest_crowd = elObs[0].crowd_estimate;
                el.previous_crowd = elObs.length > 1 ? elObs[1].crowd_estimate : undefined;
                el.crowd_delta = el.previous_crowd !== undefined ? el.latest_crowd - el.previous_crowd : 0;
                el.verification_status = elObs[0].verification_status;
                el.last_observed_at = elObs[0].observation_timestamp;

                totalPointCrowd += el.latest_crowd;
                totalPointDelta += el.crowd_delta;
              } else {
                el.latest_crowd = 0;
                el.crowd_delta = 0;
                el.verification_status = "unverified";
              }
            }

            pt.elements = elements;
            pt.current_crowd_total = totalPointCrowd;
            pt.crowd_change_delta = totalPointDelta;
            pt.crowd_trend = !hasAnyObservations
              ? "none"
              : totalPointDelta > 0
              ? "up"
              : totalPointDelta < 0
              ? "down"
              : "stable";

            if (observations.length > 0) {
              pt.last_observation_at = observations[0].observation_timestamp;
            }
          }
        }

        const allParentCameraLinks = p.camera_links || [];
        for (const link of allParentCameraLinks) {
          linkedCameraIdsSet.add(link.camera_id);
        }

        for (const pt of points) {
          pt.parent_title = p.isu_tuntutan;
          pt.parent_kode_unras = p.kode_unras;
          pt.parent_id_kejadian = p.id_kejadian;
          pt.parent_tanggal = p.tanggal;

          if (points.length === 1) {
            pt.linked_cameras = allParentCameraLinks;
            pt.linked_camera_count = allParentCameraLinks.length;
          } else {
            const ptLinks = allParentCameraLinks.filter((l) => l.point_id === pt.id);
            pt.linked_cameras = ptLinks;
            pt.linked_camera_count = ptLinks.length;
          }

          if (pt.elements) {
            totalIdentifiedElements += pt.elements.length;
          }

          allPoints.push(pt);
        }
      }
    }

    // Sort points: ongoing > monitoring > scheduled > others, then urgency, then crowd size DESC
    const statusWeight: Record<ProtestStatus, number> = {
      ongoing: 4,
      monitoring: 3,
      scheduled: 2,
      completed: 1,
      cancelled: 0
    };
    const urgencyWeight: Record<ProtestUrgency, number> = {
      critical: 4,
      high: 3,
      medium: 2,
      low: 1
    };

    allPoints.sort((a, b) => {
      const sA = statusWeight[a.status] || 0;
      const sB = statusWeight[b.status] || 0;
      if (sA !== sB) return sB - sA;

      const uA = urgencyWeight[a.urgency] || 0;
      const uB = urgencyWeight[b.urgency] || 0;
      if (uA !== uB) return uB - uA;

      return (b.current_crowd_total || 0) - (a.current_crowd_total || 0);
    });

    const ongoingCount = allPoints.filter((pt) => normalizeProtestStatus(pt.status) === "ongoing").length;
    const monitoringCount = allPoints.filter((pt) => normalizeProtestStatus(pt.status) === "monitoring").length;
    const scheduledCount = allPoints.filter((pt) => normalizeProtestStatus(pt.status) === "scheduled").length;
    const completedCount = allPoints.filter((pt) => normalizeProtestStatus(pt.status) === "completed").length;
    const totalActivePoints = ongoingCount + monitoringCount;

    const totalEstimatedCrowd = allPoints.reduce((sum, pt) => sum + (pt.current_crowd_total || 0), 0);

    return {
      selected_date: dateStr,
      total_events: protests.length,
      total_points: allPoints.length,
      total_active_points: totalActivePoints,
      ongoing_points_count: ongoingCount,
      monitoring_points_count: monitoringCount,
      scheduled_points_count: scheduledCount,
      completed_points_count: completedCount,
      total_estimated_crowd: totalEstimatedCrowd,
      total_identified_elements: totalIdentifiedElements,
      affected_provinces_count: affectedProvincesSet.size,
      affected_provinces: Array.from(affectedProvincesSet).sort(),
      affected_regions_count: affectedRegionsSet.size,
      affected_regions: Array.from(affectedRegionsSet).sort(),
      linked_cctv_count: linkedCameraIdsSet.size,
      points: allPoints
    };
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private mapRowToProtest(r: Record<string, unknown>): ProtestEvent {
    let rawPayload: Record<string, unknown> = {};
    try {
      if (typeof r.raw_source_payload === "string") {
        rawPayload = JSON.parse(r.raw_source_payload);
      }
    } catch {}

    const vLat = r.validated_lat != null ? Number(r.validated_lat) : null;
    const vLng = r.validated_lng != null ? Number(r.validated_lng) : null;

    return {
      id: String(r.id),
      id_kejadian: String(r.id_kejadian),
      kode_unras: String(r.kode_unras),
      tanggal: String(r.tanggal),
      waktu_mulai: r.waktu_mulai ? String(r.waktu_mulai) : null,
      waktu_selesai: r.waktu_selesai ? String(r.waktu_selesai) : null,
      event_datetime: r.event_datetime ? String(r.event_datetime) : null,
      lokasi: String(r.lokasi),
      titik_kumpul: r.titik_kumpul ? String(r.titik_kumpul) : null,
      sasaran_aksi: r.sasaran_aksi ? String(r.sasaran_aksi) : null,
      isu_tuntutan: String(r.isu_tuntutan),
      estimasi_massa_source: r.estimasi_massa_source != null ? Number(r.estimasi_massa_source) : null,
      organisasi_kelompok: r.organisasi_kelompok ? String(r.organisasi_kelompok) : null,
      korlap_pimpinan: r.korlap_pimpinan ? String(r.korlap_pimpinan) : null,
      wilayah_hukum: r.wilayah_hukum ? String(r.wilayah_hukum) : null,
      provinsi: r.provinsi ? String(r.provinsi) : null,
      kota_kabupaten: r.kota_kabupaten ? String(r.kota_kabupaten) : null,
      keterangan_source: r.keterangan_source ? String(r.keterangan_source) : null,
      raw_source_payload: rawPayload,
      status: r.status as ProtestStatus,
      urgency: (r.urgency || "medium") as ProtestUrgency,
      category_id: r.category_id ? String(r.category_id) : null,
      validated_lat: vLat,
      validated_lng: vLng,
      has_coordinates: vLat != null && vLng != null,
      suggested_lat: r.suggested_lat != null ? Number(r.suggested_lat) : null,
      suggested_lng: r.suggested_lng != null ? Number(r.suggested_lng) : null,
      suggested_address: r.suggested_address ? String(r.suggested_address) : null,
      geocoding_provider: r.geocoding_provider ? String(r.geocoding_provider) : null,
      geocoding_confidence: (r.geocoding_confidence as any) || null,
      location_validation_status: (r.location_validation_status as any) || (vLat != null ? "verified" : (r.suggested_lat != null ? "pending_validation" : "unmapped")),
      geocoding_alternatives: r.geocoding_alternatives ? (typeof r.geocoding_alternatives === "string" ? JSON.parse(r.geocoding_alternatives) : r.geocoding_alternatives) : [],
      actual_crowd_size: r.actual_crowd_size != null ? Number(r.actual_crowd_size) : null,
      situation_summary: r.situation_summary ? String(r.situation_summary) : null,
      editorial_draft: r.editorial_draft ? String(r.editorial_draft) : null,
      editorial_final: r.editorial_final ? String(r.editorial_final) : null,
      is_archived: Boolean(r.is_archived),
      completed_at: r.completed_at ? String(r.completed_at) : null,
      completed_by_id: r.completed_by_id ? String(r.completed_by_id) : null,
      completed_by_name: r.completed_by_name ? String(r.completed_by_name) : null,
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
      deleted_at: r.deleted_at ? String(r.deleted_at) : null,
      last_synced_at: r.last_synced_at ? String(r.last_synced_at) : null,

      // Excel C:AC Source Attributes
      urutan_bulan: r.urutan_bulan != null ? Number(r.urutan_bulan) : null,
      tahun: r.tahun != null ? Number(r.tahun) : (r.tanggal ? new Date(String(r.tanggal)).getFullYear() : null),
      bulan: r.bulan ? String(r.bulan) : null,
      kategori_kejadian: r.kategori_kejadian ? String(r.kategori_kejadian) : "Unjuk Rasa",
      kp_kpw: r.kp_kpw ? String(r.kp_kpw) : null,
      regional: r.regional ? String(r.regional) : null,
      kategori_isu: r.kategori_isu ? String(r.kategori_isu) : null,
      dampak: r.dampak ? String(r.dampak) : "Tidak Ada",
      keterangan_dampak: r.keterangan_dampak ? String(r.keterangan_dampak) : null,
      nama_pelapor: r.nama_pelapor ? String(r.nama_pelapor) : null,
      info_awal: r.info_awal ? String(r.info_awal) : null,
      tindak_lanjut: r.tindak_lanjut ? String(r.tindak_lanjut) : null,
      progres_asistensi: r.progres_asistensi ? String(r.progres_asistensi) : null,
      realisasi: r.realisasi ? String(r.realisasi) : null,
      status_sumber: (r.status_sumber as SourceStatusCategory) || null,
      tujuan: r.tujuan ? String(r.tujuan) : null,
      jarak_lokasi_unras: r.jarak_lokasi_unras ? String(r.jarak_lokasi_unras) : null,
      redaksi: r.redaksi ? String(r.redaksi) : null,
      last_outbound_synced_at: r.last_outbound_synced_at ? String(r.last_outbound_synced_at) : null,
      outbound_sync_status: (r.outbound_sync_status as any) || 'none'
    };
  }

  // ============================================================================
  // OUTBOUND SYNC JOB QUEUE (MIGRATION 013)
  // ============================================================================

  enqueueOutboundJobLocal(job: UnrasOutboundJob): UnrasOutboundJob {
    this.init();
    if (this.db) {
      const stmt = this.db.prepare(`
        INSERT INTO unras_outbound_jobs (
          id, protest_id, kode_unras, id_kejadian, payload,
          status, attempts, max_attempts, last_error, correlation_id,
          created_at, updated_at, started_at, processed_at, next_retry_at, locked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      stmt.run(
        job.id,
        job.protest_id,
        job.kode_unras,
        job.id_kejadian || null,
        typeof job.payload === "string" ? job.payload : JSON.stringify(job.payload),
        job.status,
        job.attempts,
        job.max_attempts,
        job.last_error || null,
        job.correlation_id || null,
        job.created_at,
        job.updated_at,
        job.started_at || null,
        job.processed_at || null,
        job.next_retry_at || null,
        job.locked_at || null
      );
    }
    return job;
  }

  claimOutboundJobLocal(workerId = "worker-local"): UnrasOutboundJob | null {
    this.init();
    if (!this.db) return null;
    const now = new Date().toISOString();
    const staleLockThreshold = new Date(Date.now() - 5 * 60 * 1000).toISOString();

    const selectStmt = this.db.prepare(`
      SELECT * FROM unras_outbound_jobs
      WHERE status = 'pending'
        AND (next_retry_at IS NULL OR next_retry_at <= ?)
        AND (locked_at IS NULL OR locked_at < ?)
      ORDER BY created_at ASC
      LIMIT 1
    `);

    const row = selectStmt.get(now, staleLockThreshold) as any;
    if (!row) return null;

    const updateStmt = this.db.prepare(`
      UPDATE unras_outbound_jobs
      SET status = 'processing',
          locked_at = ?,
          started_at = ?,
          attempts = attempts + 1,
          updated_at = ?
      WHERE id = ? AND status = ?
    `);

    const result = updateStmt.run(now, now, now, row.id, row.status);
    if (result.changes === 0) {
      return null;
    }

    return {
      id: row.id,
      protest_id: row.protest_id,
      kode_unras: row.kode_unras,
      id_kejadian: row.id_kejadian,
      payload: typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload,
      status: "processing",
      attempts: row.attempts + 1,
      max_attempts: row.max_attempts,
      last_error: row.last_error,
      correlation_id: row.correlation_id,
      created_at: row.created_at,
      updated_at: now,
      started_at: now,
      processed_at: row.processed_at,
      next_retry_at: row.next_retry_at,
      locked_at: now
    };
  }

  updateOutboundJobLocal(id: string, updates: Partial<UnrasOutboundJob>): void {
    this.init();
    if (!this.db) return;
    const fields: string[] = [];
    const values: any[] = [];

    if (updates.status !== undefined) { fields.push("status = ?"); values.push(updates.status); }
    if (updates.attempts !== undefined) { fields.push("attempts = ?"); values.push(updates.attempts); }
    if (updates.last_error !== undefined) { fields.push("last_error = ?"); values.push(updates.last_error ?? null); }
    if (updates.processed_at !== undefined) { fields.push("processed_at = ?"); values.push(updates.processed_at ?? null); }
    if (updates.next_retry_at !== undefined) { fields.push("next_retry_at = ?"); values.push(updates.next_retry_at ?? null); }
    if (updates.locked_at !== undefined) { fields.push("locked_at = ?"); values.push(updates.locked_at ?? null); }
    if (updates.accepted_at !== undefined) { fields.push("accepted_at = ?"); values.push(updates.accepted_at ?? null); }
    if (updates.callback_received_at !== undefined) { fields.push("callback_received_at = ?"); values.push(updates.callback_received_at ?? null); }
    if (updates.callback_result !== undefined) { fields.push("callback_result = ?"); values.push(updates.callback_result ?? null); }
    fields.push("updated_at = ?");
    values.push(new Date().toISOString());

    values.push(id);
    this.db.prepare(`UPDATE unras_outbound_jobs SET ${fields.join(", ")} WHERE id = ?`).run(...values);
  }

  clearOutboundJobsLocal(): void {
    this.init();
    if (this.db) {
      this.db.exec("DELETE FROM unras_outbound_jobs;");
    }
  }

  getLatestOutboundJobByProtestIdLocal(protestId: string): UnrasOutboundJob | null {
    this.init();
    if (!this.db) return null;
    const row = this.db.prepare(`
      SELECT * FROM unras_outbound_jobs
      WHERE protest_id = ?
      ORDER BY created_at DESC
      LIMIT 1
    `).get(protestId) as any;

    if (!row) return null;
    return {
      id: row.id,
      protest_id: row.protest_id,
      kode_unras: row.kode_unras,
      id_kejadian: row.id_kejadian,
      payload: typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload,
      status: row.status,
      attempts: row.attempts,
      max_attempts: row.max_attempts,
      last_error: row.last_error,
      correlation_id: row.correlation_id,
      created_at: row.created_at,
      updated_at: row.updated_at,
      started_at: row.started_at,
      processed_at: row.processed_at,
      next_retry_at: row.next_retry_at,
      locked_at: row.locked_at,
      accepted_at: row.accepted_at || null,
      callback_received_at: row.callback_received_at || null,
      callback_result: row.callback_result || null
    };
  }

  getOutboundJobByIdLocal(jobId: string): UnrasOutboundJob | null {
    this.init();
    if (!this.db) return null;
    const row = this.db.prepare(`
      SELECT * FROM unras_outbound_jobs
      WHERE id = ?
      LIMIT 1
    `).get(jobId) as any;

    if (!row) return null;
    return {
      id: row.id,
      protest_id: row.protest_id,
      kode_unras: row.kode_unras,
      id_kejadian: row.id_kejadian,
      payload: typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload,
      status: row.status,
      attempts: row.attempts,
      max_attempts: row.max_attempts,
      last_error: row.last_error,
      correlation_id: row.correlation_id,
      created_at: row.created_at,
      updated_at: row.updated_at,
      started_at: row.started_at,
      processed_at: row.processed_at,
      next_retry_at: row.next_retry_at,
      locked_at: row.locked_at,
      accepted_at: row.accepted_at || null,
      callback_received_at: row.callback_received_at || null,
      callback_result: row.callback_result || null
    };
  }

  resetStaleOutboundJobLocksLocal(timeoutMs = 5 * 60 * 1000): number {
    this.init();
    if (!this.db) return 0;
    const now = new Date().toISOString();
    const threshold = new Date(Date.now() - timeoutMs).toISOString();
    // 1. Jobs that crashed before 202 acceptance can safely be reset to pending
    const resetResult = this.db.prepare(`
      UPDATE unras_outbound_jobs
      SET status = 'pending',
          locked_at = NULL,
          updated_at = ?
      WHERE status = 'processing' AND locked_at < ? AND accepted_at IS NULL AND callback_received_at IS NULL
    `).run(now, threshold);
    // 2. Jobs that received 202 Accepted but timed out waiting for callback MUST NOT auto-retry (ambiguous Excel state)
    const timedOutResult = this.db.prepare(`
      UPDATE unras_outbound_jobs
      SET status = 'failed',
          locked_at = NULL,
          next_retry_at = NULL,
          processed_at = ?,
          last_error = COALESCE(last_error, 'Power Automate menerima job (HTTP 202) namun callback konfirmasi tidak diterima dalam batas waktu (callback timeout). Gunakan Retry manual jika Excel belum terbarui.'),
          updated_at = ?
      WHERE status = 'processing' AND locked_at < ? AND accepted_at IS NOT NULL AND callback_received_at IS NULL
    `).run(now, now, threshold);
    return Number(resetResult.changes || 0) + Number(timedOutResult.changes || 0);
  }

  /**
   * Atomically finalizes an in-flight ('processing') outbound job on callback arrival.
   * Returns true ONLY if this call transitioned the job from status='processing' AND callback_received_at IS NULL.
   */
  finalizeOutboundJobCallbackLocal(
    id: string,
    updates: {
      status: "success" | "failed";
      last_error: string | null;
      processed_at: string;
      callback_received_at: string;
      callback_result: string;
      next_retry_at?: string | null;
    }
  ): boolean {
    this.init();
    if (!this.db) return false;
    const now = new Date().toISOString();
    const result = this.db.prepare(`
      UPDATE unras_outbound_jobs
      SET status = ?,
          last_error = ?,
          processed_at = ?,
          callback_received_at = ?,
          callback_result = ?,
          locked_at = NULL,
          next_retry_at = ?,
          updated_at = ?
      WHERE id = ? AND status = 'processing' AND callback_received_at IS NULL
    `).run(
      updates.status,
      updates.last_error,
      updates.processed_at,
      updates.callback_received_at,
      updates.callback_result,
      updates.next_retry_at ?? null,
      now,
      id
    );
    return Number(result.changes || 0) === 1;
  }

  hasRecoverablePendingJobsLocal(graceWindowMs = 8000): boolean {
    this.init();
    if (!this.db) return false;
    const now = new Date().toISOString();
    const createdBefore = new Date(Date.now() - graceWindowMs).toISOString();
    const staleLockThreshold = new Date(Date.now() - 5 * 60 * 1000).toISOString();

    const row = this.db.prepare(`
      SELECT id FROM unras_outbound_jobs
      WHERE (
        (status = 'pending' AND (locked_at IS NULL OR locked_at < ?) AND (
          (attempts = 0 AND created_at <= ?)
          OR (attempts > 0 AND (next_retry_at IS NULL OR next_retry_at <= ?))
        ))
        OR (status = 'processing' AND locked_at < ?)
      )
      LIMIT 1
    `).get(staleLockThreshold, createdBefore, now, staleLockThreshold) as any;

    return Boolean(row);
  }
}

// Global Singleton
let globalProtestStore: ProtestDataStore | null = null;

export function getProtestStore(): ProtestDataStore {
  if (!globalProtestStore) {
    globalProtestStore = new ProtestDataStore();
  }
  return globalProtestStore;
}

export const protestStore = getProtestStore();
