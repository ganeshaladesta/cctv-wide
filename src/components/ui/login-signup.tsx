"use client";

import * as React from "react";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, Lock, Mail, ShieldCheck } from "lucide-react";
import { EagleEyesLogo } from "@/components/motion-ui";
import { HexGlassBackground } from "@/components/auth/hex-glass-background";
import { createSupabaseBrowserClient, isSupabaseBrowserConfigured } from "@/lib/supabase/client";
import { sanitizeRedirectPath } from "@/lib/auth-redirect";

export default function LoginCardSection() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = sanitizeRedirectPath(searchParams.get("next"), "/");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(() => {
    const err = searchParams.get("error");
    if (err === "auth_callback_failed") {
      return "Sesi otentikasi gagal diverifikasi. Silakan login kembali.";
    }
    if (err === "inactive") {
      return "Akun Anda tidak aktif. Hubungi Administrator SCC.";
    }
    return null;
  });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);

    if (!isSupabaseBrowserConfigured()) {
      setErrorMessage("Konfigurasi Supabase Auth belum tersedia pada environment ini.");
      return;
    }

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage("Email dan kata sandi wajib diisi.");
      return;
    }

    setLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password
      });

      if (error || !data.session) {
        setErrorMessage(
          error?.message === "Invalid login credentials"
            ? "Email atau kata sandi tidak valid."
            : error?.message || "Gagal masuk. Periksa kembali kredensial Anda."
        );
        return;
      }

      const meRes = await fetch("/api/auth/me", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store"
      });

      if (!meRes.ok) {
        await supabase.auth.signOut();
        const meJson = await meRes.json().catch(() => ({}));
        setErrorMessage(
          meJson?.error || "Akun belum memiliki peran aktif di sistem SCC Eagle Eyes."
        );
        return;
      }

      router.replace(nextPath);
      router.refresh();
    } catch {
      setErrorMessage("Terjadi kesalahan jaringan saat menghubungi layanan otentikasi.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="relative min-h-screen bg-[#020617] text-slate-100 overflow-x-hidden flex flex-col">
      <style>{`
        .scc-accent-lines { position: fixed; inset: 0; pointer-events: none; opacity: 0.55; z-index: 1; }
        .scc-hline, .scc-vline { position: absolute; background: rgba(56, 189, 248, 0.10); }
        .scc-hline { left: 0; right: 0; height: 1px; transform: scaleX(0); transform-origin: 50% 50%; animation: sccDrawX 0.8s cubic-bezier(.22,.61,.36,1) forwards; }
        .scc-vline { top: 0; bottom: 0; width: 1px; transform: scaleY(0); transform-origin: 50% 0%; animation: sccDrawY 0.9s cubic-bezier(.22,.61,.36,1) forwards; }
        .scc-hline:nth-child(1) { top: 18%; animation-delay: 0.1s; }
        .scc-hline:nth-child(2) { top: 50%; animation-delay: 0.2s; }
        .scc-hline:nth-child(3) { top: 82%; animation-delay: 0.3s; }
        .scc-vline:nth-child(4) { left: 20%; animation-delay: 0.35s; }
        .scc-vline:nth-child(5) { left: 50%; animation-delay: 0.45s; }
        .scc-vline:nth-child(6) { left: 80%; animation-delay: 0.55s; }
        .scc-card-animate { opacity: 0; transform: translateY(16px); animation: sccFadeUp 0.65s cubic-bezier(.22,.61,.36,1) 0.15s forwards; }
        @keyframes sccDrawX { 0% { transform: scaleX(0); opacity: 0; } 100% { transform: scaleX(1); opacity: 0.7; } }
        @keyframes sccDrawY { 0% { transform: scaleY(0); opacity: 0; } 100% { transform: scaleY(1); opacity: 0.7; } }
        @keyframes sccFadeUp { to { opacity: 1; transform: translateY(0); } }
        @media (prefers-reduced-motion: reduce) {
          .scc-hline, .scc-vline, .scc-card-animate { animation: none !important; opacity: 1 !important; transform: none !important; }
        }
      `}</style>

      {/* HexGlassLite WebGL Background */}
      <HexGlassBackground
        background="#020617"
        glow="#38BDF8"
        refraction={0.32}
        irregular={0.06}
        strength={0.45}
      />

      {/* Subtle architectural grid lines */}
      <div className="scc-accent-lines" aria-hidden="true">
        <div className="scc-hline" />
        <div className="scc-hline" />
        <div className="scc-hline" />
        <div className="scc-vline" />
        <div className="scc-vline" />
        <div className="scc-vline" />
      </div>

      {/* Minimal Top Bar */}
      <header className="relative z-10 flex items-center justify-between px-5 sm:px-8 py-4 border-b border-sky-500/15 bg-slate-950/40 backdrop-blur-sm">
        <div className="flex items-center gap-2.5">
          <span className="h-2 w-2 rounded-full bg-sky-400" />
          <span className="text-[11px] font-mono tracking-[0.16em] uppercase text-slate-300">
            SCC · EAGLE EYES
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/25 bg-sky-500/10 px-3 py-1 text-[11px] font-mono text-sky-300">
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>Akses Terbatas</span>
        </span>
      </header>

      {/* Centered Login Card */}
      <div className="relative z-10 flex-1 grid place-items-center px-4 py-8">
        <Card className="scc-card-animate w-full max-w-md border-sky-500/20 bg-slate-900/85 backdrop-blur-md shadow-[0_24px_80px_rgba(2,6,23,0.88)]">
          <CardHeader className="space-y-3 items-center text-center pb-4">
            <EagleEyesLogo size="lg" animateHover={false} />
            <div className="space-y-1">
              <CardTitle className="text-xl font-bold tracking-wide text-white">
                SCC - EAGLE EYES
              </CardTitle>
              <CardDescription className="text-xs text-slate-400">
                Otentikasi Pusat Komando &amp; Pemantauan Terintegrasi
              </CardDescription>
            </div>
          </CardHeader>

          <CardContent className="space-y-5">
            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-950/60 px-3.5 py-3 text-xs sm:text-sm text-rose-200"
              >
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-rose-400" />
                <span>{errorMessage}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid gap-2">
                <Label htmlFor="scc-login-email">Email</Label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                  <Input
                    id="scc-login-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="operator@scc.go.id"
                    className="pl-10"
                  />
                </div>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="scc-login-password">Kata Sandi</Label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                  <Input
                    id="scc-login-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="pl-10 pr-10"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-slate-400 hover:text-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <Button type="submit" disabled={loading} className="w-full h-10 mt-1">
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    <span>Memverifikasi...</span>
                  </>
                ) : (
                  <>
                    <span>Masuk ke Sistem</span>
                    <ArrowRight className="h-4 w-4 ml-2" />
                  </>
                )}
              </Button>
            </form>
          </CardContent>

          <CardFooter className="flex flex-col items-center gap-1.5 text-center border-t border-slate-800/80 pt-4">
            <p className="text-[11px] text-slate-400">
              Akses terbatas untuk personel terdaftar. Hubungi Administrator jika memerlukan akun.
            </p>
            <p className="text-[10px] font-mono tracking-wider uppercase text-slate-600">
              Property of Bank Indonesia · SCC Eagle Eyes
            </p>
          </CardFooter>
        </Card>
      </div>
    </section>
  );
}

