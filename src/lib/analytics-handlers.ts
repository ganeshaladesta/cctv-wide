import { NextRequest, NextResponse } from "next/server";
import {
  authErrorResponse,
  requireRole,
  type AuthResolverDeps
} from "@/lib/auth-roles";
import { MAX_ANALYTICS_CSV_BYTES } from "@/lib/analytics-csv-parser";
import {
  deleteStagedAnalyticsImport,
  listStagedAnalyticsImports,
  stageAnalyticsCsvPair
} from "@/lib/analytics-staging";
import {
  activateAnalyticsPublication,
  getActiveAnalyticsInfographics,
  listAnalyticsPublications,
  publishStagedAnalytics,
  type AnalyticsServiceDeps,
  type InfographicsFilters
} from "@/lib/analytics-service";

export interface AnalyticsHandlerDeps {
  authDeps?: AuthResolverDeps;
  serviceDeps?: AnalyticsServiceDeps;
}

function getUploadedCsvFile(formData: FormData, keys: string[]): File | null {
  for (const key of keys) {
    const val = formData.get(key);
    if (val instanceof File) return val;
  }
  return null;
}

export async function handleAnalyticsValidatePost(
  request: NextRequest,
  deps?: AnalyticsHandlerDeps
) {
  const auth = await requireRole(["admin", "operator"], request, deps?.authDeps);
  if (!auth.ok) return authErrorResponse(auth);

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      {
        success: false,
        error: "Permintaan harus menggunakan multipart/form-data dengan file aliansi.csv dan isu.csv.",
        code: "INVALID_MULTIPART"
      },
      { status: 400 }
    );
  }

  const allianceFile = getUploadedCsvFile(formData, ["aliansi", "alliance", "aliansi_csv"]);
  const issueFile = getUploadedCsvFile(formData, ["isu", "issue", "isu_csv"]);

  if (!allianceFile || !issueFile) {
    return NextResponse.json(
      {
        success: false,
        error: "Kedua file CSV (aliansi.csv dan isu.csv) wajib diunggah.",
        code: "MISSING_FILES"
      },
      { status: 400 }
    );
  }

  if (
    !allianceFile.name.toLowerCase().endsWith(".csv") ||
    !issueFile.name.toLowerCase().endsWith(".csv")
  ) {
    return NextResponse.json(
      {
        success: false,
        error: "Format file harus berekstensi .csv.",
        code: "INVALID_FILE_EXTENSION"
      },
      { status: 400 }
    );
  }

  if (allianceFile.size > MAX_ANALYTICS_CSV_BYTES || issueFile.size > MAX_ANALYTICS_CSV_BYTES) {
    return NextResponse.json(
      {
        success: false,
        error: `Ukuran file melebihi batas maksimal ${MAX_ANALYTICS_CSV_BYTES / (1024 * 1024)} MB per file.`,
        code: "FILE_TOO_LARGE"
      },
      { status: 413 }
    );
  }

  try {
    const [allianceBuffer, issueBuffer] = await Promise.all([
      Buffer.from(await allianceFile.arrayBuffer()),
      Buffer.from(await issueFile.arrayBuffer())
    ]);

    const result = await stageAnalyticsCsvPair({
      allianceFileName: allianceFile.name,
      allianceBuffer,
      issueFileName: issueFile.name,
      issueBuffer,
      uploadedBy: {
        id: auth.user.id,
        name: auth.user.name,
        role: auth.user.role
      },
      now: deps?.serviceDeps?.now,
      sqliteDb: deps?.serviceDeps?.sqliteDb,
      supabase: deps?.serviceDeps?.supabase
    });

    if (!result.ok) {
      const mismatchErr = result.validation.blocking_errors.find(
        (e) => e.code === "FILE_TYPE_MISMATCH"
      );
      return NextResponse.json(
        {
          success: false,
          staged: false,
          error: mismatchErr
            ? "File tertukar. Gunakan 06 (3).csv untuk Aliansi dan 06 (2).csv untuk Isu."
            : "Validasi CSV gagal. Perbaiki error sebelum staging.",
          code: mismatchErr ? "FILE_TYPE_MISMATCH" : "VALIDATION_FAILED",
          blocking_errors: result.validation.blocking_errors,
          warnings: result.validation.warnings,
          alliance_summary: result.validation.alliance_summary,
          issue_summary: result.validation.issue_summary,
          relationship: result.validation.relationship
        },
        { status: 422 }
      );
    }

    return NextResponse.json({
      success: true,
      staged: true,
      alliance_import_id: result.alliance_import_id,
      issue_import_id: result.issue_import_id,
      expires_at: result.expires_at,
      batch_size: result.batch_size,
      alliance_batches: result.alliance_batches,
      issue_batches: result.issue_batches,
      blocking_errors: [],
      warnings: result.validation.warnings,
      alliance_summary: result.validation.alliance_summary,
      issue_summary: result.validation.issue_summary,
      relationship: result.validation.relationship
    });
  } catch {
    return NextResponse.json(
      {
        success: false,
        error: "Gagal memproses dan menyimpan staging CSV.",
        code: "STAGING_FAILED"
      },
      { status: 500 }
    );
  }
}

export async function handleAnalyticsPublishPost(
  request: NextRequest,
  deps?: AnalyticsHandlerDeps
) {
  const auth = await requireRole(["admin", "operator"], request, deps?.authDeps);
  if (!auth.ok) return authErrorResponse(auth);

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Payload JSON tidak valid.", code: "INVALID_JSON" },
      { status: 400 }
    );
  }

  const allianceImportId =
    typeof body.alliance_import_id === "string" ? body.alliance_import_id.trim() : "";
  const issueImportId =
    typeof body.issue_import_id === "string" ? body.issue_import_id.trim() : "";

  const result = await publishStagedAnalytics({
    allianceImportId,
    issueImportId,
    publishedBy: auth.user,
    deps: deps?.serviceDeps
  });

  if (!result.ok) {
    return NextResponse.json(
      { success: false, error: result.error, code: result.code },
      { status: result.status }
    );
  }

  return NextResponse.json(
    { success: true, data: result.data },
    { status: result.status }
  );
}

export async function handleAnalyticsInfographicsGet(
  request: NextRequest,
  deps?: AnalyticsHandlerDeps
) {
  const auth = await requireRole(["admin", "operator", "viewer"], request, deps?.authDeps);
  if (!auth.ok) return authErrorResponse(auth);

  const sp = request.nextUrl.searchParams;
  const filters: InfographicsFilters = {};

  const tahunRaw = sp.get("tahun");
  if (tahunRaw !== null && tahunRaw !== "") {
    const tahunNum = Number(tahunRaw);
    if (!Number.isInteger(tahunNum) || tahunNum < 2000 || tahunNum > 2100) {
      return NextResponse.json(
        { success: false, error: "Parameter tahun tidak valid.", code: "INVALID_QUERY_PARAM" },
        { status: 400 }
      );
    }
    filters.tahun = tahunNum;
  }

  const monthRaw = sp.get("urutan_bulan");
  if (monthRaw !== null && monthRaw !== "") {
    const monthNum = Number(monthRaw);
    if (!Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12) {
      return NextResponse.json(
        {
          success: false,
          error: "Parameter urutan_bulan harus bernilai 1 hingga 12.",
          code: "INVALID_QUERY_PARAM"
        },
        { status: 400 }
      );
    }
    filters.urutan_bulan = monthNum;
  }

  const textParams: Array<[keyof InfographicsFilters, string]> = [
    ["bulan", "bulan"],
    ["regional", "regional"],
    ["provinsi", "provinsi"],
    ["kp_kpw", "kp_kpw"],
    ["kategori_aliansi", "kategori_aliansi"],
    ["kategori_isu", "kategori_isu"]
  ];
  for (const [key, paramName] of textParams) {
    const v = sp.get(paramName);
    if (v && v.trim().length > 0) {
      if (v.length > 120) {
        return NextResponse.json(
          {
            success: false,
            error: `Parameter ${paramName} terlalu panjang.`,
            code: "INVALID_QUERY_PARAM"
          },
          { status: 400 }
        );
      }
      (filters as Record<string, unknown>)[key] = v.trim();
    }
  }

  const result = await getActiveAnalyticsInfographics({
    filters,
    deps: deps?.serviceDeps
  });

  if (!result.ok) {
    return NextResponse.json(
      { success: false, error: result.error, code: result.code },
      { status: result.status }
    );
  }

  return NextResponse.json({ success: true, data: result.data });
}

export async function handleAnalyticsPublicationsGet(
  request: NextRequest,
  deps?: AnalyticsHandlerDeps
) {
  const auth = await requireRole(["admin", "operator", "viewer"], request, deps?.authDeps);
  if (!auth.ok) return authErrorResponse(auth);

  const sp = request.nextUrl.searchParams;
  const pageRaw = sp.get("page");
  const limitRaw = sp.get("limit");

  const page = pageRaw ? Number(pageRaw) : 1;
  const limit = limitRaw ? Number(limitRaw) : 20;

  if (!Number.isInteger(page) || page < 1) {
    return NextResponse.json(
      { success: false, error: "Parameter page harus bilangan bulat >= 1.", code: "INVALID_QUERY_PARAM" },
      { status: 400 }
    );
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return NextResponse.json(
      { success: false, error: "Parameter limit harus bilangan bulat 1-100.", code: "INVALID_QUERY_PARAM" },
      { status: 400 }
    );
  }

  const result = await listAnalyticsPublications({
    page,
    limit,
    deps: deps?.serviceDeps
  });

  if (!result.ok) {
    return NextResponse.json(
      { success: false, error: result.error, code: result.code },
      { status: result.status }
    );
  }

  return NextResponse.json({ success: true, data: result.data });
}

export async function handleAnalyticsPublicationActivatePost(
  request: NextRequest,
  publicationId: string,
  deps?: AnalyticsHandlerDeps
) {
  const auth = await requireRole(["admin"], request, deps?.authDeps);
  if (!auth.ok) return authErrorResponse(auth);

  const result = await activateAnalyticsPublication({
    publicationId,
    activatedBy: auth.user,
    deps: deps?.serviceDeps
  });

  if (!result.ok) {
    return NextResponse.json(
      { success: false, error: result.error, code: result.code },
      { status: result.status }
    );
  }

  return NextResponse.json({ success: true, data: result.data });
}

export async function handleAnalyticsStagingListGet(
  request: NextRequest,
  deps?: AnalyticsHandlerDeps
) {
  const auth = await requireRole(["admin", "operator"], request, deps?.authDeps);
  if (!auth.ok) return authErrorResponse(auth);

  try {
    const items = await listStagedAnalyticsImports({
      actor: { id: auth.user.id, role: auth.user.role },
      sqliteDb: deps?.serviceDeps?.sqliteDb,
      supabase: deps?.serviceDeps?.supabase
    });
    return NextResponse.json({ success: true, data: { staging: items } });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "Gagal memuat daftar staging.",
        code: "STAGING_LIST_FAILED"
      },
      { status: 500 }
    );
  }
}

export async function handleAnalyticsStagingDelete(
  request: NextRequest,
  importId: string,
  deps?: AnalyticsHandlerDeps
) {
  const auth = await requireRole(["admin", "operator"], request, deps?.authDeps);
  if (!auth.ok) return authErrorResponse(auth);

  const pairImportId = request.nextUrl.searchParams.get("pair_id");
  try {
    const result = await deleteStagedAnalyticsImport({
      importId,
      pairImportId,
      actor: { id: auth.user.id, role: auth.user.role },
      sqliteDb: deps?.serviceDeps?.sqliteDb,
      supabase: deps?.serviceDeps?.supabase
    });

    if (!result.ok) {
      return NextResponse.json(
        { success: false, error: result.error, code: result.code },
        { status: result.status }
      );
    }

    return NextResponse.json({
      success: true,
      deleted_ids: result.deleted_ids
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "Gagal menghapus staging analytics.",
        code: "STAGING_DELETE_FAILED"
      },
      { status: 500 }
    );
  }
}

