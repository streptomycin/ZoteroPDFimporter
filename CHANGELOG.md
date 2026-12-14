# Changelog

All notable changes to **Zotero PDF Importer** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.4] - 2026-12-14

### Fixed
- Replaced all `innerHTML` assignments in `src/ui/dialog-controller.ts` with pure DOM element construction (`document.createElement` + `replaceChildren`), eliminating strict XHTML `NS_ERROR_DOM_SYNTAX_ERR` (`"An invalid or illegal string was specified"`) when rendering scan results.

## [1.0.3] - 2026-12-14

### Fixed
- Fixed scan hang on scanned/non-XMP PDFs caused by sending an unrecognized fallback `"getFulltext"` action to Zotero 10's `PDFWorker` whenever `"pdf.getFulltext"` returned empty text, and by bypassing `Zotero.PDFWorker._enqueue`.
- Added `metadataOnly` mode to `extractDoiFromPdf` to avoid redundant stream decompression during the fast metadata pre-check.
- Added bounded stream sizes and timeouts to `inflateBytes`, `Zotero.PDFWorker` queries (`10s`), and per-PDF analysis (`20s`) so a pathological PDF can never stall a folder scan.

## [1.0.2] - 2026-12-14

### Fixed
- Fixed `aomStartup.registerChrome` in `addon/bootstrap.js` to pass the relative `"content/"` path rather than an absolute `jar:` URI so `chrome://zotero-pdf-importer/content/dialog.xhtml` resolves properly instead of opening a blank window.
- Hardened `addon/content/dialog.xhtml` for Gecko 140 chrome windows (strict XHTML without HTML5 doctype, relative asset URLs, end-of-body script placement) and added `chrome://` → `rootURI` fallback plus cross-compartment `wrappedJSObject` bridge resolution and visible initialization error reporting.

## [1.0.1] - 2026-12-14

### Fixed
- Fixed `bootstrap.js` `Services.scriptloader.loadSubScript` target scope so `globalThis.ZoteroPDFImporter.startup()` executes cleanly on load, enabling the **Tools → Import PDFs by DOI…** menu item and **Settings → Zotero PDF Importer** pane.
- Added `applications.zotero.update_url` in `addon/manifest.json` and `updates.json` required by Zotero 9+ manifest validation.

### Changed
- Bumped `strict_max_version` to `"10.*"` for Zotero 10 (`10.0.10`) compatibility.

## [1.0.0] - 2026-12-14

### Added
- Native Zotero 7, 8, and 9 bootstrapped plugin (`manifest.json` v2 + `bootstrap.js` + Fluent `.ftl` localization).
- Strictly read-only recursive local folder & subfolder PDF scanner powered by `IOUtils` / `PathUtils` with in-memory scan caching and cooperative cancellation.
- Multi-stage, citation-safe DOI extraction pipeline:
  - Embedded XMP metadata (`prism:doi`, `crossmark:DOI`, `pdfx:doi`, `dc:identifier`)
  - PDF Info dictionary (`/DOI`, `/wps-journaldoi`, labeled `/Subject`/`/Keywords`)
  - Front-page text analysis via `Zotero.PDFWorker` with built-in `DecompressionStream` FlateDecode fallback, multilingual `References`/`Bibliography` section cutoff, and citation context filtering
  - Unambiguous single `/URI` link annotation check
  - Optional low-confidence filename fallback
- Case-insensitive DOI matching against both Zotero's `DOI` field and `DOI:` entries in the `Extra` field.
- Exact SHA-256 content deduplication with lazy hashing of existing Zotero PDF attachments.
- Non-destructive broken-attachment detection: references with missing-file attachments receive a new PDF attachment without modifying or removing broken attachment records.
- Interactive **Scan & Review** dialog with categorized tabs (`Attach to Existing`, `Unmatched (New Ref)`, `Already Attached`, `No DOI Found`, `Errors`), search filter, bulk selection, library/collection scope selector, and configurable **Stored Copy** vs. **Linked File** attachment modes (with Group Library linked-file safeguard).
- Selective creation of new Zotero references from unmatched PDFs via Zotero's built-in DOI search translator (`Zotero.Translate.Search`) and optional Zotero PDF metadata recognition (`Zotero.RecognizeDocument.autoRecognizeItems`) for no-DOI PDFs.
- Native Zotero Preferences pane (`Zotero.PreferencePanes.register`), optional date-stamped batch tagging, and CSV/JSON audit report export.
- Comprehensive Vitest unit test suite (29 tests), GitHub Actions CI workflow, MIT License, disclaimers of responsibility, and complete User, Architecture, and Development documentation.
