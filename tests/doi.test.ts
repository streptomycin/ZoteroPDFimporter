import { describe, expect, it } from "vitest";
import {
  cleanDoi,
  extractDoiFromExtra,
  extractDoiFromFilename,
  findDoisInText,
  normalizeDoi,
} from "../src/core/doi";

describe("DOI cleaning and normalization", () => {
  it("strips standard URL and label prefixes", () => {
    expect(cleanDoi("https://doi.org/10.1038/s41586-020-2649-2")).toBe("10.1038/s41586-020-2649-2");
    expect(cleanDoi("http://dx.doi.org/10.1016/j.cell.2020.01.001")).toBe("10.1016/j.cell.2020.01.001");
    expect(cleanDoi("DOI: 10.1126/science.abc1234")).toBe("10.1126/science.abc1234");
    expect(cleanDoi("urn:doi:10.1371/journal.pone.0123456")).toBe("10.1371/journal.pone.0123456");
  });

  it("strips trailing punctuation and unbalanced closing brackets while preserving balanced SICI parentheses", () => {
    expect(cleanDoi("(https://doi.org/10.1038/nature12373).")).toBe("10.1038/nature12373");
    expect(cleanDoi("[10.1016/j.neuron.2021.05.002],")).toBe("10.1016/j.neuron.2021.05.002");
    expect(cleanDoi("10.1002/(SICI)1097-0258(19980815)17:15<1661::AID-SIM968>3.0.CO;2-2.")).toBe(
      "10.1002/(SICI)1097-0258(19980815)17:15<1661::AID-SIM968>3.0.CO;2-2",
    );
  });

  it("strips glued PDF layout words and URL query parameters", () => {
    expect(cleanDoi("10.1038/s41586-020-2649-2Received")).toBe("10.1038/s41586-020-2649-2");
    expect(cleanDoi("10.1016/j.cell.2020.01.001Published")).toBe("10.1016/j.cell.2020.01.001");
    expect(cleanDoi("https://doi.org/10.1101/2023.01.01.522400?utm_source=test")).toBe(
      "10.1101/2023.01.01.522400",
    );
    expect(cleanDoi("10.1126%2Fscience.abc1234")).toBe("10.1126/science.abc1234");
  });

  it("rejects invalid strings and normalizes to lowercase", () => {
    expect(cleanDoi("")).toBeNull();
    expect(cleanDoi("10.12/too-short-prefix")).toBeNull();
    expect(cleanDoi("10.1038/")).toBeNull();
    expect(cleanDoi("not a doi")).toBeNull();
    expect(normalizeDoi("HTTPS://DOI.ORG/10.1000/XYZ-123")).toBe("10.1000/xyz-123");
  });

  it("rejoins DOIs wrapped across a line break after a hyphen or slash", () => {
    const text = "Article DOI: https://doi.org/10.1038/s41586-\n020-2649-2";
    const matches = findDoisInText(text);
    expect(matches).toHaveLength(1);
    expect(matches[0].doi).toBe("10.1038/s41586-020-2649-2");
    expect(matches[0].hasExplicitPrefix).toBe(true);
  });

  it("extracts DOIs from Zotero Extra field", () => {
    const extra = "PMID: 12345678\nDOI: 10.1007/s00125-020-05100-z\nPMCID: PMC7000000";
    expect(extractDoiFromExtra(extra)).toBe("10.1007/s00125-020-05100-z");
    expect(extractDoiFromExtra("No identifier here")).toBeNull();
  });

  it("extracts DOIs encoded in filenames", () => {
    expect(extractDoiFromFilename("10.1038_s41586-020-2649-2.pdf")).toBe("10.1038/s41586-020-2649-2");
    expect(extractDoiFromFilename("Smith2020_10.1016_j.cell.2020.01.001.pdf")).toBe(
      "10.1016/j.cell.2020.01.001",
    );
    expect(extractDoiFromFilename("10.1126%2Fscience.abc1234.pdf")).toBe("10.1126/science.abc1234");
    expect(extractDoiFromFilename("my_thesis_draft_2025.pdf")).toBeNull();
  });
});
