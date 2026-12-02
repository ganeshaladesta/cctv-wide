import type { UserRole } from "@/lib/types/protests";

export interface AnalyticsFilterState {
  tahun: string;
  urutan_bulan: string;
  regional: string;
  provinsi: string;
  kp_kpw: string;
  kategori_aliansi: string;
  kategori_isu: string;
}

export const EMPTY_ANALYTICS_FILTERS: AnalyticsFilterState = {
  tahun: "",
  urutan_bulan: "",
  regional: "",
  provinsi: "",
  kp_kpw: "",
  kategori_aliansi: "",
  kategori_isu: ""
};

/**
 * Returns the 4-digit calendar year in WIB (Asia/Jakarta), independent of
 * browser/host local timezone or UTC.
 */
export function getCurrentWibYear(now: Date | number = new Date()): string {
  const date = typeof now === "number" ? new Date(now) : now;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    year: "numeric"
  }).format(date);
}

/**
 * Default executive dashboard scope: current WIB year, all months/regions/categories.
 */
export function getDefaultExecutiveAnalyticsFilters(
  now: Date | number = new Date()
): AnalyticsFilterState {
  return {
    ...EMPTY_ANALYTICS_FILTERS,
    tahun: getCurrentWibYear(now)
  };
}

export interface MonthlyEventItem {
  tahun: number | null;
  urutan_bulan: number;
  bulan: string;
  distinct_events: number;
  alliance_rows: number;
  issue_details: number;
}

export interface TwelveMonthPoint {
  monthNumber: number;
  shortLabel: string;
  fullLabel: string;
  distinctEvents: number;
  allianceRows: number;
  issueDetails: number;
  isPeak: boolean;
}

export interface AnalyticsInfographicsData {
  publication: {
    id: string;
    version_number: number;
    published_by_id: string;
    published_by_name: string;
    published_at: string;
    sources: {
      alliance: {
        import_id: string;
        file_name: string;
        file_sha256: string;
        encoding_detected: string;
        row_count: number;
        unique_id_unras_count: number;
      } | null;
      issue: {
        import_id: string;
        file_name: string;
        file_sha256: string;
        encoding_detected: string;
        row_count: number;
        unique_id_unras_count: number;
      } | null;
    };
  } | null;
  infographics: {
    totals: {
      total_distinct_events: number;
      distinct_alliance_events: number;
      distinct_issue_events: number;
      total_alliance_rows: number;
      total_issue_details: number;
    };
    dataset_period: {
      start_date: string | null;
      end_date: string | null;
      years: number[];
    };
    monthly_events: MonthlyEventItem[];
    timeline: Array<{ date: string; distinct_events: number }>;
    alliance_distribution: Array<{
      kategori_aliansi: string;
      distinct_events: number;
      row_count: number;
    }>;
    issue_distribution: Array<{
      kategori_isu: string;
      detail_count: number;
      unique_event_count: number;
    }>;
    regional_distribution: Array<{ regional?: string; distinct_events: number }>;
    provincial_distribution: Array<{ provinsi?: string; distinct_events: number }>;
    kp_kpw_distribution: Array<{ kp_kpw?: string; distinct_events: number }>;
    available_filters: {
      tahun: number[];
      bulan: Array<{ urutan_bulan: number; bulan: string }>;
      regional: string[];
      provinsi: string[];
      kp_kpw: string[];
      kategori_aliansi: string[];
      kategori_isu: string[];
    };
    data_quality: {
      total_source_records?: number;
      total_source_alliance_records?: number;
      total_source_issue_records?: number;
      eligible_records?: number;
      eligible_alliance_records?: number;
      eligible_issue_records?: number;
      excluded_records?: number;
      excluded_alliance_records?: number;
      excluded_issue_records?: number;
      excluded_by_status?: Record<string, number>;
      eligible_distinct_event_ids?: number;
      excluded_distinct_event_ids?: number;
      warnings_count: number;
      warnings: Array<{
        severity: "error" | "warning";
        dataset: string;
        code: string;
        message: string;
        row_number?: number;
        value?: string;
      }>;
      unmatched_in_issue_count: number;
      unmatched_in_alliance_count: number;
      unmatched_in_issue: string[];
      unmatched_in_alliance: string[];
      invalid_alliance_dates_count: number;
      invalid_issue_dates_count: number;
    };
  } | null;
}

export interface AnalyticsPublicationHistoryItem {
  publication_id: string;
  version_number: number;
  is_active: boolean;
  published_at: string;
  published_by: {
    id: string;
    name: string;
  };
  dataset_period: {
    start_date: string | null;
    end_date: string | null;
    years: number[];
  } | null;
  record_counts: {
    total_distinct_events: number;
    alliance_rows: number;
    issue_details: number;
  };
  file_hashes: {
    alliance_sha256: string | null;
    issue_sha256: string | null;
  };
  files: {
    alliance_file_name: string | null;
    issue_file_name: string | null;
  };
  last_rollback: {
    activated_by_id: string;
    activated_by_name: string;
    activated_at: string;
  } | null;
}

export interface AnalyticsValidateResponse {
  success: boolean;
  staged: boolean;
  error?: string;
  code?: string;
  alliance_import_id?: string;
  issue_import_id?: string;
  expires_at?: string;
  batch_size?: number;
  blocking_errors: Array<{
    severity: "error" | "warning";
    dataset: string;
    code: string;
    message: string;
    row_number?: number;
    value?: string;
  }>;
  warnings: Array<{
    severity: "error" | "warning";
    dataset: string;
    code: string;
    message: string;
    row_number?: number;
    value?: string;
  }>;
  alliance_summary?: {
    file_name: string;
    file_sha256: string;
    encoding_detected: string;
    delimiter_detected: string;
    row_count: number;
    unique_id_unras_count: number;
    invalid_dates?: Array<{ row_number: number; raw_value: string }>;
    category_populated_count?: number;
    eligible_status_count?: number;
    excluded_by_status?: Record<string, number>;
  };
  issue_summary?: {
    file_name: string;
    file_sha256: string;
    encoding_detected: string;
    delimiter_detected: string;
    row_count: number;
    unique_id_unras_count: number;
    invalid_dates?: Array<{ row_number: number; raw_value: string }>;
    category_populated_count?: number;
    eligible_status_count?: number;
    excluded_by_status?: Record<string, number>;
  };
  relationship?: {
    distinct_alliance_ids: number;
    distinct_issue_ids: number;
    matched_ids: number;
    unmatched_in_issue: string[];
    unmatched_in_alliance: string[];
  };
}

const INDONESIAN_MONTHS: Array<{ num: number; short: string; full: string }> = [
  { num: 1, short: "Jan", full: "Januari" },
  { num: 2, short: "Feb", full: "Februari" },
  { num: 3, short: "Mar", full: "Maret" },
  { num: 4, short: "Apr", full: "April" },
  { num: 5, short: "Mei", full: "Mei" },
  { num: 6, short: "Jun", full: "Juni" },
  { num: 7, short: "Jul", full: "Juli" },
  { num: 8, short: "Agu", full: "Agustus" },
  { num: 9, short: "Sep", full: "September" },
  { num: 10, short: "Okt", full: "Oktober" },
  { num: 11, short: "Nov", full: "November" },
  { num: 12, short: "Des", full: "Desember" }
];

export function canImportAnalytics(role?: UserRole | null): boolean {
  return role === "admin" || role === "operator";
}

export function canRollbackAnalytics(role?: UserRole | null): boolean {
  return role === "admin";
}

export function buildAnalyticsInfographicsUrl(filters: Partial<AnalyticsFilterState>): string {
  const params = new URLSearchParams();
  for (const [key, val] of Object.entries(filters)) {
    if (typeof val === "string" && val.trim().length > 0) {
      params.set(key, val.trim());
    }
  }
  const qs = params.toString();
  return qs ? `/api/analytics/infographics?${qs}` : "/api/analytics/infographics";
}

/**
 * Normalizes API monthly_events into a full 12-month (Jan–Dec) series,
 * preserving zero-event months and marking the peak activity month.
 */
export function buildTwelveMonthSeries(monthlyEvents: MonthlyEventItem[]): TwelveMonthPoint[] {
  const byMonth = new Map<number, { events: number; allianceRows: number; issueDetails: number }>();
  for (const item of monthlyEvents) {
    if (item.urutan_bulan >= 1 && item.urutan_bulan <= 12) {
      const prev = byMonth.get(item.urutan_bulan) ?? {
        events: 0,
        allianceRows: 0,
        issueDetails: 0
      };
      byMonth.set(item.urutan_bulan, {
        events: prev.events + item.distinct_events,
        allianceRows: prev.allianceRows + item.alliance_rows,
        issueDetails: prev.issueDetails + item.issue_details
      });
    }
  }

  let maxEvents = 0;
  for (const v of byMonth.values()) {
    if (v.events > maxEvents) maxEvents = v.events;
  }

  return INDONESIAN_MONTHS.map((m) => {
    const agg = byMonth.get(m.num) ?? { events: 0, allianceRows: 0, issueDetails: 0 };
    return {
      monthNumber: m.num,
      shortLabel: m.short,
      fullLabel: m.full,
      distinctEvents: agg.events,
      allianceRows: agg.allianceRows,
      issueDetails: agg.issueDetails,
      isPeak: maxEvents > 0 && agg.events === maxEvents
    };
  });
}

export function formatShortHash(hash?: string | null): string {
  if (!hash) return "—";
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-8)}`;
}

export interface WavePeakResult {
  available: boolean;
  peakMonths: string[];
  peakLabel: string;
  eventCount: number | null;
  isTie: boolean;
}

export const OFFICIAL_UNRAS_2026_NARRATIVE = {
  mainTitle: "ANALISIS DINAMIKA UNJUK RASA TAHUN 2026",
  mainTheme: "DUA GELOMBANG UTAMA MOBILISASI TAHUN 2026",
  subtitle: "Tren kejadian terealisasi dan pergeseran karakteristik isu.",
  referencePeriodLabel: "Referensi Narasi Resmi: Januari–November 2026",
  waves: [
    {
      id: "wave-1",
      title: "Gelombang I",
      period: "Mei–Juni",
      months: [5, 6],
      narrative:
        "Didominasi isu ekonomi, ketenagakerjaan, kesejahteraan, dan kebijakan pemerintah."
    },
    {
      id: "wave-2",
      title: "Gelombang II",
      period: "September–Oktober",
      months: [9, 10],
      narrative:
        "Didominasi isu agraria, penegakan hukum, politik, dan demokrasi."
    }
  ],
  issueCharacteristics: [
    {
      period: "AWAL–PERTENGAHAN TAHUN",
      description: "Ekonomi, ketenagakerjaan, dan kesejahteraan."
    },
    {
      period: "PERTENGAHAN TAHUN",
      description: "Hukum, penegakan keadilan, dan konflik agraria."
    },
    {
      period: "SEPTEMBER–OKTOBER",
      description: "Agraria, politik, demokrasi, dan evaluasi kebijakan pemerintah."
    },
    {
      period: "NOVEMBER",
      description: "Politik, lingkungan hidup, hukum, dan ketenagakerjaan."
    }
  ],
  conclusion:
    "Tahun 2026 memperlihatkan dinamika unjuk rasa dalam dua gelombang peningkatan utama, yaitu Mei–Juni dan September–Oktober, dengan karakteristik isu yang berbeda. Gelombang pertama lebih banyak diwarnai tuntutan ekonomi, ketenagakerjaan, kesejahteraan, dan evaluasi kebijakan pemerintah, sedangkan gelombang kedua menunjukkan penguatan isu agraria, penegakan hukum, politik, dan demokrasi. Memasuki November, jumlah kejadian mulai menurun, tetapi isu politik, lingkungan hidup, dan hukum masih cukup menonjol. Secara keseluruhan, dinamika unjuk rasa sepanjang 2026 dipengaruhi akumulasi persoalan ekonomi, sosial, politik, dan lingkungan yang berkembang mengikuti momentum kebijakan serta permasalahan sektoral.",
  monitoringDirections: [
    "Momentum kebijakan strategis",
    "Tuntutan ketenagakerjaan",
    "Konflik agraria",
    "Isu lingkungan",
    "Konsolidasi mahasiswa dan masyarakat sipil"
  ]
} as const;

/**
 * Computes the dynamic peak month and distinct event count within a wave's month range.
 * Never invents a peak or falls back to historical PDF numbers when period data is absent.
 */
export function computeWavePeak(
  series: TwelveMonthPoint[],
  targetMonths: readonly number[]
): WavePeakResult {
  const candidates = series.filter((p) => targetMonths.includes(p.monthNumber));
  const maxEvents = Math.max(0, ...candidates.map((c) => c.distinctEvents));

  if (maxEvents <= 0) {
    return {
      available: false,
      peakMonths: [],
      peakLabel: "Data periode belum tersedia",
      eventCount: null,
      isTie: false
    };
  }

  const tied = candidates.filter((c) => c.distinctEvents === maxEvents);
  const peakMonths = tied.map((t) => t.fullLabel);
  const isTie = peakMonths.length > 1;
  const peakLabel = isTie ? `${peakMonths.join(" & ")} (seri)` : peakMonths[0];

  return {
    available: true,
    peakMonths,
    peakLabel,
    eventCount: maxEvents,
    isTie
  };
}

export function mapAnalyticsApiError(status: number, serverMessage?: string): string {
  if (status === 401) {
    return "Sesi otentikasi telah berakhir. Silakan login kembali.";
  }
  if (status === 403) {
    return serverMessage || "Akses ditolak: Anda tidak memiliki izin untuk operasi ini.";
  }
  if (status === 409) {
    return serverMessage || "Konflik publikasi: dataset staging ini sudah pernah dipublikasikan.";
  }
  if (status === 410) {
    return serverMessage || "Staging kedaluwarsa (>24 jam). Silakan unggah dan validasi ulang.";
  }
  if (status >= 500) {
    return serverMessage || "Terjadi kesalahan server saat memproses data analytics.";
  }
  return serverMessage || "Permintaan gagal diproses.";
}

