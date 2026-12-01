import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const {
  shouldClosePickerOnBackdropClick,
  matchesPickerSearchQuery
} = await import("../src/components/multi-view-grid.tsx");

test("1. Drag-selecting text from search input onto backdrop does NOT close modal", () => {
  assert.equal(shouldClosePickerOnBackdropClick(false, true), false);
});

test("2. Clicking inside modal (input, buttons, scroll list) does NOT close modal", () => {
  assert.equal(shouldClosePickerOnBackdropClick(false, false), false);
});

test("3. Clicking directly on backdrop closes modal", () => {
  assert.equal(shouldClosePickerOnBackdropClick(true, true), true);
});

test("4. PointerDown on backdrop released inside modal does NOT close modal", () => {
  assert.equal(shouldClosePickerOnBackdropClick(true, false), false);
});

test("5. MultiViewGrid modal retains Tutup button, dialog stopPropagation, search, and pointerDown guard", () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/multi-view-grid.tsx"),
    "utf8"
  );
  assert.ok(src.includes("pickerPointerDownOnBackdropRef"));
  assert.ok(src.includes("onPointerDown={(e) => {"));
  assert.ok(src.includes("shouldClosePickerOnBackdropClick(startedOnBackdrop, e.target === e.currentTarget)"));
  assert.ok(src.includes("onClick={(e) => e.stopPropagation()}"));
  assert.ok(src.includes('data-testid="picker-search-input"'));
  assert.ok(src.includes("Tutup"));

  const sampleCam = {
    id: "cam-1",
    name: "Simpang Malioboro",
    province_name: "DI Yogyakarta",
    city_name: "Yogyakarta",
    location: "Jl. Malioboro",
    protocol: "HLS",
    source_name: "Jogja CCTV",
    status: "ONLINE",
    stream_url: "https://example.com/stream.m3u8",
    source_url: "https://example.com",
    lat: -7.79,
    lng: 110.36,
    last_checked_at: new Date().toISOString()
  };
  assert.equal(matchesPickerSearchQuery(sampleCam, "Malioboro"), true);
  assert.equal(matchesPickerSearchQuery(sampleCam, "Bandung"), false);
});
