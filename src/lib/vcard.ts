// Cartes de visite : écrire et lire le format vCard (et MECARD, l'autre format des QR de contact). Aucune bibliothèque.

export type BusinessCard = {
  full_name: string;
  company?: string | null;
  position?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  website?: string | null;
};

const escapeValue = (value: string) => value.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");

/** vCard 3.0 : la version que lisent les téléphones Android et iPhone. Seules les informations présentes sont écrites. */
export function buildVCard(card: BusinessCard): string {
  const line = (name: string, value?: string | null) => (value?.trim() ? [`${name}:${escapeValue(value.trim())}`] : []);
  return ["BEGIN:VCARD", "VERSION:3.0", `N:;${escapeValue(card.full_name.trim())};;;`, ...line("FN", card.full_name), ...line("ORG", card.company), ...line("TITLE", card.position),
    ...line("TEL;TYPE=WORK,VOICE", card.phone), ...line("EMAIL;TYPE=WORK", card.email),
    ...(card.address?.trim() ? [`ADR;TYPE=WORK:;;${escapeValue(card.address.trim())};;;;`] : []),
    ...(card.website?.trim() ? [`URL:${card.website.trim()}`] : []), "END:VCARD", ""].join("\r\n");
}

/** Découpe sur un séparateur non précédé d'une barre oblique inverse, puis retire les échappements. */
function parts(value: string, separator = ";"): string[] {
  const out = [""];
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === "\\" && i + 1 < value.length) { const next = value[++i]; out[out.length - 1] += /n/i.test(next) ? "\n" : next; }
    else if (c === separator) out.push("");
    else out[out.length - 1] += c;
  }
  return out.map((p) => p.trim());
}

function quotedPrintable(value: string, charset: string): string {
  const bytes: number[] = [];
  const raw = new TextEncoder();
  for (let i = 0; i < value.length; i++) {
    const hex = value[i] === "=" ? /^[0-9a-f]{2}/i.exec(value.slice(i + 1)) : null;
    if (hex) { bytes.push(parseInt(hex[0], 16)); i += 2; } else bytes.push(...raw.encode(value[i]));
  }
  try { return new TextDecoder(charset).decode(new Uint8Array(bytes)); } catch { return new TextDecoder().decode(new Uint8Array(bytes)); }
}

const LIMITS = { full_name: 200, company: 200, position: 200, phone: 60, email: 200, address: 500, website: 300 } as const;

/** Une valeur lue vient d'un inconnu : une ligne de texte, de longueur bornée. */
function clean(card: Partial<Record<keyof BusinessCard, string>>): BusinessCard | null {
  const out: Record<string, string | null> = {};
  for (const [key, max] of Object.entries(LIMITS)) {
    // eslint-disable-next-line no-control-regex
    out[key] = card[key as keyof BusinessCard]?.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim().slice(0, max) || null;
  }
  const full_name = out.full_name ?? out.company ?? out.email ?? out.phone;
  return full_name ? { ...out, full_name } : null;
}

function readOne(lines: string[]): BusinessCard | null {
  const card: Partial<Record<keyof BusinessCard, string>> = {};
  const phones: { value: string; rank: number }[] = [];
  let name = "";
  for (const line of lines) {
    const colon = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
    if (colon < 0) continue;
    const [head, ...params] = line.slice(0, colon).toUpperCase().split(";");
    const key = head.replace(/^.*\./, ""); // « item1.TEL » des iPhone
    let value = line.slice(colon + 1).trim();
    if (params.some((p) => p.endsWith("QUOTED-PRINTABLE"))) value = quotedPrintable(value, params.find((p) => p.startsWith("CHARSET="))?.slice(8) ?? "utf-8");
    if (!value) continue;
    const set = (field: keyof BusinessCard, text: string) => { if (text.trim()) card[field] ??= text; };
    if (key === "FN") set("full_name", parts(value, "\0")[0]);
    else if (key === "N") { const [last = "", first = "", middle = ""] = parts(value); name = [first, middle, last].filter(Boolean).join(" "); }
    else if (key === "ORG") set("company", parts(value)[0]);
    else if (key === "TITLE") set("position", parts(value, "\0")[0]);
    else if (key === "EMAIL") set("email", parts(value, "\0")[0].replace(/^mailto:/i, ""));
    else if (key === "ADR") set("address", parts(value).filter(Boolean).join(", "));
    else if (key === "URL") set("website", parts(value, "\0")[0]);
    else if (key === "TEL") {
      const kind = params.join(";");
      phones.push({ value: value.replace(/^tel:/i, "").replace(/;.*$/, ""), rank: /FAX|PAGER/.test(kind) ? 2 : /CELL/.test(kind) ? 0 : 1 });
    }
  }
  const phone = phones.sort((a, b) => a.rank - b.rank)[0]?.value;
  return clean({ ...card, full_name: card.full_name ?? name, phone });
}

function readMecard(text: string): BusinessCard | null {
  const card: Partial<Record<keyof BusinessCard, string>> = {};
  const fields: Record<string, keyof BusinessCard> = { N: "full_name", ORG: "company", TITLE: "position", TEL: "phone", EMAIL: "email", ADR: "address", URL: "website" };
  // Le séparateur échappé reste échappé jusqu'à la lecture de chaque champ.
  for (const field of text.slice(7).match(/(?:\\.|[^;\\])+/gs) ?? []) {
    const colon = field.indexOf(":"), key = fields[field.slice(0, colon).toUpperCase()];
    if (colon < 0 || !key) continue;
    const value = parts(field.slice(colon + 1), ",");
    card[key] ??= key === "full_name" ? value.reverse().filter(Boolean).join(" ") : value.filter(Boolean).join(", ");
  }
  return clean(card);
}

/** Cartes contenues dans un QR ou un fichier ; tableau vide si le texte n'en contient pas. */
export function readCards(text: string): BusinessCard[] {
  const source = text.replace(/^\uFEFF/, "").trim();
  if (/^MECARD:/i.test(source)) return [readMecard(source)].filter((c) => c !== null);
  const cards: BusinessCard[] = [];
  // Une ligne trop longue se poursuit sur la suivante : après un blanc, ou après « = » en quoted-printable.
  const lines: string[] = [];
  for (const line of source.split(/\r\n|\r|\n/)) {
    const last = lines[lines.length - 1];
    if (last !== undefined && /^[ \t]/.test(line)) lines[lines.length - 1] = last + line.slice(1);
    else if (last?.endsWith("=") && /QUOTED-PRINTABLE/i.test(last.split(":")[0])) lines[lines.length - 1] = last.slice(0, -1) + line;
    else lines.push(line);
  }
  let current: string[] | null = null;
  for (const line of lines) {
    if (/^BEGIN:VCARD\s*$/i.test(line)) current = [];
    else if (/^END:VCARD\s*$/i.test(line)) { const card = current && readOne(current); if (card) cards.push(card); current = null; }
    else current?.push(line);
  }
  return cards;
}

/** Texte d'un fichier : UTF-8, sinon l'encodage des anciens carnets d'adresses. */
export function decodeCardFile(bytes: ArrayBuffer): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}

export const cardFileName = (name: string) =>
  name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "contact";
