"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Upload,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  X,
  Loader2,
  ShieldCheck,
  Trash2
} from "lucide-react";
import {
  formatShortHash,
  mapAnalyticsApiError,
  type AnalyticsValidateResponse
} from "@/lib/analytics-ui";

interface AnalyticsImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPublished: () => Promise<void> | void;
}

interface StagingListItem {
  id: string;
  dataset_type: "alliance" | "issue";
  file_name: string;
  file_size_bytes: number;
  row_count: number;
  unique_id_unras_count: number;
  status: string;
  created_at: string;
}

export function AnalyticsImportModal({
  isOpen,
  onClose,
  onPublished
}: AnalyticsImportModalProps) {
  const [allianceFile, setAllianceFile] = useState<File | null>(null);
  const [issueFile, setIssueFile] = useState<File | null>(null);
  const [validating, setValidating] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [deletingStaging, setDeletingStaging] = useState(false);
  const [confirmDeleteStaging, setConfirmDeleteStaging] = useState(false);
  const [stagingItems, setStagingItems] = useState<StagingListItem[]>([]);
  const [loadingStagingList, setLoadingStagingList] = useState(false);
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);
  const [validation, setValidation] = useState<AnalyticsValidateResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const allianceInputRef = useRef<HTMLInputElement | null>(null);
  const issueInputRef = useRef<HTMLInputElement | null>(null);

  const fetchStagingList = useCallback(async () => {
    setLoadingStagingList(true);
    try {
      const res = await fetch("/api/analytics/import/staging", {
        credentials: "same-origin",
        cache: "no-store"
      });
      if (!res.ok) return;
      const json = await res.json().catch(() => ({}));
      setStagingItems(json.data?.staging ?? []);
    } catch {
      // ignore non-critical staging list refresh error
    } finally {
      setLoadingStagingList(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      fetchStagingList();
    }
  }, [isOpen, fetchStagingList]);

  if (!isOpen) return null;

  function resetModalState() {
    setAllianceFile(null);
    setIssueFile(null);
    if (allianceInputRef.current) allianceInputRef.current.value = "";
    if (issueInputRef.current) issueInputRef.current.value = "";
    setValidation(null);
    setErrorMsg(null);
    setSuccessMsg(null);
    setValidating(false);
    setPublishing(false);
    setDeletingStaging(false);
    setConfirmDeleteStaging(false);
    setDeletingItemId(null);
  }

  function handleRemoveSelectedFile(target: "alliance" | "issue") {
    if (validating || publishing || deletingStaging) return;
    if (target === "alliance") {
      setAllianceFile(null);
      if (allianceInputRef.current) allianceInputRef.current.value = "";
    } else {
      setIssueFile(null);
      if (issueInputRef.current) issueInputRef.current.value = "";
    }
    setValidation(null);
    setErrorMsg(null);
    setSuccessMsg(null);
    setConfirmDeleteStaging(false);
  }

  function handleClose() {
    if (validating || publishing || deletingStaging || deletingItemId) return;
    resetModalState();
    onClose();
  }

  async function handleDeleteStagingItem(id: string) {
    if (deletingItemId || publishing || validating) return;
    setDeletingItemId(id);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/analytics/import/staging/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "same-origin"
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(mapAnalyticsApiError(res.status, json.error));
        return;
      }
      if (
        validation?.alliance_import_id === id ||
        validation?.issue_import_id === id
      ) {
        setValidation(null);
        setConfirmDeleteStaging(false);
      }
      setSuccessMsg("Data staging berhasil dihapus.");
      await fetchStagingList();
    } catch {
      setErrorMsg("Gagal menghapus data staging.");
    } finally {
      setDeletingItemId(null);
    }
  }

  async function handleDeleteStaging() {
    if (
      deletingStaging ||
      publishing ||
      validating ||
      !validation?.staged ||
      !validation.alliance_import_id
    ) {
      return;
    }

    setDeletingStaging(true);
    setErrorMsg(null);
    try {
      const qs = validation.issue_import_id
        ? `?pair_id=${encodeURIComponent(validation.issue_import_id)}`
        : "";
      const res = await fetch(
        `/api/analytics/import/staging/${encodeURIComponent(validation.alliance_import_id)}${qs}`,
        {
          method: "DELETE",
          credentials: "same-origin"
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(mapAnalyticsApiError(res.status, json.error));
        return;
      }

      setValidation(null);
      setConfirmDeleteStaging(false);
      setSuccessMsg("Dataset staging berhasil dihapus.");
      await fetchStagingList();
    } catch {
      setErrorMsg("Gagal menghapus dataset staging.");
    } finally {
      setDeletingStaging(false);
    }
  }

  async function handleValidate(e: React.FormEvent) {
    e.preventDefault();
    if (validating || publishing) return;

    setErrorMsg(null);
    setSuccessMsg(null);

    if (!allianceFile || !issueFile) {
      setErrorMsg("Unggah kedua file CSV: aliansi.csv dan isu.csv.");
      return;
    }

    setValidating(true);
    try {
      const formData = new FormData();
      formData.append("aliansi", allianceFile);
      formData.append("isu", issueFile);

      const res = await fetch("/api/analytics/import/validate", {
        method: "POST",
        credentials: "same-origin",
        body: formData
      });
      const json = (await res.json().catch(() => ({}))) as AnalyticsValidateResponse;

      if (!res.ok) {
        setValidation(json.blocking_errors ? json : null);
        setErrorMsg(mapAnalyticsApiError(res.status, json.error));
        return;
      }

      setValidation(json);
      await fetchStagingList();
    } catch {
      setErrorMsg("Gagal menghubungi server saat memvalidasi file CSV.");
    } finally {
      setValidating(false);
    }
  }

  async function handlePublish() {
    if (
      publishing ||
      validating ||
      !validation?.staged ||
      !validation.alliance_import_id ||
      !validation.issue_import_id ||
      validation.blocking_errors.length > 0
    ) {
      return;
    }

    setPublishing(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/analytics/import/publish", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          alliance_import_id: validation.alliance_import_id,
          issue_import_id: validation.issue_import_id
        })
      });
      const json = await res.json().catch(() => ({}));

      if (!res.ok) {
        setErrorMsg(mapAnalyticsApiError(res.status, json.error));
        return;
      }

      setSuccessMsg(
        `Publikasi v${json.data?.version_number ?? ""} berhasil diaktifkan.`
      );
      await onPublished();
      setTimeout(() => {
        resetModalState();
        onClose();
      }, 800);
    } catch {
      setErrorMsg("Gagal mempublikasikan dataset analytics.");
    } finally {
      setPublishing(false);
    }
  }

  const canPublish =
    Boolean(validation?.staged) &&
    Boolean(validation?.alliance_import_id) &&
    Boolean(validation?.issue_import_id) &&
    (validation?.blocking_errors?.length ?? 1) === 0 &&
    !publishing &&
    !validating &&
    !successMsg;

  return (
    <div
      className="fixed inset-0 z-[700] bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="analytics-import-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl text-slate-100">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <Upload className="w-5 h-5 text-sky-400" />
            <div>
              <h2 id="analytics-import-modal-title" className="text-base font-bold text-white">
                Import Dataset CSV Analytics
              </h2>
              <p className="text-xs text-slate-400">
                Validasi &amp; staging terpisah sebelum publikasi versi aktif.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={validating || publishing}
            aria-label="Tutup Modal Import"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3.5 py-3 text-sm text-rose-200"
            >
              <XCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="flex items-center gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-950/50 px-3.5 py-3 text-sm text-emerald-200">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>{successMsg}</span>
            </div>
          )}

          <form onSubmit={handleValidate} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-700/80 bg-slate-950/70 p-4 hover:border-sky-500/50 transition-colors">
                <label className="block cursor-pointer">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2">
                    <FileSpreadsheet className="w-4 h-4 text-sky-400" />
                    <span>1. Aliansi (06 (3).csv)</span>
                  </div>
                  <input
                    ref={allianceInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    disabled={validating || publishing}
                    onChange={(e) => {
                      setAllianceFile(e.target.files?.[0] ?? null);
                      setValidation(null);
                      setErrorMsg(null);
                      setSuccessMsg(null);
                    }}
                    className="block w-full text-xs text-slate-400 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-800 file:text-slate-200 hover:file:bg-slate-700"
                  />
                </label>
                {allianceFile && (
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1.5">
                    <p className="text-[11px] font-mono text-sky-300 truncate">
                      {allianceFile.name} ({Math.round(allianceFile.size / 1024)} KB)
                    </p>
                    <button
                      type="button"
                      data-testid="remove-alliance-file"
                      onClick={() => handleRemoveSelectedFile("alliance")}
                      disabled={validating || publishing || deletingStaging}
                      className="shrink-0 rounded border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-2 py-0.5 text-[11px] font-semibold text-rose-300 disabled:opacity-40"
                    >
                      Hapus
                    </button>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-slate-700/80 bg-slate-950/70 p-4 hover:border-sky-500/50 transition-colors">
                <label className="block cursor-pointer">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2">
                    <FileSpreadsheet className="w-4 h-4 text-sky-400" />
                    <span>2. Isu (06 (2).csv)</span>
                  </div>
                  <input
                    ref={issueInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    disabled={validating || publishing}
                    onChange={(e) => {
                      setIssueFile(e.target.files?.[0] ?? null);
                      setValidation(null);
                      setErrorMsg(null);
                      setSuccessMsg(null);
                    }}
                    className="block w-full text-xs text-slate-400 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-800 file:text-slate-200 hover:file:bg-slate-700"
                  />
                </label>
                {issueFile && (
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1.5">
                    <p className="text-[11px] font-mono text-sky-300 truncate">
                      {issueFile.name} ({Math.round(issueFile.size / 1024)} KB)
                    </p>
                    <button
                      type="button"
                      data-testid="remove-issue-file"
                      onClick={() => handleRemoveSelectedFile("issue")}
                      disabled={validating || publishing || deletingStaging}
                      className="shrink-0 rounded border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-2 py-0.5 text-[11px] font-semibold text-rose-300 disabled:opacity-40"
                    >
                      Hapus
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="submit"
                disabled={!allianceFile || !issueFile || validating || publishing}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {validating ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Memvalidasi &amp; Staging...
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
                    Validasi Kedua CSV
                  </>
                )}
              </button>
            </div>
          </form>

          {validation && (
            <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Hasil Validasi Dataset
                </span>
                {validation.expires_at && (
                  <span className="text-[11px] font-mono text-slate-400">
                    Staging kedaluwarsa:{" "}
                    {new Date(validation.expires_at).toLocaleString("id-ID")}
                  </span>
                )}
              </div>

              {validation.alliance_summary && validation.issue_summary && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3 space-y-1">
                    <p className="font-semibold text-sky-300 truncate">
                      Aliansi: {validation.alliance_summary.file_name}
                    </p>
                    <p className="text-slate-300">
                      Baris: <strong className="font-mono">{validation.alliance_summary.row_count}</strong> | ID Unras Unik:{" "}
                      <strong className="font-mono">{validation.alliance_summary.unique_id_unras_count}</strong>
                    </p>
                    <p className="text-slate-300">
                      ISO Valid:{" "}
                      <strong className="font-mono text-emerald-300">
                        {validation.alliance_summary.row_count -
                          (validation.alliance_summary.invalid_dates?.length ?? 0)}
                      </strong>
                      {typeof validation.alliance_summary.category_populated_count === "number" && (
                        <>
                          {" "}| Kategori Terisi:{" "}
                          <strong className="font-mono">
                            {validation.alliance_summary.category_populated_count}
                          </strong>
                        </>
                      )}
                    </p>
                    {typeof validation.alliance_summary.eligible_status_count === "number" && (
                      <p className="text-slate-300">
                        Status Memenuhi Syarat:{" "}
                        <strong className="font-mono text-emerald-300">
                          {validation.alliance_summary.eligible_status_count}
                        </strong>{" "}
                        | Dikecualikan:{" "}
                        <strong className="font-mono text-amber-300">
                          {validation.alliance_summary.row_count -
                            validation.alliance_summary.eligible_status_count}
                        </strong>
                      </p>
                    )}
                    <p className="text-slate-400 font-mono text-[11px]">
                      {validation.alliance_summary.encoding_detected} ({validation.alliance_summary.delimiter_detected}) · SHA-256: {formatShortHash(validation.alliance_summary.file_sha256)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3 space-y-1">
                    <p className="font-semibold text-sky-300 truncate">
                      Isu: {validation.issue_summary.file_name}
                    </p>
                    <p className="text-slate-300">
                      Baris: <strong className="font-mono">{validation.issue_summary.row_count}</strong> | ID Unras Unik:{" "}
                      <strong className="font-mono">{validation.issue_summary.unique_id_unras_count}</strong>
                    </p>
                    <p className="text-slate-300">
                      ISO Valid:{" "}
                      <strong className="font-mono text-emerald-300">
                        {validation.issue_summary.row_count -
                          (validation.issue_summary.invalid_dates?.length ?? 0)}
                      </strong>
                      {typeof validation.issue_summary.category_populated_count === "number" && (
                        <>
                          {" "}| Kategori Terisi:{" "}
                          <strong className="font-mono">
                            {validation.issue_summary.category_populated_count}
                          </strong>
                        </>
                      )}
                    </p>
                    {typeof validation.issue_summary.eligible_status_count === "number" && (
                      <p className="text-slate-300">
                        Status Memenuhi Syarat:{" "}
                        <strong className="font-mono text-emerald-300">
                          {validation.issue_summary.eligible_status_count}
                        </strong>{" "}
                        | Dikecualikan:{" "}
                        <strong className="font-mono text-amber-300">
                          {validation.issue_summary.row_count -
                            validation.issue_summary.eligible_status_count}
                        </strong>
                      </p>
                    )}
                    <p className="text-slate-400 font-mono text-[11px]">
                      {validation.issue_summary.encoding_detected} ({validation.issue_summary.delimiter_detected}) · SHA-256: {formatShortHash(validation.issue_summary.file_sha256)}
                    </p>
                  </div>
                </div>
              )}

              {validation.relationship && (
                <div className="rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs text-slate-300 flex flex-wrap gap-4">
                  <span>ID Cocok: <strong className="text-emerald-300 font-mono">{validation.relationship.matched_ids}</strong></span>
                  <span>Hanya di Aliansi: <strong className="text-amber-300 font-mono">{validation.relationship.unmatched_in_alliance.length}</strong></span>
                  <span>Hanya di Isu: <strong className="text-amber-300 font-mono">{validation.relationship.unmatched_in_issue.length}</strong></span>
                </div>
              )}

              {validation.blocking_errors.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-rose-400 flex items-center gap-1.5">
                    <XCircle className="w-3.5 h-3.5" />
                    Blocking Errors ({validation.blocking_errors.length})
                  </p>
                  <ul className="max-h-32 overflow-y-auto space-y-1 text-xs text-rose-200">
                    {validation.blocking_errors.slice(0, 20).map((err, i) => (
                      <li key={i} className="rounded bg-rose-950/40 px-2.5 py-1.5 border border-rose-500/30">
                        [{err.dataset}] {err.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {validation.warnings.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Peringatan Kualitas Data ({validation.warnings.length})
                  </p>
                  <ul className="max-h-32 overflow-y-auto space-y-1 text-xs text-amber-100">
                    {validation.warnings.slice(0, 20).map((w, i) => (
                      <li key={i} className="rounded bg-amber-950/30 px-2.5 py-1.5 border border-amber-500/25">
                        [{w.dataset}] {w.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {(loadingStagingList || stagingItems.length > 0) && (
            <div
              data-testid="analytics-staging-list"
              className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Staging Belum Dipublikasikan ({stagingItems.length})
                </span>
                {loadingStagingList && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />
                )}
              </div>
              {stagingItems.length > 0 && (
                <div className="max-h-40 overflow-y-auto space-y-1.5">
                  {stagingItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-slate-200 truncate">
                          [{item.dataset_type === "alliance" ? "Aliansi" : "Isu"}] {item.file_name}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {new Date(item.created_at).toLocaleString("id-ID")} · Status:{" "}
                          <span className="font-mono text-amber-300">{item.status}</span> ·{" "}
                          {item.row_count} baris
                        </p>
                      </div>
                      <button
                        type="button"
                        data-testid={`delete-staging-item-${item.id}`}
                        onClick={() => handleDeleteStagingItem(item.id)}
                        disabled={deletingItemId === item.id || publishing || validating}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-300 disabled:opacity-50"
                      >
                        {deletingItemId === item.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Trash2 className="w-3 h-3" />
                        )}
                        Hapus
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
            <div>
              {validation?.staged && validation.alliance_import_id && !successMsg && (
                confirmDeleteStaging ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-rose-300">Hapus staging ini?</span>
                    <button
                      type="button"
                      data-testid="analytics-confirm-delete-staging"
                      onClick={handleDeleteStaging}
                      disabled={deletingStaging || publishing}
                      className="inline-flex items-center gap-1 rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {deletingStaging && <Loader2 className="w-3 h-3 animate-spin" />}
                      Ya, Hapus
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteStaging(false)}
                      disabled={deletingStaging}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300"
                    >
                      Batal
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="analytics-delete-staging"
                    onClick={() => setConfirmDeleteStaging(true)}
                    disabled={validating || publishing || deletingStaging}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-300 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Hapus Staging
                  </button>
                )
              )}
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleClose}
                disabled={validating || publishing || deletingStaging}
                className="rounded-lg border border-slate-700 bg-slate-800/70 hover:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-300 disabled:opacity-50"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={handlePublish}
                disabled={!canPublish || deletingStaging}
                className="inline-flex items-center gap-2 rounded-lg bg-sky-600 hover:bg-sky-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {publishing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Mempublikasikan...
                  </>
                ) : (
                  "Publikasikan Versi Baru"
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

