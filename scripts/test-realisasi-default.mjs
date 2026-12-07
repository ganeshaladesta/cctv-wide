import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_REALISASI,
  LIST_REALISASI,
  resolveRealisasiAksi
} from "../src/lib/unras-helpers.ts";

test("1. Record without realisasi_aksi defaults to Dalam Pemantauan", () => {
  assert.equal(DEFAULT_REALISASI, "Dalam Pemantauan");
  assert.equal(LIST_REALISASI.includes("Dalam Pemantauan"), true);
  assert.equal(resolveRealisasiAksi(null), "Dalam Pemantauan");
  assert.equal(resolveRealisasiAksi(undefined), "Dalam Pemantauan");
  assert.equal(resolveRealisasiAksi(""), "Dalam Pemantauan");
  assert.equal(resolveRealisasiAksi("   "), "Dalam Pemantauan");
});

test("2-5. Existing realisasi_aksi statuses are preserved without overwriting", () => {
  const existingStatuses = [
    "Terealisasi",
    "Audiensi",
    "Dibatalkan",
    "Tidak Terealisasi",
    "Mediasi",
    "Dialihkan",
    "Status Khusus Lainnya"
  ];
  for (const status of existingStatuses) {
    assert.equal(resolveRealisasiAksi(status), status);
  }
});

test("6-7. ProtestFormModal never falls back to Terealisasi and only sends realisasi in edit mode when changed", () => {
  const modalSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/protests/protest-form-modal.tsx"),
    "utf8"
  );
  assert.equal(modalSrc.includes('|| "Terealisasi"'), false);
  assert.equal(modalSrc.includes('realisasi: "Terealisasi"'), false);
  assert.match(modalSrc, /resolveRealisasiAksi\(p\.realisasi\)/);
  assert.match(modalSrc, /mode === "create" \|\| realisasiTouched \? \{ realisasi: formData\.realisasi \} : \{\}/);
  assert.match(modalSrc, /setRealisasiTouched\(true\)/);
});

