import { extractDoiFromExtra, normalizeDoi } from "../core/doi";
import { sha256Hex } from "../core/hash";
import type {
  ExistingAttachmentInfo,
  LibraryScopeOption,
  ZoteroReferenceSummary,
} from "../types";

/**
 * Lists all available Zotero libraries and their collections for the Scope dropdown.
 */
export function listLibraryScopes(): {
  scopes: LibraryScopeOption[];
  defaultScopeId: string;
} {
  const scopes: LibraryScopeOption[] = [];
  const libraries = Zotero.Libraries.getAll() as any[];

  // Determine currently active library/collection in the main Zotero window
  let activeLibraryID: number = Zotero.Libraries.userLibraryID;
  let activeCollectionID: number | null = null;
  try {
    const pane = Zotero.getActiveZoteroPane?.();
    if (pane) {
      const selLib = pane.getSelectedLibraryID?.();
      if (typeof selLib === "number" && selLib > 0) {
        activeLibraryID = selLib;
      }
      const selCol = pane.getSelectedCollection?.();
      if (selCol && typeof selCol.id === "number") {
        activeCollectionID = selCol.id;
      }
    }
  } catch {
    // Fallback to user library
  }

  for (const lib of libraries) {
    // Skip feed libraries (read-only RSS feeds)
    if (lib.libraryType === "feed") continue;

    const isGroup = lib.libraryType === "group";
    const editable = Boolean(lib.editable);
    const libScopeId = `lib:${lib.libraryID}`;
    const suffix = editable ? "" : " (Read-only)";

    scopes.push({
      id: libScopeId,
      type: "library",
      libraryID: lib.libraryID,
      label: `${lib.name}${isGroup ? " [Group]" : ""}${suffix}`,
      isGroup,
      editable,
    });

    // Include collections under this library in hierarchical order
    try {
      const collections = (Zotero.Collections.getByLibrary(lib.libraryID, true) as any[]) ?? [];
      const byParent = new Map<number | null, any[]>();
      for (const col of collections) {
        if (col.deleted) continue;
        const parentKey = col.parentID ?? null;
        const list = byParent.get(parentKey) ?? [];
        list.push(col);
        byParent.set(parentKey, list);
      }

      const appendTree = (parentID: number | null, depth: number): void => {
        const children = byParent.get(parentID) ?? [];
        children.sort((a, b) => String(a.name).localeCompare(String(b.name)));
        for (const col of children) {
          const indent = "\u00A0\u00A0".repeat(depth);
          scopes.push({
            id: `col:${lib.libraryID}:${col.id}`,
            type: "collection",
            libraryID: lib.libraryID,
            collectionID: col.id,
            label: `${indent}↳ ${col.name} (${lib.name})`,
            isGroup,
            editable,
          });
          appendTree(col.id, depth + 1);
        }
      };

      appendTree(null, 1);
    } catch (err) {
      Zotero.debug(`[ZoteroPDFImporter] Could not list collections for library ${lib.libraryID}: ${err}`);
    }
  }

  // Default to the currently selected library (with collections selectable via dropdown)
  const preferredLibraryId = `lib:${activeLibraryID}`;
  const hasPreferred = scopes.some((s) => s.id === preferredLibraryId);
  const defaultScopeId = hasPreferred
    ? preferredLibraryId
    : activeCollectionID && scopes.some((s) => s.id === `col:${activeLibraryID}:${activeCollectionID}`)
      ? `col:${activeLibraryID}:${activeCollectionID}`
      : scopes[0]?.id ?? `lib:${Zotero.Libraries.userLibraryID}`;

  return { scopes, defaultScopeId };
}

/**
 * Formats a concise author summary (e.g. "Smith et al.") for display in the review table.
 */
function formatCreators(item: any): string {
  try {
    const creators = (item.getCreators?.() as any[]) ?? [];
    if (creators.length === 0) return "";
    const first = creators[0].lastName || creators[0].name || "";
    if (creators.length === 1) return first;
    if (creators.length === 2) {
      const second = creators[1].lastName || creators[1].name || "";
      return `${first} & ${second}`;
    }
    return `${first} et al.`;
  } catch {
    return "";
  }
}

function extractYear(item: any): string {
  try {
    const raw = String(item.getField?.("date", false, true) || item.getField?.("year") || "");
    const m = /\b(1[5-9]\d{2}|20\d{2}|21\d{2})\b/.exec(raw);
    return m ? m[1] : "";
  } catch {
    return "";
  }
}

/**
 * Loads lightweight DOI-indexed reference metadata from a Zotero library or collection.
 * Note: Existing PDF attachment SHA-256 hashes are populated lazily via
 * `hydrateAttachmentsForMatchedReferences()` so large libraries scan rapidly.
 */
export async function loadReferencesInScope(
  scope: LibraryScopeOption,
): Promise<{
  references: ZoteroReferenceSummary[];
  knownNormalizedDois: Set<string>;
}> {
  let items: any[] = [];

  if (scope.type === "collection" && scope.collectionID) {
    const col = Zotero.Collections.get(scope.collectionID);
    if (!col) {
      throw new Error(`Collection ${scope.collectionID} could not be found.`);
    }
    items = (col.getChildItems(false) as any[]) ?? [];
  } else {
    items = (await Zotero.Items.getAll(scope.libraryID, false, false, false)) ?? [];
  }

  const references: ZoteroReferenceSummary[] = [];
  const knownNormalizedDois = new Set<string>();

  for (const item of items) {
    if (!item || item.deleted || !item.isRegularItem?.()) {
      continue;
    }

    let rawDoi: string | null = null;
    try {
      const val = item.getField("DOI");
      if (val && typeof val === "string") rawDoi = val;
    } catch {
      // Some item types (e.g. certain artworks) do not have a DOI field
    }

    let extraDoi: string | null = null;
    try {
      const extra = item.getField("extra");
      if (extra && typeof extra === "string") {
        extraDoi = extractDoiFromExtra(extra);
      }
    } catch {
      // ignore
    }

    const normPrimary = normalizeDoi(rawDoi);
    const normExtra = normalizeDoi(extraDoi);
    if (normPrimary) knownNormalizedDois.add(normPrimary);
    if (normExtra) knownNormalizedDois.add(normExtra);

    // Only keep references that actually have a DOI (saves memory on huge libraries)
    if (!normPrimary && !normExtra) {
      continue;
    }

    references.push({
      itemID: item.id,
      key: item.key,
      libraryID: item.libraryID,
      title: String(item.getField?.("title") || "(Untitled)"),
      creators: formatCreators(item),
      year: extractYear(item),
      doi: normPrimary,
      extraDoi: normExtra,
      pdfAttachments: [],
    });
  }

  return { references, knownNormalizedDois };
}

/**
 * Populates `pdfAttachments` (existence check + SHA-256 hash) ONLY for references
 * whose DOI actually matched one or more scanned PDFs.
 *
 * This avoids hashing thousands of unrelated PDFs in Zotero storage!
 */
export async function hydrateAttachmentsForDois(
  references: ZoteroReferenceSummary[],
  candidateNormalizedDois: ReadonlySet<string>,
): Promise<void> {
  const hashCache = new Map<string, { sizeBytes: number; sha256: string }>();

  for (const ref of references) {
    const matchesPrimary = ref.doi !== null && candidateNormalizedDois.has(ref.doi);
    const matchesExtra = ref.extraDoi !== null && candidateNormalizedDois.has(ref.extraDoi);
    if (!matchesPrimary && !matchesExtra) {
      continue;
    }

    const item = Zotero.Items.get(ref.itemID);
    if (!item) continue;

    const attachmentIDs: number[] = item.getAttachments?.() ?? [];
    const attachments: ExistingAttachmentInfo[] = [];

    for (const attID of attachmentIDs) {
      const att = Zotero.Items.get(attID);
      if (!att || att.deleted) continue;

      const contentType = String(att.attachmentContentType || "");
      const title = String(att.getField?.("title") || "");
      const path = (await att.getFilePathAsync?.()) ?? null;

      // Only inspect PDF attachments (by MIME type or .pdf filename)
      const isPdf =
        contentType.toLowerCase() === "application/pdf" ||
        (path !== null && /\.pdf$/i.test(path)) ||
        /\.pdf$/i.test(title);

      if (!isPdf) continue;

      let fileExists = false;
      try {
        fileExists = Boolean(await att.fileExists?.());
      } catch {
        fileExists = path ? await IOUtils.exists(path).catch(() => false) : false;
      }

      let sizeBytes: number | null = null;
      let sha256: string | null = null;

      if (fileExists && path) {
        const cached = hashCache.get(path);
        if (cached) {
          sizeBytes = cached.sizeBytes;
          sha256 = cached.sha256;
        } else {
          try {
            const bytes = await IOUtils.read(path);
            sizeBytes = bytes.byteLength;
            sha256 = await sha256Hex(bytes);
            hashCache.set(path, { sizeBytes, sha256 });
          } catch (err) {
            Zotero.debug(`[ZoteroPDFImporter] Failed reading existing attachment ${path}: ${err}`);
            fileExists = false;
          }
        }
      }

      attachments.push({
        itemID: att.id,
        key: att.key,
        title,
        contentType: contentType || "application/pdf",
        fileExists,
        filePath: path,
        sizeBytes,
        sha256,
      });
    }

    ref.pdfAttachments = attachments;
  }
}
