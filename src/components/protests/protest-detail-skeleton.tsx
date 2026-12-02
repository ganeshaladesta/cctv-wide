"use client";

import React from "react";

type SkeletonTab = "ringkasan" | "laporan" | "status" | "cctv" | "editorial";

interface ProtestDetailSkeletonProps {
  activeTab: SkeletonTab;
  reducedMotion: boolean;
}

export function ProtestDetailSkeleton({
  activeTab,
  reducedMotion
}: ProtestDetailSkeletonProps) {
  const pulse = reducedMotion ? "" : "animate-pulse";

  return (
    <div
      data-testid="protest-detail-skeleton"
      data-tab={activeTab}
      aria-busy="true"
      aria-label="Memuat detail unjuk rasa"
      className="space-y-4"
    >
      {activeTab === "ringkasan" && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="p-3 bg-[#111622] border border-[var(--border-subtle)] rounded-xl space-y-2"
              >
                <div className={`h-2.5 w-20 rounded bg-slate-800/80 ${pulse}`} />
                <div className={`h-4 w-24 rounded bg-slate-700/70 ${pulse}`} />
              </div>
            ))}
          </div>
          <div className="p-4 bg-[#111622] border border-[var(--border-subtle)] rounded-xl space-y-2.5">
            <div className={`h-3 w-36 rounded bg-slate-800/80 ${pulse}`} />
            <div className={`h-3 w-full rounded bg-slate-800/60 ${pulse}`} />
            <div className={`h-3 w-5/6 rounded bg-slate-800/60 ${pulse}`} />
            <div className={`h-3 w-2/3 rounded bg-slate-800/60 ${pulse}`} />
          </div>
          <div className="p-4 bg-[#111622] border border-[var(--border-subtle)] rounded-xl space-y-2.5">
            <div className={`h-3 w-44 rounded bg-slate-800/80 ${pulse}`} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className={`h-9 rounded-lg bg-slate-800/60 ${pulse}`} />
              <div className={`h-9 rounded-lg bg-slate-800/60 ${pulse}`} />
            </div>
          </div>
        </>
      )}

      {activeTab === "laporan" && (
        <>
          <div className="p-4 bg-[#111622] border border-[var(--border-subtle)] rounded-xl space-y-3">
            <div className={`h-3 w-40 rounded bg-slate-800/80 ${pulse}`} />
            <div className={`h-20 w-full rounded-lg bg-slate-800/60 ${pulse}`} />
          </div>
          <div className="space-y-2.5">
            {Array.from({ length: 3 }).map((_, i) => (
              <div
                key={i}
                className="p-3.5 bg-[#111622] border border-[var(--border-subtle)] rounded-xl space-y-2"
              >
                <div className="flex justify-between gap-2">
                  <div className={`h-3 w-32 rounded bg-slate-700/70 ${pulse}`} />
                  <div className={`h-3 w-20 rounded bg-slate-800/70 ${pulse}`} />
                </div>
                <div className={`h-3 w-full rounded bg-slate-800/60 ${pulse}`} />
                <div className={`h-3 w-3/4 rounded bg-slate-800/60 ${pulse}`} />
              </div>
            ))}
          </div>
        </>
      )}

      {activeTab === "status" && (
        <>
          <div className="p-4 bg-[#111622] border border-[var(--border-subtle)] rounded-xl space-y-3">
            <div className={`h-3 w-36 rounded bg-slate-800/80 ${pulse}`} />
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className={`h-8 w-24 rounded-lg bg-slate-800/70 ${pulse}`} />
              ))}
            </div>
          </div>
          <div className="space-y-2.5">
            {Array.from({ length: 3 }).map((_, i) => (
              <div
                key={i}
                className="p-3 bg-[#111622] border border-[var(--border-subtle)] rounded-xl flex items-center justify-between gap-3"
              >
                <div className="space-y-1.5 flex-1">
                  <div className={`h-3 w-40 rounded bg-slate-700/70 ${pulse}`} />
                  <div className={`h-2.5 w-56 rounded bg-slate-800/60 ${pulse}`} />
                </div>
                <div className={`h-3 w-20 rounded bg-slate-800/70 ${pulse}`} />
              </div>
            ))}
          </div>
        </>
      )}

      {activeTab === "cctv" && (
        <>
          <div className="p-3.5 bg-[#111622] border border-[var(--border-subtle)] rounded-xl flex items-center justify-between gap-3">
            <div className={`h-4 w-48 rounded bg-slate-700/70 ${pulse}`} />
            <div className={`h-8 w-40 rounded-lg bg-slate-800/70 ${pulse}`} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="p-3 bg-[#111622] border border-[var(--border-subtle)] rounded-xl flex items-center justify-between gap-3"
              >
                <div className="space-y-2 flex-1">
                  <div className={`h-3.5 w-36 rounded bg-slate-700/70 ${pulse}`} />
                  <div className={`h-2.5 w-44 rounded bg-slate-800/60 ${pulse}`} />
                </div>
                <div className={`h-7 w-16 rounded-lg bg-slate-800/70 ${pulse}`} />
              </div>
            ))}
          </div>
        </>
      )}

      {activeTab === "editorial" && (
        <div className="p-4 bg-[#111622] border border-[var(--border-subtle)] rounded-xl space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className={`h-3.5 w-48 rounded bg-slate-700/70 ${pulse}`} />
            <div className={`h-8 w-32 rounded-lg bg-slate-800/70 ${pulse}`} />
          </div>
          <div className="space-y-2">
            <div className={`h-3 w-full rounded bg-slate-800/60 ${pulse}`} />
            <div className={`h-3 w-11/12 rounded bg-slate-800/60 ${pulse}`} />
            <div className={`h-3 w-full rounded bg-slate-800/60 ${pulse}`} />
            <div className={`h-3 w-4/5 rounded bg-slate-800/60 ${pulse}`} />
            <div className={`h-3 w-3/5 rounded bg-slate-800/60 ${pulse}`} />
          </div>
        </div>
      )}
    </div>
  );
}

