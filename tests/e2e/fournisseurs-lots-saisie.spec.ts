import { test, expect, type Page } from "./fixtures/test";

// Lots de saisie des factures fournisseurs (V513), base simulée : vérifier, soumettre, approuver, lire les comptes.
const supplier = { id: "s1", tenant_id: "t-1", name: "Transports Sahel", payment_terms: 30 };
const inv = (n: number, date: string, approval = "draft", batch = "b1") => ({ id: `i${n}`, tenant_id: "t-1", invoice_number: `TS-2026-00${n}`, supplier_id: "s1", invoice_date: date, due_date: "2027-01-31",
  subtotal: 100000 * n, tax_amount: 18000 * n, total: 118000 * n, amount_paid: 0, status: approval === "approved" ? "open" : "draft", approval_status: approval, created_by: "u",
  created_at: "2026-12-20T10:00:00Z", supplier, entry_batch_id: batch, journal_entry_id: approval === "approved" ? `e-i${n}` : null });
const lot = (id: string, number: string, extra: object) => ({ id, tenant_id: "t-1", batch_number: number, description: null, auto_period: null, created_at: "2026-12-20T10:00:00Z",
  invoice_count: 0, draft_count: 0, submitted_count: 0, posted_count: 0, total: 0, first_date: null, last_date: null, gl_batches: null, ...extra });
const CLOSED = "La période 2026-11 est close pour les comptes fournisseurs";
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

async function seed(page: Page, permissions = ["ap.invoice", "accounting.view", "accounting.chart"]) {
  const calls: { name: string; body: any }[] = [];
  const invoices = [inv(2, "2026-12-20"), inv(1, "2026-12-05"), inv(3, "2026-11-10"), inv(4, "2026-12-02", "approved")];
  const lots = [lot("b1", "LS-FF-000002", { description: "Transports de décembre, chantier Kaya", invoice_count: 4, draft_count: 3, posted_count: 1, total: 1180000, gl_batches: ["LOT-AC-2026-12"] }),
    lot("b2", "LS-FF-000001", { auto_period: "2026-12" })];
  const get = (data: unknown[]) => (r: any) => r.request().method() === "GET"
    ? r.fulfill({ json: data, headers: { "content-range": `0-${Math.max(0, data.length - 1)}/${data.length}`, "access-control-expose-headers": "content-range" } }) : r.fallback();
  await page.route("**/rest/v1/ap_invoices?*", (r) => get(invoices)(r));
  await page.route("**/rest/v1/suppliers?*", (r) => get([supplier])(r));
  await page.route("**/rest/v1/ap_invoice_batch_summary?*", (r) => get(lots)(r));
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: [], permissions } }));
  await page.route("**/rest/v1/company_journals?*", (r) => get([{ code: "AC", label: "Achats", sort_order: 1 }])(r));
  await page.route("**/rest/v1/rpc/ap_invoice_batch_entries", (r) => r.fulfill({ json: r.request().postDataJSON()._invoices.map((id: string) => {
    const i = invoices.find((x) => x.id === id)!, preview = i.approval_status !== "approved";
    const base = { invoice_id: id, preview, entry_id: preview ? null : `e-${id}`, piece_number: preview ? null : "AC-2026-000004", journal_code: "AC", entry_date: i.invoice_date,
      status: preview ? null : "posted", gl_batch: preview ? null : "LOT-AC-2026-12", code: null, message: null };
    if (id === "i3") return { ...base, journal_code: null, entry_date: null, code: "QG003", message: CLOSED, lines: [] };
    return { ...base, lines: [{ debit: i.tax_amount, credit: 0, description: "TVA", account: { code: "4452", name: "État, TVA récupérable" }, sections: null },
      { debit: i.subtotal, credit: 0, description: "Achat", account: { code: "612", name: "Transports sur ventes" }, sections: null },
      { debit: 0, credit: i.total, description: "Fournisseur", account: { code: "401", name: "Fournisseurs" }, sections: null }] };
  }) }));
  for (const name of ["create_ap_invoice_batch", "submit_ap_invoice_batch", "move_ap_invoices_to_batch"]) {
    await page.route(`**/rest/v1/rpc/${name}`, (r) => {
      const body = r.request().postDataJSON(); calls.push({ name, body });
      if (name === "create_ap_invoice_batch") { lots.unshift(lot("b3", "LS-FF-000003", { description: body._description })); return r.fulfill({ json: lots[0] }); }
      if (name === "move_ap_invoices_to_batch") return r.fulfill({ json: body._invoices.length });
      return r.fulfill({ json: body._invoices.map((id: string) => {
        const i = invoices.find((x) => x.id === id)!, ko = id === "i3";
        if (!ko && !body._simulate) i.approval_status = "submitted";
        return { invoice_id: id, invoice_number: i.invoice_number, submitted: !ko && !body._simulate, levels: ko ? null : 1, code: ko ? "QG003" : null, message: ko ? CLOSED : null };
      }) });
    });
  }
  return calls;
}

for (const width of [1440, 768, 390, 320]) {
  test(`vérifier puis soumettre le lot, garder la refusée avec son motif à ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const calls = await seed(page);
    await page.goto("/payables/transactions?tab=batches");
    await expect(page.getByTestId("ap-batch-row")).toHaveCount(2);
    await page.getByRole("button", { name: "LS-FF-000002" }).click();
    await expect(page).toHaveURL(/batch=b1/);
    const rows = page.getByTestId("ap-batch-invoice");
    await expect(rows).toHaveCount(4);
    await expect(rows.first()).toContainText("TS-2026-003");
    await expect(page.getByTestId("ap-batch-total")).toContainText(/1.180.000/);
    await page.getByRole("button", { name: "Vérifier le lot" }).click();
    await expect(rows.first()).toContainText(CLOSED);
    await page.getByRole("button", { name: "Soumettre le lot (3)" }).click();
    await page.getByRole("alertdialog").getByRole("button").last().click();
    await expect(rows.filter({ hasText: "En approbation" })).toHaveCount(2);
    await expect(rows.first()).toContainText(CLOSED);
    expect(calls.map((c) => [c.name, c.body._invoices, c.body._simulate])).toEqual([
      ["submit_ap_invoice_batch", ["i3", "i1", "i2"], true], ["submit_ap_invoice_batch", ["i3", "i1", "i2"], false]]);
    expect(await overflow(page)).toBeLessThanOrEqual(1);
    await info.attach(`lot-fournisseur-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

    await page.getByRole("button", { name: "Voir les comptes de TS-2026-001" }).click();
    await expect(page.getByTestId("journal-entry-preview")).toContainText("Prévision");
    await page.getByRole("button", { name: "Écritures du lot" }).click();
    await expect(page.getByTestId("ap-batch-entry-line")).toHaveCount(9);
    await expect(page.getByTestId("ap-batch-entries-total")).toContainText("Équilibrée");
    await expect(page.getByTestId("ap-batch-entries-refused")).toContainText(CLOSED);
    expect(await overflow(page)).toBeLessThanOrEqual(1);
    await info.attach(`ecritures-fournisseur-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  });
}

test("soumettre une sélection, puis déplacer une facture", async ({ page }) => {
  const calls = await seed(page);
  await page.goto("/payables/transactions?tab=batches&batch=b1");
  await page.getByRole("checkbox", { name: "Sélectionner TS-2026-001" }).check();
  await page.getByTestId("bulk-bar-ap").getByRole("button", { name: /Soumettre/ }).click();
  await page.getByRole("alertdialog").getByRole("button").last().click();
  await expect(page.getByTestId("ap-batch-invoice").filter({ hasText: "En approbation" })).toHaveCount(1);
  await page.getByRole("checkbox", { name: "Sélectionner TS-2026-002" }).check();
  await page.getByLabel("Déplacer vers…").selectOption("auto");
  await expect.poll(() => calls.at(-1)).toEqual({ name: "move_ap_invoices_to_batch", body: { _invoices: ["i2"], _batch: null } });
  expect(calls[0].body._invoices).toEqual(["i1"]);
});

test("créer un lot puis ouvrir une facture dans ce lot", async ({ page }) => {
  await seed(page);
  await page.goto("/payables/transactions?tab=batches");
  await page.getByRole("button", { name: "Nouveau lot" }).click();
  await page.getByLabel("Description").fill("Carburant de la semaine 52");
  await page.getByRole("button", { name: "Créer le lot" }).click();
  await expect(page.getByRole("heading", { name: /LS-FF-000003 · Carburant/ })).toBeVisible();
  await page.getByRole("button", { name: "Nouvelle facture dans ce lot" }).click();
  await expect(page.getByLabel("Lot", { exact: true })).toHaveValue("b3");
});

test("un lecteur consulte les lots sans les modifier", async ({ page }) => {
  await seed(page, ["ap.pay"]);
  await page.goto("/payables/transactions?tab=batches&batch=b1");
  await expect(page.getByTestId("ap-batch-invoice")).toHaveCount(4);
  await expect(page.getByRole("button", { name: /Soumettre|Vérifier|Nouvelle facture dans|Voir les comptes/ })).toHaveCount(0);
});
