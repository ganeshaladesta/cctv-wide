import type { Metadata } from "next";
import { APP_CONFIG } from "@/lib/branding";
import { ResponsiveHeader, AppMain } from "@/components/branding";
import { FavoritesPage } from "@/components/favorites-view";

export const metadata: Metadata = {
  title: `Favorite CCTV | ${APP_CONFIG.name}`,
  description: `Daftar kamera CCTV favorit Anda di ${APP_CONFIG.name} — ${APP_CONFIG.description}`
};

export default function FavoritesRoutePage() {
  return (
    <div className="flex-1 bg-transparent text-[#F3F6FB] flex flex-col">
      <ResponsiveHeader breadcrumbs={[{ label: "Favorite CCTV" }]} />
      <AppMain>
        <FavoritesPage />
      </AppMain>
    </div>
  );
}

