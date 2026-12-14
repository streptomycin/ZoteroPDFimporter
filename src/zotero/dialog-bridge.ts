import type { PluginPreferences } from "../config";
import { normalizeDoi } from "../core/doi";
import { matchPdfsToReferences } from "../core/matcher";
import { formatAuditReportCsv, formatAuditReportJson } from "../core/report";
import type {
  AttachmentMode,
  ImportProgressEvent,
  ImportRunSummary,
  LibraryScopeOption,
  MatchRecord,
  MatchSummaryCounts,
  ScanProgressEvent,
} from "../types";
import { pickFolder, pickSaveFile } from "./filepicker";
import { executeImportPlan } from "./importer";
import { hydrateAttachmentsForDois, listLibraryScopes, loadReferencesInScope } from "./library";
import { loadPreferences, savePreferences } from "./prefs";
import { analyzeDiscoveredPdfs, clearScanCache, discoverPdfFiles, type ScanCancelToken } from "./scanner";

export interface DialogInitialState {
  preferences: PluginPreferences;
  scopes: LibraryScopeOption[];
  defaultScopeId: string;
  version: string;
}

export interface ScanRequest {
  folderPath: string;
  includeSubfolders: boolean;
  scope: LibraryScopeOption;
  maxPagesToInspect: number;
  enableFilenameFallback: boolean;
}

export interface ScanResponse {
  cancelled: boolean;
  records: MatchRecord[];
  counts: MatchSummaryCounts;
  durationMs: number;
  libraryReferencesWithDoiCount: number;
}

export interface ImportRequest {
  records: MatchRecord[];
  folderPath: string;
  scope: LibraryScopeOption;
  attachmentMode: AttachmentMode;
  applyBatchTag: boolean;
  batchTagPrefix: string;
}

export interface DialogBridge {
  getInitialState(): DialogInitialState;
  pickFolder(dialogWindow: Window): Promise<string | null>;
  savePreferences(partial: Partial<PluginPreferences>): PluginPreferences;
  clearCache(): void;
  runScan(
    request: ScanRequest,
    onProgress: (event: ScanProgressEvent) => void,
  ): Promise<ScanResponse>;
  runImport(
    request: ImportRequest,
    onProgress: (event: ImportProgressEvent) => void,
  ): Promise<ImportRunSummary>;
  cancelActiveOperation(): void;
  exportReport(
    dialogWindow: Window,
    summary: ImportRunSummary,
    format: "csv" | "json",
  ): Promise<string | null>;
}

export function createDialogBridge(version: string): DialogBridge {
  let activeCancelToken: ScanCancelToken | null = null;

  return {
    getInitialState(): DialogInitialState {
      const preferences = loadPreferences();
      const { scopes, defaultScopeId } = listLibraryScopes();
      return {
        preferences,
        scopes,
        defaultScopeId,
        version,
      };
    },

    async pickFolder(dialogWindow: Window): Promise<string | null> {
      const folder = await pickFolder(dialogWindow, "Select Folder Containing PDFs");
      if (folder) {
        savePreferences({ defaultFolder: folder });
      }
      return folder;
    },

    savePreferences(partial: Partial<PluginPreferences>): PluginPreferences {
      return savePreferences(partial);
    },

    clearCache(): void {
      clearScanCache();
    },

    cancelActiveOperation(): void {
      if (activeCancelToken) {
        activeCancelToken.cancelled = true;
      }
    },

    async runScan(
      request: ScanRequest,
      onProgress: (event: ScanProgressEvent) => void,
    ): Promise<ScanResponse> {
      const startTime = Date.now();
      const cancelToken: ScanCancelToken = { cancelled: false };
      activeCancelToken = cancelToken;

      try {
        const prefs = loadPreferences();
        savePreferences({
          defaultFolder: request.folderPath,
          includeSubfolders: request.includeSubfolders,
          maxPagesToInspect: request.maxPagesToInspect,
          enableFilenameFallback: request.enableFilenameFallback,
        });

        // Step 1: Discover PDFs recursively (strictly read-only)
        onProgress({
          phase: "discovering",
          current: 0,
          total: 0,
          message: `Scanning folder ${request.folderPath}...`,
        });

        const discovered = await discoverPdfFiles(
          request.folderPath,
          request.includeSubfolders,
          cancelToken,
          (count, dir) => {
            onProgress({
              phase: "discovering",
              current: count,
              total: 0,
              currentFile: dir,
              message: `Found ${count} PDF(s)...`,
            });
          },
        );

        if (cancelToken.cancelled) {
          onProgress({ phase: "cancelled", current: 0, total: discovered.length, message: "Scan cancelled." });
          return {
            cancelled: true,
            records: [],
            counts: {
              total: 0,
              attachExisting: 0,
              alreadyAttached: 0,
              unmatchedWithDoi: 0,
              noDoi: 0,
              errors: 0,
              withBrokenAttachments: 0,
            },
            durationMs: Date.now() - startTime,
            libraryReferencesWithDoiCount: 0,
          };
        }

        // Step 2: Index DOIs in the selected Zotero library/collection
        onProgress({
          phase: "indexing_library",
          current: 0,
          total: discovered.length,
          message: `Indexing DOIs in ${request.scope.label}...`,
        });

        const { references, knownNormalizedDois } = await loadReferencesInScope(request.scope);

        // Step 3: Compute SHA-256 and extract citation-safe DOIs from discovered PDFs
        const scannedPdfs = await analyzeDiscoveredPdfs(discovered, {
          maxPages: request.maxPagesToInspect,
          enableFilenameFallback: request.enableFilenameFallback,
          concurrency: prefs.scanConcurrency,
          knownLibraryDois: knownNormalizedDois,
          cancelToken,
          onProgress,
        });

        if (cancelToken.cancelled) {
          onProgress({
            phase: "cancelled",
            current: scannedPdfs.length,
            total: discovered.length,
            message: "Scan cancelled.",
          });
          return {
            cancelled: true,
            records: [],
            counts: {
              total: 0,
              attachExisting: 0,
              alreadyAttached: 0,
              unmatchedWithDoi: 0,
              noDoi: 0,
              errors: 0,
              withBrokenAttachments: 0,
            },
            durationMs: Date.now() - startTime,
            libraryReferencesWithDoiCount: references.length,
          };
        }

        // Step 4: Lazily hash existing Zotero PDF attachments ONLY for references whose DOI matched
        onProgress({
          phase: "matching",
          current: scannedPdfs.length,
          total: scannedPdfs.length,
          message: "Comparing PDFs against existing Zotero attachments (SHA-256)...",
        });

        const matchedDoiSet = new Set<string>();
        for (const pdf of scannedPdfs) {
          const norm = normalizeDoi(pdf.extraction.doi);
          if (norm && knownNormalizedDois.has(norm)) {
            matchedDoiSet.add(norm);
          }
        }

        await hydrateAttachmentsForDois(references, matchedDoiSet);

        const { records, counts } = matchPdfsToReferences(scannedPdfs, references);

        onProgress({
          phase: "done",
          current: scannedPdfs.length,
          total: scannedPdfs.length,
          message: `Scan complete: ${counts.total} PDF(s) analyzed.`,
        });

        return {
          cancelled: false,
          records,
          counts,
          durationMs: Date.now() - startTime,
          libraryReferencesWithDoiCount: references.length,
        };
      } finally {
        if (activeCancelToken === cancelToken) {
          activeCancelToken = null;
        }
      }
    },

    async runImport(
      request: ImportRequest,
      onProgress: (event: ImportProgressEvent) => void,
    ): Promise<ImportRunSummary> {
      const cancelToken: ScanCancelToken = { cancelled: false };
      activeCancelToken = cancelToken;

      try {
        savePreferences({
          attachmentMode: request.attachmentMode,
          applyBatchTag: request.applyBatchTag,
          batchTagPrefix: request.batchTagPrefix,
        });

        return await executeImportPlan({
          records: request.records,
          folderPath: request.folderPath,
          scope: request.scope,
          attachmentMode: request.attachmentMode,
          applyBatchTag: request.applyBatchTag,
          batchTagPrefix: request.batchTagPrefix,
          cancelToken,
          onProgress,
        });
      } finally {
        if (activeCancelToken === cancelToken) {
          activeCancelToken = null;
        }
      }
    },

    async exportReport(
      dialogWindow: Window,
      summary: ImportRunSummary,
      format: "csv" | "json",
    ): Promise<string | null> {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const defaultName = `zotero-pdf-importer-report-${stamp}.${format}`;
      const targetPath = await pickSaveFile(
        dialogWindow,
        `Export Audit Report (${format.toUpperCase()})`,
        defaultName,
        format,
      );
      if (!targetPath) return null;

      const content =
        format === "csv" ? formatAuditReportCsv(summary) : formatAuditReportJson(summary);
      await IOUtils.writeUTF8(targetPath, content);
      return targetPath;
    },
  };
}
