"use client";

import React from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Building2,
  Calendar,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Crosshair,
  ExternalLink,
  Flame,
  Grid,
  Heart,
  Info,
  Layers,
  LogOut,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Menu,
  Minus,
  Pause,
  Play,
  Radar,
  Radio,
  RefreshCw,
  RotateCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
  XCircle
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
  | "chevron-left"
  | "chevron-right"
  | "arrow-right"
  | "arrow-up-right"
  | "clock"
  | "calendar"
  | "calendar-days"
  | "cctv-play"
  | "cctv-pause"
  | "cctv-refresh"
  | "cctv-fullscreen"
  | "cctv-mute"
  | "cctv-unmute"
  | "cctv-external"
  | "status-alert"
  | "status-shield"
  | "status-radio"
  | "shield-alert"
  | "flame"
  | "users"
  | "video"
  | "check-circle"
  | "x-circle"
  | "layers"
  | "map-pin"
  | "radar"
  | "crosshair"
  | "compass"
  | "refresh"
  | "search"
  | "grid"
  | "trending-up"
  | "trending-down"
  | "minus";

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
  "chevron-left": ChevronLeft,
  "chevron-right": ChevronRight,
  "arrow-right": ArrowRight,
  "arrow-up-right": ArrowUpRight,
  clock: Clock,
  calendar: Calendar,
  "calendar-days": CalendarDays,
  "cctv-play": Play,
  "cctv-pause": Pause,
  "cctv-refresh": RotateCw,
  "cctv-fullscreen": Maximize2,
  "cctv-mute": VolumeX,
  "cctv-unmute": Volume2,
  "cctv-external": ExternalLink,
  "status-alert": AlertTriangle,
  "status-shield": ShieldCheck,
  "status-radio": Radio,
  "shield-alert": ShieldAlert,
  flame: Flame,
  users: Users,
  video: Video,
  "check-circle": CheckCircle2,
  "x-circle": XCircle,
  layers: Layers,
  "map-pin": MapPin,
  radar: Radar,
  crosshair: Crosshair,
  compass: Compass,
  refresh: RefreshCw,
  search: Search,
  grid: Grid,
  "trending-up": TrendingUp,
  "trending-down": TrendingDown,
  minus: Minus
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

