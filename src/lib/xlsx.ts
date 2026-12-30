/*
 * Classeurs Excel (.xlsx) sans dépendance : écriture (une feuille, en-tête en gras, figé et filtrable,
 * largeurs de colonnes, nombres en nombres) et lecture de la première feuille (chaînes partagées ou
 * en ligne, nombres, booléens). Le format est un zip d'XML (Office Open XML) : écrit sans compression,
 * relu avec ou sans (DecompressionStream « deflate-raw » du navigateur).
 */
export type XlsxColumn<T> = { key: keyof T; header: string; width?: number };

/**
 * Refus de lecture d'un classeur : `code` stable, message français par défaut. Ce fichier est aussi chargé hors de
 * Vite (Playwright) : aucun import de "@/i18n" ici ; la traduction se fait dans xlsx-read.ts.
 */
export class XlsxError extends Error {
  readonly code: string;
  readonly params: Record<string, string>;
  constructor(code: string, message: string, params: Record<string, string> = {}) {
    super(message);
    this.name = "XlsxError";
    this.code = code;
    this.params = params;
  }
}

const enc = new TextEncoder();
const xmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  // Caractères de contrôle interdits en XML 1.0.
  // eslint-disable-next-line no-control-regex -- on les retire précisément
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

export function columnLetter(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export function columnIndex(ref: string): number {
  const letters = ref.replace(/[0-9]/g, "").toUpperCase();
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// ─── Zip (méthode « stored ») ───
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function zip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, 0, true);
    local.setUint32(14, crc, true); local.setUint32(18, f.data.length, true); local.setUint32(22, f.data.length, true); local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
    cd.setUint32(16, crc, true); cd.setUint32(20, f.data.length, true); cd.setUint32(24, f.data.length, true); cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let p = 0;
  for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}

// ─── Écriture ───
export function buildXlsx<T extends Record<string, unknown>>(rows: T[], columns: XlsxColumn<T>[], sheetName = "Données"): Uint8Array {
  const cell = (ref: string, v: unknown, style = 0) => {
    const s = style ? ` s="${style}"` : "";
    if (v === null || v === undefined || v === "") return "";
    if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"${s || ' s="2"'}><v>${v}</v></c>`;
    if (typeof v === "boolean") return `<c r="${ref}"${s} t="b"><v>${v ? 1 : 0}</v></c>`;
    return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(String(v))}</t></is></c>`;
  };
  const widths = columns.map((c) => c.width ?? Math.min(60, Math.max(10, c.header.length + 2,
    ...rows.slice(0, 500).map((r) => String(r[c.key] ?? "").length + 2))));
  const last = columnLetter(columns.length - 1);
  const header = `<row r="1">${columns.map((c, i) => cell(`${columnLetter(i)}1`, c.header, 1)).join("")}</row>`;
  const body = rows.map((r, n) => `<row r="${n + 2}">${columns.map((c, i) => cell(`${columnLetter(i)}${n + 2}`, r[c.key])).join("")}</row>`).join("");
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>
<sheetData>${header}${body}</sheetData>
<autoFilter ref="A1:${last}${rows.length + 1}"/>
</worksheet>`;
  return xlsxPackage(sheet, sheetName, `$A$1:$${last}$${rows.length + 1}`);
}

/** Paquet .xlsx d'une feuille (styles : 1 en-tête, 2 nombre, 3 gras, 4 nombre gras, 5 titre). */
function xlsxPackage(sheet: string, sheetName: string, filterRange: string | null): Uint8Array {
  const name = xmlEscape(sheetName.replace(/[\\/?*[\]:]/g, " ").slice(0, 31));
  const files = [
    { name: "[Content_Types].xml", xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
    { name: "_rels/.rels", xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: "xl/workbook.xml", xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets>${filterRange ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${name.replace(/'/g, "''")}'!${filterRange}</definedName></definedNames>` : ""}</workbook>` },
    { name: "xl/_rels/workbook.xml.rels", xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: "xl/styles.xml", xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.##"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF0062DB"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0062DB"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>` },
    { name: "xl/worksheets/sheet1.xml", xml: sheet },
  ];
  return zip(files.map((f) => ({ name: f.name, data: enc.encode(f.xml) })));
}

export type XlsxCell = { v: string | number | null | undefined; style?: 0 | 1 | 2 | 3 | 4 | 5 };

/** Feuille libre (documents) : grille de cellules, largeurs de colonnes, lignes figées facultatives. */
export function buildXlsxSheet(grid: XlsxCell[][], widths: number[], sheetName = "Document", freezeRows = 0): Uint8Array {
  const cell = (ref: string, c: XlsxCell) => {
    const v = c.v;
    if (v === null || v === undefined || v === "") return "";
    if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}" s="${c.style === 4 ? 4 : 2}"><v>${v}</v></c>`;
    return `<c r="${ref}"${c.style ? ` s="${c.style}"` : ""} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(String(v))}</t></is></c>`;
  };
  const body = grid.map((row, r) => `<row r="${r + 1}">${row.map((c, i) => cell(`${columnLetter(i)}${r + 1}`, c)).join("")}</row>`).join("");
  const pane = freezeRows > 0 ? `<pane ySplit="${freezeRows}" topLeftCell="A${freezeRows + 1}" activePane="bottomLeft" state="frozen"/>` : "";
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>
<sheetData>${body}</sheetData>
</worksheet>`;
  return xlsxPackage(sheet, sheetName, null);
}

/** Téléchargement d'un classeur déjà construit. */
export function downloadXlsx(bytes: Uint8Array, filename: string) {
  const blob = new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function exportToXLSX<T extends Record<string, unknown>>(rows: T[], columns: XlsxColumn<T>[], filename: string, sheetName?: string) {
  const bytes = buildXlsx(rows, columns, sheetName);
  const blob = new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ─── Lecture ───
type ZipLimits = { maxEntries: number; maxUncompressedBytes: number };

async function inflateRaw(data: Uint8Array, limit?: number): Promise<Uint8Array> {
  const ds = new DecompressionStream("deflate-raw");
  const stream = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(data); c.close(); } }).pipeThrough(ds as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  if (limit === undefined) return new Uint8Array(await new Response(stream).arrayBuffer());
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new XlsxError("too_large", "Le contenu du classeur dépasse la taille autorisée.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

export async function unzip(buf: ArrayBuffer, limits?: ZipLimits): Promise<Map<string, Uint8Array>> {
  const v = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new XlsxError("unreadable_archive", "Fichier Excel illisible (archive invalide)");
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  if (limits && (count > limits.maxEntries || v.getUint16(eocd + 4, true) !== 0 || v.getUint16(eocd + 6, true) !== 0)) {
    throw new XlsxError("too_many_files", "Ce classeur contient trop de fichiers ou utilise une archive fractionnée.");
  }
  const out = new Map<string, Uint8Array>();
  const dec = new TextDecoder();
  let expanded = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > eocd || v.getUint32(p, true) !== 0x02014b50) throw new XlsxError("bad_directory", "Répertoire Excel invalide.");
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const uncompressed = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true), extra = v.getUint16(p + 30, true), comment = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const end = p + 46 + nameLen + extra + comment;
    if (end > eocd || local + 30 > eocd || v.getUint32(local, true) !== 0x04034b50) throw new XlsxError("bad_entry", "Entrée Excel invalide.");
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    if (start + size > eocd) throw new XlsxError("truncated_entry", "Entrée Excel tronquée.");
    const raw = bytes.subarray(start, start + size);
    p = end;
    if (limits && (expanded + uncompressed > limits.maxUncompressedBytes || out.has(name))) {
      throw new XlsxError("too_large_or_duplicate", "Le contenu du classeur dépasse la taille autorisée ou contient une entrée dupliquée.");
    }
    const data = method === 0 ? raw : method === 8 ? await inflateRaw(raw, limits ? uncompressed : undefined) : null;
    if (limits && (!data || data.byteLength !== uncompressed)) throw new XlsxError("bad_compression", "Compression Excel invalide ou non prise en charge.");
    if (data) {
      expanded += data.byteLength;
      out.set(name, data);
    }
  }
  return out;
}

export type WorksheetLimits = ZipLimits & { maxRows: number; maxColumns: number };
type XlsxRowSource = { line: number; numericHeaders: string[] };

/** Première feuille, avec provenance des cellules numériques pour la lecture bornée. */
export async function readXlsx(buf: ArrayBuffer, limits?: WorksheetLimits): Promise<{
  headers: string[];
  records: Record<string, string>[];
  sources?: XlsxRowSource[];
}> {
  const files = await unzip(buf, limits);
  const dec = new TextDecoder();
  const parse = (name: string) => {
    const file = files.get(name);
    if (!file) return null;
    const text = dec.decode(file);
    if (limits && /<!DOCTYPE/i.test(text)) throw new XlsxError("xml_definition", "Le classeur contient une définition XML non admise.");
    const xml = new DOMParser().parseFromString(text, "application/xml");
    if (limits && xml.getElementsByTagName("parsererror").length) throw new XlsxError("unreadable_xml", "Le XML du classeur est illisible.");
    return xml;
  };
  const textOf = (el: Element) => Array.from(el.getElementsByTagName("t")).map((t) => t.textContent ?? "").join("");
  const shared = Array.from(parse("xl/sharedStrings.xml")?.getElementsByTagName("si") ?? []).map(textOf);
  // Première feuille du classeur (ordre du classeur, via ses relations).
  let sheetPath = "xl/worksheets/sheet1.xml";
  const wb = parse("xl/workbook.xml"), rels = parse("xl/_rels/workbook.xml.rels");
  const first = wb?.getElementsByTagName("sheet")[0];
  const rid = first?.getAttribute("r:id") ?? first?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
  const target = rid ? Array.from(rels?.getElementsByTagName("Relationship") ?? []).find((r) => r.getAttribute("Id") === rid)?.getAttribute("Target") : null;
  if (target) sheetPath = target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
  const sheet = parse(sheetPath);
  if (!sheet) throw new XlsxError("no_sheet", "Fichier Excel sans feuille lisible");
  const grid: string[][] = [];
  const numerics = new Map<number, number[]>();
  for (const row of Array.from(sheet.getElementsByTagName("row"))) {
    const assigned = row.getAttribute("r");
    const rowIndex = assigned ? Number(assigned) - 1 : grid.length;
    const r = Number.isFinite(rowIndex) && rowIndex >= 0 ? rowIndex : grid.length;
    if (limits && (!Number.isSafeInteger(r) || r >= limits.maxRows + 1 || grid[r])) throw new XlsxError("too_many_rows", "La première feuille contient trop de lignes ou une ligne invalide.");
    const cells: string[] = [];
    const numeric: number[] = [];
    let next = 0;
    for (const c of Array.from(row.getElementsByTagName("c"))) {
      const ref = c.getAttribute("r");
      const i = ref ? columnIndex(ref) : next;
      if (limits && (i < 0 || i >= limits.maxColumns || i in cells)) throw new XlsxError("too_many_columns", "La première feuille contient trop de colonnes ou une cellule invalide.");
      if (limits && c.getElementsByTagName("f").length) throw new XlsxError("formula_cell", "Cellule " + (ref ?? (columnLetter(i) + (r + 1))) + " : remplacez les formules par des valeurs.", { cell: ref ?? (columnLetter(i) + (r + 1)) });
      next = i + 1;
      const t = c.getAttribute("t");
      const val = c.getElementsByTagName("v")[0]?.textContent ?? "";
      if (limits && (!t || t === "n") && val !== "") numeric.push(i);
      cells[i] = t === "s" ? shared[Number(val)] ?? "" : t === "inlineStr" ? textOf(c) : t === "b" ? (val === "1" ? "oui" : "non") : val;
    }
    grid[r] = cells;
    if (limits) numerics.set(r,numeric);
  }
  const headers = (grid[0] ?? []).map((h) => String(h ?? "").trim());
  const named = headers.filter(Boolean);
  if (limits && new Set(named).size !== named.length) throw new XlsxError("duplicate_headers", "La première feuille contient des en-têtes dupliqués.");
  const records: Record<string, string>[] = [];
  const sources: XlsxRowSource[] = [];
  grid.slice(1).forEach((cells,index) => {
    if (limits && cells.some((cell,i) => cell.trim() && !headers[i])) throw new XlsxError("missing_header", "Une colonne renseignée est sans en-tête.");
    const record = Object.fromEntries(named.map((h) => [h,""]));
    headers.forEach((h,i) => {
      if (h) {
        const value = String(cells[i] ?? "");
        record[h] = limits ? value : value.trim();
      }
    });
    if (!Object.values(record).some(value => value.trim())) return;
    records.push(record);
    if (limits) sources.push({ line: index+2, numericHeaders: (numerics.get(index+1) ?? []).map(i => headers[i]).filter(Boolean) });
  });
  return limits ? { headers: named, records, sources } : { headers: named, records };
}
