import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { resolveOutboundIdUnras } from "../src/lib/unras-outbound-sync.ts";
import { enqueueOutboundSync } from "../src/lib/unras-outbound-queue.ts";
import { classifyCandidate } from "../src/lib/unras-identity-registry.ts";

function makeEvent(overrides = {}) {
  return {
    id: `test-protest-${Date.now()}`,
    kode_unras: "U1695",
    id_kejadian: "KEJ-20261203-EBF8A1F82822FFC2",
    tanggal: "2026-12-03",
    waktu_mulai: "10:00:00",
    lokasi: "Silang Selatan Monas",
    provinsi: "DKI Jakarta",
    kota_kabupaten: "Jakarta Pusat",
    isu_tuntutan: "Test UNRAS",
    status: "completed",
    status_sumber: "Belum Berlangsung",
    urgency_level: "medium",
    estimasi_massa_source: 15,
    actual_crowd_size: null,
    validated_lat: null,
    validated_lng: null,
    source_type: "excel_sync",
    is_archived: true,
    outbound_sync_status: "none",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides
  };
}

test("1. resolveOutboundIdUnras rejects empty kode_unras and synthetic KEJ fallback", () => {
  assert.equal(resolveOutboundIdUnras({ kode_unras: "U1695", id_kejadian: "KEJ-20261203-EBF8A1F82822FFC2" }), "U1695");
  assert.equal(resolveOutboundIdUnras({ kode_unras: "", id_kejadian: "KEJ-20261203-EBF8A1F82822FFC2" }), "");
  assert.equal(resolveOutboundIdUnras({ kode_unras: "KEJ-20261203-EBF8A1F82822FFC2", id_kejadian: "KEJ-20261203-EBF8A1F82822FFC2" }), "");
});

test("2. enqueueOutboundSync skips empty kode_unras safely and exposes diagnostic reason", async () => {
  const res = await enqueueOutboundSync(makeEvent({ kode_unras: "" }), {
    origin: "scc",
    route: "POST /api/protests/[id]/status"
  });
  assert.equal(res.queued, false);
  assert.equal(res.job, undefined);
  assert.match(res.reason || "", /kode_unras/i);
});

test("3. enqueueOutboundSync enqueues valid kode_unras into outbound queue", async () => {
  const res = await enqueueOutboundSync(makeEvent({ kode_unras: "U1695" }), {
    origin: "scc",
    route: "POST /api/protests/[id]/status"
  });
  assert.equal(res.queued, true);
  assert.equal(res.job?.status, "pending");
  assert.equal(res.job?.kode_unras, "U1695");
});

test("4. status route preserves status update and exposes skipped outbound_sync diagnostic; modal shows warning", () => {
  const routeSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/api/protests/[id]/status/route.ts"),
    "utf8"
  );
  assert.match(routeSrc, /success:\s*true/);
  assert.match(routeSrc, /skipped:\s*true/);
  assert.match(routeSrc, /reason:/);
  assert.match(routeSrc, /outbound_sync:\s*outboundSync/);

  const modalSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/protests/protest-detail-modal.tsx"),
    "utf8"
  );
  assert.match(modalSrc, /isSyncSkipped/);
  assert.match(modalSrc, /variant:\s*"warning"/);
  assert.match(modalSrc, /Status tersimpan, sinkronisasi Excel dilewati/);
});

test("5. classifyCandidate recognizes orphan empty-kode_unras record via fallback_id_kejadian when ID UNRAS is filled later", () => {
  const existing = [
    {
      id: "eef107c7-c0e7-48e5-a88f-f91414936075",
      id_kejadian: "KEJ-20261203-EBF8A1F82822FFC2",
      kode_unras: "",
      tanggal: "2026-12-03",
      lokasi: "Silang Selatan Monas/Seberang Gd. Danareksa",
      organisasi_kelompok: "Koalisi Masyarakat Peduli Makan Bergizi Gratis",
      isu_tuntutan: "Copot Sudaryono dari Kepala BGN",
      created_at: "2026-12-03T00:49:17.61Z"
    }
  ];
  const res = classifyCandidate(
    {
      id_kejadian: "KEJ-20261203-U1696",
      kode_unras: "U1696",
      tanggal: "2026-12-03",
      lokasi: "Silang Selatan Monas/Seberang Gd. Danareksa",
      organisasi_kelompok: "Koalisi Masyarakat Peduli Makan Bergizi Gratis",
      isu_tuntutan: "Copot Sudaryono dari Kepala BGN",
      fallback_id_kejadian: "KEJ-20261203-EBF8A1F82822FFC2"
    },
    new Map(),
    existing
  );
  assert.equal(res.action, "EXISTING");
  assert.equal(res.canonicalId, "KEJ-20261203-EBF8A1F82822FFC2");
});
