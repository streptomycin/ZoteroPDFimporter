# Zotero PDF Importer

A native plugin for **Zotero 7, 8, 9, and 10** that scans a local folder (and optionally all subfolders) for PDF files, identifies each article by its own DOI while avoiding cited DOIs, attaches missing PDFs to existing Zotero references without creating exact duplicates, and lists unmatched PDFs so you can selectively import them as new Zotero references.

Built for researchers and teams who manage PDFs locally and need a reliable, auditable way to recover from missing Zotero attachments or bulk-attach newly obtained PDFs.

---

## Key Features

- **Recursive Local Folder Scanning (Strictly Read-Only):** Walks a selected folder and its subfolders asynchronously using Zotero's modern `IOUtils` API. Your original PDFs on disk are **never modified, moved, renamed, or deleted**.
- **Citation-Safe Multi-Stage DOI Extraction:**
  1. Embedded **XMP Metadata** (`prism:doi`, `crossmark:DOI`, `pdfx:doi`, `dc:identifier`)
  2. **PDF Info Dictionary** (`/DOI`, `/wps-journaldoi`, labeled `/Subject`/`/Keywords`)
  3. **Front-Page Text Analysis** (pages 1–2 by default) that strips `References` / `Bibliography` sections (multilingual) and filters out numbered citations, `et al.` / `cited in` contexts, and multi-DOI lines
  4. **Unambiguous Page-1 Hyperlink Annotations** (`/URI` pointing to `doi.org`)
  5. **Optional Filename Fallback** (marked as low confidence and unchecked by default so you can review before importing)
- **Smart Deduplication & Lost-PDF Recovery:**
  - Matches DOIs case-insensitively against both Zotero's `DOI` field and `DOI:` lines in the `Extra` field.
  - Compares candidate PDFs against existing intact Zotero PDF attachments using **SHA-256 content hashes** so identical files are skipped automatically.
  - If an existing reference has a **broken/missing-file attachment** (`fileExists === false`), the plugin recognizes that the PDF is missing and **adds a new PDF attachment without modifying or deleting the broken attachment record**.
- **Interactive Scan & Review Preview:** Nothing is written to your Zotero library until you review the categorized results (`Attach to Existing`, `Unmatched (New Ref)`, `Already Attached`, `No DOI Found`, `Errors`) and click **Import Selected**.
- **Flexible Scope & Attachment Mode:**
  - Defaults to your currently selected Zotero library, with a dropdown to switch to **My Library**, any **Group Library**, or any specific **Collection**.
  - Configurable attachment mode (**Stored Copy** by default for Sync & Group Libraries, or **Linked File** for local My Library workflows).
- **Batch Tagging & Exportable Audit Reports:** Optionally applies a date-stamped tag (e.g., `pdf-importer:2026-12-14`) to every updated or newly created item, and lets you export a complete **CSV** or **JSON** audit log after each import run.

---

## Compatibility

| Zotero Version | Supported | Notes |
| :--- | :---: | :--- |
| **Zotero 10.x** | Yes | Verified against Zotero 10.0.10 (`strict_max_version: "10.*"`) |
| **Zotero 9.x** | Yes | Full support (`strict_min_version: "7.0"`, Gecko 140 ESR) |
| **Zotero 8.x** | Yes | Full support (`Zotero.MenuManager`, `IOUtils`, `filePicker.mjs`) |
| **Zotero 7.x** | Yes | Full support (includes Tools menu DOM fallback for early 7.0 builds) |
| **Zotero 6.x and older** | No | Requires Zotero 7+ bootstrapped WebExtension architecture |

---

## Quick Start

### 1. Build or Download the `.xpi` Package

To build the `.xpi` locally (requires Node.js 18+):

```bash
npm install
npm run verify
```

This runs TypeScript type checking, executes the Vitest unit test suite, and generates the installable plugin archive at:

```text
build/zotero-pdf-importer-1.0.4.xpi
```

### 2. Install in Zotero

1. Open **Zotero**.
2. Go to **Tools → Plugins** (or **Tools → Add-ons**).
3. Click the gear icon (⚙) in the top-right corner and choose **Install Plugin From File…** (or drag and drop the `.xpi` file onto the Plugins window).
4. Select `build/zotero-pdf-importer-1.0.4.xpi`.

### 3. Run Your First Scan

1. **Back up your Zotero data directory first** (see the [User Guide](docs/USER_GUIDE.md#before-you-start-back-up-zotero)).
2. Click **Tools → Import PDFs by DOI…**.
3. Click **Browse…** to select the folder containing your PDFs.
4. Confirm the **Target Scope** (library or collection) and **Attachment Mode** (`Stored Copy` or `Linked File`).
5. Click **Scan Folder** to run a read-only preview.
6. Review the tabs:
   - **Attach to Existing:** Pre-selects high/medium-confidence matches that do not already have the exact same PDF attached.
   - **Unmatched (New Ref):** Lists PDFs with a valid DOI not found in your selected scope. Check any you want to import as new references via Zotero's DOI metadata lookup.
   - **No DOI Found:** Lists PDFs where no reliable DOI was found (e.g., scans, chapters, preprints). Optionally check items to import them via Zotero's built-in PDF metadata recognition.
7. Click **Import Selected**, then optionally click **Export CSV Log** or **Export JSON Log** to save a permanent audit record.

---

## Documentation

- **[User Guide](docs/USER_GUIDE.md)** — Installation, library backups, walkthrough of every tab, preferences, batch rollback via tags, and troubleshooting.
- **[Architecture & Design](docs/ARCHITECTURE.md)** — How the citation-safe DOI extractor, SHA-256 deduplication, and Zotero 7–10 runtime adapters work under the hood.
- **[Development Guide](docs/DEVELOPMENT.md)** — Setting up a Zotero dev profile, running tests, packaging `.xpi` builds, and updating compatibility for future Zotero versions.
- **[Contributing](CONTRIBUTING.md)** — Guidelines for issues, pull requests, and coding standards.
- **[Changelog](CHANGELOG.md)** — Version history.

---

## Disclaimer of Responsibility

> **IMPORTANT — PLEASE READ CAREFULLY BEFORE USING THIS PLUGIN**
>
> 1. **No Warranty:** This software is provided **"AS IS"**, without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose, accuracy of DOI identification, or non-infringement.
> 2. **User Responsibility & Backups:** Although this plugin is designed with conservative safeguards (read-only access to your source PDF folder, preview before import, SHA-256 deduplication, and non-destructive handling of existing Zotero attachments), **you are solely responsible for maintaining up-to-date backups of your Zotero database (`zotero.sqlite`), Zotero storage directory, and local PDF files** before running any bulk scan or import.
> 3. **Limitation of Liability:** In no event shall the authors, maintainers, or copyright holders be liable for any claim, damages, data loss, library corruption, duplicate items, misattributed attachments, sync conflicts, or other liability, whether in an action of contract, tort, or otherwise, arising from, out of, or in connection with the software or the use or other dealings in the software.
> 4. **Independent Project:** Zotero PDF Importer is an independent, community-developed open-source plugin and is **not** affiliated with, endorsed by, or officially supported by the Corporation for Digital Scholarship or the Zotero project.
> 5. **Automated Matching Verification:** Automated DOI extraction from heterogeneous academic PDFs can occasionally encounter edge cases (e.g., cover pages, errata, dual preprint/published DOIs, or malformed publisher metadata). Always review the Scan & Review preview—especially items marked with `medium` or `low` confidence or warnings—before clicking **Import Selected**.

---

## License

Released under the **[MIT License](LICENSE)**. You are free to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of this software, subject to the license conditions and disclaimer above.
