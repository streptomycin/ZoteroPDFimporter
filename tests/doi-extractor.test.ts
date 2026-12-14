import { describe, expect, it } from "vitest";
import {
  extractDoiFromPdf,
  stripReferenceSection,
} from "../src/core/doi-extractor";

function toBytes(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

describe("Citation-safe DOI extraction pipeline", () => {
  it("prioritizes embedded XMP DOI over any cited DOIs in the text", async () => {
    const pdfBytes = toBytes(`%PDF-1.7
<x:xmpmeta><rdf:RDF><rdf:Description prism:doi="10.1038/s41586-024-00001-x"/></rdf:RDF></x:xmpmeta>`);

    const result = await extractDoiFromPdf(pdfBytes, {
      fileName: "paper.pdf",
      pageTexts: [
        "Introduction\nAs shown by Smith et al. (10.1016/j.cell.2019.01.001)...",
        "References\n1. Doe J. 10.1126/science.1111111",
      ],
    });

    expect(result.doi).toBe("10.1038/s41586-024-00001-x");
    expect(result.source).toBe("xmp");
    expect(result.confidence).toBe("high");
  });

  it("extracts page-1 header DOI and ignores DOIs in the References section", async () => {
    const pdfBytes = toBytes("%PDF-1.7\n% no metadata");
    const page1 = [
      "Journal of Experimental Science  Vol. 42 (2025)",
      "Published online: https://doi.org/10.1000/article-own-doi",
      "A Novel Method for Studying Complex Systems",
      "Jane Doe, John Smith",
      "Abstract",
      "In this work we build on prior results (see also 10.1000/cited-in-abstract).",
      "Introduction",
      "Previous work by Adams et al. 10.1000/cited-body-ref demonstrated...",
    ].join("\n");

    const page2 = [
      "Results and Discussion",
      "Our measurements confirm the hypothesis.",
      "References",
      "[1] Adams A. et al. (2020) https://doi.org/10.1000/ref-one",
      "[2] Baker B. et al. (2021) https://doi.org/10.1000/ref-two",
    ].join("\n");

    const result = await extractDoiFromPdf(pdfBytes, {
      fileName: "article.pdf",
      pageTexts: [page1, page2],
      maxPages: 2,
    });

    expect(result.doi).toBe("10.1000/article-own-doi");
    expect(result.source).toBe("page1-header");
    expect(result.confidence).toBe("high");
    expect(result.candidates.map((c) => c.doi)).not.toContain("10.1000/ref-one");
    expect(result.candidates.map((c) => c.doi)).not.toContain("10.1000/ref-two");
    expect(result.candidates.map((c) => c.doi)).not.toContain("10.1000/cited-in-abstract");
    expect(result.candidates.map((c) => c.doi)).not.toContain("10.1000/cited-body-ref");
  });

  it("returns null when the only DOIs present are inside a References section on page 1", async () => {
    const pdfBytes = toBytes("%PDF-1.7\n% short commentary with no own DOI");
    const shortNote = [
      "Short Commentary on Recent Findings",
      "Author Name",
      "This brief note has no header DOI.",
      "References",
      "1. Smith A. (2022) Journal X. https://doi.org/10.1038/cited-only-1",
      "2. Jones B. (2023) Journal Y. https://doi.org/10.1038/cited-only-2",
    ].join("\n");

    const result = await extractDoiFromPdf(pdfBytes, {
      fileName: "commentary.pdf",
      pageTexts: [shortNote],
      enableFilenameFallback: false,
    });

    expect(result.doi).toBeNull();
    expect(result.source).toBe("none");
  });

  it("strips multilingual reference headings accurately", () => {
    const stripped = stripReferenceSection("Intro text\nReferências\n1. Foo 10.1000/abc");
    expect(stripped.referenceSectionStarted).toBe(true);
    expect(stripped.cleanedText).toBe("Intro text");
  });

  it("does not pick a DOI when multiple ambiguous /URI links exist without text/metadata confirmation", async () => {
    const pdfBytes = toBytes(`%PDF-1.7
/URI (https://doi.org/10.1000/link-one)
/URI (https://doi.org/10.1000/link-two)`);

    const result = await extractDoiFromPdf(pdfBytes, {
      fileName: "ambiguous.pdf",
      pageTexts: ["Scanned document without OCR text layer"],
      enableFilenameFallback: false,
    });

    expect(result.doi).toBeNull();
    expect(result.warnings.some((w) => w.includes("ambiguous DOI hyperlink"))).toBe(true);
  });

  it("falls back to filename DOI with low confidence when enabled", async () => {
    const pdfBytes = toBytes("%PDF-1.7\n% scanned image PDF with no text");
    const result = await extractDoiFromPdf(pdfBytes, {
      fileName: "10.1038_s41586-020-2649-2.pdf",
      pageTexts: [""],
      enableFilenameFallback: true,
    });

    expect(result.doi).toBe("10.1038/s41586-020-2649-2");
    expect(result.source).toBe("filename");
    expect(result.confidence).toBe("low");
  });

  it("uses known Zotero library DOIs as a gentle tie-breaker among valid header candidates", async () => {
    const pdfBytes = toBytes("%PDF-1.7");
    const page1 = [
      "Preprint server: https://doi.org/10.1101/2024.01.01.111111",
      "Published version: https://doi.org/10.1038/s41586-024-99999-0",
      "Title of the Paper",
    ].join("\n");

    const result = await extractDoiFromPdf(pdfBytes, {
      fileName: "dual.pdf",
      pageTexts: [page1],
      knownLibraryDois: new Set(["10.1038/s41586-024-99999-0"]),
    });

    expect(result.doi).toBe("10.1038/s41586-024-99999-0");
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it("supports metadataOnly mode to inspect XMP/Info without running text or filename fallback", async () => {
    const withXmp = toBytes(
      `%PDF-1.7\n<x:xmpmeta><rdf:RDF><rdf:Description prism:doi="10.1038/meta-only-1"/></rdf:RDF></x:xmpmeta>`,
    );
    const metaHit = await extractDoiFromPdf(withXmp, {
      fileName: "10.1000_filename-should-be-ignored.pdf",
      metadataOnly: true,
      enableFilenameFallback: true,
    });
    expect(metaHit.doi).toBe("10.1038/meta-only-1");
    expect(metaHit.source).toBe("xmp");

    const withoutMeta = toBytes("%PDF-1.7\n% no metadata");
    const metaMiss = await extractDoiFromPdf(withoutMeta, {
      fileName: "10.1000_filename-should-be-ignored.pdf",
      metadataOnly: true,
      enableFilenameFallback: true,
    });
    expect(metaMiss.doi).toBeNull();
    expect(metaMiss.source).toBe("none");
  });

  it("handles empty pageTexts array (scanned PDF from PDFWorker) cleanly and respects enableFilenameFallback", async () => {
    const scannedPdf = toBytes("%PDF-1.7\n% scanned image PDF");
    const withFallback = await extractDoiFromPdf(scannedPdf, {
      fileName: "10.1016_j.cell.2024.05.001.pdf",
      pageTexts: [],
      enableFilenameFallback: true,
    });
    expect(withFallback.doi).toBe("10.1016/j.cell.2024.05.001");
    expect(withFallback.source).toBe("filename");

    const withoutFallback = await extractDoiFromPdf(scannedPdf, {
      fileName: "10.1016_j.cell.2024.05.001.pdf",
      pageTexts: [],
      enableFilenameFallback: false,
    });
    expect(withoutFallback.doi).toBeNull();
    expect(withoutFallback.source).toBe("none");
  });
});
