/**
 * DOI cleaning, validation, normalization, and text/filename extraction utilities.
 *
 * Follows CrossRef / DOI Foundation syntax rules (`10.<registrant>/<suffix>`) while
 * defensively handling common PDF text-extraction artifacts such as glued words,
 * URL wrappers, trailing punctuation, and unbalanced brackets.
 */

const DOI_PREFIX_RE = /^(?:(?:https?:\/\/)?(?:dx\.)?doi\.org\/|doi\s*:\s*|urn:doi:)/i;

// Matches candidate DOI strings in free text.
// Registrant codes are 4 to 9 digits starting with "10.".
const RAW_DOI_GLOBAL_RE =
  /(?:(?:https?:\/\/)?(?:dx\.)?doi\.org\/|doi\s*:\s*)?(10\.\d{4,9}\/[^\s"'<>|]+)/gi;

// Common words that PDF layout extraction frequently glues directly to the end of a DOI
// (e.g. "10.1038/s41586-020-2649-2Received" or "10.1016/j.cell.2020.01.001Published").
const GLUED_SUFFIX_RE =
  /(?<=[0-9a-z])(Received|Accepted|Published|Available|Copyright|Downloaded|Citation|Check|Article|Open|Original|Research|Correspondence|Supplementary|Abstract|Introduction|Keywords|Author|©|www\.|http)/;

const STRICT_DOI_RE = /^10\.\d{4,9}\/\S+$/;

/**
 * Strips unbalanced trailing brackets and trailing punctuation from a raw DOI candidate.
 */
function stripTrailingArtifacts(candidate: string): string {
  let value = candidate.trim();

  // Remove glued metadata words that start with a capital letter immediately after
  // a digit or lowercase letter when not part of a known SICI/all-caps code.
  const gluedMatch = GLUED_SUFFIX_RE.exec(value);
  if (gluedMatch && gluedMatch.index > 8) {
    value = value.slice(0, gluedMatch.index);
  }

  // Strip common trailing punctuation repeatedly
  let prev = "";
  while (value !== prev) {
    prev = value;
    value = value.replace(/[.,;:'"`!?*†‡§¶©®™\u2018\u2019\u201C\u201D\u00A0]+$/, "");

    // Strip unbalanced closing brackets/parentheses/braces
    const pairs: Array<[string, string]> = [
      ["(", ")"],
      ["[", "]"],
      ["{", "}"],
      ["<", ">"],
    ];
    for (const [open, close] of pairs) {
      if (value.endsWith(close)) {
        const opens = countChar(value, open);
        const closes = countChar(value, close);
        if (closes > opens) {
          value = value.slice(0, -1);
        }
      }
    }

    // Strip trailing slash
    if (value.endsWith("/")) {
      value = value.slice(0, -1);
    }
  }

  return value;
}

function countChar(str: string, ch: string): number {
  let count = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === ch) count++;
  }
  return count;
}

/**
 * Cleans and validates a raw DOI string, preserving original casing for display.
 * Returns null if the input is not a valid DOI.
 */
export function cleanDoi(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") {
    return null;
  }

  let value = raw.trim();
  if (!value) {
    return null;
  }

  // Strip surrounding angle brackets or quotes
  value = value.replace(/^[<"'([{]+/, "");

  // Strip known URL or label prefixes
  value = value.replace(DOI_PREFIX_RE, "").trim();

  // Handle URL query parameters or fragments appended to doi.org links
  const queryIndex = value.indexOf("?");
  if (queryIndex !== -1) {
    value = value.slice(0, queryIndex);
  }
  const hashIndex = value.indexOf("#");
  if (hashIndex !== -1) {
    value = value.slice(0, hashIndex);
  }

  // Decode percent-encoded characters safely (e.g. %2F -> /)
  if (value.includes("%")) {
    try {
      value = decodeURIComponent(value);
    } catch {
      // Keep original string if malformed percent-encoding
    }
  }

  // Remove internal soft hyphens or zero-width characters from PDF line wraps
  value = value.replace(/[\u00AD\u200B\u200C\u200D\uFEFF]/g, "");

  value = stripTrailingArtifacts(value);

  // Strip trailing file extensions occasionally attached in URLs or filenames
  value = value.replace(/\.(?:pdf|full|html|htm|xml|abstract)$/i, "");

  if (!STRICT_DOI_RE.test(value)) {
    return null;
  }

  // Ensure suffix after the first slash has at least 2 meaningful characters
  const slashIdx = value.indexOf("/");
  if (slashIdx === -1 || value.length - slashIdx - 1 < 2) {
    return null;
  }

  // Guard against overly long garbage captures (legitimate DOIs are rarely > 180 chars)
  if (value.length > 200) {
    return null;
  }

  return value;
}

/**
 * Returns the canonical lowercase DOI used for case-insensitive matching.
 */
export function normalizeDoi(raw: string | null | undefined): string | null {
  const cleaned = cleanDoi(raw);
  return cleaned ? cleaned.toLowerCase() : null;
}

/**
 * Finds all valid DOI occurrences in a block of text, returning match offsets and raw text.
 */
export interface RawDoiMatch {
  doi: string;
  normalized: string;
  raw: string;
  index: number;
  hasExplicitPrefix: boolean;
}

export function findDoisInText(text: string): RawDoiMatch[] {
  if (!text) return [];

  // Rejoin DOIs split across line breaks at a slash or hyphen after "10.xxxx/"
  const normalizedText = text.replace(
    /(10\.\d{4,9}\/[^\s]*?[-/])\r?\n\s*([A-Za-z0-9._;()/-]+)/g,
    "$1$2",
  );

  const results: RawDoiMatch[] = [];
  RAW_DOI_GLOBAL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = RAW_DOI_GLOBAL_RE.exec(normalizedText)) !== null) {
    const fullMatch = match[0];
    const doiPart = match[1];
    const cleaned = cleanDoi(doiPart);
    if (!cleaned) continue;

    const normalized = cleaned.toLowerCase();
    const hasExplicitPrefix = DOI_PREFIX_RE.test(fullMatch);

    results.push({
      doi: cleaned,
      normalized,
      raw: fullMatch,
      index: match.index,
      hasExplicitPrefix,
    });
  }

  return results;
}

/**
 * Extracts a DOI stored in Zotero's `Extra` field (e.g. `DOI: 10.1000/xyz123`).
 */
export function extractDoiFromExtra(extra: string | null | undefined): string | null {
  if (!extra) return null;
  const lines = extra.split(/\r?\n/);
  for (const line of lines) {
    const m = /^\s*DOI\s*:\s*(.+)$/i.exec(line);
    if (m) {
      const cleaned = normalizeDoi(m[1]);
      if (cleaned) return cleaned;
    }
  }
  return null;
}

/**
 * Attempts to extract a DOI encoded in a PDF filename, such as:
 *   - `10.1038_s41586-020-2649-2.pdf`
 *   - `Smith2020_10.1016_j.cell.2020.01.001.pdf`
 *   - `10.1126%2Fscience.abc1234.pdf`
 */
export function extractDoiFromFilename(fileName: string): string | null {
  if (!fileName) return null;
  const stem = fileName.replace(/\.pdf$/i, "");

  // Decode URL-encoded slashes first
  let decoded = stem;
  try {
    decoded = decodeURIComponent(stem);
  } catch {
    // ignore malformed sequences
  }

  // 1. Direct DOI with slash (rare on POSIX/Windows, possible after %2F decode)
  const directMatches = findDoisInText(decoded);
  if (directMatches.length > 0) {
    return directMatches[0].doi;
  }

  // 2. Underscore-substituted slash: `10.1038_s41586-020-2649-2`
  // Only convert the first underscore right after the registrant code `10.\d{4,9}`
  const underscoreMatch = /(10\.\d{4,9})_([A-Za-z0-9._;()/-]{2,150})/.exec(decoded);
  if (underscoreMatch) {
    const candidate = `${underscoreMatch[1]}/${underscoreMatch[2]}`;
    return cleanDoi(candidate);
  }

  return null;
}
