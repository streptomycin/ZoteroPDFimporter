# Development Guide

This guide covers setting up a local development environment, running tests, debugging inside Zotero 7–10, and cutting releases.

---

## Prerequisites

- **Node.js** `>= 18.0.0` (tested on Node `26.x`)
- **npm** `>= 9`
- **Git**
- **Zotero 7, 8, 9, or 10** desktop application (for manual integration testing; verified on Zotero 10.0.10)

---

## Local Setup & Commands

```bash
git clone <repository-url>
cd ZoteroPDFimporter
npm install
```

Available npm scripts:

| Command | Description |
| :--- | :--- |
| `npm run typecheck` | Runs `tsc --noEmit` with strict TypeScript checking. |
| `npm test` | Executes the Vitest unit test suite (`tests/*.test.ts`). |
| `npm run test:watch` | Runs Vitest in interactive watch mode. |
| `npm run build` | Bundles `src/` via `esbuild` into `dist/addon/` and packages `build/zotero-pdf-importer-<version>.xpi`. |
| `npm run verify` | Runs `typecheck`, `test`, and `build` in sequence. |
| `npm run clean` | Removes `dist/` and `build/`. |

---

## Testing in a Zotero Development Profile

Always test plugins against a **dedicated test Zotero profile**—never your production research library!

### 1. Create a Development Profile
Launch Zotero from the terminal with the profile manager:

```bash
# macOS
/Applications/Zotero.app/Contents/MacOS/zotero -P

# Linux
zotero -P

# Windows (PowerShell)
& "C:\Program Files\Zotero\zotero.exe" -P
```

Create a new profile (e.g., `dev-pdf-importer`) and point its data directory to an isolated test folder.

### 2. Install via Extension Proxy File (Fast Iteration) or `.xpi`

**Option A — Install the built `.xpi`:**
1. Run `npm run build`.
2. In your dev Zotero profile, open **Tools → Plugins → Install Plugin From File…** and select `build/zotero-pdf-importer-1.0.4.xpi`.

**Option B — Extension Proxy File (no reinstall needed on rebuild):**
1. Run `npm run build` to populate `dist/addon/`.
2. Locate your dev profile's `extensions/` folder.
3. Create a plain text file named `zotero-pdf-importer@local.zotero.org` (exact plugin ID from `addon/manifest.json`) containing the absolute path to `dist/addon/` (with a trailing slash).
4. In Zotero's Config Editor (`Settings → Advanced → Config Editor`), set `extensions.autoDisableScopes` to `0`.
5. Launch Zotero with cache purging and debug logging enabled:

```bash
# macOS example
/Applications/Zotero.app/Contents/MacOS/zotero -p dev-pdf-importer --purgecaches -ZoteroDebugText
```

6. Open **Help → Debug Output Logging → View Output** or **Tools → Developer → Error Console** to inspect `[ZoteroPDFImporter]` debug logs.

---

## Project Layout

```text
├── addon/                       # Static Zotero extension files
│   ├── manifest.json            # Extension metadata & Zotero version bounds
│   ├── bootstrap.js             # Bootstrapped extension lifecycle hooks
│   ├── prefs.js                 # Default Mozilla/Zotero preferences
│   ├── locale/en-US/            # Fluent (.ftl) strings
│   └── content/                 # XHTML dialog, preferences pane, CSS, SVG icon
├── src/
│   ├── index.ts                 # Plugin entry point & lifecycle controller
│   ├── config.ts                # Plugin constants & default preferences
│   ├── types.ts                 # Shared TypeScript interfaces
│   ├── core/                    # Pure, Zotero-independent logic (unit-tested)
│   ├── zotero/                  # Zotero runtime adapters (IOUtils, Items, Attachments, Menu)
│   └── ui/                      # TypeScript controllers for dialog & preferences pane
├── scripts/build.mjs            # esbuild bundler & cross-platform .xpi packager
├── tests/                       # Vitest unit tests
└── docs/                        # User, Architecture, and Development documentation
```

---

## Zotero 9 / 10 Implementation Notes

- **Manifest requirements (`addon/manifest.json`):** Zotero 9+ validates `applications.zotero.id`, `applications.zotero.update_url`, and `applications.zotero.strict_max_version` strictly; omitting `update_url` causes installation failure.
- **Chrome registration (`addon/bootstrap.js`):** Call `aomStartup.registerChrome(manifestURI, [["content", "zotero-pdf-importer", "content/"]])` with a relative `"content/"` path (not an absolute `jar:` URI), and load `index.js` directly into the plugin's bootstrap sandbox global (`Services.scriptloader.loadSubScript(rootURI + "content/scripts/index.js")`).
- **Strict XHTML (`dialog.xhtml` / `dialog-controller.ts`):** Because `.xhtml` chrome windows are parsed as strict `application/xhtml+xml`, always build dynamic DOM nodes with `document.createElement` and `replaceChildren` rather than `innerHTML`.
- **PDFWorker (`src/zotero/scanner.ts`):** Queue `pdf.getFulltext` calls through `Zotero.PDFWorker._enqueue`, treat empty `res.text` as a scanned PDF without retrying legacy `"getFulltext"` (which Zotero 10's worker ignores without replying), and keep explicit timeouts around worker and stream operations.

---

## Updating Zotero Version Compatibility

Zotero enforces `applications.zotero.strict_max_version` (and requires `applications.zotero.id` and `applications.zotero.update_url` in Zotero 9+) in `addon/manifest.json` on all stable release channels. When a new major Zotero version (e.g., Zotero 11) is released:

1. Test the plugin in Zotero Beta (which relaxes `strict_max_version`) or the new release using a test profile:
   - Verify **Tools → Import PDFs by DOI…** opens the Scan & Review window.
   - Verify **Settings → Zotero PDF Importer** renders and persists preferences.
   - Verify folder browsing, DOI scanning, attaching to existing references, creating a new reference by DOI, and CSV/JSON report export.
2. Update `strict_max_version` in both `addon/manifest.json` and `updates.json` (for example, `"11.*"`).
3. Update `applications.zotero.update_url` in `addon/manifest.json` to point to your repository's hosted `updates.json` if distributing to a team.
4. Bump `"version"` in `package.json` (note: `scripts/build.mjs` automatically syncs `manifest.json` version with `package.json`, and you should keep `addon/manifest.json` and `src/config.ts` in sync as well).
5. Update `CHANGELOG.md`, run `npm run verify`, and tag a new Git release.
