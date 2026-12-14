import type { DoiCandidate, DoiConfidence, DoiExtractionResult, DoiSource } from "../types";
import { extractDoiFromFilename, findDoisInText } from "./doi";
import { extractFallbackPdfPageTexts, extractPdfMetadataSignals } from "./pdf-metadata";

export interface DoiExtractionOptions {
  fileName: string;
  /** Optional page texts provided by Zotero.PDFWorker (1-indexed order: [page1, page2, ...]). */
  pageTexts?: string[];
  maxPages?: number;
  enableFilenameFallback?: boolean;
  /** When true, only inspect embedded XMP and PDF Info metadata (skip text, URI, and filename stages). */
  metadataOnly?: boolean;
  /** Optional set of normalized DOIs known to exist in the user's Zotero library for tie-breaking. */
  knownLibraryDois?: ReadonlySet<string>;
}

// Standalone bibliography/reference section headings across major languages.
const REFERENCE_HEADING_RE =
  /^\s*(?:\d+\.?\s+)?(?:references|bibliography|works\s+cited|literature\s+cited|cited\s+literature|notes\s+and\s+references|references\s+and\s+notes|r[ée]f[ée]rences|refer[êe]ncias|bibliograf[íi]a|literaturverzeichnis|quellenverzeichnis)\s*$/i;

// Indicators that a line belongs to a bibliographic citation rather than the article's own header.
const NUMBERED_CITATION_LINE_RE = /^\s*(?:\[\d{1,4}\]|\d{1,4}\.\s+[A-Z][a-z]+,?\s+[A-Z])/;
const CITATION_CONTEXT_RE =
  /\b(?:et\s+al\.?|cited\s+(?:in|by)|see\s+also|adapted\s+from|reprinted\s+from|reproduced\s+from|modified\s+from|in\s+press|pp\.\s*\d+|vol\.\s*\d+)\b/i;

// Indicators that a line represents the document's own publication header/footer DOI.
const HEADER_DOI_LABEL_RE =
  /\b(?:doi\s*:|https?:\/\/(?:dx\.)?doi\.org\/|article\s+doi|digital\s+object\s+identifier|cite\s+this\s+article|published\s+online|published\s*:|check\s+for\s+updates|open\s+access|received\s*:|accepted\s*:|copyright|©)/i;

/**
 * Truncates page text at the first standalone References / Bibliography section heading
 * so DOIs appearing in the reference list are never inspected.
 */
export function stripReferenceSection(pageText: string): {
  cleanedText: string;
  referenceSectionStarted: boolean;
} {
  const lines = pageText.split(/\r?\n/);
  const kept: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (REFERENCE_HEADING_RE.test(line)) {
      return {
        cleanedText: kept.join("\n"),
        referenceSectionStarted: true,
      };
    }
    kept.push(line);
  }

  return {
    cleanedText: pageText,
    referenceSectionStarted: false,
  };
}

/**
 * Scores DOI candidates extracted from the front pages of a PDF while strictly
 * avoiding DOIs inside references or inline citations.
 */
export function extractFrontPageDoiCandidates(
  pageTexts: string[],
  uriDois: ReadonlySet<string>,
  maxPages = 2,
): DoiCandidate[] {
  const bestByNormalized = new Map<string, DoiCandidate>();
  const pagesToInspect = pageTexts.slice(0, Math.max(1, maxPages));

  for (let pageIdx = 0; pageIdx < pagesToInspect.length; pageIdx++) {
    const rawPage = pagesToInspect[pageIdx];
    if (!rawPage || !rawPage.trim()) continue;

    const { cleanedText, referenceSectionStarted } = stripReferenceSection(rawPage);
    const lines = cleanedText.split(/\r?\n/);
    const totalLines = Math.max(lines.length, 1);

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const line = lines[lineIdx];
      if (!line.includes("10.")) continue;

      const matches = findDoisInText(line);
      if (matches.length === 0) continue;

      // Context window: current line + immediate neighbors for citation vs header clues
      const prevLine = lineIdx > 0 ? lines[lineIdx - 1] : "";
      const nextLine = lineIdx + 1 < lines.length ? lines[lineIdx + 1] : "";
      const localContext = `${prevLine} ${line} ${nextLine}`;

      const isNumberedRef = NUMBERED_CITATION_LINE_RE.test(line) || NUMBERED_CITATION_LINE_RE.test(prevLine);
      const hasCitationPhrase = CITATION_CONTEXT_RE.test(line);
      const hasMultipleDoisOnLine = new Set(matches.map((m) => m.normalized)).size > 1;
      const isExplicitlyLabeled = HEADER_DOI_LABEL_RE.test(line);

      // Relative vertical position on the page (0.0 = top, 1.0 = bottom).
      // On page 1, also treat the top 4 lines as header zone even on short pages.
      const relPos = lineIdx / totalLines;
      const isPage1 = pageIdx === 0;
      const isHeaderOrFooter = (isPage1 && lineIdx <= 3) || relPos <= 0.32 || relPos >= 0.84;

      // Reject clear citation lines outright unless it's an unmistakable page-1 header DOI
      if (isNumberedRef) {
        continue;
      }
      if (hasCitationPhrase && !(isPage1 && isHeaderOrFooter && isExplicitlyLabeled)) {
        continue;
      }

      for (const m of matches) {
        let score = isPage1 ? 68 : 48;
        const reasons: string[] = [];
        let source: DoiSource = isPage1 && isHeaderOrFooter ? "page1-header" : "front-text";

        if (isPage1 && isHeaderOrFooter) {
          score += 18;
          reasons.push(relPos <= 0.32 ? "page 1 header zone" : "page 1 footer zone");
        } else if (isPage1) {
          reasons.push("page 1 body");
        } else {
          reasons.push(`page ${pageIdx + 1}`);
        }

        if (m.hasExplicitPrefix || isExplicitlyLabeled) {
          score += 10;
          reasons.push("explicit DOI label");
        }

        // Check if preceding/following line mentions "Cite this article" or copyright
        if (/cite\s+this|published\s+online|©|copyright/i.test(localContext)) {
          score += 6;
          reasons.push("article citation/copyright block");
        }

        // Reinforce if this exact DOI also appears as a clickable PDF hyperlink annotation
        if (uriDois.has(m.normalized)) {
          score += 8;
          reasons.push("matches PDF link annotation");
        }

        // Penalize lines containing multiple distinct DOIs (often related-article lists or citations)
        if (hasMultipleDoisOnLine) {
          score -= 28;
          reasons.push("multiple DOIs on same line (penalized)");
        }

        // Penalize inline parenthetical DOIs in body text, e.g. "(see 10.1000/abc)"
        const charBefore = line[Math.max(0, m.index - 1)] ?? "";
        if (charBefore === "(" && !isHeaderOrFooter && !isExplicitlyLabeled) {
          score -= 22;
          reasons.push("parenthetical body mention (penalized)");
        }

        // Skip candidates whose score dropped below safety threshold
        if (score < 40) {
          continue;
        }

        const confidence: DoiConfidence =
          score >= 82 ? "high" : score >= 62 ? "medium" : "low";

        const existing = bestByNormalized.get(m.normalized);
        if (!existing || score > existing.score) {
          bestByNormalized.set(m.normalized, {
            doi: m.doi,
            raw: m.raw,
            source,
            confidence,
            score,
            reason: reasons.join(", "),
            page: pageIdx + 1,
          });
        }
      }
    }

    // Once a references section starts, stop inspecting all subsequent pages!
    if (referenceSectionStarted) {
      break;
    }
  }

  return Array.from(bestByNormalized.values()).sort((a, b) => b.score - a.score);
}

/**
 * Multi-stage, citation-safe DOI extraction pipeline for a PDF file.
 *
 * Extraction priority:
 *  1. Embedded XMP Metadata (`prism:doi`, `crossmark:DOI`, `pdfx:doi`, `dc:identifier`)
 *  2. PDF Info Dictionary (`/DOI`, `/wps-journaldoi`, labeled `/Subject`/`/Keywords`)
 *  3. Front-page (pages 1-2) text analysis with reference-section cutoff & citation filtering
 *  4. Early PDF `/URI` link annotation (only when a single unambiguous DOI URI is present)
 *  5. Optional filename fallback (lowest confidence, clearly flagged for user review)
 */
export async function extractDoiFromPdf(
  pdfBytes: Uint8Array,
  options: DoiExtractionOptions,
): Promise<DoiExtractionResult> {
  const maxPages = options.maxPages ?? 2;
  const enableFilenameFallback = options.enableFilenameFallback ?? true;
  const warnings: string[] = [];
  const allCandidates: DoiCandidate[] = [];

  // Stage 1 & 2: Embedded PDF metadata (XMP + Info dictionary + early /URI links)
  const signals = extractPdfMetadataSignals(pdfBytes);

  if (signals.isEncryptedHint) {
    warnings.push("PDF appears to have encryption metadata; text extraction may be limited.");
  }

  for (const xmp of signals.xmpDois) {
    const isDedicated = xmp.field === "prism:doi" || xmp.field === "crossmark:DOI" || xmp.field === "pdfx:doi";
    allCandidates.push({
      doi: xmp.doi,
      raw: xmp.raw,
      source: "xmp",
      confidence: "high",
      score: isDedicated ? 100 : 96,
      reason: `XMP metadata (${xmp.field})`,
    });
  }

  for (const info of signals.infoDois) {
    const isDedicated = info.field.toLowerCase().includes("doi");
    allCandidates.push({
      doi: info.doi,
      raw: info.raw,
      source: "pdf-info",
      confidence: "high",
      score: isDedicated ? 95 : 86,
      reason: `PDF Info dictionary (${info.field})`,
    });
  }

  // If XMP or dedicated Info dictionary found a single unambiguous high-confidence DOI,
  // or if caller requested metadataOnly, return immediately without page-text extraction.
  const topMetadata = deduplicateAndRank(allCandidates, options.knownLibraryDois);
  if (options.metadataOnly) {
    if (topMetadata.length === 0) {
      return {
        doi: null,
        source: "none",
        confidence: "none",
        candidates: [],
        warnings,
      };
    }
    const bestMeta = topMetadata[0];
    return {
      doi: bestMeta.doi,
      source: bestMeta.source,
      confidence: bestMeta.confidence,
      candidates: topMetadata,
      warnings,
    };
  }

  if (topMetadata.length === 1 && topMetadata[0].score >= 95) {
    return {
      doi: topMetadata[0].doi,
      source: topMetadata[0].source,
      confidence: topMetadata[0].confidence,
      candidates: topMetadata,
      warnings,
    };
  }

  // Stage 3: Front-page text analysis (use Zotero PDFWorker text when provided, else fallback parser)
  let pageTexts = options.pageTexts;
  if (pageTexts === undefined) {
    pageTexts = await extractFallbackPdfPageTexts(pdfBytes, maxPages);
  }

  const uriDoiSet = new Set(signals.uriDois.map((u) => u.doi.toLowerCase()));
  const textCandidates = extractFrontPageDoiCandidates(pageTexts, uriDoiSet, maxPages);
  allCandidates.push(...textCandidates);

  // Stage 4: Early PDF `/URI` link annotation fallback — ONLY if there is a single
  // unambiguous DOI URI in the front of the PDF (multiple URIs often indicate reference links).
  if (signals.uriDois.length === 1) {
    const onlyUri = signals.uriDois[0];
    allCandidates.push({
      doi: onlyUri.doi,
      raw: onlyUri.raw,
      source: "page1-link",
      confidence: "medium",
      score: 72,
      reason: "Single DOI hyperlink annotation in PDF front matter",
    });
  } else if (signals.uriDois.length > 1 && textCandidates.length === 0 && topMetadata.length === 0) {
    warnings.push(
      `Skipped ${signals.uriDois.length} ambiguous DOI hyperlink annotations to avoid selecting a cited reference.`,
    );
  }

  // Stage 5: Optional filename fallback (lowest priority)
  if (enableFilenameFallback) {
    const filenameDoi = extractDoiFromFilename(options.fileName);
    if (filenameDoi) {
      allCandidates.push({
        doi: filenameDoi,
        raw: options.fileName,
        source: "filename",
        confidence: "low",
        score: 45,
        reason: "Extracted from PDF filename",
      });
    }
  }

  const ranked = deduplicateAndRank(allCandidates, options.knownLibraryDois);
  if (ranked.length === 0) {
    return {
      doi: null,
      source: "none",
      confidence: "none",
      candidates: [],
      warnings,
    };
  }

  const best = ranked[0];
  let finalConfidence = best.confidence;

  // If a second distinct candidate is very close in score, flag it clearly for user review
  if (ranked.length > 1 && best.score - ranked[1].score <= 8) {
    warnings.push(
      `Multiple candidate DOIs found (${best.doi} vs ${ranked[1].doi}); selected highest-ranked candidate (${best.reason}). Please verify.`,
    );
    if (finalConfidence === "high") {
      finalConfidence = "medium";
    }
  }

  return {
    doi: best.doi,
    source: best.source,
    confidence: finalConfidence,
    candidates: ranked,
    warnings,
  };
}

/**
 * Deduplicates candidates by normalized DOI, combining corroborating evidence and
 * optionally applying a mild tie-breaking boost when a candidate matches an existing
 * Zotero library DOI (only among already-viable candidates, never rescuing rejected citations).
 */
function deduplicateAndRank(
  candidates: DoiCandidate[],
  knownLibraryDois?: ReadonlySet<string>,
): DoiCandidate[] {
  const byNorm = new Map<string, DoiCandidate>();

  for (const cand of candidates) {
    const norm = cand.doi.toLowerCase();
    const existing = byNorm.get(norm);
    if (!existing) {
      byNorm.set(norm, { ...cand });
    } else {
      // Corroborated across multiple sources (e.g., XMP + page-1 header)
      const winner = cand.score > existing.score ? { ...cand } : { ...existing };
      const other = cand.score > existing.score ? existing : cand;
      winner.score = Math.min(100, winner.score + 5);
      winner.reason = `${winner.reason}; corroborated by ${other.reason}`;
      if (winner.score >= 82) winner.confidence = "high";
      byNorm.set(norm, winner);
    }
  }

  const list = Array.from(byNorm.values());

  // Gentle tie-breaker (+4) if a candidate exists in the target Zotero library
  if (knownLibraryDois && knownLibraryDois.size > 0) {
    for (const item of list) {
      if (knownLibraryDois.has(item.doi.toLowerCase())) {
        item.score += 4;
        item.reason = `${item.reason}; matches Zotero library DOI`;
      }
    }
  }

  return list.sort((a, b) => b.score - a.score);
}
