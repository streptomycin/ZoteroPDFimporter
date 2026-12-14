# Changelog

All notable changes to **Zotero PDF Importer** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.4] - 2026-12-14

### Added
- Native Zotero 7, 8, 9, and 10 bootstrapped plugin (`manifest.json` v2 with `update_url` + `bootstrap.js` + Fluent `.ftl` localization), verified on **Zotero 10.0.10** (Gecko 140 ESR).
- Strictly read-only recursive local folder & subfolder PDF scanner powered by `IOUtils` / `PathUtils` with in-memory scan caching, cooperative cancellation, and per-file/worker timeouts (`10s` `PDFWorker`, `20s` per-PDF, `2.5s` / `512 KB` stream decompression bounds).
- Multi-stage, citation-safe DOI extraction pipeline:
  - Embedded XMP metadata (`prism:doi`, `crossmark:DOI`, `pdfx:doi`, `dc:identifier`)
  - PDF Info dictionary (`/DOI`, `/wps-journaldoi`, labeled `/Subject`/`/Keywords`)
  - Front-page text analysis via `Zotero.PDFWorker._enqueue` (`pdf.getFulltext` / `getFulltext`) with built-in `DecompressionStream` FlateDecode fallback, multilingual `References`/`Bibliography` section cutoff, and citation context filtering
  - Unambiguous single `/URI` link annotation check
  - Optional low-confidence filename fallback
- Case-insensitive DOI matching against both Zotero's `DOI` field and `DOI:` entries in the `Extra` field.
- Exact SHA-256 content deduplication with lazy hashing of existing Zotero PDF attachments.
- Non-destructive broken-attachment handling: references with missing-file attachments receive a new PDF attachment without modifying or removing broken attachment records.
- Interactive **Scan & Review** XHTML dialog rendered with pure DOM APIs (zero `innerHTML` for strict XML safety), featuring categorized tabs (`Attach to Existing`, `Unmatched (New Ref)`, `Already Attached`, `No DOI Found`, `Errors`), search filter, bulk selection, library/collection scope selector, and configurable **Stored Copy** vs. **Linked File** attachment modes (with Group Library linked-file safeguard).
- Selective creation of new Zotero references from unmatched PDFs via Zotero's built-in DOI search translator (`Zotero.Translate.Search`) and optional Zotero PDF metadata recognition (`Zotero.RecognizeDocument.autoRecognizeItems`) for no-DOI PDFs.
- Native Zotero Preferences pane (`Zotero.PreferencePanes.register`), optional date-stamped batch tagging, and CSV/JSON audit report export.
- Comprehensive Vitest unit test suite (31 tests), GitHub Actions CI workflow, MIT License, disclaimers of responsibility, and complete User, Architecture, and Development documentation.
