import { describe, expect, it } from "vitest";
import { matchPdfsToReferences } from "../src/core/matcher";
import type { ScannedPdf, ZoteroReferenceSummary } from "../src/types";

function makePdf(overrides: Partial<ScannedPdf> = {}): ScannedPdf {
  return {
    filePath: "/pdfs/sample.pdf",
    fileName: "sample.pdf",
    relativePath: "sample.pdf",
    sizeBytes: 102400,
    mtimeMs: 1700000000000,
    sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    extraction: {
      doi: "10.1038/s41586-020-2649-2",
      source: "xmp",
      confidence: "high",
      candidates: [],
      warnings: [],
    },
    ...overrides,
  };
}

function makeRef(overrides: Partial<ZoteroReferenceSummary> = {}): ZoteroReferenceSummary {
  return {
    itemID: 101,
    key: "ABCD1234",
    libraryID: 1,
    title: "Example Study",
    creators: "Smith et al.",
    year: "2020",
    doi: "10.1038/s41586-020-2649-2",
    extraDoi: null,
    pdfAttachments: [],
    ...overrides,
  };
}

describe("PDF-to-Zotero reference matching & deduplication", () => {
  it("matches PDFs to existing references missing a PDF and pre-selects high-confidence matches", () => {
    const { records, counts } = matchPdfsToReferences([makePdf()], [makeRef()]);
    expect(counts.attachExisting).toBe(1);
    expect(records[0].category).toBe("attach_existing");
    expect(records[0].selected).toBe(true);
    expect(records[0].targetReferences).toHaveLength(1);
    expect(records[0].hasBrokenAttachment).toBe(false);
  });

  it("matches case-insensitively and via Zotero Extra field DOI", () => {
    const pdf = makePdf({
      extraction: {
        doi: "10.1038/S41586-020-2649-2",
        source: "page1-header",
        confidence: "high",
        candidates: [],
        warnings: [],
      },
    });
    const ref = makeRef({ doi: null, extraDoi: "10.1038/s41586-020-2649-2" });
    const { records } = matchPdfsToReferences([pdf], [ref]);
    expect(records[0].category).toBe("attach_existing");
    expect(records[0].targetReferences[0].key).toBe("ABCD1234");
  });

  it("marks PDFs as already_attached when an existing working attachment has the exact same SHA-256", () => {
    const hash = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const pdf = makePdf({ sha256: hash });
    const ref = makeRef({
      pdfAttachments: [
        {
          itemID: 201,
          key: "ATT00001",
          title: "sample.pdf",
          contentType: "application/pdf",
          fileExists: true,
          filePath: "/zotero/storage/ATT00001/sample.pdf",
          sizeBytes: 102400,
          sha256: hash,
        },
      ],
    });

    const { records, counts } = matchPdfsToReferences([pdf], [ref]);
    expect(counts.alreadyAttached).toBe(1);
    expect(records[0].category).toBe("already_attached");
    expect(records[0].selected).toBe(false);
  });

  it("treats broken/missing-file attachments as needing a new PDF attachment without blocking import", () => {
    const pdf = makePdf();
    const ref = makeRef({
      pdfAttachments: [
        {
          itemID: 202,
          key: "ATTBROKEN",
          title: "lost.pdf",
          contentType: "application/pdf",
          fileExists: false,
          filePath: "/zotero/storage/ATTBROKEN/lost.pdf",
          sizeBytes: null,
          sha256: null,
        },
      ],
    });

    const { records, counts } = matchPdfsToReferences([pdf], [ref]);
    expect(counts.attachExisting).toBe(1);
    expect(counts.withBrokenAttachments).toBe(1);
    expect(records[0].category).toBe("attach_existing");
    expect(records[0].hasBrokenAttachment).toBe(true);
    expect(records[0].selected).toBe(true);
    expect(records[0].reason).toContain("without altering the broken record");
  });

  it("attaches when an existing working PDF has a different SHA-256 hash", () => {
    const pdf = makePdf({ sha256: "1111".repeat(16) });
    const ref = makeRef({
      pdfAttachments: [
        {
          itemID: 203,
          key: "ATTDIFF",
          title: "preprint.pdf",
          contentType: "application/pdf",
          fileExists: true,
          filePath: "/zotero/storage/ATTDIFF/preprint.pdf",
          sizeBytes: 90000,
          sha256: "2222".repeat(16),
        },
      ],
    });

    const { records } = matchPdfsToReferences([pdf], [ref]);
    expect(records[0].category).toBe("attach_existing");
    expect(records[0].targetReferences).toHaveLength(1);
  });

  it("categorizes unmatched PDFs with DOIs and leaves them unselected for explicit user choice", () => {
    const pdf = makePdf({
      extraction: {
        doi: "10.1000/not-in-library",
        source: "xmp",
        confidence: "high",
        candidates: [],
        warnings: [],
      },
    });
    const { records, counts } = matchPdfsToReferences([pdf], [makeRef()]);
    expect(counts.unmatchedWithDoi).toBe(1);
    expect(records[0].category).toBe("unmatched_with_doi");
    expect(records[0].selected).toBe(false);
  });

  it("leaves low-confidence filename-only matches unchecked by default", () => {
    const pdf = makePdf({
      extraction: {
        doi: "10.1038/s41586-020-2649-2",
        source: "filename",
        confidence: "low",
        candidates: [],
        warnings: [],
      },
    });
    const { records } = matchPdfsToReferences([pdf], [makeRef()]);
    expect(records[0].category).toBe("attach_existing");
    expect(records[0].selected).toBe(false);
  });

  it("categorizes no-DOI and unreadable PDFs separately", () => {
    const noDoiPdf = makePdf({
      fileName: "scan.pdf",
      extraction: { doi: null, source: "none", confidence: "none", candidates: [], warnings: [] },
    });
    const errorPdf = makePdf({
      fileName: "corrupt.pdf",
      error: "Permission denied",
    });

    const { records, counts } = matchPdfsToReferences([noDoiPdf, errorPdf], [makeRef()]);
    expect(counts.noDoi).toBe(1);
    expect(counts.errors).toBe(1);
    expect(records[0].category).toBe("no_doi");
    expect(records[1].category).toBe("error");
  });
});
