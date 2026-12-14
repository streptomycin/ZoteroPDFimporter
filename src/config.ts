export const PLUGIN_ID = "zotero-pdf-importer@local.zotero.org";
export const PLUGIN_NAME = "Zotero PDF Importer";
export const PLUGIN_SHORT_NAME = "pdf-importer";
export const PLUGIN_VERSION = "1.0.2";
export const PREF_BRANCH = "extensions.zotero-pdf-importer.";

export const PREF_KEYS = {
  attachmentMode: `${PREF_BRANCH}attachmentMode`,
  defaultFolder: `${PREF_BRANCH}defaultFolder`,
  includeSubfolders: `${PREF_BRANCH}includeSubfolders`,
  maxPagesToInspect: `${PREF_BRANCH}maxPagesToInspect`,
  enableFilenameFallback: `${PREF_BRANCH}enableFilenameFallback`,
  applyBatchTag: `${PREF_BRANCH}applyBatchTag`,
  batchTagPrefix: `${PREF_BRANCH}batchTagPrefix`,
  scanConcurrency: `${PREF_BRANCH}scanConcurrency`,
  disclaimerAcknowledged: `${PREF_BRANCH}disclaimerAcknowledged`,
} as const;

export interface PluginPreferences {
  attachmentMode: "import" | "link";
  defaultFolder: string;
  includeSubfolders: boolean;
  maxPagesToInspect: number;
  enableFilenameFallback: boolean;
  applyBatchTag: boolean;
  batchTagPrefix: string;
  scanConcurrency: number;
  disclaimerAcknowledged: boolean;
}

export const DEFAULT_PREFERENCES: PluginPreferences = {
  attachmentMode: "import",
  defaultFolder: "",
  includeSubfolders: true,
  maxPagesToInspect: 2,
  enableFilenameFallback: true,
  applyBatchTag: true,
  batchTagPrefix: "pdf-importer",
  scanConcurrency: 4,
  disclaimerAcknowledged: false,
};
