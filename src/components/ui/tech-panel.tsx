"use client";

import React from "react";
import { motion } from "framer-motion";
import { usePrefersReducedMotion } from "@/lib/hooks";
import { DURATIONS, EASE_STANDARD } from "@/lib/motion";

export function TechPageTransition({
  children,
  className = ""
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const prefersReducedMotion = usePrefersReducedMotion();

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: prefersReducedMotion ? 0 : DURATIONS.normal,
        ease: EASE_STANDARD
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export type TechBadgeTone = "healthy" | "warning" | "critical" | "info" | "neutral";

const TONE_CLASSES: Record<TechBadgeTone, string> = {
  healthy: "ee-badge-healthy",
  warning: "ee-badge-warning",
  critical: "ee-badge-critical",
  info: "bg-sky-500/15 border border-sky-400/40 text-sky-300",
  neutral: "bg-slate-800/75 border border-slate-700/80 text-slate-300"
};

export function TechBadge({
  tone = "info",
  children,
  className = ""
}: {
  tone?: TechBadgeTone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wider whitespace-nowrap ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

