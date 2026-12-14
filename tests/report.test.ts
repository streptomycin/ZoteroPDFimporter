import { describe, expect, it } from "vitest";
import { formatAuditReportCsv, formatAuditReportJson } from "../src/core/report";
import type { ImportRunSummary } from "../src/types";

describe("Audit report serialization", () => {
  const sampleSummary: ImportRunSummary = {
    startedAt: "2026-12-14T17:00:00.000Z",
    finishedAt: "2026-12-14T17:00:05.000Z",
    folderPath: "/Users/team/PDFs",
    scopeLabel: "My Library",
    attachmentMode: "import",
    attachedCount: 1,
    createdCount: 0,
    skippedCount: 0,
    failedCount: 0,
    records: [
      {
        timestamp: "2026-12-14T17:00:02.000Z",
        filePath: '/Users/team/PDFs/Smith, "2020".pdf',
        fileName: 'Smith, "2020".pdf',
        sha256: "abc123",
        doi: "10.1038/s41586-020-2649-2",
        doiSource: "xmp",
        action: "attached_to_existing",
        attachmentMode: "import",
        targetItemKey: "ITEM0001",
        targetItemTitle: "Title, with comma",
        attachmentKey: "ATT00001",
        message: "Attached PDF to existing reference.",
      },
    ],
  };

  it("escapes RFC-4180 special characters in CSV output", () => {
    const csv = formatAuditReportCsv(sampleSummary);
    const lines = csv.trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("timestamp,action,attachmentMode");
    expect(lines[1]).toContain('"Smith, ""2020"".pdf"');
    expect(lines[1]).toContain('"Title, with comma"');
  });

  it("outputs valid pretty-printed JSON", () => {
    const json = formatAuditReportJson(sampleSummary);
    const parsed = JSON.parse(json) as ImportRunSummary;
    expect(parsed.attachedCount).toBe(1);
    expect(parsed.records[0].targetItemKey).toBe("ITEM0001");
  });
});
