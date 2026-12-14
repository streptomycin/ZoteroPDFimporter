import { DEFAULT_PREFERENCES, PREF_KEYS, type PluginPreferences } from "../config";
import type { AttachmentMode } from "../types";

function getPref<T>(key: string, fallback: T): T {
  try {
    const val = Zotero.Prefs.get(key, true);
    if (val === undefined || val === null) {
      return fallback;
    }
    return val as T;
  } catch {
    return fallback;
  }
}

function setPref(key: string, value: string | number | boolean): void {
  Zotero.Prefs.set(key, value, true);
}

export function loadPreferences(): PluginPreferences {
  const rawMode = getPref<string>(PREF_KEYS.attachmentMode, DEFAULT_PREFERENCES.attachmentMode);
  const attachmentMode: AttachmentMode = rawMode === "link" ? "link" : "import";

  const maxPages = Math.min(
    5,
    Math.max(1, Number(getPref<number>(PREF_KEYS.maxPagesToInspect, DEFAULT_PREFERENCES.maxPagesToInspect)) || 2),
  );

  const concurrency = Math.min(
    8,
    Math.max(1, Number(getPref<number>(PREF_KEYS.scanConcurrency, DEFAULT_PREFERENCES.scanConcurrency)) || 4),
  );

  return {
    attachmentMode,
    defaultFolder: getPref<string>(PREF_KEYS.defaultFolder, DEFAULT_PREFERENCES.defaultFolder),
    includeSubfolders: Boolean(
      getPref<boolean>(PREF_KEYS.includeSubfolders, DEFAULT_PREFERENCES.includeSubfolders),
    ),
    maxPagesToInspect: maxPages,
    enableFilenameFallback: Boolean(
      getPref<boolean>(PREF_KEYS.enableFilenameFallback, DEFAULT_PREFERENCES.enableFilenameFallback),
    ),
    applyBatchTag: Boolean(getPref<boolean>(PREF_KEYS.applyBatchTag, DEFAULT_PREFERENCES.applyBatchTag)),
    batchTagPrefix:
      getPref<string>(PREF_KEYS.batchTagPrefix, DEFAULT_PREFERENCES.batchTagPrefix).trim() ||
      DEFAULT_PREFERENCES.batchTagPrefix,
    scanConcurrency: concurrency,
    disclaimerAcknowledged: Boolean(
      getPref<boolean>(PREF_KEYS.disclaimerAcknowledged, DEFAULT_PREFERENCES.disclaimerAcknowledged),
    ),
  };
}

export function savePreferences(partial: Partial<PluginPreferences>): PluginPreferences {
  if (partial.attachmentMode !== undefined) {
    setPref(PREF_KEYS.attachmentMode, partial.attachmentMode);
  }
  if (partial.defaultFolder !== undefined) {
    setPref(PREF_KEYS.defaultFolder, partial.defaultFolder);
  }
  if (partial.includeSubfolders !== undefined) {
    setPref(PREF_KEYS.includeSubfolders, partial.includeSubfolders);
  }
  if (partial.maxPagesToInspect !== undefined) {
    setPref(PREF_KEYS.maxPagesToInspect, partial.maxPagesToInspect);
  }
  if (partial.enableFilenameFallback !== undefined) {
    setPref(PREF_KEYS.enableFilenameFallback, partial.enableFilenameFallback);
  }
  if (partial.applyBatchTag !== undefined) {
    setPref(PREF_KEYS.applyBatchTag, partial.applyBatchTag);
  }
  if (partial.batchTagPrefix !== undefined) {
    setPref(PREF_KEYS.batchTagPrefix, partial.batchTagPrefix);
  }
  if (partial.scanConcurrency !== undefined) {
    setPref(PREF_KEYS.scanConcurrency, partial.scanConcurrency);
  }
  if (partial.disclaimerAcknowledged !== undefined) {
    setPref(PREF_KEYS.disclaimerAcknowledged, partial.disclaimerAcknowledged);
  }
  return loadPreferences();
}
