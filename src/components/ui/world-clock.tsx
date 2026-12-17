"use client";

import React, { useEffect, useState } from "react";
import { FuseMorphIcon } from "@/components/ui/fuse-morph-icon";

export interface WorldClockProps {
  timeZone?: string;
  label?: string;
  className?: string;
}

export function formatJakarta24Hour(date: Date, timeZone = "Asia/Jakarta"): string {
  try {
    const formatted = new Intl.DateTimeFormat("id-ID", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    }).format(date);
    return formatted.replace(/\./g, ":");
  } catch {
    return "--:--:--";
  }
}

export function formatJakartaFullDate(date: Date, timeZone = "Asia/Jakarta"): string {
  try {
    return new Intl.DateTimeFormat("id-ID", {
      timeZone,
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric"
    }).format(date);
  } catch {
    return "---";
  }
}

/**
 * Hydration-safe WIB World Clock inspired by Framer World Clock.
 * Renders a deterministic placeholder before client mount to avoid SSR mismatches.
 */
export function WorldClock({
  timeZone = "Asia/Jakarta",
  label = "WIB",
  className = ""
}: WorldClockProps) {
  const [mounted, setMounted] = useState(false);
  const [timeText, setTimeText] = useState<string>("--:--:--");
  const [dateText, setDateText] = useState<string>("");

  useEffect(() => {
    setMounted(true);
    const update = () => {
      const now = new Date();
      setTimeText(formatJakarta24Hour(now, timeZone));
      setDateText(formatJakartaFullDate(now, timeZone));
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [timeZone]);

  return (
    <div
      data-testid="header-world-clock"
      className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#060f1f]/80 border border-sky-500/20 text-[11px] text-slate-200 tabular-nums shrink-0 ${className}`}
      title={mounted && dateText ? `${dateText} • ${timeText} ${label} (${timeZone})` : `Waktu Operasional (${timeZone})`}
    >
      <FuseMorphIcon name="clock" size={13} className="text-cyan-400 shrink-0" />
      <span className="hidden sm:inline text-slate-300 font-medium truncate max-w-[200px]" data-testid="header-world-clock-date">
        {mounted ? dateText : "---"}
      </span>
      <span className="hidden sm:inline text-slate-600" aria-hidden="true">•</span>
      <span className="font-mono font-semibold text-cyan-100" data-testid="header-world-clock-time">
        {mounted ? `${timeText} ${label}` : `--:--:-- ${label}`}
      </span>
    </div>
  );
}

