"use client";

import React from "react";
import type { TwelveMonthPoint } from "@/lib/analytics-ui";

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
  const maxEvents = Math.max(1, ...series.map((p) => p.distinctEvents));

  const chartHeight = 224;
  const chartWidth = 680;
  const padLeft = 36;
  const padRight = 12;
  const padTop = 36;
  const padBottom = 34;
  const plotWidth = chartWidth - padLeft - padRight;
  const plotHeight = chartHeight - padTop - padBottom;
  const slotWidth = plotWidth / 12;
  const barWidth = Math.min(34, slotWidth * 0.58);

  return (
    <div className="relative">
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
            const barH = point.distinctEvents > 0 ? Math.max(6, rawBarH) : 2;
            const barY = padTop + plotHeight - barH;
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

            return (
              <g
                key={point.monthNumber}
                tabIndex={0}
                aria-label={`${point.fullLabel}: ${point.distinctEvents} kejadian`}
                className="focus:outline-none"
              >
                {waveBadgeLabel && (
                  <g>
                    <rect
                      x={xCenter - 24}
                      y={Math.max(2, barY - 34)}
                      width={48}
                      height={15}
                      rx={7.5}
                      fill="rgba(245, 158, 11, 0.16)"
                      stroke="rgba(245, 158, 11, 0.7)"
                      strokeWidth={1}
                    />
                    <text
                      x={xCenter}
                      y={Math.max(12.5, barY - 23.5)}
                      textAnchor="middle"
                      className="fill-amber-300 text-[8.5px] font-semibold"
                    >
                      {waveBadgeLabel}
                    </text>
                  </g>
                )}
                <rect
                  x={barX}
                  y={barY}
                  width={barWidth}
                  height={barH}
                  rx={4}
                  fill={fill}
                />
                <text
                  x={xCenter}
                  y={barY - 6}
                  textAnchor="middle"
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

