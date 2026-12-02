export const ELIGIBLE_ANALYTICS_STATUSES = [
  "Terealisasi",
  "Mediasi",
  "Dialihkan",
  "Audiensi"
] as const;

export type EligibleAnalyticsStatus = (typeof ELIGIBLE_ANALYTICS_STATUSES)[number];

const ELIGIBLE_STATUS_MAP = new Map<string, EligibleAnalyticsStatus>(
  ELIGIBLE_ANALYTICS_STATUSES.map((s) => [s.toLowerCase(), s])
);

/**
 * Normalizes a raw status string by trimming whitespace and matching case-insensitively
 * against the 4 permitted statuses without fuzzy or partial matching.
 * Returns null for null, undefined, or whitespace-only values.
 */
export function normalizeAnalyticsStatus(raw?: string | null): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;

  const canonical = ELIGIBLE_STATUS_MAP.get(trimmed.toLowerCase());
  return canonical ?? trimmed;
}

/**
 * Returns true strictly when the normalized status is one of:
 * Terealisasi, Mediasi, Dialihkan, Audiensi.
 */
export function isEligibleAnalyticsStatus(raw?: string | null): boolean {
  if (raw === null || raw === undefined) return false;
  const trimmed = String(raw).trim();
  if (!trimmed) return false;
  return ELIGIBLE_STATUS_MAP.has(trimmed.toLowerCase());
}

/**
 * Extracts STATUS KEJADIAN / Realisasi from a staged or stored analytics record.
 * Prefers explicit STATUS KEJADIAN in raw_row when present, otherwise uses realisasi.
 */
export function extractRecordStatusRaw(record: {
  realisasi?: string | null;
  raw_row?: unknown;
}): string | null {
  let rawObj: Record<string, unknown> | null = null;
  if (typeof record.raw_row === "string") {
    try {
      rawObj = JSON.parse(record.raw_row) as Record<string, unknown>;
    } catch {
      rawObj = null;
    }
  } else if (record.raw_row && typeof record.raw_row === "object") {
    rawObj = record.raw_row as Record<string, unknown>;
  }

  if (rawObj) {
    for (const [k, v] of Object.entries(rawObj)) {
      const normKey = k.trim().toLowerCase();
      if (normKey === "status kejadian" || normKey === "status_kejadian") {
        if (typeof v === "string" && v.trim().length > 0) {
          return v.trim();
        }
      }
    }
  }

  return record.realisasi ?? null;
}

export interface StatusConsistencyCheckResult {
  ok: boolean;
  conflicts: Array<{
    id_unras: string;
    statuses: string[];
    reason: string;
  }>;
}

/**
 * Validates that every ID UNRAS has an unambiguous event-level status across
 * aliansi.csv rows and any non-empty status values in isu.csv.
 */
export function validateEventStatusConsistency(
  allianceRows: Array<{ id_unras: string; realisasi?: string | null; raw_row?: unknown }>,
  issueRows: Array<{ id_unras: string; realisasi?: string | null; raw_row?: unknown }>
): StatusConsistencyCheckResult {
  const allianceStatusByEvent = new Map<string, Set<string>>();
  for (const r of allianceRows) {
    const norm = normalizeAnalyticsStatus(extractRecordStatusRaw(r));
    if (!norm) continue;
    if (!allianceStatusByEvent.has(r.id_unras)) {
      allianceStatusByEvent.set(r.id_unras, new Set());
    }
    allianceStatusByEvent.get(r.id_unras)!.add(norm);
  }

  const conflicts: StatusConsistencyCheckResult["conflicts"] = [];

  for (const [idUnras, statuses] of allianceStatusByEvent.entries()) {
    if (statuses.size > 1) {
      conflicts.push({
        id_unras: idUnras,
        statuses: [...statuses],
        reason: `ID UNRAS '${idUnras}' memiliki status berbeda di aliansi.csv (${[...statuses].join(", ")}).`
      });
    }
  }

  for (const r of issueRows) {
    const issueNorm = normalizeAnalyticsStatus(extractRecordStatusRaw(r));
    if (!issueNorm) continue;
    const allianceStatuses = allianceStatusByEvent.get(r.id_unras);
    if (allianceStatuses && allianceStatuses.size === 1) {
      const expected = [...allianceStatuses][0];
      if (issueNorm !== expected) {
        conflicts.push({
          id_unras: r.id_unras,
          statuses: [expected, issueNorm],
          reason: `ID UNRAS '${r.id_unras}' memiliki status '${expected}' di aliansi.csv tetapi '${issueNorm}' di isu.csv.`
        });
      }
    }
  }

  return {
    ok: conflicts.length === 0,
    conflicts
  };
}

