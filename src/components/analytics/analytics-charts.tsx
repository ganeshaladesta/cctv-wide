"use client";

import React, { useEffect, useRef, useState } from "react";
import type { TwelveMonthPoint } from "@/lib/analytics-ui";
import { usePrefersReducedMotion } from "@/lib/hooks";

/**
 * Triggers once when the chart container first enters the viewport.
 * Immediately true when prefers-reduced-motion is enabled.
 */
function useEnterViewportOnce(prefersReducedMotion: boolean) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [hasEntered, setHasEntered] = useState(prefersReducedMotion);

  useEffect(() => {
    if (prefersReducedMotion) {
      setHasEntered(true);
      return;
    }
    if (hasEntered) return;

    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setHasEntered(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setHasEntered(true);
          observer.disconnect();
        }
      },
      { threshold: 0.15 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [prefersReducedMotion, hasEntered]);

  return { ref, hasEntered: prefersReducedMotion || hasEntered };
}

interface MonthlyTrendChartProps {
  series: TwelveMonthPoint[];
  wave1PeakMonths?: string[];
  wave2PeakMonths?: string[];
}

export function MonthlyTrendChart({
  series,
  wave1PeakMonths = [],
  wave2PeakMonths = []
}: MonthlyTrendChartProps) {
  const prefersReducedMotion = usePrefersReducedMotion();
  const { ref, hasEntered } = useEnterViewportOnce(prefersReducedMotion);
  const maxEvents = Math.max(1, ...series.map((p) => p.distinctEvents));

  const chartHeight = 224;
  const chartWidth = 680;
  const padLeft = 36;
  const padRight = 12;
  const padTop = 36;
  const padBottom = 34;
  const plotWidth = chartWidth - padLeft - padRight;
  const plotHeight = chartHeight - padTop - padBottom;
  const baselineY = padTop + plotHeight;
  const slotWidth = plotWidth / 12;
  const barWidth = Math.min(34, slotWidth * 0.58);

  return (
    <div
      ref={ref}
      data-testid="monthly-trend-chart"
      data-animated={hasEntered ? "true" : "false"}
      className="relative"
    >
      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          className="w-full min-w-[540px] h-56 select-none"
          role="img"
          aria-label="Grafik Tren Kejadian Unjuk Rasa Bulanan Januari hingga Desember"
        >
          {/* Horizontal reference grid */}
          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const y = padTop + plotHeight * (1 - ratio);
            const tickVal = Math.round(maxEvents * ratio);
            return (
              <g key={ratio}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={chartWidth - padRight}
                  y2={y}
                  stroke="rgba(148, 163, 184, 0.14)"
                  strokeDasharray={ratio === 0 ? undefined : "3 3"}
                />
                <text
                  x={padLeft - 6}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] font-mono"
                >
                  {tickVal}
                </text>
              </g>
            );
          })}

          {series.map((point, index) => {
            const xCenter = padLeft + slotWidth * index + slotWidth / 2;
            const barX = xCenter - barWidth / 2;
            const rawBarH = (point.distinctEvents / maxEvents) * plotHeight;
            const targetBarH = point.distinctEvents > 0 ? Math.max(6, rawBarH) : 2;
            const targetBarY = baselineY - targetBarH;
            const currentBarH = hasEntered ? targetBarH : 0;
            const currentBarY = hasEntered ? targetBarY : baselineY;

            const isWave1Peak =
              point.distinctEvents > 0 && wave1PeakMonths.includes(point.fullLabel);
            const isWave2Peak =
              point.distinctEvents > 0 && wave2PeakMonths.includes(point.fullLabel);
            const isHighlightedPeak = isWave1Peak || isWave2Peak || point.isPeak;
            const waveBadgeLabel = isWave1Peak
              ? "Puncak I"
              : isWave2Peak
                ? "Puncak II"
                : null;
            const fill =
              point.distinctEvents === 0
                ? "rgba(71, 85, 105, 0.4)"
                : isWave1Peak || isWave2Peak
                  ? "#f59e0b"
                  : point.isPeak
                    ? "#38bdf8"
                    : "#0ea5e9";

            const delayMs = prefersReducedMotion ? 0 : index * 35;

            return (
              <g
                key={point.monthNumber}
                tabIndex={0}
                aria-label={`${point.fullLabel}: ${point.distinctEvents} kejadian`}
                className="focus:outline-none"
              >
                {waveBadgeLabel && (
                  <g
                    style={{
                      opacity: hasEntered ? 1 : 0,
                      transition: prefersReducedMotion
                        ? "none"
                        : `opacity 500ms ease ${delayMs + 250}ms`
                    }}
                  >
                    <rect
                      x={xCenter - 24}
                      y={Math.max(2, targetBarY - 34)}
                      width={48}
                      height={15}
                      rx={7.5}
                      fill="rgba(245, 158, 11, 0.16)"
                      stroke="rgba(245, 158, 11, 0.7)"
                      strokeWidth={1}
                    />
                    <text
                      x={xCenter}
                      y={Math.max(12.5, targetBarY - 23.5)}
                      textAnchor="middle"
                      className="fill-amber-300 text-[8.5px] font-semibold"
                    >
                      {waveBadgeLabel}
                    </text>
                  </g>
                )}
                <rect
                  x={barX}
                  y={currentBarY}
                  width={barWidth}
                  height={currentBarH}
                  rx={4}
                  fill={fill}
                  style={{
                    transition: prefersReducedMotion
                      ? "none"
                      : `y 850ms cubic-bezier(0.22, 1, 0.36, 1) ${delayMs}ms, height 850ms cubic-bezier(0.22, 1, 0.36, 1) ${delayMs}ms`
                  }}
                />
                <text
                  x={xCenter}
                  y={targetBarY - 6}
                  textAnchor="middle"
                  style={{
                    opacity: hasEntered ? 1 : 0,
                    transition: prefersReducedMotion
                      ? "none"
                      : `opacity 450ms ease ${delayMs + 200}ms`
                  }}
                  className={`text-[10px] font-mono font-semibold ${
                    point.distinctEvents === 0
                      ? "fill-slate-500"
                      : isWave1Peak || isWave2Peak
                        ? "fill-amber-300"
                        : isHighlightedPeak
                          ? "fill-sky-300"
                          : "fill-slate-200"
                  }`}
                >
                  {point.distinctEvents}
                </text>
                <text
                  x={xCenter}
                  y={chartHeight - 10}
                  textAnchor="middle"
                  className={`text-[10px] font-medium ${
                    isWave1Peak || isWave2Peak
                      ? "fill-amber-300 font-semibold"
                      : isHighlightedPeak
                        ? "fill-sky-300 font-semibold"
                        : "fill-slate-400"
                  }`}
                >
                  {point.shortLabel}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export interface HorizontalBarItem {
  key: string;
  label: string;
  value: number;
  title: string;
}

interface HorizontalBarListProps {
  items: HorizontalBarItem[];
  maxValue: number;
  labelColClass?: string;
  barColClass?: string;
  testId?: string;
}

export function HorizontalBarList({
  items,
  maxValue,
  labelColClass = "col-span-5",
  barColClass = "col-span-7",
  testId
}: HorizontalBarListProps) {
  const prefersReducedMotion = usePrefersReducedMotion();
  const { ref, hasEntered } = useEnterViewportOnce(prefersReducedMotion);
  const safeMax = Math.max(1, maxValue);

  return (
    <div
      ref={ref}
      data-testid={testId}
      data-animated={hasEntered ? "true" : "false"}
      className="space-y-3 max-h-80 overflow-y-auto pr-1"
    >
      {items.map((item, index) => {
        const targetPct =
          item.value <= 0
            ? 0
            : Math.max(4, Math.min(100, Math.round((item.value / safeMax) * 100)));
        const currentPct = hasEntered ? targetPct : 0;
        const delayMs = prefersReducedMotion ? 0 : Math.min(index, 10) * 45;

        return (
          <div
            key={item.key}
            title={item.title}
            className="grid grid-cols-12 items-center gap-3 text-xs"
          >
            <span
              className={`${labelColClass} text-slate-200 font-medium truncate text-right`}
            >
              {item.label}
            </span>
            <div className={`${barColClass} flex items-center gap-2.5`}>
              <div className="flex-1 h-3.5 rounded bg-slate-800/80 overflow-hidden">
                <div
                  className="h-full rounded bg-gradient-to-r from-sky-600 to-cyan-400"
                  style={{
                    width: `${currentPct}%`,
                    transition: prefersReducedMotion
                      ? "none"
                      : `width 820ms cubic-bezier(0.22, 1, 0.36, 1) ${delayMs}ms`
                  }}
                />
              </div>
              <span className="font-mono font-bold text-white w-9 text-right shrink-0">
                {item.value}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
