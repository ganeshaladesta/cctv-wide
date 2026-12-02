"use client";

import React, { Suspense } from "react";
import LoginCardSection from "@/components/ui/login-signup";

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#020617] text-slate-400 flex items-center justify-center text-sm">
          Memuat halaman otentikasi...
        </div>
      }
    >
      <LoginCardSection />
    </Suspense>
  );
}
