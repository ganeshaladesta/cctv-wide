"use client";

import React, { useEffect, useRef, useState, useMemo, useCallback } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import {
  Layers,
  Maximize2,
  Minimize2,
  RotateCcw,
  Navigation,
  Building2,
  Radar,
  ShieldAlert,
  Crosshair,
  Check,
  ChevronDown,
  Video,
  Flame,
  Eye,
  EyeOff,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
  X
} from "lucide-react";
import { Camera, CompactMarker, Province } from "@/lib/types";
import { ProtestEvent } from "@/lib/types/protests";
import { BIOffice, BIOfficeType } from "@/lib/types/bi-offices";
import { CameraMapPreview } from "@/components/camera-interfaces";
import {
  TacticalGeoIntHud,
  calculateHaversineDistanceMeters
} from "@/components/tactical-geoint-hud";

export interface MapLayerVisibility {
  cctv: boolean;
  biOffice: boolean;
  unras: boolean;
}

export const STORAGE_LAYER_VISIBILITY_KEY = "scc_map_layer_visibility";
export const STORAGE_TACTICAL_CONFIG_KEY = "scc_map_tactical_config_v2";

export const VALID_OFFICE_RADII_METERS = [50, 100, 150, 200, 250] as const;
export const VALID_UNRAS_RADII_METERS = [50, 100, 150, 200, 250] as const;
export const DEFAULT_OFFICE_RADIUS_METERS = 50; // 50 meter
export const DEFAULT_OFFICE_RADIUS_ENABLED = false; // Default OFF
export const DEFAULT_TACTICAL_HUD_OPEN = false; // Default OFF
export const DEFAULT_UNRAS_RADIUS_METERS = 50; // 50 meter
export const DEFAULT_TACTICAL_MAP_ZOOM = 14;

export interface StoredTacticalMapConfig {
  isOfficeRadiusEnabled: boolean;
  officeRadius: number;
  unrasRadius: number;
  selectedAssetType: "office" | "protest";
  selectedAssetId: string | null;
  isHudOpen: boolean;
  hasManualSelection: boolean;
}

export const DEFAULT_TACTICAL_MAP_CONFIG: StoredTacticalMapConfig = {
  isOfficeRadiusEnabled: DEFAULT_OFFICE_RADIUS_ENABLED,
  officeRadius: DEFAULT_OFFICE_RADIUS_METERS,
  unrasRadius: DEFAULT_UNRAS_RADIUS_METERS,
  selectedAssetType: "office",
  selectedAssetId: "bi-off-kpbi-pusat",
  isHudOpen: DEFAULT_TACTICAL_HUD_OPEN,
  hasManualSelection: false
};

export function getStoredTacticalMapConfig(): StoredTacticalMapConfig {
  if (typeof window === "undefined") return { ...DEFAULT_TACTICAL_MAP_CONFIG };
  try {
    const raw = window.localStorage?.getItem(STORAGE_TACTICAL_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_TACTICAL_MAP_CONFIG };
    const parsed = JSON.parse(raw);
    const validOfficeRadii: readonly number[] = VALID_OFFICE_RADII_METERS;
    const validUnrasRadii: readonly number[] = VALID_UNRAS_RADII_METERS;
    return {
      isOfficeRadiusEnabled:
        typeof parsed.isOfficeRadiusEnabled === "boolean"
          ? parsed.isOfficeRadiusEnabled
          : DEFAULT_OFFICE_RADIUS_ENABLED,
      officeRadius: validOfficeRadii.includes(parsed.officeRadius)
        ? parsed.officeRadius
        : DEFAULT_OFFICE_RADIUS_METERS,
      unrasRadius: validUnrasRadii.includes(parsed.unrasRadius)
        ? parsed.unrasRadius
        : DEFAULT_UNRAS_RADIUS_METERS,
      selectedAssetType: parsed.selectedAssetType === "protest" ? "protest" : "office",
      selectedAssetId: typeof parsed.selectedAssetId === "string" ? parsed.selectedAssetId : "bi-off-kpbi-pusat",
      isHudOpen: typeof parsed.isHudOpen === "boolean" ? parsed.isHudOpen : DEFAULT_TACTICAL_HUD_OPEN,
      hasManualSelection: Boolean(parsed.hasManualSelection)
    };
  } catch {
    return { ...DEFAULT_TACTICAL_MAP_CONFIG };
  }
}

export function persistTacticalMapConfig(patch: Partial<StoredTacticalMapConfig>): void {
  if (typeof window === "undefined") return;
  try {
    const current = getStoredTacticalMapConfig();
    const next: StoredTacticalMapConfig = { ...current, ...patch };
    window.localStorage?.setItem(STORAGE_TACTICAL_CONFIG_KEY, JSON.stringify(next));
  } catch {}
}

/**
 * Resolves the official Kantor Pusat Bank Indonesia (KPBI) Jakarta landmark from
 * loaded BI Office records without hardcoding new coordinates.
 */
export function findKpbiHeadquartersOffice(offices: BIOffice[]): BIOffice | null {
  if (!offices || offices.length === 0) return null;
  return (
    offices.find(
      (o) =>
        o.validation_status === "verified" &&
        o.latitude !== null &&
        o.longitude !== null &&
        (o.id === "bi-off-kpbi-pusat" ||
          o.office_id === "KPBI" ||
          o.office_id === "KPBI-PUSAT" ||
          o.office_type === "Kantor Pusat" ||
          o.office_name.toLowerCase().includes("kantor pusat bank indonesia"))
    ) ||
    offices.find((o) => o.validation_status === "verified" && o.latitude !== null && o.longitude !== null) ||
    null
  );
}

export const DEFAULT_LAYER_VISIBILITY: MapLayerVisibility = {
  cctv: true,
  biOffice: true,
  unras: true
};

export function getStoredLayerVisibility(): MapLayerVisibility {
  if (typeof window === "undefined") return { ...DEFAULT_LAYER_VISIBILITY };
  try {
    const raw = window.localStorage?.getItem(STORAGE_LAYER_VISIBILITY_KEY);
    if (!raw) return { ...DEFAULT_LAYER_VISIBILITY };
    const parsed = JSON.parse(raw);
    return {
      cctv: typeof parsed.cctv === "boolean" ? parsed.cctv : true,
      biOffice: typeof parsed.biOffice === "boolean" ? parsed.biOffice : true,
      unras: typeof parsed.unras === "boolean" ? parsed.unras : true
    };
  } catch {
    return { ...DEFAULT_LAYER_VISIBILITY };
  }
}

export function persistLayerVisibility(state: MapLayerVisibility): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage?.setItem(STORAGE_LAYER_VISIBILITY_KEY, JSON.stringify(state));
  } catch {}
}

interface InteractiveMapProps {
  markers: CompactMarker[];
  provinces: Province[];
  selectedProvince?: string;
  selectedCity?: string;
  previewCamera: Camera | null;
  loadingMarkers?: boolean;
  onMarkerClick: (cameraId: string, camera: Camera) => void;
  onClosePreview: () => void;
  onOpenFullDetail: (cameraId: string, camera: Camera) => void;
  onAddToMultiView: (camera: Camera) => void;
  protestEvents?: ProtestEvent[];
  focusProtestEvent?: ProtestEvent | null;
  onProtestMarkerClick?: (protest: ProtestEvent) => void;
  biOffices?: BIOffice[];
  onSelectBIOffice?: (office: BIOffice) => void;
  showCctvMarkers?: boolean;
  showBiOfficeMarkers?: boolean;
  showUnrasMarkers?: boolean;
  onLayerVisibilityChange?: (layers: MapLayerVisibility) => void;
}

const OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  if (lat === null || lat === undefined || lng === null || lng === undefined) {
    return false;
  }
  if (typeof lat !== "number" || typeof lng !== "number") {
    return false;
  }
  if (
    Number.isNaN(lat) ||
    Number.isNaN(lng) ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    return false;
  }
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

// Pre-create reusable lightweight DivIcons for ONLINE and OFFLINE cameras
const ONLINE_MARKER_ICON = L.divIcon({
  className: "cctv-marker-pin",
  html: `<div class="w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 border-[#07090D] shadow-[0_0_6px_rgba(16,185,129,0.65)]"></div>`,
  iconSize: [14, 14],
  iconAnchor: [7, 7]
});

const OFFLINE_MARKER_ICON = L.divIcon({
  className: "cctv-marker-pin",
  html: `<div class="w-3.5 h-3.5 rounded-full bg-red-500 border-2 border-[#07090D] shadow-[0_0_6px_rgba(239,68,68,0.55)]"></div>`,
  iconSize: [14, 14],
  iconAnchor: [7, 7]
});

function markerTupleToCamera(m: CompactMarker): Camera {
  return {
    id: m[0],
    latitude: m[1],
    longitude: m[2],
    status: m[3] === 1 ? "ONLINE" : "OFFLINE",
    protocol: "HLS",
    name: m[0],
    city_name: "Memuat lokasi...",
    province_id: "",
    source_name: "Memuat sumber...",
    stream_url: "",
    province_name: "Indonesia",
    city_id: "",
    source_id: "",
    location: "",
    source_url: "https://dishub.go.id",
    last_checked_at: "",
    created_at: "",
    updated_at: ""
  };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function getProtestStatusMeta(status: string) {
  switch (status) {
    case "ongoing":
      return { label: "Berlangsung", bg: "bg-red-500/20 text-red-400 border border-red-500/40" };
    case "scheduled":
      return { label: "Terjadwal", bg: "bg-amber-500/20 text-amber-400 border border-amber-500/40" };
    case "monitoring":
      return { label: "Pemantauan", bg: "bg-purple-500/20 text-purple-400 border border-purple-500/40" };
    case "completed":
      return { label: "Selesai", bg: "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40" };
    case "cancelled":
      return { label: "Dibatalkan", bg: "bg-slate-500/20 text-slate-400 border border-slate-500/40" };
    default:
      return { label: status, bg: "bg-slate-500/20 text-slate-400 border border-slate-500/40" };
  }
}

function getProtestUrgencyMeta(urgency: string) {
  switch (urgency) {
    case "critical":
      return { label: "Kritis", bg: "bg-red-600/30 text-red-300 border border-red-500/50" };
    case "high":
      return { label: "Tinggi", bg: "bg-orange-600/30 text-orange-300 border border-orange-500/50" };
    case "medium":
      return { label: "Sedang", bg: "bg-blue-600/30 text-blue-300 border border-blue-500/50" };
    case "low":
    default:
      return { label: "Rendah", bg: "bg-slate-600/30 text-slate-300 border border-slate-500/50" };
  }
}

function createProtestMarkerIcon(status: string): L.DivIcon {
  const isOngoing = status === "ongoing";
  const isScheduled = status === "scheduled";
  const isMonitoring = status === "monitoring";

  let inner = "";
  let size = 36;
  let anchor = 18;

  if (isOngoing) {
    size = 40;
    anchor = 20;
    inner = `
      <div class="relative flex items-center justify-center cursor-pointer" style="width:40px;height:40px;">
        <div class="absolute w-10 h-10 rounded-full bg-red-500/45 animate-ping"></div>
        <div class="w-8 h-8 rounded-full bg-red-600 border-2 border-white shadow-[0_0_12px_rgba(239,68,68,0.85)] flex items-center justify-center text-white font-bold text-sm">
          📢
        </div>
      </div>
    `;
  } else if (isScheduled) {
    size = 34;
    anchor = 17;
    inner = `
      <div class="relative flex items-center justify-center cursor-pointer" style="width:34px;height:34px;">
        <div class="w-7 h-7 rounded-full bg-amber-500 border-2 border-[#0B0F17] shadow-[0_0_8px_rgba(245,158,11,0.65)] flex items-center justify-center text-black font-bold text-xs">
          ⏱️
        </div>
      </div>
    `;
  } else if (isMonitoring) {
    size = 34;
    anchor = 17;
    inner = `
      <div class="relative flex items-center justify-center cursor-pointer" style="width:34px;height:34px;">
        <div class="w-7 h-7 rounded-full bg-purple-600 border-2 border-white shadow-[0_0_8px_rgba(147,51,234,0.65)] flex items-center justify-center text-white font-bold text-xs">
          👁️
        </div>
      </div>
    `;
  } else {
    size = 28;
    anchor = 14;
    inner = `
      <div class="relative flex items-center justify-center cursor-pointer" style="width:28px;height:28px;">
        <div class="w-6 h-6 rounded-full bg-slate-700 border border-white/60 shadow flex items-center justify-center text-white font-bold text-[10px]">
          ✓
        </div>
      </div>
    `;
  }

  return L.divIcon({
    className: "scc-protest-pin-marker",
    html: inner,
    iconSize: [size, size],
    iconAnchor: [anchor, anchor]
  });
}

function createBIOfficeMarkerIcon(officeType: BIOfficeType, isSelected = false): L.DivIcon {
  let html = "";
  let size = 36;
  let anchor = 18;

  if (officeType === "Kantor Pusat") {
    size = 42;
    anchor = 21;
    html = `
      <div class="relative flex items-center justify-center cursor-pointer group" style="width:42px;height:42px;">
        <div class="absolute w-10 h-10 rounded-full bg-amber-400/30 animate-ping"></div>
        <div class="w-8 h-8 rounded-full bg-gradient-to-tr from-[#0F172A] to-[#1E3A8A] border-2 ${
          isSelected ? "border-amber-300 ring-4 ring-amber-400/50" : "border-amber-400"
        } shadow-[0_0_14px_rgba(245,158,11,0.85)] flex items-center justify-center text-amber-300 font-bold text-xs">
          🏛️
        </div>
      </div>
    `;
  } else if (officeType === "KOPERBI IKN") {
    size = 40;
    anchor = 20;
    html = `
      <div class="relative flex items-center justify-center cursor-pointer group" style="width:40px;height:40px;">
        <div class="absolute w-9 h-9 rounded-full bg-emerald-400/35 animate-pulse"></div>
        <div class="w-8 h-8 rounded-full bg-gradient-to-tr from-[#064E3B] to-[#059669] border-2 ${
          isSelected ? "border-emerald-300 ring-4 ring-emerald-400/50" : "border-emerald-400"
        } shadow-[0_0_12px_rgba(52,211,153,0.8)] flex items-center justify-center text-white font-bold text-xs">
          🏛️
        </div>
      </div>
    `;
  } else {
    // KPwDN
    size = 34;
    anchor = 17;
    html = `
      <div class="relative flex items-center justify-center cursor-pointer group" style="width:34px;height:34px;">
        <div class="w-7 h-7 rounded-full bg-gradient-to-tr from-[#0B1528] to-[#0284C7] border-2 ${
          isSelected ? "border-cyan-300 ring-4 ring-cyan-400/50" : "border-cyan-400"
        } shadow-[0_0_10px_rgba(56,189,248,0.7)] flex items-center justify-center text-white font-bold text-[11px]">
          🏢
        </div>
      </div>
    `;
  }

  return L.divIcon({
    className: "scc-bi-office-pin-marker",
    html,
    iconSize: [size, size],
    iconAnchor: [anchor, anchor]
  });
}

function createBIOfficePopupHtml(
  office: BIOffice,
  nearestProtest: { event: ProtestEvent; distanceMeters: number } | null
): string {
  const safeName = escapeHtml(office.office_name);
  const safeAddress = escapeHtml(office.address);
  const coordsFormatted =
    office.latitude !== null && office.longitude !== null
      ? `${office.latitude.toFixed(5)}, ${office.longitude.toFixed(5)}`
      : "-";

  const typeBadgeClass =
    office.office_type === "Kantor Pusat"
      ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
      : office.office_type === "KOPERBI IKN"
      ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
      : "bg-cyan-500/20 text-cyan-300 border-cyan-500/40";

  let unrasAlertHtml = "";
  if (nearestProtest) {
    const isCritical = nearestProtest.distanceMeters <= 1000;
    const isWarning = nearestProtest.distanceMeters <= 3000;
    const alertBg = isCritical
      ? "bg-red-950/50 border-red-500/50 text-red-300"
      : isWarning
      ? "bg-amber-950/50 border-amber-500/50 text-amber-300"
      : "bg-blue-950/40 border-blue-500/40 text-blue-300";

    const distText =
      nearestProtest.distanceMeters >= 1000
        ? `${(nearestProtest.distanceMeters / 1000).toFixed(2)} km`
        : `${nearestProtest.distanceMeters} m`;

    unrasAlertHtml = `
      <div class="p-2 rounded-lg border ${alertBg} text-[10px] space-y-1 mb-2.5 box-border">
        <div class="flex items-center justify-between font-bold gap-2">
          <span class="flex items-center gap-1 shrink-0">⚠️ PROKSIMITAS UNRAS</span>
          <span class="font-mono text-white bg-black/30 px-1.5 py-0.5 rounded shrink-0">${distText}</span>
        </div>
        <p class="line-clamp-2 break-words text-white/90 text-[10px] leading-snug m-0">${escapeHtml(nearestProtest.event.isu_tuntutan)}</p>
      </div>
    `;
  } else {
    unrasAlertHtml = `
      <div class="p-2 rounded-lg border border-emerald-500/30 bg-emerald-950/20 text-emerald-300 text-[10px] flex items-center gap-1.5 mb-2.5 box-border">
        <span class="font-bold shrink-0">✓</span>
        <span class="leading-tight">Perimeter Aman (Tidak ada unras aktif &lt; 5km)</span>
      </div>
    `;
  }

  return `
    <div class="scc-bi-popup-root p-3 text-left font-sans text-white w-full box-border overflow-hidden" style="width: min(300px, calc(100vw - 32px)); max-width: 300px; box-sizing: border-box;">
      <div class="grid grid-cols-[minmax(0,1fr)_36px] items-start gap-2.5 pb-2 mb-2 border-b border-[#1E293B]" style="display: grid; grid-template-columns: minmax(0, 1fr) 36px; gap: 10px; align-items: start;">
        <div class="min-w-0 flex flex-col gap-1">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border shrink-0 ${typeBadgeClass}">
              ${office.office_type}
            </span>
          </div>
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="text-[9px] font-semibold uppercase tracking-wider text-slate-400 shrink-0">ID:</span>
            <span class="font-mono text-[10px] text-blue-300 bg-blue-500/10 border border-blue-500/25 px-1.5 py-0.5 rounded font-bold truncate max-w-full" title="${escapeHtml(office.office_id || office.id)}">
              ${escapeHtml(office.office_id || office.id)}
            </span>
          </div>
        </div>
        <div class="w-9 h-9 shrink-0 pointer-events-none" style="width: 36px; height: 36px;" aria-hidden="true"></div>
      </div>

      <h4 class="text-xs sm:text-[13px] font-bold text-white leading-snug mb-1 break-words">
        ${safeName}
      </h4>
      <p class="text-[10px] text-slate-400 mb-2 leading-relaxed break-words">
        ${safeAddress}
      </p>

      <div class="space-y-1 text-[11px] text-slate-300 mb-2.5 py-2 border-y border-[#1E293B]/60">
        <div class="flex items-center justify-between gap-2 text-[10px]">
          <span class="text-slate-400 shrink-0">Regional / Wilayah:</span>
          <span class="text-white font-medium text-right truncate">${office.regional}${office.island_group ? ` (${office.island_group})` : ""}</span>
        </div>
        <div class="flex items-center justify-between gap-2 text-[10px]">
          <span class="text-slate-400 shrink-0">Koordinat Valid:</span>
          <span class="font-mono text-emerald-400 text-right">${coordsFormatted}</span>
        </div>
      </div>

      ${unrasAlertHtml}

      <button
        type="button"
        id="btn-bi-office-hud-${office.id}"
        class="w-full py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 shadow-lg shadow-blue-500/20 transition-all cursor-pointer box-border text-center"
        style="width: 100%; box-sizing: border-box;"
      >
        <svg class="w-3.5 h-3.5 text-blue-200 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" />
          <path d="M12 12m-5 0a5 5 0 1 0 10 0a5 5 0 1 0 -10 0" />
          <line x1="12" y1="3" x2="12" y2="12" />
        </svg>
        <span class="truncate">Analisis GeoINT &amp; Perimeter</span>
        <span class="shrink-0">→</span>
      </button>
    </div>
  `;
}

function createProtestPopupHtml(
  p: ProtestEvent,
  nearestOffice?: { office: BIOffice; distanceMeters: number } | null
): string {
  const sBadge = getProtestStatusMeta(p.status);
  const uBadge = getProtestUrgencyMeta(p.urgency);
  const safeIsu = escapeHtml(p.isu_tuntutan || "Aksi Unjuk Rasa");
  const safeLokasi = escapeHtml(p.lokasi || "Lokasi Aksi");
  const safeKota = p.kota_kabupaten ? escapeHtml(p.kota_kabupaten) : "";
  const safeProvinsi = p.provinsi ? escapeHtml(p.provinsi) : "";
  const crowdCount = p.actual_crowd_size || p.estimasi_massa_source;
  const crowdFormatted = crowdCount ? `${crowdCount.toLocaleString("id-ID")} orang` : "Belum diestimasi";
  const waktuFormatted = p.waktu_mulai ? p.waktu_mulai.slice(0, 5) + " WIB" : "09:00 WIB";
  const coordsFormatted = p.validated_lat !== null && p.validated_lng !== null
    ? `${p.validated_lat.toFixed(5)}, ${p.validated_lng.toFixed(5)}`
    : "-";

  const rawElements = p.organisasi_kelompok
    ? p.organisasi_kelompok
        .split(/[,;\/\n]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 1)
        .slice(0, 3)
    : [];

  const elementsHtml = rawElements.length > 0
    ? `
      <div class="pt-1.5 border-t border-[#1E293B]/60">
        <span class="text-[10px] text-[#98A4B8] font-bold block mb-1">ELEMEN MASSA TERIDENTIFIKASI:</span>
        <div class="flex flex-wrap gap-1">
          ${rawElements.map((el) => `<span class="px-1.5 py-0.5 rounded bg-white/5 text-[9px] text-[#CAD4E0] border border-white/5 truncate max-w-[130px]">${escapeHtml(el)}</span>`).join("")}
        </div>
      </div>
    `
    : "";

  let biOfficeProximityHtml = "";
  if (nearestOffice) {
    const distText =
      nearestOffice.distanceMeters >= 1000
        ? `${(nearestOffice.distanceMeters / 1000).toFixed(2)} km`
        : `${nearestOffice.distanceMeters} m`;

    const isClose = nearestOffice.distanceMeters <= 3000;

    biOfficeProximityHtml = `
      <div class="flex items-center justify-between text-[10px] ${
        isClose
          ? "bg-amber-950/50 border border-amber-500/40 text-amber-300"
          : "bg-blue-950/40 border border-blue-500/30 text-blue-300"
      } px-2.5 py-1.5 rounded-lg">
        <span class="flex items-center gap-1.5 font-semibold truncate max-w-[210px]">
          🏢 BI: ${escapeHtml(nearestOffice.office.short_name || nearestOffice.office.office_name)}
        </span>
        <span class="font-mono font-bold text-white shrink-0 ml-1">
          ${distText}
        </span>
      </div>
    `;
  }

  const displayUnrasId = escapeHtml(p.kode_unras || p.id_kejadian);

  return `
    <div class="scc-protest-popup-root p-3.5 text-left font-sans text-white w-full box-border overflow-hidden" style="width: min(360px, calc(100vw - 40px)); max-width: 360px; box-sizing: border-box;">
      <div class="scc-protest-popup-header grid grid-cols-[minmax(0,1fr)_36px] items-start gap-2.5 pb-2.5 mb-2.5 border-b border-[#1E293B]" style="display: grid; grid-template-columns: minmax(0, 1fr) 36px; gap: 10px; align-items: start;">
        <div class="min-w-0 flex flex-col gap-1.5">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider shrink-0 ${sBadge.bg}">
              ${sBadge.label}
            </span>
            <span class="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider shrink-0 ${uBadge.bg}">
              ${uBadge.label}
            </span>
          </div>
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="text-[9px] font-semibold uppercase tracking-wider text-[#98A4B8] shrink-0">ID UNRAS:</span>
            <span
              data-testid="protest-popup-unras-id"
              class="font-mono text-[11px] text-blue-300 bg-blue-500/10 border border-blue-500/25 px-2 py-0.5 rounded-md font-bold truncate max-w-full"
              title="${displayUnrasId}"
            >
              ${displayUnrasId}
            </span>
          </div>
        </div>
        <div class="w-9 h-9 shrink-0 pointer-events-none" style="width: 36px; height: 36px;" aria-hidden="true"></div>
      </div>

      <h4 class="text-xs sm:text-[13px] font-bold text-white leading-snug mb-2.5 break-words line-clamp-3">
        ${safeIsu}
      </h4>

      <div class="space-y-1.5 text-[11px] text-[#98A4B8] mb-3">
        <div class="flex items-center gap-2">
          <span class="text-xs shrink-0">📅</span>
          <span class="text-[#F3F6FB]">${p.tanggal} • ${waktuFormatted}</span>
        </div>
        <div class="flex items-start gap-2">
          <span class="text-xs shrink-0 mt-0.5">📍</span>
          <span class="text-[#F3F6FB] leading-tight break-words">
            ${safeLokasi}${safeKota ? ` (${safeKota})` : ""}${safeProvinsi ? `, ${safeProvinsi}` : ""}
          </span>
        </div>
        <div class="flex items-center gap-2">
          <span class="text-xs shrink-0">👥</span>
          <span>Estimasi Massa: <strong class="text-white font-mono">${crowdFormatted}</strong></span>
        </div>
        <div class="flex items-center gap-1.5 pt-1 text-[10px] text-emerald-400 font-semibold border-t border-[#1E293B]/60">
          <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"></span>
          <span class="truncate">Koordinat Valid: ${coordsFormatted}</span>
        </div>
        ${biOfficeProximityHtml}
        ${elementsHtml}
      </div>

      <div class="popup-actions grid grid-cols-2 gap-2 w-full min-w-0" style="display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; width: 100%; min-width: 0; box-sizing: border-box;">
        <button
          type="button"
          id="btn-protest-geoint-${p.id}"
          class="popup-btn-geoint w-full min-w-0 max-w-full py-2 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-blue-300 text-[11px] font-semibold flex items-center justify-center gap-1.5 border border-blue-500/25 transition-all cursor-pointer box-border text-center"
          style="width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box; white-space: normal; overflow-wrap: anywhere; text-align: center;"
        >
          <svg class="w-3.5 h-3.5 text-blue-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" />
            <path d="M12 12m-5 0a5 5 0 1 0 10 0a5 5 0 1 0 -10 0" />
            <line x1="12" y1="3" x2="12" y2="12" />
          </svg>
          <span class="truncate">GeoINT HUD</span>
        </button>
        <button
          type="button"
          id="btn-protest-popup-${p.id}"
          class="popup-btn-pantau w-full min-w-0 max-w-full py-2 px-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 shadow-lg shadow-blue-500/20 transition-all cursor-pointer box-border text-center"
          style="width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box; white-space: normal; overflow-wrap: anywhere; text-align: center;"
        >
          <span class="truncate">Pantau Situasi</span>
          <span class="shrink-0">→</span>
        </button>
      </div>
    </div>
  `;
}

export default function InteractiveMap({
  markers,
  provinces,
  selectedProvince,
  selectedCity,
  previewCamera,
  loadingMarkers = false,
  onMarkerClick,
  onClosePreview,
  onOpenFullDetail,
  onAddToMultiView,
  protestEvents,
  focusProtestEvent,
  onProtestMarkerClick,
  biOffices: externalBIOffices,
  onSelectBIOffice,
  showCctvMarkers: propShowCctvMarkers,
  showBiOfficeMarkers: propShowBiOfficeMarkers,
  showUnrasMarkers: propShowUnrasMarkers,
  onLayerVisibilityChange
}: InteractiveMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const clusterGroupRef = useRef<L.MarkerClusterGroup | null>(null);
  const plainLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const protestLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const biOfficeLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const biRadiusLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const unrasRadiusLayerGroupRef = useRef<L.LayerGroup | null>(null);

  const protestMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const biOfficeMarkersRef = useRef<Map<string, L.Marker>>(new Map());

  const onMarkerClickRef = useRef(onMarkerClick);
  onMarkerClickRef.current = onMarkerClick;
  const onProtestMarkerClickRef = useRef(onProtestMarkerClick);
  onProtestMarkerClickRef.current = onProtestMarkerClick;
  const onSelectBIOfficeRef = useRef(onSelectBIOffice);
  onSelectBIOfficeRef.current = onSelectBIOffice;

  const [initialVisibility] = useState<MapLayerVisibility>(() => getStoredLayerVisibility());
  const [showCctvMarkers, setShowCctvMarkers] = useState<boolean>(
    propShowCctvMarkers !== undefined ? propShowCctvMarkers : initialVisibility.cctv
  );
  const [showBIOfficeLayer, setShowBIOfficeLayer] = useState<boolean>(
    propShowBiOfficeMarkers !== undefined ? propShowBiOfficeMarkers : initialVisibility.biOffice
  );
  const [showProtestLayer, setShowProtestLayer] = useState<boolean>(
    propShowUnrasMarkers !== undefined ? propShowUnrasMarkers : initialVisibility.unras
  );

  const [isLayerMenuOpen, setIsLayerMenuOpen] = useState(false);
  const layerMenuRef = useRef<HTMLDivElement>(null);

  // Sync props when controlled from parent
  useEffect(() => {
    if (propShowCctvMarkers !== undefined) setShowCctvMarkers(propShowCctvMarkers);
  }, [propShowCctvMarkers]);

  useEffect(() => {
    if (propShowBiOfficeMarkers !== undefined) setShowBIOfficeLayer(propShowBiOfficeMarkers);
  }, [propShowBiOfficeMarkers]);

  useEffect(() => {
    if (propShowUnrasMarkers !== undefined) setShowProtestLayer(propShowUnrasMarkers);
  }, [propShowUnrasMarkers]);

  const handleUpdateVisibility = useCallback(
    (nextCctv: boolean, nextBiOffice: boolean, nextUnras: boolean) => {
      setShowCctvMarkers(nextCctv);
      setShowBIOfficeLayer(nextBiOffice);
      setShowProtestLayer(nextUnras);
      const nextState: MapLayerVisibility = {
        cctv: nextCctv,
        biOffice: nextBiOffice,
        unras: nextUnras
      };
      persistLayerVisibility(nextState);
      onLayerVisibilityChange?.(nextState);
    },
    [onLayerVisibilityChange]
  );

  const toggleLayer = useCallback(
    (layer: "cctv" | "biOffice" | "unras") => {
      if (layer === "cctv") {
        handleUpdateVisibility(!showCctvMarkers, showBIOfficeLayer, showProtestLayer);
      } else if (layer === "biOffice") {
        handleUpdateVisibility(showCctvMarkers, !showBIOfficeLayer, showProtestLayer);
      } else {
        handleUpdateVisibility(showCctvMarkers, showBIOfficeLayer, !showProtestLayer);
      }
    },
    [showCctvMarkers, showBIOfficeLayer, showProtestLayer, handleUpdateVisibility]
  );

  const handleShowAllLayers = useCallback(() => {
    handleUpdateVisibility(true, true, true);
  }, [handleUpdateVisibility]);

  const handleHideAllLayers = useCallback(() => {
    handleUpdateVisibility(false, false, false);
  }, [handleUpdateVisibility]);

  // Click outside and Escape handler for layer visibility dropdown menu
  useEffect(() => {
    if (!isLayerMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (layerMenuRef.current && !layerMenuRef.current.contains(e.target as Node)) {
        setIsLayerMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsLayerMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isLayerMenuOpen]);

  const [initialTacticalConfig] = useState<StoredTacticalMapConfig>(() => getStoredTacticalMapConfig());
  const [darkFilter, setDarkFilter] = useState(true);
  const [clustering, setClustering] = useState(true);
  const [isOfficeRadiusEnabled, setIsOfficeRadiusEnabled] = useState<boolean>(
    initialTacticalConfig.isOfficeRadiusEnabled
  );
  const [officeRadiusDistance, setOfficeRadiusDistance] = useState<number>(initialTacticalConfig.officeRadius); // 50, 100, 150, 200, 250 (meters)
  const [unrasRadiusDistance, setUnrasRadiusDistance] = useState<number>(initialTacticalConfig.unrasRadius); // 50, 100, 150, 200, 250 (meters)
  const [fetchedBIOffices, setFetchedBIOffices] = useState<BIOffice[]>([]);
  const [selectedGeoIntAsset, setSelectedGeoIntAsset] = useState<
    { type: "office"; office: BIOffice } | { type: "protest"; protest: ProtestEvent } | null
  >(null);
  const [isGeoIntHudOpen, setIsGeoIntHudOpen] = useState<boolean>(initialTacticalConfig.isHudOpen);
  const [mapZoom, setMapZoom] = useState(DEFAULT_TACTICAL_MAP_ZOOM);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isControlPanelOpen, setIsControlPanelOpen] = useState(false);
  const [openControlGroups, setOpenControlGroups] = useState({
    layerStyle: true,
    monitoring: true,
    navigation: false,
    cameraInfo: false
  });
  const toggleControlGroup = useCallback(
    (key: "layerStyle" | "monitoring" | "navigation" | "cameraInfo") => {
      setOpenControlGroups((prev) => ({ ...prev, [key]: !prev[key] }));
    },
    []
  );

  const hasManualAssetSelectionRef = useRef<boolean>(initialTacticalConfig.hasManualSelection);
  const initialTacticalCenterAppliedRef = useRef<boolean>(false);

  const handleToggleOfficeRadius = useCallback(() => {
    setIsOfficeRadiusEnabled((prev) => {
      const next = !prev;
      persistTacticalMapConfig({ isOfficeRadiusEnabled: next });
      return next;
    });
  }, []);

  const handleSetOfficeRadius = useCallback((nextRadius: number) => {
    const validOfficeRadii: readonly number[] = VALID_OFFICE_RADII_METERS;
    const sanitized = validOfficeRadii.includes(nextRadius) ? nextRadius : DEFAULT_OFFICE_RADIUS_METERS;
    setOfficeRadiusDistance(sanitized);
    persistTacticalMapConfig({ officeRadius: sanitized });
  }, []);

  const handleSetUnrasRadius = useCallback((nextRadius: number) => {
    const validUnrasRadii: readonly number[] = VALID_UNRAS_RADII_METERS;
    const sanitized = validUnrasRadii.includes(nextRadius) ? nextRadius : DEFAULT_UNRAS_RADIUS_METERS;
    setUnrasRadiusDistance(sanitized);
    persistTacticalMapConfig({ unrasRadius: sanitized });
  }, []);

  const handleSelectGeoIntAsset = useCallback(
    (
      nextAsset: { type: "office"; office: BIOffice } | { type: "protest"; protest: ProtestEvent },
      isManual: boolean = true
    ) => {
      if (isManual) {
        hasManualAssetSelectionRef.current = true;
      }
      setSelectedGeoIntAsset(nextAsset);
      persistTacticalMapConfig({
        selectedAssetType: nextAsset.type,
        selectedAssetId: nextAsset.type === "office" ? nextAsset.office.id : nextAsset.protest.id,
        hasManualSelection: isManual ? true : hasManualAssetSelectionRef.current
      });
    },
    []
  );

  // Load BI offices from API if not provided via props
  useEffect(() => {
    if (externalBIOffices && externalBIOffices.length > 0) return;
    let isMounted = true;
    fetch("/api/bi-offices")
      .then((res) => res.json())
      .then((json) => {
        if (isMounted && json.success && Array.isArray(json.data)) {
          setFetchedBIOffices(json.data);
        }
      })
      .catch((err) => console.warn("Could not fetch BI offices:", err));
    return () => {
      isMounted = false;
    };
  }, [externalBIOffices]);

  const allBIOffices = useMemo(() => {
    return externalBIOffices && externalBIOffices.length > 0 ? externalBIOffices : fetchedBIOffices;
  }, [externalBIOffices, fetchedBIOffices]);

  const kpbiHeadquarters = useMemo(() => {
    return findKpbiHeadquartersOffice(allBIOffices);
  }, [allBIOffices]);

  // Initialize Tactical HUD target & initial map center on Kantor Pusat Bank Indonesia (Jakarta)
  // Respects manual user selection across re-renders and refreshes; never auto-picks an UNRAS point by default.
  useEffect(() => {
    if (allBIOffices.length === 0) return;

    const stored = getStoredTacticalMapConfig();

    // 1. If operator previously manually selected a specific asset, restore it once without overwriting on subsequent renders
    if (!selectedGeoIntAsset && stored.hasManualSelection && stored.selectedAssetId) {
      if (stored.selectedAssetType === "office") {
        const matchedOffice = allBIOffices.find(
          (o) => o.id === stored.selectedAssetId || o.office_id === stored.selectedAssetId
        );
        if (matchedOffice && matchedOffice.latitude !== null && matchedOffice.longitude !== null) {
          setSelectedGeoIntAsset({ type: "office", office: matchedOffice });
          if (!initialTacticalCenterAppliedRef.current && mapRef.current && !focusProtestEvent && !selectedProvince && !selectedCity) {
            initialTacticalCenterAppliedRef.current = true;
            mapRef.current.setView([matchedOffice.latitude, matchedOffice.longitude], DEFAULT_TACTICAL_MAP_ZOOM);
            setMapZoom(DEFAULT_TACTICAL_MAP_ZOOM);
          }
          return;
        }
      } else if (stored.selectedAssetType === "protest" && protestEvents && protestEvents.length > 0) {
        const matchedProtest = protestEvents.find((p) => p.id === stored.selectedAssetId);
        if (matchedProtest && matchedProtest.validated_lat !== null && matchedProtest.validated_lng !== null) {
          setSelectedGeoIntAsset({ type: "protest", protest: matchedProtest });
          if (!initialTacticalCenterAppliedRef.current && mapRef.current && !focusProtestEvent && !selectedProvince && !selectedCity) {
            initialTacticalCenterAppliedRef.current = true;
            mapRef.current.setView([matchedProtest.validated_lat, matchedProtest.validated_lng], DEFAULT_TACTICAL_MAP_ZOOM);
            setMapZoom(DEFAULT_TACTICAL_MAP_ZOOM);
          }
          return;
        }
      }
    }

    // 2. Default behavior when no manual selection exists: center Tactical HUD & map on Kantor Pusat Bank Indonesia, Jakarta
    if (!selectedGeoIntAsset && !hasManualAssetSelectionRef.current && kpbiHeadquarters) {
      setSelectedGeoIntAsset({ type: "office", office: kpbiHeadquarters });
      if (
        !initialTacticalCenterAppliedRef.current &&
        mapRef.current &&
        kpbiHeadquarters.latitude !== null &&
        kpbiHeadquarters.longitude !== null &&
        !focusProtestEvent &&
        !selectedProvince &&
        !selectedCity
      ) {
        initialTacticalCenterAppliedRef.current = true;
        mapRef.current.setView([kpbiHeadquarters.latitude, kpbiHeadquarters.longitude], DEFAULT_TACTICAL_MAP_ZOOM);
        setMapZoom(DEFAULT_TACTICAL_MAP_ZOOM);
      }
    }
  }, [allBIOffices, kpbiHeadquarters, protestEvents, selectedGeoIntAsset, focusProtestEvent, selectedProvince, selectedCity]);

  // Strict coordinate validation:
  // latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180
  const validMarkers = useMemo(() => {
    const out: CompactMarker[] = [];
    for (let i = 0; i < markers.length; i++) {
      const m = markers[i];
      if (m && isValidLatLng(m[1], m[2])) {
        out.push(m);
      }
    }
    return out;
  }, [markers]);

  const onlineValidCount = useMemo(() => {
    let count = 0;
    for (let i = 0; i < validMarkers.length; i++) {
      if (validMarkers[i][3] === 1) count++;
    }
    return count;
  }, [validMarkers]);

  // Initialize Leaflet map once with OpenStreetMap tileLayer (no API keys, no CARTO)
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [-2.5489, 118.0149], // Center of Indonesia
      zoom: 5,
      minZoom: 4,
      maxZoom: 19,
      preferCanvas: true,
      zoomControl: false
    });

    L.control.zoom({ position: "bottomright" }).addTo(map);

    // Promote popupPane out of mapPane's CSS transform stacking context directly into .leaflet-container
    // so the UNRAS detail card (z-index: 50) stacks above map filters (25-35) and Tactical HUD (30),
    // while mapPane (z-index: 10) keeps tiles (1) and markers (10) below map filters.
    const mapPane = map.getPane("mapPane");
    const popupPane = map.getPane("popupPane");
    const leafletContainerEl = map.getContainer();
    let paneTransformObserver: MutationObserver | null = null;
    const syncPopupPaneTransform = () => {
      if (!mapPane || !popupPane) return;
      popupPane.style.transform = mapPane.style.transform;
      popupPane.classList.toggle("leaflet-zoom-anim", mapPane.classList.contains("leaflet-zoom-anim"));
      popupPane.classList.toggle("leaflet-pan-anim", mapPane.classList.contains("leaflet-pan-anim"));
    };

    if (mapPane && popupPane && leafletContainerEl && popupPane.parentElement === mapPane) {
      leafletContainerEl.appendChild(popupPane);
      syncPopupPaneTransform();
      map.on("move zoom viewreset moveend zoomend", syncPopupPaneTransform);
      if (typeof MutationObserver !== "undefined") {
        paneTransformObserver = new MutationObserver(syncPopupPaneTransform);
        paneTransformObserver.observe(mapPane, {
          attributes: true,
          attributeFilter: ["style", "class"]
        });
      }
    }

    // Official OpenStreetMap tile layer without any API key or CARTO dependency
    L.tileLayer(OSM_TILE_URL, {
      attribution: OSM_ATTRIBUTION,
      maxZoom: 19
    }).addTo(map);

    const clusterGroup = L.markerClusterGroup({
      chunkedLoading: false,
      maxClusterRadius: 55,
      disableClusteringAtZoom: 16,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      removeOutsideVisibleBounds: true,
      iconCreateFunction: (cluster) => {
        const count = cluster.getChildCount();
        const size = count >= 1000 ? 44 : count >= 100 ? 38 : 32;
        const label =
          count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count);
        return L.divIcon({
          html: `<div style="width:${size}px;height:${size}px;" class="rounded-full border-2 bg-[#0B0F17]/95 border-[#3B82F6] text-[#F3F6FB] font-mono font-bold text-[11px] flex items-center justify-center shadow-lg transition-transform hover:scale-110 tabular-nums">${label}</div>`,
          className: "cctv-cluster-icon",
          iconSize: L.point(size, size)
        });
      }
    });

    const plainGroup = L.layerGroup();
    const protestGroup = L.layerGroup();
    const biOfficeGroup = L.layerGroup();
    const biRadiusGroup = L.layerGroup();
    const unrasRadiusGroup = L.layerGroup();

    if (initialVisibility.cctv) map.addLayer(clusterGroup);
    if (initialVisibility.biOffice) {
      if (initialTacticalConfig.isOfficeRadiusEnabled) {
        map.addLayer(biRadiusGroup);
      }
      map.addLayer(biOfficeGroup);
    }
    if (initialVisibility.unras) {
      map.addLayer(unrasRadiusGroup);
      map.addLayer(protestGroup);
    }

    mapRef.current = map;
    clusterGroupRef.current = clusterGroup;
    plainLayerGroupRef.current = plainGroup;
    protestLayerGroupRef.current = protestGroup;
    biOfficeLayerGroupRef.current = biOfficeGroup;
    biRadiusLayerGroupRef.current = biRadiusGroup;
    unrasRadiusLayerGroupRef.current = unrasRadiusGroup;

    map.on("zoomend", () => {
      setMapZoom(map.getZoom());
    });

    // Automatically invalidate map size when container or navigation resizes
    const containerEl = mapContainerRef.current;
    let resizeObs: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && containerEl) {
      resizeObs = new ResizeObserver(() => {
        map.invalidateSize({ animate: false });
      });
      resizeObs.observe(containerEl);
    }

    const handleWinResize = () => {
      map.invalidateSize({ animate: false });
    };
    window.addEventListener("resize", handleWinResize);

    return () => {
      window.removeEventListener("resize", handleWinResize);
      resizeObs?.disconnect();
      paneTransformObserver?.disconnect();
      map.off("move zoom viewreset moveend zoomend", syncPopupPaneTransform);
      clusterGroup.clearLayers();
      plainGroup.clearLayers();
      protestGroup.clearLayers();
      biOfficeGroup.clearLayers();
      biRadiusGroup.clearLayers();
      unrasRadiusGroup.clearLayers();

      if (map.hasLayer(clusterGroup)) map.removeLayer(clusterGroup);
      if (map.hasLayer(plainGroup)) map.removeLayer(plainGroup);
      if (map.hasLayer(protestGroup)) map.removeLayer(protestGroup);
      if (map.hasLayer(biOfficeGroup)) map.removeLayer(biOfficeGroup);
      if (map.hasLayer(biRadiusGroup)) map.removeLayer(biRadiusGroup);
      if (map.hasLayer(unrasRadiusGroup)) map.removeLayer(unrasRadiusGroup);

      map.remove();
      mapRef.current = null;
      clusterGroupRef.current = null;
      plainLayerGroupRef.current = null;
      protestLayerGroupRef.current = null;
      biOfficeLayerGroupRef.current = null;
      biRadiusLayerGroupRef.current = null;
      unrasRadiusLayerGroupRef.current = null;
    };
  }, []);

  // Synchronize markers into Leaflet MarkerClusterGroup with React-controlled cancellable batches
  useEffect(() => {
    const map = mapRef.current;
    const clusterGroup = clusterGroupRef.current;
    const plainGroup = plainLayerGroupRef.current;
    if (!map || !clusterGroup || !plainGroup) return;

    let cancelled = false;
    let batchTimer: number | null = null;

    clusterGroup.clearLayers();
    plainGroup.clearLayers();

    if (validMarkers.length === 0) {
      return;
    }

    if (clustering) {
      if (map.hasLayer(plainGroup)) map.removeLayer(plainGroup);
      if (showCctvMarkers && !map.hasLayer(clusterGroup)) map.addLayer(clusterGroup);

      const BATCH_SIZE = 4000;
      let offset = 0;

      const enqueueBatch = () => {
        if (cancelled || mapRef.current !== map) {
          return;
        }
        const end = Math.min(offset + BATCH_SIZE, validMarkers.length);
        const batch: L.Marker[] = new Array(end - offset);
        for (let i = offset; i < end; i++) {
          const m = validMarkers[i];
          const isOnline = m[3] === 1;
          const marker = L.marker([m[1], m[2]], {
            icon: isOnline ? ONLINE_MARKER_ICON : OFFLINE_MARKER_ICON
          });
          marker.bindTooltip(
            `${m[0]} • ${isOnline ? "ONLINE" : "OFFLINE"}`,
            { direction: "top", offset: [0, -6] }
          );
          marker.on("click", () => {
            const cam = markerTupleToCamera(m);
            onMarkerClickRef.current(cam.id, cam);
          });
          batch[i - offset] = marker;
        }

        clusterGroup.addLayers(batch);
        offset = end;
        if (offset < validMarkers.length && !cancelled) {
          batchTimer = window.setTimeout(enqueueBatch, 16);
        }
      };

      enqueueBatch();
    } else {
      if (map.hasLayer(clusterGroup)) map.removeLayer(clusterGroup);
      if (showCctvMarkers && !map.hasLayer(plainGroup)) map.addLayer(plainGroup);

      // When unclustered, render circleMarkers on canvas for high performance
      const limit = Math.min(validMarkers.length, 3000);
      for (let i = 0; i < limit; i++) {
        const m = validMarkers[i];
        const isOnline = m[3] === 1;
        const circle = L.circleMarker([m[1], m[2]], {
          radius: 5.5,
          fillColor: isOnline ? "#10b981" : "#ef4444",
          color: "#07090D",
          weight: 1.5,
          fillOpacity: 0.92
        });
        circle.bindTooltip(
          `${m[0]} • ${isOnline ? "ONLINE" : "OFFLINE"}`,
          { direction: "top", offset: [0, -6] }
        );
        circle.on("click", () => {
          const cam = markerTupleToCamera(m);
          onMarkerClickRef.current(cam.id, cam);
        });
        circle.addTo(plainGroup);
      }
    }

    return () => {
      cancelled = true;
      if (batchTimer !== null) {
        window.clearTimeout(batchTimer);
      }
    };
  }, [validMarkers, clustering]);

  // Detach or attach CCTV marker layer groups dynamically without rebuilding markers
  useEffect(() => {
    const map = mapRef.current;
    const clusterGroup = clusterGroupRef.current;
    const plainGroup = plainLayerGroupRef.current;
    if (!map || !clusterGroup || !plainGroup) return;

    if (!showCctvMarkers) {
      if (map.hasLayer(clusterGroup)) map.removeLayer(clusterGroup);
      if (map.hasLayer(plainGroup)) map.removeLayer(plainGroup);
    } else {
      if (clustering) {
        if (map.hasLayer(plainGroup)) map.removeLayer(plainGroup);
        if (!map.hasLayer(clusterGroup)) map.addLayer(clusterGroup);
      } else {
        if (map.hasLayer(clusterGroup)) map.removeLayer(clusterGroup);
        if (!map.hasLayer(plainGroup)) map.addLayer(plainGroup);
      }
    }
  }, [showCctvMarkers, clustering]);

  // Fly to selected province or city when filter changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (selectedCity && validMarkers.length > 0) {
      const first = validMarkers[0];
      if (first && isValidLatLng(first[1], first[2])) {
        map.flyTo([first[1], first[2]], 12, { duration: 1.0 });
        return;
      }
    }

    if (!selectedProvince) return;
    const prov = provinces.find(
      (p) =>
        p.id === selectedProvince ||
        p.slug === selectedProvince ||
        p.name === selectedProvince
    );
    if (prov && isValidLatLng(prov.lat, prov.lng)) {
      map.flyTo([prov.lat, prov.lng], 8, { duration: 1.1 });
    }
  }, [selectedProvince, selectedCity, provinces, validMarkers]);

  // Fly to previewCamera when a map marker is clicked
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !previewCamera) return;
    if (!isValidLatLng(previewCamera.latitude, previewCamera.longitude)) return;
    map.flyTo([previewCamera.latitude, previewCamera.longitude], 15, {
      duration: 0.85
    });
  }, [previewCamera]);

  // Fly to focusProtestEvent when selected from dashboard or URL
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusProtestEvent) return;
    if (
      focusProtestEvent.validated_lat === null ||
      focusProtestEvent.validated_lng === null ||
      !isValidLatLng(focusProtestEvent.validated_lat, focusProtestEvent.validated_lng)
    ) {
      return;
    }

    if (!showProtestLayer) {
      handleUpdateVisibility(showCctvMarkers, showBIOfficeLayer, true);
    } else {
      setShowProtestLayer(true);
    }
    map.flyTo([focusProtestEvent.validated_lat, focusProtestEvent.validated_lng], 16, {
      duration: 1.0
    });

    const timer = setTimeout(() => {
      const marker = protestMarkersRef.current.get(focusProtestEvent.id);
      if (marker) {
        marker.openPopup();
      }
    }, 700);

    return () => clearTimeout(timer);
  }, [focusProtestEvent]);

  // Render Protest Markers with strict coordinate validation & interactive popups
  useEffect(() => {
    const group = protestLayerGroupRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();
    protestMarkersRef.current.clear();

    if (!showProtestLayer) {
      if (map.hasLayer(group)) map.removeLayer(group);
      return;
    }

    if (!map.hasLayer(group)) {
      map.addLayer(group);
    }

    if (!protestEvents || protestEvents.length === 0) return;

    for (const p of protestEvents) {
      if (
        p.validated_lat === null ||
        p.validated_lng === null ||
        !isValidLatLng(p.validated_lat, p.validated_lng)
      ) {
        continue; // Unmapped protests MUST NOT be plotted on the live map
      }

      // Calculate nearest verified BI Office
      let nearestOffice: { office: BIOffice; distanceMeters: number } | null = null;
      let minOfficeDist = Infinity;
      for (const off of allBIOffices) {
        if (off.latitude !== null && off.longitude !== null && off.validation_status === "verified") {
          const d = calculateHaversineDistanceMeters(p.validated_lat, p.validated_lng, off.latitude, off.longitude);
          if (d < minOfficeDist) {
            minOfficeDist = d;
            nearestOffice = { office: off, distanceMeters: d };
          }
        }
      }

      const statusMeta = getProtestStatusMeta(p.status);
      const crowdCount = p.actual_crowd_size || p.estimasi_massa_source;
      const crowdText = crowdCount
        ? `${crowdCount.toLocaleString("id-ID")} org`
        : "Massa belum terdata";

      const icon = createProtestMarkerIcon(p.status);

      const marker = L.marker([p.validated_lat, p.validated_lng], {
        icon,
        zIndexOffset: p.status === "ongoing" ? 3500 : 3000
      });

      marker.bindTooltip(
        `[${statusMeta.label.toUpperCase()}] ${p.isu_tuntutan} • ${crowdText}`,
        { direction: "top", offset: [0, -18] }
      );

      marker.bindPopup(createProtestPopupHtml(p, nearestOffice), {
        className: "scc-leaflet-protest-popup",
        maxWidth: 360,
        minWidth: 280,
        autoPan: true,
        autoPanPadding: [16, 16]
      });

      marker.on("popupopen", () => {
        const btnDetail = document.getElementById(`btn-protest-popup-${p.id}`);
        if (btnDetail) {
          btnDetail.onclick = (e) => {
            e.stopPropagation();
            e.preventDefault();
            marker.closePopup();
            onProtestMarkerClickRef.current?.(p);
          };
        }
        const btnGeoInt = document.getElementById(`btn-protest-geoint-${p.id}`);
        if (btnGeoInt) {
          btnGeoInt.onclick = (e) => {
            e.stopPropagation();
            e.preventDefault();
            marker.closePopup();
            handleSelectGeoIntAsset({ type: "protest", protest: p }, true);
            setIsGeoIntHudOpen(true);
            persistTacticalMapConfig({ isHudOpen: true });
          };
        }
      });

      protestMarkersRef.current.set(p.id, marker);
      group.addLayer(marker);
    }
  }, [protestEvents, showProtestLayer, allBIOffices]);

  // Render Bank Indonesia Office Markers
  useEffect(() => {
    const group = biOfficeLayerGroupRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();
    biOfficeMarkersRef.current.clear();

    if (!showBIOfficeLayer) {
      if (map.hasLayer(group)) map.removeLayer(group);
      return;
    }

    if (!map.hasLayer(group)) {
      map.addLayer(group);
    }

    for (const off of allBIOffices) {
      if (
        off.latitude === null ||
        off.longitude === null ||
        off.validation_status !== "verified" ||
        !isValidLatLng(off.latitude, off.longitude)
      ) {
        continue;
      }

      // Find nearest active UNRAS event within 15 km
      let nearestProtest: { event: ProtestEvent; distanceMeters: number } | null = null;
      let minProtestDist = Infinity;
      if (protestEvents) {
        for (const pr of protestEvents) {
          if (pr.validated_lat !== null && pr.validated_lng !== null) {
            const d = calculateHaversineDistanceMeters(off.latitude, off.longitude, pr.validated_lat, pr.validated_lng);
            if (d < minProtestDist && d <= 15000) {
              minProtestDist = d;
              nearestProtest = { event: pr, distanceMeters: d };
            }
          }
        }
      }

      const isSelected = selectedGeoIntAsset?.type === "office" && selectedGeoIntAsset.office.id === off.id;
      const icon = createBIOfficeMarkerIcon(off.office_type, isSelected);

      const marker = L.marker([off.latitude, off.longitude], {
        icon,
        zIndexOffset: off.office_type === "Kantor Pusat" ? 4000 : off.office_type === "KOPERBI IKN" ? 3800 : 3600
      });

      marker.bindTooltip(
        `[${off.office_type.toUpperCase()}] ${off.office_name}`,
        { direction: "top", offset: [0, -18] }
      );

      marker.bindPopup(createBIOfficePopupHtml(off, nearestProtest), {
        className: "scc-leaflet-bi-popup",
        maxWidth: 300,
        minWidth: 260,
        autoPan: true,
        autoPanPadding: [16, 16]
      });

      marker.on("click", () => {
        onSelectBIOfficeRef.current?.(off);
      });

      marker.on("popupopen", () => {
        const btn = document.getElementById(`btn-bi-office-hud-${off.id}`);
        if (btn) {
          btn.onclick = (e) => {
            e.stopPropagation();
            e.preventDefault();
            marker.closePopup();
            handleSelectGeoIntAsset({ type: "office", office: off }, true);
            setIsGeoIntHudOpen(true);
            persistTacticalMapConfig({ isHudOpen: true });
          };
        }
      });

      biOfficeMarkersRef.current.set(off.id, marker);
      group.addLayer(marker);
    }
  }, [allBIOffices, showBIOfficeLayer, protestEvents, selectedGeoIntAsset]);

  // Render Bank Indonesia Office Radius Rings (only when enabled; radius in meters: 50, 100, 150, 200, 250)
  useEffect(() => {
    const group = biRadiusLayerGroupRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();

    const validOfficeRadii: readonly number[] = VALID_OFFICE_RADII_METERS;
    if (!showBIOfficeLayer || !isOfficeRadiusEnabled || !validOfficeRadii.includes(officeRadiusDistance)) {
      if (map.hasLayer(group)) map.removeLayer(group);
      return;
    }

    if (!map.hasLayer(group)) {
      map.addLayer(group);
    }

    // Zoom threshold: only render all circles if zoom >= 7 OR render selected office circle
    const selectedOfficeId = selectedGeoIntAsset?.type === "office" ? selectedGeoIntAsset.office.id : null;

    for (const off of allBIOffices) {
      if (
        off.latitude === null ||
        off.longitude === null ||
        off.validation_status !== "verified" ||
        !isValidLatLng(off.latitude, off.longitude)
      ) {
        continue;
      }

      const isSelected = selectedOfficeId === off.id;
      // Skip if zoom < 7 unless this office is selected
      if (mapZoom < 7 && !isSelected) {
        continue;
      }

      const isHeadquarters = off.office_type === "Kantor Pusat";
      const circle = L.circle([off.latitude, off.longitude], {
        radius: officeRadiusDistance,
        color: isHeadquarters ? "#F59E0B" : isSelected ? "#38BDF8" : "#0284C7",
        weight: isSelected || isHeadquarters ? 2.5 : 1.5,
        dashArray: "4, 4",
        fillColor: isHeadquarters ? "#D97706" : "#0284C7",
        fillOpacity: isSelected ? 0.18 : isHeadquarters ? 0.12 : 0.08,
        interactive: false
      });
      group.addLayer(circle);
    }
  }, [allBIOffices, showBIOfficeLayer, isOfficeRadiusEnabled, officeRadiusDistance, mapZoom, selectedGeoIntAsset]);

  // Render UNRAS Radius Rings (radius in meters: 50, 100, 150, 200, 250)
  useEffect(() => {
    const group = unrasRadiusLayerGroupRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();

    const validUnrasRadii: readonly number[] = VALID_UNRAS_RADII_METERS;
    if (!showProtestLayer || !validUnrasRadii.includes(unrasRadiusDistance) || !protestEvents) {
      if (map.hasLayer(group)) map.removeLayer(group);
      return;
    }

    if (!map.hasLayer(group)) {
      map.addLayer(group);
    }

    const selectedProtestId = selectedGeoIntAsset?.type === "protest" ? selectedGeoIntAsset.protest.id : null;

    for (const p of protestEvents) {
      if (
        p.validated_lat === null ||
        p.validated_lng === null ||
        !isValidLatLng(p.validated_lat, p.validated_lng)
      ) {
        continue;
      }

      const isSelected = selectedProtestId === p.id;
      // Skip if zoom < 7 unless this event is selected
      if (mapZoom < 7 && !isSelected) {
        continue;
      }

      const circle = L.circle([p.validated_lat, p.validated_lng], {
        radius: unrasRadiusDistance,
        color: isSelected ? "#F87171" : "#EF4444",
        weight: isSelected ? 2.5 : 1.5,
        dashArray: "4, 4",
        fillColor: "#DC2626",
        fillOpacity: isSelected ? 0.15 : 0.08,
        interactive: false
      });
      group.addLayer(circle);
    }
  }, [protestEvents, showProtestLayer, unrasRadiusDistance, mapZoom, selectedGeoIntAsset]);

  const handleResetView = () => {
    hasManualAssetSelectionRef.current = false;
    setIsOfficeRadiusEnabled(DEFAULT_OFFICE_RADIUS_ENABLED);
    setOfficeRadiusDistance(DEFAULT_OFFICE_RADIUS_METERS);
    setUnrasRadiusDistance(DEFAULT_UNRAS_RADIUS_METERS);
    setIsGeoIntHudOpen(DEFAULT_TACTICAL_HUD_OPEN);

    const targetKpbi = kpbiHeadquarters || findKpbiHeadquartersOffice(allBIOffices);
    if (targetKpbi && targetKpbi.latitude !== null && targetKpbi.longitude !== null) {
      setSelectedGeoIntAsset({ type: "office", office: targetKpbi });
      persistTacticalMapConfig({
        isOfficeRadiusEnabled: DEFAULT_OFFICE_RADIUS_ENABLED,
        officeRadius: DEFAULT_OFFICE_RADIUS_METERS,
        unrasRadius: DEFAULT_UNRAS_RADIUS_METERS,
        selectedAssetType: "office",
        selectedAssetId: targetKpbi.id,
        isHudOpen: DEFAULT_TACTICAL_HUD_OPEN,
        hasManualSelection: false
      });
      mapRef.current?.flyTo([targetKpbi.latitude, targetKpbi.longitude], DEFAULT_TACTICAL_MAP_ZOOM, { duration: 1.0 });
    } else {
      persistTacticalMapConfig({ ...DEFAULT_TACTICAL_MAP_CONFIG });
      mapRef.current?.flyTo([-2.5489, 118.0149], 5, { duration: 1.0 });
    }
  };

  const handleLocateMe = () => {
    if (!navigator.geolocation || !mapRef.current) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (isValidLatLng(pos.coords.latitude, pos.coords.longitude)) {
          mapRef.current?.flyTo(
            [pos.coords.latitude, pos.coords.longitude],
            13,
            { duration: 1.2 }
          );
        }
      },
      () => {}
    );
  };

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      mapRef.current?.invalidateSize({ animate: false });
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  const toggleFullscreen = () => {
    const el = wrapRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  return (
    <div
      ref={wrapRef}
      data-testid="map-container"
      style={{ position: "relative", isolation: "isolate", zIndex: 0 }}
      className={`map-container relative z-0 w-full h-full min-h-[200px] bg-[#07090D] rounded-2xl overflow-hidden border border-[var(--border-default)] shadow-[var(--shadow-card)] ${
        darkFilter ? "osm-dark-tiles" : ""
      }`}
    >
      {/* Map Canvas (no isolated stacking context on .leaflet-container so popupPane z-50 interleaves above controls z-25..35) */}
      <div
        ref={mapContainerRef}
        className="w-full h-full min-h-[200px]"
      />

      {/* Responsive Collapsible Map Control Panel (Layer 3: z-index: 25 inside isolated map container, below UNRAS detail card at z-index: 50) */}
      <div
        data-testid="map-controls-bar"
        style={{ zIndex: 25 }}
        onClick={(e) => e.stopPropagation()}
        className="absolute top-2.5 inset-x-2.5 z-[25] flex items-start justify-between gap-2 pointer-events-none"
      >
        {/* Top-Left: Compact Collapsible Control Trigger + Camera Counter */}
        <div className="flex flex-col items-start gap-2 pointer-events-auto max-w-[calc(100%-3rem)] min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="map-controls-toggle"
              aria-expanded={isControlPanelOpen}
              aria-controls="map-control-panel-body"
              onClick={() => setIsControlPanelOpen((o) => !o)}
              title={isControlPanelOpen ? "Tutup Panel Kontrol Peta" : "Buka Panel Kontrol Peta"}
              className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] sm:text-xs 2xl:text-[13px] font-semibold border transition-all shadow-lg flex items-center gap-1.5 cursor-pointer ${
                isControlPanelOpen
                  ? "bg-[#1E3A8A]/[0.97] border-blue-400/70 text-white"
                  : "bg-[#0F172A]/[0.95] border-slate-700/90 text-slate-100 hover:border-sky-400/70"
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>Map Controls</span>
              <span className="inline-flex items-center gap-1 font-mono text-[10px] px-1.5 py-0.5 rounded-full bg-slate-800/90 text-sky-200 border border-slate-600/80 tabular-nums">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                {(showCctvMarkers ? 1 : 0) + (showBIOfficeLayer ? 1 : 0) + (showProtestLayer ? 1 : 0)}/3
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-300 transition-transform duration-200 ${
                  isControlPanelOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            <div
              data-testid="map-camera-counter"
              className="px-2.5 py-1.5 rounded-xl bg-[#0F172A]/[0.95] border border-slate-700/90 text-[11px] 2xl:text-xs flex items-center gap-1.5 shadow-lg"
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  !showCctvMarkers
                    ? "bg-slate-400"
                    : loadingMarkers
                    ? "bg-amber-400 animate-ping"
                    : "bg-emerald-400 animate-pulse"
                }`}
              />
              <span
                className={`font-semibold font-mono tabular-nums ${
                  showCctvMarkers ? "text-slate-50" : "text-slate-400 line-through decoration-slate-500"
                }`}
              >
                {validMarkers.length.toLocaleString("id-ID")}
              </span>
              <span className="text-slate-300 hidden xs:inline">
                {showCctvMarkers ? "kamera" : "sembunyi"}
              </span>
              <span className="hidden sm:inline text-[11px] text-emerald-400 font-mono tabular-nums border-l border-slate-700 pl-1.5">
                {onlineValidCount.toLocaleString("id-ID")} Online
              </span>
            </div>
          </div>

          {/* Expanded Grouped Control Panel (Floating on Desktop/TV, Compact Bottom Sheet on Mobile) */}
          {isControlPanelOpen && (
            <div
              id="map-control-panel-body"
              data-testid="map-control-panel"
              role="region"
              aria-label="Panel Kontrol Peta"
              className="w-[310px] sm:w-[340px] 2xl:w-[380px] max-h-[calc(100vh-12rem)] sm:max-h-[340px] 2xl:max-h-[410px] overflow-y-auto rounded-2xl bg-[#08101e]/[0.96] backdrop-blur-xl border border-sky-500/25 shadow-2xl p-2.5 space-y-2 text-xs max-sm:fixed max-sm:inset-x-3 max-sm:bottom-3 max-sm:w-auto max-sm:max-h-[58dvh] max-sm:z-[40]"
            >
              {/* Mobile Sheet Header */}
              <div className="flex sm:hidden items-center justify-between pb-1.5 border-b border-slate-700/70">
                <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-sky-300">
                  Map Controls
                </span>
                <button
                  type="button"
                  onClick={() => setIsControlPanelOpen(false)}
                  aria-label="Tutup Panel Kontrol Peta"
                  className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* GROUP A: LAYER & MAP STYLE */}
              <div data-testid="control-group-layer-style" className="rounded-xl border border-slate-700/70 bg-[#0d172a]/80 overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleControlGroup("layerStyle")}
                  aria-expanded={openControlGroups.layerStyle}
                  className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  <span className="text-[10px] 2xl:text-[11px] font-mono font-bold uppercase tracking-wider text-sky-300">
                    Layer &amp; Gaya Peta
                  </span>
                  <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${openControlGroups.layerStyle ? "rotate-180" : ""}`} />
                </button>
                {openControlGroups.layerStyle && (
                  <div className="px-2.5 pb-2.5 pt-1 space-y-2 border-t border-slate-800/80">
                    <div
                      data-testid="osm-basemap-switcher"
                      className="grid grid-cols-2 gap-1 bg-[#070d18] border border-slate-700/80 rounded-lg p-1"
                    >
                      <button
                        type="button"
                        data-testid="osm-dark-btn"
                        onClick={() => setDarkFilter(true)}
                        className={`px-2 py-1 rounded-md text-[11px] 2xl:text-xs font-medium transition-colors cursor-pointer ${
                          darkFilter ? "bg-[#3B82F6] text-white" : "text-slate-300 hover:text-white"
                        }`}
                      >
                        OSM Gelap
                      </button>
                      <button
                        type="button"
                        data-testid="osm-standard-btn"
                        onClick={() => setDarkFilter(false)}
                        className={`px-2 py-1 rounded-md text-[11px] 2xl:text-xs font-medium transition-colors cursor-pointer ${
                          !darkFilter ? "bg-[#3B82F6] text-white" : "text-slate-300 hover:text-white"
                        }`}
                      >
                        OSM Standar
                      </button>
                    </div>

                    <div className="flex items-center justify-between px-0.5 text-[10px]">
                      <span className="font-mono uppercase text-slate-400">Visibilitas Layer</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          data-testid="layer-show-all-btn"
                          onClick={handleShowAllLayers}
                          className="text-blue-400 hover:text-blue-300 cursor-pointer"
                        >
                          Semua
                        </button>
                        <span className="text-slate-600">•</span>
                        <button
                          type="button"
                          data-testid="layer-hide-all-btn"
                          onClick={handleHideAllLayers}
                          className="text-slate-400 hover:text-slate-200 cursor-pointer"
                        >
                          Sembunyikan
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <button
                        type="button"
                        data-testid="toggle-cctv-layer"
                        onClick={() => toggleLayer("cctv")}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                          showCctvMarkers ? "bg-[#3B82F6]/15 text-white" : "text-slate-400 hover:bg-white/5"
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-2 h-2 rounded-full bg-[#3B82F6] shrink-0" />
                          <span className="font-medium text-[11px] 2xl:text-xs truncate">Titik Kamera CCTV</span>
                        </div>
                        {showCctvMarkers ? <Check className="w-3.5 h-3.5 text-blue-400 shrink-0" /> : <EyeOff className="w-3.5 h-3.5 text-slate-500 shrink-0" />}
                      </button>

                      <button
                        type="button"
                        data-testid="toggle-bioffice-layer"
                        onClick={() => toggleLayer("biOffice")}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                          showBIOfficeLayer ? "bg-emerald-500/15 text-white" : "text-slate-400 hover:bg-white/5"
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                          <span className="font-medium text-[11px] 2xl:text-xs truncate">
                            Kantor BI KP/KPw ({allBIOffices.filter((o) => o.validation_status === "verified").length})
                          </span>
                        </div>
                        {showBIOfficeLayer ? <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> : <EyeOff className="w-3.5 h-3.5 text-slate-500 shrink-0" />}
                      </button>

                      <button
                        type="button"
                        data-testid="toggle-unras-layer"
                        onClick={() => toggleLayer("unras")}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                          showProtestLayer ? "bg-red-500/15 text-white" : "text-slate-400 hover:bg-white/5"
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />
                          <span className="font-medium text-[11px] 2xl:text-xs truncate">
                            Titik UNRAS ({protestEvents ? protestEvents.filter((p) => p.validated_lat !== null && p.validated_lng !== null && isValidLatLng(p.validated_lat, p.validated_lng)).length : 0})
                          </span>
                        </div>
                        {showProtestLayer ? <Check className="w-3.5 h-3.5 text-red-400 shrink-0" /> : <EyeOff className="w-3.5 h-3.5 text-slate-500 shrink-0" />}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* GROUP B: MONITORING & SITUATIONAL SETTINGS */}
              <div data-testid="control-group-monitoring" className="rounded-xl border border-slate-700/70 bg-[#0d172a]/80 overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleControlGroup("monitoring")}
                  aria-expanded={openControlGroups.monitoring}
                  className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  <span className="text-[10px] 2xl:text-[11px] font-mono font-bold uppercase tracking-wider text-sky-300">
                    Pemantauan &amp; Situasional
                  </span>
                  <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${openControlGroups.monitoring ? "rotate-180" : ""}`} />
                </button>
                {openControlGroups.monitoring && (
                  <div className="px-2.5 pb-2.5 pt-1 space-y-1.5 border-t border-slate-800/80">
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setClustering((c) => !c)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] 2xl:text-xs font-medium border transition-colors cursor-pointer ${
                          clustering
                            ? "bg-[#1E3A8A]/90 border-blue-400/70 text-white"
                            : "bg-[#070d18] border-slate-700 text-slate-300 hover:text-white"
                        }`}
                      >
                        Cluster: {clustering ? "ON" : "OFF"}
                      </button>

                      <button
                        type="button"
                        data-testid="btn-tactical-hud"
                        title="Menampilkan overlay informasi dan elemen situasional taktis pada peta."
                        onClick={() => {
                          if (!selectedGeoIntAsset) {
                            const defaultKpbi = kpbiHeadquarters || findKpbiHeadquartersOffice(allBIOffices);
                            if (defaultKpbi) {
                              handleSelectGeoIntAsset({ type: "office", office: defaultKpbi }, false);
                            }
                          }
                          setIsGeoIntHudOpen((o) => {
                            const next = !o;
                            persistTacticalMapConfig({ isHudOpen: next });
                            return next;
                          });
                        }}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] 2xl:text-xs font-semibold border transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                          isGeoIntHudOpen
                            ? "bg-blue-600 border-blue-400 text-white"
                            : "bg-[#070d18] border-slate-700 text-blue-300 hover:text-white"
                        }`}
                      >
                        <Radar className={`w-3.5 h-3.5 ${isGeoIntHudOpen ? "animate-spin" : ""}`} />
                        <span>Tactical HUD</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      data-testid="btn-radius-unras"
                      onClick={() => {
                        const nextMap: Record<number, number> = { 50: 100, 100: 150, 150: 200, 200: 250, 250: 50 };
                        handleSetUnrasRadius(nextMap[unrasRadiusDistance] ?? DEFAULT_UNRAS_RADIUS_METERS);
                      }}
                      title="Mengatur jarak analisis dari titik kejadian unjuk rasa."
                      className={`w-full px-2.5 py-1.5 rounded-lg text-[11px] 2xl:text-xs font-medium border transition-all flex items-center justify-between cursor-pointer bg-[#450A0A]/80 border-red-400/60 text-red-100 hover:bg-[#7F1D1D]/80 ${
                        !showProtestLayer ? "opacity-75" : ""
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-red-400 shrink-0" />
                        <span>Radius UNRAS</span>
                      </span>
                      <span className="font-mono font-bold text-white tabular-nums">{unrasRadiusDistance} m</span>
                    </button>

                    <div
                      data-testid="bi-radius-control-group"
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] 2xl:text-xs font-medium border transition-all flex items-center justify-between gap-2 ${
                        isOfficeRadiusEnabled
                          ? "bg-[#064E3B]/80 border-emerald-400/60 text-emerald-100"
                          : "bg-[#070d18] border-slate-700 text-slate-300"
                      } ${!showBIOfficeLayer ? "opacity-75" : ""}`}
                    >
                      <button
                        type="button"
                        data-testid="btn-radius-bi"
                        onClick={handleToggleOfficeRadius}
                        title="Mengatur jarak pemantauan dari lokasi kantor BI."
                        className="flex items-center gap-1.5 cursor-pointer hover:text-white min-w-0"
                      >
                        <Building2 className={`w-3.5 h-3.5 shrink-0 ${isOfficeRadiusEnabled ? "text-emerald-400" : "text-slate-400"}`} />
                        <span className="truncate">Radius BI</span>
                        <span className={`font-mono font-bold px-1 py-0.5 rounded text-[10px] ${
                          isOfficeRadiusEnabled ? "bg-emerald-500/25 text-emerald-300" : "bg-white/5 text-slate-400"
                        }`}>
                          {isOfficeRadiusEnabled ? "ON" : "OFF"}
                        </span>
                      </button>
                      <select
                        data-testid="select-radius-bi"
                        aria-label="Pilih Radius Pemantauan BI dalam meter"
                        value={officeRadiusDistance}
                        onChange={(e) => handleSetOfficeRadius(Number(e.target.value))}
                        className="bg-[#0B101D] text-white font-mono font-bold text-[11px] rounded-md px-1.5 py-0.5 border border-white/10 focus:outline-none focus:border-emerald-400 cursor-pointer tabular-nums"
                      >
                        {VALID_OFFICE_RADII_METERS.map((r) => (
                          <option key={r} value={r} className="bg-[#0B101D] text-white">
                            {r} m
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {/* GROUP C: MAP NAVIGATION */}
              <div data-testid="control-group-navigation" className="rounded-xl border border-slate-700/70 bg-[#0d172a]/80 overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleControlGroup("navigation")}
                  aria-expanded={openControlGroups.navigation}
                  className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  <span className="text-[10px] 2xl:text-[11px] font-mono font-bold uppercase tracking-wider text-sky-300">
                    Navigasi Peta (Z{mapZoom})
                  </span>
                  <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${openControlGroups.navigation ? "rotate-180" : ""}`} />
                </button>
                {openControlGroups.navigation && (
                  <div className="px-2.5 pb-2.5 pt-1 grid grid-cols-2 gap-1.5 border-t border-slate-800/80">
                    <button
                      type="button"
                      onClick={handleLocateMe}
                      title="Lokasi Saya"
                      className="px-2.5 py-1.5 rounded-lg bg-[#070d18] border border-slate-700 text-slate-200 hover:text-white hover:border-sky-400/60 text-[11px] 2xl:text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <Navigation className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span>Lokasi Saya</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleResetView}
                      title="Reset Peta Indonesia"
                      className="px-2.5 py-1.5 rounded-lg bg-[#070d18] border border-slate-700 text-slate-200 hover:text-white hover:border-sky-400/60 text-[11px] 2xl:text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span>Reset Peta</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => mapRef.current?.zoomIn()}
                      title="Perbesar Peta"
                      className="px-2.5 py-1.5 rounded-lg bg-[#070d18] border border-slate-700 text-slate-200 hover:text-white hover:border-sky-400/60 text-[11px] 2xl:text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <ZoomIn className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                      <span>Perbesar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => mapRef.current?.zoomOut()}
                      title="Perkecil Peta"
                      className="px-2.5 py-1.5 rounded-lg bg-[#070d18] border border-slate-700 text-slate-200 hover:text-white hover:border-sky-400/60 text-[11px] 2xl:text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <ZoomOut className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                      <span>Perkecil</span>
                    </button>
                  </div>
                )}
              </div>

              {/* GROUP D: CAMERA INFORMATION */}
              <div data-testid="control-group-camera-info" className="rounded-xl border border-slate-700/70 bg-[#0d172a]/80 overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleControlGroup("cameraInfo")}
                  aria-expanded={openControlGroups.cameraInfo}
                  className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  <span className="text-[10px] 2xl:text-[11px] font-mono font-bold uppercase tracking-wider text-sky-300">
                    Informasi Kamera
                  </span>
                  <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${openControlGroups.cameraInfo ? "rotate-180" : ""}`} />
                </button>
                {openControlGroups.cameraInfo && (
                  <div className="px-2.5 pb-2.5 pt-1 space-y-2 border-t border-slate-800/80 text-[11px]">
                    <div className="grid grid-cols-3 gap-1.5 text-center font-mono">
                      <div className="rounded-lg bg-[#070d18] border border-slate-800 p-1.5">
                        <p className="text-[9px] text-slate-400 uppercase">Online</p>
                        <p className="font-bold text-emerald-400 tabular-nums">{onlineValidCount.toLocaleString("id-ID")}</p>
                      </div>
                      <div className="rounded-lg bg-[#070d18] border border-slate-800 p-1.5">
                        <p className="text-[9px] text-slate-400 uppercase">Offline</p>
                        <p className="font-bold text-red-400 tabular-nums">{Math.max(0, validMarkers.length - onlineValidCount).toLocaleString("id-ID")}</p>
                      </div>
                      <div className="rounded-lg bg-[#070d18] border border-slate-800 p-1.5">
                        <p className="text-[9px] text-slate-400 uppercase">Sembunyi</p>
                        <p className="font-bold text-slate-200 tabular-nums">{(!showCctvMarkers ? validMarkers.length : 0).toLocaleString("id-ID")}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleLayer("cctv")}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#070d18] border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {showCctvMarkers ? <EyeOff className="w-3.5 h-3.5 text-slate-400" /> : <Eye className="w-3.5 h-3.5 text-sky-400" />}
                      <span>{showCctvMarkers ? "Sembunyikan Kamera di Peta" : "Tampilkan Kamera di Peta"}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Top-Right: Browser Fullscreen Control */}
        <div className="flex items-center pointer-events-auto shrink-0">
          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? "Keluar Layar Penuh (Esc)" : "Layar Penuh Browser"}
            aria-label={isFullscreen ? "Keluar Layar Penuh" : "Layar Penuh Browser"}
            className="p-1.5 sm:p-2 rounded-xl bg-[#0F172A]/[0.95] border border-slate-700/90 text-slate-100 hover:bg-slate-800 hover:text-white shadow-lg transition-colors cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            )}
          </button>
        </div>
      </div>

      {/* Floating Tactical GeoINT Intelligence HUD Panel */}
      <TacticalGeoIntHud
        isOpen={isGeoIntHudOpen}
        onClose={() => {
          setIsGeoIntHudOpen(false);
          persistTacticalMapConfig({ isHudOpen: false });
        }}
        asset={selectedGeoIntAsset}
        biOffices={allBIOffices}
        protestEvents={protestEvents || []}
        markers={validMarkers}
        isOfficeRadiusEnabled={isOfficeRadiusEnabled}
        onToggleOfficeRadius={handleToggleOfficeRadius}
        officeRadius={officeRadiusDistance}
        unrasRadius={unrasRadiusDistance}
        onChangeOfficeRadius={handleSetOfficeRadius}
        onChangeUnrasRadius={handleSetUnrasRadius}
        onPlayCamera={(cam) => onMarkerClickRef.current(cam.id, cam)}
        onFocusMap={(lat, lng, zoom = 15) => {
          mapRef.current?.flyTo([lat, lng], zoom, { duration: 1.0 });
        }}
      />

      {/* Compact Floating Map Preview — Rendered ONLY when interaction.type === "map-preview" */}
      <CameraMapPreview
        camera={previewCamera}
        provinces={provinces}
        onClose={onClosePreview}
        onOpenFullDetail={onOpenFullDetail}
        onAddToMultiView={onAddToMultiView}
      />
    </div>
  );
}
