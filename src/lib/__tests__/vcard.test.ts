import { describe, expect, it } from "vitest";
import { buildVCard, cardFileName, decodeCardFile, readCards, type BusinessCard } from "@/lib/vcard";

const awa: BusinessCard = { full_name: "Awa Diop", company: "Forages; Sahel, SARL", position: "Ingénieure \\ vente", phone: "+226 70 00 00 00", email: "awa@exemple.invalid", address: "Avenue 1, Kaya", website: "https://exemple.invalid/a?b=1;c" };
const vcard = (...lines: string[]) => ["BEGIN:VCARD", ...lines, "END:VCARD"].join("\r\n");

describe("écrire une carte", () => {
  it("se relit à l'identique, séparateurs et accents compris", () => expect(readCards(buildVCard(awa))).toEqual([awa]));
  it("n'écrit pas les informations absentes", () => {
    const text = buildVCard({ full_name: "Awa", phone: " ", email: null });
    expect(text).toBe("BEGIN:VCARD\r\nVERSION:3.0\r\nN:;Awa;;;\r\nFN:Awa\r\nEND:VCARD\r\n");
  });
  it("une valeur sur plusieurs lignes ne crée pas de champ", () => {
    const [card] = readCards(buildVCard({ full_name: "Awa\nTEL:666", address: "A\r\nEMAIL:x@y.zz" }));
    expect(card).toMatchObject({ full_name: "Awa TEL:666", phone: null, email: null });
  });
});

describe("lire une carte", () => {
  it("iPhone : champs groupés, lignes coupées, mobile préféré au fax et au fixe", () => {
    expect(readCards(vcard("VERSION:3.0", "N:Diop;Awa;Marie;;", "item1.ORG:Forages du Sa", " hel;Ventes", "TEL;TYPE=FAX:111", "TEL;TYPE=WORK:222", "item2.TEL;type=CELL;type=pref:333", "item3.EMAIL;type=INTERNET:awa@exemple.invalid")))
      .toEqual([{ full_name: "Awa Marie Diop", company: "Forages du Sahel", position: null, phone: "333", email: "awa@exemple.invalid", address: null, website: null }]);
  });
  it("ancien Android 2.1 en quoted-printable, avec une ligne coupée", () => {
    expect(readCards(vcard("VERSION:2.1", "FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=C3=89lodie =", "Kabor=C3=A9", "TEL;CELL:70000000"))[0]).toMatchObject({ full_name: "Élodie Kaboré", phone: "70000000" });
  });
  it("version 4.0 : téléphone écrit comme un lien, deux-points entre guillemets", () => {
    expect(readCards(vcard("VERSION:4.0", "FN:Awa", 'TEL;VALUE=uri;TYPE="voice:work":tel:+226-70-00;ext=5'))[0].phone).toBe("+226-70-00");
  });
  it("MECARD", () => {
    expect(readCards("MECARD:N:Diop,Awa;TEL:+22670;EMAIL:awa@exemple.invalid;ORG:A\\;B;;")[0]).toMatchObject({ full_name: "Awa Diop", phone: "+22670", email: "awa@exemple.invalid", company: "A;B" });
  });
  it("plusieurs cartes dans un fichier ; sans nom, la société sert de nom", () => {
    expect(readCards(`${vcard("FN:Un")}\r\n${vcard("ORG:Deux SA")}\r\n${vcard("NOTE:vide")}`).map((c) => c.full_name)).toEqual(["Un", "Deux SA"]);
  });
  it("tout autre code est refusé, une valeur trop longue est coupée", () => {
    for (const text of ["", "https://exemple.invalid", "BEGIN:VCARD\nFN:Sans fin", "WIFI:S:x;;"]) expect(readCards(text)).toEqual([]);
    expect(readCards(vcard(`FN:${"x".repeat(5000)}`))[0].full_name).toHaveLength(200);
  });
});

it("fichier en ancien encodage, nom de fichier sans accent", () => {
  expect(decodeCardFile(new Uint8Array([0xc9, 0x6c]).buffer)).toBe("Él");
  expect(decodeCardFile(new TextEncoder().encode("Él").buffer as ArrayBuffer)).toBe("Él");
  expect(cardFileName(" Élodie d'Arc ")).toBe("elodie-d-arc");
  expect(cardFileName("李")).toBe("contact");
});
