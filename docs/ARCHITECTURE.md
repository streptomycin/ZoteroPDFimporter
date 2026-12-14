# Architecture & Technical Design

This document describes the internal architecture of **Zotero PDF Importer**, its separation between pure domain logic and Zotero runtime adapters, and the design choices behind citation-safe DOI extraction and deduplication.

---

## High-Level Architecture

The codebase is intentionally split into three decoupled layers:

```text
┌─────────────────────────────────────────────────────────────────────────┐
│  UI Layer (addon/content/*  +  src/ui/*)                                │
│  - dialog.xhtml / dialog.css / dialog-controller.ts (Scan & Review UI)  │
│  - preferences.xhtml / preferences-controller.ts (Zotero Settings Pane) │
└─────────────────────────────────┬───────────────────────────────────────┘
                                  │ typed DialogBridge (window.arguments[0])
┌─────────────────────────────────▼───────────────────────────────────────┐
│  Zotero Runtime Layer (src/zotero/*  +  src/index.ts  +  bootstrap.js)  │
│  - scanner.ts:    IOUtils recursive walk + scan cache + PDFWorker hook  │
│  - library.ts:    Zotero library/collection DOI index + lazy SHA-256    │
│  - importer.ts:   importFromFile / linkFromFile / Translate.Search      │
│  - menu.ts:       Zotero.MenuManager + Zotero 7.0 DOM fallback          │
│  - filepicker.ts: filePicker.mjs + nsIFilePicker fallback               │
└─────────────────────────────────┬───────────────────────────────────────┘
                                  │ pure functions (zero Zotero globals)
┌─────────────────────────────────▼───────────────────────────────────────┐
│  Core Domain Layer (src/core/*) — 100% Unit-Tested in Node / Vitest     │
│  - doi.ts:           RFC/CrossRef syntax cleaning, Extra & filename DOI │
│  - pdf-metadata.ts:  XMP XML, Info dict, /URI links, FlateDecode parser │
│  - doi-extractor.ts: 5-stage citation-safe DOI ranking pipeline         │
│  - matcher.ts:       DOI index matching & SHA-256 deduplication rules   │
│  - hash.ts:          Web Crypto SHA-256 hex digest                      │
│  - report.ts:        RFC-4180 CSV & JSON audit report serializers       │
└─────────────────────────────────────────────────────────────────────────┘
```

Keeping all extraction, citation filtering, matching, and reporting logic inside `src/core/` with zero dependency on Zotero globals allows rapid, deterministic automated testing via Vitest without launching a full Zotero instance.

---

## Citation-Safe DOI Extraction Pipeline

Extracting a document's own DOI while rejecting DOIs belonging to cited works is the core algorithmic challenge. The extractor (`src/core/doi-extractor.ts`) executes a 5-stage priority pipeline:

### Stage 1: Embedded XMP Metadata (`score: 96–100`, `confidence: high`)
Scans the raw PDF byte buffer for `<x:xmpmeta>` / `<rdf:RDF>` packets and extracts dedicated publisher DOI fields:
- `prism:doi`, `crossmark:DOI`, `pdfx:doi` (score `100`)
- `dc:identifier`, `xmp:Identifier`, `prism:url` containing valid DOIs (score `96`)

Because publishers embed only the document's own identifier in XMP metadata, an unambiguous Stage 1 match short-circuits immediately in `< 1–5 ms` without needing full PDF rendering.

### Stage 2: PDF Info Dictionary (`score: 86–95`, `confidence: high`)
Parses `/DOI`, `/doi`, `/wps-journaldoi`, `/Subject`, and `/Keywords` dictionary entries, decoding both escaped PDF literal strings `(...)` and UTF-16BE hex strings `<FEFF...>`. For `/Subject` and `/Keywords`, an explicit `doi:` / `doi.org/` prefix (or standalone DOI) is required.

### Stage 3: Front-Page Text Analysis (`score: 40–96`)
When embedded metadata is absent or ambiguous, the plugin inspects only the first `maxPages` pages (default: `2`):
- **Primary text provider:** Zotero's internal `Zotero.PDFWorker` (`pdf.js`), queued via `_enqueue(...)` with dynamic action detection (`pdf.getFulltext` vs. `getFulltext`) on a cloned `ArrayBuffer` (enforcing a `10s` worker timeout and accepting empty text cleanly on scanned PDFs).
- **Automatic fallback provider:** Pure-JS PDF content-stream parser (`extractFallbackPdfPageTexts`) using standard Web `DecompressionStream("deflate")` (bounded to `512 KB` compressed / `2 MB` decompressed / `2.5s` per stream) to handle `/FlateDecode` streams and `Tj`/`TJ` text operators if `PDFWorker` is unavailable or times out.
- **Fast metadata-only pre-check & per-PDF guard:** An initial `metadataOnly` pass inspects XMP and Info dictionaries without decompressing streams, and each file analysis is bounded by a `20s` safety timeout so pathological PDFs never stall a scan.

Citation-avoidance safeguards applied to every inspected page:
1. **Reference Section Cutoff:** Detects standalone bibliography headings (`References`, `Bibliography`, `Works Cited`, `Literature Cited`, `Références`, `Referências`, `Bibliografía`, `Literaturverzeichnis`, etc.) and truncates all subsequent text and pages.
2. **Citation Pattern Rejection:** Drops DOIs on numbered bibliography lines (`[1] ...`, `1. Author, A. ...`) or lines containing citation indicators (`et al.`, `cited in`, `see also`, `adapted from`, `pp. 123`, `vol. 4`).
3. **Multi-DOI Line Penalty:** Strongly penalizes lines containing two or more distinct DOIs (common in reference lists and "Related Articles" sidebars).
4. **Header/Footer & Label Boost:** Rewards DOIs located in the page-1 header block (top 4 lines or top 32% of page 1) or footer zone (bottom 16%), adjacent to explicit labels (`DOI:`, `https://doi.org/`, `Cite this article`, `Published online`, `©`), or corroborated by a PDF `/URI` hyperlink annotation.
5. **Ambiguity Warning:** If two distinct candidates remain within 8 score points, confidence is downgraded to `medium` and a warning is surfaced in the review dialog.

### Stage 4: Early `/URI` Link Annotation (`score: 72`, `confidence: medium`)
Only accepted if **exactly one** distinct `doi.org` hyperlink annotation exists in the front of the PDF. Multiple DOI links without text confirmation are skipped with a warning so cited hyperlinks are never selected.

### Stage 5: Optional Filename Fallback (`score: 45`, `confidence: low`)
If enabled in preferences, checks patterns such as `10.1038_s41586-020-2649-2.pdf` or URL-encoded `%2F`. Marked `low` confidence and left **unchecked by default** in the Scan & Review dialog.

---

## Performance & Deduplication Design

### Lazy Existing-Attachment Hashing
Computing SHA-256 over every PDF in a 5,000-item Zotero library on every scan would be slow. Instead:
1. `loadReferencesInScope()` reads only lightweight `DOI` and `Extra` field strings from Zotero items in memory (typically `< 100 ms`).
2. Local folder PDFs are hashed and parsed in bounded parallel workers (default concurrency: `4`) with an in-memory cache keyed by `(filePath, sizeBytes, mtimeMs)`.
3. `hydrateAttachmentsForDois()` inspects and hashes existing Zotero PDF attachments **only for the subset of references whose DOI matched a scanned PDF**.

### Exact Binary Deduplication + Non-Destructive Broken-Attachment Handling
For each matched reference:
- Existing child PDF attachments with `fileExists === false` are flagged (`hasBrokenAttachment = true`) and **ignored for deduplication** (never modified or deleted).
- Intact child PDF attachments (`fileExists === true`) are compared by exact **SHA-256 digest**.
- Only when **all** matched references already possess an intact attachment with the identical SHA-256 digest is the PDF categorized as `already_attached`.

---

## Zotero 7 / 8 / 9 / 10 Compatibility Strategy

Zotero has adopted a rapid major-release cadence (Firefox ESR platform updates + `strict_max_version` enforcement). To maximize resilience across Zotero 7, 8, 9, and 10+ (verified on **Zotero 10.0.10** / Gecko 140 ESR):

- **Zero deprecated APIs:** Uses `IOUtils` and `PathUtils` (never `OS.File`), WebExtension `manifest.json` v2 (with `applications.zotero.id`, `update_url`, and `strict_max_version`) + `bootstrap.js` (never XUL overlays or `install.rdf`), Fluent `.ftl` localization (never `.dtd`), and Web Crypto `crypto.subtle.digest`.
- **Bootstrap & Strict XHTML Safety:**
  - `bootstrap.js` loads `index.js` directly into the plugin's isolated bootstrap sandbox global and calls `aomStartup.registerChrome(manifestURI, [["content", "zotero-pdf-importer", "content/"]])` with a relative `"content/"` path while letting Zotero's built-in `registerLocales` handle `locale/`.
  - `dialog-controller.ts` renders all UI rows via pure DOM APIs (`document.createElement` + `replaceChildren`, zero `innerHTML`) for strict XML (`application/xhtml+xml`) safety and unwraps `wrappedJSObject` cleanly across window compartments.
- **Feature detection with graceful fallbacks:**
  - `Zotero.MenuManager.registerMenu` → falls back to `#menu_ToolsPopup` DOM injection on early Zotero 7.0 builds.
  - `ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs")` → falls back to `nsIFilePicker`.
  - `Zotero.PDFWorker._query` → falls back to built-in `DecompressionStream` content-stream parser.
- **No external runtime dependencies:** All bundled scripts (`index.js`, `dialog.js`, `preferences.js`) are self-contained ESM/IIFE bundles produced by `esbuild`.
