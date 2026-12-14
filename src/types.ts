export type AttachmentMode = "import" | "link";

export type DoiSource =
  | "xmp"
  | "pdf-info"
  | "page1-link"
  | "page1-header"
  | "front-text"
  | "filename"
  | "none";

export type DoiConfidence = "high" | "medium" | "low" | "none";

export interface DoiCandidate {
  doi: string;
  raw: string;
  source: DoiSource;
  confidence: DoiConfidence;
  score: number;
  reason: string;
  page?: number;
}

export interface DoiExtractionResult {
  doi: string | null;
  source: DoiSource;
  confidence: DoiConfidence;
  candidates: DoiCandidate[];
  warnings: string[];
}

export interface ScannedPdf {
  filePath: string;
  fileName: string;
  relativePath: string;
  sizeBytes: number;
  mtimeMs: number;
  sha256: string;
  extraction: DoiExtractionResult;
  error?: string;
}

export interface ExistingAttachmentInfo {
  itemID: number;
  key: string;
  title: string;
  contentType: string;
  fileExists: boolean;
  filePath: string | null;
  sizeBytes: number | null;
  sha256: string | null;
}

export interface ZoteroReferenceSummary {
  itemID: number;
  key: string;
  libraryID: number;
  title: string;
  creators: string;
  year: string;
  doi: string | null;
  extraDoi: string | null;
  pdfAttachments: ExistingAttachmentInfo[];
}

export type MatchCategory =
  | "attach_existing"
  | "already_attached"
  | "unmatched_with_doi"
  | "no_doi"
  | "error";

export interface MatchRecord {
  id: string;
  category: MatchCategory;
  pdf: ScannedPdf;
  matchedReferences: ZoteroReferenceSummary[];
  targetReferences: ZoteroReferenceSummary[];
  alreadyAttachedReferences: ZoteroReferenceSummary[];
  hasBrokenAttachment: boolean;
  selected: boolean;
  reason: string;
}

export interface MatchSummaryCounts {
  total: number;
  attachExisting: number;
  alreadyAttached: number;
  unmatchedWithDoi: number;
  noDoi: number;
  errors: number;
  withBrokenAttachments: number;
}

export interface LibraryScopeOption {
  id: string;
  type: "library" | "collection";
  libraryID: number;
  collectionID?: number;
  label: string;
  isGroup: boolean;
  editable: boolean;
}

export type ImportActionType =
  | "attached_to_existing"
  | "created_new_by_doi"
  | "created_new_recognized"
  | "skipped"
  | "failed";

export interface ImportActionRecord {
  timestamp: string;
  filePath: string;
  fileName: string;
  sha256: string;
  doi: string | null;
  doiSource: DoiSource;
  action: ImportActionType;
  attachmentMode: AttachmentMode;
  targetItemKey: string | null;
  targetItemTitle: string | null;
  attachmentKey: string | null;
  message: string;
}

export interface ImportRunSummary {
  startedAt: string;
  finishedAt: string;
  folderPath: string;
  scopeLabel: string;
  attachmentMode: AttachmentMode;
  attachedCount: number;
  createdCount: number;
  skippedCount: number;
  failedCount: number;
  records: ImportActionRecord[];
}

export interface ScanProgressEvent {
  phase: "discovering" | "indexing_library" | "analyzing_pdfs" | "matching" | "done" | "cancelled";
  current: number;
  total: number;
  currentFile?: string;
  message: string;
}

export interface ImportProgressEvent {
  current: number;
  total: number;
  currentFile?: string;
  message: string;
}
