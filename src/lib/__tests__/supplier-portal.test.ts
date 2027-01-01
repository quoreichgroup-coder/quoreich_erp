import { afterEach, describe, expect, it, vi } from "vitest";
import { linkToken, portalCall, portalErrorKey, portalInvoice, PortalError, readSession, saveSession, toDo, type PortalHome, type PortalOrder } from "@/lib/supplier-portal";

const T = "a".repeat(64), U = "b".repeat(64);
const order = (o: Partial<PortalOrder>): PortalOrder => ({ id: "o1", number: "PO-1", date: "2026-12-01", expected_date: null, confirmed_date: null, confirmed: false, supplier_reference: null, incoterm: null, currency: "XOF", total: 1, import: false, status: "open", ...o });
const home = (h: Partial<PortalHome>): PortalHome => ({ company: { name: "Sahel", address: null, phone: null, currency: "XOF" }, supplier: { name: "Faso", currency: null },
  features: { allow_confirmations: true, allow_quotes: true, allow_shipments: true, allow_invoices: true, show_payments: true }, orders: [], rfqs: [], invoices: [], submissions: [], ...h });

afterEach(() => { sessionStorage.clear(); vi.unstubAllGlobals(); });

describe("portail fournisseur", () => {
  it("ne lit que le jeton placé après le dièse", () => {
    expect(linkToken(`#${T}`)).toBe(T);
    for (const bad of ["", "#", `#${T}x`, `#${T.toUpperCase()}`, "#<script>"]) expect(linkToken(bad)).toBeNull();
  });

  it("garde la session pour son lien seulement", () => {
    saveSession({ token: T, session: "s" });
    expect(readSession(T)?.session).toBe("s");
    expect(readSession(null)?.session).toBe("s");
    expect(readSession(U)).toBeNull();
    saveSession(null);
    expect(readSession(T)).toBeNull();
    sessionStorage.setItem("qerp-supplier-portal", "pas du json");
    expect(readSession(T)).toBeNull();
  });

  it("envoie la session du portail, jamais un jeton QUOREICH", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await portalCall("home", {}, "s");
    const [url, init] = fetch.mock.calls[0];
    expect(url).toMatch(/supplier-portal\/home$/);
    expect(init.headers).toEqual({ "Content-Type": "application/json", "X-Portal-Session": "s" });
    expect(init.credentials).toBe("omit");
    await portalInvoice("s", { invoice_number: "F" }, new File(["%PDF-"], "f.pdf"));
    expect(fetch.mock.calls[1][1].headers).toEqual({ "X-Portal-Session": "s" });
  });

  it("rend une clé connue, jamais un texte du serveur", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "rfq_closed" }), { status: 422 })));
    await expect(portalCall("quote", {}, "s")).rejects.toThrow("rfq_closed");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("réseau")));
    await expect(portalCall("home", {}, "s")).rejects.toThrow("unavailable");
    expect(portalErrorKey(new PortalError("relation x does not exist"))).toBe("unavailable");
    expect(portalErrorKey(new Error("session_expired"))).toBe("unavailable");
  });

  it("compte ce qui attend le fournisseur", () => {
    const orders = [order({}), order({ id: "o2", confirmed: true }), order({ id: "o3", status: "delivered" }), order({ id: "o4" })];
    const rfqs = [{ id: "r1", number: "DP-1", title: "", due: null, answer: "invited" as const, responded_at: null, open: true }, { id: "r2", number: "DP-2", title: "", due: null, answer: "responded" as const, responded_at: null, open: true }];
    const submissions = [{ id: "s", kind: "confirmation" as const, status: "pending" as const, comment: null, created_at: "", po_id: "o4", rfq_id: null, number: "", date: null }];
    expect(toDo(home({ orders, rfqs, submissions }))).toEqual({ orders: 1, rfqs: 1 });
    expect(toDo(home({ orders, rfqs, features: { ...home({}).features, allow_confirmations: false, allow_quotes: false } }))).toEqual({ orders: 0, rfqs: 0 });
  });
});
