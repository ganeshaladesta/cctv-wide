"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Upload
} from "lucide-react";
import type { UserRole } from "@/lib/types/protests";
import {
  EMPTY_ANALYTICS_FILTERS,
  canImportAnalytics,
  canRollbackAnalytics,
  formatShortHash,
  mapAnalyticsApiError,
  type AnalyticsInfographicsData,
  type AnalyticsPublicationHistoryItem
} from "@/lib/analytics-ui";
import { AnalyticsImportModal } from "@/components/analytics/analytics-import-modal";
import {
  AnalyticsApiError,
  fetchAuthMeWithCache,
  fetchInfographicsWithCache,
  fetchPublicationsWithCache,
  getAuthMeCacheState,
  getInfographicsCacheState,
  getPublicationsCacheState,
  invalidateAnalyticsDataCache
} from "@/lib/analytics-cache";

export function AnalyticsManagement() {
  const router = useRouter();
  const initialAuthMe = getAuthMeCacheState();
  const initialInfographics = getInfographicsCacheState(EMPTY_ANALYTICS_FILTERS);
  const initialPublications = getPublicationsCacheState(1, 20);

  const [userRole, setUserRole] = useState<UserRole | null>(
    initialAuthMe.data?.role ?? null
  );
  const [roleResolved, setRoleResolved] = useState(
    Boolean(initialAuthMe.status === "fresh" && initialAuthMe.data)
  );
  const [infographicsData, setInfographicsData] =
    useState<AnalyticsInfographicsData | null>(initialInfographics.data);
  const [publications, setPublications] = useState<
    AnalyticsPublicationHistoryItem[]
  >(initialPublications.data ?? []);
  const [loadingInfographics, setLoadingInfographics] = useState(
    initialInfographics.status === "miss"
  );
  const [loadingHistory, setLoadingHistory] = useState(
    initialPublications.status === "miss"
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [rollbackTarget, setRollbackTarget] =
    useState<AnalyticsPublicationHistoryItem | null>(null);
  const [rollingBack, setRollingBack] = useState(false);

  const infoAbortRef = useRef<AbortController | null>(null);
  const pubAbortRef = useRef<AbortController | null>(null);
  const authAbortRef = useRef<AbortController | null>(null);

  const loadRole = useCallback(async () => {
    const cached = getAuthMeCacheState();
    if (cached.status === "fresh" && cached.data) {
      setUserRole(cached.data.role ?? null);
      setRoleResolved(true);
      return cached.data.role ?? null;
    }

    authAbortRef.current?.abort();
    const controller = new AbortController();
    authAbortRef.current = controller;
    try {
      const user = await fetchAuthMeWithCache({
        forceRefresh: cached.status === "stale",
        signal: controller.signal
      });
      if (!controller.signal.aborted) {
        setUserRole(user.role ?? null);
        setRoleResolved(true);
      }
      return user.role ?? null;
    } catch {
      if (!controller.signal.aborted) {
        setRoleResolved(true);
      }
      return null;
    }
  }, []);

  const loadInfographics = useCallback(async (forceRefresh = false) => {
    infoAbortRef.current?.abort();
    const controller = new AbortController();
    infoAbortRef.current = controller;

    const cached = forceRefresh
      ? null
      : getInfographicsCacheState(EMPTY_ANALYTICS_FILTERS);
    if (cached && cached.status === "fresh" && cached.data) {
      setInfographicsData(cached.data);
      setLoadingInfographics(false);
      return;
    }

    const staleData = cached?.status === "stale" ? cached.data : null;
    if (staleData) {
      setInfographicsData(staleData);
      setLoadingInfographics(false);
    } else {
      setLoadingInfographics(true);
    }

    try {
      const data = await fetchInfographicsWithCache({
        filters: EMPTY_ANALYTICS_FILTERS,
        forceRefresh: forceRefresh || Boolean(staleData),
        signal: controller.signal
      });
      if (!controller.signal.aborted) {
        setInfographicsData(data);
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (!controller.signal.aborted) {
        setErrorMsg(
          err instanceof AnalyticsApiError
            ? err.message
            : "Gagal memuat indikator kualitas data."
        );
      }
    } finally {
      if (infoAbortRef.current === controller) {
        setLoadingInfographics(false);
      }
    }
  }, []);

  const loadPublications = useCallback(async (forceRefresh = false) => {
    pubAbortRef.current?.abort();
    const controller = new AbortController();
    pubAbortRef.current = controller;

    const cached = forceRefresh ? null : getPublicationsCacheState(1, 20);
    if (cached && cached.status === "fresh" && cached.data) {
      setPublications(cached.data);
      setLoadingHistory(false);
      return;
    }

    const staleList = cached?.status === "stale" ? cached.data : null;
    if (staleList) {
      setPublications(staleList);
      setLoadingHistory(false);
    } else {
      setLoadingHistory(true);
    }

    try {
      const list = await fetchPublicationsWithCache({
        page: 1,
        limit: 20,
        forceRefresh: forceRefresh || Boolean(staleList),
        signal: controller.signal
      });
      if (!controller.signal.aborted) {
        setPublications(list);
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (!controller.signal.aborted) {
        setErrorMsg((prev) =>
          prev ||
          (err instanceof AnalyticsApiError
            ? err.message
            : "Gagal memuat riwayat publikasi.")
        );
      }
    } finally {
      if (pubAbortRef.current === controller) {
        setLoadingHistory(false);
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const role = await loadRole();
      if (!active) return;
      if (role && !canImportAnalytics(role)) {
        router.replace("/access-denied");
        return;
      }
      if (role && canImportAnalytics(role)) {
        loadInfographics(false);
        loadPublications(false);
      }
    })();

    return () => {
      active = false;
      infoAbortRef.current?.abort();
      pubAbortRef.current?.abort();
      authAbortRef.current?.abort();
    };
  }, [loadRole, loadInfographics, loadPublications, router]);

  const refreshAll = useCallback(async () => {
    invalidateAnalyticsDataCache();
    setErrorMsg(null);
    await Promise.all([loadInfographics(true), loadPublications(true)]);
  }, [loadInfographics, loadPublications]);

  async function handleCopyHash(hash: string) {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedHash(hash);
      setTimeout(() => setCopiedHash((prev) => (prev === hash ? null : prev)), 1500);
    } catch {}
  }

  async function confirmRollback() {
    if (!rollbackTarget || rollingBack) return;
    setRollingBack(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/analytics/publications/${rollbackTarget.publication_id}/activate`,
        {
          method: "POST",
          credentials: "same-origin"
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(mapAnalyticsApiError(res.status, json.error));
        return;
      }
      setRollbackTarget(null);
      await refreshAll();
    } catch {
      setErrorMsg("Gagal mengaktifkan publikasi sebelumnya.");
    } finally {
      setRollingBack(false);
    }
  }

  if (!roleResolved) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-8 flex items-center justify-center gap-2 text-xs text-slate-300">
        <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
        <span>Memverifikasi otorisasi manajemen dataset...</span>
      </div>
    );
  }

  if (!canImportAnalytics(userRole)) {
    return (
      <div
        data-testid="analytics-manage-denied"
        className="rounded-2xl border border-rose-500/40 bg-rose-950/30 p-8 text-center space-y-3"
      >
        <ShieldAlert className="w-8 h-8 text-rose-400 mx-auto" />
        <h1 className="text-base font-bold text-white">Akses Ditolak</h1>
        <p className="text-xs text-slate-300 max-w-md mx-auto">
          Halaman Manajemen Dataset Analytics hanya dapat diakses oleh Admin atau Operator.
        </p>
        <Link
          href="/analytics"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Kembali ke Dashboard Eksekutif
        </Link>
      </div>
    );
  }

  const pub = infographicsData?.publication ?? null;
  const g = infographicsData?.infographics ?? null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400 shrink-0">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-sky-400">
              ADMINISTRATION &amp; DATA QUALITY
            </p>
            <div className="flex flex-wrap items-center gap-2 mt-0.5">
              <h1 className="text-lg font-bold text-white">
                Manajemen Dataset Analytics UNRAS
              </h1>
              {pub && (
                <span className="rounded-full bg-emerald-500/15 border border-emerald-500/35 px-2.5 py-0.5 text-[11px] font-mono font-semibold text-emerald-300">
                  Versi Aktif v{pub.version_number}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              Unggah CSV, validasi ISO &amp; status eligibility, kelola staging, riwayat publikasi, dan rollback.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/analytics"
            data-testid="analytics-back-executive"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Dashboard Eksekutif</span>
          </Link>

          <button
            type="button"
            onClick={refreshAll}
            disabled={loadingInfographics || loadingHistory}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loadingInfographics || loadingHistory ? "animate-spin" : ""}`}
            />
            <span>Muat Ulang</span>
          </button>

          <button
            type="button"
            onClick={() => setImportOpen(true)}
            data-testid="analytics-open-import"
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-semibold text-white"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import Dataset</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-3 text-sm text-rose-200"
        >
          <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Data Quality & Status Eligibility Diagnostics */}
      {g && (
        <div
          data-testid="analytics-data-quality-panel"
          className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-bold text-white">
              Indikator Kualitas Data &amp; Filter Status
            </h2>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <p className="text-slate-400">Record Sumber</p>
              <p className="mt-1 text-lg font-mono font-bold text-white">
                {g.data_quality.total_source_records ??
                  g.totals.total_alliance_rows + g.totals.total_issue_details}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <p className="text-slate-400">Record Memenuhi Syarat</p>
              <p className="mt-1 text-lg font-mono font-bold text-emerald-300">
                {g.data_quality.eligible_records ??
                  g.totals.total_alliance_rows + g.totals.total_issue_details}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <p className="text-slate-400">Record Dikecualikan</p>
              <p className="mt-1 text-lg font-mono font-bold text-rose-300">
                {g.data_quality.excluded_records ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <p className="text-slate-400">Event Dikecualikan</p>
              <p className="mt-1 text-lg font-mono font-bold text-amber-300">
                {g.data_quality.excluded_distinct_event_ids ?? 0}
              </p>
            </div>
          </div>

          {g.data_quality.excluded_by_status &&
            Object.keys(g.data_quality.excluded_by_status).length > 0 && (
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
                <p className="font-semibold text-slate-300 mb-1.5">
                  Record Aliansi Dikecualikan per Status:
                </p>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(g.data_quality.excluded_by_status).map(
                    ([st, count]) => (
                      <span
                        key={st}
                        className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-rose-200"
                      >
                        {st}: {count}
                      </span>
                    )
                  )}
                </div>
              </div>
            )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <p className="text-slate-400">ID Unik Aliansi</p>
              <p className="mt-1 text-lg font-mono font-bold text-white">
                {g.totals.distinct_alliance_events}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <p className="text-slate-400">ID Unik Isu</p>
              <p className="mt-1 text-lg font-mono font-bold text-white">
                {g.totals.distinct_issue_events}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <p className="text-slate-400">Hanya di Aliansi</p>
              <p className="mt-1 text-lg font-mono font-bold text-amber-300">
                {g.data_quality.unmatched_in_alliance_count}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <p className="text-slate-400">Hanya di Isu</p>
              <p className="mt-1 text-lg font-mono font-bold text-amber-300">
                {g.data_quality.unmatched_in_issue_count}
              </p>
            </div>
          </div>

          {(g.data_quality.unmatched_in_alliance.length > 0 ||
            g.data_quality.unmatched_in_issue.length > 0) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-amber-500/25 bg-amber-950/20 p-3">
                <p className="font-semibold text-amber-300 mb-1">
                  ID UNRAS hanya di aliansi.csv:
                </p>
                <p className="font-mono text-slate-300 break-all">
                  {g.data_quality.unmatched_in_alliance.join(", ") || "—"}
                </p>
              </div>
              <div className="rounded-lg border border-amber-500/25 bg-amber-950/20 p-3">
                <p className="font-semibold text-amber-300 mb-1">
                  ID UNRAS hanya di isu.csv:
                </p>
                <p className="font-mono text-slate-300 break-all">
                  {g.data_quality.unmatched_in_issue.join(", ") || "—"}
                </p>
              </div>
            </div>
          )}

          {g.data_quality.warnings.length > 0 && (
            <div className="max-h-36 overflow-y-auto space-y-1 text-xs">
              {g.data_quality.warnings.slice(0, 20).map((w, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-slate-300"
                >
                  <span className="font-mono text-amber-300">[{w.code}]</span>{" "}
                  {w.message}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Publication History */}
      <div
        data-testid="analytics-publication-history"
        className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 space-y-4"
      >
        <div>
          <h2 className="text-sm font-bold text-white">
            Riwayat Publikasi Analytics
          </h2>
          <p className="text-xs text-slate-400">
            Seluruh versi terpublikasi beserta hash SHA-256 sumber CSV.
          </p>
        </div>

        {loadingHistory ? (
          <div className="h-24 rounded-xl bg-slate-800/40 animate-pulse" />
        ) : publications.length === 0 ? (
          <p className="text-xs text-slate-500">Belum ada riwayat publikasi.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 uppercase tracking-wider text-[11px]">
                  <th className="py-2.5 pr-4">Versi</th>
                  <th className="py-2.5 pr-4">Waktu Publikasi</th>
                  <th className="py-2.5 pr-4">Publisher</th>
                  <th className="py-2.5 pr-4">Periode</th>
                  <th className="py-2.5 pr-4">Jumlah Record</th>
                  <th className="py-2.5 pr-4">Hash File (SHA-256)</th>
                  <th className="py-2.5 pr-4">Status</th>
                  {canRollbackAnalytics(userRole) && (
                    <th className="py-2.5 text-right">Aksi</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-slate-200">
                {publications.map((item) => (
                  <tr key={item.publication_id}>
                    <td className="py-3 pr-4 font-mono font-bold text-white">
                      v{item.version_number}
                    </td>
                    <td className="py-3 pr-4 font-mono text-slate-300">
                      {new Date(item.published_at).toLocaleString("id-ID")}
                    </td>
                    <td className="py-3 pr-4">{item.published_by.name}</td>
                    <td className="py-3 pr-4 font-mono text-slate-300">
                      {item.dataset_period?.start_date &&
                      item.dataset_period?.end_date
                        ? `${item.dataset_period.start_date} – ${item.dataset_period.end_date}`
                        : "—"}
                    </td>
                    <td className="py-3 pr-4 font-mono">
                      {item.record_counts.total_distinct_events} kejadian ·{" "}
                      {item.record_counts.alliance_rows} aliansi ·{" "}
                      {item.record_counts.issue_details} isu
                    </td>
                    <td className="py-3 pr-4 font-mono text-[11px] space-y-1">
                      {item.file_hashes.alliance_sha256 && (
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-400">A:</span>
                          <span>
                            {formatShortHash(item.file_hashes.alliance_sha256)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyHash(item.file_hashes.alliance_sha256!)
                            }
                            aria-label="Salin hash aliansi"
                            className="text-slate-400 hover:text-sky-300"
                          >
                            {copiedHash === item.file_hashes.alliance_sha256 ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      )}
                      {item.file_hashes.issue_sha256 && (
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-400">I:</span>
                          <span>
                            {formatShortHash(item.file_hashes.issue_sha256)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyHash(item.file_hashes.issue_sha256!)
                            }
                            aria-label="Salin hash isu"
                            className="text-slate-400 hover:text-sky-300"
                          >
                            {copiedHash === item.file_hashes.issue_sha256 ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      {item.is_active ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                          <CheckCircle2 className="w-3 h-3" />
                          Aktif
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] text-slate-400">
                          Arsip
                        </span>
                      )}
                    </td>
                    {canRollbackAnalytics(userRole) && (
                      <td className="py-3 text-right">
                        {!item.is_active && (
                          <button
                            type="button"
                            onClick={() => setRollbackTarget(item)}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-300"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Aktifkan
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Admin/Operator Import Modal */}
      <AnalyticsImportModal
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        onPublished={refreshAll}
      />

      {/* Admin Rollback Confirmation Modal */}
      {rollbackTarget && canRollbackAnalytics(userRole) && (
        <div
          className="fixed inset-0 z-[750] bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-4 text-slate-100 shadow-2xl">
            <h3 className="text-base font-bold text-white">
              Konfirmasi Rollback Publikasi
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              Aktifkan kembali publikasi{" "}
              <strong className="font-mono text-amber-300">
                v{rollbackTarget.version_number}
              </strong>{" "}
              (dipublikasikan oleh {rollbackTarget.published_by.name})? Riwayat publikasi lainnya tetap tersimpan.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRollbackTarget(null)}
                disabled={rollingBack}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs text-slate-300"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={confirmRollback}
                disabled={rollingBack}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {rollingBack && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Ya, Aktifkan Versi Ini
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

