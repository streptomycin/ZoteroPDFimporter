import type {
  AttachmentMode,
  ImportRunSummary,
  LibraryScopeOption,
  MatchCategory,
  MatchRecord,
  MatchSummaryCounts,
} from "../types";
import type { DialogBridge } from "../zotero/dialog-bridge";

type TabId = MatchCategory;

interface DialogState {
  bridge: DialogBridge;
  folderPath: string;
  includeSubfolders: boolean;
  maxPagesToInspect: number;
  enableFilenameFallback: boolean;
  applyBatchTag: boolean;
  batchTagPrefix: string;
  attachmentMode: AttachmentMode;
  scopes: LibraryScopeOption[];
  selectedScopeId: string;
  activeTab: TabId;
  filterText: string;
  records: MatchRecord[];
  counts: MatchSummaryCounts;
  busy: boolean;
  lastSummary: ImportRunSummary | null;
}

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`Missing required dialog element #${id}`);
  }
  return node as T;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sourceLabel(source: MatchRecord["pdf"]["extraction"]["source"]): string {
  switch (source) {
    case "xmp":
      return "XMP";
    case "pdf-info":
      return "PDF Info";
    case "page1-link":
      return "Page 1 Link";
    case "page1-header":
      return "Page 1 Header";
    case "front-text":
      return "Front Pages";
    case "filename":
      return "Filename";
    default:
      return "None";
  }
}

function makeEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function initDialog(): void {
  try {
    const win = window as any;
    const arg0 = win.arguments?.[0];
    const bridge = (arg0?.wrappedJSObject ??
      arg0 ??
      win.opener?.Zotero?.ZoteroPDFImporter?.createDialogBridge?.()) as DialogBridge | undefined;
    if (!bridge) {
      el("status-text").textContent =
        "Initialization error: Dialog bridge not supplied. Please reopen from Tools → Import PDFs by DOI.";
      return;
    }

    mountDialog(bridge);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = document.getElementById("status-text");
    if (status) {
      status.textContent = `Initialization error: ${msg}`;
    }
  }
}

function mountDialog(bridge: DialogBridge): void {

  const initial = bridge.getInitialState();
  const state: DialogState = {
    bridge,
    folderPath: initial.preferences.defaultFolder,
    includeSubfolders: initial.preferences.includeSubfolders,
    maxPagesToInspect: initial.preferences.maxPagesToInspect,
    enableFilenameFallback: initial.preferences.enableFilenameFallback,
    applyBatchTag: initial.preferences.applyBatchTag,
    batchTagPrefix: initial.preferences.batchTagPrefix,
    attachmentMode: initial.preferences.attachmentMode,
    scopes: initial.scopes,
    selectedScopeId: initial.defaultScopeId,
    activeTab: "attach_existing",
    filterText: "",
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
    busy: false,
    lastSummary: null,
  };

  // Populate version label
  el("version-badge").textContent = `v${initial.version}`;

  // Populate initial control values
  const folderInput = el<HTMLInputElement>("folder-input");
  const subfoldersCheckbox = el<HTMLInputElement>("subfolders-checkbox");
  const scopeSelect = el<HTMLSelectElement>("scope-select");
  const modeSelect = el<HTMLSelectElement>("mode-select");
  const filterInput = el<HTMLInputElement>("filter-input");
  const batchTagCheckbox = el<HTMLInputElement>("batch-tag-checkbox");

  folderInput.value = state.folderPath;
  subfoldersCheckbox.checked = state.includeSubfolders;
  modeSelect.value = state.attachmentMode;
  batchTagCheckbox.checked = state.applyBatchTag;

  scopeSelect.replaceChildren();
  for (const sc of state.scopes) {
    const opt = document.createElement("option");
    opt.value = sc.id;
    opt.textContent = sc.label;
    if (!sc.editable) {
      opt.disabled = true;
    }
    scopeSelect.appendChild(opt);
  }
  scopeSelect.value = state.selectedScopeId;

  function getSelectedScope(): LibraryScopeOption | undefined {
    return state.scopes.find((s) => s.id === state.selectedScopeId) ?? state.scopes[0];
  }

  function updateModeWarning(): void {
    const scope = getSelectedScope();
    const warnEl = el("group-link-warning");
    if (scope?.isGroup && state.attachmentMode === "link") {
      warnEl.hidden = false;
    } else {
      warnEl.hidden = true;
    }
  }

  function getFilteredRecordsForTab(tab: TabId): MatchRecord[] {
    const q = state.filterText.trim().toLowerCase();
    return state.records.filter((rec) => {
      if (rec.category !== tab) return false;
      if (!q) return true;
      const haystacks = [
        rec.pdf.relativePath,
        rec.pdf.extraction.doi ?? "",
        rec.reason,
        ...rec.matchedReferences.map((r) => `${r.title} ${r.creators} ${r.year}`),
      ];
      return haystacks.some((h) => h.toLowerCase().includes(q));
    });
  }

  function updateTabCounts(): void {
    el("count-attach_existing").textContent = String(state.counts.attachExisting);
    el("count-unmatched_with_doi").textContent = String(state.counts.unmatchedWithDoi);
    el("count-already_attached").textContent = String(state.counts.alreadyAttached);
    el("count-no_doi").textContent = String(state.counts.noDoi);
    el("count-error").textContent = String(state.counts.errors);

    const tabs = document.querySelectorAll<HTMLButtonElement>(".tab-btn");
    tabs.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === state.activeTab);
    });
  }

  function updateActionButtons(): void {
    const selectedAttach = state.records.filter(
      (r) => r.selected && r.category === "attach_existing",
    ).length;
    const selectedNew = state.records.filter(
      (r) => r.selected && (r.category === "unmatched_with_doi" || r.category === "no_doi"),
    ).length;
    const totalSelected = selectedAttach + selectedNew;

    const scanBtn = el<HTMLButtonElement>("scan-btn");
    const cancelBtn = el<HTMLButtonElement>("cancel-btn");
    const importBtn = el<HTMLButtonElement>("import-btn");
    const exportCsvBtn = el<HTMLButtonElement>("export-csv-btn");
    const exportJsonBtn = el<HTMLButtonElement>("export-json-btn");

    const scope = getSelectedScope();
    const invalidGroupLink = Boolean(scope?.isGroup && state.attachmentMode === "link");

    scanBtn.disabled = state.busy || !state.folderPath.trim();
    cancelBtn.hidden = !state.busy;
    importBtn.disabled =
      state.busy || totalSelected === 0 || !scope?.editable || invalidGroupLink;
    importBtn.textContent =
      totalSelected > 0
        ? `Import Selected (${totalSelected})`
        : "Import Selected";

    exportCsvBtn.hidden = state.lastSummary === null;
    exportJsonBtn.hidden = state.lastSummary === null;

    const tabSupportsSelection =
      state.activeTab === "attach_existing" ||
      state.activeTab === "unmatched_with_doi" ||
      state.activeTab === "no_doi";
    el<HTMLButtonElement>("select-all-btn").disabled = state.busy || !tabSupportsSelection;
    el<HTMLButtonElement>("deselect-all-btn").disabled = state.busy || !tabSupportsSelection;

    el("selection-summary").textContent =
      totalSelected > 0
        ? `Selected: ${selectedAttach} to attach to existing, ${selectedNew} to import as new`
        : "No items selected for import";
  }

  function renderEmptyRow(contentNodes: Array<Node | string>): HTMLTableRowElement {
    const tr = makeEl("tr", "empty-row");
    const td = makeEl("td");
    td.colSpan = 5;
    for (const part of contentNodes) {
      td.appendChild(typeof part === "string" ? document.createTextNode(part) : part);
    }
    tr.appendChild(td);
    return tr;
  }

  function renderRefList(refs: MatchRecord["matchedReferences"]): DocumentFragment {
    const frag = document.createDocumentFragment();
    for (const r of refs) {
      const refItem = makeEl("div", "ref-item");
      refItem.appendChild(makeEl("strong", undefined, r.title));
      const metaText = [r.creators, r.year].filter(Boolean).join(" • ") || r.key;
      refItem.appendChild(makeEl("div", "muted", metaText));
      frag.appendChild(refItem);
    }
    return frag;
  }

  function renderTable(): void {
    updateTabCounts();
    updateActionButtons();
    updateModeWarning();

    const tbody = el("results-tbody");
    const visible = getFilteredRecordsForTab(state.activeTab);

    if (state.records.length === 0) {
      tbody.replaceChildren(
        renderEmptyRow([
          "Select a folder containing PDFs and click ",
          makeEl("strong", undefined, "Scan Folder"),
          " to preview matches before modifying your Zotero library.",
        ]),
      );
      return;
    }

    if (visible.length === 0) {
      const suffix = state.filterText.trim() ? " match your filter" : "";
      tbody.replaceChildren(renderEmptyRow([`No PDFs in this category${suffix}.`]));
      return;
    }

    const selectable =
      state.activeTab === "attach_existing" ||
      state.activeTab === "unmatched_with_doi" ||
      state.activeTab === "no_doi";

    const rows: HTMLTableRowElement[] = [];

    for (const rec of visible) {
      const tr = makeEl("tr", rec.selected ? "row-selected" : undefined);

      // 1. Checkbox column
      const tdCheck = makeEl("td", "col-check");
      if (selectable) {
        const cb = makeEl("input", "row-checkbox");
        cb.type = "checkbox";
        cb.dataset.recordId = rec.id;
        cb.checked = rec.selected;
        cb.disabled = state.busy;
        cb.addEventListener("change", () => {
          rec.selected = cb.checked;
          tr.classList.toggle("row-selected", rec.selected);
          updateActionButtons();
        });
        tdCheck.appendChild(cb);
      } else {
        tdCheck.appendChild(makeEl("span", "muted", "—"));
      }
      tr.appendChild(tdCheck);

      // 2. File column
      const tdFile = makeEl("td", "col-file");
      const fileNameDiv = makeEl("div", "file-name", rec.pdf.relativePath);
      fileNameDiv.title = rec.pdf.filePath;
      tdFile.appendChild(fileNameDiv);
      tdFile.appendChild(makeEl("div", "muted", formatBytes(rec.pdf.sizeBytes)));
      tr.appendChild(tdFile);

      // 3. DOI column
      const tdDoi = makeEl("td", "col-doi");
      if (rec.pdf.extraction.doi) {
        tdDoi.appendChild(makeEl("div", "doi-value", rec.pdf.extraction.doi));
        const pillRow = makeEl("div", "pill-row");
        pillRow.appendChild(makeEl("span", "pill pill-source", sourceLabel(rec.pdf.extraction.source)));
        pillRow.appendChild(
          makeEl(
            "span",
            `pill pill-conf-${rec.pdf.extraction.confidence}`,
            rec.pdf.extraction.confidence,
          ),
        );
        tdDoi.appendChild(pillRow);
      } else {
        tdDoi.appendChild(makeEl("span", "muted", "—"));
      }
      if (rec.pdf.extraction.warnings.length > 0) {
        tdDoi.appendChild(makeEl("div", "warning-note", rec.pdf.extraction.warnings.join(" ")));
      }
      tr.appendChild(tdDoi);

      // 4. Target / action column
      const tdTarget = makeEl("td", "col-target");
      if (rec.category === "attach_existing") {
        tdTarget.appendChild(renderRefList(rec.targetReferences));
        if (rec.hasBrokenAttachment) {
          tdTarget.appendChild(
            makeEl("span", "pill pill-warn", "Broken attachment detected → adds new PDF"),
          );
        }
      } else if (rec.category === "already_attached") {
        tdTarget.appendChild(renderRefList(rec.alreadyAttachedReferences));
      } else if (rec.category === "unmatched_with_doi") {
        tdTarget.appendChild(
          makeEl("span", "action-hint", "Will create new reference via DOI lookup & attach PDF"),
        );
      } else if (rec.category === "no_doi") {
        tdTarget.appendChild(
          makeEl("span", "action-hint", "Will import PDF & run Zotero metadata recognition"),
        );
      } else {
        tdTarget.appendChild(makeEl("span", "error-text", rec.pdf.error ?? "Error"));
      }
      tr.appendChild(tdTarget);

      // 5. Status column
      const tdStatus = makeEl("td", "col-status");
      tdStatus.appendChild(makeEl("div", "status-note", rec.reason));
      tr.appendChild(tdStatus);

      rows.push(tr);
    }

    tbody.replaceChildren(...rows);
  }

  function setProgress(current: number, total: number, message: string): void {
    const bar = el<HTMLProgressElement>("progress-bar");
    const statusText = el("status-text");
    statusText.textContent = message;
    if (total > 0) {
      bar.hidden = false;
      bar.max = total;
      bar.value = Math.min(current, total);
    } else if (state.busy) {
      bar.hidden = false;
      bar.removeAttribute("value");
    } else {
      bar.hidden = true;
    }
  }

  // Event wiring
  el("browse-btn").addEventListener("click", async () => {
    const chosen = await state.bridge.pickFolder(window);
    if (chosen) {
      state.folderPath = chosen;
      folderInput.value = chosen;
      updateActionButtons();
    }
  });

  folderInput.addEventListener("input", () => {
    state.folderPath = folderInput.value;
    updateActionButtons();
  });

  subfoldersCheckbox.addEventListener("change", () => {
    state.includeSubfolders = subfoldersCheckbox.checked;
  });

  scopeSelect.addEventListener("change", () => {
    state.selectedScopeId = scopeSelect.value;
    updateModeWarning();
    updateActionButtons();
  });

  modeSelect.addEventListener("change", () => {
    state.attachmentMode = modeSelect.value === "link" ? "link" : "import";
    state.bridge.savePreferences({ attachmentMode: state.attachmentMode });
    updateModeWarning();
    updateActionButtons();
  });

  batchTagCheckbox.addEventListener("change", () => {
    state.applyBatchTag = batchTagCheckbox.checked;
    state.bridge.savePreferences({ applyBatchTag: state.applyBatchTag });
  });

  filterInput.addEventListener("input", () => {
    state.filterText = filterInput.value;
    renderTable();
  });

  document.querySelectorAll<HTMLButtonElement>(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeTab = btn.dataset.tab as TabId;
      renderTable();
    });
  });

  el("select-all-btn").addEventListener("click", () => {
    for (const rec of getFilteredRecordsForTab(state.activeTab)) {
      rec.selected = true;
    }
    renderTable();
  });

  el("deselect-all-btn").addEventListener("click", () => {
    for (const rec of getFilteredRecordsForTab(state.activeTab)) {
      rec.selected = false;
    }
    renderTable();
  });

  el("cancel-btn").addEventListener("click", () => {
    state.bridge.cancelActiveOperation();
    el("status-text").textContent = "Cancelling...";
  });

  el("scan-btn").addEventListener("click", async () => {
    const scope = getSelectedScope();
    if (!scope || !state.folderPath.trim()) return;

    state.busy = true;
    state.lastSummary = null;
    updateActionButtons();
    setProgress(0, 0, "Starting scan...");

    try {
      const response = await state.bridge.runScan(
        {
          folderPath: state.folderPath.trim(),
          includeSubfolders: state.includeSubfolders,
          scope,
          maxPagesToInspect: state.maxPagesToInspect,
          enableFilenameFallback: state.enableFilenameFallback,
        },
        (evt) => {
          setProgress(evt.current, evt.total, evt.message);
        },
      );

      state.busy = false;
      if (!response.cancelled) {
        state.records = response.records;
        state.counts = response.counts;

        // Auto-focus the most useful non-empty tab
        if (response.counts.attachExisting > 0) {
          state.activeTab = "attach_existing";
        } else if (response.counts.unmatchedWithDoi > 0) {
          state.activeTab = "unmatched_with_doi";
        } else if (response.counts.noDoi > 0) {
          state.activeTab = "no_doi";
        } else if (response.counts.alreadyAttached > 0) {
          state.activeTab = "already_attached";
        }

        const secs = (response.durationMs / 1000).toFixed(1);
        setProgress(
          0,
          0,
          `Scan complete in ${secs}s: ${response.counts.total} PDF(s) scanned against ${response.libraryReferencesWithDoiCount} Zotero reference(s) with DOIs.`,
        );
      } else {
        setProgress(0, 0, "Scan cancelled.");
      }
      renderTable();
    } catch (err) {
      state.busy = false;
      const msg = err instanceof Error ? err.message : String(err);
      setProgress(0, 0, `Scan failed: ${msg}`);
      renderTable();
    }
  });

  el("import-btn").addEventListener("click", async () => {
    const scope = getSelectedScope();
    if (!scope) return;

    const selectedCount = state.records.filter((r) => r.selected).length;
    if (selectedCount === 0) return;

    state.busy = true;
    updateActionButtons();
    setProgress(0, selectedCount, `Importing ${selectedCount} PDF(s)...`);

    try {
      const summary = await state.bridge.runImport(
        {
          records: state.records,
          folderPath: state.folderPath.trim(),
          scope,
          attachmentMode: state.attachmentMode,
          applyBatchTag: state.applyBatchTag,
          batchTagPrefix: state.batchTagPrefix,
        },
        (evt) => {
          setProgress(evt.current, evt.total, evt.message);
        },
      );

      state.busy = false;
      state.lastSummary = summary;

      // Mark successfully processed items as unselected to prevent accidental double-clicks
      const processedPaths = new Set(
        summary.records
          .filter((r) => r.action !== "failed" && r.action !== "skipped")
          .map((r) => r.filePath),
      );
      for (const rec of state.records) {
        if (processedPaths.has(rec.pdf.filePath)) {
          rec.selected = false;
        }
      }

      setProgress(
        0,
        0,
        `Import finished: ${summary.attachedCount} attached to existing, ${summary.createdCount} new reference(s) created, ${summary.failedCount} failed. You can export an audit report below.`,
      );
      renderTable();
    } catch (err) {
      state.busy = false;
      const msg = err instanceof Error ? err.message : String(err);
      setProgress(0, 0, `Import failed: ${msg}`);
      renderTable();
    }
  });

  el("export-csv-btn").addEventListener("click", async () => {
    if (!state.lastSummary) return;
    const saved = await state.bridge.exportReport(window, state.lastSummary, "csv");
    if (saved) {
      el("status-text").textContent = `CSV audit report saved to ${saved}`;
    }
  });

  el("export-json-btn").addEventListener("click", async () => {
    if (!state.lastSummary) return;
    const saved = await state.bridge.exportReport(window, state.lastSummary, "json");
    if (saved) {
      el("status-text").textContent = `JSON audit report saved to ${saved}`;
    }
  });

  el("close-btn").addEventListener("click", () => {
    if (state.busy) {
      state.bridge.cancelActiveOperation();
    }
    window.close();
  });

  window.addEventListener("unload", () => {
    if (state.busy) {
      state.bridge.cancelActiveOperation();
    }
  });

  renderTable();
}

if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", initDialog, { once: true });
} else {
  initDialog();
}
