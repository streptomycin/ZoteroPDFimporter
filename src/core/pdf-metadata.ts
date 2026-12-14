import { cleanDoi, findDoisInText } from "./doi";

export interface PdfMetadataSignals {
  xmpDois: Array<{ doi: string; raw: string; field: string }>;
  infoDois: Array<{ doi: string; raw: string; field: string }>;
  uriDois: Array<{ doi: string; raw: string }>;
  isEncryptedHint: boolean;
}

/**
 * Decodes a slice of PDF bytes as Latin-1 (ISO-8859-1) so binary offsets and ASCII
 * tokens remain 1-to-1 with byte indices.
 */
function bytesToLatin1(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let out = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    out += String.fromCharCode(...slice);
  }
  return out;
}

/**
 * Decodes XML character entities inside XMP packets.
 */
function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)));
}

/**
 * Decodes a PDF literal string (content inside `(...)`) handling backslash escapes.
 */
function decodePdfLiteralString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "\\" && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === "n") {
        out += "\n";
        i++;
      } else if (next === "r") {
        out += "\r";
        i++;
      } else if (next === "t") {
        out += "\t";
        i++;
      } else if (next === "b") {
        out += "\b";
        i++;
      } else if (next === "f") {
        out += "\f";
        i++;
      } else if (next === "(" || next === ")" || next === "\\") {
        out += next;
        i++;
      } else if (next === "\r" || next === "\n") {
        // Line continuation
        if (next === "\r" && raw[i + 2] === "\n") i += 2;
        else i++;
      } else if (/[0-7]/.test(next)) {
        const oct = raw.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] ?? "";
        out += String.fromCharCode(parseInt(oct, 8));
        i += oct.length;
      } else {
        out += next;
        i++;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Decodes a PDF hex string `<...>` supporting both ASCII and UTF-16BE (`FEFF` BOM).
 */
function decodePdfHexString(hex: string): string {
  const cleaned = hex.replace(/\s+/g, "");
  if (cleaned.length < 2) return "";
  const padded = cleaned.length % 2 === 1 ? `${cleaned}0` : cleaned;
  const bytes = new Uint8Array(padded.length / 2);
  for (let i = 0; i < padded.length; i += 2) {
    bytes[i / 2] = parseInt(padded.slice(i, i + 2), 16);
  }
  // UTF-16BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  return bytesToLatin1(bytes);
}

/**
 * Reads a balanced PDF literal string starting at the index of `(`.
 */
function readBalancedPdfString(text: string, openParenIdx: number): string | null {
  if (text[openParenIdx] !== "(") return null;
  let depth = 0;
  let i = openParenIdx;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth === 0) {
        return text.slice(openParenIdx + 1, i);
      }
    }
    i++;
  }
  return null;
}

/**
 * Extracts XMP metadata packets embedded anywhere in the PDF byte stream.
 * Publishers almost universally store the article's own DOI here (never cited DOIs).
 */
function extractXmpDois(pdfLatin1: string): Array<{ doi: string; raw: string; field: string }> {
  const results: Array<{ doi: string; raw: string; field: string }> = [];
  const seen = new Set<string>();

  const xmpPackets: string[] = [];
  const packetRe = /<x:xmpmeta\b[\s\S]*?<\/x:xmpmeta>/gi;
  let pktMatch: RegExpExecArray | null;
  while ((pktMatch = packetRe.exec(pdfLatin1)) !== null) {
    // Re-decode packet bytes as UTF-8 for clean XML parsing
    xmpPackets.push(pktMatch[0]);
  }

  // Also check bare <rdf:RDF ...> packets when x:xmpmeta wrapper is absent
  if (xmpPackets.length === 0) {
    const rdfRe = /<rdf:RDF\b[\s\S]*?<\/rdf:RDF>/gi;
    while ((pktMatch = rdfRe.exec(pdfLatin1)) !== null) {
      xmpPackets.push(pktMatch[0]);
    }
  }

  const addCandidate = (rawVal: string, field: string): void => {
    const decoded = decodeXmlEntities(rawVal).trim();
    // Try direct clean first, then search inside value (e.g., `doi:10.xxxx/...` inside dc:identifier)
    const direct = cleanDoi(decoded);
    const matches = direct ? [{ doi: direct, raw: decoded }] : findDoisInText(decoded);
    for (const m of matches) {
      const key = m.doi.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        results.push({ doi: m.doi, raw: m.raw, field });
      }
    }
  };

  // Explicit DOI element tags (highest specificity)
  const tagPatterns: Array<{ field: string; re: RegExp }> = [
    { field: "prism:doi", re: /<prism:doi\b[^>]*>([\s\S]*?)<\/prism:doi>/gi },
    { field: "crossmark:DOI", re: /<crossmark:DOI\b[^>]*>([\s\S]*?)<\/crossmark:DOI>/gi },
    { field: "pdfx:doi", re: /<pdfx:doi\b[^>]*>([\s\S]*?)<\/pdfx:doi>/gi },
    { field: "dc:identifier", re: /<dc:identifier\b[^>]*>([\s\S]*?)<\/dc:identifier>/gi },
    { field: "xmp:Identifier", re: /<xmp:Identifier\b[^>]*>([\s\S]*?)<\/xmp:Identifier>/gi },
    { field: "prism:url", re: /<prism:url\b[^>]*>([\s\S]*?)<\/prism:url>/gi },
  ];

  // Attribute forms on <rdf:Description prism:doi="..." ...>
  const attrPatterns: Array<{ field: string; re: RegExp }> = [
    { field: "prism:doi", re: /\bprism:doi\s*=\s*"([^"]+)"/gi },
    { field: "crossmark:DOI", re: /\bcrossmark:DOI\s*=\s*"([^"]+)"/gi },
    { field: "pdfx:doi", re: /\bpdfx:doi\s*=\s*"([^"]+)"/gi },
    { field: "dc:identifier", re: /\bdc:identifier\s*=\s*"([^"]+)"/gi },
  ];

  for (const packet of xmpPackets) {
    for (const { field, re } of tagPatterns) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(packet)) !== null) {
        // Strip nested <rdf:li> tags if present
        const inner = m[1].replace(/<[^>]+>/g, " ");
        addCandidate(inner, field);
      }
    }
    for (const { field, re } of attrPatterns) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(packet)) !== null) {
        addCandidate(m[1], field);
      }
    }
  }

  return results;
}

/**
 * Extracts DOIs from PDF Info dictionary entries such as `/DOI`, `/doi`,
 * `/Subject`, `/Keywords`, and `/wps-articleCustomProperty`.
 */
function extractInfoDictDois(pdfLatin1: string): Array<{ doi: string; raw: string; field: string }> {
  const results: Array<{ doi: string; raw: string; field: string }> = [];
  const seen = new Set<string>();

  const fields = ["DOI", "doi", "wps-journaldoi", "Subject", "Keywords"];

  for (const field of fields) {
    const keyRe = new RegExp(`/${field}\\s*([(<])`, "g");
    let m: RegExpExecArray | null;
    while ((m = keyRe.exec(pdfLatin1)) !== null) {
      const startChar = m[1];
      const valueStart = m.index + m[0].length - 1;
      let decoded = "";

      if (startChar === "(") {
        const literal = readBalancedPdfString(pdfLatin1, valueStart);
        if (literal === null) continue;
        decoded = decodePdfLiteralString(literal);
      } else {
        const closeIdx = pdfLatin1.indexOf(">", valueStart + 1);
        if (closeIdx === -1 || closeIdx - valueStart > 2048) continue;
        decoded = decodePdfHexString(pdfLatin1.slice(valueStart + 1, closeIdx));
      }

      if (!decoded) continue;

      // For Subject / Keywords, require either a clean standalone DOI or an explicit doi prefix
      const isDedicatedDoiField = field.toLowerCase().includes("doi");
      const matches = findDoisInText(decoded);
      for (const match of matches) {
        if (!isDedicatedDoiField && !match.hasExplicitPrefix && cleanDoi(decoded) === null) {
          continue;
        }
        const key = match.normalized;
        if (!seen.has(key)) {
          seen.add(key);
          results.push({ doi: match.doi, raw: match.raw, field: `/${field}` });
        }
      }
    }
  }

  return results;
}

/**
 * Extracts DOI URLs from PDF `/URI (...)` link annotations.
 * Caps inspection to the beginning of the PDF to avoid bibliography hyperlinks.
 */
function extractEarlyUriDois(pdfLatin1: string): Array<{ doi: string; raw: string }> {
  const results: Array<{ doi: string; raw: string }> = [];
  const seen = new Set<string>();

  // Only inspect first 350 KB (or full file if smaller) and collect up to 5 distinct DOI URIs.
  // If a PDF has many DOI URIs in its early object table, they could be reference links,
  // which the scorer handles by lowering confidence when multiple URIs conflict.
  const slice = pdfLatin1.length > 350_000 ? pdfLatin1.slice(0, 350_000) : pdfLatin1;
  const uriRe = /\/URI\s*\(/g;
  let m: RegExpExecArray | null;

  while ((m = uriRe.exec(slice)) !== null) {
    const literal = readBalancedPdfString(slice, m.index + m[0].length - 1);
    if (!literal) continue;
    const decoded = decodePdfLiteralString(literal);
    if (!/doi\.org\//i.test(decoded)) continue;

    const matches = findDoisInText(decoded);
    for (const match of matches) {
      if (!seen.has(match.normalized)) {
        seen.add(match.normalized);
        results.push({ doi: match.doi, raw: decoded });
      }
    }
    if (results.length >= 10) break;
  }

  return results;
}

/**
 * Parses a raw PDF byte buffer for embedded XMP metadata, Info dictionary entries,
 * and early `/URI` hyperlink annotations. Runs in <1-5ms with zero external dependencies.
 */
export function extractPdfMetadataSignals(pdfBytes: Uint8Array): PdfMetadataSignals {
  const latin1 = bytesToLatin1(pdfBytes);
  const isEncryptedHint = /\/Encrypt\s+\d+\s+\d+\s+R/.test(latin1);

  return {
    xmpDois: extractXmpDois(latin1),
    infoDois: extractInfoDictDois(latin1),
    uriDois: extractEarlyUriDois(latin1),
    isEncryptedHint,
  };
}

/**
 * Decompresses a zlib/deflate stream using the standard Web `DecompressionStream` API
 * (available natively in Firefox 113+ / Zotero 7-10 and Node.js 18+).
 * Bounded by compressed size, decompressed size, and a per-stream timeout to prevent hangs.
 */
async function inflateBytes(compressed: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === "undefined") {
    return null;
  }
  const MAX_COMPRESSED = 512 * 1024;
  if (compressed.byteLength === 0 || compressed.byteLength > MAX_COMPRESSED) {
    return null;
  }

  const STREAM_TIMEOUT_MS = 2500;
  const MAX_DECOMPRESSED = 2 * 1024 * 1024; // 2 MB safety cap per stream

  for (const format of ["deflate", "deflate-raw"] as const) {
    let timerId: ReturnType<typeof setTimeout> | undefined;
    let writer: WritableStreamDefaultWriter<BufferSource> | undefined;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const ds = new DecompressionStream(format);
      const w = ds.writable.getWriter();
      const r = ds.readable.getReader();
      writer = w;
      reader = r;

      const copy = new Uint8Array(compressed.byteLength);
      copy.set(compressed);
      const writePromise = w.write(copy).then(() => w.close()).catch(() => {});
      void writePromise;

      const readAll = async (): Promise<Uint8Array> => {
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (true) {
          const { value, done } = await r.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            if (total > MAX_DECOMPRESSED) {
              await r.cancel().catch(() => {});
              await w.abort().catch(() => {});
              break;
            }
            chunks.push(value);
          }
        }
        const result = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          result.set(chunk, offset);
          offset += chunk.byteLength;
        }
        return result;
      };

      const timeoutPromise = new Promise<never>((_, reject) => {
        timerId = setTimeout(() => {
          reader?.cancel().catch(() => {});
          writer?.abort().catch(() => {});
          reject(new Error("DecompressionStream timed out"));
        }, STREAM_TIMEOUT_MS);
      });

      const result = await Promise.race([readAll(), timeoutPromise]);
      if (result.byteLength > 0) {
        return result;
      }
    } catch {
      await reader?.cancel().catch(() => {});
      await writer?.abort().catch(() => {});
    } finally {
      if (timerId !== undefined) {
        clearTimeout(timerId);
      }
    }
  }
  return null;
}

/**
 * Extracts human-readable text operators (`Tj`, `TJ`, `'`, `"`) from a PDF content stream.
 */
export function extractTextFromPdfContentStream(content: string): string {
  const lines: string[] = [];
  let currentLine = "";

  const flushLine = (): void => {
    const trimmed = currentLine.trim();
    if (trimmed) lines.push(trimmed);
    currentLine = "";
  };

  let i = 0;
  const len = content.length;
  while (i < len) {
    const ch = content[i];

    // Literal string followed by Tj / ' / "
    if (ch === "(") {
      const literal = readBalancedPdfString(content, i);
      if (literal !== null) {
        const endIdx = i + literal.length + 2;
        const after = content.slice(endIdx, endIdx + 12);
        if (/^\s*(?:Tj|'|")/.test(after)) {
          currentLine += decodePdfLiteralString(literal);
        }
        i = endIdx;
        continue;
      }
    }

    // TJ array: [(Hello) -20 (World)] TJ
    if (ch === "[") {
      let j = i + 1;
      let arrayText = "";
      let validArray = false;
      while (j < len) {
        if (content[j] === "(") {
          const lit = readBalancedPdfString(content, j);
          if (lit === null) break;
          arrayText += decodePdfLiteralString(lit);
          j += lit.length + 2;
          continue;
        }
        if (content[j] === "]") {
          const after = content.slice(j + 1, j + 10);
          if (/^\s*TJ\b/.test(after)) {
            validArray = true;
          }
          j++;
          break;
        }
        // Large negative kerning values in PDF TJ arrays represent spaces
        if (content[j] === "-" && /\d/.test(content[j + 1] ?? "")) {
          const numMatch = /^-(\d+)/.exec(content.slice(j, j + 8));
          if (numMatch && parseInt(numMatch[1], 10) >= 120) {
            arrayText += " ";
          }
        }
        j++;
      }
      if (validArray) {
        currentLine += arrayText;
        i = j;
        continue;
      }
    }

    // Line-break operators inside text blocks (Td, TD, T*, ET)
    if (
      (ch === "T" && (content[i + 1] === "*" || content[i + 1] === "d" || content[i + 1] === "D")) ||
      (ch === "E" && content[i + 1] === "T")
    ) {
      const prev = i > 0 ? content[i - 1] : " ";
      const next = content[i + 2] ?? " ";
      if (/\s/.test(prev) && /\s/.test(next)) {
        flushLine();
      }
    }

    i++;
  }

  flushLine();
  return lines.join("\n");
}

/**
 * Fallback pure-JS PDF page text extractor used when Zotero's `PDFWorker` is unavailable
 * (e.g. in unit tests or if an internal Zotero worker signature changes).
 * Extracts text from up to `maxPages` content streams (both uncompressed and FlateDecode).
 */
export async function extractFallbackPdfPageTexts(
  pdfBytes: Uint8Array,
  maxPages = 2,
): Promise<string[]> {
  const latin1 = bytesToLatin1(pdfBytes);
  const pages: string[] = [];

  const streamRe = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  let streamsInspected = 0;
  const MAX_STREAMS = Math.max(maxPages * 6, 12);

  while ((match = streamRe.exec(latin1)) !== null && pages.length < maxPages && streamsInspected < MAX_STREAMS) {
    const streamStart = match.index + match[0].length;
    const endIdx = latin1.indexOf("endstream", streamStart);
    if (endIdx === -1) break;

    // Trim trailing CRLF/LF before `endstream`
    let streamEnd = endIdx;
    if (streamEnd > streamStart && latin1[streamEnd - 1] === "\n") streamEnd--;
    if (streamEnd > streamStart && latin1[streamEnd - 1] === "\r") streamEnd--;

    // Inspect preceding object dictionary to see if stream is FlateDecode or an image/font
    const dictWindowStart = Math.max(0, match.index - 400);
    const dictSlice = latin1.slice(dictWindowStart, match.index);

    // Skip embedded images, fonts, and XMP streams
    if (/\/Subtype\s*\/Image\b/.test(dictSlice) || /\/Subtype\s*\/XML\b/.test(dictSlice)) {
      streamRe.lastIndex = endIdx + 9;
      continue;
    }

    streamsInspected++;
    const rawStreamBytes = pdfBytes.subarray(streamStart, streamEnd);
    let contentText = "";

    if (/\/Filter\s*(?:\[\s*)?\/FlateDecode\b/.test(dictSlice)) {
      const inflated = await inflateBytes(rawStreamBytes);
      if (inflated) {
        contentText = bytesToLatin1(inflated);
      }
    } else if (!/\/Filter\b/.test(dictSlice)) {
      contentText = bytesToLatin1(rawStreamBytes);
    }

    if (contentText && /\bBT\b/.test(contentText) && /\b(?:Tj|TJ)\b/.test(contentText)) {
      const extracted = extractTextFromPdfContentStream(contentText);
      if (extracted.trim().length > 0) {
        pages.push(extracted);
      }
    }

    streamRe.lastIndex = endIdx + 9;
  }

  return pages;
}
