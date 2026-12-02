import crypto from "node:crypto";
import {
  isEligibleAnalyticsStatus,
  normalizeAnalyticsStatus
} from "@/lib/analytics-status";

export const MAX_ANALYTICS_CSV_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_ANALYTICS_CSV_ROWS = 50_000;

export type CsvEncoding = "utf-8" | "utf-8-bom" | "windows-1252";
export type CsvDelimiter = "," | ";";
export type AnalyticsDatasetType = "alliance" | "issue";

export const EXPECTED_ALLIANCE_HEADERS = [
  "ID UNRAS",
  "KATEGORI ALIANSI",
  "ISU YANG DIANGKAT",
  "Tuntutan",
  "Jumlah Massa",
  "lokasi_unras_v2",
  "Tahun",
  "Urutan Bulan",
  "Bulan",
  "Kategori Kejadian",
  "KP/KPw",
  "Regional",
  "Provinsi",
  "Lokasi",
  "Tanggal Kejadian",
  "ISO",
  "Realisasi",
  "Tujuan"
] as const;

export const EXPECTED_ISSUE_HEADERS = [
  "ID DETAIL ISU",
  "ID UNRAS",
  "Urutan Tuntutan",
  "Butir Tuntutan",
  "Kategori Isu",
  "Urutan Bulan",
  "Bulan",
  "Tahun",
  "KP/KPw",
  "Regional",
  "Provinsi",
  "Lokasi",
  "Tanggal Kejadian",
  "ISO",
  "Realisasi",
  "Tujuan",
  "Kategori Aliansi"
] as const;

export interface DecodedCsvText {
  text: string;
  encoding: CsvEncoding;
  sha256: string;
  sizeBytes: number;
}

export interface ParsedCsvTable {
  headers: string[];
  delimiter: CsvDelimiter;
  rows: Array<{
    rowNumber: number;
    physicalLineNumber: number;
    parsedFieldCount: number;
    expectedFieldCount: number;
    rawRow: Record<string, string>;
  }>;
}

export interface StagedAllianceRecord {
  row_number: number;
  id_unras: string;
  kategori_aliansi: string | null;
  isu_yang_diangkat: string | null;
  tuntutan: string | null;
  jumlah_massa: number | null;
  lokasi_unras_v2: string | null;
  tahun: number | null;
  urutan_bulan: number | null;
  bulan: string | null;
  kategori_kejadian: string | null;
  kp_kpw: string | null;
  regional: string | null;
  provinsi: string | null;
  lokasi: string | null;
  tanggal_kejadian: string | null;
  tanggal_raw: string | null;
  realisasi: string | null;
  tujuan: string | null;
  raw_row: Record<string, string>;
}

export interface StagedIssueRecord {
  row_number: number;
  id_detail_isu: string | null;
  id_unras: string;
  urutan_tuntutan: number | null;
  butir_tuntutan: string | null;
  kategori_isu: string | null;
  urutan_bulan: number | null;
  bulan: string | null;
  tahun: number | null;
  kp_kpw: string | null;
  regional: string | null;
  provinsi: string | null;
  lokasi: string | null;
  tanggal_kejadian: string | null;
  tanggal_raw: string | null;
  realisasi: string | null;
  tujuan: string | null;
  kategori_aliansi: string | null;
  raw_row: Record<string, string>;
}

export interface ValidationIssueItem {
  severity: "error" | "warning";
  dataset: AnalyticsDatasetType | "cross";
  code: string;
  message: string;
  row_number?: number;
  physical_line_number?: number;
  parsed_fields_count?: number;
  expected_fields_count?: number;
  raw_id_unras?: string;
  raw_iso?: string;
  value?: string;
}

export interface DatasetValidationSummary {
  file_name: string;
  file_size_bytes: number;
  file_sha256: string;
  encoding_detected: CsvEncoding;
  delimiter_detected: CsvDelimiter;
  headers: string[];
  missing_expected_headers: string[];
  row_count: number;
  unique_id_unras_count: number;
  empty_id_unras_rows: number[];
  duplicate_id_unras: Array<{ id_unras: string; count: number }>;
  duplicate_detail_ids: Array<{ id_detail_isu: string; count: number }>;
  invalid_dates: Array<{ row_number: number; raw_value: string }>;
  invalid_categories: Array<{ row_number: number; field: string; raw_value: string }>;
  invalid_numbers: Array<{ row_number: number; field: string; raw_value: string }>;
  malformed_ids_count?: number;
  category_populated_count?: number;
  eligible_status_count?: number;
  excluded_by_status?: Record<string, number>;
}

export interface AnalyticsPairValidationResult {
  valid: boolean;
  blocking_errors: ValidationIssueItem[];
  warnings: ValidationIssueItem[];
  alliance_summary: DatasetValidationSummary;
  issue_summary: DatasetValidationSummary;
  relationship: {
    distinct_alliance_ids: number;
    distinct_issue_ids: number;
    matched_ids: number;
    unmatched_in_issue: string[];
    unmatched_in_alliance: string[];
    multi_alliance_event_ids: Array<{ id_unras: string; count: number }>;
    multi_issue_event_ids: Array<{ id_unras: string; count: number }>;
  };
  alliance_records: StagedAllianceRecord[];
  issue_records: StagedIssueRecord[];
}

/**
 * Decodes raw CSV bytes supporting UTF-8 BOM, UTF-8, and Windows-1252 fallback.
 */
export function decodeCsvBuffer(input: Uint8Array | Buffer): DecodedCsvText {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");

  // UTF-8 BOM: EF BB BF
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    const stripped = bytes.subarray(3);
    const text = new TextDecoder("utf-8").decode(stripped);
    return { text, encoding: "utf-8-bom", sha256, sizeBytes: bytes.byteLength };
  }

  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text, encoding: "utf-8", sha256, sizeBytes: bytes.byteLength };
  } catch {
    const text = new TextDecoder("windows-1252").decode(bytes);
    return { text, encoding: "windows-1252", sha256, sizeBytes: bytes.byteLength };
  }
}

/**
 * Detects comma vs semicolon delimiter from the first unquoted header line.
 */
export function detectCsvDelimiter(text: string): CsvDelimiter {
  let inQuotes = false;
  let commas = 0;
  let semicolons = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (!inQuotes && (ch === "\n" || ch === "\r")) {
      break;
    }
    if (!inQuotes) {
      if (ch === ",") commas++;
      else if (ch === ";") semicolons++;
    }
  }

  return semicolons > commas ? ";" : ",";
}

/**
 * Low-level RFC 4180 parser returning a 2D cell matrix.
 */
function parseRfc4180Matrix(cleanText: string, delimiter: CsvDelimiter): string[][] {
  const matrix: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];

    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && cleanText[i + 1] === "\n") {
        i++;
      }
      currentRow.push(currentField);
      if (currentRow.some((cell) => cell.trim() !== "")) {
        matrix.push(currentRow);
      }
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    if (currentRow.some((cell) => cell.trim() !== "")) {
      matrix.push(currentRow);
    }
  }

  return matrix;
}

/**
 * Repairs spreadsheet exports (e.g. Indonesian Excel) where a comma-delimited CSV was
 * re-saved with trailing semicolon padding (`;;;;;;;;;;;;;;;`) and outer-quoted rows.
 * Only activates when the header line is comma-delimited and ends with trailing semicolons.
 */
function parseRfc4180MatrixWithLines(
  cleanText: string,
  delimiter: CsvDelimiter
): Array<{ cells: string[]; physicalLine: number }> {
  const rows: Array<{ cells: string[]; physicalLine: number }> = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;
  let lineNum = 1;
  let rowStartLine = 1;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];

    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\r") {
          if (cleanText[i + 1] === "\n") i++;
          lineNum++;
          currentField += "\n";
          continue;
        }
        if (ch === "\n") {
          lineNum++;
        }
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && cleanText[i + 1] === "\n") {
        i++;
      }
      currentRow.push(currentField);
      if (currentRow.some((cell) => cell.trim() !== "")) {
        rows.push({ cells: currentRow, physicalLine: rowStartLine });
      }
      lineNum++;
      rowStartLine = lineNum;
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    if (currentRow.some((cell) => cell.trim() !== "")) {
      rows.push({ cells: currentRow, physicalLine: rowStartLine });
    }
  }

  return rows;
}

/**
 * Reassembles and parses semicolon-padded Excel exports (e.g. `"...";;;;;;;;;;;;;;;`)
 * per logical record so multiline/quote anomalies in one row never shift subsequent rows.
 */
function parseSemicolonPaddedCsvRows(cleanText: string): {
  headers: string[];
  records: Array<{ cells: string[]; physicalLine: number }>;
} {
  const lines = cleanText.split(/\r?\n/);
  const headerLine = lines[0].replace(/(?:;\s*)+$/, "");
  const headerCells = parseRfc4180Matrix(headerLine, ",")[0] ?? [];
  const headers = headerCells.map((h) => h.replace(/^\uFEFF/, "").trim());

  const grouped: Array<{ text: string; physicalLine: number }> = [];
  let current: { text: string; physicalLine: number } | null = null;
  const recordStartRe = /^"?[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*,/;

  for (let i = 1; i < lines.length; i++) {
    const stripped = lines[i].replace(/(?:;\s*)+$/, "");
    if (!stripped.trim()) continue;
    if (recordStartRe.test(stripped)) {
      if (current) grouped.push(current);
      current = { text: stripped, physicalLine: i + 1 };
    } else if (current) {
      current.text += "\n" + stripped;
    } else {
      grouped.push({ text: stripped, physicalLine: i + 1 });
    }
  }
  if (current) grouped.push(current);

  const records = grouped.map(({ text, physicalLine }) => {
    let r = text;
    if (r.startsWith('"') && r.endsWith('"') && r.length >= 2) {
      r = r.slice(1, -1).replace(/""/g, '"');
    }
    r = r.replace(/";\s*([^"\r\n]*?)\s*;"/g, "; $1; ");
    const parsed = parseRfc4180Matrix(r, ",");
    const cells =
      parsed.length === 1
        ? parsed[0]
        : parseRfc4180Matrix(r.replace(/\r?\n/g, " "), ",")[0] ?? [r];
    return { cells, physicalLine };
  });

  return { headers, records };
}

/**
 * RFC 4180 multiline-aware CSV parser preserving all original column headers and values.
 * Also handles spreadsheet exports where comma-delimited rows containing internal commas
 * are outer-quoted and padded with trailing semicolons (e.g. `"...";;;;;;;;;;;;;;;`).
 */
export function parseRfc4180Csv(text: string, forcedDelimiter?: CsvDelimiter): ParsedCsvTable {
  const rawClean = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const delimiter = forcedDelimiter || detectCsvDelimiter(rawClean);

  const firstNewline = rawClean.search(/\r?\n/);
  const headerLine = firstNewline === -1 ? rawClean : rawClean.slice(0, firstNewline);
  const isSemicolonPadded =
    delimiter === "," &&
    headerLine.includes(",") &&
    /^[^;]+(?:;\s*)+$/.test(headerLine);

  if (isSemicolonPadded) {
    const { headers, records } = parseSemicolonPaddedCsvRows(rawClean);
    const rows: ParsedCsvTable["rows"] = records.map((rec, idx) => {
      const vals = rec.cells;
      const rawRow: Record<string, string> = {};
      for (let c = 0; c < headers.length; c++) {
        const colName = headers[c] || `COL_${c + 1}`;
        rawRow[colName] = vals[c] ?? "";
      }
      for (let c = headers.length; c < vals.length; c++) {
        rawRow[`EXTRA_COL_${c + 1}`] = vals[c] ?? "";
      }
      return {
        rowNumber: idx + 1,
        physicalLineNumber: rec.physicalLine,
        parsedFieldCount: vals.length,
        expectedFieldCount: headers.length,
        rawRow
      };
    });
    return { headers, delimiter, rows };
  }

  const matrixWithLines = parseRfc4180MatrixWithLines(rawClean, delimiter);
  if (matrixWithLines.length === 0) {
    return { headers: [], delimiter, rows: [] };
  }

  const headers = matrixWithLines[0].cells.map((h) => h.replace(/^\uFEFF/, "").trim());
  const rows: ParsedCsvTable["rows"] = [];

  for (let r = 1; r < matrixWithLines.length; r++) {
    const vals = matrixWithLines[r].cells;
    const rawRow: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const colName = headers[c] || `COL_${c + 1}`;
      rawRow[colName] = vals[c] ?? "";
    }
    // Preserve extra trailing columns if a row has more cells than header
    for (let c = headers.length; c < vals.length; c++) {
      rawRow[`EXTRA_COL_${c + 1}`] = vals[c] ?? "";
    }
    rows.push({
      rowNumber: r,
      physicalLineNumber: matrixWithLines[r].physicalLine,
      parsedFieldCount: vals.length,
      expectedFieldCount: headers.length,
      rawRow
    });
  }

  return { headers, delimiter, rows };
}

function normalizeHeaderKey(name: string): string {
  return name
    .replace(/^\uFEFF/, "")
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function getColumnValue(rawRow: Record<string, string>, ...candidates: string[]): string {
  const normalizedCandidates = candidates.map(normalizeHeaderKey);
  for (const [k, v] of Object.entries(rawRow)) {
    if (normalizedCandidates.includes(normalizeHeaderKey(k))) {
      return v;
    }
  }
  return "";
}

function trimOrNull(val: string): string | null {
  const t = val.trim();
  return t === "" ? null : t;
}

/**
 * Ensures an ID UNRAS value is a genuine identifier rather than a raw CSV row,
 * multiline fragment, Excel formula error, or long prose description.
 */
export function isValidIdUnrasValue(id: string): boolean {
  const trimmed = id.trim();
  if (!trimmed || trimmed.length > 64) return false;
  if (/[\s,;"]/.test(trimmed)) return false;
  if (trimmed.startsWith("#")) return false;
  return true;
}

const INDONESIAN_MONTH_NAMES = [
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

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export interface ParsedIsoWibResult {
  valid: boolean;
  wibDate: string | null;
  wibTimestamp: string | null;
  wibYear: number | null;
  wibMonth: number | null;
  wibMonthName: string | null;
  rawIso: string | null;
}

/**
 * Strictly parses an ISO 8601 timestamp from the authoritative `ISO` column.
 * - Rejects legacy date strings (e.g. "24-Jan-2022") and invalid calendar dates (e.g. "2026-02-30T10:00:00").
 * - Interprets timezone-less timestamps as Asia/Jakarta (WIB, +07:00).
 * - Preserves the exact instant for Z or explicit +/-HH:MM offsets and converts to WIB.
 */
export function parseAnalyticsIsoTimestamp(raw: string): ParsedIsoWibResult {
  const s = raw.trim();
  if (!s) {
    return {
      valid: false,
      wibDate: null,
      wibTimestamp: null,
      wibYear: null,
      wibMonth: null,
      wibMonthName: null,
      rawIso: null
    };
  }

  const m = s.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))?$/
  );
  if (!m) {
    return {
      valid: false,
      wibDate: null,
      wibTimestamp: null,
      wibYear: null,
      wibMonth: null,
      wibMonthName: null,
      rawIso: s
    };
  }

  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  const tzPart = m[8];

  if (
    year < 1900 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return {
      valid: false,
      wibDate: null,
      wibTimestamp: null,
      wibYear: null,
      wibMonth: null,
      wibMonthName: null,
      rawIso: s
    };
  }

  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return {
      valid: false,
      wibDate: null,
      wibTimestamp: null,
      wibYear: null,
      wibMonth: null,
      wibMonthName: null,
      rawIso: s
    };
  }

  let offsetMinutes = 7 * 60; // Default policy: timezone-less timestamps are Asia/Jakarta (WIB)
  if (tzPart) {
    if (tzPart === "Z") {
      offsetMinutes = 0;
    } else {
      const sign = m[9] === "+" ? 1 : -1;
      const offHour = Number(m[10]);
      const offMin = Number(m[11]);
      if (offHour > 23 || offMin > 59) {
        return {
          valid: false,
          wibDate: null,
          wibTimestamp: null,
          wibYear: null,
          wibMonth: null,
          wibMonthName: null,
          rawIso: s
        };
      }
      offsetMinutes = sign * (offHour * 60 + offMin);
    }
  }

  const utcMs =
    Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60_000;
  const wib = new Date(utcMs + WIB_OFFSET_MS);
  const wibYear = wib.getUTCFullYear();
  const wibMonth = wib.getUTCMonth() + 1;
  const wibDay = wib.getUTCDate();
  const wibHour = wib.getUTCHours();
  const wibMin = wib.getUTCMinutes();
  const wibSec = wib.getUTCSeconds();

  const yyyy = String(wibYear).padStart(4, "0");
  const mm = String(wibMonth).padStart(2, "0");
  const dd = String(wibDay).padStart(2, "0");
  const hh = String(wibHour).padStart(2, "0");
  const mi = String(wibMin).padStart(2, "0");
  const ss = String(wibSec).padStart(2, "0");

  return {
    valid: true,
    wibDate: `${yyyy}-${mm}-${dd}`,
    wibTimestamp: `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}+07:00`,
    wibYear,
    wibMonth,
    wibMonthName: INDONESIAN_MONTH_NAMES[wibMonth - 1],
    rawIso: s
  };
}

/**
 * Validates and normalizes calendar dates (YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, YYYY/MM/DD)
 * without UTC timezone shift or silent calendar rollover (e.g. rejects 2026-02-31).
 */
export function parseAnalyticsCalendarDate(raw: string): { date: string | null; valid: boolean } {
  const s = raw.trim();
  if (!s) return { date: null, valid: true };

  let year: number;
  let month: number;
  let day: number;

  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s.*)?$/);

  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else if (dmyMatch) {
    day = Number(dmyMatch[1]);
    month = Number(dmyMatch[2]);
    year = Number(dmyMatch[3]);
  } else {
    return { date: null, valid: false };
  }

  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return { date: null, valid: false };
  }

  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return { date: null, valid: false };
  }

  const yyyy = String(year).padStart(4, "0");
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return { date: `${yyyy}-${mm}-${dd}`, valid: true };
}

function parseOptionalInt(raw: string): { value: number | null; valid: boolean } {
  const s = raw.trim();
  if (!s) return { value: null, valid: true };
  const cleaned = s.replace(/\./g, "").replace(/,/g, "");
  if (!/^-?\d+$/.test(cleaned)) {
    return { value: null, valid: false };
  }
  const num = Number(cleaned);
  if (!Number.isSafeInteger(num)) return { value: null, valid: false };
  return { value: num, valid: true };
}

function findMissingHeaders(actualHeaders: string[], expected: readonly string[]): string[] {
  const actualSet = new Set(actualHeaders.map(normalizeHeaderKey));
  return expected.filter((h) => !actualSet.has(normalizeHeaderKey(h)));
}

/**
 * Parses and validates both aliansi.csv and isu.csv together, preserving every source row
 * and distinguishing blocking errors from non-blocking warnings.
 */
export function validateAnalyticsCsvPair(params: {
  allianceFileName: string;
  allianceBuffer: Uint8Array | Buffer;
  issueFileName: string;
  issueBuffer: Uint8Array | Buffer;
}): AnalyticsPairValidationResult {
  const blockingErrors: ValidationIssueItem[] = [];
  const warnings: ValidationIssueItem[] = [];

  const aDecoded = decodeCsvBuffer(params.allianceBuffer);
  const iDecoded = decodeCsvBuffer(params.issueBuffer);

  if (aDecoded.sizeBytes === 0) {
    blockingErrors.push({
      severity: "error",
      dataset: "alliance",
      code: "EMPTY_FILE",
      message: `File '${params.allianceFileName}' kosong.`
    });
  } else if (aDecoded.sizeBytes > MAX_ANALYTICS_CSV_BYTES) {
    blockingErrors.push({
      severity: "error",
      dataset: "alliance",
      code: "FILE_TOO_LARGE",
      message: `File '${params.allianceFileName}' melebihi batas ${MAX_ANALYTICS_CSV_BYTES} bytes.`
    });
  }

  if (iDecoded.sizeBytes === 0) {
    blockingErrors.push({
      severity: "error",
      dataset: "issue",
      code: "EMPTY_FILE",
      message: `File '${params.issueFileName}' kosong.`
    });
  } else if (iDecoded.sizeBytes > MAX_ANALYTICS_CSV_BYTES) {
    blockingErrors.push({
      severity: "error",
      dataset: "issue",
      code: "FILE_TOO_LARGE",
      message: `File '${params.issueFileName}' melebihi batas ${MAX_ANALYTICS_CSV_BYTES} bytes.`
    });
  }

  const aParsed = aDecoded.sizeBytes > 0 ? parseRfc4180Csv(aDecoded.text) : { headers: [], delimiter: "," as CsvDelimiter, rows: [] };
  const iParsed = iDecoded.sizeBytes > 0 ? parseRfc4180Csv(iDecoded.text) : { headers: [], delimiter: "," as CsvDelimiter, rows: [] };

  if (aParsed.rows.length > MAX_ANALYTICS_CSV_ROWS) {
    blockingErrors.push({
      severity: "error",
      dataset: "alliance",
      code: "TOO_MANY_ROWS",
      message: `Jumlah baris aliansi (${aParsed.rows.length}) melebihi batas ${MAX_ANALYTICS_CSV_ROWS}.`
    });
  }
  if (iParsed.rows.length > MAX_ANALYTICS_CSV_ROWS) {
    blockingErrors.push({
      severity: "error",
      dataset: "issue",
      code: "TOO_MANY_ROWS",
      message: `Jumlah baris isu (${iParsed.rows.length}) melebihi batas ${MAX_ANALYTICS_CSV_ROWS}.`
    });
  }

  const aHasIdUnras = aParsed.headers.some((h) => normalizeHeaderKey(h) === "id unras");
  const iHasIdUnras = iParsed.headers.some((h) => normalizeHeaderKey(h) === "id unras");

  if (aDecoded.sizeBytes > 0 && !aHasIdUnras) {
    blockingErrors.push({
      severity: "error",
      dataset: "alliance",
      code: "MISSING_REQUIRED_HEADER",
      message: "Header wajib 'ID UNRAS' tidak ditemukan di aliansi.csv."
    });
  }
  if (iDecoded.sizeBytes > 0 && !iHasIdUnras) {
    blockingErrors.push({
      severity: "error",
      dataset: "issue",
      code: "MISSING_REQUIRED_HEADER",
      message: "Header wajib 'ID UNRAS' tidak ditemukan di isu.csv."
    });
  }

  if (aDecoded.sizeBytes > 0 && aParsed.rows.length === 0) {
    blockingErrors.push({
      severity: "error",
      dataset: "alliance",
      code: "NO_DATA_ROWS",
      message: "File aliansi.csv tidak memiliki baris data."
    });
  }
  if (iDecoded.sizeBytes > 0 && iParsed.rows.length === 0) {
    blockingErrors.push({
      severity: "error",
      dataset: "issue",
      code: "NO_DATA_ROWS",
      message: "File isu.csv tidak memiliki baris data."
    });
  }

  const aHeaderSet = new Set(aParsed.headers.map(normalizeHeaderKey));
  const iHeaderSet = new Set(iParsed.headers.map(normalizeHeaderKey));

  if (
    aDecoded.sizeBytes > 0 &&
    (aHeaderSet.has("id detail isu") ||
      aHeaderSet.has("kategori isu") ||
      aHeaderSet.has("butir tuntutan")) &&
    !aHeaderSet.has("isu yang diangkat")
  ) {
    blockingErrors.push({
      severity: "error",
      dataset: "alliance",
      code: "FILE_TYPE_MISMATCH",
      message:
        "File tertukar. Gunakan 06 (3).csv untuk Aliansi dan 06 (2).csv untuk Isu. (Terdeteksi kolom Isu pada field Aliansi)."
    });
  }

  if (
    iDecoded.sizeBytes > 0 &&
    (iHeaderSet.has("isu yang diangkat") ||
      iHeaderSet.has("jumlah massa") ||
      iHeaderSet.has("lokasi_unras_v2")) &&
    !iHeaderSet.has("id detail isu")
  ) {
    blockingErrors.push({
      severity: "error",
      dataset: "issue",
      code: "FILE_TYPE_MISMATCH",
      message:
        "File tertukar. Gunakan 06 (3).csv untuk Aliansi dan 06 (2).csv untuk Isu. (Terdeteksi kolom Aliansi pada field Isu)."
    });
  }

  const aMissingHeaders = findMissingHeaders(aParsed.headers, EXPECTED_ALLIANCE_HEADERS);
  const iMissingHeaders = findMissingHeaders(iParsed.headers, EXPECTED_ISSUE_HEADERS);

  if (aMissingHeaders.length > 0 && aHasIdUnras) {
    warnings.push({
      severity: "warning",
      dataset: "alliance",
      code: "MISSING_EXPECTED_HEADERS",
      message: `Kolom opsional aliansi.csv tidak ditemukan: ${aMissingHeaders.join(", ")}`
    });
  }
  if (iMissingHeaders.length > 0 && iHasIdUnras) {
    warnings.push({
      severity: "warning",
      dataset: "issue",
      code: "MISSING_EXPECTED_HEADERS",
      message: `Kolom opsional isu.csv tidak ditemukan: ${iMissingHeaders.join(", ")}`
    });
  }

  // Parse Alliance rows
  const allianceRecords: StagedAllianceRecord[] = [];
  const aIdCounts = new Map<string, number>();
  const aEmptyIdRows: number[] = [];
  const aInvalidDates: Array<{ row_number: number; raw_value: string }> = [];
  const aInvalidCategories: Array<{ row_number: number; field: string; raw_value: string }> = [];
  const aInvalidNumbers: Array<{ row_number: number; field: string; raw_value: string }> = [];
  let aMalformedIdsCount = 0;
  let aEligibleStatusCount = 0;
  const aExcludedByStatus: Record<string, number> = {};

  for (const { rowNumber, physicalLineNumber, parsedFieldCount, expectedFieldCount, rawRow } of aParsed.rows) {
    const rawIdUnras = getColumnValue(rawRow, "ID UNRAS").trim();
    const rawIso = getColumnValue(rawRow, "ISO");
    let idUnras = rawIdUnras;
    if (!rawIdUnras) {
      aEmptyIdRows.push(rowNumber);
      warnings.push({
        severity: "warning",
        dataset: "alliance",
        code: "EMPTY_ID_UNRAS",
        row_number: rowNumber,
        physical_line_number: physicalLineNumber,
        parsed_fields_count: parsedFieldCount,
        expected_fields_count: expectedFieldCount,
        raw_id_unras: "",
        raw_iso: rawIso.slice(0, 80),
        message: `Baris ${rowNumber} (baris fisik ${physicalLineNumber}) aliansi.csv memiliki ID UNRAS kosong.`
      });
    } else if (!isValidIdUnrasValue(rawIdUnras)) {
      aMalformedIdsCount += 1;
      idUnras = "";
      warnings.push({
        severity: "warning",
        dataset: "alliance",
        code: "MALFORMED_ID_UNRAS",
        row_number: rowNumber,
        physical_line_number: physicalLineNumber,
        parsed_fields_count: parsedFieldCount,
        expected_fields_count: expectedFieldCount,
        raw_id_unras: rawIdUnras.slice(0, 80),
        raw_iso: rawIso.slice(0, 80),
        value: rawIdUnras.slice(0, 80),
        message: `Baris ${rowNumber} (baris fisik ${physicalLineNumber}) aliansi.csv memiliki ID UNRAS tidak valid (${parsedFieldCount}/${expectedFieldCount} kolom).`
      });
    } else {
      aIdCounts.set(idUnras, (aIdCounts.get(idUnras) || 0) + 1);
    }

    const rawRealisasiA = trimOrNull(getColumnValue(rawRow, "Realisasi"));
    if (isEligibleAnalyticsStatus(rawRealisasiA)) {
      aEligibleStatusCount += 1;
    } else {
      const label = normalizeAnalyticsStatus(rawRealisasiA) ?? "(Kosong)";
      aExcludedByStatus[label] = (aExcludedByStatus[label] ?? 0) + 1;
    }

    const parsedIso = parseAnalyticsIsoTimestamp(rawIso);
    if (!parsedIso.valid) {
      aInvalidDates.push({ row_number: rowNumber, raw_value: rawIso });
      warnings.push({
        severity: "warning",
        dataset: "alliance",
        code: "INVALID_DATE",
        row_number: rowNumber,
        physical_line_number: physicalLineNumber,
        parsed_fields_count: parsedFieldCount,
        expected_fields_count: expectedFieldCount,
        raw_id_unras: rawIdUnras.slice(0, 80),
        raw_iso: rawIso.slice(0, 80),
        value: rawIso,
        message: rawIso.trim()
          ? `Nilai kolom ISO tidak valid pada baris ${rowNumber} (baris fisik ${physicalLineNumber}) aliansi.csv: '${rawIso}'`
          : `Kolom ISO kosong atau tidak ditemukan pada baris ${rowNumber} (baris fisik ${physicalLineNumber}) aliansi.csv.`
      });
    }

    const kategoriAliansi = trimOrNull(getColumnValue(rawRow, "KATEGORI ALIANSI"));
    if (!kategoriAliansi) {
      aInvalidCategories.push({ row_number: rowNumber, field: "KATEGORI ALIANSI", raw_value: "" });
      warnings.push({
        severity: "warning",
        dataset: "alliance",
        code: "EMPTY_CATEGORY",
        row_number: rowNumber,
        value: "KATEGORI ALIANSI",
        message: `KATEGORI ALIANSI kosong pada baris ${rowNumber} aliansi.csv.`
      });
    }

    const rawMassa = getColumnValue(rawRow, "Jumlah Massa");
    const massa = parseOptionalInt(rawMassa);
    if (!massa.valid || (massa.value !== null && massa.value < 0)) {
      aInvalidNumbers.push({ row_number: rowNumber, field: "Jumlah Massa", raw_value: rawMassa });
      warnings.push({
        severity: "warning",
        dataset: "alliance",
        code: "INVALID_NUMBER",
        row_number: rowNumber,
        value: rawMassa,
        message: `Jumlah Massa tidak valid pada baris ${rowNumber} aliansi.csv: '${rawMassa}'`
      });
    }

    const rawTahun = getColumnValue(rawRow, "Tahun");
    const tahun = parseOptionalInt(rawTahun);
    if (!tahun.valid) {
      aInvalidNumbers.push({ row_number: rowNumber, field: "Tahun", raw_value: rawTahun });
      warnings.push({
        severity: "warning",
        dataset: "alliance",
        code: "INVALID_NUMBER",
        row_number: rowNumber,
        value: rawTahun,
        message: `Tahun tidak valid pada baris ${rowNumber} aliansi.csv: '${rawTahun}'`
      });
    }

    const urutanBulan = parseOptionalInt(getColumnValue(rawRow, "Urutan Bulan"));

    allianceRecords.push({
      row_number: rowNumber,
      id_unras: idUnras,
      kategori_aliansi: kategoriAliansi,
      isu_yang_diangkat: trimOrNull(getColumnValue(rawRow, "ISU YANG DIANGKAT")),
      tuntutan: trimOrNull(getColumnValue(rawRow, "Tuntutan")),
      jumlah_massa: massa.valid && massa.value !== null && massa.value >= 0 ? massa.value : null,
      lokasi_unras_v2: trimOrNull(getColumnValue(rawRow, "lokasi_unras_v2")),
      tahun: parsedIso.valid ? parsedIso.wibYear : (tahun.valid ? tahun.value : null),
      urutan_bulan: parsedIso.valid ? parsedIso.wibMonth : (urutanBulan.valid ? urutanBulan.value : null),
      bulan: parsedIso.valid ? parsedIso.wibMonthName : trimOrNull(getColumnValue(rawRow, "Bulan")),
      kategori_kejadian: trimOrNull(getColumnValue(rawRow, "Kategori Kejadian")),
      kp_kpw: trimOrNull(getColumnValue(rawRow, "KP/KPw")),
      regional: trimOrNull(getColumnValue(rawRow, "Regional")),
      provinsi: trimOrNull(getColumnValue(rawRow, "Provinsi")),
      lokasi: trimOrNull(getColumnValue(rawRow, "Lokasi")),
      tanggal_kejadian: parsedIso.wibDate,
      tanggal_raw: parsedIso.rawIso,
      realisasi: trimOrNull(getColumnValue(rawRow, "Realisasi")),
      tujuan: trimOrNull(getColumnValue(rawRow, "Tujuan")),
      raw_row: rawRow
    });
  }

  // Parse Issue rows
  const issueRecords: StagedIssueRecord[] = [];
  const iIdCounts = new Map<string, number>();
  const iDetailIdCounts = new Map<string, number>();
  const iEmptyIdRows: number[] = [];
  const iInvalidDates: Array<{ row_number: number; raw_value: string }> = [];
  const iInvalidCategories: Array<{ row_number: number; field: string; raw_value: string }> = [];
  const iInvalidNumbers: Array<{ row_number: number; field: string; raw_value: string }> = [];
  let iMalformedIdsCount = 0;
  let iEligibleStatusCount = 0;
  const iExcludedByStatus: Record<string, number> = {};

  for (const { rowNumber, physicalLineNumber, parsedFieldCount, expectedFieldCount, rawRow } of iParsed.rows) {
    const rawIdUnras = getColumnValue(rawRow, "ID UNRAS").trim();
    const rawIso = getColumnValue(rawRow, "ISO");
    let idUnras = rawIdUnras;
    if (!rawIdUnras) {
      iEmptyIdRows.push(rowNumber);
      warnings.push({
        severity: "warning",
        dataset: "issue",
        code: "EMPTY_ID_UNRAS",
        row_number: rowNumber,
        physical_line_number: physicalLineNumber,
        parsed_fields_count: parsedFieldCount,
        expected_fields_count: expectedFieldCount,
        raw_id_unras: "",
        raw_iso: rawIso.slice(0, 80),
        message: `Baris ${rowNumber} (baris fisik ${physicalLineNumber}) isu.csv memiliki ID UNRAS kosong.`
      });
    } else if (!isValidIdUnrasValue(rawIdUnras)) {
      iMalformedIdsCount += 1;
      idUnras = "";
      warnings.push({
        severity: "warning",
        dataset: "issue",
        code: "MALFORMED_ID_UNRAS",
        row_number: rowNumber,
        physical_line_number: physicalLineNumber,
        parsed_fields_count: parsedFieldCount,
        expected_fields_count: expectedFieldCount,
        raw_id_unras: rawIdUnras.slice(0, 80),
        raw_iso: rawIso.slice(0, 80),
        value: rawIdUnras.slice(0, 80),
        message: `Baris ${rowNumber} (baris fisik ${physicalLineNumber}) isu.csv memiliki ID UNRAS tidak valid (${parsedFieldCount}/${expectedFieldCount} kolom).`
      });
    } else {
      iIdCounts.set(idUnras, (iIdCounts.get(idUnras) || 0) + 1);
    }

    const rawRealisasiI = trimOrNull(getColumnValue(rawRow, "Realisasi"));
    if (isEligibleAnalyticsStatus(rawRealisasiI)) {
      iEligibleStatusCount += 1;
    } else {
      const label = normalizeAnalyticsStatus(rawRealisasiI) ?? "(Kosong)";
      iExcludedByStatus[label] = (iExcludedByStatus[label] ?? 0) + 1;
    }

    const idDetailIsu = trimOrNull(getColumnValue(rawRow, "ID DETAIL ISU"));
    if (idDetailIsu) {
      iDetailIdCounts.set(idDetailIsu, (iDetailIdCounts.get(idDetailIsu) || 0) + 1);
    }

    const parsedIso = parseAnalyticsIsoTimestamp(rawIso);
    if (!parsedIso.valid) {
      iInvalidDates.push({ row_number: rowNumber, raw_value: rawIso });
      warnings.push({
        severity: "warning",
        dataset: "issue",
        code: "INVALID_DATE",
        row_number: rowNumber,
        physical_line_number: physicalLineNumber,
        parsed_fields_count: parsedFieldCount,
        expected_fields_count: expectedFieldCount,
        raw_id_unras: rawIdUnras.slice(0, 80),
        raw_iso: rawIso.slice(0, 80),
        value: rawIso,
        message: rawIso.trim()
          ? `Nilai kolom ISO tidak valid pada baris ${rowNumber} (baris fisik ${physicalLineNumber}) isu.csv: '${rawIso}'`
          : `Kolom ISO kosong atau tidak ditemukan pada baris ${rowNumber} (baris fisik ${physicalLineNumber}) isu.csv.`
      });
    }

    const kategoriIsu = trimOrNull(getColumnValue(rawRow, "Kategori Isu"));
    if (!kategoriIsu) {
      iInvalidCategories.push({ row_number: rowNumber, field: "Kategori Isu", raw_value: "" });
      warnings.push({
        severity: "warning",
        dataset: "issue",
        code: "EMPTY_CATEGORY",
        row_number: rowNumber,
        value: "Kategori Isu",
        message: `Kategori Isu kosong pada baris ${rowNumber} isu.csv.`
      });
    }

    const rawTahun = getColumnValue(rawRow, "Tahun");
    const tahun = parseOptionalInt(rawTahun);
    if (!tahun.valid) {
      iInvalidNumbers.push({ row_number: rowNumber, field: "Tahun", raw_value: rawTahun });
    }
    const urutanTuntutan = parseOptionalInt(getColumnValue(rawRow, "Urutan Tuntutan"));
    const urutanBulan = parseOptionalInt(getColumnValue(rawRow, "Urutan Bulan"));

    issueRecords.push({
      row_number: rowNumber,
      id_detail_isu: idDetailIsu,
      id_unras: idUnras,
      urutan_tuntutan: urutanTuntutan.valid ? urutanTuntutan.value : null,
      butir_tuntutan: trimOrNull(getColumnValue(rawRow, "Butir Tuntutan")),
      kategori_isu: kategoriIsu,
      urutan_bulan: parsedIso.valid ? parsedIso.wibMonth : (urutanBulan.valid ? urutanBulan.value : null),
      bulan: parsedIso.valid ? parsedIso.wibMonthName : trimOrNull(getColumnValue(rawRow, "Bulan")),
      tahun: parsedIso.valid ? parsedIso.wibYear : (tahun.valid ? tahun.value : null),
      kp_kpw: trimOrNull(getColumnValue(rawRow, "KP/KPw")),
      regional: trimOrNull(getColumnValue(rawRow, "Regional")),
      provinsi: trimOrNull(getColumnValue(rawRow, "Provinsi")),
      lokasi: trimOrNull(getColumnValue(rawRow, "Lokasi")),
      tanggal_kejadian: parsedIso.wibDate,
      tanggal_raw: parsedIso.rawIso,
      realisasi: trimOrNull(getColumnValue(rawRow, "Realisasi")),
      tujuan: trimOrNull(getColumnValue(rawRow, "Tujuan")),
      kategori_aliansi: trimOrNull(getColumnValue(rawRow, "Kategori Aliansi")),
      raw_row: rawRow
    });
  }

  const duplicateAllianceIds = Array.from(aIdCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([id_unras, count]) => ({ id_unras, count }));

  const multiIssueEventIds = Array.from(iIdCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([id_unras, count]) => ({ id_unras, count }));

  const duplicateDetailIds = Array.from(iDetailIdCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([id_detail_isu, count]) => ({ id_detail_isu, count }));

  for (const dup of duplicateAllianceIds) {
    warnings.push({
      severity: "warning",
      dataset: "alliance",
      code: "MULTIPLE_ALLIANCE_ROWS",
      value: dup.id_unras,
      message: `ID UNRAS '${dup.id_unras}' muncul ${dup.count} kali di aliansi.csv (dihitung 1 event unik).`
    });
  }

  for (const dup of duplicateDetailIds) {
    warnings.push({
      severity: "warning",
      dataset: "issue",
      code: "DUPLICATE_ISSUE_DETAIL_ID",
      value: dup.id_detail_isu,
      message: `ID DETAIL ISU '${dup.id_detail_isu}' muncul ${dup.count} kali di isu.csv.`
    });
  }

  // Relationship validation (both directions, non-blocking warnings)
  const unmatchedInIssue: string[] = [];
  const unmatchedInAlliance: string[] = [];
  let matchedIds = 0;

  for (const id of iIdCounts.keys()) {
    if (!aIdCounts.has(id)) {
      unmatchedInIssue.push(id);
    } else {
      matchedIds++;
    }
  }
  for (const id of aIdCounts.keys()) {
    if (!iIdCounts.has(id)) {
      unmatchedInAlliance.push(id);
    }
  }

  if (unmatchedInIssue.length > 0) {
    warnings.push({
      severity: "warning",
      dataset: "cross",
      code: "UNMATCHED_ISSUE_IDS",
      value: unmatchedInIssue.slice(0, 10).join(", "),
      message: `${unmatchedInIssue.length} ID UNRAS di isu.csv tidak memiliki pasangan di aliansi.csv (tetap disimpan).`
    });
  }
  if (unmatchedInAlliance.length > 0) {
    warnings.push({
      severity: "warning",
      dataset: "cross",
      code: "UNMATCHED_ALLIANCE_IDS",
      value: unmatchedInAlliance.slice(0, 10).join(", "),
      message: `${unmatchedInAlliance.length} ID UNRAS di aliansi.csv tidak memiliki detail di isu.csv (tetap disimpan).`
    });
  }

  return {
    valid: blockingErrors.length === 0,
    blocking_errors: blockingErrors,
    warnings,
    alliance_summary: {
      file_name: params.allianceFileName,
      file_size_bytes: aDecoded.sizeBytes,
      file_sha256: aDecoded.sha256,
      encoding_detected: aDecoded.encoding,
      delimiter_detected: aParsed.delimiter,
      headers: aParsed.headers,
      missing_expected_headers: aMissingHeaders,
      row_count: allianceRecords.length,
      unique_id_unras_count: aIdCounts.size,
      empty_id_unras_rows: aEmptyIdRows,
      duplicate_id_unras: duplicateAllianceIds,
      duplicate_detail_ids: [],
      invalid_dates: aInvalidDates,
      invalid_categories: aInvalidCategories,
      invalid_numbers: aInvalidNumbers,
      malformed_ids_count: aMalformedIdsCount,
      category_populated_count: allianceRecords.filter((r) => Boolean(r.kategori_aliansi)).length,
      eligible_status_count: aEligibleStatusCount,
      excluded_by_status: aExcludedByStatus
    },
    issue_summary: {
      file_name: params.issueFileName,
      file_size_bytes: iDecoded.sizeBytes,
      file_sha256: iDecoded.sha256,
      encoding_detected: iDecoded.encoding,
      delimiter_detected: iParsed.delimiter,
      headers: iParsed.headers,
      missing_expected_headers: iMissingHeaders,
      row_count: issueRecords.length,
      unique_id_unras_count: iIdCounts.size,
      empty_id_unras_rows: iEmptyIdRows,
      duplicate_id_unras: [],
      duplicate_detail_ids: duplicateDetailIds,
      invalid_dates: iInvalidDates,
      invalid_categories: iInvalidCategories,
      invalid_numbers: iInvalidNumbers,
      malformed_ids_count: iMalformedIdsCount,
      category_populated_count: issueRecords.filter((r) => Boolean(r.kategori_isu)).length,
      eligible_status_count: iEligibleStatusCount,
      excluded_by_status: iExcludedByStatus
    },
    relationship: {
      distinct_alliance_ids: aIdCounts.size,
      distinct_issue_ids: iIdCounts.size,
      matched_ids: matchedIds,
      unmatched_in_issue: unmatchedInIssue,
      unmatched_in_alliance: unmatchedInAlliance,
      multi_alliance_event_ids: duplicateAllianceIds,
      multi_issue_event_ids: multiIssueEventIds
    },
    alliance_records: allianceRecords,
    issue_records: issueRecords
  };
}

