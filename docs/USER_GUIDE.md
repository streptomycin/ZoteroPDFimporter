# User Guide

This guide explains how to install, configure, and safely use **Zotero PDF Importer** for individual research libraries and shared team workflows.

---

## Table of Contents

1. [Before You Start: Back Up Zotero](#before-you-start-back-up-zotero)
2. [Installation](#installation)
3. [Using the Scan & Review Window](#using-the-scan--review-window)
4. [Understanding the Result Tabs](#understanding-the-result-tabs)
5. [DOI Extraction Sources & Confidence Badges](#doi-extraction-sources--confidence-badges)
6. [Attachment Modes: Stored Copy vs. Linked File](#attachment-modes-stored-copy-vs-linked-file)
7. [How "Lost" (Broken) Attachments Are Handled](#how-lost-broken-attachments-are-handled)
8. [Batch Tags & Exporting Audit Reports](#batch-tags--exporting-audit-reports)
9. [Preferences](#preferences)
10. [Frequently Asked Questions & Troubleshooting](#frequently-asked-questions--troubleshooting)
11. [Disclaimer of Responsibility](#disclaimer-of-responsibility)

---

## Before You Start: Back Up Zotero

Before running any bulk import on an important library, always make a quick backup:

1. Quit Zotero completely.
2. Locate your **Zotero Data Directory** (you can find its path in Zotero under **Settings → Advanced → Files and Folders → Show Data Directory**).
   - **macOS:** Usually `~/Zotero`
   - **Windows:** Usually `C:\Users\<YourName>\Zotero`
   - **Linux:** Usually `~/Zotero`
3. Copy the entire `Zotero` folder (or at minimum `zotero.sqlite` and `storage/`) to a safe backup location.
4. Reopen Zotero.

---

## Installation

1. Obtain the latest `zotero-pdf-importer-<version>.xpi` file (from your team's release folder or built via `npm run build`).
2. In Zotero (version 7, 8, 9, or 10), open **Tools → Plugins**.
3. Click the gear icon (⚙) in the top right and select **Install Plugin From File…**.
4. Choose the `.xpi` file. The plugin activates immediately—no Zotero restart is required.
5. Verify installation by checking that **Tools → Import PDFs by DOI…** appears in the menu bar and **Zotero PDF Importer** appears in **Zotero Settings**.

---

## Using the Scan & Review Window

Open the plugin via **Tools → Import PDFs by DOI…**.

1. **PDF Folder:** Click **Browse…** to select the directory containing your PDFs. Check **Include subfolders** to scan nested directories recursively.
   - *Safety guarantee:* The scanned folder is strictly **read-only**. The plugin never modifies, moves, renames, or deletes any original PDFs in that folder.
2. **Target Scope:** Defaults to your currently selected Zotero library. Use the dropdown to target:
   - **My Library**
   - Any editable **Group Library** (`[Group]`)
   - Any specific **Collection** (indented under its parent library)
   - *Note:* When targeting a Collection, matching checks references inside that Collection, and newly created references are automatically added to that Collection.
3. **Attachment Mode:** Choose between **Stored Copy (Recommended)** and **Linked File (My Library only)**.
4. **Tag batch:** When checked, every Zotero item that receives a new PDF or is newly created is tagged with a date-stamped tag (default: `pdf-importer:YYYY-MM-DD`) for easy review.
5. Click **Scan Folder**. You can click **Cancel** at any time during a large scan.
6. Inspect the results across the tabs, adjust checkboxes as desired, and click **Import Selected**.

---

## Understanding the Result Tabs

| Tab | What It Contains | Default Checkbox State | Action When Imported |
| :--- | :--- | :--- | :--- |
| **Attach to Existing** | PDFs whose DOI matches ≥1 existing reference in the selected scope that does **not** already have an intact copy of this exact PDF (by SHA-256 hash). | Checked for `high` and `medium` confidence; unchecked for `low` confidence (e.g., filename-only). | Adds the PDF as a new child attachment to the matched reference(s). |
| **Unmatched (New Ref)** | PDFs with a valid extracted DOI that did **not** match any reference in the selected scope. | Unchecked (opt-in). | Queries Zotero's built-in DOI search translator to create a complete new reference and attaches the PDF. Falls back to standalone import + Zotero PDF recognition if DOI lookup returns no result. |
| **Already Attached** | PDFs whose matched Zotero reference(s) already have an existing, readable PDF attachment with the **exact same SHA-256 hash**. | Not selectable (skipped). | None — prevents duplicate copies of identical PDFs. |
| **No DOI Found** | PDFs from which no reliable DOI could be extracted (e.g., scanned documents without OCR, books, theses, or PDFs containing only cited DOIs). | Unchecked (opt-in). | Imports the PDF and triggers Zotero's native *Retrieve Metadata for PDF* recognizer. |
| **Errors** | PDFs that could not be read due to filesystem permissions or file corruption. | Not selectable. | None — check file integrity or permissions. |

---

## DOI Extraction Sources & Confidence Badges

Every extracted DOI displays two badges so you know exactly how it was found:

### Source Badge
- **`XMP`** — Embedded publisher XMP metadata packet (`prism:doi`, `crossmark:DOI`, `pdfx:doi`, `dc:identifier`). Highest reliability; virtually never contains cited DOIs.
- **`PDF Info`** — Embedded PDF Info dictionary (`/DOI`, `/wps-journaldoi`, or explicitly labeled `/Subject` / `/Keywords`).
- **`Page 1 Header`** — Found in the header or footer zone of page 1 (above any `References` section and outside citation contexts).
- **`Front Pages`** — Found in the body of pages 1–2 outside citation contexts.
- **`Page 1 Link`** — Found in a single unambiguous clickable `doi.org` hyperlink annotation in the front of the PDF.
- **`Filename`** — Fallback extraction from a DOI-formatted filename (e.g., `10.1038_s41586-020-2649-2.pdf`).

### Confidence Badge
- **`high`** — Unambiguous metadata or corroborated page-1 header DOI.
- **`medium`** — Valid front-page candidate or multiple close candidates (check the yellow warning note if shown).
- **`low`** — Filename-only or weak heuristic match. Left unchecked by default so you can verify it manually.

---

## Attachment Modes: Stored Copy vs. Linked File

- **Stored Copy (Default & Recommended):**
  - Copies each PDF into Zotero's managed `storage/<KEY>/` folder using `Zotero.Attachments.importFromFile()`.
  - Works with **Zotero Sync**, **WebDAV**, **My Library**, and **Group Libraries**.
  - Leaves your original PDF untouched in the source folder.
- **Linked File:**
  - Creates a link to the PDF's current path on disk using `Zotero.Attachments.linkFromFile()` without copying the file.
  - Saves disk space, but **Zotero does not support linked files in Group Libraries** (the dialog warns you and prevents importing if you combine Linked File with a Group Library).
  - If you later move or rename the source folder on disk, linked attachments will break unless managed via Zotero's Linked Attachment Base Directory setting.

---

## How "Lost" (Broken) Attachments Are Handled

When Zotero loses track of a stored or linked PDF, the database often still contains a child attachment item whose file is missing from disk (`fileExists === false`).

- Zotero PDF Importer checks whether each existing attachment file actually exists on disk.
- Missing-file attachments are **not** counted as already having the PDF, so the matched PDF appears in **Attach to Existing** with an orange badge:
  > `Broken attachment detected → adds new PDF`
- During import, the plugin **adds a clean new PDF attachment** and **never modifies or deletes the broken attachment record**, so you retain full control over cleanup afterward.

---

## Batch Tags & Exporting Audit Reports

### Reviewing or Undoing a Batch
If **Tag batch** is enabled, every updated or created item receives a tag such as `pdf-importer:2026-12-14`. You can click that tag in Zotero's left-hand Tag Selector to inspect every item touched by that run.

### Exporting Audit Logs
After clicking **Import Selected**, two export buttons appear in the footer:
- **Export CSV Log** — Spreadsheet-friendly audit trail (timestamp, action, mode, file path, SHA-256, extracted DOI, DOI source, target item key & title, attachment key, status message).
- **Export JSON Log** — Structured run summary suitable for archival or scripting.

---

## Preferences

Open **Zotero Settings → Zotero PDF Importer** to configure defaults:

- **Default Attachment Mode:** `Stored Copy` or `Linked File`.
- **Default PDF Folder:** Pre-fills the folder path when opening the Scan & Review dialog.
- **Recursively scan subfolders by default:** Toggle default subfolder scanning.
- **Front Pages to Inspect for DOI (1–5):** Defaults to `2`. Keeping this low (1–2) is strongly recommended to prevent scanning into reference sections of short articles.
- **Allow low-confidence fallback extraction of DOIs from PDF filenames:** Enable/disable filename-based DOI parsing when a PDF has no extractable metadata or text.
- **Apply a date-stamped batch tag / Batch Tag Prefix:** Configure automatic tagging of imported batches.

---

## Frequently Asked Questions & Troubleshooting

**Q: Why was a PDF with DOIs in its bibliography listed under "No DOI Found"?**
A: That is intentional! To avoid misattaching a paper to one of its cited references, the extractor truncates text at reference headings (`References`, `Bibliography`, etc.) and filters out citation patterns. If a PDF truly has no header/metadata DOI of its own, it is safely placed in **No DOI Found**.

**Q: What if two references in Zotero have the same DOI?**
A: The plugin checks each matched reference individually. Any reference that does not already have an intact copy of the exact PDF is included as a target; references that already have it are skipped.

**Q: What happens if I am offline when importing unmatched PDFs?**
A: Attaching PDFs to existing Zotero references works **100% offline**. Creating new references from unmatched DOIs requires network access for Zotero's CrossRef/DOI translators; if offline, the plugin falls back to importing the PDF as a standalone attachment so you can run *Retrieve Metadata* once back online.

**Q: Zotero disabled the plugin after a major Zotero update (e.g., Zotero 11). What should I do?**
A: Zotero strictly enforces `strict_max_version` in `manifest.json` on stable releases. See [Updating Zotero Version Compatibility](DEVELOPMENT.md#updating-zotero-version-compatibility) in the Development Guide for how to test and bump compatibility.

---

## Disclaimer of Responsibility

This plugin is distributed under the **MIT License** on an **"AS IS"** basis without warranty of any kind. Users are solely responsible for maintaining backups of their Zotero libraries and verifying automated matches before applying changes. See the full disclaimer in [README.md](../README.md#disclaimer-of-responsibility) and [LICENSE](../LICENSE).
