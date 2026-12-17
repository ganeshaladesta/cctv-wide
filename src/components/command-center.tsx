"use client";

import React, {
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef
} from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Building2,
  Search,
  Filter,
  CheckCircle2,
  XCircle,
  Globe2,
  PlusSquare,
  ChevronLeft,
  ChevronRight,
  Shield,
  Video,
  MapPin,
  Radio
} from "lucide-react";
import {
  Camera,
  CCTVSource,
  City,
  CompactMarker,
  DashboardStats,
  Province
} from "@/lib/types";
import { APP_CONFIG } from "@/lib/branding";
import {
  ResponsiveHeader,
  AppMain,
  DashboardTab
} from "@/components/branding";
import {
  EagleEyesLogo,
  AnimatedDropdown,
  FavoritesButton,
  ProgramsCard
} from "@/components/motion-ui";
import { FavoritesPage } from "@/components/favorites-view";
import {
  CameraInteraction,
  CameraDetailModal,
  CameraVideoPlayer
} from "@/components/camera-interfaces";
import MultiViewGrid from "@/components/multi-view-grid";
import { ProtestDashboard } from "@/components/protests/protest-dashboard";
import { ProtestDetailModal } from "@/components/protests/protest-detail-modal";
import { ProtestEvent, ProtestStats, DailyUnrasSituationOverview } from "@/lib/types/protests";
import { ExecutiveKpiStrip } from "@/components/executive/executive-kpi-strip";
import { SecurityIntelligenceOverview } from "@/components/executive/security-intelligence-overview";
import { UnrasPriorityPanel } from "@/components/executive/unras-priority-panel";
import { OperationalAlertsPanel } from "@/components/executive/operational-alerts-panel";
import { RegionalDistributionMatrix } from "@/components/executive/regional-distribution-matrix";
import {
  COMMAND_CENTER_POLL_INTERVAL_MS,
  fetchProtestStatsCoalesced
} from "@/lib/sync-status-poller";
import { GlobalIntelligenceMarquee } from "@/components/global-intelligence-marquee";
import {
  buildSyncHealthMarqueeEvents,
  buildTelemetrySummaryItems,
  diffUnrasEventsToMarquee,
  GlobalIntelligenceEvent,
  MarqueeTelemetryItem,
  mergeAndSortIntelligenceEvents
} from "@/lib/global-intelligence-marquee";

const InteractiveMap = dynamic(() => import("@/components/interactive-map"), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full min-h-[260px] rounded-2xl bg-[#0D121B]/85 border border-[var(--border-default)] flex flex-col items-center justify-center gap-3 p-4">
      <EagleEyesLogo size="lg" animateHover={false} />
      <div className="w-7 h-7 border-2 border-[#3B82F6] border-t-white rounded-full animate-spin" />
      <span className="text-xs text-[#98A4B8] font-mono text-center">
        Memuat Peta Interaktif {APP_CONFIG.name} (OpenStreetMap)...
      </span>
    </div>
  )
});

interface CommandCenterProps {
  initialStats: DashboardStats;
  initialProvinces: Province[];
  initialCameras: Camera[];
  initialTab?: DashboardTab;
}

function getTodayWib(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export default function CommandCenter({
  initialStats,
  initialProvinces,
  initialCameras,
  initialTab
}: CommandCenterProps) {
  const [stats] = useState<DashboardStats>(initialStats);
  const [provinces] = useState<Province[]>(initialProvinces);
  const [allCities, setAllCities] = useState<City[]>([]);
  const [allSources, setAllSources] = useState<CCTVSource[]>([]);
  const [hasLoadedInitialProtests, setHasLoadedInitialProtests] = useState(false);
  const [hasLoadedInitialSources, setHasLoadedInitialSources] = useState(false);

  const pathname = usePathname();
  const router = useRouter();
  const isUnrasRoute = Boolean(
    pathname?.startsWith("/unras") || pathname?.startsWith("/protests")
  );

  const [activeTab, setActiveTab] = useState<DashboardTab>(() => {
    if (initialTab === "protests") return "protests";
    if (typeof window !== "undefined") {
      if (window.location.pathname === "/unras" || window.location.pathname === "/protests") {
        return "protests";
      }
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get("tab") as DashboardTab | null;
      const internalTabs: DashboardTab[] = ["overview", "map", "multiview", "directory"];
      if (tabParam && internalTabs.includes(tabParam)) {
        return tabParam;
      }
    }
    return initialTab || "overview";
  });

  // Sync activeTab when App Router pathname changes between / and /unras
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (isUnrasRoute) {
      setActiveTab("protests");
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get("tab") as DashboardTab | null;
    const internalTabs: DashboardTab[] = ["overview", "map", "multiview", "directory"];
    if (tabParam && internalTabs.includes(tabParam)) {
      setActiveTab(tabParam);
    } else {
      setActiveTab(initialTab && internalTabs.includes(initialTab) ? initialTab : "overview");
    }
  }, [isUnrasRoute, initialTab]);

  // Navigation state URL synchronization
  const isInitialMount = useRef(true);

  // Sync tab on popstate (browser back/forward)
  useEffect(() => {
    if (typeof window === "undefined") return;

    const handlePopState = () => {
      if (window.location.pathname === "/unras" || window.location.pathname === "/protests") {
        setActiveTab("protests");
        return;
      }
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get("tab") as DashboardTab | null;
      const internalTabs: DashboardTab[] = ["overview", "map", "multiview", "directory"];
      if (tabParam && internalTabs.includes(tabParam)) {
        setActiveTab(tabParam);
      } else {
        setActiveTab("overview");
      }
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // Sync URL query param when internal Command Center tab changes on /
  useEffect(() => {
    if (typeof window === "undefined" || isUnrasRoute) return;
    if (window.location.pathname !== "/") return;

    const internalTabs: DashboardTab[] = ["overview", "map", "multiview", "directory"];
    if (!internalTabs.includes(activeTab)) return;

    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }

    const url = new URL(window.location.href);
    if (activeTab === "overview") {
      url.searchParams.delete("tab");
    } else {
      url.searchParams.set("tab", activeTab);
    }
    const newUrl = "/" + (url.search ? url.search : "");
    if (window.location.pathname + window.location.search !== newUrl) {
      window.history.pushState({ tab: activeTab }, "", newUrl);
    }
  }, [activeTab, isUnrasRoute]);

  const navigateToTab = useCallback(
    (tab: DashboardTab) => {
      if (tab === "protests") {
        if (!isUnrasRoute) router.push("/unras");
        return;
      }
      if (tab === "provinces") {
        router.push("/kamera");
        return;
      }
      if (tab === "favorites") {
        router.push("/favorites");
        return;
      }
      if (isUnrasRoute) {
        router.push(tab === "overview" ? "/" : `/?tab=${tab}`);
        return;
      }
      setActiveTab(tab);
    },
    [isUnrasRoute, router]
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedProvince, setSelectedProvince] = useState("");
  const [selectedCity, setSelectedCity] = useState("");
  const [selectedSource, setSelectedSource] = useState("");
  const [selectedStatus, setSelectedStatus] = useState("");
  const [selectedProtocol, setSelectedProtocol] = useState("");

  const [cameras, setCameras] = useState<Camera[]>(initialCameras);
  const [totalMatching, setTotalMatching] = useState(
    initialStats.total_cameras
  );
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(
    Math.ceil(initialStats.total_cameras / 24)
  );
  const [loadingCameras, setLoadingCameras] = useState(false);

  const [markers, setMarkers] = useState<CompactMarker[]>([]);
  const [loadingMarkers, setLoadingMarkers] = useState(true);
  const [multiViewCameras, setMultiViewCameras] = useState<Camera[]>(
    initialCameras.slice(0, 4)
  );

  // Unjuk Rasa Monitoring States (Strict Asia/Jakarta Daily Operational Scope)
  // 1. currentOperationalDate: Live Asia/Jakarta calendar date (rolls over at midnight WIB)
  const [currentOperationalDateWib, setCurrentOperationalDateWib] = useState<string>(getTodayWib);
  // 2. selectedOperationalDate: User-selected operational date for UNRAS filtering (persists through auto-refresh)
  const [selectedOperationalDateWib, setSelectedOperationalDateWib] = useState<string>(getTodayWib);
  const [dailyOverview, setDailyOverview] = useState<DailyUnrasSituationOverview | null>(null);
  const [loadingDailyOverview, setLoadingDailyOverview] = useState<boolean>(false);
  const [protestEvents, setProtestEvents] = useState<ProtestEvent[]>([]);
  const [protestStats, setProtestStats] = useState<ProtestStats | null>(null);
  const [focusProtestEvent, setFocusProtestEvent] = useState<ProtestEvent | null>(null);
  const [selectedProtestForModal, setSelectedProtestForModal] = useState<string | null>(null);
  const [isProtestModalOpen, setIsProtestModalOpen] = useState(false);
  const [unrasMonitoringContext, setUnrasMonitoringContext] = useState<ProtestEvent | null>(null);
  const [protestReturnModalId, setProtestReturnModalId] = useState<string | null>(null);
  const [intelligenceEvents, setIntelligenceEvents] = useState<GlobalIntelligenceEvent[]>([]);
  const prevProtestEventsRef = useRef<ProtestEvent[]>([]);

  // Mutually Exclusive Camera Interaction State Machine
  const [cameraInteraction, setCameraInteraction] =
    useState<CameraInteraction>({ type: "none" });
  const [nearbyCameras, setNearbyCameras] = useState<Camera[]>([]);
  const [probeStatus, setProbeStatus] = useState<{
    loading: boolean;
    result?: string;
  }>({ loading: false });

  // Shared camera detail cache to avoid duplicate API requests
  const cameraDetailCacheRef = useRef<
    Map<string, { camera: Camera; nearby: Camera[]; nearbyLoaded?: boolean }>
  >(new Map());
  const pageAbortRef = useRef<AbortController | null>(null);
  const hasMountedFilterRef = useRef(false);

  // Seed cache with initialCameras and current cameras page
  useEffect(() => {
    for (const c of cameras) {
      const existing = cameraDetailCacheRef.current.get(c.id);
      if (!existing) {
        cameraDetailCacheRef.current.set(c.id, {
          camera: c,
          nearby: [],
          nearbyLoaded: false
        });
      }
    }
  }, [cameras]);

  // URL query hydration on mount
  useEffect(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const view = sp.get("view");
      if (
        view === "multiview" ||
        view === "directory" ||
        view === "provinces" ||
        view === "favorites"
      ) {
        setActiveTab(view);
      }
      const multiIds = sp.get("multi");
      if (multiIds) {
        setActiveTab("multiview");
        fetch(`/api/cameras?ids=${encodeURIComponent(multiIds)}`)
          .then((r) => r.json())
          .then((j) => {
            if (Array.isArray(j.data) && j.data.length > 0) {
              setMultiViewCameras(j.data.slice(0, 9));
            }
          })
          .catch(() => {});
      }
    }
  }, []);

  // Fetch /api/cities and /api/sources ONCE on mount; filter client-side when dropdowns change
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/cities", { signal: controller.signal })
      .then((r) => r.json())
      .then((j) => {
        if (!controller.signal.aborted) {
          setAllCities(j.data || []);
        }
      })
      .catch(() => {});

    fetch("/api/sources", { signal: controller.signal })
      .then((r) => r.json())
      .then((j) => {
        if (!controller.signal.aborted) {
          setAllSources(j.data || []);
          setHasLoadedInitialSources(true);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setHasLoadedInitialSources(true);
        }
      });

    return () => controller.abort();
  }, []);

  // In-flight guards to prevent overlapping duplicate UNRAS requests across intervals, date changes, and custom events
  const protestStatsInFlightRef = useRef(false);
  const protestEventsInFlightDateRef = useRef<string | null>(null);
  const dailyOverviewInFlightDateRef = useRef<string | null>(null);

  // Fetch overall UNRAS statistics (coalesced across CommandCenter + ProtestDashboard)
  const fetchProtestStats = useCallback(async (force = false): Promise<boolean> => {
    if (protestStatsInFlightRef.current) return true;
    protestStatsInFlightRef.current = true;
    try {
      const { ok, json } = await fetchProtestStatsCoalesced(force);
      if (ok && json.success && json.data) {
        setProtestStats(json.data);
        return true;
      }
      return false;
    } catch (err) {
      console.warn("[CommandCenter] Gagal memuat statistik unras:", err);
      return false;
    } finally {
      protestStatsInFlightRef.current = false;
    }
  }, []);

  // Fetch verified and active Unjuk Rasa events strictly for selected operational date (Asia/Jakarta)
  const fetchProtestEvents = useCallback(async (targetDate?: string, bypassCache = false): Promise<boolean> => {
    const activeDate = targetDate || selectedOperationalDateWib;
    if (protestEventsInFlightDateRef.current === activeDate) return true;
    protestEventsInFlightDateRef.current = activeDate;
    try {
      const res = await fetch(
        `/api/protests?operational_date=${encodeURIComponent(activeDate)}&is_archived=false&limit=500&sort_by=tanggal&sort_order=desc&view=summary&include_count=false`,
        bypassCache ? { cache: "no-store" } : undefined
      );
      if (!res.ok) return false;
      const j = await res.json();
      if (j.success && Array.isArray(j.data)) {
        setProtestEvents(j.data);
        return true;
      }
      return false;
    } catch (err) {
      console.warn("[CommandCenter] Gagal memuat event unjuk rasa harian:", err);
      return false;
    } finally {
      if (protestEventsInFlightDateRef.current === activeDate) {
        protestEventsInFlightDateRef.current = null;
      }
    }
  }, [selectedOperationalDateWib]);

  // Fetch daily situation overview for selected operational date
  const fetchDailyOverview = useCallback(async (targetDate?: string, bypassCache = false): Promise<boolean> => {
    const activeDate = targetDate || selectedOperationalDateWib;
    if (dailyOverviewInFlightDateRef.current === activeDate) return true;
    dailyOverviewInFlightDateRef.current = activeDate;
    setLoadingDailyOverview(true);
    try {
      const res = await fetch(
        `/api/protests/daily-situation?date=${encodeURIComponent(activeDate)}`,
        bypassCache ? { cache: "no-store" } : undefined
      );
      if (!res.ok) return false;
      const j = await res.json();
      if (j.success && j.data) {
        setDailyOverview(j.data);
        return true;
      }
      return false;
    } catch (err) {
      console.warn("[CommandCenter] Gagal memuat daily situation overview:", err);
      return false;
    } finally {
      setLoadingDailyOverview(false);
      if (dailyOverviewInFlightDateRef.current === activeDate) {
        dailyOverviewInFlightDateRef.current = null;
      }
    }
  }, [selectedOperationalDateWib]);

  // Synchronized operational date handler across National Map, Priority Panel, and KPI strip
  const handleOperationalDateChange = useCallback(
    (newDate: string) => {
      if (newDate === selectedOperationalDateWib) {
        fetchProtestEvents(newDate);
        fetchDailyOverview(newDate);
      } else {
        setSelectedOperationalDateWib(newDate);
      }
    },
    [selectedOperationalDateWib, fetchProtestEvents, fetchDailyOverview]
  );

  // Listen to global unjuk rasa update events for immediate reactive map layer & KPI refresh
  useEffect(() => {
    Promise.allSettled([fetchProtestEvents(), fetchDailyOverview(), fetchProtestStats()]).finally(
      () => {
        setHasLoadedInitialProtests(true);
      }
    );

    const handleProtestUpdated = () => {
      if (activeTab === "map" || activeTab === "protests") {
        fetchProtestEvents();
        fetchDailyOverview();
      }
      fetchProtestStats(true);
    };

    window.addEventListener("scc-protest-updated", handleProtestUpdated);
    return () => {
      window.removeEventListener("scc-protest-updated", handleProtestUpdated);
    };
  }, [activeTab, fetchProtestEvents, fetchDailyOverview, fetchProtestStats]);

  // Midnight Rollover Watcher (Asia/Jakarta): tracks live calendar day change at 00:00 WIB without resetting historical dates
  useEffect(() => {
    const checkRollover = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      const currentWib = getTodayWib();
      if (currentWib !== currentOperationalDateWib) {
        console.info(`[CommandCenter] Asia/Jakarta midnight rollover: ${currentOperationalDateWib} -> ${currentWib}`);
        const wasTrackingCurrentDate = selectedOperationalDateWib === currentOperationalDateWib;
        setCurrentOperationalDateWib(currentWib);

        // Only advance selected date if user was viewing live 'today' (not an intentional historical date selection)
        if (wasTrackingCurrentDate) {
          setSelectedOperationalDateWib(currentWib);
        } else {
          fetchProtestStats();
        }
      }
    };

    const interval = setInterval(checkRollover, 30000);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", checkRollover);
    }
    return () => {
      clearInterval(interval);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", checkRollover);
      }
    };
  }, [currentOperationalDateWib, selectedOperationalDateWib, fetchProtestStats]);

  // Periodic background telemetry refresh (every 180s) for live operational awareness,
  // paused when tab is hidden or user is on non-UNRAS sections
  useEffect(() => {
    const refreshIfVisible = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible" &&
        (activeTab === "map" || activeTab === "protests")
      ) {
        fetchProtestEvents();
        fetchDailyOverview();
        fetchProtestStats();
      }
    };

    const telemetryInterval = setInterval(refreshIfVisible, COMMAND_CENTER_POLL_INTERVAL_MS);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", refreshIfVisible);
    }
    return () => {
      clearInterval(telemetryInterval);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", refreshIfVisible);
      }
    };
  }, [activeTab, fetchProtestEvents, fetchDailyOverview, fetchProtestStats]);

  const cities = useMemo(() => {
    if (!selectedProvince) return allCities;
    const provLower = selectedProvince.toLowerCase();
    const prov = provinces.find(
      (p) =>
        p.id.toLowerCase() === provLower ||
        p.slug.toLowerCase() === provLower ||
        p.name.toLowerCase() === provLower
    );
    const targetId = (prov ? prov.id : selectedProvince).toLowerCase();
    return allCities.filter(
      (c) =>
        c.province_id.toLowerCase() === targetId ||
        c.province_name.toLowerCase() === provLower
    );
  }, [allCities, selectedProvince, provinces]);

  const sources = useMemo(() => {
    let list = allSources;
    if (selectedProvince) {
      const provLower = selectedProvince.toLowerCase();
      const prov = provinces.find(
        (p) =>
          p.id.toLowerCase() === provLower ||
          p.slug.toLowerCase() === provLower ||
          p.name.toLowerCase() === provLower
      );
      const targetId = (prov ? prov.id : selectedProvince).toLowerCase();
      list = list.filter(
        (s) =>
          s.province_id.toLowerCase() === targetId ||
          s.province_name.toLowerCase() === provLower
      );
    }
    if (selectedCity) {
      const cityLower = selectedCity.toLowerCase();
      const cityObj = allCities.find(
        (c) =>
          c.id.toLowerCase() === cityLower ||
          c.slug.toLowerCase() === cityLower ||
          c.name.toLowerCase() === cityLower
      );
      const targetCityId = (cityObj ? cityObj.id : selectedCity).toLowerCase();
      list = list.filter(
        (s) =>
          s.city_id.toLowerCase() === targetCityId ||
          s.city_name.toLowerCase() === cityLower
      );
    }
    return list;
  }, [allSources, allCities, selectedProvince, selectedCity, provinces]);

  const buildFilterParams = useCallback(() => {
    const params = new URLSearchParams();
    if (searchQuery.trim()) params.set("q", searchQuery.trim());
    if (selectedProvince) params.set("province", selectedProvince);
    if (selectedCity) params.set("city", selectedCity);
    if (selectedSource) params.set("source", selectedSource);
    if (selectedStatus) params.set("status", selectedStatus);
    if (selectedProtocol) params.set("protocol", selectedProtocol);
    return params;
  }, [
    searchQuery,
    selectedProvince,
    selectedCity,
    selectedSource,
    selectedStatus,
    selectedProtocol
  ]);

  // Fetch paginated directory page independently (never re-fetches map markers)
  const fetchCameraPage = useCallback(
    async (targetPage = 1, externalSignal?: AbortSignal) => {
      pageAbortRef.current?.abort();
      const ownController = new AbortController();
      pageAbortRef.current = ownController;

      const signal = externalSignal || ownController.signal;
      if (externalSignal) {
        externalSignal.addEventListener("abort", () => ownController.abort(), {
          once: true
        });
      }

      setLoadingCameras(true);
      try {
        const listParams = buildFilterParams();
        listParams.set("page", String(targetPage));
        listParams.set("limit", "24");

        const camRes = await fetch(`/api/cameras?${listParams.toString()}`, {
          signal: ownController.signal
        });
        const camJson = await camRes.json();

        if (signal.aborted || ownController.signal.aborted) return;

        setCameras(camJson.data || []);
        setTotalMatching(
          typeof camJson.total === "number" ? camJson.total : 0
        );
        setPage(camJson.page || 1);
        setTotalPages(camJson.total_pages || 1);
      } catch (err) {
        if ((err as Error)?.name !== "AbortError") {
          console.error("Failed to fetch cameras page:", err);
        }
      } finally {
        if (!ownController.signal.aborted) {
          setLoadingCameras(false);
        }
      }
    },
    [buildFilterParams]
  );

  // Fetch compact map markers only when initial load or filters change
  const fetchMapMarkers = useCallback(
    async (signal?: AbortSignal, bypassCache = false): Promise<boolean> => {
      setLoadingMarkers(true);
      try {
        const markerParams = buildFilterParams();
        markerParams.set("mode", "markers");

        const markerRes = await fetch(
          `/api/cameras?${markerParams.toString()}`,
          { signal, ...(bypassCache ? { cache: "no-store" as const } : {}) }
        );
        if (!markerRes.ok) return false;
        const markerJson = await markerRes.json();

        if (signal?.aborted) return true;

        if (Array.isArray(markerJson.markers)) {
          setMarkers(markerJson.markers);
          return true;
        }
        return false;
      } catch (err) {
        if ((err as Error)?.name !== "AbortError") {
          console.error("Failed to fetch map markers:", err);
          return false;
        }
        return true;
      } finally {
        if (!signal?.aborted) {
          setLoadingMarkers(false);
        }
      }
    },
    [buildFilterParams]
  );

  useEffect(() => {
    const controller = new AbortController();
    const isInitialMount = !hasMountedFilterRef.current;

    const timer = setTimeout(
      () => {
        hasMountedFilterRef.current = true;
        if (isInitialMount) {
          // Reuse SSR initialCameras on first mount; fetch compact map markers once
          fetchMapMarkers(controller.signal);
        } else {
          fetchCameraPage(1, controller.signal);
          fetchMapMarkers(controller.signal);
        }
      },
      isInitialMount || !searchQuery ? 0 : 250
    );

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [fetchCameraPage, fetchMapMarkers, searchQuery]);

  const hydrateCameraDetail = useCallback(
    async (cameraId: string, fallbackCam?: Camera) => {
      const cached = cameraDetailCacheRef.current.get(cameraId);
      if (cached && cached.nearbyLoaded && cached.camera.stream_url) {
        setNearbyCameras(cached.nearby);
        setCameraInteraction((prev) =>
          prev.type !== "none" && prev.cameraId === cameraId
            ? { ...prev, camera: cached.camera }
            : prev
        );
        return;
      }

      try {
        const res = await fetch(
          `/api/cameras/${encodeURIComponent(cameraId)}`
        );
        if (res.ok) {
          const json = await res.json();
          const fullCam: Camera | undefined = json.data || fallbackCam;
          const near: Camera[] = Array.isArray(json.nearby) ? json.nearby : [];
          if (fullCam) {
            cameraDetailCacheRef.current.set(cameraId, {
              camera: fullCam,
              nearby: near,
              nearbyLoaded: true
            });
            setNearbyCameras(near);
            setCameraInteraction((prev) =>
              prev.type !== "none" && prev.cameraId === cameraId
                ? { ...prev, camera: fullCam }
                : prev
            );
          }
        }
      } catch {}
    },
    []
  );

  // 1. Directory Click Handler -> Opens ONLY Full Camera Detail Modal
  const handleDirectoryCameraClick = useCallback(
    (cameraId: string, cam?: Camera) => {
      const resolved =
        cam ||
        cameraDetailCacheRef.current.get(cameraId)?.camera ||
        cameras.find((c) => c.id === cameraId);
      setProbeStatus({ loading: false });
      setCameraInteraction({
        type: "camera-detail",
        cameraId,
        camera: resolved
      });
      hydrateCameraDetail(cameraId, resolved);
    },
    [cameras, hydrateCameraDetail]
  );

  // 2. Map Marker Click Handler -> Opens ONLY Compact Floating Map Preview & hydrates details if needed
  const handleMapMarkerClick = useCallback(
    (cameraId: string, cam?: Camera) => {
      const fullCached =
        cameraDetailCacheRef.current.get(cameraId)?.camera ||
        cameras.find((c) => c.id === cameraId);
      const resolved =
        fullCached && fullCached.stream_url ? fullCached : cam || fullCached;
      setCameraInteraction({
        type: "map-preview",
        cameraId,
        camera: resolved
      });
      if (!resolved?.stream_url) {
        hydrateCameraDetail(cameraId, resolved);
      }
    },
    [cameras, hydrateCameraDetail]
  );

  // 3. Transition from Compact Map Preview -> Full Camera Detail Modal
  const handleOpenFullDetail = useCallback(
    (cameraId: string, cam?: Camera) => {
      const resolved =
        cam ||
        (cameraInteraction.type !== "none"
          ? cameraInteraction.camera
          : undefined) ||
        cameraDetailCacheRef.current.get(cameraId)?.camera ||
        cameras.find((c) => c.id === cameraId);
      setProbeStatus({ loading: false });
      setCameraInteraction({
        type: "camera-detail",
        cameraId,
        camera: resolved
      });
      hydrateCameraDetail(cameraId, resolved);
    },
    [cameraInteraction, cameras, hydrateCameraDetail]
  );

  // 4. Close any open camera interface
  const handleCloseCameraInterface = useCallback(() => {
    setCameraInteraction({ type: "none" });
    // Safe return to UNRAS detail modal if opened from there
    if (protestReturnModalId) {
      const returnId = protestReturnModalId;
      setProtestReturnModalId(null);
      setSelectedProtestForModal(returnId);
      setIsProtestModalOpen(true);
    }
  }, [protestReturnModalId]);

  const handleAddToMultiView = useCallback(
    (cam: Camera) => {
      setMultiViewCameras((prev) => {
        if (prev.some((c) => c.id === cam.id)) return prev;
        return [...prev, cam].slice(-9);
      });
      setCameraInteraction({ type: "none" });
      navigateToTab("multiview");
    },
    [navigateToTab]
  );

  // Protest Monitoring Handlers
  const handleProtestMarkerClick = useCallback((event: ProtestEvent) => {
    setSelectedProtestForModal(event.id);
    setIsProtestModalOpen(true);
  }, []);

  // Feed Global Intelligence Marquee from existing Command Center events without extra Supabase polling
  useEffect(() => {
    const prev = prevProtestEventsRef.current;
    prevProtestEventsRef.current = protestEvents;
    if (prev.length === 0) return;
    const diffs = diffUnrasEventsToMarquee(prev, protestEvents);
    if (diffs.length > 0) {
      setIntelligenceEvents((curr) => mergeAndSortIntelligenceEvents(curr, diffs));
    }
  }, [protestEvents]);

  useEffect(() => {
    if (isUnrasRoute) return;
    let cancelled = false;

    const loadRecentSyncHealth = async () => {
      try {
        const res = await fetch("/api/protests/sync-logs?limit=5", {
          cache: "no-store",
          credentials: "same-origin"
        });
        if (!res.ok) return;
        const json = await res.json();
        if (cancelled || !json?.success || !Array.isArray(json.data)) return;
        const healthEvents = buildSyncHealthMarqueeEvents(json.data);
        if (healthEvents.length > 0) {
          setIntelligenceEvents((curr) =>
            mergeAndSortIntelligenceEvents(curr, healthEvents)
          );
        }
      } catch {}
    };

    void loadRecentSyncHealth();

    const handleEditFailed = (e: Event) => {
      const detail = (e as CustomEvent<{ protestId?: string; error?: string }>).detail;
      if (!detail?.error) return;
      const nowIso = new Date().toISOString();
      setIntelligenceEvents((curr) =>
        mergeAndSortIntelligenceEvents(curr, [
          {
            id: `sys-edit-fail:${detail.protestId || "unknown"}:${detail.error}`,
            priority: "CRITICAL",
            category: "SYSTEM HEALTH",
            summary: `Gagal simpan UNRAS: ${detail.error}`,
            source: "System Health",
            occurredAt: nowIso,
            receivedAt: nowIso,
            href: "/unras",
            protestId: detail.protestId || null
          }
        ])
      );
    };

    const handleProtestSaved = (e: Event) => {
      const detail = (
        e as CustomEvent<{
          protestId?: string;
          kodeUnras?: string;
          outbound_sync?: { status?: string; skipped?: boolean; reason?: string };
        }>
      ).detail;
      const sync = detail?.outbound_sync;
      const label = detail?.kodeUnras || detail?.protestId || "UNRAS";
      const nowIso = new Date().toISOString();

      if (sync && (sync.skipped || sync.status === "failed")) {
        setIntelligenceEvents((curr) =>
          mergeAndSortIntelligenceEvents(curr, [
            {
              id: `sys-outbound:${detail?.protestId || label}:${sync.status || "skipped"}`,
              priority: "HIGH",
              category: "SYSTEM HEALTH",
              summary: `Sinkronisasi Excel ${label} dilewati (${sync.status || "skipped"})`,
              source: "Outbound Sync",
              occurredAt: nowIso,
              receivedAt: nowIso,
              href: "/unras",
              protestId: detail?.protestId || null
            }
          ])
        );
      } else if (detail?.protestId) {
        setIntelligenceEvents((curr) =>
          mergeAndSortIntelligenceEvents(curr, [
            {
              id: `op-saved:${detail.protestId}:${nowIso.slice(0, 16)}`,
              priority: "INFO",
              category: "OPERATIONAL ACTIVITY",
              summary: `Pembaruan data ${label} disimpan oleh operator`,
              source: "Operator Activity",
              occurredAt: nowIso,
              receivedAt: nowIso,
              href: "/unras",
              protestId: detail.protestId
            }
          ])
        );
      }
    };

    window.addEventListener("scc-protest-edit-failed", handleEditFailed);
    window.addEventListener("scc-protest-saved", handleProtestSaved);

    return () => {
      cancelled = true;
      window.removeEventListener("scc-protest-edit-failed", handleEditFailed);
      window.removeEventListener("scc-protest-saved", handleProtestSaved);
    };
  }, [isUnrasRoute]);

  const telemetryMarqueeItems = useMemo(() => {
    const syncedCount = protestEvents.filter(
      (e) => e.outbound_sync_status === "success"
    ).length;
    const syncStatusLabel =
      protestEvents.length === 0 || syncedCount > 0 ? "Tersinkronisasi" : "Aktif";

    return buildTelemetrySummaryItems({
      totalCameras: stats.total_cameras,
      onlineCameras: stats.online_cameras,
      offlineCameras: stats.offline_cameras,
      totalProvinces: stats.total_provinces,
      totalCities: stats.total_cities,
      totalSources: allSources.length,
      syncStatusLabel
    });
  }, [stats, allSources.length, protestEvents]);

  const handleSelectTelemetryItem = useCallback(
    (item: MarqueeTelemetryItem) => {
      if (item.tabTarget) {
        navigateToTab(item.tabTarget);
        return;
      }
      if (item.href) {
        router.push(item.href);
      }
    },
    [navigateToTab, router]
  );

  const handleSelectMarqueeEvent = useCallback(
    (ev: GlobalIntelligenceEvent) => {
      if (ev.protestId) {
        setSelectedProtestForModal(ev.protestId);
        setIsProtestModalOpen(true);
        return;
      }
      if (ev.category === "GEOINT") {
        navigateToTab("map");
        return;
      }
      if (ev.href) {
        router.push(ev.href);
      }
    },
    [navigateToTab, router]
  );

  const handleViewProtestOnMap = useCallback(
    (event: ProtestEvent) => {
      if (event.validated_lat !== null && event.validated_lng !== null) {
        setFocusProtestEvent(event);
      }
      navigateToTab("map");
    },
    [navigateToTab]
  );

  // Play Camera & resolve modal lifecycle without duplicate/stuck backdrops
  const handleSelectCameraToPlay = useCallback(
    (camera: Camera) => {
      if (selectedProtestForModal) {
        setProtestReturnModalId(selectedProtestForModal);
      }
      setIsProtestModalOpen(false);
      setSelectedProtestForModal(null);
      handleDirectoryCameraClick(camera.id, camera);
    },
    [selectedProtestForModal, handleDirectoryCameraClick]
  );

  // Dedicated UNRAS MultiView Monitoring
  const handleOpenDedicatedMultiView = useCallback(
    (event: ProtestEvent, cameras: Camera[]) => {
      setUnrasMonitoringContext(event);
      if (cameras.length > 0) {
        setMultiViewCameras(cameras);
      }
      setIsProtestModalOpen(false);
      setSelectedProtestForModal(null);
      setCameraInteraction({ type: "none" });
      setActiveTab("multiview");
    },
    []
  );

  // Unlink a camera from dedicated UNRAS MultiView
  const handleUnlinkCameraFromMultiView = useCallback(
    async (cameraId: string) => {
      if (!unrasMonitoringContext) return;
      try {
        const res = await fetch(
          `/api/protests/${unrasMonitoringContext.id}/cameras?camera_id=${encodeURIComponent(cameraId)}`,
          {
            method: "DELETE",
            credentials: "same-origin"
          }
        );
        if (res.ok) {
          setMultiViewCameras((prev) => prev.filter((c) => c.id !== cameraId));
          fetchProtestEvents();
        }
      } catch (err) {
        console.error("Failed to unlink camera:", err);
      }
    },
    [unrasMonitoringContext, fetchProtestEvents]
  );

  const handleVerifyStreamLive = useCallback(async (cam: Camera) => {
    setProbeStatus({ loading: true });
    try {
      const res = await fetch(`/api/health?id=${encodeURIComponent(cam.id)}`);
      const json = await res.json();
      setProbeStatus({
        loading: false,
        result: `${json.status} • HTTP ${json.httpStatus} • ${json.latencyMs}ms • Protocol: ${json.protocol}`
      });
      if (json.status === "ONLINE" || json.status === "OFFLINE") {
        setCameraInteraction((prev) =>
          prev.type === "camera-detail" && prev.camera
            ? { ...prev, camera: { ...prev.camera, status: json.status } }
            : prev
        );
      }
    } catch {
      setProbeStatus({ loading: false, result: "Gagal memverifikasi stream" });
    }
  }, []);

  const handleResetFilters = () => {
    setSearchQuery("");
    setSelectedProvince("");
    setSelectedCity("");
    setSelectedSource("");
    setSelectedStatus("");
    setSelectedProtocol("");
  };

  const provinceOptions = useMemo(
    () => [
      {
        value: "",
        label: "Semua 38 Provinsi",
        badge: stats.total_cameras.toLocaleString("id-ID")
      },
      ...provinces.map((p) => ({
        value: p.id,
        label: p.name,
        badge: p.total_cameras.toLocaleString("id-ID")
      }))
    ],
    [provinces, stats.total_cameras]
  );

  const cityOptions = useMemo(
    () => [
      { value: "", label: "Semua Kota / Kabupaten" },
      ...cities.map((c) => ({
        value: c.id,
        label: c.name,
        badge: c.total_cameras
      }))
    ],
    [cities]
  );

  const sourceOptions = useMemo(
    () => [
      { value: "", label: "Semua Sumber / Provider" },
      ...sources.slice(0, 120).map((s) => ({
        value: s.id,
        label: s.name,
        badge: s.total_cameras
      }))
    ],
    [sources]
  );

  const statusOptions = useMemo(
    () => [
      { value: "", label: "Semua Status" },
      {
        value: "ONLINE",
        label: "ONLINE (Aktif)",
        badge: stats.online_cameras.toLocaleString("id-ID")
      },
      {
        value: "OFFLINE",
        label: "OFFLINE (Gangguan)",
        badge: stats.offline_cameras.toLocaleString("id-ID")
      }
    ],
    [stats.online_cameras, stats.offline_cameras]
  );

  const protocolOptions = useMemo(
    () => [
      { value: "", label: "Semua Protokol" },
      { value: "HLS", label: "HLS (.m3u8)" },
      { value: "MJPEG", label: "MJPEG Stream" },
      { value: "SNAPSHOT", label: "JPEG Snapshot" },
      { value: "WEBSOCKET", label: "WebSocket" },
      { value: "EMBED", label: "Embedded Player" }
    ],
    []
  );

  const multiViewIdSet = useMemo(
    () => new Set(multiViewCameras.map((c) => c.id)),
    [multiViewCameras]
  );

  const activePreviewCamera =
    cameraInteraction.type === "map-preview"
      ? cameraInteraction.camera || null
      : null;

  const activeDetailCamera =
    cameraInteraction.type === "camera-detail"
      ? cameraInteraction.camera || null
      : null;

  const kpiCards = [
    {
      label: "Total Kamera CCTV",
      value: stats.total_cameras.toLocaleString("id-ID"),
      icon: <Video className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#E2E8F0] shrink-0" />,
      valueColor: "text-[#F3F6FB]",
      borderTone: "border-[var(--border-default)] hover:border-[var(--border-strong)]"
    },
    {
      label: "Kamera Aktif (Online)",
      value: stats.online_cameras.toLocaleString("id-ID"),
      icon: <CheckCircle2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#10B981] shrink-0" />,
      valueColor: "text-[#10B981]",
      borderTone: "border-emerald-500/25 hover:border-emerald-400/45"
    },
    {
      label: "Kamera Offline",
      value: stats.offline_cameras.toLocaleString("id-ID"),
      icon: <XCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#EF4444] shrink-0" />,
      valueColor: "text-[#EF4444]",
      borderTone: "border-red-500/20 hover:border-red-400/40"
    },
    {
      label: "Cakupan Provinsi",
      value: `${stats.total_provinces} / 38`,
      icon: <Globe2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#60A5FA] shrink-0" />,
      valueColor: "text-[#60A5FA]",
      borderTone: "border-[var(--border-default)] hover:border-[var(--border-accent)]"
    },
    {
      label: "Kota / Kabupaten",
      value: stats.total_cities.toLocaleString("id-ID"),
      icon: <Building2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#F59E0B] shrink-0" />,
      valueColor: "text-[#F3F6FB]",
      borderTone: "border-[var(--border-default)] hover:border-[var(--border-strong)]"
    },
    {
      label: "Instansi / Sumber",
      value: stats.total_sources.toLocaleString("id-ID"),
      icon: <Shield className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#60A5FA] shrink-0" />,
      valueColor: "text-[#E2E8F0]",
      borderTone: "border-[var(--border-default)] hover:border-[var(--border-strong)]"
    }
  ];

  return (
    <div className="w-full max-w-full overflow-x-clip bg-transparent text-[#F3F6FB] flex flex-col">
      {/* Breathing Navbar */}
      <ResponsiveHeader
        activeTab={activeTab}
        onSelectTab={navigateToTab}
        multiViewCount={multiViewCameras.length}
      />

      {/* Global Intelligence Marquee (Command Center only, directly below page header) */}
      {!isUnrasRoute && (
        <GlobalIntelligenceMarquee
          events={intelligenceEvents}
          telemetryItems={telemetryMarqueeItems}
          onSelectEvent={handleSelectMarqueeEvent}
          onSelectTelemetry={handleSelectTelemetryItem}
        />
      )}

      {/* Command Center Workspace Tab Switcher (scoped to Command Center route) */}
      {!isUnrasRoute && (
        <div className="px-2.5 sm:px-4 lg:px-6 pt-2">
          <div className="max-w-[1600px] mx-auto flex items-center gap-1.5 overflow-x-auto rounded-xl bg-[#060f1f]/80 border border-sky-500/20 p-1">
            {[
              { tab: "overview" as const, label: "Overview" },
              { tab: "map" as const, label: "Peta Interaktif" },
              { tab: "multiview" as const, label: `Multi-View (${multiViewCameras.length})` },
              { tab: "directory" as const, label: "Direktori Kamera" }
            ].map((item) => {
              const isActive = activeTab === item.tab;
              return (
                <button
                  key={item.tab}
                  type="button"
                  onClick={() => navigateToTab(item.tab)}
                  className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    isActive
                      ? "text-cyan-200 bg-sky-500/15 border border-sky-400/45 shadow-[0_0_14px_-6px_rgba(56,189,248,0.45)]"
                      : "text-[#98A4B8] hover:text-[#F3F6FB] hover:bg-sky-500/[0.07] border border-transparent"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!isUnrasRoute && activeTab === "overview" ? (
        <SecurityIntelligenceOverview
          cctvStats={stats}
          unrasStats={protestStats}
          protestEvents={protestEvents}
          dailyOverview={dailyOverview}
          operationalDate={selectedOperationalDateWib}
          totalSources={allSources.length}
          onSelectCamera={(cam) => handleDirectoryCameraClick(cam.id, cam)}
          mapElement={
            <InteractiveMap
              markers={markers}
              provinces={provinces}
              selectedProvince={selectedProvince}
              selectedCity={selectedCity}
              previewCamera={activePreviewCamera}
              loadingMarkers={loadingMarkers}
              onMarkerClick={handleMapMarkerClick}
              onClosePreview={handleCloseCameraInterface}
              onOpenFullDetail={handleOpenFullDetail}
              onAddToMultiView={handleAddToMultiView}
              protestEvents={protestEvents}
              focusProtestEvent={focusProtestEvent}
              onProtestMarkerClick={handleProtestMarkerClick}
            />
          }
          onSelectTab={navigateToTab}
          onSelectProtest={(id) => {
            setSelectedProtestForModal(id);
            setIsProtestModalOpen(true);
          }}
          isInitialUnrasLoading={
            !hasLoadedInitialProtests && protestEvents.length === 0 && !dailyOverview
          }
          isInitialSourcesLoading={!hasLoadedInitialSources && allSources.length === 0}
        />
      ) : !isUnrasRoute ? (
        <>
          {/* Executive Security Situational Telemetry Strip (CCTV Readiness & National UNRAS Situation) */}
          <ExecutiveKpiStrip
            cctvStats={stats}
            unrasStats={protestStats}
            activeProtests={protestEvents}
            dailyOverview={dailyOverview}
            operationalDate={selectedOperationalDateWib}
            onSelectTab={navigateToTab}
          />

          {/* Global Search & Animated Morph Dropdown Filter Bar (below Main Navbar) */}
          <section
            data-testid="filter-search-toolbar"
            className="relative z-[40] px-2.5 sm:px-4 lg:px-6 py-2"
          >
        <div className="max-w-[1600px] mx-auto rounded-2xl ee-shell-surface px-3 py-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 min-[1400px]:grid-cols-[minmax(195px,1.35fr)_minmax(160px,1.05fr)_minmax(186px,1.2fr)_minmax(186px,1.2fr)_minmax(130px,0.82fr)_minmax(144px,0.92fr)_auto] items-center gap-2">
          {/* Search Input */}
          <div className="relative sm:col-span-2 lg:col-span-6 min-[1400px]:col-span-1 min-w-0">
            <Search className="w-4 h-4 text-[#98A4B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-testid="global-camera-search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama kamera, simpang jalan, kota, provinsi..."
              className="w-full max-w-full min-w-0 pl-9 pr-4 py-2 rounded-xl ee-input text-xs placeholder-[#657287]"
            />
          </div>

          {/* Province Morph Dropdown */}
          <div className="lg:col-span-3 min-[1400px]:col-span-1 min-w-0">
            <AnimatedDropdown
              value={selectedProvince}
              onChange={(prov) => {
                setSelectedProvince(prov);
                setSelectedCity("");
              }}
              options={provinceOptions}
              placeholder="Semua 38 Provinsi"
              ariaLabel="Filter Provinsi"
              testId="filter-province"
              searchable
              searchPlaceholder="Cari provinsi..."
              icon={<Globe2 className="w-3.5 h-3.5" />}
            />
          </div>

          {/* City Morph Dropdown */}
          <div className="lg:col-span-3 min-[1400px]:col-span-1 min-w-0">
            <AnimatedDropdown
              value={selectedCity}
              onChange={setSelectedCity}
              options={cityOptions}
              placeholder="Semua Kota / Kabupaten"
              ariaLabel="Filter Kota/Kabupaten"
              testId="filter-city"
              searchable
              searchPlaceholder="Cari kota/kabupaten..."
              icon={<MapPin className="w-3.5 h-3.5" />}
            />
          </div>

          {/* Source / Provider Morph Dropdown */}
          <div className="lg:col-span-4 min-[1400px]:col-span-1 min-w-0">
            <AnimatedDropdown
              value={selectedSource}
              onChange={setSelectedSource}
              options={sourceOptions}
              placeholder="Semua Sumber / Provider"
              ariaLabel="Filter Sumber / Provider"
              testId="filter-source"
              searchable
              searchPlaceholder="Cari Dishub / provider..."
              icon={<Shield className="w-3.5 h-3.5" />}
            />
          </div>

          {/* Status Morph Dropdown */}
          <div className="lg:col-span-3 min-[1400px]:col-span-1 min-w-0">
            <AnimatedDropdown
              value={selectedStatus}
              onChange={setSelectedStatus}
              options={statusOptions}
              placeholder="Status"
              ariaLabel="Filter Status Kamera"
              testId="filter-status"
            />
          </div>

          {/* Protocol Morph Dropdown */}
          <div className="lg:col-span-3 min-[1400px]:col-span-1 min-w-0">
            <AnimatedDropdown
              value={selectedProtocol}
              onChange={setSelectedProtocol}
              options={protocolOptions}
              placeholder="Protokol"
              ariaLabel="Filter Protokol Stream"
              testId="filter-protocol"
              icon={<Radio className="w-3.5 h-3.5" />}
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-2 min-[1400px]:col-span-1 flex items-center justify-between lg:justify-end gap-2">
            {(searchQuery ||
              selectedProvince ||
              selectedCity ||
              selectedSource ||
              selectedStatus ||
              selectedProtocol) && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="px-2.5 py-1.5 rounded-lg bg-[#161C2B] hover:bg-[#1C2436] border border-[var(--border-default)] text-[11px] font-medium text-[#E2E8F0] transition-colors shrink-0"
              >
                Reset
              </button>
            )}

            <div className="text-[11px] text-[#98A4B8] font-mono tabular-nums truncate">
              <span className="text-[#F3F6FB] font-bold">
                {totalMatching.toLocaleString("id-ID")}
              </span>{" "}
              cam
            </div>
          </div>
        </div>
      </section>
        </>
      ) : null}

      {/* Main Workspace Area (omitted on Overview which renders its own full section) */}
      {(isUnrasRoute || activeTab !== "overview") && (
      <AppMain className="py-2.5 sm:py-3.5">
        {!isUnrasRoute && activeTab === "map" && (
          <div className="space-y-3.5 sm:space-y-4">
            {/* ROW 3: Main Operational Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-4">
              {/* Left Interactive Map (8 cols on desktop, isolated at z-index: 0) */}
              <div className="lg:col-span-8 h-[520px] sm:h-[600px] lg:h-[660px] min-w-0">
                <InteractiveMap
                  markers={markers}
                  provinces={provinces}
                  selectedProvince={selectedProvince}
                  selectedCity={selectedCity}
                  previewCamera={activePreviewCamera}
                  loadingMarkers={loadingMarkers}
                  onMarkerClick={handleMapMarkerClick}
                  onClosePreview={handleCloseCameraInterface}
                  onOpenFullDetail={handleOpenFullDetail}
                  onAddToMultiView={handleAddToMultiView}
                  protestEvents={protestEvents}
                  focusProtestEvent={focusProtestEvent}
                  onProtestMarkerClick={handleProtestMarkerClick}
                />
              </div>

              {/* Right Executive Situation & Priority Panel (4 cols on desktop) */}
              <div className="lg:col-span-4 min-w-0">
                <UnrasPriorityPanel
                  protestEvents={protestEvents}
                  dailyOverview={dailyOverview}
                  loadingDailyOverview={loadingDailyOverview}
                  operationalDate={selectedOperationalDateWib}
                  currentOperationalDate={currentOperationalDateWib}
                  onOperationalDateChange={handleOperationalDateChange}
                  onSelectEventDetail={handleProtestMarkerClick}
                  onFocusEventOnMap={(event) => {
                    if (event.validated_lat !== null && event.validated_lng !== null) {
                      setFocusProtestEvent(event);
                    }
                  }}
                  onOpenDedicatedMultiView={handleOpenDedicatedMultiView}
                  onViewAllProtests={() => navigateToTab("protests")}
                  cameras={cameras}
                  totalMatchingCameras={totalMatching}
                  onSelectCamera={handleDirectoryCameraClick}
                  onToggleMultiViewCamera={handleAddToMultiView}
                  multiViewIdSet={multiViewIdSet}
                  page={page}
                  totalPages={totalPages}
                  onPageChange={fetchCameraPage}
                  loadingCameras={loadingCameras}
                />
              </div>
            </div>

            {/* ROW 4: Executive Operational Alerts & Regional Situational Distribution */}
            <div className="space-y-3.5 sm:space-y-4">
              <OperationalAlertsPanel
                protestEvents={protestEvents}
                protestStats={protestStats}
                cctvStats={stats}
                onSelectEventDetail={handleProtestMarkerClick}
                onFocusEventOnMap={(event) => {
                  if (event.validated_lat !== null && event.validated_lng !== null) {
                    setFocusProtestEvent(event);
                  }
                }}
                onSelectTab={navigateToTab}
              />

              <RegionalDistributionMatrix
                cctvStats={stats}
                provinces={provinces}
                protestEvents={protestEvents}
                onSelectProvinceFilter={(provId) => {
                  setSelectedProvince(provId);
                  setSelectedCity("");
                }}
              />
            </div>
          </div>
        )}

        {!isUnrasRoute && activeTab === "multiview" && (
          <MultiViewGrid
            cameras={multiViewCameras}
            onSetCameras={setMultiViewCameras}
            onSelectDetail={(cam) => handleDirectoryCameraClick(cam.id, cam)}
            unrasContext={
              unrasMonitoringContext
                ? {
                    event: unrasMonitoringContext,
                    onReturnToDetail: () => {
                      setSelectedProtestForModal(unrasMonitoringContext.id);
                      setIsProtestModalOpen(true);
                    },
                    onExitUnrasMode: () => {
                      setUnrasMonitoringContext(null);
                      setMultiViewCameras(initialCameras.slice(0, 4));
                    },
                    onUnlinkCamera: handleUnlinkCameraFromMultiView
                  }
                : null
            }
          />
        )}

        {!isUnrasRoute && activeTab === "directory" && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-4">
              {cameras.slice(0, 12).map((cam, idx) => (
                <ProgramsCard
                  key={cam.id}
                  index={idx}
                  enableHoverLift={false}
                  enableShimmer={false}
                  className="rounded-2xl ee-tech-panel hover:border-sky-400/50 overflow-hidden flex flex-col transition-colors"
                >
                  <div className="h-[190px] sm:h-[200px]">
                    <CameraVideoPlayer camera={cam} autoPlay={false} compact />
                  </div>
                  <div className="p-3 flex items-center justify-between gap-2 bg-[#0C1018]">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-[#F3F6FB] truncate">
                        {cam.name}
                      </p>
                      <p className="text-[11px] text-[#98A4B8] truncate">
                        {cam.city_name}, {cam.province_name}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <FavoritesButton
                        cameraId={cam.id}
                        cameraName={cam.name}
                        size="sm"
                      />
                      <button
                        type="button"
                        onClick={() => handleDirectoryCameraClick(cam.id, cam)}
                        className="px-2 py-1 rounded-lg bg-[#161C2B] hover:bg-[#1C2436] border border-[var(--border-subtle)] text-[11px] text-[#E2E8F0] transition-colors"
                      >
                        Detail
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddToMultiView(cam)}
                        className="px-2 py-1 rounded-lg bg-[#3B82F6] hover:bg-[#60A5FA] text-[11px] font-semibold text-white transition-colors"
                      >
                        +Multi
                      </button>
                    </div>
                  </div>
                </ProgramsCard>
              ))}
            </div>

            {/* Pagination Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-2xl ee-surface">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => fetchCameraPage(page - 1)}
                className="px-3 py-1.5 rounded-xl bg-[#161C2B] hover:bg-[#1C2436] border border-[var(--border-default)] disabled:opacity-40 text-xs font-medium text-[#E2E8F0] transition-colors"
              >
                ← Sebelumnya
              </button>
              <span className="text-xs text-[#98A4B8] font-mono tabular-nums text-center">
                Halaman {page} / {totalPages} (
                {totalMatching.toLocaleString("id-ID")} Kamera)
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => fetchCameraPage(page + 1)}
                className="px-3 py-1.5 rounded-xl bg-[#161C2B] hover:bg-[#1C2436] border border-[var(--border-default)] disabled:opacity-40 text-xs font-medium text-[#E2E8F0] transition-colors"
              >
                Berikutnya →
              </button>
            </div>
          </div>
        )}

        {activeTab === "provinces" && (
          <div className="space-y-6">
            <div>
              <h2 className="text-xs font-mono font-bold text-[#E2E8F0] uppercase tracking-[0.14em] mb-3">
                Direktori Hirarkis 38 Provinsi Indonesia
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                {provinces.map((p, idx) => (
                  <ProgramsCard
                    key={p.id}
                    index={idx}
                    enableShimmer
                    className="p-3.5 rounded-2xl ee-surface hover:border-[var(--border-accent)] flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-md bg-[#161C2B] border border-[var(--border-subtle)] text-[#98A4B8]">
                          {p.island}
                        </span>
                        <span className="text-xs font-mono text-[#10B981] font-bold tabular-nums">
                          {p.online_cameras.toLocaleString("id-ID")} Online
                        </span>
                      </div>
                      <h3 className="text-sm font-bold text-[#F3F6FB] mt-2 truncate">
                        {p.name}
                      </h3>
                      <p className="text-xs text-[#98A4B8] mt-0.5 font-mono">
                        {p.total_cameras.toLocaleString("id-ID")} kamera •{" "}
                        {p.city_count} Kota/Kab • {p.source_count} Sumber
                      </p>
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedProvince(p.id);
                          setSelectedCity("");
                          setActiveTab("map");
                        }}
                        className="text-xs text-[#60A5FA] hover:text-white font-medium transition-colors"
                      >
                        Buka di Peta →
                      </button>
                      <Link
                        href={`/kamera/${p.slug}`}
                        className="text-xs text-[#98A4B8] hover:text-white transition-colors"
                      >
                        Halaman Provinsi
                      </Link>
                    </div>
                  </ProgramsCard>
                ))}
              </div>
            </div>

            {sources.length > 0 && (
              <div>
                <h2 className="text-xs font-mono font-bold text-[#E2E8F0] uppercase tracking-[0.14em] mb-3">
                  Sumber Instansi Resmi Terverifikasi ({sources.length})
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {sources.slice(0, 36).map((s, idx) => (
                    <ProgramsCard
                      key={s.id}
                      index={idx}
                      className="p-3 rounded-xl ee-surface hover:border-[var(--border-strong)] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-[#F3F6FB] truncate">
                          {s.name}
                        </p>
                        <p className="text-[11px] text-[#98A4B8] truncate">
                          {s.city_name}, {s.province_name} • {s.protocol}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSource(s.id);
                          setActiveTab("directory");
                        }}
                        className="px-2.5 py-1 rounded-lg bg-[#161C2B] hover:bg-[#3B82F6] border border-[var(--border-subtle)] text-xs font-mono text-[#E2E8F0] hover:text-white shrink-0 transition-colors tabular-nums"
                      >
                        {s.total_cameras} cam
                      </button>
                    </ProgramsCard>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === "favorites" && (
          <FavoritesPage
            onSelectCamera={(cam) => handleDirectoryCameraClick(cam.id, cam)}
            onToggleMultiView={handleAddToMultiView}
            multiViewIds={multiViewIdSet}
          />
        )}

        {(isUnrasRoute || activeTab === "protests") && (
          <ProtestDashboard
            onViewOnMap={handleViewProtestOnMap}
            onSelectCameraToPlay={handleSelectCameraToPlay}
            onProtestDataChange={fetchProtestEvents}
          />
        )}
      </AppMain>
      )}

      {/* Portaled Full Camera Detail Modal — Rendered ONLY when interaction.type === "camera-detail" */}
      <CameraDetailModal
        camera={activeDetailCamera}
        provinces={provinces}
        nearbyCameras={nearbyCameras}
        probeStatus={probeStatus}
        onClose={handleCloseCameraInterface}
        onVerifyStreamLive={handleVerifyStreamLive}
        onAddToMultiView={handleAddToMultiView}
        onSelectNearbyCamera={(nc) => handleDirectoryCameraClick(nc.id, nc)}
        onReturnToProtest={
          protestReturnModalId
            ? () => {
                const returnId = protestReturnModalId;
                setProtestReturnModalId(null);
                setCameraInteraction({ type: "none" });
                setSelectedProtestForModal(returnId);
                setIsProtestModalOpen(true);
              }
            : undefined
        }
        returnToProtestTitle={
          protestReturnModalId
            ? protestEvents.find((p) => p.id === protestReturnModalId)?.lokasi || "UNRAS"
            : undefined
        }
      />

      {/* Portaled Protest Detail Modal for Map Click or Dashboard Click */}
      <ProtestDetailModal
        protestId={selectedProtestForModal}
        isOpen={isProtestModalOpen}
        onClose={() => {
          setIsProtestModalOpen(false);
          setSelectedProtestForModal(null);
        }}
        onUpdated={fetchProtestEvents}
        onSelectCameraToPlay={handleSelectCameraToPlay}
        onOpenDedicatedMultiView={handleOpenDedicatedMultiView}
      />
    </div>
  );
}
