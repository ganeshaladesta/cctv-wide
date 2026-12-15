"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  X,
  MapPin,
  Calendar,
  Clock,
  Users,
  Shield,
  Video,
  FileText,
  AlertTriangle,
  History,
  CheckCircle2,
  Copy,
  Check,
  Send,
  Link as LinkIcon,
  Trash2,
  RefreshCw,
  Edit3,
  Grid,
  AlertCircle,
  Loader2
} from "lucide-react";
import { linkCameraConcurrently, mergeLinkedCamera } from "@/lib/camera-linking";
import {
  ProtestEvent,
  ProtestOperatorReport,
  ProtestStatusHistory,
  ProtestCameraLink,
  ProtestStatus,
  ProtestUrgency,
  ReportType
} from "@/lib/types/protests";
import { Camera } from "@/lib/types";
import dynamic from "next/dynamic";
import { ProtestFormModal } from "./protest-form-modal";
import { UnrasSinglePlayerModal } from "./unras-single-player-modal";
import { UnrasMultiViewModal } from "./unras-multiview-modal";
import {
  getFailedProtestEditDraft,
  isProtestEditInFlight,
  submitProtestEditInBackground,
  validateProtestSummaryInput
} from "@/lib/protest-edit-mutation";
import {
  fetchSyncStatusDeduped,
  isTerminalSyncStatus,
  SYNC_STATUS_POLL_INTERVAL_MS
} from "@/lib/sync-status-poller";
import { usePrefersReducedMotion } from "@/lib/hooks";
import {
  executeGuardedProtestFetch,
  isStaleProtestContext
} from "@/lib/protest-detail-state";
import { ProtestDetailSkeleton } from "./protest-detail-skeleton";

const ProtestLocationPicker = dynamic(
  () => import("./protest-location-picker").then((mod) => mod.ProtestLocationPicker),
  { ssr: false }
);

interface ProtestDetailModalProps {
  protestId: string | null;
  isOpen: boolean;
  onClose: () => void;
  onUpdated?: () => void;
  onSelectCameraToPlay?: (camera: Camera) => void;
  onOpenDedicatedMultiView?: (event: ProtestEvent, cameras: Camera[]) => void;
}

type TabType = "ringkasan" | "laporan" | "status" | "cctv" | "editorial";

export function ProtestDetailModal({
  protestId,
  isOpen,
  onClose,
  onUpdated,
  onSelectCameraToPlay,
  onOpenDedicatedMultiView
}: ProtestDetailModalProps) {
  const [activeTab, setActiveTab] = useState<TabType>("ringkasan");
  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [eventData, setEventData] = useState<ProtestEvent | null>(null);
  const [reports, setReports] = useState<ProtestOperatorReport[]>([]);
  const [statusHistory, setStatusHistory] = useState<ProtestStatusHistory[]>([]);
  const [cameraLinks, setCameraLinks] = useState<ProtestCameraLink[]>([]);
  const [nearbyCameras, setNearbyCameras] = useState<any[]>([]);
  const [linkingCameraIds, setLinkingCameraIds] = useState<Set<string>>(() => new Set());
  const linkingCameraIdsRef = useRef<Set<string>>(new Set());
  const [cameraLinkError, setCameraLinkError] = useState<{ cameraId: string; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Form states for reports
  const [reportContent, setReportContent] = useState("");
  const [reportType, setReportType] = useState<ReportType>("progress");
  const [reportCrowd, setReportCrowd] = useState("");
  const [submittingReport, setSubmittingReport] = useState(false);

  // Form states for status transition
  const [statusReason, setStatusReason] = useState("");
  const [submittingStatus, setSubmittingStatus] = useState(false);

  // Form states for editorial
  const [editorialText, setEditorialText] = useState("");
  const [generatingEditorial, setGeneratingEditorial] = useState(false);
  const [savingEditorial, setSavingEditorial] = useState(false);

  // Form states for edit summary
  const [summaryText, setSummaryText] = useState("");
  const [actualCrowd, setActualCrowd] = useState("");
  const [latInput, setLatInput] = useState("");
  const [lngInput, setLngInput] = useState("");
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [savingSummary, setSavingSummary] = useState(false);

  // Outbound sync job states & optimistic feedback
  interface OutboundSyncInfo {
    status: "none" | "pending" | "processing" | "success" | "failed";
    attempts: number;
    max_attempts: number;
    last_error?: string | null;
    accepted_at?: string | null;
    callback_received_at?: string | null;
    processed_at?: string | null;
    last_outbound_synced_at?: string | null;
    job_id?: string | null;
  }
  const [syncInfo, setSyncInfo] = useState<OutboundSyncInfo | null>(null);
  const [retryingSync, setRetryingSync] = useState(false);
  const [saveToast, setSaveToast] = useState<{
    title: string;
    syncStatusText: string;
    kodeUnras?: string;
    variant?: "success" | "saving" | "warning" | "error";
    onRetry?: () => void;
  } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Modal Navigation Stack for CCTV monitoring (UNRAS Detail -> Camera Selection -> Single Player / Multi-View)
  type UnrasPlayerMode = "none" | "single" | "multiview";
  const [activePlayerMode, setActivePlayerMode] = useState<UnrasPlayerMode>("none");
  const [selectedSingleCamera, setSelectedSingleCamera] = useState<Camera | null>(null);

  const prefersReducedMotion = usePrefersReducedMotion();
  const mountedRef = useRef(true);
  const activeProtestIdRef = useRef<string | null>(isOpen && protestId ? protestId : null);
  activeProtestIdRef.current = isOpen && protestId ? protestId : null;
  const detailSeqRef = useRef(0);
  const detailAbortRef = useRef<AbortController | null>(null);

  const resetProtestScopedState = useCallback((nextLoading: boolean) => {
    setEventData(null);
    setReports([]);
    setStatusHistory([]);
    setCameraLinks([]);
    setNearbyCameras([]);
    setLinkingCameraIds(new Set());
    linkingCameraIdsRef.current.clear();
    setCameraLinkError(null);
    setError(null);
    setCopied(false);
    setReportContent("");
    setReportCrowd("");
    setSubmittingReport(false);
    setStatusReason("");
    setSubmittingStatus(false);
    setEditorialText("");
    setGeneratingEditorial(false);
    setSavingEditorial(false);
    setSummaryText("");
    setActualCrowd("");
    setLatInput("");
    setLngInput("");
    setIsPickerOpen(false);
    setIsEditModalOpen(false);
    setSavingSummary(false);
    setSyncInfo(null);
    setRetryingSync(false);
    setSaveError(null);
    setActivePlayerMode("none");
    setSelectedSingleCamera(null);
    setLoading(nextLoading);
  }, []);

  const fetchDetail = useCallback(async (id: string) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    const reqSeq = ++detailSeqRef.current;

    const isCurrent = () =>
      !isStaleProtestContext({
        mounted: mountedRef.current,
        requestSeq: reqSeq,
        currentSeq: detailSeqRef.current,
        requestProtestId: id,
        currentProtestId: activeProtestIdRef.current,
        aborted: controller.signal.aborted
      });

    await executeGuardedProtestFetch<any>({
      protestId: id,
      requestSeq: reqSeq,
      signal: controller.signal,
      isCurrent,
      fetcher: async (targetId, signal) => {
        const res = await fetch(`/api/protests/${targetId}`, { signal });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || "Gagal memuat detail aksi unjuk rasa.");
        }
        return json.data;
      },
      onStart: () => {
        setLoading(true);
        setError(null);
      },
      onSuccess: (data) => {
        const p: ProtestEvent = data;
        setEventData(p);
        setReports(data.reports || []);
        setStatusHistory(data.status_history || []);
        setCameraLinks(data.camera_links || []);
        setNearbyCameras(data.nearby_recommendations || []);

        setEditorialText(p.editorial_final || p.editorial_draft || "");
        setSummaryText(p.situation_summary || "");
        setActualCrowd(
          p.actual_crowd_size !== null && p.actual_crowd_size !== undefined
            ? String(p.actual_crowd_size)
            : ""
        );
        setLatInput(
          p.validated_lat !== null && p.validated_lat !== undefined
            ? String(p.validated_lat)
            : ""
        );
        setLngInput(
          p.validated_lng !== null && p.validated_lng !== undefined
            ? String(p.validated_lng)
            : ""
        );
      },
      onError: (msg) => {
        setError(msg);
      },
      onFinally: () => {
        setLoading(false);
      }
    });
  }, []);

  const notifyUpdated = () => {
    onUpdated?.();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("scc-protest-updated"));
    }
  };

  /**
   * Called immediately once the SCC backend confirms durable acceptance of the save
   * and outbound queue insertion. Never waits for Power Automate or Excel completion.
   */
  const handleDurableSaveAccepted = (
    updatedProtest?: ProtestEvent | null,
    outboundSync?: {
      status?: string;
      job_id?: string | null;
      attempts?: number;
      queued?: boolean;
      skipped?: boolean;
      reason?: string;
    } | null,
    options?: {
      closeModal?: boolean;
      protestIdFallback?: string;
      kodeUnrasFallback?: string;
    }
  ) => {
    const activeId = updatedProtest?.id || options?.protestIdFallback || protestId;
    const kodeUnras = updatedProtest?.kode_unras || options?.kodeUnrasFallback || eventData?.kode_unras || "";
    const shouldCloseModal = options?.closeModal !== false;
    setSaveError(null);

    const isSyncSkipped =
      outboundSync?.queued === false ||
      outboundSync?.skipped === true ||
      outboundSync?.status === "skipped" ||
      outboundSync?.status === "failed";

    setSyncInfo((prev) => ({
      status: isSyncSkipped
        ? outboundSync?.status === "failed"
          ? "failed"
          : "none"
        : "pending",
      attempts: outboundSync?.attempts ?? 0,
      max_attempts: 5,
      last_error: isSyncSkipped ? outboundSync?.reason || null : null,
      processed_at: null,
      last_outbound_synced_at: prev?.last_outbound_synced_at || null,
      job_id: isSyncSkipped ? null : outboundSync?.job_id || null
    }));

    setSaveToast(
      isSyncSkipped
        ? {
            variant: "warning",
            title: "Status tersimpan, sinkronisasi Excel dilewati",
            syncStatusText:
              outboundSync?.reason ||
              "ID UNRAS (kode_unras) belum tersedia untuk sinkronisasi Excel.",
            kodeUnras
          }
        : {
            variant: "success",
            title: "Perubahan berhasil disimpan",
            syncStatusText: "Menunggu sinkronisasi Excel",
            kodeUnras
          }
    );
    setTimeout(() => setSaveToast(null), isSyncSkipped ? 6500 : 4500);

    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("scc-protest-saved", {
          detail: {
            protestId: activeId,
            kodeUnras,
            protest: updatedProtest || null,
            outbound_sync: isSyncSkipped
              ? {
                  status: outboundSync?.status || "skipped",
                  job_id: null,
                  attempts: 0,
                  queued: false,
                  skipped: true,
                  reason: outboundSync?.reason
                }
              : {
                  status: "pending",
                  job_id: outboundSync?.job_id || null,
                  attempts: outboundSync?.attempts ?? 0
                }
          }
        })
      );
      window.dispatchEvent(new CustomEvent("scc-protest-updated"));
    }

    onUpdated?.();
    if (shouldCloseModal) {
      // Close modal immediately after durable acceptance so operator can edit other records
      setIsEditModalOpen(false);
      onClose();
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    setMounted(true);
    return () => {
      mountedRef.current = false;
      detailAbortRef.current?.abort();
      setMounted(false);
    };
  }, []);

  useEffect(() => {
    if (!isOpen || !protestId) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (activePlayerMode !== "none") {
          e.preventDefault();
          setActivePlayerMode("none");
          setSelectedSingleCamera(null);
          return;
        }
        if (isPickerOpen) {
          e.preventDefault();
          setIsPickerOpen(false);
          return;
        }
        if (isEditModalOpen) {
          e.preventDefault();
          setIsEditModalOpen(false);
          return;
        }
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, protestId, onClose]);

  const syncPollInFlightRef = useRef(false);

  const fetchSyncStatus = useCallback(async (id: string) => {
    if (syncPollInFlightRef.current) return null;
    syncPollInFlightRef.current = true;
    const reqSeq = detailSeqRef.current;
    try {
      const { ok, json } = await fetchSyncStatusDeduped(id);
      if (
        isStaleProtestContext({
          mounted: mountedRef.current,
          requestSeq: reqSeq,
          currentSeq: detailSeqRef.current,
          requestProtestId: id,
          currentProtestId: activeProtestIdRef.current
        })
      ) {
        return null;
      }
      if (ok && json.success && json.data) {
        setSyncInfo(json.data);
        // Update local status_sumber badge ONLY after Excel confirms outbound sync success
        if (json.data.status === "success" && json.data.status_sumber) {
          setEventData((prev) =>
            prev && prev.id === id ? { ...prev, status_sumber: json.data.status_sumber } : prev
          );
        }
        return json.data.status as OutboundSyncInfo["status"];
      }
    } catch {
    } finally {
      syncPollInFlightRef.current = false;
    }
    return null;
  }, []);

  const handleRetrySync = async () => {
    if (!protestId) return;
    setRetryingSync(true);
    setSaveError(null);
    try {
      const res = await fetch(`/api/protests/${protestId}/sync-status`, { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Gagal menjadwalkan ulang sinkronisasi.");
      setSaveToast({
        title: "Sinkronisasi dijadwalkan ulang",
        syncStatusText: "Menunggu sinkronisasi Excel",
        kodeUnras: eventData?.kode_unras
      });
      setTimeout(() => setSaveToast(null), 3500);
      await fetchSyncStatus(protestId);
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("scc-protest-saved", {
            detail: {
              protestId,
              kodeUnras: eventData?.kode_unras,
              protest: eventData,
              outbound_sync: { status: "pending", job_id: json.data?.job_id || null, attempts: 0 }
            }
          })
        );
      }
    } catch (err: any) {
      setSaveError(err.message || "Gagal menjadwalkan ulang sinkronisasi.");
    } finally {
      setRetryingSync(false);
    }
  };

  // Instant reset + guarded fetch on modal open / protestId change / close
  useEffect(() => {
    activeProtestIdRef.current = isOpen && protestId ? protestId : null;
    syncPollInFlightRef.current = false;

    if (!isOpen || !protestId) {
      detailAbortRef.current?.abort();
      detailSeqRef.current += 1;
      resetProtestScopedState(false);
      return;
    }

    setActiveTab("ringkasan");
    resetProtestScopedState(true);
    void fetchDetail(protestId);
    void fetchSyncStatus(protestId);

    return () => {
      detailAbortRef.current?.abort();
    };
  }, [isOpen, protestId, fetchDetail, fetchSyncStatus, resetProtestScopedState]);

  // Poll sync-status ONLY while a job is genuinely pending or processing, and pause when tab is hidden
  const currentSyncStatus = syncInfo?.status;
  useEffect(() => {
    if (!isOpen || !protestId) return;
    if (isTerminalSyncStatus(currentSyncStatus)) return;

    const pollIfVisible = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      void fetchSyncStatus(protestId);
    };

    const interval = setInterval(pollIfVisible, SYNC_STATUS_POLL_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        void fetchSyncStatus(protestId);
      }
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    return () => {
      clearInterval(interval);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    };
  }, [isOpen, protestId, currentSyncStatus, fetchSyncStatus]);

  const toastVariant = saveToast?.variant || "success";
  const floatingToastPortal =
    mounted && typeof document !== "undefined" && saveToast
      ? createPortal(
          <div
            data-testid="unras-save-toast"
            className={`fixed top-5 right-5 z-[110000] px-4 py-3 bg-[#0D121B]/95 backdrop-blur-md text-white text-xs rounded-2xl shadow-2xl flex items-center gap-3 border pointer-events-auto ${
              toastVariant === "error"
                ? "border-red-500/50"
                : toastVariant === "warning"
                ? "border-amber-500/50"
                : toastVariant === "saving"
                ? "border-blue-500/40"
                : "border-emerald-500/40"
            }`}
          >
            <div
              className={`p-1.5 rounded-xl border shrink-0 ${
                toastVariant === "error"
                  ? "bg-red-500/20 text-red-400 border-red-500/30"
                  : toastVariant === "warning"
                  ? "bg-amber-500/20 text-amber-400 border-amber-500/30"
                  : toastVariant === "saving"
                  ? "bg-blue-500/20 text-blue-400 border-blue-500/30"
                  : "bg-emerald-500/20 text-emerald-400 border-emerald-500/30"
              }`}
            >
              {toastVariant === "error" || toastVariant === "warning" ? (
                <AlertCircle className="w-4 h-4" />
              ) : toastVariant === "saving" ? (
                <Clock className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
            </div>
            <div className="space-y-0.5">
              <div
                className={`font-bold flex items-center gap-1.5 ${
                  toastVariant === "error"
                    ? "text-red-300"
                    : toastVariant === "warning"
                    ? "text-amber-300"
                    : toastVariant === "saving"
                    ? "text-blue-300"
                    : "text-emerald-300"
                }`}
              >
                <span>{saveToast.title}</span>
                {saveToast.kodeUnras && (
                  <span className="px-1.5 py-0.2 rounded bg-white/10 text-[10px] font-mono text-white">
                    {saveToast.kodeUnras}
                  </span>
                )}
              </div>
              <div
                className={`text-[11px] flex items-center gap-1 font-medium ${
                  toastVariant === "error"
                    ? "text-red-200/90"
                    : toastVariant === "warning"
                    ? "text-amber-200/90"
                    : toastVariant === "saving"
                    ? "text-blue-200/90"
                    : "text-amber-300"
                }`}
              >
                {toastVariant === "success" && <Clock className="w-3 h-3 animate-pulse" />}
                <span>{saveToast.syncStatusText}</span>
              </div>
              {saveToast.onRetry && (
                <button
                  type="button"
                  data-testid="unras-toast-retry-btn"
                  onClick={saveToast.onRetry}
                  className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/25 hover:bg-rose-500/40 border border-rose-400/40 text-[10px] font-semibold text-rose-100 transition-colors cursor-pointer"
                >
                  Buka Draft &amp; Coba Lagi
                </button>
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  if (!mounted || typeof document === "undefined") return null;
  if (!isOpen || !protestId) return floatingToastPortal;

  // Add Situational Report
  const handleAddReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportContent.trim() || !protestId) return;
    const targetProtestId = protestId;
    const targetSeq = detailSeqRef.current;
    const isCurrent = () =>
      !isStaleProtestContext({
        mounted: mountedRef.current,
        requestSeq: targetSeq,
        currentSeq: detailSeqRef.current,
        requestProtestId: targetProtestId,
        currentProtestId: activeProtestIdRef.current
      });

    setSubmittingReport(true);
    try {
      const res = await fetch(`/api/protests/${targetProtestId}/reports`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          content: reportContent.trim(),
          report_type: reportType,
          crowd_estimate: reportCrowd ? parseInt(reportCrowd, 10) : null
        })
      });
      const json = await res.json();
      if (!isCurrent()) return;
      if (!res.ok) throw new Error(json.error || "Gagal mengirim laporan.");

      setReportContent("");
      setReportCrowd("");
      await fetchDetail(targetProtestId);
      notifyUpdated();
    } catch (err: any) {
      if (isCurrent()) alert(err.message);
    } finally {
      if (isCurrent()) setSubmittingReport(false);
    }
  };

  // Status Change
  const handleTransitionStatus = async (toStatus: ProtestStatus) => {
    if (!protestId) return;
    const targetProtestId = protestId;
    const targetSeq = detailSeqRef.current;
    const isCurrent = () =>
      !isStaleProtestContext({
        mounted: mountedRef.current,
        requestSeq: targetSeq,
        currentSeq: detailSeqRef.current,
        requestProtestId: targetProtestId,
        currentProtestId: activeProtestIdRef.current
      });

    const effectiveReason = statusReason.trim() || `Perubahan status operasional menjadi ${toStatus.toUpperCase()}`;
    setSubmittingStatus(true);
    setSaveError(null);
    try {
      const res = await fetch(`/api/protests/${targetProtestId}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          to_status: toStatus,
          reason: effectiveReason
        })
      });
      const json = await res.json();
      if (!isCurrent()) return;
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Gagal mengubah status.");
      }

      setStatusReason("");
      handleDurableSaveAccepted(json.data, json.outbound_sync);
    } catch (err: any) {
      // Keep modal open and preserve user input when SCC persistence fails
      if (isCurrent()) setSaveError(err.message || "Gagal mengubah status.");
    } finally {
      if (isCurrent()) setSubmittingStatus(false);
    }
  };

  // Link Camera (independent per-camera concurrent requests, guarded by protestId + seq)
  const handleLinkCamera = (cameraId: string) => {
    if (!protestId) return;
    const targetProtestId = protestId;
    const targetSeq = detailSeqRef.current;
    const isCurrent = () =>
      !isStaleProtestContext({
        mounted: mountedRef.current,
        requestSeq: targetSeq,
        currentSeq: detailSeqRef.current,
        requestProtestId: targetProtestId,
        currentProtestId: activeProtestIdRef.current
      });

    setCameraLinkError((prev) => (prev?.cameraId === cameraId ? null : prev));
    void linkCameraConcurrently({
      protestId: targetProtestId,
      cameraId,
      inFlightRef: linkingCameraIdsRef,
      setLinkingCameraIds: (updater) => {
        if (isCurrent()) {
          setLinkingCameraIds(updater);
        }
      },
      requestLink: async (pId, cId) => {
        const res = await fetch(`/api/protests/${pId}/cameras`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ camera_id: cId })
        });
        const json = await res.json();
        if (!res.ok || !json.data) {
          throw new Error(json.error || "Gagal menautkan CCTV.");
        }
        return json.data as ProtestCameraLink;
      },
      onSuccess: (createdLink) => {
        if (!isCurrent()) return;
        setCameraLinks((prev) => mergeLinkedCamera(prev, createdLink));
        setSaveToast({
          title: "Kamera CCTV berhasil ditautkan",
          syncStatusText: createdLink.camera_name || cameraId,
          variant: "success"
        });
        notifyUpdated();
      },
      onError: (failedCameraId, message) => {
        if (!isCurrent()) return;
        setCameraLinkError({ cameraId: failedCameraId, message });
      }
    });
  };

  // Unlink Camera
  const handleUnlinkCamera = async (cameraId: string) => {
    if (!protestId) return;
    const targetProtestId = protestId;
    const targetSeq = detailSeqRef.current;
    const isCurrent = () =>
      !isStaleProtestContext({
        mounted: mountedRef.current,
        requestSeq: targetSeq,
        currentSeq: detailSeqRef.current,
        requestProtestId: targetProtestId,
        currentProtestId: activeProtestIdRef.current
      });

    try {
      const res = await fetch(`/api/protests/${targetProtestId}/cameras?camera_id=${encodeURIComponent(cameraId)}`, {
        method: "DELETE",
        credentials: "same-origin"
      });
      const json = await res.json();
      if (!isCurrent()) return;
      if (!res.ok) throw new Error(json.error || "Gagal mencabut tautan.");

      await fetchDetail(targetProtestId);
      notifyUpdated();
    } catch (err: any) {
      if (isCurrent()) alert(err.message);
    }
  };

  // Play Single Camera within UNRAS navigation stack without unmounting parent modal
  const handlePlayCamera = (cam: Camera) => {
    setSelectedSingleCamera(cam);
    setActivePlayerMode("single");
  };

  // Open Dedicated MultiView Monitoring for this UNRAS event
  const handleOpenMultiView = () => {
    if (!eventData || cameraLinks.length === 0) return;
    setActivePlayerMode("multiview");
  };

  // Generate Editorial Text
  const handleGenerateEditorial = async () => {
    if (!protestId) return;
    const targetProtestId = protestId;
    const targetSeq = detailSeqRef.current;
    const isCurrent = () =>
      !isStaleProtestContext({
        mounted: mountedRef.current,
        requestSeq: targetSeq,
        currentSeq: detailSeqRef.current,
        requestProtestId: targetProtestId,
        currentProtestId: activeProtestIdRef.current
      });

    setGeneratingEditorial(true);
    try {
      const res = await fetch(`/api/protests/${targetProtestId}/editorial`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin"
      });
      const json = await res.json();
      if (!isCurrent()) return;
      if (!res.ok) throw new Error(json.error || "Gagal generate editorial.");

      setEditorialText(json.draft);
      await fetchDetail(targetProtestId);
      notifyUpdated();
    } catch (err: any) {
      if (isCurrent()) alert(err.message);
    } finally {
      if (isCurrent()) setGeneratingEditorial(false);
    }
  };

  // Save Editorial Text
  const handleSaveEditorial = async (isFinal: boolean = false) => {
    if (!protestId) return;
    const targetProtestId = protestId;
    const targetSeq = detailSeqRef.current;
    const isCurrent = () =>
      !isStaleProtestContext({
        mounted: mountedRef.current,
        requestSeq: targetSeq,
        currentSeq: detailSeqRef.current,
        requestProtestId: targetProtestId,
        currentProtestId: activeProtestIdRef.current
      });

    setSavingEditorial(true);
    setSaveError(null);
    try {
      const payload: Record<string, string> = isFinal
        ? { editorial_final: editorialText }
        : { editorial_draft: editorialText };

      const res = await fetch(`/api/protests/${targetProtestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (!isCurrent()) return;
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Gagal menyimpan teks editorial.");
      }

      handleDurableSaveAccepted(json.data, json.outbound_sync);
    } catch (err: any) {
      // Keep modal open and preserve user input when SCC persistence fails
      if (isCurrent()) setSaveError(err.message || "Gagal menyimpan teks editorial.");
    } finally {
      if (isCurrent()) setSavingEditorial(false);
    }
  };

  // Save Summary & Coordinates (non-blocking background save aligned with ProtestFormModal)
  const handleSaveSummary = () => {
    if (!protestId || savingSummary) return;
    if (isProtestEditInFlight(protestId)) {
      setSaveError("Perubahan sedang disimpan di latar belakang. Mohon tunggu sebentar.");
      return;
    }

    const validated = validateProtestSummaryInput({
      situation_summary: summaryText,
      actual_crowd_size: actualCrowd,
      validated_lat: latInput,
      validated_lng: lngInput
    });
    if (!validated.ok) {
      setSaveError(validated.error);
      return;
    }

    const targetProtestId = protestId;
    const targetSeq = detailSeqRef.current;
    const previousEvent = eventData;
    const kodeUnrasFallback = previousEvent?.kode_unras || "";
    const isCurrent = () =>
      !isStaleProtestContext({
        mounted: mountedRef.current,
        requestSeq: targetSeq,
        currentSeq: detailSeqRef.current,
        requestProtestId: targetProtestId,
        currentProtestId: activeProtestIdRef.current
      });

    setSaveError(null);
    const { accepted } = submitProtestEditInBackground({
      protestId: targetProtestId,
      payload: validated.payload,
      optimisticPatch: validated.payload,
      userRole: "operator",
      onOptimistic: () => {
        if (isCurrent()) {
          setEventData((prev) => (prev ? { ...prev, ...validated.payload } : prev));
        }
        setSaveToast({
          variant: "saving",
          title: "Menyimpan perubahan data UNRAS...",
          syncStatusText: "Memproses pembaruan di latar belakang",
          kodeUnras: kodeUnrasFallback
        });
      },
      onSuccess: (updated, outboundSync) => {
        if (isCurrent() && updated) {
          setEventData(updated);
        }
        handleDurableSaveAccepted(updated, outboundSync, {
          closeModal: false,
          protestIdFallback: targetProtestId,
          kodeUnrasFallback
        });
      },
      onError: (errMsg) => {
        if (isCurrent() && previousEvent) {
          setEventData(previousEvent);
        }
        if (isCurrent()) {
          setSaveError(errMsg);
        }
        setSaveToast({
          variant: "error",
          title: "Gagal menyimpan perubahan",
          syncStatusText: errMsg,
          kodeUnras: kodeUnrasFallback
        });
        setTimeout(() => setSaveToast(null), 8000);
      }
    });

    if (!accepted) {
      setSaveError("Perubahan sedang disimpan di latar belakang. Mohon tunggu sebentar.");
      return;
    }

    onClose();
  };

  const copyToClipboard = () => {
    if (!editorialText) return;
    navigator.clipboard.writeText(editorialText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const activeEvent = eventData && eventData.id === protestId ? eventData : null;
  const isDetailLoading = loading || (!error && !activeEvent);

  const modalContent = (
    <div
      className="unras-modal-wrapper"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unras-detail-title"
    >
      {/* Full viewport isolated backdrop */}
      <div
        className="unras-modal-backdrop"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Centered modal container */}
      <div
        className="unras-detail-modal"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          className="relative w-full max-w-4xl bg-[#0D121B] border border-[var(--border-default)] rounded-2xl shadow-2xl overflow-hidden flex flex-col my-auto max-h-[90vh] pointer-events-auto"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Inline Save Error Alert (keeps modal open and preserves operator input) */}
          {saveError && (
            <div className="mx-5 mt-3 p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span className="truncate">{saveError}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {protestId && getFailedProtestEditDraft(protestId) && (
                  <button
                    type="button"
                    data-testid="unras-retry-draft-btn"
                    onClick={() => {
                      setSaveError(null);
                      setIsEditModalOpen(true);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/25 hover:bg-rose-500/40 border border-rose-400/40 text-[11px] font-semibold text-rose-100 transition-colors cursor-pointer"
                  >
                    Buka Draft &amp; Coba Lagi
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSaveError(null)}
                  className="text-rose-400 hover:text-white p-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Modal Top Bar */}
          <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-[var(--border-subtle)] bg-[#111622] flex items-start sm:items-center justify-between gap-3 shrink-0">
            {/* Left Container: Stacked badge row + full-width title/subtitle so title never collapses into a 1-char sliver */}
            <div className="flex flex-col gap-1.5 min-w-0 flex-1 overflow-hidden">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                {activeEvent?.status_sumber && (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider shrink-0 whitespace-nowrap bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                    Sumber Excel: {activeEvent.status_sumber}
                  </span>
                )}
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider shrink-0 whitespace-nowrap ${
                    activeEvent?.status === "ongoing"
                      ? "bg-red-500/20 text-red-400 border border-red-500/40 animate-pulse"
                      : activeEvent?.status === "scheduled"
                      ? "bg-amber-500/20 text-amber-400 border border-amber-500/40"
                      : activeEvent?.status === "monitoring"
                      ? "bg-purple-500/20 text-purple-400 border border-purple-500/40"
                      : activeEvent?.status === "completed"
                      ? "bg-emerald-600/30 text-emerald-300 border border-emerald-500/50"
                      : "bg-slate-500/20 text-slate-300 border border-slate-500/40"
                  }`}
                >
                  Operator: {activeEvent?.status || "Memuat..."}
                </span>

                {/* Outbound Sync Status Badge */}
                {activeEvent && syncInfo?.status === "pending" && (
                  <span
                    className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/40 inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                    title="Antrean pengiriman ke Excel Table3"
                  >
                    <Clock className="w-3 h-3 animate-pulse shrink-0" />
                    <span>Menunggu sinkronisasi Excel</span>
                  </span>
                )}
                {activeEvent && syncInfo?.status === "processing" && (
                  <span
                    className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-500/20 text-blue-300 border border-blue-500/40 inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                    title="Pekerja latar belakang sedang mengirim ke Power Automate"
                  >
                    <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                    <span>Sedang menyinkronkan Excel</span>
                  </span>
                )}
                {activeEvent && syncInfo?.status === "success" && (
                  <span
                    className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                    title="Excel Table3 berhasil diperbarui"
                  >
                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                    <span>Excel berhasil diperbarui</span>
                  </span>
                )}
                {activeEvent && syncInfo?.status === "failed" && (
                  <span
                    className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/40 inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                    title={syncInfo.last_error || "Sinkronisasi gagal"}
                  >
                    <AlertCircle className="w-3 h-3 shrink-0" />
                    <span>Sinkronisasi Excel gagal</span>
                  </span>
                )}
              </div>

              <div className="min-w-0 w-full">
                <h2 id="unras-detail-title" className="text-sm sm:text-base font-bold text-white truncate">
                  {activeEvent?.isu_tuntutan || "Memuat Aksi Unjuk Rasa..."}
                </h2>
                {activeEvent ? (
                  <p className="text-[11px] text-[#98A4B8] truncate mt-0.5">
                    {activeEvent.kode_unras} • {activeEvent.tanggal} • {activeEvent.lokasi}
                  </p>
                ) : (
                  <div
                    className={`h-3 w-56 rounded bg-slate-800/70 mt-1.5 ${
                      prefersReducedMotion ? "" : "animate-pulse"
                    }`}
                  />
                )}
              </div>
            </div>

            {/* Right Action Container: Rigid width to protect button layout */}
            <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
              <button
                type="button"
                disabled={isDetailLoading || !activeEvent}
                onClick={() => setIsEditModalOpen(true)}
                className="inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap px-3.5 py-2 rounded-xl text-xs font-semibold bg-blue-600/20 text-blue-400 border border-blue-500/30 hover:bg-blue-600 hover:text-white disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer shadow-sm"
                title="Edit Data Unras Lengkap (C:AC)"
              >
                <Edit3 className="w-3.5 h-3.5 shrink-0" />
                <span className="whitespace-nowrap">Edit Data Unras</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-xl text-[#98A4B8] hover:text-white hover:bg-white/5 transition-colors cursor-pointer shrink-0"
                aria-label="Tutup Detail Unras"
                title="Tutup"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 px-5 border-b border-[var(--border-subtle)] bg-[#0E131F] overflow-x-auto shrink-0 py-1.5">
          <button
            onClick={() => setActiveTab("ringkasan")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors flex items-center gap-1.5 ${
              activeTab === "ringkasan"
                ? "bg-blue-600/20 text-blue-400 border border-blue-500/30"
                : "text-[#98A4B8] hover:text-white"
            }`}
          >
            <FileText className="w-3.5 h-3.5" /> Ringkasan & Sumber
          </button>

          <button
            onClick={() => setActiveTab("laporan")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors flex items-center gap-1.5 ${
              activeTab === "laporan"
                ? "bg-blue-600/20 text-blue-400 border border-blue-500/30"
                : "text-[#98A4B8] hover:text-white"
            }`}
          >
            <Send className="w-3.5 h-3.5" /> Laporan Petugas ({reports.length})
          </button>

          <button
            onClick={() => setActiveTab("status")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors flex items-center gap-1.5 ${
              activeTab === "status"
                ? "bg-blue-600/20 text-blue-400 border border-blue-500/30"
                : "text-[#98A4B8] hover:text-white"
            }`}
          >
            <History className="w-3.5 h-3.5" /> Siklus & Riwayat Status
          </button>

          <button
            onClick={() => setActiveTab("cctv")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors flex items-center gap-1.5 ${
              activeTab === "cctv"
                ? "bg-blue-600/20 text-blue-400 border border-blue-500/30"
                : "text-[#98A4B8] hover:text-white"
            }`}
          >
            <Video className="w-3.5 h-3.5" /> Kamera CCTV ({cameraLinks.length})
          </button>

          <button
            onClick={() => setActiveTab("editorial")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors flex items-center gap-1.5 ${
              activeTab === "editorial"
                ? "bg-blue-600/20 text-blue-400 border border-blue-500/30"
                : "text-[#98A4B8] hover:text-white"
            }`}
          >
            <Edit3 className="w-3.5 h-3.5" /> Teks Editorial
          </button>
        </div>

        {/* Tab Content Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {isDetailLoading ? (
            <ProtestDetailSkeleton
              activeTab={activeTab}
              reducedMotion={prefersReducedMotion}
            />
          ) : error || !eventData || !activeEvent ? (
            <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs">
              {error || "Data tidak ditemukan"}
            </div>
          ) : (
            <>
              {/* TAB 1: RINGKASAN */}
              {activeTab === "ringkasan" && (
                <div className="space-y-4">
                  {/* Quick Cards Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 bg-[#111622] border border-[var(--border-subtle)] rounded-xl">
                      <span className="text-[10px] text-[#98A4B8] uppercase block">Tingkat Urgensi</span>
                      <span className="text-xs font-bold text-white capitalize mt-0.5 block">
                        {eventData.urgency}
                      </span>
                    </div>

                    <div className="p-3 bg-[#111622] border border-[var(--border-subtle)] rounded-xl">
                      <span className="text-[10px] text-[#98A4B8] uppercase block">Estimasi Intelkam</span>
                      <span className="text-xs font-bold text-amber-400 mt-0.5 block">
                        {eventData.estimasi_massa_source ? `${eventData.estimasi_massa_source.toLocaleString("id-ID")} org` : "Belum ada"}
                      </span>
                    </div>

                    <div className="p-3 bg-[#111622] border border-[var(--border-subtle)] rounded-xl">
                      <span className="text-[10px] text-[#98A4B8] uppercase block">Massa Riil Lapangan</span>
                      <span className="text-xs font-bold text-emerald-400 mt-0.5 block">
                        {eventData.actual_crowd_size ? `${eventData.actual_crowd_size.toLocaleString("id-ID")} org` : "Belum diverifikasi"}
                      </span>
                    </div>

                    <div className="p-3 bg-[#111622] border border-[var(--border-subtle)] rounded-xl">
                      <span className="text-[10px] text-[#98A4B8] uppercase block">Status Peta (GPS)</span>
                      <span className={`text-xs font-bold mt-0.5 block ${eventData.has_coordinates ? "text-blue-400" : "text-amber-400"}`}>
                        {eventData.has_coordinates ? "Terpetakan" : "Belum Terpetakan"}
                      </span>
                    </div>
                  </div>

                  {/* Primary Details Table */}
                  <div className="p-4 bg-[#111622] border border-[var(--border-subtle)] rounded-xl space-y-2.5 text-xs">
                    <h3 className="font-bold text-white uppercase text-[11px] tracking-wider mb-2 text-blue-400">
                      Parameter Unjuk Rasa (Sumber OneDrive / Excel)
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-y-2 gap-x-4">
                      <div>
                        <span className="text-[#98A4B8] block">ID Kejadian / Kode:</span>
                        <span className="text-white font-medium">{eventData.id_kejadian} / {eventData.kode_unras}</span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Status Sumber (Excel):</span>
                        <span className="text-emerald-400 font-semibold">{eventData.status_sumber || "Belum Ditentukan"}</span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Disposisi Operator SCC:</span>
                        <span className="text-white font-medium capitalize">{eventData.status}</span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Kategori Kejadian:</span>
                        <span className="text-white font-medium">{eventData.kategori_kejadian || "Unjuk Rasa"}</span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">KP / KPw & Regional:</span>
                        <span className="text-white font-medium">{eventData.kp_kpw || "-"} • {eventData.regional || "-"}</span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Provinsi & Lokasi (Kota/Kab):</span>
                        <span className="text-white font-medium">{eventData.provinsi || "-"} • {eventData.kota_kabupaten || "-"}</span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Waktu Pelaksanaan:</span>
                        <span className="text-white font-medium">{eventData.tanggal} ({eventData.waktu_mulai || "09:00 WIB"})</span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Lokasi Utama:</span>
                        <span className="text-white font-medium">{eventData.lokasi}</span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Titik Kumpul / Sasaran:</span>
                        <span className="text-white font-medium">{eventData.titik_kumpul || "-"} / {eventData.sasaran_aksi || "-"}</span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Elemen / Aliansi Massa:</span>
                        <span className="text-white font-medium">{eventData.organisasi_kelompok || "Massa Gabungan"}</span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Kategori Isu:</span>
                        <span className="text-white font-medium">{eventData.kategori_isu || "-"}</span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Dampak & Keterangan:</span>
                        <span className="text-white font-medium">{eventData.dampak || "Tidak Ada"} {eventData.keterangan_dampak ? `(${eventData.keterangan_dampak})` : ""}</span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Pelapor & Realisasi:</span>
                        <span className="text-white font-medium">{eventData.nama_pelapor || "-"} • Realisasi: {eventData.realisasi || "-"}</span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Progres Asistensi:</span>
                        <span className="text-white font-medium">{eventData.progres_asistensi || "-"}</span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Korlap / Penanggung Jawab:</span>
                        <span className="text-white font-medium">{eventData.korlap_pimpinan || "-"}</span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Wilayah Hukum:</span>
                        <span className="text-white font-medium">{eventData.wilayah_hukum || "-"} ({eventData.provinsi})</span>
                      </div>
                    </div>
                  </div>

                  {/* Outbound Sync Status Card */}
                  <div className="p-4 bg-[#111622] border border-[var(--border-subtle)] rounded-xl space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <h3 className="font-bold text-white uppercase text-[11px] tracking-wider text-blue-400 flex items-center gap-1.5">
                        <RefreshCw className={`w-3.5 h-3.5 ${syncInfo?.status === "processing" ? "animate-spin" : ""}`} />
                        Sinkronisasi Outbound Excel (Table3)
                      </h3>
                      {syncInfo?.status === "failed" && (
                        <button
                          type="button"
                          onClick={handleRetrySync}
                          disabled={retryingSync}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/30 hover:bg-rose-500/30 flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <RefreshCw className={`w-3 h-3 ${retryingSync ? "animate-spin" : ""}`} />
                          {retryingSync ? "Menjadwalkan..." : "Coba Sinkronkan Ulang"}
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-y-2 gap-x-4">
                      <div>
                        <span className="text-[#98A4B8] block">Status Sinkronisasi:</span>
                        <div className="mt-1 flex items-center gap-1.5">
                          {syncInfo?.status === "pending" && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                              <Clock className="w-3 h-3 animate-pulse" /> Menunggu sinkronisasi Excel
                            </span>
                          )}
                          {syncInfo?.status === "processing" && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                              <RefreshCw className="w-3 h-3 animate-spin" /> {syncInfo.accepted_at ? "Diproses Power Automate" : "Sedang menyinkronkan Excel"}
                            </span>
                          )}
                          {syncInfo?.status === "success" && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                              <CheckCircle2 className="w-3 h-3" /> Excel berhasil diperbarui
                            </span>
                          )}
                          {syncInfo?.status === "failed" && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                              <AlertCircle className="w-3 h-3" /> Sinkronisasi Excel gagal
                            </span>
                          )}
                          {(!syncInfo || syncInfo.status === "none") && (
                            <span className="text-[#98A4B8] italic">Belum ada perubahan yang disinkronkan</span>
                          )}
                        </div>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Waktu Terakhir Disinkronkan:</span>
                        <span className="text-white font-medium">
                          {syncInfo?.last_outbound_synced_at || syncInfo?.processed_at
                            ? new Date(syncInfo.last_outbound_synced_at || syncInfo.processed_at!).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) + " WIB"
                            : "-"}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#98A4B8] block">Percobaan Pengiriman:</span>
                        <span className="text-white font-medium">
                          {syncInfo ? `${syncInfo.attempts} / ${syncInfo.max_attempts} kali` : "-"}
                        </span>
                      </div>
                      {syncInfo?.last_error && (
                        <div className="col-span-1 sm:col-span-2">
                          <span className="text-rose-400 block font-semibold">Penyebab Kegagalan:</span>
                          <span className="text-rose-300 font-mono text-[11px] block mt-0.5 p-2 bg-rose-950/30 border border-rose-500/20 rounded-lg break-all">
                            {syncInfo.last_error}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Operator Situation & Coordinates Edit Section */}
                  <div className="p-4 bg-[#141A28] border border-[var(--border-default)] rounded-xl space-y-3">
                    <h3 className="font-bold text-white text-xs flex items-center gap-1.5">
                      <Edit3 className="w-3.5 h-3.5 text-blue-400" /> Ringkasan Situasi & Validasi Koordinat Operator
                    </h3>

                    <div>
                      <label className="block text-[11px] text-[#98A4B8] mb-1 font-semibold">
                        Catatan Situasi Terkini Operator
                      </label>
                      <textarea
                        rows={2}
                        value={summaryText}
                        onChange={(e) => setSummaryText(e.target.value)}
                        placeholder="Masukkan catatan situasi lapangan terkini..."
                        className="w-full bg-[#0D121B] border border-[var(--border-default)] rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-blue-500 resize-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] text-[#98A4B8] mb-1 font-semibold">
                        Jumlah Massa Terverifikasi Lapangan
                      </label>
                      <input
                        type="number"
                        placeholder="Contoh: 1200"
                        value={actualCrowd}
                        onChange={(e) => setActualCrowd(e.target.value)}
                        className="w-full bg-[#0D121B] border border-[var(--border-default)] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 max-w-sm"
                      />
                    </div>

                    {/* Pilih & Validasi Lokasi Aksi */}
                    <div className="p-3.5 bg-[#0D121B] border border-[var(--border-subtle)] rounded-xl space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-white flex items-center gap-1.5 uppercase tracking-wide">
                          <MapPin className="w-4 h-4 text-red-400" />
                          Validasi Titik Geospasial di Peta
                        </span>
                        {latInput && lngInput ? (
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                            Terpetakan
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-500/10 text-[#98A4B8] border border-white/10">
                            Belum Terpetakan
                          </span>
                        )}
                      </div>

                      {/* Suggested Location Review Banner */}
                      {eventData?.suggested_lat && eventData?.suggested_lng && !latInput && (
                        <div className="p-3 bg-blue-500/10 border border-blue-500/30 rounded-xl space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-bold text-blue-400 flex items-center gap-1.5 uppercase">
                              <MapPin className="w-3.5 h-3.5" />
                              Saran Titik Geospasial Otomatis
                            </span>
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              eventData.geocoding_confidence === "high"
                                ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                                : "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                            }`}>
                              Akurasi: {eventData.geocoding_confidence === "high" ? "Tinggi (100% POI)" : "Sedang"}
                            </span>
                          </div>
                          <p className="text-xs text-white font-medium">
                            {eventData.suggested_address || eventData.lokasi}
                          </p>
                          <p className="text-[10px] text-[#98A4B8] font-mono">
                            Koordinat: {eventData.suggested_lat}, {eventData.suggested_lng} (Provider: {eventData.geocoding_provider || "gazetteer"})
                          </p>
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setLatInput(String(eventData.suggested_lat));
                                setLngInput(String(eventData.suggested_lng));
                              }}
                              className="px-3 py-1 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors flex items-center gap-1 shadow-sm"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Setujui Saran Titik</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setIsPickerOpen(true)}
                              className="px-3 py-1 rounded-lg text-xs font-semibold bg-blue-600/20 hover:bg-blue-600/30 text-blue-400 border border-blue-500/30 transition-colors"
                            >
                              Tinjau di Peta
                            </button>
                          </div>
                        </div>
                      )}

                      {latInput && lngInput ? (
                        <div className="p-3 bg-[#141A28] border border-emerald-500/30 rounded-xl flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-emerald-400 text-xs font-semibold">
                              <MapPin className="w-3.5 h-3.5 shrink-0" />
                              <span>Titik Lokasi Terverifikasi</span>
                            </div>
                            <p className="text-white text-xs font-medium truncate mt-0.5">
                              {eventData?.lokasi || "Lokasi Aksi Terpetakan"}
                            </p>
                            <p className="text-[10px] text-[#98A4B8] font-mono mt-0.5">
                              Koordinat: {latInput}, {lngInput}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setIsPickerOpen(true)}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600/20 hover:bg-blue-600/30 text-blue-400 border border-blue-500/30 transition-colors cursor-pointer"
                            >
                              Ubah di Peta
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setLatInput("");
                                setLngInput("");
                              }}
                              className="p-1.5 rounded-lg text-[#98A4B8] hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                              title="Hapus koordinat"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ) : !eventData?.suggested_lat ? (
                        <div className="p-3.5 bg-[#141A28] border border-dashed border-[var(--border-default)] rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                          <div className="text-xs text-[#98A4B8]">
                            <p className="text-white font-medium">Titik Geospasial Belum Tervalidasi</p>
                            <p className="text-[11px] text-[#64748B] mt-0.5">
                              Aksi ini belum muncul di layer peta. Tentukan titik melalui pencarian atau klik di peta.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setIsPickerOpen(true)}
                            className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-500/20 transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
                          >
                            <MapPin className="w-3.5 h-3.5" />
                            <span>Pilih di Peta Interaktif</span>
                          </button>
                        </div>
                      ) : null}
                    </div>

                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        data-testid="save-summary-button"
                        onClick={handleSaveSummary}
                        disabled={savingSummary}
                        className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {savingSummary ? "Menyimpan..." : "Simpan Pembaruan Situasi"}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: LAPORAN SITUASI */}
              {activeTab === "laporan" && (
                <div className="space-y-4">
                  {/* Add Report Form */}
                  <form onSubmit={handleAddReport} className="p-4 bg-[#141A28] border border-[var(--border-default)] rounded-xl space-y-3">
                    <h3 className="font-bold text-white text-xs flex items-center gap-1.5">
                      <Send className="w-3.5 h-3.5 text-blue-400" /> Kirim Laporan Lapangan Petugas
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-[#98A4B8] mb-1 font-semibold">Tipe Laporan</label>
                        <select
                          value={reportType}
                          onChange={(e) => setReportType(e.target.value as ReportType)}
                          className="w-full bg-[#0D121B] border border-[var(--border-default)] rounded-xl px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                        >
                          <option value="progress">Laporan Progres / Situasi Berjalan</option>
                          <option value="initial">Laporan Awal (Persiapan / Tikum)</option>
                          <option value="summary">Laporan Ringkasan / Audiensi</option>
                          <option value="security_escalation">Eskalasi Keamanan Lapangan</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] text-[#98A4B8] mb-1 font-semibold">Estimasi Massa Terkini (Opsional)</label>
                        <input
                          type="number"
                          placeholder="Jumlah massa terpantau"
                          value={reportCrowd}
                          onChange={(e) => setReportCrowd(e.target.value)}
                          className="w-full bg-[#0D121B] border border-[var(--border-default)] rounded-xl px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] text-[#98A4B8] mb-1 font-semibold">Isi Laporan Situasi</label>
                      <textarea
                        required
                        rows={2}
                        value={reportContent}
                        onChange={(e) => setReportContent(e.target.value)}
                        placeholder="Tuliskan perkembangan situasi lapangan, titik konsentrasi massa, atau arahan intelijen..."
                        className="w-full bg-[#0D121B] border border-[var(--border-default)] rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-blue-500 resize-none"
                      />
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={submittingReport}
                        className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors flex items-center gap-1.5"
                      >
                        {submittingReport ? "Mengirim..." : "Kirim Laporan"}
                      </button>
                    </div>
                  </form>

                  {/* Reports Timeline */}
                  <div className="space-y-2.5">
                    <h3 className="font-bold text-white uppercase text-[11px] tracking-wider text-blue-400">
                      Kronologi Laporan Situasi ({reports.length})
                    </h3>

                    {reports.length === 0 ? (
                      <div className="p-4 text-center text-xs text-[#64748B] bg-[#111622] rounded-xl border border-[var(--border-subtle)]">
                        Belum ada laporan situasi dari petugas lapangan.
                      </div>
                    ) : (
                      reports.map((rep) => (
                        <div
                          key={rep.id}
                          className="p-3 bg-[#111622] border border-[var(--border-subtle)] rounded-xl space-y-1.5 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span className="px-2 py-0.5 rounded-md bg-blue-500/10 border border-blue-500/30 text-blue-400 text-[10px] font-bold uppercase">
                                {rep.report_type}
                              </span>
                              <span className="text-white font-semibold">{rep.author_name}</span>
                              <span className="text-[10px] text-[#64748B]">({rep.author_role})</span>
                            </div>
                            <span className="text-[11px] text-[#64748B]">
                              {new Date(rep.created_at).toLocaleString("id-ID")}
                            </span>
                          </div>
                          <p className="text-[#C5D0E3] leading-relaxed whitespace-pre-wrap">{rep.content}</p>
                          {rep.crowd_estimate && (
                            <span className="inline-block text-[10px] text-amber-400 font-semibold">
                              Estimasi Massa: {rep.crowd_estimate.toLocaleString("id-ID")} orang
                            </span>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* TAB 3: SIKLUS & STATUS */}
              {activeTab === "status" && (
                <div className="space-y-4">
                  {/* Status Transition Control */}
                  <div className="p-4 bg-[#141A28] border border-[var(--border-default)] rounded-xl space-y-3">
                    <h3 className="font-bold text-white text-xs flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5 text-blue-400" /> Transisi Status Siklus Aksi
                    </h3>
                    <p className="text-[11px] text-[#98A4B8]">
                      Status saat ini: <strong className="text-white uppercase">{eventData.status}</strong>
                    </p>

                    <div>
                      <label className="block text-[11px] text-[#98A4B8] mb-1 font-semibold">
                        Alasan / Keterangan Transisi Status <span className="text-red-400">*</span>
                      </label>
                      <input
                        type="text"
                        placeholder="Contoh: Massa telah membubarkan diri dengan tertib"
                        value={statusReason}
                        onChange={(e) => setStatusReason(e.target.value)}
                        className="w-full bg-[#0D121B] border border-[var(--border-default)] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={submittingStatus || eventData.status === "ongoing"}
                        onClick={() => handleTransitionStatus("ongoing")}
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-red-600 hover:bg-red-500 text-white disabled:opacity-40 transition-colors"
                      >
                        Set Sedang Berlangsung (Ongoing)
                      </button>

                      <button
                        type="button"
                        disabled={submittingStatus || eventData.status === "monitoring"}
                        onClick={() => handleTransitionStatus("monitoring")}
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-purple-600 hover:bg-purple-500 text-white disabled:opacity-40 transition-colors"
                      >
                        Set Pemantauan Intensif (Monitoring)
                      </button>

                      <button
                        type="button"
                        disabled={submittingStatus || eventData.status === "completed"}
                        onClick={() => handleTransitionStatus("completed")}
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-40 transition-colors"
                      >
                        Set Selesai & Arsipkan (Completed)
                      </button>
                    </div>
                  </div>

                  {/* Audit History */}
                  <div className="space-y-2">
                    <h3 className="font-bold text-white uppercase text-[11px] tracking-wider text-blue-400">
                      Audit Trail Riwayat Status
                    </h3>

                    <div className="space-y-2">
                      {statusHistory.map((hist) => (
                        <div
                          key={hist.id}
                          className="p-3 bg-[#111622] border border-[var(--border-subtle)] rounded-xl flex items-center justify-between text-xs"
                        >
                          <div>
                            <div className="flex items-center gap-2 font-semibold">
                              <span className="text-[#98A4B8]">{hist.from_status || "Awal"}</span>
                              <span>&rarr;</span>
                              <span className="text-white uppercase">{hist.to_status}</span>
                            </div>
                            <p className="text-[11px] text-[#98A4B8] mt-0.5">{hist.reason}</p>
                          </div>
                          <div className="text-right text-[11px] text-[#64748B]">
                            <div>{hist.changed_by_name}</div>
                            <div>{new Date(hist.created_at).toLocaleString("id-ID")}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 4: KAMERA CCTV TERTAUT & REKOMENDASI SPASIAL */}
              {activeTab === "cctv" && (
                <div className="space-y-4">
                  {/* Dedicated Multi-View Monitoring Action Bar */}
                  <div className="p-3.5 rounded-xl bg-gradient-to-r from-blue-950/60 via-[#131B2E] to-blue-900/40 border border-blue-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className={`flex h-2 w-2 rounded-full ${cameraLinks.length > 0 ? "bg-emerald-400 animate-pulse" : "bg-slate-500"}`} />
                        <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                          Dedicated Multi-View Workspace
                        </h4>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30">
                          {cameraLinks.length} Kamera Tertaut
                        </span>
                      </div>
                      <p className="text-[11px] text-[#98A4B8] mt-0.5">
                        {cameraLinks.length > 0
                          ? "Pantau seluruh perimeter aksi unjuk rasa ini secara simultan di Multi-View"
                          : "Tautkan minimal 1 kamera CCTV di bawah untuk mengaktifkan pemantauan simultan Multi-View"}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={cameraLinks.length === 0}
                      onClick={handleOpenMultiView}
                      className="px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white shadow-lg shadow-blue-500/20 flex items-center justify-center gap-2 transition-all cursor-pointer shrink-0"
                    >
                      <Grid className="w-4 h-4 text-emerald-300" />
                      <span>MONITORING MULTI-VIEW ({cameraLinks.length})</span>
                    </button>
                  </div>

                  {/* Linked Cameras */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="font-bold text-white uppercase text-[11px] tracking-wider text-blue-400">
                        Kamera CCTV Tertaut ({cameraLinks.length})
                      </h3>
                      {cameraLinks.length > 0 && (
                        <span className="text-[10px] text-[#64748B]">
                          Klik &apos;Putar&apos; untuk memantau atau &apos;Buka Multi-View&apos; untuk streaming simultan
                        </span>
                      )}
                    </div>

                    {cameraLinks.length === 0 ? (
                      <div className="p-4 text-center text-xs text-[#64748B] bg-[#111622] rounded-xl border border-[var(--border-subtle)]">
                        Belum ada kamera CCTV yang ditautkan ke perimeter unjuk rasa ini. Silakan pilih dari rekomendasi terdekat di bawah.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {cameraLinks.map((link) => (
                          <div
                            key={link.id}
                            className="p-3 bg-[#111622] border border-[var(--border-subtle)] rounded-xl flex items-center justify-between gap-3 text-xs hover:border-[var(--border-accent)] transition-colors"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <Video className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                                <span className="text-white font-semibold truncate block" title={link.camera_name}>
                                  {link.camera_name}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#98A4B8] mt-1">
                                <span className="font-mono text-[10px] px-1 py-0.5 rounded bg-white/5 text-blue-300">
                                  {link.camera_id}
                                </span>
                                <span>•</span>
                                <span>Jarak: <strong className="text-emerald-400 font-mono">{link.distance_meters}m</strong></span>
                                <span>•</span>
                                <span className={link.camera_status === "ONLINE" || !link.camera_status ? "text-emerald-400 font-semibold text-[10px]" : "text-red-400 font-semibold text-[10px]"}>
                                  {link.camera_status || "ONLINE"}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {link.camera && (
                                <button
                                  type="button"
                                  onClick={() => handlePlayCamera(link.camera!)}
                                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-blue-600/20 text-blue-400 border border-blue-500/30 hover:bg-blue-600/30 transition-colors cursor-pointer"
                                  title="Putar CCTV ini (tutup modal pemilihan)"
                                >
                                  Putar
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  if (window.confirm(`Cabut tautan kamera "${link.camera_name}" dari pantauan aksi unjuk rasa ini?`)) {
                                    handleUnlinkCamera(link.camera_id);
                                  }
                                }}
                                className="p-1.5 rounded-lg text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                                title="Cabut Tautan"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Nearby CCTV Recommendations (Radius 1.5km) */}
                  <div className="pt-3 border-t border-[var(--border-subtle)]">
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="font-bold text-white uppercase text-[11px] tracking-wider text-emerald-400 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5" /> Rekomendasi Kamera Terdekat (Radius 1.500m)
                      </h3>
                      <span className="text-[11px] text-[#64748B]">
                        {nearbyCameras.length} kamera terdeteksi
                      </span>
                    </div>

                    {cameraLinkError && (
                      <div
                        role="alert"
                        className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200"
                      >
                        <span>
                          Gagal menautkan kamera <strong className="font-mono">{cameraLinkError.cameraId}</strong>: {cameraLinkError.message}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCameraLinkError(null)}
                          className="text-rose-300 hover:text-white shrink-0"
                          aria-label="Tutup pesan error tautan kamera"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    {!eventData.has_coordinates ? (
                      <div className="p-4 text-center text-xs text-amber-400 bg-amber-500/10 rounded-xl border border-amber-500/30">
                        Aksi ini belum memiliki koordinat GPS tervalidasi. Silakan isi koordinat di tab Ringkasan untuk mengaktifkan rekomendasi spasial otomatis.
                      </div>
                    ) : nearbyCameras.length === 0 ? (
                      <div className="p-4 text-center text-xs text-[#64748B] bg-[#111622] rounded-xl border border-[var(--border-subtle)]">
                        Tidak ada CCTV publik dalam radius 1.500 meter dari koordinat ini.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-64 overflow-y-auto pr-1">
                        {nearbyCameras.map((item, idx) => {
                          const cam = item.camera || item;
                          const camId = cam.id || item.id;
                          const camName = cam.name || item.name || "Kamera CCTV";
                          const camSource = cam.source_name || item.source_name || cam.city_name || item.city_name || "CCTV Publik";
                          const camDist = item.distance_meters ?? cam.distance_meters ?? 0;
                          const camStatus = cam.status || item.status || "ONLINE";
                          const isAlreadyLinked = cameraLinks.some((l) => l.camera_id === camId);
                          const isLinkingThisCamera = Boolean(camId && linkingCameraIds.has(camId));

                          return (
                            <div
                              key={camId || `cam-rec-${idx}`}
                              className="p-3 bg-[#111622] border border-[var(--border-subtle)] rounded-xl flex items-center justify-between gap-3 text-xs hover:border-[var(--border-accent)] transition-colors"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <Video className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                                  <span className="text-white font-semibold truncate block" title={camName}>
                                    {camName}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#98A4B8] mt-1">
                                  <span className="font-mono text-[10px] px-1 py-0.5 rounded bg-white/5 text-blue-300">
                                    {camId}
                                  </span>
                                  <span>•</span>
                                  <span>Jarak: <strong className="text-emerald-400 font-mono">{camDist}m</strong></span>
                                  <span>•</span>
                                  <span className="truncate max-w-[110px]">{camSource}</span>
                                  <span>•</span>
                                  <span className={camStatus === "ONLINE" || camStatus === 1 ? "text-emerald-400 text-[10px]" : "text-red-400 text-[10px]"}>
                                    {camStatus === "ONLINE" || camStatus === 1 ? "ONLINE" : "OFFLINE"}
                                  </span>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {cam && (
                                  <button
                                    type="button"
                                    onClick={() => handlePlayCamera(cam)}
                                    className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-blue-600/20 text-blue-400 border border-blue-500/30 hover:bg-blue-600/30 transition-colors cursor-pointer"
                                    title="Putar CCTV ini (tutup modal)"
                                  >
                                    Putar
                                  </button>
                                )}
                                {isAlreadyLinked ? (
                                  <span className="text-[10px] text-emerald-400 font-semibold px-2 py-1 rounded bg-emerald-500/10 border border-emerald-500/30">
                                    Tertaut
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={!camId || isLinkingThisCamera}
                                    data-testid={`link-camera-btn-${camId}`}
                                    onClick={() => camId && handleLinkCamera(camId)}
                                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 disabled:cursor-not-allowed text-white transition-colors flex items-center gap-1 cursor-pointer"
                                  >
                                    {isLinkingThisCamera ? (
                                      <>
                                        <Loader2 className="w-3 h-3 animate-spin" /> Menautkan...
                                      </>
                                    ) : (
                                      <>
                                        <LinkIcon className="w-3 h-3" /> Tautkan
                                      </>
                                    )}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 5: TEKS EDITORIAL */}
              {activeTab === "editorial" && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-bold text-white text-xs">Generator Teks Editorial Situasi</h3>
                      <p className="text-[11px] text-[#98A4B8]">
                        Format laporan resmi terpadu untuk rilis intelijen, briefing komando, atau koordinasi antarinstansi.
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleGenerateEditorial}
                        disabled={generatingEditorial}
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors flex items-center gap-1.5 shadow-md shadow-blue-500/20"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${generatingEditorial ? "animate-spin" : ""}`} />
                        <span>{generatingEditorial ? "Mengenerate..." : "Generate Otomatis"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={copyToClipboard}
                        disabled={!editorialText}
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#161C2B] border border-[var(--border-default)] text-[#98A4B8] hover:text-white transition-colors flex items-center gap-1.5"
                      >
                        {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copied ? "Disalin!" : "Salin Teks"}</span>
                      </button>
                    </div>
                  </div>

                  <textarea
                    rows={12}
                    value={editorialText}
                    onChange={(e) => setEditorialText(e.target.value)}
                    placeholder="Klik 'Generate Otomatis' untuk menyusun draft laporan dari data kejadian, laporan situasi, dan tautan CCTV..."
                    className="w-full bg-[#0D121B] border border-[var(--border-default)] rounded-xl p-3 font-mono text-xs text-[#E2E8F0] focus:outline-none focus:border-blue-500 leading-relaxed"
                  />

                  <div className="flex items-center justify-end gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => handleSaveEditorial(false)}
                      disabled={savingEditorial || !editorialText}
                      className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#161C2B] hover:bg-[#1E2638] text-[#98A4B8] hover:text-white border border-[var(--border-default)] transition-colors"
                    >
                      Simpan Draft
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveEditorial(true)}
                      disabled={savingEditorial || !editorialText}
                      className="px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors shadow-md shadow-emerald-500/20"
                    >
                      Finalisasi Teks Editorial
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[var(--border-subtle)] bg-[#111622] flex items-center justify-between shrink-0">
          <span className="text-[11px] text-[#64748B]">
            SCC - EAGLE EYES Sistem Monitoring Terpadu
          </span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl text-xs font-semibold text-[#98A4B8] hover:text-white hover:bg-white/5 transition-colors"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  </div>
  );

  return (
    <>
      {floatingToastPortal}
      {createPortal(modalContent, document.body)}

      {/* Standalone Map Picker Modal Portaled directly to document.body */}
      {isPickerOpen && typeof document !== "undefined" && createPortal(
        <div
          className="fixed inset-0 z-[100000] bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 overflow-y-auto pointer-events-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsPickerOpen(false);
          }}
        >
          <div
            className="relative w-full max-w-4xl lg:max-w-5xl my-auto pointer-events-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <ProtestLocationPicker
              initialLat={latInput ? parseFloat(latInput) : (eventData?.validated_lat ?? null)}
              initialLng={lngInput ? parseFloat(lngInput) : (eventData?.validated_lng ?? null)}
              initialLocationName={eventData?.lokasi}
              city={eventData?.kota_kabupaten || undefined}
              province={eventData?.provinsi || undefined}
              suggestedLat={eventData?.suggested_lat}
              suggestedLng={eventData?.suggested_lng}
              suggestedAddress={eventData?.suggested_address}
              suggestedConfidence={eventData?.geocoding_confidence}
              compact={false}
              onSelectLocation={(pickedLat, pickedLng, label) => {
                setLatInput(pickedLat !== null ? String(pickedLat) : "");
                setLngInput(pickedLng !== null ? String(pickedLng) : "");
                setIsPickerOpen(false);
              }}
              onClose={() => setIsPickerOpen(false)}
            />
          </div>
        </div>,
        document.body
      )}

      {/* Edit Data Unras Modal */}
      {isEditModalOpen && eventData && (
        <ProtestFormModal
          isOpen={isEditModalOpen}
          onClose={() => setIsEditModalOpen(false)}
          mode="edit"
          initialData={eventData}
          onSaved={(updated) => {
            setEventData(updated);
            handleDurableSaveAccepted(updated, { status: "pending" });
          }}
          onBackgroundSave={(targetId, payload, optimisticPatch) => {
            const previousEvent = eventData;
            const targetSeq = detailSeqRef.current;
            const isStillViewingTarget = () =>
              !isStaleProtestContext({
                mounted: mountedRef.current,
                requestSeq: targetSeq,
                currentSeq: detailSeqRef.current,
                requestProtestId: targetId,
                currentProtestId: activeProtestIdRef.current
              });

            const { accepted } = submitProtestEditInBackground({
              protestId: targetId,
              payload,
              optimisticPatch,
              userRole: "operator",
              onOptimistic: () => {
                setSaveError(null);
                if (isStillViewingTarget()) {
                  setEventData((prev) => (prev ? { ...prev, ...optimisticPatch } : prev));
                }
                setSaveToast({
                  variant: "saving",
                  title: "Menyimpan perubahan data UNRAS...",
                  syncStatusText: "Memproses pembaruan di latar belakang",
                  kodeUnras: previousEvent?.kode_unras || ""
                });
              },
              onSuccess: (updated, outboundSync) => {
                if (isStillViewingTarget()) {
                  setEventData(updated);
                  setEditorialText(updated.editorial_final || updated.editorial_draft || "");
                  setSummaryText(updated.situation_summary || "");
                  setActualCrowd(
                    updated.actual_crowd_size !== null && updated.actual_crowd_size !== undefined
                      ? String(updated.actual_crowd_size)
                      : ""
                  );
                  setLatInput(
                    updated.validated_lat !== null && updated.validated_lat !== undefined
                      ? String(updated.validated_lat)
                      : ""
                  );
                  setLngInput(
                    updated.validated_lng !== null && updated.validated_lng !== undefined
                      ? String(updated.validated_lng)
                      : ""
                  );
                  setSyncInfo((prev) => ({
                    status: (outboundSync?.status as OutboundSyncInfo["status"]) || "pending",
                    attempts: outboundSync?.attempts ?? 0,
                    max_attempts: 5,
                    last_error: null,
                    processed_at: null,
                    last_outbound_synced_at: prev?.last_outbound_synced_at || null,
                    job_id: outboundSync?.job_id || null
                  }));
                }

                setSaveToast({
                  variant: "success",
                  title: "Perubahan data UNRAS berhasil disimpan",
                  syncStatusText: "Menunggu sinkronisasi Excel",
                  kodeUnras: updated.kode_unras || previousEvent?.kode_unras || ""
                });
                setTimeout(() => setSaveToast(null), 4500);
                notifyUpdated();
              },
              onError: (errMsg) => {
                if (isStillViewingTarget() && previousEvent) {
                  setEventData(previousEvent);
                }
                if (isStillViewingTarget()) {
                  setSaveError(errMsg);
                }
                setSaveToast({
                  variant: "error",
                  title: "Gagal menyimpan perubahan",
                  syncStatusText: errMsg,
                  kodeUnras: previousEvent?.kode_unras || "",
                  onRetry: () => {
                    setSaveToast(null);
                    setIsEditModalOpen(true);
                  }
                });
                setTimeout(() => setSaveToast(null), 8000);
              }
            });
            if (accepted) {
              setIsEditModalOpen(false);
              onClose();
            }
            return accepted;
          }}
        />
      )}

      {/* Nested Single Camera Player Modal (Navigation Stack: Camera Selection -> Single Player) */}
      {activePlayerMode === "single" && selectedSingleCamera && (
        <UnrasSinglePlayerModal
          camera={selectedSingleCamera}
          event={eventData}
          onClose={() => {
            setActivePlayerMode("none");
            setSelectedSingleCamera(null);
          }}
        />
      )}

      {/* Nested Dedicated Multi-View Monitoring Modal (Navigation Stack: Camera Selection -> Multi-View) */}
      {activePlayerMode === "multiview" && eventData && (
        <UnrasMultiViewModal
          isOpen={activePlayerMode === "multiview"}
          event={eventData}
          cameraLinks={cameraLinks}
          onClose={() => setActivePlayerMode("none")}
          onUnlinkCamera={handleUnlinkCamera}
          onSelectSingleCamera={(cam) => {
            setSelectedSingleCamera(cam);
            setActivePlayerMode("single");
          }}
        />
      )}
    </>
  );
}

