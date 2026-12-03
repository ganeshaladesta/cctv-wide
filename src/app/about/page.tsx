import React from "react";
import Link from "next/link";
import { Shield, Globe2, Video, Eye, CheckCircle2 } from "lucide-react";
import { APP_CONFIG } from "@/lib/branding";
import { ResponsiveHeader, AppFooter } from "@/components/branding";
import { EagleEyesLogo, ProgramsCard } from "@/components/motion-ui";
import { getDataStore } from "@/lib/data-store";

export default function AboutPage() {
  const store = getDataStore();
  const stats = store.getStats();

  return (
    <div className="min-h-screen bg-transparent text-[#F3F6FB] flex flex-col">
      <ResponsiveHeader breadcrumbs={[{ label: "Tentang Sistem" }]} />

      <main className="relative z-[1] flex-1 max-w-5xl w-full mx-auto px-3 sm:px-4 lg:px-6 py-6 sm:py-10 space-y-6">
        <div className="p-5 sm:p-8 rounded-2xl ee-tech-panel space-y-6 shadow-[0_8px_30px_rgba(2,12,27,0.5)]">
          <div className="flex flex-col sm:flex-row sm:items-center gap-5 border-b border-sky-500/20 pb-6">
            <EagleEyesLogo size="lg" animateHover={false} />
            <div className="space-y-2 min-w-0">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-500/10 border border-sky-400/25 text-sky-300 text-[11px] font-mono uppercase tracking-[0.12em]">
                <Eye className="w-3.5 h-3.5 text-sky-400" />
                <span>{APP_CONFIG.subtitle}</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                {APP_CONFIG.name}
              </h1>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-2xl">
                {APP_CONFIG.description}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <ProgramsCard
              index={0}
              enableShimmer
              className="p-4 rounded-xl bg-slate-950/60 border border-sky-500/25 hover:border-sky-400/50"
            >
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span>Total Kamera</span>
                <Video className="w-4 h-4 text-sky-400" />
              </div>
              <p className="text-lg font-extrabold text-white mt-1 font-mono tabular-nums">
                {stats.total_cameras.toLocaleString("id-ID")}
              </p>
            </ProgramsCard>

            <ProgramsCard
              index={1}
              enableShimmer
              className="p-4 rounded-xl bg-slate-950/60 border border-sky-500/25 hover:border-emerald-400/50"
            >
              <div className="flex items-center justify-between text-xs text-emerald-400">
                <span>Kamera Online</span>
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <p className="text-lg font-extrabold text-emerald-400 mt-1 font-mono tabular-nums">
                {stats.online_cameras.toLocaleString("id-ID")}
              </p>
            </ProgramsCard>

            <ProgramsCard
              index={2}
              enableShimmer
              className="p-4 rounded-xl bg-slate-950/60 border border-sky-500/25 hover:border-amber-400/50"
            >
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span>Cakupan Wilayah</span>
                <Globe2 className="w-4 h-4 text-amber-400" />
              </div>
              <p className="text-lg font-extrabold text-amber-300 mt-1 font-mono tabular-nums">
                {stats.total_provinces} Provinsi • {stats.total_cities} Kota/Kab
              </p>
            </ProgramsCard>

            <ProgramsCard
              index={3}
              enableShimmer
              className="p-4 rounded-xl bg-slate-950/60 border border-sky-500/25 hover:border-sky-400/50"
            >
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span>Instansi Sumber</span>
                <Shield className="w-4 h-4 text-sky-400" />
              </div>
              <p className="text-lg font-extrabold text-sky-300 mt-1 font-mono tabular-nums">
                {stats.total_sources.toLocaleString("id-ID")}
              </p>
            </ProgramsCard>
          </div>

          <div className="pt-4 flex flex-wrap items-center justify-between gap-3 border-t border-sky-500/15 text-xs text-slate-400">
            <span>{APP_CONFIG.copyright}</span>
            <Link
              href="/"
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold transition-colors"
            >
              Kembali ke Dashboard Utama
            </Link>
          </div>
        </div>
      </main>

      <AppFooter />
    </div>
  );
}
