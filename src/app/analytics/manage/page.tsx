import type { Metadata } from "next";
import { APP_CONFIG } from "@/lib/branding";
import { ResponsiveHeader, AppFooter } from "@/components/branding";
import { AnalyticsManagement } from "@/components/analytics/analytics-management";

export const metadata: Metadata = {
  title: `Manajemen Dataset Analytics | ${APP_CONFIG.name}`,
  description: `Manajemen Dataset CSV & Publikasi UNRAS ${APP_CONFIG.name}`
};

export default function AnalyticsManagePage() {
  return (
    <div className="min-h-screen bg-transparent text-[#F3F6FB] flex flex-col">
      <ResponsiveHeader
        breadcrumbs={[
          { label: "Analisis & Infografis", href: "/analytics" },
          { label: "Manajemen Dataset" }
        ]}
      />
      <main className="relative z-[1] max-w-[1600px] w-full mx-auto px-3 sm:px-4 lg:px-6 py-4 sm:py-6 flex-1">
        <AnalyticsManagement />
      </main>
      <AppFooter />
    </div>
  );
}

