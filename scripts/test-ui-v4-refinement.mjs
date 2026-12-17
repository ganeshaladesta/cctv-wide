import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  formatJakarta24Hour,
  formatJakartaFullDate
} from "../src/components/ui/world-clock.tsx";

test("1. WorldClock formats Asia/Jakarta 24-hour HH:mm:ss WIB and full Indonesian date accurately", () => {
  assert.equal(formatJakarta24Hour(new Date("2026-12-17T04:17:45Z")), "11:17:45");
  assert.equal(formatJakarta24Hour(new Date("2026-12-17T16:05:09Z")), "23:05:09");
  assert.equal(
    formatJakartaFullDate(new Date("2026-12-17T04:17:45Z")),
    "Kamis, 17 Desember 2026"
  );
});

test("2. Single hydration-safe WorldClock in header right and FuseMorphIcon adoption across core modules", () => {
  const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
  const brandingSrc = read("src/components/branding.tsx");
  const clockSrc = read("src/components/ui/world-clock.tsx");

  // Sidebar typography & FuseMorph
  assert.match(brandingSrc, /text-\[16px\] font-bold/);
  assert.match(brandingSrc, /text-\[9\.5px\] font-mono/);
  assert.match(brandingSrc, /h-\[42px\].*text-\[13\.5px\]/);
  assert.match(brandingSrc, /size=\{19\}/);
  assert.match(brandingSrc, /<FuseMorphIcon/);
  assert.match(brandingSrc, /truncate leading-\[1\.35\] py-0\.5/);
  assert.equal(brandingSrc.includes("truncate leading-none"), false);

  // Single WorldClock instance in header (no duplicate clock)
  const worldClockMatches = brandingSrc.match(/<WorldClock\b/g) || [];
  assert.equal(worldClockMatches.length, 1);

  // Hydration safety + 1-second interval + HH:mm:ss placeholder
  assert.match(clockSrc, /const \[mounted, setMounted\] = useState\(false\)/);
  assert.match(clockSrc, /setInterval\(update, 1000\)/);
  assert.match(clockSrc, /mounted \? `\$\{timeText\} \$\{label\}` : `--:--:-- \$\{label\}`/);
  assert.match(clockSrc, /formatJakartaFullDate/);

  // FuseMorphIcon adopted across Dashboard, UNRAS, GeoINT, CCTV, and Marquee
  for (const file of [
    "src/components/executive/executive-kpi-strip.tsx",
    "src/components/executive/security-intelligence-overview.tsx",
    "src/components/executive/unras-priority-panel.tsx",
    "src/components/tactical-geoint-hud.tsx",
    "src/components/cctv-player.tsx",
    "src/components/global-intelligence-marquee.tsx"
  ]) {
    const src = read(file);
    assert.match(src, /FuseMorphIcon/, `${file} should use FuseMorphIcon`);
  }
});

