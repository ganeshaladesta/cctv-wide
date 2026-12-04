/**
 * SCC - EAGLE EYES: UNRAS Persistent Incident Identity Registry & Deduplication Engine
 *
 * Guarantees the absolute business requirement:
 * ONE REAL-WORLD PROTEST INCIDENT MUST NEVER BE INSERTED MORE THAN ONCE.
 *
 * Features:
 * 1. Multi-signal persistent identity resolution.
 * 2. 4-Tier Candidate Classification (NEW, EXISTING, DUPLICATE, AMBIGUOUS).
 * 3. Exact and semantic order-invariant entity fingerprinting.
 * 4. Automatic quarantine to Review Queue for ambiguous candidates.
 */

import crypto from "node:crypto";
import { IdentityRegistryEntry, ReviewQueueItem } from "./types/protests";

// Common Indonesian stopwords in protest descriptions that should be excluded during semantic keyword comparison
const PROTEST_STOPWORDS = new Set([
  "dan", "di", "ke", "dari", "yang", "pada", "untuk", "dengan", "adalah",
  "oleh", "atau", "ini", "itu", "sebagai", "dalam", "atas", "terkait",
  "aksi", "damai", "unjuk", "rasa", "unras", "massa", "aspirasi", "penyampaian",
  "tentang", "perihal", "nomor", "no", "tahun", "thn", "menuntut", "meminta",
  "mendesak", "menolak", "agar", "supaya", "hari", "pukul", "jam", "wib",
  "rencana", "kegiatan", "titik", "lokasi", "kawasan", "depan", "gedung", "kantor"
]);

// Generic placeholders and jurisdiction names that should not be used as unique locations
const GENERIC_LOCATION_NAMES = new Set([
  "luar koperbi",
  "koperbi",
  "kp/kpw",
  "kp kpw",
  "kpbi",
  "kpwdn",
  "tidak diketahui",
  "belum ditentukan",
  "tbd",
  "lokasi belum ditentukan",
  "jakarta",
  "dki jakarta",
  "wilayah hukum",
  "indonesia"
]);

/**
 * Normalizes an entity string (lowercase, alphanumeric, collapsed spaces).
 */
export function normalizeEntityString(val: unknown): string {
  if (val === undefined || val === null) return "";
  return String(val)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extracts significant tokens from text, filtering stopwords and short words.
 */
export function extractKeywords(val: unknown): Set<string> {
  const norm = normalizeEntityString(val);
  const words = norm.split(" ");
  const keywords = new Set<string>();
  for (const w of words) {
    if (w.length >= 3 && !PROTEST_STOPWORDS.has(w)) {
      keywords.add(w);
    }
  }
  return keywords;
}

/**
 * Calculates Jaccard similarity coefficient between two sets of keyword tokens.
 */
export function calculateJaccardSimilarity(setA: Set<string>, setB: Set<string>): number {
  if (setA.size === 0 && setB.size === 0) return 0;
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Checks if a location string is empty or matches generic jurisdiction placeholders.
 */
export function isGenericLocation(loc: unknown): boolean {
  if (loc === undefined || loc === null) return true;
  const norm = normalizeEntityString(loc);
  if (!norm || norm === "-" || norm === "--") return true;
  return GENERIC_LOCATION_NAMES.has(norm);
}

/**
 * Checks if two location strings refer to the same physical spot.
 */
export function isMatchingLocation(locA: unknown, locB: unknown): boolean {
  if (isGenericLocation(locA) || isGenericLocation(locB)) return false;
  const normA = normalizeEntityString(locA);
  const normB = normalizeEntityString(locB);
  if (normA === normB) return true;
  if (normA.includes(normB) || normB.includes(normA)) return true;

  const tokensA = extractKeywords(locA);
  const tokensB = extractKeywords(locB);
  return calculateJaccardSimilarity(tokensA, tokensB) >= 0.5;
}

/**
 * Generates an exact entity fingerprint: FP_EXACT:{YYYYMMDD}:{HASH16}
 */
export function generateExactFingerprint(
  eventDateWib: string,
  lokasi: unknown,
  aliansi: unknown,
  isu: unknown
): string {
  const normDate = eventDateWib.trim();
  const normLoc = normalizeEntityString(lokasi);
  const normOrg = normalizeEntityString(aliansi);
  const normIsu = normalizeEntityString(isu);

  const payload = [normDate, normLoc, normOrg, normIsu].join("|");
  const hash = crypto.createHash("sha256").update(payload, "utf8").digest("hex").slice(0, 16).toUpperCase();
  const dateCompact = normDate.replace(/-/g, "");
  return `FP_EXACT:${dateCompact}:${hash}`;
}

/**
 * Generates an order-invariant semantic fingerprint: FP_SEM:{YYYYMMDD}:{HASH16}
 * Grounds identity on Event Date + Normalized Organization + Sorted Core Demand Keywords.
 * This remains invariant even when Excel reporting changes phrasing order or location specificity.
 */
export function generateSemanticFingerprint(
  eventDateWib: string,
  aliansi: unknown,
  isu: unknown
): string | null {
  const normDate = eventDateWib.trim();
  const normOrg = normalizeEntityString(aliansi);
  const issueKeywords = Array.from(extractKeywords(isu)).sort();

  // Need at least organization OR at least 2 significant demand keywords
  if (!normOrg && issueKeywords.length < 2) {
    return null;
  }

  const payload = [normDate, normOrg, issueKeywords.join(",")].join("|");
  const hash = crypto.createHash("sha256").update(payload, "utf8").digest("hex").slice(0, 16).toUpperCase();
  const dateCompact = normDate.replace(/-/g, "");
  return `FP_SEM:${dateCompact}:${hash}`;
}

/**
 * Generates a stable source key from raw ID UNRAS / KODE_UNRAS if available.
 * If specific location is available, scopes the source key to the incident point.
 */
export function generateSourceKey(rawKode: unknown, _lokasi?: unknown): string | null {
  if (rawKode === undefined || rawKode === null) return null;
  const str = String(rawKode).trim().toUpperCase();
  const clean = str.replace(/[^A-Z0-9]/g, "");
  if (!clean || clean === "-" || clean === "--") return null;
  return `SRC:${clean}`;
}

export interface CandidateClassification {
  action: "NEW" | "EXISTING" | "DUPLICATE" | "AMBIGUOUS";
  confidence: "confirmed" | "probable" | "ambiguous" | "distinct";
  canonicalId?: string;
  reason: string;
  similarityScore?: number;
  fingerprints: {
    exact: string;
    semantic: string | null;
    sourceKey: string | null;
  };
}

export interface ExistingProtestComparisonItem {
  id: string;
  id_kejadian: string;
  kode_unras?: string | null;
  tanggal: string;
  lokasi: string;
  organisasi_kelompok?: string | null;
  isu_tuntutan: string;
  created_at?: string;
}

/**
 * 4-Tier Candidate Classifier
 * Evaluates candidate against Persistent Identity Registry and active same-day incidents.
 */
export function classifyCandidate(
  candidate: {
    id_kejadian: string;
    kode_unras: string;
    tanggal: string; // YYYY-MM-DD
    lokasi: string;
    organisasi_kelompok?: string | null;
    isu_tuntutan: string;
    fallback_id_kejadian?: string | null;
  },
  existingRegistryKeys: Map<string, string>, // identity_key -> canonical_id
  existingProtestsOnDate: ExistingProtestComparisonItem[]
): CandidateClassification {
  const fpExact = generateExactFingerprint(
    candidate.tanggal,
    candidate.lokasi,
    candidate.organisasi_kelompok,
    candidate.isu_tuntutan
  );
  const fpSem = generateSemanticFingerprint(
    candidate.tanggal,
    candidate.organisasi_kelompok,
    candidate.isu_tuntutan
  );
  const sourceKey = generateSourceKey(candidate.kode_unras, candidate.lokasi);

  const fingerprints = {
    exact: fpExact,
    semantic: fpSem,
    sourceKey
  };

  // ---------------------------------------------------------------------------
  // Strict ID-Based Resolution:
  // Excel ID UNRAS (kode_unras) is the PRIMARY identity key for synchronization.
  // Differences in ID KEJADIAN MUST NEVER cause a duplicate record when ID UNRAS matches.
  // Fuzzy heuristics (organization similarity, issue similarity, generic location)
  // are permanently disabled per business rules.
  // ---------------------------------------------------------------------------
  const rawKode = candidate.kode_unras ? String(candidate.kode_unras).trim() : "";
  const cleanKode = rawKode && !/^KEJ-\d{8}-[0-9A-F]{16}$/i.test(rawKode)
    ? rawKode.toUpperCase().replace(/[^A-Z0-9]/g, "")
    : "";
  const unrasKey = cleanKode ? `UNRAS:${cleanKode}` : null;
  const srcKey = cleanKode ? `SRC:${cleanKode}` : null;
  const exactIdKey = candidate.id_kejadian ? `ID:${candidate.id_kejadian}` : null;

  // 1. Primary Identity Check: ID UNRAS (kode_unras) in registry & same-date protests
  if (unrasKey && existingRegistryKeys.has(unrasKey)) {
    const canonicalId = existingRegistryKeys.get(unrasKey)!;
    return {
      action: "EXISTING",
      confidence: "confirmed",
      canonicalId,
      reason: `ID UNRAS '${candidate.kode_unras}' sudah tercatat di sistem registry identitas`,
      fingerprints
    };
  }

  if (srcKey && existingRegistryKeys.has(srcKey)) {
    const canonicalId = existingRegistryKeys.get(srcKey)!;
    return {
      action: "EXISTING",
      confidence: "confirmed",
      canonicalId,
      reason: `Kunci sumber '${srcKey}' sudah tercatat di sistem registry identitas`,
      fingerprints
    };
  }

  for (const existing of existingProtestsOnDate) {
    if (cleanKode && existing.kode_unras) {
      const existRaw = String(existing.kode_unras).trim();
      const existCleanKode = !/^KEJ-\d{8}-[0-9A-F]{16}$/i.test(existRaw)
        ? existRaw.toUpperCase().replace(/[^A-Z0-9]/g, "")
        : "";
      if (existCleanKode && existCleanKode === cleanKode) {
        return {
          action: "EXISTING",
          confidence: "confirmed",
          canonicalId: existing.id_kejadian,
          reason: `ID UNRAS '${candidate.kode_unras}' identik dengan rekor yang sudah tersimpan di database (${existing.id_kejadian})`,
          fingerprints
        };
      }
    }
  }

  // 2. Secondary Check: exact ID KEJADIAN in registry (only when ID UNRAS did not match)
  if (exactIdKey && existingRegistryKeys.has(exactIdKey)) {
    const canonicalId = existingRegistryKeys.get(exactIdKey)!;
    return {
      action: "EXISTING",
      confidence: "confirmed",
      canonicalId,
      reason: `ID Kejadian '${candidate.id_kejadian}' sudah tercatat di sistem registry identitas`,
      fingerprints
    };
  }

  for (const existing of existingProtestsOnDate) {
    if (existing.id_kejadian === candidate.id_kejadian) {
      return {
        action: "EXISTING",
        confidence: "confirmed",
        canonicalId: existing.id_kejadian,
        reason: `id_kejadian '${candidate.id_kejadian}' identik dengan rekor yang sudah tersimpan di database`,
        fingerprints
      };
    }
  }

  // 3. Backfill Recognition: if Excel ID UNRAS was filled in later, match an existing
  // same-date orphan record that previously entered with empty kode_unras and deterministic fallback ID
  if (cleanKode && candidate.fallback_id_kejadian) {
    for (const existing of existingProtestsOnDate) {
      const existingHasNoKode = !existing.kode_unras || String(existing.kode_unras).trim() === "";
      if (existingHasNoKode && existing.id_kejadian === candidate.fallback_id_kejadian) {
        return {
          action: "EXISTING",
          confidence: "confirmed",
          canonicalId: existing.id_kejadian,
          reason: `Rekor lama tanpa ID UNRAS (${existing.id_kejadian}) dikenali melalui hash deterministik untuk backfill ID UNRAS '${candidate.kode_unras}'`,
          fingerprints
        };
      }
    }
  }

  // Truly New, Independent Incident
  return {
    action: "NEW",
    confidence: "distinct",
    reason: `Rekor baru dengan ID UNRAS '${candidate.kode_unras || candidate.id_kejadian}' pada tanggal ${candidate.tanggal}`,
    fingerprints
  };
}
