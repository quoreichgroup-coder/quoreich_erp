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

  it("garde le texte de la base pour les autres alertes", () => {
    expect(alertText({ ...stop, alert_type: "stock_low" }, i18n.t)).toEqual({ title: "Texte français", message: "Message français" });
    expect(alertText({ ...stop, params: null }, i18n.t).title).toBe("Texte français");
  });

  it("n'ouvre que des pages de l'application", () => {
    expect(alertLink(stop)).toBe("/downtime/transactions?stop=1");
    expect(alertLink({ ...stop, link: "//exemple.com" })).toBeNull();
    expect(alertLink({ ...stop, link: null })).toBeNull();
  });
});
