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
      hour12: false
    }).format(date);
    return formatted.replace(".", ":");
  } catch {
    return "--:--";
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
  const [timeText, setTimeText] = useState<string>("--:--");

  useEffect(() => {
    setMounted(true);
    const update = () => setTimeText(formatJakarta24Hour(new Date(), timeZone));
    update();
    const timer = setInterval(update, 15000);
    return () => clearInterval(timer);
  }, [timeZone]);

  return (
    <span
      data-testid="header-world-clock"
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#060f1f]/80 border border-sky-500/20 text-[11px] font-mono text-slate-200 tabular-nums shrink-0 ${className}`}
      title={`Waktu Operasional (${timeZone})`}
    >
      <FuseMorphIcon name="clock" size={13} className="text-cyan-400" />
      <span>{mounted ? `${timeText} ${label}` : `--:-- ${label}`}</span>
    </span>
  );
}

