import React from "react";

export default function Loading() {
  return (
    <div
      data-testid="command-center-loading-skeleton"
      className="min-h-screen w-full max-w-full overflow-x-clip bg-[#030712] text-[#F3F6FB] flex flex-col xl:pl-60"
    >
      {/* Desktop Left Sidebar Skeleton (xl+) */}
      <aside
        aria-hidden="true"
        className="hidden xl:flex fixed left-0 top-0 bottom-0 w-60 z-[450] flex-col justify-between bg-[#050c19]/95 border-r border-sky-500/20 p-4"
      >
        <div className="space-y-3">
          <div className="px-2.5 pt-0.5 pb-3 border-b border-sky-500/15 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="w-9 h-9 rounded-full bg-slate-800/80 animate-pulse" />
              <div className="h-5 w-24 rounded-full bg-slate-800/80 animate-pulse" />
            </div>
            <div className="space-y-1.5">
              <div className="h-4 w-32 rounded bg-slate-800/80 animate-pulse" />
              <div className="h-3 w-36 rounded bg-slate-800/60 animate-pulse" />
            </div>
          </div>
          <div className="space-y-1.5">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-9 w-full rounded-xl bg-slate-900/70 animate-pulse" />
            ))}
          </div>
        </div>
        <div className="pt-3 border-t border-sky-500/15">
          <div className="h-20 rounded-xl border border-sky-500/15 bg-[#071122]/90 animate-pulse" />
        </div>
      </aside>

      {/* Top Utility Bar Skeleton */}
      <div className="px-2.5 sm:px-4 lg:px-6 pt-2 sm:pt-2.5">
        <div className="max-w-[1600px] mx-auto rounded-2xl border border-sky-500/20 bg-[#060f1f]/85 px-4 py-2.5 flex items-center justify-between gap-3">
          <div className="h-5 w-44 rounded bg-slate-800/80 animate-pulse" />
          <div className="hidden xl:flex items-center gap-2">
            <div className="h-7 w-20 rounded-lg bg-slate-800/70 animate-pulse" />
            <div className="h-7 w-40 rounded-lg bg-slate-800/70 animate-pulse" />
            <div className="h-7 w-20 rounded-lg bg-slate-800/70 animate-pulse" />
          </div>
        </div>
      </div>

      {/* Workspace Tab Strip Skeleton */}
      <div className="px-2.5 sm:px-4 lg:px-6 pt-2">
        <div className="max-w-[1600px] mx-auto flex items-center gap-1.5 rounded-xl bg-[#060f1f]/80 border border-sky-500/20 p-1">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-7 w-28 rounded-lg bg-slate-800/70 animate-pulse" />
          ))}
        </div>
      </div>

      {/* Overview Body Skeleton */}
      <div className="px-2.5 sm:px-4 lg:px-6 py-3 space-y-4 max-w-[1600px] mx-auto w-full">
        {/* Top Banner */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1.5">
            <div className="h-6 w-52 rounded bg-slate-800/80 animate-pulse" />
            <div className="h-3.5 w-72 rounded bg-slate-800/60 animate-pulse" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-8 w-32 rounded-xl bg-slate-800/70 animate-pulse" />
            <div className="h-8 w-28 rounded-xl bg-slate-800/70 animate-pulse" />
          </div>
        </div>

        {/* 4 Primary UNRAS KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="rounded-2xl border border-sky-500/20 bg-[#071122]/85 p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="h-3.5 w-32 rounded bg-slate-800/80 animate-pulse" />
                <div className="h-4 w-4 rounded bg-slate-800/70 animate-pulse" />
              </div>
              <div className="flex items-end justify-between gap-2">
                <div className="space-y-1.5">
                  <div className="h-8 w-16 rounded bg-slate-800/90 animate-pulse" />
                  <div className="h-3.5 w-40 rounded bg-slate-800/60 animate-pulse" />
                </div>
                <div className="h-5 w-14 rounded-md bg-slate-800/70 animate-pulse" />
              </div>
            </div>
          ))}
        </div>

        {/* 3 Secondary Infrastructure Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-[58px] rounded-xl border border-sky-500/15 bg-[#071122]/80 px-3.5 py-2.5 flex items-center justify-between animate-pulse"
            >
              <div className="h-6 w-40 rounded bg-slate-800/70" />
              <div className="h-4 w-20 rounded bg-slate-800/60" />
            </div>
          ))}
        </div>

        {/* 12-Column Asymmetric Grid */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start xl:items-stretch">
          <div className="xl:col-span-8 flex flex-col gap-4 min-w-0">
            {/* Map Card Skeleton */}
            <div className="rounded-2xl border border-sky-500/20 bg-[#071122]/85 p-4 flex flex-col gap-3 xl:flex-1">
              <div className="flex items-center justify-between">
                <div className="h-8 w-56 rounded bg-slate-800/75 animate-pulse" />
                <div className="h-7 w-36 rounded-lg bg-slate-800/75 animate-pulse" />
              </div>
              <div className="rounded-xl border border-sky-500/20 bg-[#0a1324] h-[300px] sm:h-[340px] xl:h-[clamp(340px,43dvh,465px)] animate-pulse" />
            </div>

            {/* CCTV Monitoring Card Skeleton */}
            <div className="rounded-2xl border border-sky-500/20 bg-[#071122]/85 p-4 space-y-3 shrink-0">
              <div className="flex items-center justify-between">
                <div className="h-8 w-44 rounded bg-slate-800/75 animate-pulse" />
                <div className="h-4 w-28 rounded bg-slate-800/70 animate-pulse" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="rounded-xl border border-sky-500/20 bg-[#050a14] overflow-hidden flex flex-col"
                  >
                    <div className="aspect-video w-full bg-slate-900/80 animate-pulse" />
                    <div className="px-2.5 py-2 border-t border-sky-500/15 space-y-1.5">
                      <div className="h-3 w-3/4 rounded bg-slate-800/80 animate-pulse" />
                      <div className="h-2.5 w-1/2 rounded bg-slate-800/60 animate-pulse" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="xl:col-span-4 flex flex-col gap-4 min-w-0">
            {/* UNRAS Report Card Skeleton */}
            <div className="rounded-2xl border border-sky-500/20 bg-[#071122]/85 p-4 flex flex-col gap-3 xl:flex-1">
              <div className="h-8 w-52 rounded bg-slate-800/75 animate-pulse" />
              <div className="space-y-2.5 flex-1">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="rounded-xl border border-sky-500/15 bg-slate-950/60 p-3 space-y-2"
                  >
                    <div className="flex justify-between">
                      <div className="h-3 w-16 rounded bg-slate-800/75 animate-pulse" />
                      <div className="h-4 w-20 rounded bg-slate-800/75 animate-pulse" />
                    </div>
                    <div className="h-3.5 w-3/4 rounded bg-slate-800/85 animate-pulse" />
                    <div className="h-3 w-full rounded bg-slate-800/60 animate-pulse" />
                    <div className="h-2.5 w-1/3 rounded bg-slate-800/50 animate-pulse" />
                  </div>
                ))}
              </div>
            </div>

            {/* Activity Chart Skeleton */}
            <div className="rounded-2xl border border-sky-500/20 bg-[#071122]/85 p-4 space-y-3 shrink-0">
              <div className="h-8 w-48 rounded bg-slate-800/75 animate-pulse" />
              <div className="h-20 w-full rounded-xl bg-slate-900/70 animate-pulse" />
            </div>

            {/* System Health Skeleton */}
            <div className="rounded-2xl border border-sky-500/20 bg-[#071122]/85 p-4 space-y-3 shrink-0">
              <div className="h-8 w-40 rounded bg-slate-800/75 animate-pulse" />
              <div className="grid grid-cols-3 gap-2">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-[66px] rounded-xl bg-slate-900/70 animate-pulse" />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
