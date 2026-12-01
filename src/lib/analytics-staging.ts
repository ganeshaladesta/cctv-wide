import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase";
import {
  validateAnalyticsCsvPair,
  type AnalyticsPairValidationResult,
  type StagedAllianceRecord,
  type StagedIssueRecord
} from "@/lib/analytics-csv-parser";

export const ANALYTICS_STAGING_BATCH_SIZE = 500;
export const ANALYTICS_STAGING_TTL_HOURS = 24;

export interface AnalyticsUploaderInfo {
  id: string;
  name: string;
  role: string;
}

export interface StageAnalyticsCsvPairParams {
  allianceFileName: string;
  allianceBuffer: Uint8Array | Buffer;
  issueFileName: string;
  issueBuffer: Uint8Array | Buffer;
  uploadedBy: AnalyticsUploaderInfo;
  now?: Date;
  sqliteDb?: DatabaseSync;
  supabase?: SupabaseClient | null;
  onInsertBatch?: (
    dataset: "alliance" | "issue",
    batchIndex: number,
    rows: Array<StagedAllianceRecord | StagedIssueRecord>
  ) => void | Promise<void>;
}

export interface StageAnalyticsCsvPairResult {
  ok: boolean;
  staged: boolean;
  alliance_import_id: string | null;
  issue_import_id: string | null;
  expires_at: string | null;
  batch_size: number;
  alliance_batches: number;
  issue_batches: number;
  expired_cleaned_count: number;
  validation: AnalyticsPairValidationResult;
}

export interface CleanupExpiredStagingOptions {
  now?: Date;
  sqliteDb?: DatabaseSync;
  supabase?: SupabaseClient | null;
}

function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }
  return chunks;
}

function resolveSupabase(explicit?: SupabaseClient | null): SupabaseClient | null {
  if (explicit !== undefined) return explicit;
  if (!isSupabaseConfigured()) return null;
  return getSupabaseAdminClient();
}

/**
 * Deletes only expired staged/failed imports (never published/archived).
 */
export async function cleanupExpiredAnalyticsStaging(
  options: CleanupExpiredStagingOptions = {}
): Promise<{ deletedImportIds: string[] }> {
  const nowIso = (options.now ?? new Date()).toISOString();

  if (options.sqliteDb) {
    const rows = options.sqliteDb
      .prepare(
        `SELECT id FROM analytics_imports
         WHERE status IN ('staged', 'failed') AND expires_at <= ?`
      )
      .all(nowIso) as Array<{ id: string }>;

    if (rows.length > 0) {
      options.sqliteDb
        .prepare(
          `DELETE FROM analytics_imports
           WHERE status IN ('staged', 'failed') AND expires_at <= ?`
        )
        .run(nowIso);
    }
    return { deletedImportIds: rows.map((r) => r.id) };
  }

  const supabase = resolveSupabase(options.supabase);
  if (!supabase) {
    throw new Error("No database backend configured for analytics staging cleanup.");
  }

  const { data, error } = await supabase
    .from("analytics_imports")
    .delete()
    .in("status", ["staged", "failed"])
    .lte("expires_at", nowIso)
    .select("id");

  if (error) {
    throw new Error(`Failed to cleanup expired analytics staging: ${error.message}`);
  }

  return {
    deletedImportIds: (data ?? []).map((row: { id: string }) => row.id)
  };
}

function buildImportMetadataRow(params: {
  id: string;
  datasetType: "alliance" | "issue";
  fileName: string;
  fileSizeBytes: number;
  encodingDetected: string;
  fileSha256: string;
  rowCount: number;
  uniqueIdUnrasCount: number;
  validationSummary: Record<string, unknown>;
  expiresAt: string;
  uploadedBy: AnalyticsUploaderInfo;
  createdAt: string;
}) {
  return {
    id: params.id,
    dataset_type: params.datasetType,
    file_name: params.fileName,
    file_size_bytes: params.fileSizeBytes,
    encoding_detected: params.encodingDetected,
    file_sha256: params.fileSha256,
    row_count: params.rowCount,
    unique_id_unras_count: params.uniqueIdUnrasCount,
    validation_summary: params.validationSummary,
    status: "staged" as const,
    expires_at: params.expiresAt,
    uploaded_by_id: params.uploadedBy.id,
    uploaded_by_name: params.uploadedBy.name,
    uploaded_by_role: params.uploadedBy.role,
    created_at: params.createdAt
  };
}

/**
 * Validates and durably stages a pair of aliansi.csv and isu.csv datasets.
 * Internal server-only function: never touches operational protests tables or active publications.
 */
export async function stageAnalyticsCsvPair(
  params: StageAnalyticsCsvPairParams
): Promise<StageAnalyticsCsvPairResult> {
  const validation = validateAnalyticsCsvPair({
    allianceFileName: params.allianceFileName,
    allianceBuffer: params.allianceBuffer,
    issueFileName: params.issueFileName,
    issueBuffer: params.issueBuffer
  });

  if (!validation.valid) {
    return {
      ok: false,
      staged: false,
      alliance_import_id: null,
      issue_import_id: null,
      expires_at: null,
      batch_size: ANALYTICS_STAGING_BATCH_SIZE,
      alliance_batches: 0,
      issue_batches: 0,
      expired_cleaned_count: 0,
      validation
    };
  }

  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(
    now.getTime() + ANALYTICS_STAGING_TTL_HOURS * 60 * 60 * 1000
  ).toISOString();

  const cleanup = await cleanupExpiredAnalyticsStaging({
    now,
    sqliteDb: params.sqliteDb,
    supabase: params.supabase
  });

  const allianceImportId = crypto.randomUUID();
  const issueImportId = crypto.randomUUID();

  const allianceMeta = buildImportMetadataRow({
    id: allianceImportId,
    datasetType: "alliance",
    fileName: validation.alliance_summary.file_name,
    fileSizeBytes: validation.alliance_summary.file_size_bytes,
    encodingDetected: validation.alliance_summary.encoding_detected,
    fileSha256: validation.alliance_summary.file_sha256,
    rowCount: validation.alliance_summary.row_count,
    uniqueIdUnrasCount: validation.alliance_summary.unique_id_unras_count,
    validationSummary: {
      summary: validation.alliance_summary,
      relationship: validation.relationship,
      warnings: validation.warnings
    },
    expiresAt,
    uploadedBy: params.uploadedBy,
    createdAt: nowIso
  });

  const issueMeta = buildImportMetadataRow({
    id: issueImportId,
    datasetType: "issue",
    fileName: validation.issue_summary.file_name,
    fileSizeBytes: validation.issue_summary.file_size_bytes,
    encodingDetected: validation.issue_summary.encoding_detected,
    fileSha256: validation.issue_summary.file_sha256,
    rowCount: validation.issue_summary.row_count,
    uniqueIdUnrasCount: validation.issue_summary.unique_id_unras_count,
    validationSummary: {
      summary: validation.issue_summary,
      relationship: validation.relationship,
      warnings: validation.warnings
    },
    expiresAt,
    uploadedBy: params.uploadedBy,
    createdAt: nowIso
  });

  const allianceChunks = chunkArray(validation.alliance_records, ANALYTICS_STAGING_BATCH_SIZE);
  const issueChunks = chunkArray(validation.issue_records, ANALYTICS_STAGING_BATCH_SIZE);

  if (params.sqliteDb) {
    const db = params.sqliteDb;
    const insertImportStmt = db.prepare(
      `INSERT INTO analytics_imports (
        id, dataset_type, file_name, file_size_bytes, encoding_detected, file_sha256,
        row_count, unique_id_unras_count, validation_summary, status, expires_at,
        uploaded_by_id, uploaded_by_name, uploaded_by_role, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const meta of [allianceMeta, issueMeta]) {
      insertImportStmt.run(
        meta.id,
        meta.dataset_type,
        meta.file_name,
        meta.file_size_bytes,
        meta.encoding_detected,
        meta.file_sha256,
        meta.row_count,
        meta.unique_id_unras_count,
        JSON.stringify(meta.validation_summary),
        meta.status,
        meta.expires_at,
        meta.uploaded_by_id,
        meta.uploaded_by_name,
        meta.uploaded_by_role,
        meta.created_at
      );
    }

    const insertAllianceStmt = db.prepare(
      `INSERT INTO analytics_alliance_records (
        id, import_id, row_number, id_unras, kategori_aliansi, isu_yang_diangkat,
        tuntutan, jumlah_massa, lokasi_unras_v2, tahun, urutan_bulan, bulan,
        kategori_kejadian, kp_kpw, regional, provinsi, lokasi, tanggal_kejadian,
        tanggal_raw, realisasi, tujuan, raw_row
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const insertIssueStmt = db.prepare(
      `INSERT INTO analytics_issue_records (
        id, import_id, row_number, id_detail_isu, id_unras, urutan_tuntutan,
        butir_tuntutan, kategori_isu, urutan_bulan, bulan, tahun, kp_kpw,
        regional, provinsi, lokasi, tanggal_kejadian, tanggal_raw, realisasi,
        tujuan, kategori_aliansi, raw_row
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    try {
      for (let i = 0; i < allianceChunks.length; i += 1) {
        const chunk = allianceChunks[i];
        if (params.onInsertBatch) {
          await params.onInsertBatch("alliance", i, chunk);
        }
        db.exec("BEGIN");
        try {
          for (const rec of chunk) {
            insertAllianceStmt.run(
              crypto.randomUUID(),
              allianceImportId,
              rec.row_number,
              rec.id_unras,
              rec.kategori_aliansi,
              rec.isu_yang_diangkat,
              rec.tuntutan,
              rec.jumlah_massa,
              rec.lokasi_unras_v2,
              rec.tahun,
              rec.urutan_bulan,
              rec.bulan,
              rec.kategori_kejadian,
              rec.kp_kpw,
              rec.regional,
              rec.provinsi,
              rec.lokasi,
              rec.tanggal_kejadian,
              rec.tanggal_raw,
              rec.realisasi,
              rec.tujuan,
              JSON.stringify(rec.raw_row)
            );
          }
          db.exec("COMMIT");
        } catch (err) {
          db.exec("ROLLBACK");
          throw err;
        }
      }

      for (let i = 0; i < issueChunks.length; i += 1) {
        const chunk = issueChunks[i];
        if (params.onInsertBatch) {
          await params.onInsertBatch("issue", i, chunk);
        }
        db.exec("BEGIN");
        try {
          for (const rec of chunk) {
            insertIssueStmt.run(
              crypto.randomUUID(),
              issueImportId,
              rec.row_number,
              rec.id_detail_isu,
              rec.id_unras,
              rec.urutan_tuntutan,
              rec.butir_tuntutan,
              rec.kategori_isu,
              rec.urutan_bulan,
              rec.bulan,
              rec.tahun,
              rec.kp_kpw,
              rec.regional,
              rec.provinsi,
              rec.lokasi,
              rec.tanggal_kejadian,
              rec.tanggal_raw,
              rec.realisasi,
              rec.tujuan,
              rec.kategori_aliansi,
              JSON.stringify(rec.raw_row)
            );
          }
          db.exec("COMMIT");
        } catch (err) {
          db.exec("ROLLBACK");
          throw err;
        }
      }
    } catch (err) {
      db.prepare(`UPDATE analytics_imports SET status = 'failed' WHERE id IN (?, ?)`).run(
        allianceImportId,
        issueImportId
      );
      throw err;
    }

    return {
      ok: true,
      staged: true,
      alliance_import_id: allianceImportId,
      issue_import_id: issueImportId,
      expires_at: expiresAt,
      batch_size: ANALYTICS_STAGING_BATCH_SIZE,
      alliance_batches: allianceChunks.length,
      issue_batches: issueChunks.length,
      expired_cleaned_count: cleanup.deletedImportIds.length,
      validation
    };
  }

  const supabase = resolveSupabase(params.supabase);
  if (!supabase) {
    throw new Error("No database backend configured for analytics staging.");
  }

  const { error: importInsertError } = await supabase
    .from("analytics_imports")
    .insert([allianceMeta, issueMeta]);

  if (importInsertError) {
    throw new Error(`Failed to create staged import metadata: ${importInsertError.message}`);
  }

  try {
    for (let i = 0; i < allianceChunks.length; i += 1) {
      const chunk = allianceChunks[i];
      if (params.onInsertBatch) {
        await params.onInsertBatch("alliance", i, chunk);
      }
      const rows = chunk.map((rec) => ({
        id: crypto.randomUUID(),
        import_id: allianceImportId,
        ...rec
      }));
      const { error } = await supabase.from("analytics_alliance_records").insert(rows);
      if (error) {
        throw new Error(`Failed to stage alliance batch ${i + 1}: ${error.message}`);
      }
    }

    for (let i = 0; i < issueChunks.length; i += 1) {
      const chunk = issueChunks[i];
      if (params.onInsertBatch) {
        await params.onInsertBatch("issue", i, chunk);
      }
      const rows = chunk.map((rec) => ({
        id: crypto.randomUUID(),
        import_id: issueImportId,
        ...rec
      }));
      const { error } = await supabase.from("analytics_issue_records").insert(rows);
      if (error) {
        throw new Error(`Failed to stage issue batch ${i + 1}: ${error.message}`);
      }
    }
  } catch (err) {
    await supabase
      .from("analytics_imports")
      .update({ status: "failed" })
      .in("id", [allianceImportId, issueImportId]);
    throw err;
  }

  return {
    ok: true,
    staged: true,
    alliance_import_id: allianceImportId,
    issue_import_id: issueImportId,
    expires_at: expiresAt,
    batch_size: ANALYTICS_STAGING_BATCH_SIZE,
    alliance_batches: allianceChunks.length,
    issue_batches: issueChunks.length,
    expired_cleaned_count: cleanup.deletedImportIds.length,
    validation
  };
}

