import { test, expect, type Page } from "./fixtures/test";

// Lots de saisie des factures clients (V492), base simulée : créer un lot, y mettre une facture, vérifier, comptabiliser.
const customer = { id: "c1", tenant_id: "t-1", name: "Quincaillerie Moderne de Ouagadougou", payment_terms: 30, credit_limit: 0 };
const inv = (n: number, date: string, status = "draft", batch = "b1") => ({ id: `i${n}`, tenant_id: "t-1", invoice_number: status === "draft" ? `BROUILLON-000${n}` : `INV-2026-000${n}`,
  customer_id: "c1", invoice_date: date, due_date: "2027-01-31", subtotal: 100000 * n, tax_amount: 18000 * n, total: 118000 * n, amount_paid: 0, status, created_by: "u", created_at: "2026-12-20T10:00:00Z", customer, entry_batch_id: batch });
const lot = (id: string, number: string, extra: object) => ({ id, tenant_id: "t-1", batch_number: number, description: null, auto_period: null, created_at: "2026-12-20T10:00:00Z",
  invoice_count: 0, draft_count: 0, posted_count: 0, total: 0, draft_total: 0, first_date: null, last_date: null, gl_batches: null, ...extra });

/** Sur un ordinateur, aucune colonne ne sort du cadre. */
const cut = (page: Page) => page.locator("[data-qerp-table]").evaluateAll((all) => all.map((t) => t.scrollWidth - t.parentElement!.clientWidth).filter((n) => n > 1));

async function seed(page: Page, permissions = ["ar.invoice", "accounting.view"]) {
  const calls: { name: string; body: any }[] = [];
  const invoices = [inv(2, "2026-12-20"), inv(1, "2026-12-05"), inv(3, "2026-11-10"), inv(4, "2026-12-02", "sent")];
  const lots = [lot("b1", "LS-FC-000002", { description: "Factures de décembre, chantier Kaya", invoice_count: 4, draft_count: 3, posted_count: 1, total: 1180000, gl_batches: ["LOT-VT-2026-12"] }),
    lot("b2", "LS-FC-000001", { auto_period: "2026-12" })];
  const get = (data: unknown[]) => (r: any) => r.request().method() === "GET"
    ? r.fulfill({ json: data, headers: { "content-range": `0-${Math.max(0, data.length - 1)}/${data.length}`, "access-control-expose-headers": "content-range" } }) : r.fallback();
  await page.route("**/rest/v1/ar_invoices?*", (r) => get(invoices)(r));
  await page.route("**/rest/v1/customers?*", (r) => get([customer])(r));
  await page.route("**/rest/v1/ar_invoice_batch_summary?*", (r) => get(lots)(r));
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: [], permissions } }));
  await page.route("**/rest/v1/company_journals?*", (r) => get([{ code: "VT", label: "Ventes", sort_order: 1 }])(r));
  await page.route("**/rest/v1/rpc/ar_invoice_batch_entries", (r) => r.fulfill({ json: r.request().postDataJSON()._invoices.map((id: string) => {
    const i = invoices.find((x) => x.id === id)!, preview = i.status === "draft";
    const base = { invoice_id: id, preview, entry_id: preview ? null : `e-${id}`, piece_number: preview ? null : "VT-2026-000004", journal_code: "VT", entry_date: i.invoice_date,
      status: preview ? null : "posted", gl_batch: preview ? null : "LOT-VT-2026-12", code: null, message: null };
    if (id === "i3") return { ...base, journal_code: null, entry_date: null, code: "QG003", message: "La période 2026-11 est close pour les comptes clients", lines: [] };
    return { ...base, lines: [{ debit: i.total, credit: 0, description: "DR Clients", account: { code: "411", name: "Clients" }, sections: null },
      { debit: 0, credit: i.tax_amount, description: "CR TVA collectée", account: { code: "4431", name: "État, TVA facturée sur ventes" }, sections: null },
      { debit: 0, credit: i.subtotal, description: "CR Ventes HT", account: { code: "701", name: "Ventes de marchandises" }, sections: null }] };
  }) }));
  for (const name of ["create_ar_invoice_batch", "post_ar_invoice_batch", "move_ar_invoices_to_batch"]) {
    await page.route(`**/rest/v1/rpc/${name}`, (r) => {
      const body = r.request().postDataJSON(); calls.push({ name, body });
      if (name === "create_ar_invoice_batch") { lots.unshift(lot("b3", "LS-FC-000003", { description: body._description })); return r.fulfill({ json: lots[0] }); }
      if (name === "move_ar_invoices_to_batch") return r.fulfill({ json: body._invoices.length });
      return r.fulfill({ json: body._invoices.map((id: string) => {
        const i = invoices.find((x) => x.id === id)!;
        if (id === "i3") return { invoice_id: id, draft_number: i.invoice_number, invoice_number: null, posted: false, code: "QG003", message: "La période 2026-11 est close pour les comptes clients" };
        if (!body._simulate) { i.status = "sent"; i.invoice_number = `INV-2026-001${id[1]}`; }
        return { invoice_id: id, draft_number: "", invoice_number: null, posted: !body._simulate, code: null, message: null };
      }) });
    });
  }
  return calls;
}

for (const width of [1440, 390, 320]) {
  test(`un lot : vérifier, comptabiliser, garder la refusée avec son motif à ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const calls = await seed(page);
    await page.goto("/receivables/transactions?tab=batches");
    await expect(page.getByTestId("ar-batch-row")).toHaveCount(2);
    await expect(page.getByText(/Factures de décembre 2026 \(lot automatique\)/)).toBeVisible();
    await page.getByRole("button", { name: "LS-FC-000002" }).click();
    await expect(page).toHaveURL(/batch=b1/);
    const rows = page.getByTestId("ar-batch-invoice");
    await expect(rows).toHaveCount(4);
    await expect(rows.first()).toContainText("BROUILLON-0003"); // ordre des dates, celui des numéros légaux
    await expect(page.getByTestId("ar-batch-total")).toContainText(/1.180.000/);
    await page.getByRole("button", { name: "Vérifier le lot" }).click();
    await expect(rows.first()).toContainText("La période 2026-11 est close");
    await expect(rows.filter({ hasText: "Comptabilisée" })).toHaveCount(1);
    await page.getByRole("button", { name: "Comptabiliser le lot (3)" }).click();
    await page.getByRole("alertdialog").getByRole("button").last().click();
    await expect(rows.filter({ hasText: "Comptabilisée" })).toHaveCount(3);
    await expect(rows.first()).toContainText("La période 2026-11 est close");
    expect(calls.map((c) => [c.name, c.body._invoices, c.body._simulate])).toEqual([
      ["post_ar_invoice_batch", ["i3", "i1", "i2"], true], ["post_ar_invoice_batch", ["i3", "i1", "i2"], false]]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await info.attach(`lot-saisie-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  });
}

test("comptabiliser une seule facture, puis en déplacer une", async ({ page }) => {
  const calls = await seed(page);
  await page.goto("/receivables/transactions?tab=batches&batch=b1");
  await page.getByRole("checkbox", { name: "Sélectionner BROUILLON-0001" }).check();
  await page.getByRole("button", { name: "Comptabiliser la sélection (1)" }).click();
  await page.getByRole("alertdialog").getByRole("button").last().click();
  await expect(page.getByTestId("ar-batch-invoice").filter({ hasText: "Comptabilisée" })).toHaveCount(2);
  await page.getByRole("checkbox", { name: "Sélectionner BROUILLON-0002" }).check();
  await page.getByLabel("Déplacer vers…").selectOption("auto");
  await expect.poll(() => calls.at(-1)).toEqual({ name: "move_ar_invoices_to_batch", body: { _invoices: ["i2"], _batch: null } });
  expect(calls[0].body._invoices).toEqual(["i1"]);
});

test("créer un lot puis y saisir une facture en brouillon", async ({ page }) => {
  await seed(page);
  let sent: any;
  await page.route("**/rest/v1/ar_invoices?*", (r) => { if (r.request().method() !== "POST") return r.fallback(); sent = r.request().postDataJSON(); return r.fulfill({ json: { id: "i9", ...sent } }); });
  await page.route("**/rest/v1/ar_invoice_lines*", (r) => r.fulfill({ json: [] }));
  await page.goto("/receivables/transactions?tab=batches");
  await page.getByRole("button", { name: "Nouveau lot" }).click();
  await page.getByLabel("Description").fill("Ventes comptoir de la semaine 52");
  await page.getByRole("button", { name: "Créer le lot" }).click();
  await expect(page.getByRole("heading", { name: /LS-FC-000003 · Ventes comptoir/ })).toBeVisible();
  await page.getByRole("button", { name: "Nouvelle facture dans ce lot" }).click();
  await expect(page.getByLabel("Lot", { exact: true })).toHaveValue("b3");
  await page.getByLabel("Client *").selectOption("c1");
  await page.getByLabel("Libellé ligne 1").fill("Ciment 50 kg");
  await page.getByLabel("Quantité ligne 1").fill("10");
  await page.getByLabel("Prix unitaire ligne 1").fill("6500");
  await page.getByRole("button", { name: "Enregistrer en brouillon" }).click();
  await expect.poll(() => sent?.entry_batch_id).toBe("b3");
  expect(sent.status).toBe("draft");
});

test("un lecteur consulte les lots sans pouvoir les modifier", async ({ page }) => {
  await seed(page, ["ar.receipt"]);
  await page.goto("/receivables/transactions?tab=batches&batch=b1");
  await expect(page.getByTestId("ar-batch-invoice")).toHaveCount(4);
  await expect(page.getByRole("button", { name: /Comptabiliser|Vérifier|Nouvelle facture/ })).toHaveCount(0);
});

for (const width of [1440, 1366, 768, 390, 320]) {
  test(`voir les comptes débités et crédités, facture par facture puis pour tout le lot à ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await seed(page, ["ar.invoice", "accounting.chart"]);
    await page.goto("/receivables/transactions?tab=batches&batch=b1");
    const show = page.getByRole("button", { name: "Voir les comptes de BROUILLON-0001" });
    await show.click();
    const entry = page.getByTestId("journal-entry-preview");
    await expect(entry).toContainText("Prévision");
    await expect(entry).toContainText("Donné à la comptabilisation");
    await expect(entry).toContainText("VT — Ventes");
    const debit = entry.locator("tbody tr").filter({ hasText: /^411/ });
    await expect(debit.locator("td").nth(-2)).toHaveText(/118.000/);
    await expect(debit.locator("td").last()).toHaveText("");
    await expect(entry.locator("tbody tr").filter({ hasText: /^4431/ }).locator("td").last()).toHaveText(/18.000/);
    await expect(entry.locator("tbody tr").filter({ hasText: /^701/ }).locator("td").last()).toHaveText(/100.000/);
    await expect(entry.locator("tfoot")).toContainText("Équilibrée");
    await page.getByRole("button", { name: "Voir les comptes de INV-2026-0004" }).click();
    await expect(entry.nth(1).or(entry.first()).filter({ hasText: "VT-2026-000004" })).toHaveCount(1);
    await page.getByRole("button", { name: "Voir les comptes de BROUILLON-0003" }).click();
    await expect(page.getByTestId("ar-batch-accounts-of").first()).toContainText("La période 2026-11 est close");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    if (width === 1440) expect(await cut(page)).toEqual([]);
    await info.attach(`comptes-facture-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

    await page.getByRole("button", { name: "Écritures du lot" }).click();
    await expect(page.getByTestId("ar-batch-entry-line")).toHaveCount(9);
    await expect(page.getByTestId("ar-batch-entries-total")).toContainText("Équilibrée");
    await expect(page.getByTestId("ar-batch-entries-refused")).toContainText("La période 2026-11 est close");
    await expect(page.getByTestId("ar-batch-accounts").locator("tbody tr")).toHaveCount(3);
    await expect(page.getByTestId("ar-batch-accounts").locator("tbody tr").filter({ hasText: "4431" })).toContainText(/126.000/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    if (width === 1440) expect(await cut(page)).toEqual([]);
    await info.attach(`ecritures-lot-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  });
}

test("filtrer par compte et trier : les totaux suivent, la comptabilisation garde tout le lot", async ({ page }) => {
  const calls = await seed(page, ["ar.invoice", "accounting.chart"]);
  await page.goto("/receivables/transactions?tab=batches&batch=b1");
  await page.getByRole("checkbox", { name: "Sélectionner BROUILLON-0001" }).check();
  await page.getByTestId("grid-head-ar-batch-invoices-invoice").click();
  await page.locator("#grid-filter-ar-batch-invoices-invoice").fill("0002");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("ar-batch-invoice")).toHaveCount(1);
  await expect(page.getByTestId("ar-batch-bulk"), "une facture masquée ne reste pas sélectionnée").toHaveCount(0);
  await expect(page.getByTestId("ar-batch-total")).toContainText("1 sur 4");
  await page.getByRole("button", { name: "Vérifier le lot" }).click();
  await expect.poll(() => calls.at(-1)?.body._invoices).toEqual(["i3", "i1", "i2"]);
  await page.getByRole("button", { name: "Effacer les filtres et le tri" }).click();
  await expect(page.getByTestId("ar-batch-invoice")).toHaveCount(4);

  await page.getByRole("button", { name: "Écritures du lot" }).click();
  await page.getByTestId("grid-head-ar-batch-entries-account").click();
  await page.getByRole("checkbox", { name: "4431" }).check();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("ar-batch-entry-line")).toHaveCount(3);
  await expect(page.getByTestId("ar-batch-entries-total")).toContainText(/126.000/);
  await page.getByTestId("grid-head-ar-batch-entries-credit").click();
  await page.getByTestId("grid-menu-ar-batch-entries-credit").getByRole("button", { name: "Décroissant" }).first().click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("ar-batch-entry-line").first()).toContainText(/72.000/);
});

test("le panneau d'un brouillon montre les comptes prévus ; sans accès comptable, aucun compte", async ({ page }) => {
  await seed(page, ["ar.invoice", "accounting.chart"]);
  await page.goto("/receivables/transactions?tab=batches&batch=b1");
  await page.getByRole("button", { name: "BROUILLON-0001", exact: true }).click();
  await expect(page.getByRole("dialog").getByTestId("journal-entry-preview")).toContainText("Prévision");
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: [], permissions: ["ar.invoice"] } }));
  await page.reload();
  await expect(page.getByTestId("ar-batch-invoice")).toHaveCount(4);
  await expect(page.getByRole("button", { name: /Voir les comptes|Écritures du lot/ })).toHaveCount(0);
});

test("un lot de saisie transfère au grand livre ses écritures en attente", async ({ page }) => {
  await seed(page, ["ar.invoice", "accounting.view", "accounting.transfer"]);
  const legs = [{ debit: 472000, credit: 0, description: null, account: { code: "411", name: "Clients" }, sections: null }, { debit: 0, credit: 472000, description: null, account: { code: "701", name: "Ventes" }, sections: null }];
  await page.route("**/rest/v1/rpc/ar_invoice_batch_entries", (r) => r.fulfill({ json: r.request().postDataJSON()._invoices.map((id: string) => ({ invoice_id: id, preview: false,
    entry_id: `e-${id}`, piece_number: "ATT-VT-1", journal_code: "VT", entry_date: "2026-12-02", status: "pending", gl_batch: "LOT-VT-2026-12", code: null, message: null, lines: legs })) }));
  const simulated: unknown[] = [];
  await page.route("**/rest/v1/rpc/gl_transfer_selection_snapshot", (r) => {
    simulated.push(r.request().postDataJSON());
    return r.fulfill({ json: { to: "2026-12-31", entry_count: 1, modules: ["AR"], token: "j", older: { count: 0, oldest: null }, rows: [{ period: "2026-12", journal_code: "VT", group_key: "e-i4",
      grouped: false, entry_count: 1, account_code: "411", account_name: "Clients", debit: 472000, credit: 0, cost_center: null, department: null, project: null, analytics: [] }] } });
  });
  await page.goto("/receivables/transactions?tab=batches&batch=b1");
  await page.getByRole("button", { name: "Transférer au grand livre (1)" }).click();
  await expect(page.getByRole("dialog")).toContainText("INV-2026-0004 · Quincaillerie Moderne de Ouagadougou");
  expect(simulated).toEqual([{ _entries: ["e-i4"], _batches: null }]);
});
