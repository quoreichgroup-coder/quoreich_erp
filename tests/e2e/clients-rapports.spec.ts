import { test, expect, type Page } from "./fixtures/test";

// Audit 67 : tableau de bord, balance âgée et rapports lisent la même position des clients (ar_aging_at). Une facture
// échue de 3 540 000 et un acompte non utilisé de 1 500 000 doivent donner partout 2 040 000 net.
const doc = { customer_id: "c1", customer_name: "Clinique Sainte-Anne", currency: null, fx_total: null };
const position = [
  { ...doc, kind: "invoice", document_id: "i1", document_number: "FAC-2026-0001", document_date: "2026-08-01", due_date: "2026-08-31", total: 3_540_000, settled: 0, outstanding: 3_540_000, days_overdue: 88 },
  { ...doc, kind: "advance", document_id: "a1", document_number: "ACP-2026-0001", document_date: "2026-11-01", due_date: "2026-11-01", total: 2_000_000, settled: 500_000, outstanding: -1_500_000, days_overdue: 0 },
];
const comptes = { receivable: 3_540_000, receivable_pending: 0, advances: 1_500_000, advances_pending: 0 };

async function seed(page: Page, ledger = comptes) {
  const dates: string[] = [];
  await page.route("**/rest/v1/rpc/ar_aging_at*", (r) => { dates.push(r.request().postDataJSON()._as_of); return r.fulfill({ json: position }); });
  await page.route("**/rest/v1/rpc/ar_ledger_at*", (r) => r.fulfill({ json: [ledger] }));
  return dates;
}
/** Montant quel que soit l'espace utilisé entre les milliers. */
const montant = (n: string) => new RegExp(n.split(" ").join("\\s"));

test("balance âgée : solde net, acompte déduit, concordance avec les comptes 411 et 4191, date au choix", async ({ page }) => {
  const dates = await seed(page);
  await page.goto("/receivables/aging", { waitUntil: "networkidle" });
  const table = page.getByRole("table", { name: "Balance âgée par client" });
  await expect(table).toContainText("Clinique Sainte-Anne");
  await expect(table).toContainText(montant("2 040 000"));
  await expect(page.locator("main")).toContainText(/Écart 0 XOF · concordant/);
  await page.getByLabel("Date de la balance").fill("2026-10-15");
  await expect.poll(() => dates.at(-1), "la date choisie part à la base").toBe("2026-10-15");
});

test("balance âgée : un écart avec le grand livre se voit", async ({ page }) => {
  await seed(page, { ...comptes, receivable: 3_440_000 });
  await page.goto("/receivables/aging", { waitUntil: "networkidle" });
  await expect(page.getByRole("table", { name: "Balance âgée par client" })).toBeVisible();
  await expect(page.locator("main")).toContainText(/Écart -?100\s000 XOF/);
  await expect(page.locator("main")).not.toContainText("· concordant");
});

test("tableau de bord et rapports : mêmes montants que la balance âgée", async ({ page }) => {
  await seed(page);
  for (const route of ["/receivables", "/receivables/reporting"]) {
    await page.goto(route, { waitUntil: "networkidle" });
    if (route.endsWith("reporting")) await page.getByRole("button", { name: "Balance âgée", exact: true }).click();
    await expect(page.locator("main"), route).toContainText(montant("3 540 000"));
  }
  await page.goto("/receivables", { waitUntil: "networkidle" });
  await expect(page.locator("main")).toContainText(montant("2 040 000"));
});
