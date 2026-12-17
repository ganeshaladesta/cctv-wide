"use client";

import React from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Building2,
  ChevronRight,
  Clock,
  ExternalLink,
  Heart,
  Info,
  LogOut,
  Map as MapIcon,
  Maximize2,
  Menu,
  Pause,
  Play,
  Radio,
  RotateCw,
  ShieldCheck,
  Volume2,
  VolumeX,
  X
} from "lucide-react";

export type FuseMorphIconName =
  | "command-center"
  | "unras"
  | "favorites"
  | "provinces"
  | "analytics"
  | "about"
  | "logout"
  | "menu"
  | "close"
  | "chevron-right"
  | "arrow-up-right"
  | "clock"
  | "cctv-play"
  | "cctv-pause"
  | "cctv-refresh"
  | "cctv-fullscreen"
  | "cctv-mute"
  | "cctv-unmute"
  | "cctv-external"
  | "status-alert"
  | "status-shield"
  | "status-radio";

const ICON_MAP = {
  "command-center": MapIcon,
  unras: Activity,
  favorites: Heart,
  provinces: Building2,
  analytics: BarChart3,
  about: Info,
  logout: LogOut,
  menu: Menu,
  close: X,
  "chevron-right": ChevronRight,
  "arrow-up-right": ArrowUpRight,
  clock: Clock,
  "cctv-play": Play,
  "cctv-pause": Pause,
  "cctv-refresh": RotateCw,
  "cctv-fullscreen": Maximize2,
  "cctv-mute": VolumeX,
  "cctv-unmute": Volume2,
  "cctv-external": ExternalLink,
  "status-alert": AlertTriangle,
  "status-shield": ShieldCheck,
  "status-radio": Radio
} as const;

export interface FuseMorphIconProps {
  name: FuseMorphIconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
  "aria-hidden"?: boolean;
}

/**
 * Next.js/React-compatible FuseMorph icon wrapper grounded in the same
 * ISC-licensed Lucide icon set with crisp stroke geometry and smooth transitions.
 */
export function FuseMorphIcon({
  name,
  size = 18,
  strokeWidth = 1.9,
  className = "",
  "aria-hidden": ariaHidden = true
}: FuseMorphIconProps) {
  const IconComponent = ICON_MAP[name];
  return (
    <IconComponent
      width={size}
      height={size}
      strokeWidth={strokeWidth}
      aria-hidden={ariaHidden}
      className={`shrink-0 transition-transform duration-200 ease-out ${className}`}
    />
  );
}

