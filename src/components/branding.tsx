"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  Map as MapIcon,
  Grid,
  FolderTree,
  Building2,
  Menu,
  X,
  Info,
  ChevronRight,
  Heart,
  Radio,
  ArrowUpRight,
  LogOut,
  BarChart3,
  Activity
} from "lucide-react";
import { APP_CONFIG } from "@/lib/branding";
import { clearFavoritesUserCache, useFavorites, usePrefersReducedMotion } from "@/lib/hooks";
import { EagleEyesLogo } from "@/components/motion-ui";
import { EASE_STANDARD, SPRINGS } from "@/lib/motion";
import { clearAnalyticsCache } from "@/lib/analytics-cache";
import {
  buildMarqueeItemsFromSyncLogs,
  MARQUEE_EMPTY_TEXT,
  MarqueeItem,
  mergeMarqueeItems
} from "@/lib/intelligence-marquee";

export type DashboardTab =
  | "overview"
  | "map"
  | "multiview"
  | "directory"
  | "provinces"
  | "favorites"
  | "protests";

interface AppBrandingProps {
  compact?: boolean;
  subtitleOverride?: string;
}

export function AppBranding({
  compact = false,
  subtitleOverride
}: AppBrandingProps) {
  return (
    <Link
      href="/"
      className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded-xl"
    >
      {/* Official Unboxed Eagle Eyes Emblem — Larger & Transparent */}
      <EagleEyesLogo size="md" />

      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-xs xs:text-sm sm:text-base font-bold tracking-[0.06em] uppercase text-[#F3F6FB] truncate">
            {APP_CONFIG.name}
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/[0.04] border border-[var(--border-subtle)] text-[#98A4B8] text-[10px] font-mono uppercase tracking-wider shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
            <span>Live Command</span>
          </span>
        </div>
        {!compact && (
          <p className="text-[11px] text-[#98A4B8] truncate max-w-[190px] xs:max-w-[260px] sm:max-w-[360px] lg:max-w-[440px]">
            {subtitleOverride || APP_CONFIG.subtitle}
          </p>
        )}
      </div>
    </Link>
  );
}

interface MobileNavigationProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab?: DashboardTab;
  onSelectTab?: (tab: DashboardTab) => void;
  multiViewCount?: number;
  favoritesCount?: number;
  onLogout?: () => void;
  loggingOut?: boolean;
}

export function resolveRouteBreadcrumbs(
  pathname?: string | null,
  explicitBreadcrumbs?: Array<{ label: string; href?: string }>
): Array<{ label: string; href?: string }> {
  if (explicitBreadcrumbs && explicitBreadcrumbs.length > 0) {
    return explicitBreadcrumbs;
  }
  if (!pathname || pathname === "/") {
    return [{ label: "Command Center" }];
  }
  if (pathname.startsWith("/unras")) {
    return [{ label: "Unjuk Rasa" }];
  }
  if (pathname.startsWith("/favorites")) {
    return [{ label: "Favorite CCTV" }];
  }
  if (pathname.startsWith("/kamera")) {
    return [{ label: "38 Provinsi" }];
  }
  if (pathname.startsWith("/analytics/manage")) {
    return [
      { label: "Analisis & Infografis", href: "/analytics" },
      { label: "Manajemen Dataset" }
    ];
  }
  if (pathname.startsWith("/analytics")) {
    return [{ label: "Analisis & Infografis" }];
  }
  if (pathname.startsWith("/about")) {
    return [{ label: "Tentang Sistem" }];
  }
  return [{ label: "Command Center" }];
}

export function MobileNavigation({
  isOpen,
  onClose,
  favoritesCount = 0,
  onLogout,
  loggingOut = false
}: MobileNavigationProps) {
  const pathname = usePathname();

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("resize"));
    }
  }, [isOpen]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="mobile-navigation-drawer"
          data-testid="mobile-navigation-drawer"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          transition={SPRINGS.drawer}
          className="xl:hidden border-t border-sky-500/20 bg-[#050c19]/95 px-3 sm:px-4 py-3 space-y-3 overflow-hidden"
        >
          <div className="grid grid-cols-2 gap-1.5">
            <Link
              href="/"
              onClick={onClose}
              data-testid="mobile-nav-command-center"
              className={`flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors border ${
                pathname === "/"
                  ? "bg-sky-500/15 border-sky-400/45 text-cyan-200"
                  : "bg-slate-900/80 border-sky-500/15 text-slate-200 hover:bg-sky-500/[0.07]"
              }`}
            >
              <MapIcon className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>Command Center</span>
            </Link>
            <Link
              href="/unras"
              onClick={onClose}
              data-testid="mobile-nav-unras"
              className={`flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors border ${
                pathname?.startsWith("/unras")
                  ? "bg-sky-500/15 border-sky-400/45 text-cyan-200"
                  : "bg-slate-900/80 border-sky-500/15 text-slate-200 hover:bg-sky-500/[0.07]"
              }`}
            >
              <Activity className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Unjuk Rasa</span>
            </Link>
            <Link
              href="/favorites"
              onClick={onClose}
              data-testid="mobile-nav-favorites"
              className={`flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors border ${
                pathname?.startsWith("/favorites")
                  ? "bg-sky-500/15 border-sky-400/45 text-cyan-200"
                  : "bg-slate-900/80 border-sky-500/15 text-slate-200 hover:bg-sky-500/[0.07]"
              }`}
            >
              <Heart
                className={`w-3.5 h-3.5 shrink-0 ${
                  favoritesCount > 0 ? "fill-sky-400 text-sky-400" : "text-sky-400"
                }`}
              />
              <span>Favorite CCTV ({favoritesCount})</span>
            </Link>
            <Link
              href="/kamera"
              onClick={onClose}
              className={`flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors border ${
                pathname?.startsWith("/kamera")
                  ? "bg-sky-500/15 border-sky-400/45 text-cyan-200"
                  : "bg-slate-900/80 border-sky-500/15 text-slate-200 hover:bg-sky-500/[0.07]"
              }`}
            >
              <Building2 className="w-3.5 h-3.5 text-slate-200 shrink-0" />
              <span>38 Provinsi</span>
            </Link>
            <Link
              href="/analytics"
              onClick={onClose}
              data-testid="mobile-nav-analytics"
              className={`flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors border ${
                pathname?.startsWith("/analytics")
                  ? "bg-sky-500/15 border-sky-400/45 text-cyan-200"
                  : "bg-slate-900/80 border-sky-500/15 text-slate-200 hover:bg-sky-500/[0.07]"
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>Analisis &amp; Infografis</span>
            </Link>
            <Link
              href="/about"
              onClick={onClose}
              className={`flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors border min-w-0 ${
                pathname?.startsWith("/about")
                  ? "bg-sky-500/15 border-sky-400/45 text-cyan-200"
                  : "bg-slate-900/80 border-sky-500/15 text-slate-200 hover:bg-sky-500/[0.07]"
              }`}
            >
              <Info className="w-3.5 h-3.5 text-[#98A4B8] shrink-0" />
              <span>Tentang Sistem</span>
            </Link>
          </div>

          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              disabled={loggingOut}
              data-testid="mobile-logout-button"
              className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-slate-800/80 hover:bg-rose-950/70 border border-slate-700/80 hover:border-rose-500/50 text-xs font-semibold text-slate-200 hover:text-rose-200 transition-colors disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span>{loggingOut ? "Keluar..." : "Keluar"}</span>
            </button>
          )}

          <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#98A4B8]">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[#98A4B8]">
              {APP_CONFIG.subtitle}
            </span>
            <span className="text-[#657287]">{APP_CONFIG.copyright}</span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

interface ResponsiveHeaderProps {
  activeTab?: DashboardTab;
  onSelectTab?: (tab: DashboardTab) => void;
  multiViewCount?: number;
  breadcrumbs?: Array<{ label: string; href?: string }>;
  rightActions?: React.ReactNode;
}

function LiveIntelligenceMarquee({
  prefersReducedMotion
}: {
  prefersReducedMotion: boolean;
}) {
  const [items, setItems] = useState<MarqueeItem[]>([]);

  useEffect(() => {
    let cancelled = false;

    const fetchRecentAlerts = async () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        return;
      }
      try {
        const res = await fetch("/api/protests/sync-logs?limit=5", {
          cache: "no-store",
          credentials: "same-origin"
        });
        if (!res.ok) return;
        const json = await res.json();
        if (cancelled || !json?.success || !Array.isArray(json.data)) return;
        const extracted = buildMarqueeItemsFromSyncLogs(json.data);
        if (extracted.length > 0) {
          setItems((prev) => mergeMarqueeItems(prev, extracted));
        }
      } catch {}
    };

    void fetchRecentAlerts();
    const timer = setInterval(fetchRecentAlerts, 60000);

    const handleEditFailed = (e: Event) => {
      const detail = (e as CustomEvent<{ protestId?: string; error?: string }>).detail;
      if (!detail?.error) return;
      const nowIso = new Date().toISOString();
      setItems((prev) =>
        mergeMarqueeItems(prev, [
          {
            id: `edit-failed:${detail.protestId || "unknown"}:${detail.error}`,
            severity: "critical",
            message: `Gagal simpan UNRAS: ${detail.error}`,
            timestamp: nowIso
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
      if (!sync || (!sync.skipped && sync.status !== "failed")) return;
      const label = detail?.kodeUnras || detail?.protestId || "UNRAS";
      setItems((prev) =>
        mergeMarqueeItems(prev, [
          {
            id: `outbound-warn:${detail?.protestId || label}:${sync.status || "skipped"}`,
            severity: "warning",
            message: `Sinkronisasi Excel ${label} dilewati (${sync.status || "skipped"})`,
            timestamp: new Date().toISOString()
          }
        ])
      );
    };

    window.addEventListener("scc-protest-edit-failed", handleEditFailed);
    window.addEventListener("scc-protest-saved", handleProtestSaved);

    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("scc-protest-edit-failed", handleEditFailed);
      window.removeEventListener("scc-protest-saved", handleProtestSaved);
    };
  }, []);

  const hasItems = items.length > 0;
  const topSeverity = items[0]?.severity;
  const dotClass = !hasItems
    ? "bg-slate-500"
    : topSeverity === "critical"
    ? "bg-red-400"
    : topSeverity === "warning"
    ? "bg-amber-400"
    : "bg-cyan-400";

  const combinedText = items.map((item) => item.message).join("  •  ");

  return (
    <div
      data-testid="sidebar-intelligence-marquee"
      tabIndex={0}
      aria-live="polite"
      className="group relative h-7 px-2 rounded-md bg-[#071122] border border-slate-800/80 flex items-center gap-1.5 overflow-hidden focus:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400/60"
      title={hasItems ? combinedText : MARQUEE_EMPTY_TEXT}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
      {!hasItems ? (
        <span className="text-[10px] font-medium text-slate-400 truncate">
          {MARQUEE_EMPTY_TEXT}
        </span>
      ) : prefersReducedMotion ? (
        <span className="text-[10px] font-medium text-cyan-200/90 truncate">
          {combinedText}
        </span>
      ) : (
        <div className="flex-1 min-w-0 overflow-hidden">
          <div className="ee-sidebar-marquee-track whitespace-nowrap text-[10px] font-medium text-cyan-200/90 inline-block">
            {combinedText}
          </div>
          <style jsx>{`
            .ee-sidebar-marquee-track {
              padding-left: 100%;
              animation: ee-sidebar-marquee 24s linear infinite;
            }
            .group:hover .ee-sidebar-marquee-track,
            .group:focus-within .ee-sidebar-marquee-track {
              animation-play-state: paused;
            }
            @keyframes ee-sidebar-marquee {
              0% {
                transform: translateX(0);
              }
              100% {
                transform: translateX(-100%);
              }
            }
          `}</style>
        </div>
      )}
    </div>
  );
}

/**
 * Breathing Navbar (adapted from Framer zaglB4 + NavLinkPill).
 * Floating obsidian glass shell with restrained ambient horizontal drift,
 * unboxed Eagle Eyes emblem, pill active indicators, and cohesive mobile drawer.
 */
export function ResponsiveHeader({
  activeTab,
  onSelectTab,
  multiViewCount = 0,
  breadcrumbs,
  rightActions
}: ResponsiveHeaderProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const { favorites } = useFavorites();
  const pathname = usePathname();
  const router = useRouter();
  const prefersReducedMotion = usePrefersReducedMotion();

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      clearAnalyticsCache();
      clearFavoritesUserCache();
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin"
      });
    } finally {
      router.replace("/login");
      router.refresh();
      setLoggingOut(false);
    }
  }

  const routeNavItems = [
    {
      href: "/",
      label: "Command Center",
      icon: <MapIcon className="w-3.5 h-3.5" />,
      active: pathname === "/",
      testId: "header-link-command-center"
    },
    {
      href: "/unras",
      label: "Unjuk Rasa",
      icon: <Activity className="w-3.5 h-3.5 text-amber-400" />,
      active: pathname?.startsWith("/unras"),
      testId: "header-link-unras"
    },
    {
      href: "/favorites",
      label: `Favorite CCTV (${favorites.length})`,
      icon: (
        <Heart
          className={`w-3.5 h-3.5 ${
            favorites.length > 0 ? "fill-[#60A5FA] text-[#60A5FA]" : ""
          }`}
        />
      ),
      active: pathname?.startsWith("/favorites"),
      testId: "header-link-favorites"
    },
    {
      href: "/kamera",
      label: "38 Provinsi",
      icon: <Building2 className="w-3.5 h-3.5" />,
      active: pathname?.startsWith("/kamera"),
      testId: "header-link-provinces"
    },
    {
      href: "/analytics",
      label: "Analisis & Infografis",
      icon: <BarChart3 className="w-3.5 h-3.5 text-sky-400" />,
      active: pathname?.startsWith("/analytics"),
      testId: "header-link-analytics"
    },
    {
      href: "/about",
      label: "Tentang Sistem",
      icon: <Info className="w-3.5 h-3.5" />,
      active: pathname?.startsWith("/about"),
      testId: "header-link-about"
    }
  ];

  const resolvedBreadcrumbs = resolveRouteBreadcrumbs(pathname, breadcrumbs);

  const [wibClock, setWibClock] = useState<string>("");
  useEffect(() => {
    const updateClock = () => {
      try {
        setWibClock(
          new Intl.DateTimeFormat("id-ID", {
            timeZone: "Asia/Jakarta",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false
          }).format(new Date()) + " WIB"
        );
      } catch {
        setWibClock("");
      }
    };
    updateClock();
    const timer = setInterval(updateClock, 30000);
    return () => clearInterval(timer);
  }, []);

  return (
    <>
      {/* Desktop Left Tech Intelligence Sidebar (xl+) */}
      <aside
        data-testid="tech-sidebar"
        aria-label="Navigasi Sidebar Utama"
        className="hidden xl:flex fixed left-0 top-0 bottom-0 w-[224px] z-[450] flex-col justify-between bg-[#050c19] border-r border-slate-800/80 px-2.5 py-2.5"
      >
        <div className="space-y-2 min-h-0 overflow-y-auto">
          <Link
            href="/"
            data-testid="sidebar-brand-link"
            className="flex flex-col items-start px-1.5 pt-1 pb-2.5 border-b border-slate-800/80 space-y-2 group focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 rounded-lg"
          >
            <EagleEyesLogo
              size="md"
              animateHover={false}
              className="!w-[38px] !h-[38px] lg:!w-[44px] lg:!h-[44px] xl:!w-[52px] xl:!h-[52px] shrink-0"
            />
            <div className="w-full space-y-0.5 min-w-0">
              <div className="text-[15px] xl:text-[15.5px] font-bold tracking-[0.03em] uppercase text-[#F3F6FB] leading-tight truncate">
                {APP_CONFIG.name}
              </div>
              <p className="text-[9.5px] font-mono font-medium uppercase tracking-[0.06em] text-sky-400/85 leading-[1.3]">
                TECH INTELLIGENCE MONITORING SYSTEM
              </p>
            </div>
          </Link>

          {/* Compact Global Intelligence Marquee */}
          <LiveIntelligenceMarquee prefersReducedMotion={prefersReducedMotion} />

          {/* Navigation */}
          <nav aria-label="Menu Sidebar" className="space-y-1">
            {routeNavItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                data-testid={item.testId}
                className={`relative flex items-center gap-2 h-9 px-2 rounded-lg text-[11.5px] transition-colors [&>svg]:w-[15px] [&>svg]:h-[15px] [&>svg]:shrink-0 ${
                  item.active
                    ? "font-semibold text-cyan-200 bg-cyan-500/[0.11] border border-cyan-400/30"
                    : "font-medium text-[#98A4B8] hover:text-[#F3F6FB] hover:bg-white/[0.04] border border-transparent"
                }`}
              >
                {item.active && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-cyan-400"
                  />
                )}
                {item.icon}
                <span className="truncate leading-none">{item.label}</span>
              </Link>
            ))}
          </nav>
        </div>

        {/* Sidebar Bottom Operational Network Card */}
        <div className="pt-2 border-t border-slate-800/80 shrink-0">
          <div className="rounded-lg border border-slate-800/90 bg-[#071122] px-2.5 py-1.5 space-y-0.5">
            <p className="text-[9px] font-mono font-semibold uppercase tracking-wider text-sky-300/90 leading-tight">
              SCC OPERATIONAL NETWORK
            </p>
            <div className="flex items-center justify-between text-[10.5px] leading-snug text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Wilayah Terpantau
              </span>
              <span className="font-mono font-semibold text-white">38 Prov</span>
            </div>
            <div className="flex items-center justify-between text-[10.5px] leading-snug text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
                Mode Sistem
              </span>
              <span className="font-mono font-semibold text-emerald-400">ONLINE</span>
            </div>
          </div>
        </div>
      </aside>

      <header className="sticky top-0 z-[500] pointer-events-none px-2.5 sm:px-4 lg:px-6 pt-2 sm:pt-2.5">
        <nav
          aria-label="Navigasi Utama"
          className="pointer-events-auto relative max-w-[1600px] mx-auto rounded-2xl ee-shell-surface overflow-x-clip"
        >
          {/* Subtle Restrained Breathing Ambient Glow Inside Shell */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
          >
            <div
              className="ee-breathe-ambient absolute -top-12 left-6 w-64 sm:w-80 h-28 rounded-full"
              style={{
                background:
                  "radial-gradient(50% 50% at 50% 50%, rgba(56, 189, 248, 0.2) 0%, rgba(56, 189, 248, 0) 100%)",
                filter: "blur(26px)"
              }}
            />
          </div>

          <div className="relative z-[1] px-3 sm:px-4 lg:px-5 py-2 sm:py-2.5">
            {/* Primary Top Utility Bar */}
            <div className="flex items-center justify-between gap-2 sm:gap-4">
              {/* Mobile/Tablet Brand (< xl) */}
              <div className="xl:hidden min-w-0 flex-1">
                <AppBranding />
              </div>

              {/* Desktop Breadcrumbs (xl+) */}
              <div
                data-testid="header-breadcrumbs"
                className="hidden xl:flex flex-wrap items-center gap-1.5 min-w-0 flex-1 text-xs text-[#98A4B8]"
              >
                <Link
                  href="/"
                  className="hover:text-cyan-300 shrink-0 transition-colors font-semibold text-slate-300"
                >
                  {APP_CONFIG.name}
                </Link>
                {resolvedBreadcrumbs.map((bc, idx) => (
                  <React.Fragment key={idx}>
                    <ChevronRight className="w-3.5 h-3.5 text-[#657287] shrink-0" />
                    {bc.href ? (
                      <Link
                        href={bc.href}
                        className="hover:text-cyan-300 truncate max-w-[180px] transition-colors"
                      >
                        {bc.label}
                      </Link>
                    ) : (
                      <span className="text-[#F3F6FB] font-medium truncate max-w-[260px]">
                        {bc.label}
                      </span>
                    )}
                  </React.Fragment>
                ))}
              </div>

              {/* Right Desktop Status & Actions (xl+) */}
              <div className="hidden xl:flex items-center gap-2 shrink-0">
                {wibClock && (
                  <span className="px-2.5 py-1 rounded-lg bg-[#060f1f]/80 border border-sky-500/20 text-[11px] font-mono text-slate-200">
                    {wibClock}
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg ee-badge-healthy text-[10px] font-mono font-bold uppercase tracking-wider">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  <span>ALL SYSTEMS OPERATIONAL</span>
                </span>
                {rightActions}
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={loggingOut}
                  title="Keluar dari Sesi"
                  data-testid="header-logout-button"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800/80 hover:bg-rose-950/70 border border-slate-700/80 hover:border-rose-500/50 text-xs font-medium text-slate-300 hover:text-rose-200 transition-colors disabled:opacity-50"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{loggingOut ? "Keluar..." : "Keluar"}</span>
                </button>
              </div>

            {/* Mobile/Tablet Hamburger Button (< xl) */}
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              aria-label="Toggle Menu Navigasi"
              aria-expanded={mobileMenuOpen}
              data-testid="mobile-menu-toggle"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className="xl:hidden p-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-[var(--border-default)] text-[#F3F6FB] shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
            >
              {mobileMenuOpen ? (
                <X className="w-5 h-5 text-white" />
              ) : (
                <Menu className="w-5 h-5" />
              )}
            </motion.button>
          </div>

          {/* Mobile/Tablet Breadcrumb Row (< xl) */}
          {resolvedBreadcrumbs.length > 0 && (
            <div
              className="xl:hidden mt-2 pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs text-[#98A4B8]"
            >
              <div className="flex flex-wrap items-center gap-1 min-w-0">
                <Link
                  href="/"
                  className="hover:text-[#60A5FA] shrink-0 transition-colors"
                >
                  {APP_CONFIG.name}
                </Link>
                {resolvedBreadcrumbs.map((bc, idx) => (
                  <React.Fragment key={idx}>
                    <ChevronRight className="w-3.5 h-3.5 text-[#657287] shrink-0" />
                    {bc.href ? (
                      <Link
                        href={bc.href}
                        className="hover:text-[#60A5FA] truncate max-w-[150px] sm:max-w-[240px] transition-colors"
                      >
                        {bc.label}
                      </Link>
                    ) : (
                      <span className="text-[#F3F6FB] font-medium truncate max-w-[180px] sm:max-w-[300px]">
                        {bc.label}
                      </span>
                    )}
                  </React.Fragment>
                ))}
              </div>
              {rightActions && (
                <div className="flex xl:hidden items-center gap-1.5 flex-wrap">
                  {rightActions}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Collapsible Mobile Drawer */}
        <MobileNavigation
          isOpen={mobileMenuOpen}
          onClose={() => setMobileMenuOpen(false)}
          activeTab={activeTab}
          onSelectTab={onSelectTab}
          multiViewCount={multiViewCount}
          favoritesCount={favorites.length}
          onLogout={handleLogout}
          loggingOut={loggingOut}
        />
      </nav>
    </header>
    </>
  );
}

export const ResponsiveNavigation = ResponsiveHeader;

function FooterPillLink({
  href,
  label,
  external = false
}: {
  href: string;
  label: string;
  external?: boolean;
}) {
  const baseClass =
    "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-[#98A4B8] hover:text-[#F3F6FB] hover:bg-white/[0.06] transition-all duration-150 hover:-translate-y-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]";

  if (external) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={`${baseClass} font-mono`}
      >
        <span>{label}</span>
        <ArrowUpRight className="w-3 h-3 opacity-60 shrink-0" />
      </a>
    );
  }

  return (
    <Link href={href} className={baseClass}>
      <span>{label}</span>
    </Link>
  );
}

/**
 * Breathing Footer (adapted from Framer aoASzs + FooterLink).
 * Matches the Breathing Navbar glass shell, removes fake social links,
 * preserves clean Eagle Eyes branding, and includes only real application links.
 */
export function AppFooter() {
  const prefersReducedMotion = usePrefersReducedMotion();

  return (
    <footer
      data-testid="app-footer"
      className="w-full px-2.5 sm:px-4 lg:px-6 pt-4 pb-6 sm:pb-8"
    >
      <motion.div
        initial={prefersReducedMotion ? false : { opacity: 0.9, y: 6 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: "some" }}
        transition={{ duration: 0.35, ease: EASE_STANDARD }}
        className="relative z-[1] max-w-[1600px] mx-auto rounded-2xl sm:rounded-3xl ee-shell-surface overflow-hidden"
      >
        {/* Subtle Restrained Breathing Glows Inside Shell */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
        >
          <div
            className="ee-breathe-ambient absolute -bottom-16 -left-6 w-72 sm:w-96 h-40 rounded-full"
            style={{
              background:
                "radial-gradient(50% 50% at 50% 50%, rgba(59, 130, 246, 0.16) 0%, rgba(59, 130, 246, 0) 100%)",
              filter: "blur(32px)"
            }}
          />
          <div
            className="ee-breathe-ambient absolute -top-12 right-6 w-64 sm:w-80 h-32 rounded-full"
            style={{
              background:
                "radial-gradient(50% 50% at 50% 50%, rgba(226, 232, 240, 0.08) 0%, rgba(226, 232, 240, 0) 100%)",
              filter: "blur(30px)",
              animationDelay: "1.8s"
            }}
          />
        </div>

        <div className="relative z-[1] px-4 sm:px-6 lg:px-10 py-6 sm:py-8 space-y-6">
          {/* Top Row: Brand Identity + Bank Indonesia Attribution + Real Navigation Columns */}
          <div className="flex flex-col md:flex-row items-start justify-between gap-6 sm:gap-8">
            {/* Brand & Institutional Identity */}
            <div className="space-y-4 max-w-md min-w-0">
              <div className="flex items-center gap-3">
                <EagleEyesLogo size="md" animateHover={false} />
                <div className="min-w-0">
                  <p className="text-sm sm:text-base font-bold tracking-[0.06em] uppercase text-[#F3F6FB] truncate">
                    {APP_CONFIG.name}
                  </p>
                  <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#98A4B8]">
                    {APP_CONFIG.subtitle}
                  </p>
                </div>
              </div>
              <p className="text-xs leading-relaxed text-[#98A4B8]">
                {APP_CONFIG.description}
              </p>

              {/* Restrained Bank Indonesia Institutional Identity */}
              <div
                data-testid="footer-institutional-identity"
                className="pt-3.5 border-t border-[var(--border-subtle)] flex items-center gap-3 min-w-0"
              >
                <svg
                  width="0"
                  height="0"
                  aria-hidden="true"
                  focusable="false"
                  className="absolute pointer-events-none"
                >
                  <defs>
                    <filter
                      id="ee-bi-alpha-knockout"
                      colorInterpolationFilters="sRGB"
                    >
                      <feColorMatrix
                        type="matrix"
                        values="0 0 0 0 0.953  0 0 0 0 0.965  0 0 0 0 0.984  0.78 0.78 0.78 0 -0.38"
                      />
                    </filter>
                  </defs>
                </svg>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={APP_CONFIG.institutional.logoPath}
                  alt={APP_CONFIG.institutional.ownerName}
                  data-testid="bank-indonesia-footer-logo"
                  width={768}
                  height={768}
                  className="w-11 h-11 sm:w-12 sm:h-12 object-contain shrink-0 select-none bg-transparent"
                  style={{
                    filter: "url(#ee-bi-alpha-knockout)"
                  }}
                />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-semibold text-[#F3F6FB] tracking-[0.01em] leading-snug">
                    {APP_CONFIG.institutional.propertyOfText}
                  </p>
                  <p className="text-[11px] font-medium text-[#E2E8F0] leading-snug">
                    {APP_CONFIG.institutional.poweredByText}
                  </p>
                  <p className="text-[11px] font-mono text-[#98A4B8] leading-snug">
                    {APP_CONFIG.institutional.developedByText}
                  </p>
                  <p className="text-[11px] font-mono text-[#98A4B8] leading-snug">
                    {APP_CONFIG.institutional.dataAnalysisByText}
                  </p>
                </div>
              </div>
            </div>

            {/* Structured Real Application Columns */}
            <div className="grid grid-cols-2 gap-6 sm:gap-12 w-full md:w-auto">
              <div className="space-y-1.5">
                <h3 className="px-2.5 text-[11px] font-mono font-semibold uppercase tracking-[0.14em] text-[#60A5FA]">
                  Navigasi
                </h3>
                <ul className="space-y-0.5 list-none m-0 p-0">
                  <li>
                    <FooterPillLink href="/" label="Command Center" />
                  </li>
                  <li>
                    <FooterPillLink href="/favorites" label="Favorite CCTV" />
                  </li>
                  <li>
                    <FooterPillLink
                      href="/kamera"
                      label="Direktori 38 Provinsi"
                    />
                  </li>
                  <li>
                    <FooterPillLink href="/about" label="Tentang Sistem" />
                  </li>
                </ul>
              </div>

              <div className="space-y-1.5">
                <h3 className="px-2.5 text-[11px] font-mono font-semibold uppercase tracking-[0.14em] text-[#E2E8F0]">
                  Data & Telemetri
                </h3>
                <ul className="space-y-0.5 list-none m-0 p-0">
                  <li>
                    <FooterPillLink
                      href="/?view=multiview"
                      label="Multi-View Wall"
                    />
                  </li>
                  <li>
                    <FooterPillLink
                      href="/api/stats"
                      label="API Statistik"
                      external
                    />
                  </li>
                  <li>
                    <FooterPillLink
                      href="/api/sources"
                      label="API Sumber"
                      external
                    />
                  </li>
                  <li>
                    <FooterPillLink
                      href="/api/provinces"
                      label="API 38 Provinsi"
                      external
                    />
                  </li>
                </ul>
              </div>
            </div>
          </div>

          {/* Hairline Divider */}
          <div className="h-px w-full bg-[var(--border-subtle)]" />

          {/* Bottom Copyright Section */}
          <div
            data-testid="footer-copyright-bar"
            className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-[11px] text-[#98A4B8]"
          >
            <p className="text-[#98A4B8]">
              © 2026{" "}
              <span className="text-[#E2E8F0] font-medium">
                {APP_CONFIG.name}
              </span>
              . All rights reserved.
            </p>
            <div className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-[#98A4B8]">
              <Radio className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
              <span>38 Provinsi Indonesia • Pemantauan Real-Time</span>
            </div>
          </div>
        </div>
      </motion.div>
    </footer>
  );
}

/**
 * Route-aware global footer rendered in RootLayout for all authenticated pages,
 * excluding standalone auth/error views (/login, /access-denied).
 */
export function GlobalAppFooter() {
  const pathname = usePathname();
  if (pathname?.startsWith("/login") || pathname?.startsWith("/access-denied")) {
    return null;
  }
  return <AppFooter />;
}

/**
 * Standardized main content container shared by all authenticated pages so
 * horizontal boundaries (px-2.5 sm:px-4 lg:px-6 + inner max-w-[1600px])
 * match ResponsiveHeader and AppFooter identically.
 */
export function AppMain({
  children,
  className = "py-4 sm:py-6",
  contentClassName = ""
}: {
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
}) {
  return (
    <main
      className={`relative z-[1] flex-1 w-full min-w-0 box-border px-2.5 sm:px-4 lg:px-6 ${className}`}
    >
      <div className={`max-w-[1600px] w-full mx-auto min-w-0 ${contentClassName}`}>
        {children}
      </div>
    </main>
  );
}
