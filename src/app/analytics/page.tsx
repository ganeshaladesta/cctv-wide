import type { Metadata } from "next";
import { APP_CONFIG } from "@/lib/branding";
import { ResponsiveHeader, AppFooter } from "@/components/branding";
import { AnalyticsDashboard } from "@/components/analytics/analytics-dashboard";

export const metadata: Metadata = {
  title: `Analisis & Infografis | ${APP_CONFIG.name}`,
  description: `Modul Analisis & Infografis UNRAS ${APP_CONFIG.name}`
};

export default function AnalyticsPage() {
  return (
    <div className="min-h-screen bg-transparent text-[#F3F6FB] flex flex-col">
      <ResponsiveHeader breadcrumbs={[{ label: "Analisis & Infografis" }]} />
      <main className="relative z-[1] max-w-[1600px] w-full mx-auto px-3 sm:px-4 lg:px-6 py-4 sm:py-6 flex-1">
        <AnalyticsDashboard />
      </main>
      <AppFooter />
    </div>
  );
}

