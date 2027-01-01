import { afterEach, describe, expect, it } from "vitest";
import { i18n, switchLanguage } from "@/i18n";
import { alertLink, alertText } from "@/lib/alert-text";

const stop = { alert_type: "downtime_stop_open", title: "Texte français", message: "Message français", link: "/downtime/transactions?stop=1",
  params: { number: "ARR-2026-0012", point: "P1", line: "L1", since: "2026-12-28T20:35" } };

describe("alertes de la cloche", () => {
  afterEach(async () => { await switchLanguage("fr"); });

  it("compose le texte d'une alerte d'arrêt dans la langue du lecteur", async () => {
    await switchLanguage("en");
    expect(alertText(stop, i18n.t).title).toBe("Stop still open: ARR-2026-0012");
    expect(alertText(stop, i18n.t).message).toContain("P1 (L1) has been stopped since");
    expect(alertText({ ...stop, alert_type: "downtime_shift_to_approve", params: { line: "L1", shift: "J", day: "2026-12-28" } }, i18n.t).title).toBe("Shift record to approve: L1 J");
  });

  it("traduit l'alerte d'un client proposé par le CRM", async () => {
    await switchLanguage("en");
    expect(alertText({ ...stop, alert_type: "crm_customer_to_validate", params: { customer: "Forages du Sahel" } }, i18n.t).title).toBe("Customer to validate: Forages du Sahel");
  });

  it("compose les alertes d'achat et d'échéance dans la langue du lecteur", async () => {
    await switchLanguage("en");
    const late = { ...stop, alert_type: "purchase_order_late", link: "/procurement/transactions?tab=po&po=1", params: { number: "PO-1", supplier: "Shanghai Pumps", day: "2026-12-20" } };
    expect(alertText(late, i18n.t).title).toBe("Late order: PO-1");
    expect(alertText(late, i18n.t).message).toContain("Shanghai Pumps was due to deliver on");
    for (const alert_type of ["purchase_shipment_late", "purchase_shipment_delayed", "purchase_document_missing", "ap_invoice_due", "ap_invoice_overdue"]) {
      const text = alertText({ ...late, alert_type, params: { ...late.params, documents: "Certificat" } }, i18n.t);
      expect(text.title).toContain("PO-1");
      expect(text.message).not.toMatch(/[{}]|notifications\./);
    }
  });

  it("compose les alertes de stock dans la langue du lecteur", async () => {
    await switchLanguage("en");
    const params = { code: "RLT-743", name: "Roulement", free: "5", threshold: "12", unit: "u", count: "3", codes: "RLT-743, VIS-M8" };
    for (const alert_type of ["stock_critical_part", "stock_critical_no_threshold", "stock_low"]) {
      const text = alertText({ ...stop, alert_type, params }, i18n.t);
      expect(text.title).toContain(alert_type === "stock_low" ? "3" : "RLT-743");
      expect(text.message).not.toMatch(/[{}]|notifications\./);
    }
  });

  it("garde le texte de la base pour les autres alertes", () => {
    expect(alertText({ ...stop, alert_type: "autre_alerte" }, i18n.t)).toEqual({ title: "Texte français", message: "Message français" });
    expect(alertText({ ...stop, params: null }, i18n.t).title).toBe("Texte français");
  });

  it("n'ouvre que des pages de l'application", () => {
    expect(alertLink(stop)).toBe("/downtime/transactions?stop=1");
    expect(alertLink({ ...stop, link: "//exemple.com" })).toBeNull();
    expect(alertLink({ ...stop, link: null })).toBeNull();
  });
});
