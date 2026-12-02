import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase";
import type { UserProfile } from "@/lib/types/protests";
import {
  parseAnalyticsIsoTimestamp,
  type StagedAllianceRecord,
  type StagedIssueRecord
} from "@/lib/analytics-csv-parser";
import {
  extractRecordStatusRaw,
  isEligibleAnalyticsStatus,
  normalizeAnalyticsStatus,
  validateEventStatusConsistency
} from "@/lib/analytics-status";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUPABASE_FETCH_PAGE_SIZE = 1000;

export interface InfographicsFilters {
  tahun?: number;
  urutan_bulan?: number;
  bulan?: string;
  regional?: string;
  provinsi?: string;
  kp_kpw?: string;
  kategori_aliansi?: string;
  kategori_isu?: string;
}

export interface AnalyticsServiceDeps {
  sqliteDb?: DatabaseSync;
  supabase?: SupabaseClient | null;
  now?: Date;
}

export interface ServiceResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  code?: string;
}

function resolveSupabase(explicit?: SupabaseClient | null): SupabaseClient | null {
  if (explicit !== undefined) return explicit;
  if (!isSupabaseConfigured()) return null;
  return getSupabaseAdminClient();
}

export function isValidUuid(value?: string | null): value is string {
  return Boolean(value && UUID_REGEX.test(value.trim()));
}

function parseJsonSafe<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

function normLabel(value: string | null | undefined, fallback = "Tidak Diketahui"): string {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

function matchesTextFilter(actual: string | null | undefined, filterValue?: string): boolean {
  if (!filterValue) return true;
  return normLabel(actual, "").toLowerCase() === filterValue.trim().toLowerCase();
}

const MONTH_NAMES = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember"
] as const;

function resolveRecordWibDateMeta(r: {
  raw_row?: Record<string, string>;
  tanggal_raw?: string | null;
  tanggal_kejadian: string | null;
  tahun: number | null;
  urutan_bulan: number | null;
  bulan: string | null;
}): {
  date: string | null;
  year: number | null;
  monthNum: number | null;
  monthName: string | null;
} {
  let rawIso: string | undefined;
  if (r.raw_row && typeof r.raw_row === "object") {
    for (const [k, v] of Object.entries(r.raw_row)) {
      if (k.trim().toLowerCase() === "iso") {
        rawIso = v;
        break;
      }
    }
  }
  if (rawIso !== undefined) {
    const parsed = parseAnalyticsIsoTimestamp(rawIso);
    if (parsed.valid) {
      return {
        date: parsed.wibDate,
        year: parsed.wibYear,
        monthNum: parsed.wibMonth,
        monthName: parsed.wibMonthName
      };
    }
    return { date: null, year: null, monthNum: null, monthName: null };
  }

  if (r.tanggal_kejadian && /^\d{4}-\d{2}-\d{2}$/.test(r.tanggal_kejadian)) {
    const y = Number(r.tanggal_kejadian.slice(0, 4));
    const m = Number(r.tanggal_kejadian.slice(5, 7));
    return {
      date: r.tanggal_kejadian,
      year: r.tahun ?? y,
      monthNum: r.urutan_bulan ?? m,
      monthName: r.bulan ?? (m >= 1 && m <= 12 ? MONTH_NAMES[m - 1] : null)
    };
  }

  return {
    date: r.tanggal_kejadian,
    year: r.tahun,
    monthNum: r.urutan_bulan,
    monthName: r.bulan
  };
}

/**
 * Computes dashboard-ready aggregations from staged/published alliance & issue rows.
 * Never double-counts distinct ID UNRAS events and never merges mismatched IDs.
 */
export function computeAnalyticsAggregation(params: {
  allianceRows: StagedAllianceRecord[];
  issueRows: StagedIssueRecord[];
  allianceValidationSummary?: Record<string, any>;
  issueValidationSummary?: Record<string, any>;
  filters?: InfographicsFilters;
}) {
  const f = params.filters ?? {};

  // Step 1: Status eligibility filtering BEFORE any aggregation
  const eligibleAllianceRows: StagedAllianceRecord[] = [];
  const excludedAllianceRows: StagedAllianceRecord[] = [];
  const eligibleEventIds = new Set<string>();
  const excludedByStatus: Record<string, number> = {};

  for (const r of params.allianceRows) {
    const rawStatus = extractRecordStatusRaw(r);
    if (isEligibleAnalyticsStatus(rawStatus)) {
      eligibleAllianceRows.push(r);
      eligibleEventIds.add(r.id_unras);
    } else {
      excludedAllianceRows.push(r);
      const statusLabel = normalizeAnalyticsStatus(rawStatus) ?? "(Kosong)";
      excludedByStatus[statusLabel] = (excludedByStatus[statusLabel] ?? 0) + 1;
    }
  }

  const excludedEventIds = new Set<string>();
  for (const r of excludedAllianceRows) {
    if (!eligibleEventIds.has(r.id_unras)) {
      excludedEventIds.add(r.id_unras);
    }
  }

  // Issue rows are eligible ONLY if their ID UNRAS belongs to an eligible alliance event
  const eligibleIssueRows: StagedIssueRecord[] = [];
  const allIssueEventIds = new Set<string>();
  for (const r of params.issueRows) {
    allIssueEventIds.add(r.id_unras);
    if (eligibleEventIds.has(r.id_unras)) {
      eligibleIssueRows.push(r);
    }
  }
  const excludedIssueCount = params.issueRows.length - eligibleIssueRows.length;

  // Build available filter values from eligible rows only
  const yearsSet = new Set<number>();
  const monthsMap = new Map<string, { urutan_bulan: number; bulan: string }>();
  const regionalSet = new Set<string>();
  const provinsiSet = new Set<string>();
  const kpKpwSet = new Set<string>();
  const allianceCatSet = new Set<string>();
  const issueCatSet = new Set<string>();

  for (const r of eligibleAllianceRows) {
    const dm = resolveRecordWibDateMeta(r);
    if (dm.year !== null) yearsSet.add(dm.year);
    if (dm.monthName) {
      const key = `${dm.monthNum ?? 99}:${dm.monthName}`;
      monthsMap.set(key, { urutan_bulan: dm.monthNum ?? 99, bulan: dm.monthName });
    }
    if (r.regional) regionalSet.add(r.regional);
    if (r.provinsi) provinsiSet.add(r.provinsi);
    if (r.kp_kpw) kpKpwSet.add(r.kp_kpw);
    if (r.kategori_aliansi) allianceCatSet.add(r.kategori_aliansi);
  }
  for (const r of eligibleIssueRows) {
    const dm = resolveRecordWibDateMeta(r);
    if (dm.year !== null) yearsSet.add(dm.year);
    if (dm.monthName) {
      const key = `${dm.monthNum ?? 99}:${dm.monthName}`;
      monthsMap.set(key, { urutan_bulan: dm.monthNum ?? 99, bulan: dm.monthName });
    }
    if (r.regional) regionalSet.add(r.regional);
    if (r.provinsi) provinsiSet.add(r.provinsi);
    if (r.kp_kpw) kpKpwSet.add(r.kp_kpw);
    if (r.kategori_aliansi) allianceCatSet.add(r.kategori_aliansi);
    if (r.kategori_isu) issueCatSet.add(r.kategori_isu);
  }

  const filteredAlliance = eligibleAllianceRows.filter((r) => {
    const dm = resolveRecordWibDateMeta(r);
    if (f.tahun !== undefined && dm.year !== f.tahun) return false;
    if (f.urutan_bulan !== undefined && dm.monthNum !== f.urutan_bulan) return false;
    if (!matchesTextFilter(dm.monthName, f.bulan)) return false;
    if (!matchesTextFilter(r.regional, f.regional)) return false;
    if (!matchesTextFilter(r.provinsi, f.provinsi)) return false;
    if (!matchesTextFilter(r.kp_kpw, f.kp_kpw)) return false;
    if (!matchesTextFilter(r.kategori_aliansi, f.kategori_aliansi)) return false;
    return true;
  });

  const filteredIssue = eligibleIssueRows.filter((r) => {
    const dm = resolveRecordWibDateMeta(r);
    if (f.tahun !== undefined && dm.year !== f.tahun) return false;
    if (f.urutan_bulan !== undefined && dm.monthNum !== f.urutan_bulan) return false;
    if (!matchesTextFilter(dm.monthName, f.bulan)) return false;
    if (!matchesTextFilter(r.regional, f.regional)) return false;
    if (!matchesTextFilter(r.provinsi, f.provinsi)) return false;
    if (!matchesTextFilter(r.kp_kpw, f.kp_kpw)) return false;
    if (!matchesTextFilter(r.kategori_aliansi, f.kategori_aliansi)) return false;
    if (!matchesTextFilter(r.kategori_isu, f.kategori_isu)) return false;
    return true;
  });

  const distinctAllianceEvents = new Set<string>();
  const distinctIssueEvents = new Set<string>();
  const monthlyMap = new Map<
    string,
    {
      tahun: number | null;
      urutan_bulan: number;
      bulan: string;
      event_ids: Set<string>;
      alliance_rows: number;
      issue_details: number;
    }
  >();
  const timelineMap = new Map<string, Set<string>>();
  const allianceDistMap = new Map<string, { event_ids: Set<string>; row_count: number }>();
  const regionalDistMap = new Map<string, Set<string>>();
  const provinsiDistMap = new Map<string, Set<string>>();
  const kpKpwDistMap = new Map<string, Set<string>>();
  const issueDistMap = new Map<string, { event_ids: Set<string>; detail_count: number }>();

  let minDate: string | null = null;
  let maxDate: string | null = null;

  for (const r of filteredAlliance) {
    distinctAllianceEvents.add(r.id_unras);
    const dm = resolveRecordWibDateMeta(r);

    if (dm.date) {
      if (!minDate || dm.date < minDate) minDate = dm.date;
      if (!maxDate || dm.date > maxDate) maxDate = dm.date;

      let dateSet = timelineMap.get(dm.date);
      if (!dateSet) {
        dateSet = new Set<string>();
        timelineMap.set(dm.date, dateSet);
      }
      dateSet.add(r.id_unras);
    }

    const monthNum = dm.monthNum ?? 99;
    const monthName = normLabel(dm.monthName, monthNum <= 12 ? `Bulan ${monthNum}` : "Tidak Diketahui");
    const monthKey = `${dm.year ?? 0}-${String(monthNum).padStart(2, "0")}-${monthName}`;
    let mEntry = monthlyMap.get(monthKey);
    if (!mEntry) {
      mEntry = {
        tahun: dm.year,
        urutan_bulan: monthNum,
        bulan: monthName,
        event_ids: new Set<string>(),
        alliance_rows: 0,
        issue_details: 0
      };
      monthlyMap.set(monthKey, mEntry);
    }
    mEntry.event_ids.add(r.id_unras);
    mEntry.alliance_rows += 1;

    const allianceCat = normLabel(r.kategori_aliansi);
    let aEntry = allianceDistMap.get(allianceCat);
    if (!aEntry) {
      aEntry = { event_ids: new Set<string>(), row_count: 0 };
      allianceDistMap.set(allianceCat, aEntry);
    }
    aEntry.event_ids.add(r.id_unras);
    aEntry.row_count += 1;

    const reg = normLabel(r.regional);
    if (!regionalDistMap.has(reg)) regionalDistMap.set(reg, new Set());
    regionalDistMap.get(reg)!.add(r.id_unras);

    const prov = normLabel(r.provinsi);
    if (!provinsiDistMap.has(prov)) provinsiDistMap.set(prov, new Set());
    provinsiDistMap.get(prov)!.add(r.id_unras);

    const kp = normLabel(r.kp_kpw);
    if (!kpKpwDistMap.has(kp)) kpKpwDistMap.set(kp, new Set());
    kpKpwDistMap.get(kp)!.add(r.id_unras);
  }

  for (const r of filteredIssue) {
    distinctIssueEvents.add(r.id_unras);
    const dm = resolveRecordWibDateMeta(r);

    const monthNum = dm.monthNum ?? 99;
    const monthName = normLabel(dm.monthName, monthNum <= 12 ? `Bulan ${monthNum}` : "Tidak Diketahui");
    const monthKey = `${dm.year ?? 0}-${String(monthNum).padStart(2, "0")}-${monthName}`;
    let mEntry = monthlyMap.get(monthKey);
    if (!mEntry) {
      mEntry = {
        tahun: dm.year,
        urutan_bulan: monthNum,
        bulan: monthName,
        event_ids: new Set<string>(),
        alliance_rows: 0,
        issue_details: 0
      };
      monthlyMap.set(monthKey, mEntry);
    }
    mEntry.issue_details += 1;

    const issueCat = normLabel(r.kategori_isu);
    let iEntry = issueDistMap.get(issueCat);
    if (!iEntry) {
      iEntry = { event_ids: new Set<string>(), detail_count: 0 };
      issueDistMap.set(issueCat, iEntry);
    }
    iEntry.event_ids.add(r.id_unras);
    iEntry.detail_count += 1;
  }

  const unmatchedInIssue = [...allIssueEventIds]
    .filter((id) => !eligibleEventIds.has(id))
    .sort();
  const unmatchedInAlliance = [...eligibleEventIds]
    .filter((id) => !allIssueEventIds.has(id))
    .sort();

  const monthlyEvents = [...monthlyMap.values()]
    .sort((a, b) => (a.tahun ?? 0) - (b.tahun ?? 0) || a.urutan_bulan - b.urutan_bulan)
    .map((m) => ({
      tahun: m.tahun,
      urutan_bulan: m.urutan_bulan,
      bulan: m.bulan,
      distinct_events: m.event_ids.size,
      alliance_rows: m.alliance_rows,
      issue_details: m.issue_details
    }));

  const timeline = [...timelineMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, ids]) => ({
      date,
      distinct_events: ids.size
    }));

  const allianceDistribution = [...allianceDistMap.entries()]
    .map(([kategori_aliansi, entry]) => ({
      kategori_aliansi,
      distinct_events: entry.event_ids.size,
      row_count: entry.row_count
    }))
    .sort((a, b) => b.distinct_events - a.distinct_events || a.kategori_aliansi.localeCompare(b.kategori_aliansi));

  const issueDistribution = [...issueDistMap.entries()]
    .map(([kategori_isu, entry]) => ({
      kategori_isu,
      detail_count: entry.detail_count,
      unique_event_count: entry.event_ids.size
    }))
    .sort((a, b) => b.detail_count - a.detail_count || a.kategori_isu.localeCompare(b.kategori_isu));

  const toGeoList = (map: Map<string, Set<string>>, keyName: string) =>
    [...map.entries()]
      .map(([name, ids]) => ({ [keyName]: name, distinct_events: ids.size }))
      .sort((a, b) => (b.distinct_events as number) - (a.distinct_events as number));

  const warnings = Array.isArray(params.allianceValidationSummary?.warnings)
    ? params.allianceValidationSummary!.warnings
    : [];

  return {
    totals: {
      total_distinct_events: distinctAllianceEvents.size,
      distinct_alliance_events: distinctAllianceEvents.size,
      distinct_issue_events: distinctIssueEvents.size,
      total_alliance_rows: filteredAlliance.length,
      total_issue_details: filteredIssue.length
    },
    dataset_period: {
      start_date: minDate,
      end_date: maxDate,
      years: [...yearsSet].sort((a, b) => a - b)
    },
    monthly_events: monthlyEvents,
    timeline,
    alliance_distribution: allianceDistribution,
    issue_distribution: issueDistribution,
    regional_distribution: toGeoList(regionalDistMap, "regional"),
    provincial_distribution: toGeoList(provinsiDistMap, "provinsi"),
    kp_kpw_distribution: toGeoList(kpKpwDistMap, "kp_kpw"),
    available_filters: {
      tahun: [...yearsSet].sort((a, b) => a - b),
      bulan: [...monthsMap.values()]
        .sort((a, b) => a.urutan_bulan - b.urutan_bulan)
        .map((m) => ({ urutan_bulan: m.urutan_bulan, bulan: m.bulan })),
      regional: [...regionalSet].sort(),
      provinsi: [...provinsiSet].sort(),
      kp_kpw: [...kpKpwSet].sort(),
      kategori_aliansi: [...allianceCatSet].sort(),
      kategori_isu: [...issueCatSet].sort()
    },
    data_quality: {
      total_source_records: params.allianceRows.length + params.issueRows.length,
      total_source_alliance_records: params.allianceRows.length,
      total_source_issue_records: params.issueRows.length,
      eligible_records: eligibleAllianceRows.length + eligibleIssueRows.length,
      eligible_alliance_records: eligibleAllianceRows.length,
      eligible_issue_records: eligibleIssueRows.length,
      excluded_records: excludedAllianceRows.length + excludedIssueCount,
      excluded_alliance_records: excludedAllianceRows.length,
      excluded_issue_records: excludedIssueCount,
      excluded_by_status: excludedByStatus,
      eligible_distinct_event_ids: eligibleEventIds.size,
      excluded_distinct_event_ids: excludedEventIds.size,
      warnings_count: warnings.length,
      warnings,
      unmatched_in_issue_count: unmatchedInIssue.length,
      unmatched_in_alliance_count: unmatchedInAlliance.length,
      unmatched_in_issue: unmatchedInIssue.slice(0, 100),
      unmatched_in_alliance: unmatchedInAlliance.slice(0, 100),
      invalid_alliance_dates_count:
        params.allianceValidationSummary?.summary?.invalid_dates?.length ?? 0,
      invalid_issue_dates_count:
        params.issueValidationSummary?.summary?.invalid_dates?.length ?? 0
    }
  };
}

async function fetchAllRecordsSupabase<T>(
  supabase: SupabaseClient,
  table: "analytics_alliance_records" | "analytics_issue_records",
  importId: string
): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += SUPABASE_FETCH_PAGE_SIZE) {
    const { data, error } = await supabase
      .from(table)
      .select("*")
      .eq("import_id", importId)
      .order("row_number", { ascending: true })
      .range(offset, offset + SUPABASE_FETCH_PAGE_SIZE - 1);

    if (error) {
      throw new Error(`Gagal memuat data ${table}: ${error.message}`);
    }
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < SUPABASE_FETCH_PAGE_SIZE) break;
  }
  return rows;
}

/**
 * Publishes a previously validated & staged pair of imports atomically.
 */
export async function publishStagedAnalytics(params: {
  allianceImportId: string;
  issueImportId: string;
  publishedBy: UserProfile;
  deps?: AnalyticsServiceDeps;
}): Promise<ServiceResult<Record<string, unknown>>> {
  if (!isValidUuid(params.allianceImportId) || !isValidUuid(params.issueImportId)) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_IMPORT_ID",
      error: "alliance_import_id dan issue_import_id harus berupa UUID yang valid."
    };
  }

  const now = params.deps?.now ?? new Date();
  const nowIso = now.toISOString();

  if (params.deps?.sqliteDb) {
    const db = params.deps.sqliteDb;
    const allianceImp = db
      .prepare(`SELECT * FROM analytics_imports WHERE id = ?`)
      .get(params.allianceImportId) as Record<string, any> | undefined;
    const issueImp = db
      .prepare(`SELECT * FROM analytics_imports WHERE id = ?`)
      .get(params.issueImportId) as Record<string, any> | undefined;

    if (!allianceImp || !issueImp) {
      return {
        ok: false,
        status: 404,
        code: "STAGING_NOT_FOUND",
        error: "Data staging aliansi atau isu tidak ditemukan."
      };
    }

    if (allianceImp.dataset_type !== "alliance" || issueImp.dataset_type !== "issue") {
      return {
        ok: false,
        status: 400,
        code: "INVALID_DATASET_TYPE",
        error: "Tipe dataset staging tidak sesuai (harus alliance dan issue)."
      };
    }

    if (
      params.publishedBy.role !== "admin" &&
      (allianceImp.uploaded_by_id !== params.publishedBy.id ||
        issueImp.uploaded_by_id !== params.publishedBy.id)
    ) {
      return {
        ok: false,
        status: 403,
        code: "STAGING_OWNERSHIP_DENIED",
        error: "Anda hanya dapat mempublikasikan staging yang Anda unggah sendiri."
      };
    }

    if (allianceImp.status === "published" || issueImp.status === "published") {
      return {
        ok: false,
        status: 409,
        code: "ALREADY_PUBLISHED",
        error: "Dataset staging ini sudah pernah dipublikasikan."
      };
    }

    if (allianceImp.status !== "staged" || issueImp.status !== "staged") {
      return {
        ok: false,
        status: 400,
        code: "INVALID_STAGING_STATUS",
        error: "Status staging tidak valid untuk publikasi."
      };
    }

    if (allianceImp.expires_at <= nowIso || issueImp.expires_at <= nowIso) {
      return {
        ok: false,
        status: 410,
        code: "STAGING_EXPIRED",
        error: "Sesi staging telah kedaluwarsa (>24 jam). Silakan unggah dan validasi ulang."
      };
    }

    const allianceRows = db
      .prepare(`SELECT * FROM analytics_alliance_records WHERE import_id = ? ORDER BY row_number ASC`)
      .all(params.allianceImportId) as unknown as StagedAllianceRecord[];
    const issueRows = db
      .prepare(`SELECT * FROM analytics_issue_records WHERE import_id = ? ORDER BY row_number ASC`)
      .all(params.issueImportId) as unknown as StagedIssueRecord[];

    if (allianceRows.length === 0 || issueRows.length === 0) {
      return {
        ok: false,
        status: 400,
        code: "EMPTY_STAGED_RECORDS",
        error: "Record staging kosong; publikasi dibatalkan."
      };
    }

    const statusCheck = validateEventStatusConsistency(allianceRows, issueRows);
    if (!statusCheck.ok) {
      return {
        ok: false,
        status: 422,
        code: "STATUS_MAPPING_CONFLICT",
        error: statusCheck.conflicts[0].reason
      };
    }

    const allianceSummary = parseJsonSafe<Record<string, any>>(allianceImp.validation_summary, {});
    const issueSummary = parseJsonSafe<Record<string, any>>(issueImp.validation_summary, {});
    const aggregation = computeAnalyticsAggregation({
      allianceRows,
      issueRows,
      allianceValidationSummary: allianceSummary,
      issueValidationSummary: issueSummary
    });

    const summaryMetrics = {
      ...aggregation.totals,
      dataset_period: aggregation.dataset_period,
      data_quality: {
        warnings_count: aggregation.data_quality.warnings_count,
        unmatched_in_issue_count: aggregation.data_quality.unmatched_in_issue_count,
        unmatched_in_alliance_count: aggregation.data_quality.unmatched_in_alliance_count
      }
    };
    const warnings = aggregation.data_quality.warnings;

    const pubId = crypto.randomUUID();
    let versionNumber = 1;

    db.exec("BEGIN IMMEDIATE");
    try {
      const maxRow = db
        .prepare(`SELECT COALESCE(MAX(version_number), 0) AS max_v FROM analytics_publications`)
        .get() as { max_v: number };
      versionNumber = (maxRow?.max_v ?? 0) + 1;

      db.prepare(`UPDATE analytics_publications SET is_active = 0 WHERE is_active = 1`).run();
      db.prepare(
        `INSERT INTO analytics_publications (
          id, version_number, alliance_import_id, issue_import_id, is_active,
          summary_metrics, validation_warnings, published_by_id, published_by_name, published_at
        ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
      ).run(
        pubId,
        versionNumber,
        params.allianceImportId,
        params.issueImportId,
        JSON.stringify(summaryMetrics),
        JSON.stringify(warnings),
        params.publishedBy.id,
        params.publishedBy.name,
        nowIso
      );

      db.prepare(`UPDATE analytics_imports SET status = 'published' WHERE id IN (?, ?)`).run(
        params.allianceImportId,
        params.issueImportId
      );
      db.exec("COMMIT");
    } catch (err: any) {
      db.exec("ROLLBACK");
      return {
        ok: false,
        status: 500,
        code: "PUBLISH_ATOMIC_FAILED",
        error: err?.message || "Publikasi atomik gagal; versi aktif sebelumnya tetap dipertahankan."
      };
    }

    return {
      ok: true,
      status: 201,
      data: {
        publication_id: pubId,
        version_number: versionNumber,
        alliance_import_id: params.allianceImportId,
        issue_import_id: params.issueImportId,
        published_by_id: params.publishedBy.id,
        published_by_name: params.publishedBy.name,
        published_at: nowIso,
        summary_metrics: summaryMetrics
      }
    };
  }

  const supabase = resolveSupabase(params.deps?.supabase);
  if (!supabase) {
    return {
      ok: false,
      status: 503,
      code: "SUPABASE_UNAVAILABLE",
      error: "Database analytics belum terkonfigurasi."
    };
  }

  const { data: importsData, error: importsErr } = await supabase
    .from("analytics_imports")
    .select("*")
    .in("id", [params.allianceImportId, params.issueImportId]);

  if (importsErr) {
    return { ok: false, status: 500, code: "QUERY_FAILED", error: importsErr.message };
  }

  const allianceImp = (importsData ?? []).find((r: any) => r.id === params.allianceImportId);
  const issueImp = (importsData ?? []).find((r: any) => r.id === params.issueImportId);

  if (!allianceImp || !issueImp) {
    return {
      ok: false,
      status: 404,
      code: "STAGING_NOT_FOUND",
      error: "Data staging aliansi atau isu tidak ditemukan."
    };
  }

  if (allianceImp.dataset_type !== "alliance" || issueImp.dataset_type !== "issue") {
    return {
      ok: false,
      status: 400,
      code: "INVALID_DATASET_TYPE",
      error: "Tipe dataset staging tidak sesuai (harus alliance dan issue)."
    };
  }

  if (
    params.publishedBy.role !== "admin" &&
    (allianceImp.uploaded_by_id !== params.publishedBy.id ||
      issueImp.uploaded_by_id !== params.publishedBy.id)
  ) {
    return {
      ok: false,
      status: 403,
      code: "STAGING_OWNERSHIP_DENIED",
      error: "Anda hanya dapat mempublikasikan staging yang Anda unggah sendiri."
    };
  }

  if (allianceImp.status === "published" || issueImp.status === "published") {
    return {
      ok: false,
      status: 409,
      code: "ALREADY_PUBLISHED",
      error: "Dataset staging ini sudah pernah dipublikasikan."
    };
  }

  if (allianceImp.status !== "staged" || issueImp.status !== "staged") {
    return {
      ok: false,
      status: 400,
      code: "INVALID_STAGING_STATUS",
      error: "Status staging tidak valid untuk publikasi."
    };
  }

  if (new Date(allianceImp.expires_at).getTime() <= now.getTime() || new Date(issueImp.expires_at).getTime() <= now.getTime()) {
    return {
      ok: false,
      status: 410,
      code: "STAGING_EXPIRED",
      error: "Sesi staging telah kedaluwarsa (>24 jam). Silakan unggah dan validasi ulang."
    };
  }

  const [allianceRows, issueRows] = await Promise.all([
    fetchAllRecordsSupabase<StagedAllianceRecord>(supabase, "analytics_alliance_records", params.allianceImportId),
    fetchAllRecordsSupabase<StagedIssueRecord>(supabase, "analytics_issue_records", params.issueImportId)
  ]);

  if (allianceRows.length === 0 || issueRows.length === 0) {
    return {
      ok: false,
      status: 400,
      code: "EMPTY_STAGED_RECORDS",
      error: "Record staging kosong; publikasi dibatalkan."
    };
  }

  const statusCheck = validateEventStatusConsistency(allianceRows, issueRows);
  if (!statusCheck.ok) {
    return {
      ok: false,
      status: 422,
      code: "STATUS_MAPPING_CONFLICT",
      error: statusCheck.conflicts[0].reason
    };
  }

  const allianceSummary = parseJsonSafe<Record<string, any>>(allianceImp.validation_summary, {});
  const issueSummary = parseJsonSafe<Record<string, any>>(issueImp.validation_summary, {});
  const aggregation = computeAnalyticsAggregation({
    allianceRows,
    issueRows,
    allianceValidationSummary: allianceSummary,
    issueValidationSummary: issueSummary
  });

  const summaryMetrics = {
    ...aggregation.totals,
    dataset_period: aggregation.dataset_period,
    data_quality: {
      warnings_count: aggregation.data_quality.warnings_count,
      unmatched_in_issue_count: aggregation.data_quality.unmatched_in_issue_count,
      unmatched_in_alliance_count: aggregation.data_quality.unmatched_in_alliance_count
    }
  };
  const warnings = aggregation.data_quality.warnings;

  const { data: pubData, error: rpcError } = await supabase.rpc("publish_analytics_version_atomic", {
    p_alliance_import_id: params.allianceImportId,
    p_issue_import_id: params.issueImportId,
    p_published_by_id: params.publishedBy.id,
    p_published_by_name: params.publishedBy.name,
    p_summary_metrics: summaryMetrics,
    p_validation_warnings: warnings
  });

  if (rpcError || !pubData) {
    return {
      ok: false,
      status: 500,
      code: "PUBLISH_ATOMIC_FAILED",
      error: rpcError?.message || "Publikasi atomik gagal; versi aktif sebelumnya tetap dipertahankan."
    };
  }

  return {
    ok: true,
    status: 201,
    data: {
      publication_id: pubData.id,
      version_number: pubData.version_number,
      alliance_import_id: pubData.alliance_import_id,
      issue_import_id: pubData.issue_import_id,
      published_by_id: pubData.published_by_id,
      published_by_name: pubData.published_by_name,
      published_at: pubData.published_at,
      summary_metrics: pubData.summary_metrics ?? summaryMetrics
    }
  };
}

/**
 * Fetches the currently active analytics publication & computes dashboard-ready infographics.
 */
export async function getActiveAnalyticsInfographics(params: {
  filters?: InfographicsFilters;
  deps?: AnalyticsServiceDeps;
}): Promise<ServiceResult<Record<string, unknown>>> {
  if (params.deps?.sqliteDb) {
    const db = params.deps.sqliteDb;
    const pub = db
      .prepare(`SELECT * FROM analytics_publications WHERE is_active = 1 LIMIT 1`)
      .get() as Record<string, any> | undefined;

    if (!pub) {
      return {
        ok: true,
        status: 200,
        data: { publication: null, infographics: null }
      };
    }

    const allianceImp = db
      .prepare(`SELECT id, file_name, file_sha256, encoding_detected, row_count, unique_id_unras_count, validation_summary FROM analytics_imports WHERE id = ?`)
      .get(pub.alliance_import_id) as Record<string, any> | undefined;
    const issueImp = db
      .prepare(`SELECT id, file_name, file_sha256, encoding_detected, row_count, unique_id_unras_count, validation_summary FROM analytics_imports WHERE id = ?`)
      .get(pub.issue_import_id) as Record<string, any> | undefined;

    const allianceRows = db
      .prepare(`SELECT * FROM analytics_alliance_records WHERE import_id = ? ORDER BY row_number ASC`)
      .all(pub.alliance_import_id) as unknown as StagedAllianceRecord[];
    const issueRows = db
      .prepare(`SELECT * FROM analytics_issue_records WHERE import_id = ? ORDER BY row_number ASC`)
      .all(pub.issue_import_id) as unknown as StagedIssueRecord[];

    const infographics = computeAnalyticsAggregation({
      allianceRows,
      issueRows,
      allianceValidationSummary: parseJsonSafe(allianceImp?.validation_summary, {}),
      issueValidationSummary: parseJsonSafe(issueImp?.validation_summary, {}),
      filters: params.filters
    });

    return {
      ok: true,
      status: 200,
      data: {
        publication: {
          id: pub.id,
          version_number: pub.version_number,
          published_by_id: pub.published_by_id,
          published_by_name: pub.published_by_name,
          published_at: pub.published_at,
          sources: {
            alliance: allianceImp
              ? {
                  import_id: allianceImp.id,
                  file_name: allianceImp.file_name,
                  file_sha256: allianceImp.file_sha256,
                  encoding_detected: allianceImp.encoding_detected,
                  row_count: allianceImp.row_count,
                  unique_id_unras_count: allianceImp.unique_id_unras_count
                }
              : null,
            issue: issueImp
              ? {
                  import_id: issueImp.id,
                  file_name: issueImp.file_name,
                  file_sha256: issueImp.file_sha256,
                  encoding_detected: issueImp.encoding_detected,
                  row_count: issueImp.row_count,
                  unique_id_unras_count: issueImp.unique_id_unras_count
                }
              : null
          }
        },
        infographics
      }
    };
  }

  const supabase = resolveSupabase(params.deps?.supabase);
  if (!supabase) {
    return {
      ok: false,
      status: 503,
      code: "SUPABASE_UNAVAILABLE",
      error: "Database analytics belum terkonfigurasi."
    };
  }

  const { data: pub, error: pubErr } = await supabase
    .from("analytics_publications")
    .select("*")
    .eq("is_active", true)
    .maybeSingle();

  if (pubErr) {
    return { ok: false, status: 500, code: "QUERY_FAILED", error: pubErr.message };
  }

  if (!pub) {
    return {
      ok: true,
      status: 200,
      data: { publication: null, infographics: null }
    };
  }

  const [{ data: importsData }, allianceRows, issueRows] = await Promise.all([
    supabase
      .from("analytics_imports")
      .select("id, dataset_type, file_name, file_sha256, encoding_detected, row_count, unique_id_unras_count, validation_summary")
      .in("id", [pub.alliance_import_id, pub.issue_import_id]),
    fetchAllRecordsSupabase<StagedAllianceRecord>(supabase, "analytics_alliance_records", pub.alliance_import_id),
    fetchAllRecordsSupabase<StagedIssueRecord>(supabase, "analytics_issue_records", pub.issue_import_id)
  ]);

  const allianceImp = (importsData ?? []).find((r: any) => r.id === pub.alliance_import_id);
  const issueImp = (importsData ?? []).find((r: any) => r.id === pub.issue_import_id);

  const infographics = computeAnalyticsAggregation({
    allianceRows,
    issueRows,
    allianceValidationSummary: parseJsonSafe(allianceImp?.validation_summary, {}),
    issueValidationSummary: parseJsonSafe(issueImp?.validation_summary, {}),
    filters: params.filters
  });

  return {
    ok: true,
    status: 200,
    data: {
      publication: {
        id: pub.id,
        version_number: pub.version_number,
        published_by_id: pub.published_by_id,
        published_by_name: pub.published_by_name,
        published_at: pub.published_at,
        sources: {
          alliance: allianceImp
            ? {
                import_id: allianceImp.id,
                file_name: allianceImp.file_name,
                file_sha256: allianceImp.file_sha256,
                encoding_detected: allianceImp.encoding_detected,
                row_count: allianceImp.row_count,
                unique_id_unras_count: allianceImp.unique_id_unras_count
              }
            : null,
          issue: issueImp
            ? {
                import_id: issueImp.id,
                file_name: issueImp.file_name,
                file_sha256: issueImp.file_sha256,
                encoding_detected: issueImp.encoding_detected,
                row_count: issueImp.row_count,
                unique_id_unras_count: issueImp.unique_id_unras_count
              }
            : null
        }
      },
      infographics
    }
  };
}

/**
 * Returns paginated publication history without exposing internal staging records.
 */
export async function listAnalyticsPublications(params: {
  page: number;
  limit: number;
  deps?: AnalyticsServiceDeps;
}): Promise<ServiceResult<Record<string, unknown>>> {
  const page = Math.max(1, params.page);
  const limit = Math.min(100, Math.max(1, params.limit));
  const offset = (page - 1) * limit;

  const formatRow = (pub: any, impMap: Map<string, any>) => {
    const aImp = impMap.get(pub.alliance_import_id);
    const iImp = impMap.get(pub.issue_import_id);
    const summary = parseJsonSafe<Record<string, any>>(pub.summary_metrics, {});
    return {
      publication_id: pub.id,
      version_number: pub.version_number,
      is_active: Boolean(pub.is_active),
      published_at: pub.published_at,
      published_by: {
        id: pub.published_by_id,
        name: pub.published_by_name
      },
      dataset_period: summary.dataset_period ?? null,
      record_counts: {
        total_distinct_events: summary.total_distinct_events ?? aImp?.unique_id_unras_count ?? 0,
        alliance_rows: summary.total_alliance_rows ?? aImp?.row_count ?? 0,
        issue_details: summary.total_issue_details ?? iImp?.row_count ?? 0
      },
      file_hashes: {
        alliance_sha256: aImp?.file_sha256 ?? null,
        issue_sha256: iImp?.file_sha256 ?? null
      },
      files: {
        alliance_file_name: aImp?.file_name ?? null,
        issue_file_name: iImp?.file_name ?? null
      },
      last_rollback: summary.last_rollback ?? null
    };
  };

  if (params.deps?.sqliteDb) {
    const db = params.deps.sqliteDb;
    const totalRow = db
      .prepare(`SELECT COUNT(*) AS c FROM analytics_publications`)
      .get() as { c: number };
    const pubs = db
      .prepare(
        `SELECT * FROM analytics_publications ORDER BY version_number DESC LIMIT ? OFFSET ?`
      )
      .all(limit, offset) as Array<Record<string, any>>;

    const importIds = new Set<string>();
    for (const p of pubs) {
      importIds.add(p.alliance_import_id);
      importIds.add(p.issue_import_id);
    }

    const impMap = new Map<string, any>();
    for (const id of importIds) {
      const row = db
        .prepare(
          `SELECT id, file_name, file_sha256, row_count, unique_id_unras_count FROM analytics_imports WHERE id = ?`
        )
        .get(id);
      if (row) impMap.set(id, row);
    }

    return {
      ok: true,
      status: 200,
      data: {
        page,
        limit,
        total: totalRow?.c ?? 0,
        publications: pubs.map((p) => formatRow(p, impMap))
      }
    };
  }

  const supabase = resolveSupabase(params.deps?.supabase);
  if (!supabase) {
    return {
      ok: false,
      status: 503,
      code: "SUPABASE_UNAVAILABLE",
      error: "Database analytics belum terkonfigurasi."
    };
  }

  const { data: pubs, count, error } = await supabase
    .from("analytics_publications")
    .select("*", { count: "exact" })
    .order("version_number", { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    return { ok: false, status: 500, code: "QUERY_FAILED", error: error.message };
  }

  const importIds = new Set<string>();
  for (const p of pubs ?? []) {
    importIds.add(p.alliance_import_id);
    importIds.add(p.issue_import_id);
  }

  const impMap = new Map<string, any>();
  if (importIds.size > 0) {
    const { data: imps } = await supabase
      .from("analytics_imports")
      .select("id, file_name, file_sha256, row_count, unique_id_unras_count")
      .in("id", [...importIds]);
    for (const imp of imps ?? []) {
      impMap.set(imp.id, imp);
    }
  }

  return {
    ok: true,
    status: 200,
    data: {
      page,
      limit,
      total: count ?? 0,
      publications: (pubs ?? []).map((p: any) => formatRow(p, impMap))
    }
  };
}

/**
 * Atomically activates a previous publication (rollback) without deleting history.
 * Admin-only.
 */
export async function activateAnalyticsPublication(params: {
  publicationId: string;
  activatedBy: UserProfile;
  deps?: AnalyticsServiceDeps;
}): Promise<ServiceResult<Record<string, unknown>>> {
  if (params.activatedBy.role !== "admin") {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      error: "Akses ditolak: Hanya Administrator yang dapat melakukan rollback publikasi."
    };
  }

  if (!isValidUuid(params.publicationId)) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_PUBLICATION_ID",
      error: "ID publikasi harus berupa UUID yang valid."
    };
  }

  const nowIso = (params.deps?.now ?? new Date()).toISOString();
  const rollbackAudit = {
    activated_by_id: params.activatedBy.id,
    activated_by_name: params.activatedBy.name,
    activated_at: nowIso
  };

  if (params.deps?.sqliteDb) {
    const db = params.deps.sqliteDb;
    const target = db
      .prepare(`SELECT * FROM analytics_publications WHERE id = ?`)
      .get(params.publicationId) as Record<string, any> | undefined;

    if (!target) {
      return {
        ok: false,
        status: 404,
        code: "PUBLICATION_NOT_FOUND",
        error: "Publikasi tidak ditemukan."
      };
    }

    const updatedSummary = {
      ...parseJsonSafe<Record<string, any>>(target.summary_metrics, {}),
      last_rollback: rollbackAudit
    };

    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(`UPDATE analytics_publications SET is_active = 0 WHERE is_active = 1 AND id <> ?`).run(
        params.publicationId
      );
      db.prepare(
        `UPDATE analytics_publications SET is_active = 1, summary_metrics = ? WHERE id = ?`
      ).run(JSON.stringify(updatedSummary), params.publicationId);
      db.exec("COMMIT");
    } catch (err: any) {
      db.exec("ROLLBACK");
      return {
        ok: false,
        status: 500,
        code: "ACTIVATE_ATOMIC_FAILED",
        error: err?.message || "Rollback publikasi gagal."
      };
    }

    return {
      ok: true,
      status: 200,
      data: {
        publication_id: params.publicationId,
        version_number: target.version_number,
        is_active: true,
        ...rollbackAudit
      }
    };
  }

  const supabase = resolveSupabase(params.deps?.supabase);
  if (!supabase) {
    return {
      ok: false,
      status: 503,
      code: "SUPABASE_UNAVAILABLE",
      error: "Database analytics belum terkonfigurasi."
    };
  }

  const { data: pubData, error: rpcError } = await supabase.rpc(
    "activate_analytics_publication_atomic",
    { p_publication_id: params.publicationId }
  );

  if (rpcError || !pubData) {
    const isNotFound = rpcError?.message?.toLowerCase().includes("tidak ditemukan");
    return {
      ok: false,
      status: isNotFound ? 404 : 500,
      code: isNotFound ? "PUBLICATION_NOT_FOUND" : "ACTIVATE_ATOMIC_FAILED",
      error: rpcError?.message || "Rollback publikasi gagal."
    };
  }

  const updatedSummary = {
    ...parseJsonSafe<Record<string, any>>(pubData.summary_metrics, {}),
    last_rollback: rollbackAudit
  };
  await supabase
    .from("analytics_publications")
    .update({ summary_metrics: updatedSummary })
    .eq("id", params.publicationId);

  return {
    ok: true,
    status: 200,
    data: {
      publication_id: pubData.id,
      version_number: pubData.version_number,
      is_active: true,
      ...rollbackAudit
    }
  };
}

