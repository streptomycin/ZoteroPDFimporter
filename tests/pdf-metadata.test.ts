import { describe, expect, it } from "vitest";
import {
  extractFallbackPdfPageTexts,
  extractPdfMetadataSignals,
  extractTextFromPdfContentStream,
} from "../src/core/pdf-metadata";

function toBytes(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

async function compressDeflate(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("deflate");
  const writer = cs.writable.getWriter();
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const writeDone = writer.write(copy).then(() => writer.close());
  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  await writeDone;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((acc, a) => acc + a.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.byteLength;
  }
  return out;
}

describe("PDF metadata & stream parsing", () => {
  it("extracts DOIs from embedded XMP packets (tags and attributes)", () => {
    const fakePdf = `%PDF-1.7
1 0 obj
<< /Type /Metadata /Subtype /XML >>
stream
<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description xmlns:prism="http://prismstandard.org/namespaces/basic/2.0/">
      <prism:doi>10.1038/s41586-020-2649-2</prism:doi>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
endstream
endobj`;

    const signals = extractPdfMetadataSignals(toBytes(fakePdf));
    expect(signals.xmpDois).toHaveLength(1);
    expect(signals.xmpDois[0].doi).toBe("10.1038/s41586-020-2649-2");
    expect(signals.xmpDois[0].field).toBe("prism:doi");
  });

  it("extracts DOIs from PDF Info dictionary literal and UTF-16BE hex strings", () => {
    // UTF-16BE encoding of "10.1000/hexdoi"
    const text = "10.1000/hexdoi";
    let hex = "FEFF";
    for (let i = 0; i < text.length; i++) {
      hex += text.charCodeAt(i).toString(16).padStart(4, "0");
    }

    const fakePdf = `%PDF-1.6
2 0 obj
<< /Title (Sample Paper) /DOI <${hex}> /Subject (doi:10.1016/j.cell.2021.02.003) >>
endobj`;

    const signals = extractPdfMetadataSignals(toBytes(fakePdf));
    expect(signals.infoDois.map((d) => d.doi)).toEqual([
      "10.1000/hexdoi",
      "10.1016/j.cell.2021.02.003",
    ]);
  });

  it("extracts early /URI hyperlink annotations pointing to doi.org", () => {
    const fakePdf = `%PDF-1.7
3 0 obj
<< /Subtype /Link /A << /S /URI /URI (https://doi.org/10.1126/science.xyz9876) >> >>
endobj`;

    const signals = extractPdfMetadataSignals(toBytes(fakePdf));
    expect(signals.uriDois).toHaveLength(1);
    expect(signals.uriDois[0].doi).toBe("10.1126/science.xyz9876");
  });

  it("decompresses FlateDecode content streams and extracts Tj/TJ text", async () => {
    const streamContent = `BT
/F1 12 Tf
(Article Header) Tj
0 -14 Td
[(DOI: ) -150 (https://doi.org/10.1371/journal.pbio.3001234)] TJ
ET`;
    const compressed = await compressDeflate(toBytes(streamContent));

    const header = toBytes(
      `%PDF-1.7\n4 0 obj\n<< /Length ${compressed.byteLength} /Filter /FlateDecode >>\nstream\n`,
    );
    const footer = toBytes(`\nendstream\nendobj\n%%EOF`);
    const fullPdf = concatBytes(header, compressed, footer);

    const pages = await extractFallbackPdfPageTexts(fullPdf, 2);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain("Article Header");
    expect(pages[0]).toContain("https://doi.org/10.1371/journal.pbio.3001234");
  });

  it("parses escaped literal strings in PDF content streams", () => {
    const text = extractTextFromPdfContentStream(
      "BT (DOI: 10.1002/\\(SICI\\)test) Tj ET",
    );
    expect(text).toBe("DOI: 10.1002/(SICI)test");
  });
});
