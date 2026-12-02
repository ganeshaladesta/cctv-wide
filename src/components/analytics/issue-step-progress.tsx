"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Calendar, Leaf, Scale, Users } from "lucide-react";
import { usePrefersReducedMotion } from "@/lib/hooks";

export interface IssueTimelineStep {
  period: string;
  description: string;
}

interface IssueStepProgressProps {
  steps: readonly IssueTimelineStep[];
  mobileAt?: number;
}

const TIMELINE_ICONS = [Calendar, Scale, Users, Leaf] as const;

function wait(ms: number) {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

export function IssueStepProgress({
  steps,
  mobileAt = 768
}: IssueStepProgressProps) {
  const prefersReducedMotion = usePrefersReducedMotion();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Array<HTMLDivElement | null>>([]);

  const [hasEntered, setHasEntered] = useState(false);
  const [vertical, setVertical] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);
  const [verticalTrack, setVerticalTrack] = useState({ top: 18, height: 0 });
  const [progress, setProgress] = useState(0);
  const [completed, setCompleted] = useState(-1);

  const nodeSize = 36;
  const trackThickness = 4;
  const itemGap = 14;
  const mobileStepGap = 14;

  // Trigger sequential step progress once when section enters viewport
  useEffect(() => {
    if (prefersReducedMotion) {
      setHasEntered(true);
      return;
    }
    const el = rootRef.current;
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
      { threshold: 0.2 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [prefersReducedMotion]);

  // Switch between horizontal (desktop) and vertical (mobile) layout
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = (width: number) => {
      setContainerWidth(width);
      setVertical(width <= mobileAt);
    };
    update(el.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      update(entries[0]?.contentRect.width ?? el.clientWidth);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [mobileAt]);

  // Measure vertical track span between first and last node centers
  useLayoutEffect(() => {
    if (!vertical) return;
    const root = rootRef.current;
    const firstNode = nodeRefs.current[0];
    const lastNode = nodeRefs.current[steps.length - 1];
    if (!root || !firstNode || !lastNode) return;

    const measure = () => {
      const rootRect = root.getBoundingClientRect();
      const firstRect = firstNode.getBoundingClientRect();
      const lastRect = lastNode.getBoundingClientRect();
      const top = firstRect.top - rootRect.top + firstRect.height / 2;
      const lastCenter = lastRect.top - rootRect.top + lastRect.height / 2;
      setVerticalTrack({ top, height: Math.max(0, lastCenter - top) });
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    nodeRefs.current.forEach((n) => n && observer.observe(n));
    return () => observer.disconnect();
  }, [vertical, steps.length]);

  // Sequential progress animation (runs once on viewport entry; instant if reduced motion)
  useEffect(() => {
    if (!hasEntered || steps.length === 0) return;

    if (prefersReducedMotion) {
      setProgress(1);
      setCompleted(steps.length - 1);
      return;
    }

    let cancelled = false;
    const stepDurationMs = 520;
    const handoffMs = 140;

    const run = async () => {
      setProgress(0);
      setCompleted(0);
      await wait(160);
      for (let i = 1; i < steps.length; i += 1) {
        if (cancelled) return;
        setProgress(i / Math.max(1, steps.length - 1));
        await wait(stepDurationMs - handoffMs);
        if (cancelled) return;
        setCompleted(i);
        await wait(handoffMs + 90);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [hasEntered, prefersReducedMotion, steps.length]);

  const displayedProgress = prefersReducedMotion ? 1 : progress;
  const displayedCompleted = prefersReducedMotion ? steps.length - 1 : completed;

  const lineInset = nodeSize / 2;
  const horizontalInset =
    containerWidth > 0
      ? Math.max(
          nodeSize / 2,
          (containerWidth - itemGap * Math.max(0, steps.length - 1)) /
            Math.max(1, steps.length) /
            2
        )
      : nodeSize / 2;

  return (
    <div
      ref={rootRef}
      data-testid="issue-step-progress"
      data-orientation={vertical ? "vertical" : "horizontal"}
      className="relative w-full overflow-x-clip"
      style={
        vertical
          ? {
              display: "grid",
              gridTemplateColumns: `${nodeSize}px minmax(0, 1fr)`,
              rowGap: mobileStepGap,
              columnGap: 14,
              alignItems: "stretch"
            }
          : {
              display: "grid",
              gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))`,
              columnGap: itemGap,
              alignItems: "stretch"
            }
      }
    >
      {/* Base Track */}
      <div
        aria-hidden="true"
        className="rounded-full bg-slate-800/90"
        style={
          vertical
            ? {
                position: "absolute",
                left: lineInset - trackThickness / 2,
                top: verticalTrack.top,
                height: verticalTrack.height,
                width: trackThickness
              }
            : {
                position: "absolute",
                left: horizontalInset,
                right: horizontalInset,
                top: lineInset - trackThickness / 2,
                height: trackThickness
              }
        }
      />

      {/* Animated Cyan/Blue Progress Line */}
      <motion.div
        aria-hidden="true"
        className="rounded-full bg-gradient-to-r from-sky-500 to-cyan-400 shadow-[0_0_12px_rgba(56,189,248,0.45)]"
        initial={false}
        animate={
          vertical
            ? { scaleY: displayedProgress, scaleX: 1 }
            : { scaleX: displayedProgress, scaleY: 1 }
        }
        transition={
          prefersReducedMotion
            ? { duration: 0 }
            : { duration: 0.52, ease: [0.4, 0, 0.2, 1] }
        }
        style={
          vertical
            ? {
                position: "absolute",
                left: lineInset - trackThickness / 2,
                top: verticalTrack.top,
                height: verticalTrack.height,
                width: trackThickness,
                transformOrigin: "top center"
              }
            : {
                position: "absolute",
                left: horizontalInset,
                right: horizontalInset,
                top: lineInset - trackThickness / 2,
                height: trackThickness,
                transformOrigin: "left center"
              }
        }
      />

      {steps.map((item, idx) => {
        const IconComp = TIMELINE_ICONS[idx % TIMELINE_ICONS.length];
        const done = idx <= displayedCompleted;

        const nodeElement = (
          <motion.div
            ref={(el) => {
              nodeRefs.current[idx] = el;
            }}
            initial={false}
            animate={{
              backgroundColor: done ? "rgba(14, 165, 233, 0.2)" : "rgba(15, 23, 42, 0.95)",
              borderColor: done ? "rgba(56, 189, 248, 0.9)" : "rgba(51, 65, 85, 0.9)"
            }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { duration: 0.34, ease: [0.22, 1, 0.36, 1] }
            }
            className={`relative z-[1] flex items-center justify-center rounded-xl border-2 shrink-0 ${
              done ? "shadow-[0_0_14px_rgba(56,189,248,0.3)]" : ""
            }`}
            style={{ width: nodeSize, height: nodeSize }}
          >
            <IconComp
              className={`w-4 h-4 transition-colors ${
                done ? "text-cyan-300" : "text-slate-500"
              }`}
            />
          </motion.div>
        );

        const cardElement = (
          <div className="min-w-0 flex-1 rounded-xl border border-sky-500/20 bg-slate-950/65 p-4 space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-sky-300 leading-snug">
              {item.period}
            </p>
            <p className="text-xs text-slate-300 leading-relaxed">
              {item.description}
            </p>
          </div>
        );

        if (vertical) {
          return (
            <React.Fragment key={item.period}>
              <div className="flex items-center justify-center">
                {nodeElement}
              </div>
              {cardElement}
            </React.Fragment>
          );
        }

        return (
          <div key={item.period} className="min-w-0 flex flex-col items-center">
            {nodeElement}
            <div
              aria-hidden="true"
              className={`h-3 w-0.5 transition-colors ${
                done ? "bg-sky-400/60" : "bg-slate-800"
              }`}
            />
            <div className="w-full flex-1 flex">{cardElement}</div>
          </div>
        );
      })}
    </div>
  );
}

