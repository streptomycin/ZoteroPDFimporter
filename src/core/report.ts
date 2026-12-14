import type { ImportRunSummary } from "../types";

function escapeCsvCell(value: string | null | undefined): string {
  const str = value ?? "";
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Formats an import run summary as an RFC-4180 CSV audit report.
 */
export function formatAuditReportCsv(summary: ImportRunSummary): string {
  const headers = [
    "timestamp",
    "action",
    "attachmentMode",
    "fileName",
    "filePath",
    "sha256",
    "doi",
    "doiSource",
    "targetItemKey",
    "targetItemTitle",
    "attachmentKey",
    "message",
  ];

  const lines: string[] = [headers.join(",")];
  for (const r of summary.records) {
    const row = [
      r.timestamp,
      r.action,
      r.attachmentMode,
      r.fileName,
      r.filePath,
      r.sha256,
      r.doi,
      r.doiSource,
      r.targetItemKey,
      r.targetItemTitle,
      r.attachmentKey,
      r.message,
    ].map(escapeCsvCell);
    lines.push(row.join(","));
  }

  return lines.join("\n") + "\n";
}

/**
 * Formats an import run summary as pretty-printed JSON.
 */
export function formatAuditReportJson(summary: ImportRunSummary): string {
  return JSON.stringify(summary, null, 2) + "\n";
}
