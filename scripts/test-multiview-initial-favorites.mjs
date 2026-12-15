import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  buildInitialMonitoringCameras,
  resolveOrderedFavoriteCameras
} from "../src/components/multi-view-grid.tsx";

const makeCam = (id, name) => ({
  id,
  name,
  stream_url: `https://example.com/${id}.m3u8`,
  source_url: `https://example.com/${id}`,
  source_name: "Test",
  province_id: "31",
  province_name: "DKI Jakarta",
  city_id: "3171",
  city_name: "Jakarta Pusat",
  lat: -6.17,
  lng: 106.82,
  status: "ONLINE",
  protocol: "HLS",
  last_checked_at: "2026-12-15T00:00:00Z"
});

const defaults = [
  makeCam("def-1", "Default 1"),
  makeCam("def-2", "Default 2"),
  makeCam("def-3", "Default 3"),
  makeCam("def-4", "Default 4")
];

test("1. 4 favorites automatically fill all 4 initial monitoring slots in saved order", () => {
  const favs = [
    makeCam("fav-1", "Fav 1"),
    makeCam("fav-2", "Fav 2"),
    makeCam("fav-3", "Fav 3"),
    makeCam("fav-4", "Fav 4")
  ];

  const res = buildInitialMonitoringCameras(favs, defaults, 4);
  assert.equal(res.usedFavorites, true);
  assert.equal(res.layoutSize, 4);
  assert.deepEqual(
    res.cameras.map((c) => c.id),
    ["fav-1", "fav-2", "fav-3", "fav-4"]
  );
});

test("2. 0 favorites preserves existing default regional cameras", () => {
  const res = buildInitialMonitoringCameras([], defaults, 4);
  assert.equal(res.usedFavorites, false);
  assert.equal(res.layoutSize, 4);
  assert.deepEqual(
    res.cameras.map((c) => c.id),
    ["def-1", "def-2", "def-3", "def-4"]
  );
});

test("3. Fewer favorites than slot capacity puts favorites first and fills remaining from defaults without duplicates", () => {
  const favs = [makeCam("fav-1", "Fav 1"), defaults[0]];
  const res = buildInitialMonitoringCameras(favs, defaults, 4);
  assert.equal(res.usedFavorites, true);
  assert.equal(res.layoutSize, 4);
  assert.deepEqual(
    res.cameras.map((c) => c.id),
    ["fav-1", "def-1", "def-2", "def-3"]
  );
});

test("4. More than 4 favorites expands layout cleanly up to 9", () => {
  const favs = Array.from({ length: 6 }, (_, i) => makeCam(`fav-${i + 1}`, `Fav ${i + 1}`));
  const res = buildInitialMonitoringCameras(favs, defaults, 4);
  assert.equal(res.usedFavorites, true);
  assert.equal(res.layoutSize, 6);
  assert.equal(res.cameras.length, 6);
});

test("5. Invalid/missing favorite IDs are skipped safely and hooks remain scoped per logged-in user", () => {
  const lookup = new Map([["fav-2", makeCam("fav-2", "Fav 2")]]);
  const resolved = resolveOrderedFavoriteCameras(["missing-1", "fav-2", "missing-2"], lookup);
  assert.deepEqual(resolved.assignedCameras.map((c) => c.id), ["fav-2"]);

  const hooksSrc = fs.readFileSync(path.join(process.cwd(), "src/lib/hooks.ts"), "utf8");
  const gridSrc = fs.readFileSync(path.join(process.cwd(), "src/components/multi-view-grid.tsx"), "utf8");
  assert.match(hooksSrc, /FAVORITES_STORAGE_PREFIX\s*:\s*\$\{userKey\}|`\$\{FAVORITES_STORAGE_PREFIX\}:\$\{userKey\}`/);
  assert.match(gridSrc, /if \(!hydrated \|\| hasAutoInitializedFavoritesRef\.current \|\| unrasContext\) return;/);
});

