import { extractDoiFromPdf } from "../core/doi-extractor";
import { sha256Hex } from "../core/hash";
import type { ScannedPdf, ScanProgressEvent } from "../types";

export interface ScanCancelToken {
  cancelled: boolean;
}

export interface DiscoveredFile {
  filePath: string;
  fileName: string;
  relativePath: string;
  sizeBytes: number;
  mtimeMs: number;
}

interface CachedScanEntry {
  sha256: string;
  pageTexts: string[] | undefined;
}

const scanCache = new Map<string, CachedScanEntry>();

const SKIPPED_DIR_NAMES = new Set([".git", ".svn", ".hg", "__MACOSX", "node_modules", ".Trash"]);
const MAX_RECURSION_DEPTH = 25;

/**
 * Recursively discovers PDF files inside `rootFolder` using Zotero 7+ `IOUtils`.
 * Strictly read-only: never modifies, moves, or deletes any file or directory.
 */
export async function discoverPdfFiles(
  rootFolder: string,
  includeSubfolders: boolean,
  cancelToken: ScanCancelToken,
  onProgress?: (discoveredCount: number, currentDir: string) => void,
): Promise<DiscoveredFile[]> {
  const results: DiscoveredFile[] = [];
  const visitedDirs = new Set<string>();

  async function walk(dirPath: string, relPrefix: string, depth: number): Promise<void> {
    if (cancelToken.cancelled || depth > MAX_RECURSION_DEPTH) return;
    if (visitedDirs.has(dirPath)) return;
    visitedDirs.add(dirPath);

    onProgress?.(results.length, dirPath);

    let children: string[];
    try {
      children = await IOUtils.getChildren(dirPath);
    } catch (err) {
      Zotero.debug(`[ZoteroPDFImporter] Cannot read directory ${dirPath}: ${err}`);
      return;
    }

    children.sort((a, b) => a.localeCompare(b));

    for (const childPath of children) {
      if (cancelToken.cancelled) return;

      const name = PathUtils.filename(childPath);
      if (!name || name.startsWith("._")) continue;

      let stat;
      try {
        stat = await IOUtils.stat(childPath);
      } catch {
        continue;
      }

      if (stat.type === "directory") {
        if (includeSubfolders && !SKIPPED_DIR_NAMES.has(name) && !name.startsWith(".")) {
          const nextRel = relPrefix ? `${relPrefix}/${name}` : name;
          await walk(childPath, nextRel, depth + 1);
        }
      } else if (stat.type === "regular" && /\.pdf$/i.test(name)) {
        const relativePath = relPrefix ? `${relPrefix}/${name}` : name;
        results.push({
          filePath: childPath,
          fileName: name,
          relativePath,
          sizeBytes: stat.size ?? 0,
          mtimeMs: stat.lastModified ?? 0,
        });
      }
    }
  }

  await walk(rootFolder, "", 0);
  return results;
}

/**
 * Attempts to extract front-page text using Zotero's internal `PDFWorker` (pdf.js)
 * without importing the PDF into Zotero first.
 *
 * Clones the ArrayBuffer before transferring to the worker so the caller's bytes
 * remain intact. Returns `undefined` gracefully if the internal worker signature
 * is unavailable (in which case `extractDoiFromPdf` uses its built-in fallback).
 */
async function tryExtractPagesWithZoteroWorker(
  pdfBytes: Uint8Array,
  maxPages: number,
): Promise<string[] | undefined> {
  const worker = Zotero.PDFWorker;
  if (!worker || typeof worker._query !== "function") {
    return undefined;
  }

  const actions = ["pdf.getFulltext", "getFulltext"];
  for (const action of actions) {
    try {
      // Transfer a dedicated copy so pdfBytes is never detached
      const copy = new Uint8Array(pdfBytes.byteLength);
      copy.set(pdfBytes);
      const buf = copy.buffer;

      const res = await worker._query(
        action,
        { buf, maxPages, password: null },
        [buf],
      );

      if (!res) continue;

      if (Array.isArray(res.pages) && res.pages.length > 0) {
        return res.pages.map((p: any) => (typeof p === "string" ? p : String(p?.text ?? "")));
      }
      if (typeof res.text === "string" && res.text.trim().length > 0) {
        // Split on form-feed page breaks if present
        return res.text.split("\f");
      }
    } catch {
      // Try next action signature or fall back cleanly
    }
  }

  return undefined;
}

/**
 * Scans a list of discovered PDF files concurrently (bounded by `concurrency`),
 * computing SHA-256 hashes and extracting citation-safe DOIs.
 */
export async function analyzeDiscoveredPdfs(
  files: DiscoveredFile[],
  options: {
    maxPages: number;
    enableFilenameFallback: boolean;
    concurrency: number;
    knownLibraryDois: ReadonlySet<string>;
    cancelToken: ScanCancelToken;
    onProgress?: (event: ScanProgressEvent) => void;
  },
): Promise<ScannedPdf[]> {
  const results: ScannedPdf[] = new Array(files.length);
  let nextIdx = 0;
  let completed = 0;

  const workerCount = Math.min(Math.max(1, options.concurrency), Math.max(1, files.length));

  async function processOne(file: DiscoveredFile): Promise<ScannedPdf> {
    const cacheKey = `${file.filePath}|${file.sizeBytes}|${file.mtimeMs}`;
    try {
      const bytes = await IOUtils.read(file.filePath);
      const cached = scanCache.get(cacheKey);

      const sha256 = cached?.sha256 ?? (await sha256Hex(bytes));

      // First run fast metadata-only check inside extractDoiFromPdf; only invoke
      // Zotero.PDFWorker if metadata alone wasn't decisive (handled cleanly below).
      let pageTexts = cached?.pageTexts;
      if (pageTexts === undefined) {
        // Quick pass: check if XMP/Info already gives a high-confidence unambiguous DOI
        const quickMeta = await extractDoiFromPdf(bytes, {
          fileName: file.fileName,
          pageTexts: [],
          maxPages: options.maxPages,
          enableFilenameFallback: false,
          knownLibraryDois: options.knownLibraryDois,
        });

        if (quickMeta.doi && (quickMeta.source === "xmp" || quickMeta.source === "pdf-info")) {
          scanCache.set(cacheKey, { sha256, pageTexts: [] });
          return {
            filePath: file.filePath,
            fileName: file.fileName,
            relativePath: file.relativePath,
            sizeBytes: bytes.byteLength,
            mtimeMs: file.mtimeMs,
            sha256,
            extraction: quickMeta,
          };
        }

        pageTexts = (await tryExtractPagesWithZoteroWorker(bytes, options.maxPages)) ?? [];
        scanCache.set(cacheKey, { sha256, pageTexts });
      }

      const extraction = await extractDoiFromPdf(bytes, {
        fileName: file.fileName,
        pageTexts: pageTexts.length > 0 ? pageTexts : undefined,
        maxPages: options.maxPages,
        enableFilenameFallback: options.enableFilenameFallback,
        knownLibraryDois: options.knownLibraryDois,
      });

      return {
        filePath: file.filePath,
        fileName: file.fileName,
        relativePath: file.relativePath,
        sizeBytes: bytes.byteLength,
        mtimeMs: file.mtimeMs,
        sha256,
        extraction,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        filePath: file.filePath,
        fileName: file.fileName,
        relativePath: file.relativePath,
        sizeBytes: file.sizeBytes,
        mtimeMs: file.mtimeMs,
        sha256: "",
        extraction: {
          doi: null,
          source: "none",
          confidence: "none",
          candidates: [],
          warnings: [],
        },
        error: msg,
      };
    }
  }

  async function runWorker(): Promise<void> {
    while (!options.cancelToken.cancelled) {
      const idx = nextIdx++;
      if (idx >= files.length) break;

      const file = files[idx];
      results[idx] = await processOne(file);
      completed++;

      options.onProgress?.({
        phase: "analyzing_pdfs",
        current: completed,
        total: files.length,
        currentFile: file.relativePath,
        message: `Analyzing ${completed} / ${files.length}: ${file.fileName}`,
      });
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  return results.filter(Boolean);
}

export function clearScanCache(): void {
  scanCache.clear();
}
