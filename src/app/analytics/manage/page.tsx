import type { Metadata } from "next";
import { APP_CONFIG } from "@/lib/branding";
import { ResponsiveHeader, AppMain } from "@/components/branding";
import { AnalyticsManagement } from "@/components/analytics/analytics-management";

export const metadata: Metadata = {
  title: `Manajemen Dataset Analytics | ${APP_CONFIG.name}`,
  description: `Manajemen Dataset CSV & Publikasi UNRAS ${APP_CONFIG.name}`
};

export default function AnalyticsManagePage() {
  return (
    <div className="flex-1 bg-transparent text-[#F3F6FB] flex flex-col">
      <ResponsiveHeader
        breadcrumbs={[
          { label: "Analisis & Infografis", href: "/analytics" },
          { label: "Manajemen Dataset" }
        ]}
      />
      <AppMain>
        <AnalyticsManagement />
      </AppMain>
    </div>
  );
}

