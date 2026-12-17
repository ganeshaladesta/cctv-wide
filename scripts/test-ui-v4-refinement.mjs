import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { formatJakarta24Hour } from "../src/components/ui/world-clock.tsx";

test("1. WorldClock formats Asia/Jakarta 24-hour WIB time accurately", () => {
  assert.equal(formatJakarta24Hour(new Date("2026-12-17T04:17:00Z")), "11:17");
  assert.equal(formatJakarta24Hour(new Date("2026-12-17T16:05:00Z")), "23:05");
});

test("2. Sidebar typography, FuseMorphIcon, and hydration-safe WorldClock are applied in branding.tsx", () => {
  const brandingSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/branding.tsx"),
    "utf8"
  );
  const clockSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/ui/world-clock.tsx"),
    "utf8"
  );

  assert.match(brandingSrc, /text-\[16px\] font-bold/);
  assert.match(brandingSrc, /text-\[9\.5px\] font-mono/);
  assert.match(brandingSrc, /h-\[42px\].*text-\[13\.5px\]/);
  assert.match(brandingSrc, /size=\{19\}/);
  assert.match(brandingSrc, /<FuseMorphIcon/);
  assert.match(brandingSrc, /<WorldClock/);

  // Hydration safety: renders deterministic "--:--" until mounted on client
  assert.match(clockSrc, /const \[mounted, setMounted\] = useState\(false\)/);
  assert.match(clockSrc, /mounted \? `\$\{timeText\} \$\{label\}` : `--:-- \$\{label\}`/);
});

