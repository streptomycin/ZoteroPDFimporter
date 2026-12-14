import type {
  MatchCategory,
  MatchRecord,
  MatchSummaryCounts,
  ScannedPdf,
  ZoteroReferenceSummary,
} from "../types";
import { normalizeDoi } from "./doi";

/**
 * Builds an index mapping canonical lowercase DOI -> matching Zotero references.
 * Supports both the primary `DOI` field and DOIs stored inside Zotero's `Extra` field.
 */
export function buildDoiReferenceIndex(
  references: ZoteroReferenceSummary[],
): Map<string, ZoteroReferenceSummary[]> {
  const index = new Map<string, ZoteroReferenceSummary[]>();

  const addRef = (rawDoi: string | null, ref: ZoteroReferenceSummary): void => {
    const norm = normalizeDoi(rawDoi);
    if (!norm) return;
    const list = index.get(norm);
    if (!list) {
      index.set(norm, [ref]);
    } else if (!list.some((r) => r.itemID === ref.itemID)) {
      list.push(ref);
    }
  };

  for (const ref of references) {
    addRef(ref.doi, ref);
    addRef(ref.extraDoi, ref);
  }

  return index;
}

/**
 * Checks whether a Zotero reference already has an intact (existing on disk) PDF
 * attachment with the exact same SHA-256 content hash.
 *
 * Important:
 *  - Broken attachments (`fileExists === false`) do NOT count as having the PDF attached.
 *  - Broken attachment records are never modified or deleted; the importer will attach
 *    a new PDF alongside them.
 */
export function evaluateReferencePdfState(
  ref: ZoteroReferenceSummary,
  pdfSha256: string,
): {
  hasSameWorkingPdf: boolean;
  hasBrokenAttachment: boolean;
  workingPdfCount: number;
} {
  let hasSameWorkingPdf = false;
  let hasBrokenAttachment = false;
  let workingPdfCount = 0;

  for (const att of ref.pdfAttachments) {
    if (!att.fileExists) {
      hasBrokenAttachment = true;
      continue;
    }
    workingPdfCount++;
    if (att.sha256 && att.sha256.toLowerCase() === pdfSha256.toLowerCase()) {
      hasSameWorkingPdf = true;
    }
  }

  return { hasSameWorkingPdf, hasBrokenAttachment, workingPdfCount };
}

/**
 * Matches a list of scanned local PDFs against existing Zotero references and
 * categorizes each PDF for review in the Scan & Review dialog.
 */
export function matchPdfsToReferences(
  scannedPdfs: ScannedPdf[],
  references: ZoteroReferenceSummary[],
): {
  records: MatchRecord[];
  counts: MatchSummaryCounts;
} {
  const doiIndex = buildDoiReferenceIndex(references);
  const records: MatchRecord[] = [];
  const counts: MatchSummaryCounts = {
    total: scannedPdfs.length,
    attachExisting: 0,
    alreadyAttached: 0,
    unmatchedWithDoi: 0,
    noDoi: 0,
    errors: 0,
    withBrokenAttachments: 0,
  };

  for (let i = 0; i < scannedPdfs.length; i++) {
    const pdf = scannedPdfs[i];
    const recordId = `pdf-${i}-${pdf.sha256.slice(0, 12) || i}`;

    if (pdf.error) {
      counts.errors++;
      records.push({
        id: recordId,
        category: "error",
        pdf,
        matchedReferences: [],
        targetReferences: [],
        alreadyAttachedReferences: [],
        hasBrokenAttachment: false,
        selected: false,
        reason: `Failed to read PDF: ${pdf.error}`,
      });
      continue;
    }

    const normDoi = normalizeDoi(pdf.extraction.doi);
    if (!normDoi) {
      counts.noDoi++;
      records.push({
        id: recordId,
        category: "no_doi",
        pdf,
        matchedReferences: [],
        targetReferences: [],
        alreadyAttachedReferences: [],
        hasBrokenAttachment: false,
        selected: false,
        reason: "No reliable DOI detected in metadata or front pages.",
      });
      continue;
    }

    const matchedRefs = doiIndex.get(normDoi) ?? [];
    if (matchedRefs.length === 0) {
      counts.unmatchedWithDoi++;
      records.push({
        id: recordId,
        category: "unmatched_with_doi",
        pdf,
        matchedReferences: [],
        targetReferences: [],
        alreadyAttachedReferences: [],
        hasBrokenAttachment: false,
        // Unmatched PDFs are unselected by default so the user explicitly chooses
        // which ones to import as new Zotero references.
        selected: false,
        reason: `DOI ${pdf.extraction.doi} was not found in the selected Zotero scope.`,
      });
      continue;
    }

    const targetReferences: ZoteroReferenceSummary[] = [];
    const alreadyAttachedReferences: ZoteroReferenceSummary[] = [];
    let hasBrokenAttachment = false;
    let hasDifferentExistingPdf = false;

    for (const ref of matchedRefs) {
      const state = evaluateReferencePdfState(ref, pdf.sha256);
      if (state.hasBrokenAttachment) {
        hasBrokenAttachment = true;
      }
      if (state.hasSameWorkingPdf) {
        alreadyAttachedReferences.push(ref);
      } else {
        if (state.workingPdfCount > 0) {
          hasDifferentExistingPdf = true;
        }
        targetReferences.push(ref);
      }
    }

    let category: MatchCategory;
    let selected: boolean;
    let reason: string;

    if (targetReferences.length > 0) {
      category = "attach_existing";
      counts.attachExisting++;
      if (hasBrokenAttachment) {
        counts.withBrokenAttachments++;
      }
      // Auto-select high/medium confidence matches; leave low-confidence (e.g. filename-only)
      // unchecked by default so users verify them first.
      selected = pdf.extraction.confidence !== "low";

      if (hasBrokenAttachment) {
        reason =
          "Matched reference has a missing-file attachment — will add a new PDF attachment without altering the broken record.";
      } else if (hasDifferentExistingPdf) {
        reason =
          "Matched reference has another PDF with different content — will add this PDF as an additional attachment.";
      } else {
        reason =
          targetReferences.length === 1
            ? "Matched existing reference without this PDF attached."
            : `Matched ${targetReferences.length} existing references missing this PDF.`;
      }
    } else {
      category = "already_attached";
      counts.alreadyAttached++;
      selected = false;
      reason = "Identical PDF (matching SHA-256 hash) is already attached and present on disk.";
    }

    records.push({
      id: recordId,
      category,
      pdf,
      matchedReferences: matchedRefs,
      targetReferences,
      alreadyAttachedReferences,
      hasBrokenAttachment,
      selected,
      reason,
    });
  }

  return { records, counts };
}
