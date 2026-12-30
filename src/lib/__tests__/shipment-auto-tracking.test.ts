import { describe, expect, it } from "vitest";
import { needsAction, trackingReferences } from "@/lib/shipment-tracking";
import { readSource, type Job } from "../../../supabase/functions/shipment-tracking/source";

const job = (j: Partial<Job>): Job => ({
  id: "s-1", lease: "bail", provider: "shipsgo", protocol: "shipsgo", reference_type: "bill_of_lading", reference: "CMDU556677", external_id: null, base_url: "https://source.example/v2/ocean/shipments",
  token_url: null, key_header: "X-Cle", secret_header: null, api_key: "cle", api_secret: null, ...j,
});
const source = (replies: Record<string, [number, unknown, string?]>) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const get = async (url: string, init: RequestInit) => {
    calls.push({ url: `${init.method ?? "GET"} ${url}`, init });
    const [status, body, next] = replies[`${init.method ?? "GET"} ${url}`] ?? [404, {}];
    return new Response(JSON.stringify(body), { status, headers: next ? { "Next-Page": next } : {} });
  };
  return { calls, get };
};

describe("références suivies d'un dossier", () => {
  it("préfère le connaissement, sinon compte chaque conteneur une fois", () => {
    expect(trackingReferences({ bill_of_lading: "MEDU 1234", containers: "MSCU1234567" })).toBe(1);
    expect(trackingReferences({ containers: "MSCU1234567, tghu 765432-1 / MSCU1234567" })).toBe(2);
    expect(trackingReferences({ containers: "à venir" })).toBe(0);
    expect(trackingReferences({ bill_of_lading: "  " })).toBe(0);
  });
  it("signale seulement les états à traiter", () => {
    expect((["waiting", "active", "not_found", "no_credit", "refused", "error", "stopped", "finished"] as const).filter(needsAction)).toEqual(["not_found", "no_credit", "refused", "error"]);
  });
});

describe("lecture d'une source (nuage)", () => {
  it("ShipsGo : une inscription, puis des lectures sans nouvelle inscription", async () => {
    const s = source({ "POST https://source.example/v2/ocean/shipments": [409, { shipment: { id: 77 } }], "GET https://source.example/v2/ocean/shipments/77": [200, { shipment: { id: 77, status: "SAILING" } }] });
    const first = await readSource(job({}), s.get);
    expect(first).toMatchObject({ outcome: "ok", external_id: "77" });
    expect(JSON.parse(String(s.calls[0].init.body))).toEqual({ reference: "QERP-s-1", booking_number: "CMDU556677" });
    expect(s.calls.every((c) => c.init.redirect === "manual")).toBe(true);
    await readSource(job({ external_id: "77" }), s.get);
    expect(s.calls.filter((c) => c.url.startsWith("POST"))).toHaveLength(1);
  });
  it("ShipsGo : crédit épuisé, clé refusée, référence inconnue", async () => {
    for (const [status, outcome] of [[402, "no_credit"], [401, "refused"], [422, "not_found"], [500, "error"]] as const) {
      expect((await readSource(job({}), source({ "POST https://source.example/v2/ocean/shipments": [status, {}] }).get)).outcome).toBe(outcome);
    }
    const s = source({ "GET https://source.example/v2/ocean/shipments/7": [200, { shipment: { status: "UNTRACKED" } }] });
    expect(await readSource(job({ external_id: "7" }), s.get)).toMatchObject({ outcome: "not_found", external_id: "7" });
  });
  it("compagnie : jeton, pages suivies par curseur, sur la même adresse", async () => {
    const url = "GET https://source.example/events?transportDocumentReference=123456789&limit=100";
    const s = source({ "POST https://source.example/token": [200, { access_token: "jeton" }], [url]: [200, { events: [{ eventID: "a" }] }, "<https://ailleurs.example/x?cursor=p2>"], [`${url}&cursor=p2`]: [200, [{ eventID: "b" }]] });
    const r = await readSource(job({ provider: "maersk", protocol: "dcsa", reference: "MAEU123456789", base_url: "https://source.example/events", token_url: "https://source.example/token", api_secret: "code" }), s.get);
    expect(r).toEqual({ outcome: "ok", payload: { events: [{ eventID: "a" }, { eventID: "b" }] } });
    expect(new Headers(s.calls[1].init.headers).get("Authorization")).toBe("Bearer jeton");
  });
  it("compagnie : liste vide, accès refusé à une référence, panne", async () => {
    const base = { protocol: "dcsa", reference_type: "container", reference: "MSCU1234567", base_url: "https://source.example/events" };
    const url = "GET https://source.example/events?equipmentReference=MSCU1234567&limit=100";
    expect((await readSource(job(base), source({ [url]: [200, []] }).get)).outcome).toBe("not_found");
    expect((await readSource(job(base), source({ [url]: [403, {}] }).get)).outcome).toBe("not_found");
    let n = 0;
    const endless = await readSource(job(base), async () => new Response("[{}]", { headers: { "Next-Page": `?cursor=${++n}` } }));
    expect(endless, "liste sans fin : rien d'enregistré").toEqual({ outcome: "error", message: "Réponse trop longue" });
    expect(await readSource(job(base), async () => { throw new TypeError("réseau"); })).toEqual({ outcome: "error", message: "Source injoignable" });
  });
});
