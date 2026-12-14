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
  /** `string[]` when Zotero.PDFWorker succeeded (possibly `[]` for scanned PDFs), or `null` to use fallback. */
  pageTexts: string[] | null;
}

const scanCache = new Map<string, CachedScanEntry>();

const SKIPPED_DIR_NAMES = new Set([".git", ".svn", ".hg", "__MACOSX", "node_modules", ".Trash"]);
const MAX_RECURSION_DEPTH = 25;
const PDF_WORKER_TIMEOUT_MS = 10_000;
const PER_FILE_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} (after ${Math.round(timeoutMs / 1000)}s)`));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Inspects Zotero.PDFWorker.getFullText to choose the exact worker action name
 * supported by the running Zotero version (`pdf.getFulltext` in Zotero 8/9/10+,
 * or `getFulltext` in older builds). Never sends an unknown action that would hang.
 */
function detectPdfWorkerAction(worker: any): string {
  try {
    if (typeof worker?.getFullText === "function") {
      const fnSource = String(worker.getFullText);
      if (fnSource.includes("pdf.getFulltext")) {
        return "pdf.getFulltext";
      }
      if (fnSource.includes("getFulltext")) {
        return "getFulltext";
      }
    }
  } catch {
    // ignore reflection issues
  }
  return "pdf.getFulltext";
}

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
 * Uses `worker._enqueue` when available (so `_worker` is initialized and queued cleanly),
 * clones the ArrayBuffer before transferring, and enforces a hard timeout.
 * Returns `string[]` (possibly `[]` for scanned PDFs with no text layer) if the worker
 * responded, or `undefined` if the worker is unavailable/failed/timed out.
 */
async function tryExtractPagesWithZoteroWorker(
  pdfBytes: Uint8Array,
  maxPages: number,
  cancelToken: ScanCancelToken,
): Promise<string[] | undefined> {
  if (cancelToken.cancelled) return undefined;

  const worker = Zotero.PDFWorker;
  if (!worker || typeof worker._query !== "function") {
    return undefined;
  }

  const action = detectPdfWorkerAction(worker);

  try {
    const runQuery = async () => {
      const copy = new Uint8Array(pdfBytes.byteLength);
      copy.set(pdfBytes);
      const buf = copy.buffer;

      if (typeof worker._enqueue === "function") {
        return await worker._enqueue(async () => {
          return await worker._query(action, { buf, maxPages, password: null }, [buf]);
        });
      }

      if (typeof worker._init === "function") {
        worker._init();
      }
      return await worker._query(action, { buf, maxPages, password: null }, [buf]);
    };

    const res = await withTimeout(
      runQuery(),
      PDF_WORKER_TIMEOUT_MS,
      `Zotero PDFWorker (${action}) timed out`,
    );

    if (!res) return undefined;

    if (Array.isArray(res.pages)) {
      return res.pages.map((p: any) => (typeof p === "string" ? p : String(p?.text ?? "")));
    }
    if (typeof res.text === "string") {
      return res.text.trim().length > 0 ? res.text.split("\f") : [];
    }
  } catch (err) {
    Zotero.debug(`[ZoteroPDFImporter] PDFWorker fallback triggered (${action}): ${err}`);
  }

  return undefined;
}

function makeErrorResult(file: DiscoveredFile, msg: string): ScannedPdf {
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
    const bytes = await IOUtils.read(file.filePath);
    const cached = scanCache.get(cacheKey);

    const sha256 = cached?.sha256 ?? (await sha256Hex(bytes));

    let pageTexts: string[] | undefined;
    if (cached !== undefined) {
      pageTexts = cached.pageTexts === null ? undefined : cached.pageTexts;
    } else {
      // Quick pass: inspect only embedded XMP & PDF Info metadata (never blocks on streams/worker)
      const quickMeta = await extractDoiFromPdf(bytes, {
        fileName: file.fileName,
        metadataOnly: true,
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

      pageTexts = await tryExtractPagesWithZoteroWorker(
        bytes,
        options.maxPages,
        options.cancelToken,
      );
      scanCache.set(cacheKey, { sha256, pageTexts: pageTexts ?? null });
    }

    const extraction = await extractDoiFromPdf(bytes, {
      fileName: file.fileName,
      pageTexts,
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
  }

  async function runWorker(): Promise<void> {
    while (!options.cancelToken.cancelled) {
      const idx = nextIdx++;
      if (idx >= files.length) break;

      const file = files[idx];
      options.onProgress?.({
        phase: "analyzing_pdfs",
        current: completed,
        total: files.length,
        currentFile: file.relativePath,
        message: `Analyzing ${idx + 1} / ${files.length}: ${file.fileName}`,
      });

      try {
        results[idx] = await withTimeout(
          processOne(file),
          PER_FILE_TIMEOUT_MS,
          `Timed out while analyzing ${file.fileName}`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        Zotero.debug(`[ZoteroPDFImporter] Error analyzing ${file.filePath}: ${msg}`);
        results[idx] = makeErrorResult(file, msg);
      }

      completed++;
      options.onProgress?.({
        phase: "analyzing_pdfs",
        current: completed,
        total: files.length,
        currentFile: file.relativePath,
        message: `Analyzed ${completed} / ${files.length}: ${file.fileName}`,
      });
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  return results.filter(Boolean);
}

export function clearScanCache(): void {
  scanCache.clear();
}
