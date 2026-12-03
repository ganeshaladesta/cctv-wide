"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldAlert, LogOut } from "lucide-react";
import { clearAnalyticsCache } from "@/lib/analytics-cache";
import { clearFavoritesUserCache } from "@/lib/hooks";

export default function AccessDeniedPage() {
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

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

  return (
    <div className="min-h-screen bg-[#050a14] text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-sky-500/25 bg-[#091326]/95 shadow-[0_8px_30px_rgba(2,12,27,0.5)] p-8 text-center">
        <div className="mx-auto mb-5 h-12 w-12 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-bold tracking-wide text-white mb-2">
          Akses Ditolak
        </h1>
        <p className="text-sm text-slate-300 mb-6">
          Akun Anda belum memiliki otorisasi aktif untuk mengakses sistem SCC Eagle Eyes. Hubungi Administrator untuk verifikasi akun.
        </p>
        <button
          type="button"
          onClick={handleLogout}
          disabled={loggingOut}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-sky-500/30 bg-slate-900/80 hover:bg-slate-800 px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors disabled:opacity-60"
        >
          <LogOut className="h-4 w-4" />
          <span>{loggingOut ? "Keluar..." : "Keluar dan Kembali ke Login"}</span>
        </button>
      </div>
    </div>
  );
}

