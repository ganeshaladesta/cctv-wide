import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compareProtestsByUnrasIdDesc,
  parseUnrasNumericId
} from "../src/lib/unras-helpers.ts";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";

enableSafeLocalTestMode("unras-sorting");
const { protestStore } = await import("../src/lib/protest-store.ts");

test("1. parseUnrasNumericId parses numeric ID UNRAS and returns null for empty/null", () => {
  assert.equal(parseUnrasNumericId("U1816"), 1816);
  assert.equal(parseUnrasNumericId("U999"), 999);
  assert.equal(parseUnrasNumericId("U-1801"), 1801);
  assert.equal(parseUnrasNumericId(""), null);
  assert.equal(parseUnrasNumericId("   "), null);
  assert.equal(parseUnrasNumericId(null), null);
  assert.equal(parseUnrasNumericId(undefined), null);
});

test("2. compareProtestsByUnrasIdDesc sorts numerically descending (not alphabetical) with empty/null at bottom", () => {
  const input = [
    { kode_unras: "", tanggal: "2026-12-15" },
    { kode_unras: "U999", tanggal: "2026-12-15" },
    { kode_unras: "U1810", tanggal: "2026-12-14" },
    { kode_unras: null, tanggal: "2026-12-15" },
    { kode_unras: "U1816", tanggal: "2026-12-14" },
    { kode_unras: "U1801", tanggal: "2026-12-14" },
    { kode_unras: "U1815", tanggal: "2026-12-14" },
    { kode_unras: "U99", tanggal: "2026-12-15" }
  ];

  const sorted = [...input].sort(compareProtestsByUnrasIdDesc);
  assert.deepEqual(
    sorted.map((r) => r.kode_unras),
    ["U1816", "U1815", "U1810", "U1801", "U999", "U99", "", null]
  );
});

test("3. protestStore.queryProtests sorts numerically descending BEFORE pagination", async () => {
  const tag = `SORTTAG-${Date.now()}`;
  const mk = (kode, tanggal) => ({
    kode_unras: kode,
    id_kejadian: `KEJ-${tag}-${kode || "EMPTY"}`,
    tanggal,
    lokasi: "Monas",
    provinsi: "DKI Jakarta",
    kota_kabupaten: "Jakarta Pusat",
    isu_tuntutan: `${tag} ${kode || "tanpa kode"}`,
    status: "scheduled"
  });

  await protestStore.createProtest(mk("U999", "2026-12-15"));
  await protestStore.createProtest(mk("NON-UNRAS", "2026-12-15"));
  await protestStore.createProtest(mk("U1815", "2026-12-14"));
  await protestStore.createProtest(mk("U1816", "2026-12-14"));
  await protestStore.createProtest(mk("U1814", "2026-12-14"));

  const page1 = await protestStore.queryProtests({ q: tag, page: 1, limit: 2, sort_by: "kode_unras", sort_order: "desc" });
  const page2 = await protestStore.queryProtests({ q: tag, page: 2, limit: 2, sort_by: "kode_unras", sort_order: "desc" });
  const page3 = await protestStore.queryProtests({ q: tag, page: 3, limit: 2, sort_by: "kode_unras", sort_order: "desc" });

  assert.deepEqual(page1.data.map((r) => r.kode_unras), ["U1816", "U1815"]);
  assert.deepEqual(page2.data.map((r) => r.kode_unras), ["U1814", "U999"]);
  assert.deepEqual(page3.data.map((r) => r.kode_unras), ["NON-UNRAS"]);
});
