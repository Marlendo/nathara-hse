/**
 * SA-HSE-0036 C (U) — formatter bersama Dokumen + KPI tinjau ≤30 hari.
 * Jalankan: `bun test apps/fe-vite/src/components/document-format.test.ts`
 */
import { describe, expect, test } from "bun:test";
import { documentOwnerLabel, formatDocumentValue } from "./document-format";
import { countDocumentReviewDue } from "./batch2";

describe("SA-HSE-0036 C — U formatter Dokumen & KPI tinjau", () => {
  test("status → label; pemilik → nama/email / 'Belum ditugaskan'; tanggal date tanpa jam; ID teknis disembunyikan", () => {
    const row = {
      status: "published",
      ownerTenantUserId: "33333333-3333-4333-8333-333333333333",
      ownerName: "Budi Santoso",
      ownerEmail: "budi@example.test",
      nextReviewOn: "2026-12-20",
      sourceAttachmentId: "aaaa1111-1111-4111-8111-111111111111",
    };
    expect(formatDocumentValue("status", row.status, row)).toBe("Diterbitkan");
    expect(documentOwnerLabel(row)).toBe("Budi Santoso — budi@example.test");
    expect(documentOwnerLabel({ ownerTenantUserId: null })).toBe("Belum ditugaskan");
    expect(formatDocumentValue("nextReviewOn", row.nextReviewOn, row)).toBe("20 Des 2026");
    expect(formatDocumentValue("sourceAttachmentId", row.sourceAttachmentId, row)).toBe("—");
    expect(formatDocumentValue("description", "SOP", row)).toBe("SOP");
  });

  test("countDocumentReviewDue hanya nextReviewOn ≤+30 hari & bukan archived", () => {
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const far = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
    expect(countDocumentReviewDue([
      { status: "draft", nextReviewOn: soon },
      { status: "published", nextReviewOn: "2020-01-01" },
      { status: "archived", nextReviewOn: soon },
      { status: "published", nextReviewOn: far },
      { status: "published", nextReviewOn: null },
    ])).toBe(2);
  });
});
