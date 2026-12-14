import type {
  AttachmentMode,
  ImportActionRecord,
  ImportProgressEvent,
  ImportRunSummary,
  LibraryScopeOption,
  MatchRecord,
  ZoteroReferenceSummary,
} from "../types";
import type { ScanCancelToken } from "./scanner";

export interface ImportExecutionOptions {
  records: MatchRecord[];
  folderPath: string;
  scope: LibraryScopeOption;
  attachmentMode: AttachmentMode;
  applyBatchTag: boolean;
  batchTagPrefix: string;
  cancelToken: ScanCancelToken;
  onProgress?: (event: ImportProgressEvent) => void;
}

function makeBatchTag(prefix: string): string {
  const dateStr = new Date().toISOString().slice(0, 10);
  return `${prefix}:${dateStr}`;
}

async function applyTagIfEnabled(
  item: any,
  applyBatchTag: boolean,
  tag: string,
): Promise<void> {
  if (!applyBatchTag || !item || !tag) return;
  try {
    if (!item.hasTag?.(tag)) {
      item.addTag(tag);
      await item.saveTx();
    }
  } catch (err) {
    Zotero.debug(`[ZoteroPDFImporter] Could not add tag ${tag}: ${err}`);
  }
}

/**
 * Attaches a local PDF to a Zotero parent item (or standalone if `parentItemID` is null).
 * Strictly read-only on the source file. Never modifies or removes existing attachments.
 */
async function attachFile(params: {
  filePath: string;
  libraryID: number;
  parentItemID: number | null;
  attachmentMode: AttachmentMode;
}): Promise<any> {
  const lib = Zotero.Libraries.get(params.libraryID);
  const isGroup = lib?.libraryType === "group";

  if (params.attachmentMode === "link") {
    if (isGroup) {
      throw new Error(
        "Zotero does not allow linked file attachments in Group Libraries. Switch Attachment Mode to 'Stored Copy' to import into a Group Library.",
      );
    }
    return await Zotero.Attachments.linkFromFile({
      file: params.filePath,
      libraryID: params.libraryID,
      parentItemID: params.parentItemID ?? undefined,
    });
  }

  return await Zotero.Attachments.importFromFile({
    file: params.filePath,
    libraryID: params.libraryID,
    parentItemID: params.parentItemID ?? undefined,
  });
}

/**
 * Looks up bibliographic metadata for a DOI using Zotero's built-in Search Translators
 * (the exact same mechanism as Zotero's "Add Item by Identifier" wand).
 */
async function createParentItemFromDoi(
  doi: string,
  libraryID: number,
  collectionID?: number,
): Promise<any | null> {
  const search = new Zotero.Translate.Search();
  search.setIdentifier({ DOI: doi });

  const translators = await search.getTranslators();
  if (!translators || translators.length === 0) {
    return null;
  }
  search.setTranslator(translators);

  const createdItems = (await search.translate({ libraryID })) as any[];
  if (!createdItems || createdItems.length === 0) {
    return null;
  }

  const parentItem = createdItems[0];
  if (collectionID && parentItem && typeof parentItem.addToCollection === "function") {
    parentItem.addToCollection(collectionID);
    await parentItem.saveTx();
  }

  return parentItem;
}

/**
 * Fallback for unmatched PDFs when DOI metadata lookup is unavailable or for no-DOI PDFs:
 * imports/links the PDF as a standalone attachment, adds it to the target collection (if any),
 * and triggers Zotero's built-in `Zotero.RecognizeDocument.autoRecognizeItems`.
 */
async function importAndRecognizeStandalone(params: {
  filePath: string;
  libraryID: number;
  collectionID?: number;
  attachmentMode: AttachmentMode;
}): Promise<{ attachment: any; parentItem: any | null }> {
  const attachment = await attachFile({
    filePath: params.filePath,
    libraryID: params.libraryID,
    parentItemID: null,
    attachmentMode: params.attachmentMode,
  });

  if (params.collectionID && attachment && typeof attachment.addToCollection === "function") {
    attachment.addToCollection(params.collectionID);
    await attachment.saveTx();
  }

  let parentItem: any | null = null;
  try {
    if (Zotero.RecognizeDocument?.autoRecognizeItems) {
      await Zotero.RecognizeDocument.autoRecognizeItems([attachment]);
      // Reload attachment to see if Zotero attached it to a newly recognized parent
      const refreshed = Zotero.Items.get(attachment.id);
      if (refreshed?.parentItemID) {
        parentItem = Zotero.Items.get(refreshed.parentItemID);
        if (params.collectionID && parentItem && typeof parentItem.addToCollection === "function") {
          parentItem.addToCollection(params.collectionID);
          await parentItem.saveTx();
        }
      }
    }
  } catch (err) {
    Zotero.debug(`[ZoteroPDFImporter] Auto-recognize failed for ${params.filePath}: ${err}`);
  }

  return { attachment, parentItem };
}

/**
 * Executes all user-selected actions from the Scan & Review dialog.
 */
export async function executeImportPlan(
  options: ImportExecutionOptions,
): Promise<ImportRunSummary> {
  const startedAt = new Date().toISOString();
  const batchTag = makeBatchTag(options.batchTagPrefix);

  const selectedRecords = options.records.filter((r) => r.selected);
  const actionRecords: ImportActionRecord[] = [];
  let attachedCount = 0;
  let createdCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  if (!options.scope.editable) {
    throw new Error(`Target library "${options.scope.label}" is read-only.`);
  }

  for (let i = 0; i < selectedRecords.length; i++) {
    if (options.cancelToken.cancelled) break;

    const rec = selectedRecords[i];
    const pdf = rec.pdf;

    options.onProgress?.({
      current: i + 1,
      total: selectedRecords.length,
      currentFile: pdf.relativePath,
      message: `Processing ${i + 1} / ${selectedRecords.length}: ${pdf.fileName}`,
    });

    if (rec.category === "attach_existing") {
      // Attach as a NEW attachment to every matched reference missing this exact PDF.
      // Existing broken attachments are intentionally left untouched.
      for (const targetRef of rec.targetReferences as ZoteroReferenceSummary[]) {
        try {
          const att = await attachFile({
            filePath: pdf.filePath,
            libraryID: targetRef.libraryID,
            parentItemID: targetRef.itemID,
            attachmentMode: options.attachmentMode,
          });

          const parentObj = Zotero.Items.get(targetRef.itemID);
          await applyTagIfEnabled(parentObj, options.applyBatchTag, batchTag);

          attachedCount++;
          actionRecords.push({
            timestamp: new Date().toISOString(),
            filePath: pdf.filePath,
            fileName: pdf.fileName,
            sha256: pdf.sha256,
            doi: pdf.extraction.doi,
            doiSource: pdf.extraction.source,
            action: "attached_to_existing",
            attachmentMode: options.attachmentMode,
            targetItemKey: targetRef.key,
            targetItemTitle: targetRef.title,
            attachmentKey: att?.key ?? null,
            message: rec.hasBrokenAttachment
              ? "Added new PDF attachment alongside existing missing-file attachment."
              : "Attached PDF to existing reference.",
          });
        } catch (err) {
          failedCount++;
          actionRecords.push({
            timestamp: new Date().toISOString(),
            filePath: pdf.filePath,
            fileName: pdf.fileName,
            sha256: pdf.sha256,
            doi: pdf.extraction.doi,
            doiSource: pdf.extraction.source,
            action: "failed",
            attachmentMode: options.attachmentMode,
            targetItemKey: targetRef.key,
            targetItemTitle: targetRef.title,
            attachmentKey: null,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } else if (rec.category === "unmatched_with_doi" && pdf.extraction.doi) {
      try {
        const parentItem = await createParentItemFromDoi(
          pdf.extraction.doi,
          options.scope.libraryID,
          options.scope.collectionID,
        );

        if (parentItem) {
          const att = await attachFile({
            filePath: pdf.filePath,
            libraryID: options.scope.libraryID,
            parentItemID: parentItem.id,
            attachmentMode: options.attachmentMode,
          });
          await applyTagIfEnabled(parentItem, options.applyBatchTag, batchTag);

          createdCount++;
          actionRecords.push({
            timestamp: new Date().toISOString(),
            filePath: pdf.filePath,
            fileName: pdf.fileName,
            sha256: pdf.sha256,
            doi: pdf.extraction.doi,
            doiSource: pdf.extraction.source,
            action: "created_new_by_doi",
            attachmentMode: options.attachmentMode,
            targetItemKey: parentItem.key ?? null,
            targetItemTitle: String(parentItem.getField?.("title") || "(Untitled)"),
            attachmentKey: att?.key ?? null,
            message: `Created new reference from DOI ${pdf.extraction.doi} and attached PDF.`,
          });
        } else {
          // DOI translator returned nothing (e.g. offline or unregistered DOI) -> fallback
          const { attachment, parentItem: recognizedParent } = await importAndRecognizeStandalone({
            filePath: pdf.filePath,
            libraryID: options.scope.libraryID,
            collectionID: options.scope.collectionID,
            attachmentMode: options.attachmentMode,
          });
          await applyTagIfEnabled(recognizedParent ?? attachment, options.applyBatchTag, batchTag);

          createdCount++;
          actionRecords.push({
            timestamp: new Date().toISOString(),
            filePath: pdf.filePath,
            fileName: pdf.fileName,
            sha256: pdf.sha256,
            doi: pdf.extraction.doi,
            doiSource: pdf.extraction.source,
            action: "created_new_recognized",
            attachmentMode: options.attachmentMode,
            targetItemKey: recognizedParent?.key ?? attachment?.key ?? null,
            targetItemTitle: recognizedParent
              ? String(recognizedParent.getField?.("title") || "(Untitled)")
              : pdf.fileName,
            attachmentKey: attachment?.key ?? null,
            message: recognizedParent
              ? "DOI lookup returned no translator result; created reference via Zotero PDF recognition."
              : "DOI lookup returned no metadata; imported as standalone PDF attachment.",
          });
        }
      } catch (err) {
        failedCount++;
        actionRecords.push({
          timestamp: new Date().toISOString(),
          filePath: pdf.filePath,
          fileName: pdf.fileName,
          sha256: pdf.sha256,
          doi: pdf.extraction.doi,
          doiSource: pdf.extraction.source,
          action: "failed",
          attachmentMode: options.attachmentMode,
          targetItemKey: null,
          targetItemTitle: null,
          attachmentKey: null,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    } else if (rec.category === "no_doi") {
      try {
        const { attachment, parentItem } = await importAndRecognizeStandalone({
          filePath: pdf.filePath,
          libraryID: options.scope.libraryID,
          collectionID: options.scope.collectionID,
          attachmentMode: options.attachmentMode,
        });
        await applyTagIfEnabled(parentItem ?? attachment, options.applyBatchTag, batchTag);

        createdCount++;
        actionRecords.push({
          timestamp: new Date().toISOString(),
          filePath: pdf.filePath,
          fileName: pdf.fileName,
          sha256: pdf.sha256,
          doi: null,
          doiSource: "none",
          action: "created_new_recognized",
          attachmentMode: options.attachmentMode,
          targetItemKey: parentItem?.key ?? attachment?.key ?? null,
          targetItemTitle: parentItem
            ? String(parentItem.getField?.("title") || "(Untitled)")
            : pdf.fileName,
          attachmentKey: attachment?.key ?? null,
          message: parentItem
            ? "Imported PDF and retrieved metadata via Zotero PDF recognition."
            : "Imported as standalone PDF attachment (no metadata recognized).",
        });
      } catch (err) {
        failedCount++;
        actionRecords.push({
          timestamp: new Date().toISOString(),
          filePath: pdf.filePath,
          fileName: pdf.fileName,
          sha256: pdf.sha256,
          doi: null,
          doiSource: "none",
          action: "failed",
          attachmentMode: options.attachmentMode,
          targetItemKey: null,
          targetItemTitle: null,
          attachmentKey: null,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    } else {
      skippedCount++;
      actionRecords.push({
        timestamp: new Date().toISOString(),
        filePath: pdf.filePath,
        fileName: pdf.fileName,
        sha256: pdf.sha256,
        doi: pdf.extraction.doi,
        doiSource: pdf.extraction.source,
        action: "skipped",
        attachmentMode: options.attachmentMode,
        targetItemKey: null,
        targetItemTitle: null,
        attachmentKey: null,
        message: rec.reason,
      });
    }
  }

  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    folderPath: options.folderPath,
    scopeLabel: options.scope.label,
    attachmentMode: options.attachmentMode,
    attachedCount,
    createdCount,
    skippedCount,
    failedCount,
    records: actionRecords,
  };
}
