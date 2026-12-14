/**
 * Controller for the Zotero Preferences pane (`addon/content/preferences.xhtml`).
 * Uses `Zotero.ZoteroPDFImporter` exposed by the main plugin module.
 */
function initPreferencesPane(): void {
  const plugin = (globalThis as any).Zotero?.ZoteroPDFImporter;
  if (!plugin) return;

  const prefs = plugin.getPreferences();

  const modeSelect = document.getElementById("zpi-pref-mode") as HTMLSelectElement | null;
  const folderInput = document.getElementById("zpi-pref-folder") as HTMLInputElement | null;
  const browseBtn = document.getElementById("zpi-pref-browse") as HTMLButtonElement | null;
  const subfoldersCb = document.getElementById("zpi-pref-subfolders") as HTMLInputElement | null;
  const maxPagesInput = document.getElementById("zpi-pref-maxpages") as HTMLInputElement | null;
  const filenameCb = document.getElementById("zpi-pref-filename") as HTMLInputElement | null;
  const batchTagCb = document.getElementById("zpi-pref-batchtag") as HTMLInputElement | null;
  const tagPrefixInput = document.getElementById("zpi-pref-tagprefix") as HTMLInputElement | null;

  if (modeSelect) {
    modeSelect.value = prefs.attachmentMode;
    modeSelect.addEventListener("change", () => {
      plugin.updatePreferences({
        attachmentMode: modeSelect.value === "link" ? "link" : "import",
      });
    });
  }

  if (folderInput) {
    folderInput.value = prefs.defaultFolder;
    folderInput.addEventListener("change", () => {
      plugin.updatePreferences({ defaultFolder: folderInput.value.trim() });
    });
  }

  if (browseBtn) {
    browseBtn.addEventListener("click", async () => {
      const chosen = await plugin.pickDefaultFolder(window);
      if (chosen && folderInput) {
        folderInput.value = chosen;
      }
    });
  }

  if (subfoldersCb) {
    subfoldersCb.checked = prefs.includeSubfolders;
    subfoldersCb.addEventListener("change", () => {
      plugin.updatePreferences({ includeSubfolders: subfoldersCb.checked });
    });
  }

  if (maxPagesInput) {
    maxPagesInput.value = String(prefs.maxPagesToInspect);
    maxPagesInput.addEventListener("change", () => {
      const parsed = Math.min(5, Math.max(1, parseInt(maxPagesInput.value, 10) || 2));
      maxPagesInput.value = String(parsed);
      plugin.updatePreferences({ maxPagesToInspect: parsed });
    });
  }

  if (filenameCb) {
    filenameCb.checked = prefs.enableFilenameFallback;
    filenameCb.addEventListener("change", () => {
      plugin.updatePreferences({ enableFilenameFallback: filenameCb.checked });
    });
  }

  if (batchTagCb) {
    batchTagCb.checked = prefs.applyBatchTag;
    batchTagCb.addEventListener("change", () => {
      plugin.updatePreferences({ applyBatchTag: batchTagCb.checked });
    });
  }

  if (tagPrefixInput) {
    tagPrefixInput.value = prefs.batchTagPrefix;
    tagPrefixInput.addEventListener("change", () => {
      plugin.updatePreferences({
        batchTagPrefix: tagPrefixInput.value.trim() || "pdf-importer",
      });
    });
  }
}

// Zotero injects plugin preference panes dynamically after the Settings window has
// already loaded, so initialize immediately if the DOM is ready.
if (document.getElementById("zpi-pref-mode")) {
  initPreferencesPane();
} else {
  window.addEventListener("DOMContentLoaded", initPreferencesPane, { once: true });
  window.addEventListener("load", initPreferencesPane, { once: true });
}
