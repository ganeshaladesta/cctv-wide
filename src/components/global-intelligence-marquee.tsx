"use client";

import React from "react";
import Link from "next/link";
import { Radio } from "lucide-react";
import { usePrefersReducedMotion } from "@/lib/hooks";
import {
  formatWibTimestamp,
  GLOBAL_MARQUEE_EMPTY_TEXT,
  GlobalIntelligenceEvent,
  IntelligencePriority
} from "@/lib/global-intelligence-marquee";

export interface GlobalIntelligenceMarqueeProps {
  events: ReadonlyArray<GlobalIntelligenceEvent>;
  onSelectEvent?: (event: GlobalIntelligenceEvent) => void;
}

const PRIORITY_STYLE: Record<
  IntelligencePriority,
  { badge: string; dot: string }
> = {
  CRITICAL: {
    badge: "bg-red-500/15 text-red-300 border-red-500/40",
    dot: "bg-red-400"
  },
  HIGH: {
    badge: "bg-amber-500/15 text-amber-300 border-amber-500/40",
    dot: "bg-amber-400"
  },
  MEDIUM: {
    badge: "bg-cyan-500/15 text-cyan-300 border-cyan-500/35",
    dot: "bg-cyan-400"
  },
  INFO: {
    badge: "bg-sky-500/10 text-sky-300 border-sky-500/30",
    dot: "bg-sky-400"
  }
};

export function GlobalIntelligenceMarquee({
  events,
  onSelectEvent
}: GlobalIntelligenceMarqueeProps) {
  const prefersReducedMotion = usePrefersReducedMotion();
  const hasEvents = events.length > 0;
  const topPriority = events[0]?.priority || "INFO";

  const renderEventPill = (ev: GlobalIntelligenceEvent) => {
    const style = PRIORITY_STYLE[ev.priority];
    const timeLabel = formatWibTimestamp(ev.occurredAt);
    const content = (
      <span className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#0A1324] hover:bg-[#0F1B33] border border-slate-800 hover:border-cyan-500/40 transition-colors text-[11px] whitespace-nowrap">
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${style.dot}`} />
        <span
          className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase border ${style.badge}`}
        >
          {ev.priority}
        </span>
        <span className="text-[10px] font-mono font-semibold text-cyan-300 uppercase">
          {ev.category}
        </span>
        <span className="text-[#F3F6FB] font-medium max-w-[280px] sm:max-w-[380px] truncate">
          {ev.summary}
        </span>
        <span className="text-[10px] font-mono text-slate-400">
          {timeLabel}
        </span>
        <span className="text-[10px] text-slate-500 hidden sm:inline">
          • {ev.source}
        </span>
      </span>
    );

    if (onSelectEvent) {
      return (
        <button
          key={ev.id}
          type="button"
          onClick={() => onSelectEvent(ev)}
          className="inline-flex shrink-0 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400 rounded-lg"
        >
          {content}
        </button>
      );
    }

    if (ev.href) {
      return (
        <Link
          key={ev.id}
          href={ev.href}
          className="inline-flex shrink-0 focus:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400 rounded-lg"
        >
          {content}
        </Link>
      );
    }

    return (
      <span key={ev.id} className="inline-flex shrink-0">
        {content}
      </span>
    );
  };

  return (
    <section
      data-testid="global-intelligence-marquee"
      aria-label="Live Intelligence Marquee"
      className="px-2.5 sm:px-4 lg:px-6 pt-2"
    >
      <div className="group max-w-[1600px] mx-auto h-9 px-2.5 rounded-xl bg-[#060f1f]/90 border border-sky-500/20 flex items-center gap-2.5 overflow-hidden">
        <div className="inline-flex items-center gap-1.5 shrink-0 pr-2 border-r border-slate-800">
          <Radio
            className={`w-3.5 h-3.5 ${
              hasEvents && topPriority === "CRITICAL"
                ? "text-red-400"
                : "text-cyan-400"
            }`}
          />
          <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-cyan-300">
            LIVE INTELLIGENCE
          </span>
        </div>

        {!hasEvents ? (
          <p
            data-testid="global-marquee-empty"
            className="text-[11px] text-slate-400 truncate"
          >
            {GLOBAL_MARQUEE_EMPTY_TEXT}
          </p>
        ) : prefersReducedMotion ? (
          <div className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto no-scrollbar">
            {events.map((ev) => renderEventPill(ev))}
          </div>
        ) : (
          <div className="flex-1 min-w-0 overflow-hidden">
            <div className="ee-global-marquee-track inline-flex items-center gap-3 whitespace-nowrap">
              {events.map((ev) => renderEventPill(ev))}
            </div>
            <style jsx>{`
              .ee-global-marquee-track {
                padding-left: 100%;
                animation: ee-global-marquee 34s linear infinite;
              }
              .group:hover .ee-global-marquee-track,
              .group:focus-within .ee-global-marquee-track {
                animation-play-state: paused;
              }
              @keyframes ee-global-marquee {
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
    </section>
  );
}

