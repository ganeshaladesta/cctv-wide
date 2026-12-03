"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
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

export type TrendChartType = "bar" | "line";

export interface ChartCoordPoint {
  x: number;
  y: number;
}

/**
 * Builds a smooth monotone-like cubic Bezier SVG path through ordered points,
 * clamping control points vertically so curves never overshoot below baseline.
 */
export function buildSmoothMonotoneSvgPath(points: ChartCoordPoint[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;

  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;

    const minY = Math.min(p1.y, p2.y);
    const maxY = Math.max(p1.y, p2.y);
    const cp1y = Math.min(maxY, Math.max(minY, p1.y + (p2.y - p0.y) / 6));
    const cp2y = Math.min(maxY, Math.max(minY, p2.y - (p3.y - p1.y) / 6));

    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

interface MonthlyTrendChartProps {
  series: TwelveMonthPoint[];
  chartType?: TrendChartType;
  wave1PeakMonths?: string[];
  wave2PeakMonths?: string[];
}

export function MonthlyTrendChart({
  series,
  chartType = "bar",
  wave1PeakMonths = [],
  wave2PeakMonths = []
}: MonthlyTrendChartProps) {
  const prefersReducedMotion = usePrefersReducedMotion();
  const { ref, hasEntered } = useEnterViewportOnce(prefersReducedMotion);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const maxEvents = Math.max(1, ...series.map((p) => p.distinctEvents));

  const chartHeight = 224;
  const chartWidth = 680;
  const padLeft = 36;
  const padRight = 14;
  const padTop = 36;
  const padBottom = 34;
  const plotWidth = chartWidth - padLeft - padRight;
  const plotHeight = chartHeight - padTop - padBottom;
  const baselineY = padTop + plotHeight;
  const slotWidth = plotWidth / Math.max(1, series.length);
  const barWidth = Math.min(34, slotWidth * 0.58);

  const pointCoords = useMemo(
    () =>
      series.map((point, index) => {
        const x = padLeft + slotWidth * index + slotWidth / 2;
        const y = baselineY - (point.distinctEvents / maxEvents) * plotHeight;
        return { x, y };
      }),
    [series, padLeft, slotWidth, baselineY, maxEvents, plotHeight]
  );

  const linePath = useMemo(
    () => buildSmoothMonotoneSvgPath(pointCoords),
    [pointCoords]
  );

  const areaPath = useMemo(() => {
    if (pointCoords.length === 0 || !linePath) return "";
    const first = pointCoords[0];
    const last = pointCoords[pointCoords.length - 1];
    return `${linePath} L ${last.x.toFixed(2)} ${baselineY.toFixed(2)} L ${first.x.toFixed(2)} ${baselineY.toFixed(2)} Z`;
  }, [linePath, pointCoords, baselineY]);

  const activePoint = activeIndex !== null ? series[activeIndex] ?? null : null;
  const activeCoord = activeIndex !== null ? pointCoords[activeIndex] ?? null : null;
  const activeIsWave1 = Boolean(
    activePoint &&
      activePoint.distinctEvents > 0 &&
      wave1PeakMonths.includes(activePoint.fullLabel)
  );
  const activeIsWave2 = Boolean(
    activePoint &&
      activePoint.distinctEvents > 0 &&
      wave2PeakMonths.includes(activePoint.fullLabel)
  );

  return (
    <div
      ref={ref}
      data-testid="monthly-trend-chart"
      data-chart-type={chartType}
      data-animated={hasEntered ? "true" : "false"}
      className="relative w-full"
      onMouseLeave={() => setActiveIndex(null)}
    >
      <div className="w-full overflow-hidden">
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          className="w-full h-52 sm:h-56 select-none"
          role="img"
          aria-label="Grafik Tren Kejadian Unjuk Rasa Bulanan Januari hingga Desember"
        >
          <defs>
            <linearGradient id="sccBarGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38bdf8" />
              <stop offset="100%" stopColor="#0284c7" />
            </linearGradient>
            <linearGradient id="sccLineGradient" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#0ea5e9" />
              <stop offset="50%" stopColor="#38bdf8" />
              <stop offset="100%" stopColor="#22d3ee" />
            </linearGradient>
            <linearGradient id="sccAreaGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0" />
            </linearGradient>
          </defs>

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

          {/* Line Chart Path & Area Fill */}
          {chartType === "line" && areaPath && (
            <path
              d={areaPath}
              fill="url(#sccAreaGradient)"
              style={{
                opacity: hasEntered ? 1 : 0,
                transition: prefersReducedMotion ? "none" : "opacity 600ms ease 200ms"
              }}
            />
          )}
          {chartType === "line" && linePath && (
            <path
              d={linePath}
              fill="none"
              stroke="url(#sccLineGradient)"
              strokeWidth={2.75}
              strokeLinecap="round"
              strokeLinejoin="round"
              pathLength={1000}
              strokeDasharray={1000}
              strokeDashoffset={hasEntered ? 0 : 1000}
              style={{
                transition: prefersReducedMotion
                  ? "none"
                  : "stroke-dashoffset 900ms cubic-bezier(0.22, 1, 0.36, 1), d 500ms ease"
              }}
            />
          )}

          {series.map((point, index) => {
            const xCenter = pointCoords[index]?.x ?? padLeft + slotWidth * index + slotWidth / 2;
            const barX = xCenter - barWidth / 2;
            const rawBarH = (point.distinctEvents / maxEvents) * plotHeight;
            const targetBarH = point.distinctEvents > 0 ? Math.max(6, rawBarH) : 2;
            const targetBarY = baselineY - targetBarH;
            const currentBarH = hasEntered ? targetBarH : 0;
            const currentBarY = hasEntered ? targetBarY : baselineY;
            const linePointY = pointCoords[index]?.y ?? baselineY;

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
            const barFill =
              point.distinctEvents === 0
                ? "rgba(71, 85, 105, 0.4)"
                : isWave1Peak || isWave2Peak
                  ? "#f59e0b"
                  : "url(#sccBarGradient)";

            const delayMs = prefersReducedMotion ? 0 : index * 35;
            const anchorY = chartType === "line" ? linePointY : targetBarY;
            const isActive = activeIndex === index;

            return (
              <g
                key={point.monthNumber}
                tabIndex={0}
                role="button"
                aria-label={`${point.fullLabel}: ${point.distinctEvents} kejadian, ${point.allianceRows} aliansi, ${point.issueDetails} butir isu`}
                onMouseEnter={() => setActiveIndex(index)}
                onFocus={() => setActiveIndex(index)}
                onBlur={() => setActiveIndex((prev) => (prev === index ? null : prev))}
                onClick={() =>
                  setActiveIndex((prev) => (prev === index ? null : index))
                }
                className="cursor-pointer focus:outline-none"
              >
                {/* Invisible hit column for reliable hover/touch */}
                <rect
                  x={padLeft + slotWidth * index}
                  y={padTop}
                  width={slotWidth}
                  height={plotHeight + padBottom}
                  fill="transparent"
                />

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
                      y={Math.max(2, anchorY - 34)}
                      width={48}
                      height={15}
                      rx={7.5}
                      fill="rgba(245, 158, 11, 0.16)"
                      stroke="rgba(245, 158, 11, 0.7)"
                      strokeWidth={1}
                    />
                    <text
                      x={xCenter}
                      y={Math.max(12.5, anchorY - 23.5)}
                      textAnchor="middle"
                      className="fill-amber-300 text-[8.5px] font-semibold"
                    >
                      {waveBadgeLabel}
                    </text>
                  </g>
                )}

                {chartType === "bar" ? (
                  <rect
                    x={barX}
                    y={currentBarY}
                    width={barWidth}
                    height={currentBarH}
                    rx={4}
                    fill={barFill}
                    opacity={isActive ? 1 : activeIndex !== null ? 0.72 : 1}
                    style={{
                      transition: prefersReducedMotion
                        ? "none"
                        : `y 850ms cubic-bezier(0.22, 1, 0.36, 1) ${delayMs}ms, height 850ms cubic-bezier(0.22, 1, 0.36, 1) ${delayMs}ms, opacity 150ms ease`
                    }}
                  />
                ) : (
                  <circle
                    cx={xCenter}
                    cy={linePointY}
                    r={isActive ? 6 : isWave1Peak || isWave2Peak ? 5 : 4}
                    fill={
                      point.distinctEvents === 0
                        ? "#475569"
                        : isWave1Peak || isWave2Peak
                          ? "#f59e0b"
                          : "#38bdf8"
                    }
                    stroke="#091326"
                    strokeWidth={2}
                    style={{
                      opacity: hasEntered ? 1 : 0,
                      transition: prefersReducedMotion
                        ? "none"
                        : `opacity 400ms ease ${delayMs + 220}ms`
                    }}
                  />
                )}

                <text
                  x={xCenter}
                  y={anchorY - (chartType === "line" ? 10 : 6)}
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
                    isActive
                      ? "fill-white font-bold"
                      : isWave1Peak || isWave2Peak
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

      {/* Floating Hover / Focus / Touch Tooltip (never a bottom detail strip) */}
      {activePoint && activeCoord && (
        <div
          role="tooltip"
          data-testid="trend-chart-tooltip"
          className="pointer-events-none absolute z-20 -translate-x-1/2 rounded-xl border border-sky-500/40 bg-[#071122]/95 px-3 py-2 text-[11px] text-slate-200 shadow-xl backdrop-blur-sm whitespace-nowrap"
          style={{
            left: `${Math.min(82, Math.max(18, (activeCoord.x / chartWidth) * 100))}%`,
            top: `${Math.max(4, Math.min(58, (activeCoord.y / chartHeight) * 100 - 16))}%`
          }}
        >
          <div className="flex items-center gap-2 font-semibold text-white mb-1">
            <span>{activePoint.fullLabel}</span>
            {(activeIsWave1 || activeIsWave2) && (
              <span className="rounded-full bg-amber-500/20 border border-amber-500/50 px-1.5 py-0.2 text-[9px] text-amber-300">
                {activeIsWave1 ? "Puncak I" : "Puncak II"}
              </span>
            )}
          </div>
          <div className="space-y-0.5 font-mono text-[10px] text-slate-300">
            <div>
              Kejadian UNRAS: <strong className="text-sky-300">{activePoint.distinctEvents}</strong>
            </div>
            <div>
              Keterlibatan Aliansi: <strong className="text-slate-100">{activePoint.allianceRows}</strong>
            </div>
            <div>
              Butir Isu: <strong className="text-slate-100">{activePoint.issueDetails}</strong>
            </div>
          </div>
        </div>
      )}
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
