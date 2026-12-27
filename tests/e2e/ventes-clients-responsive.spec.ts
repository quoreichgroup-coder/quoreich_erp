import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

// Audit du module Ventes et clients : chaque page, chaque onglet, quatre largeurs, avec des
// données aux libellés longs (le contrôle global des routes ne voit que des listes vides).

const longCustomer = "Société burkinabè de distribution de matériels agricoles et industriels SARL";
const customers = [
  { id: "c1", code: "CLI-000000000001", name: longCustomer, email: "comptabilite.fournisseurs@distribution-agricole.bf", phone: "+226 70 00 00 00", city: "Ouagadougou", country: "BF", currency: "XOF", credit_limit: 25_000_000, payment_terms: 30, status: "active", tax_id: "IFU00012345678A" },
  { id: "c2", code: "CLI-2", name: "Client court", status: "inactive", credit_limit: 0, payment_terms: 0, currency: "EUR" },
];
const cust = { id: "c1", name: longCustomer, credit_limit: 25_000_000, payment_terms: 30 };
const quotations = [
  { id: "q1", quote_number: "DEV-2026-000123", customer_id: "c1", customer: cust, quote_date: "2026-11-02", valid_until: "2026-12-02", status: "sent", subtotal: 12_500_000, tax_amount: 2_250_000, total: 12_500_000, total_ttc: 14_750_000, currency: "XOF" },
  { id: "q2", quote_number: "DEV-2026-000124", customer_id: "c2", customer: { name: "Client court" }, quote_date: "2026-10-02", valid_until: "2026-10-12", status: "draft", subtotal: 1000, tax_amount: 0, total: 1000, total_ttc: 1000, currency: "EUR", fx_total: 1.52 },
];
const orders = [
  { id: "o1", so_number: "CMD-2026-000045", customer_id: "c1", customer: cust, quotation: { quote_number: "DEV-2026-000123" }, order_date: "2026-11-05", status: "confirmed", subtotal: 12_500_000, tax_amount: 2_250_000, total: 12_500_000, total_ttc: 14_750_000, currency: "XOF" },
  { id: "o2", so_number: "CMD-2026-000046", customer_id: "c1", customer: cust, order_date: "2026-11-06", status: "draft", total: 500, total_ttc: 590, currency: "XOF" },
];
const deliveries = [
  { id: "d1", dn_number: "BL-2026-000031", customer_id: "c1", customer: cust, sales_order: { so_number: "CMD-2026-000045" }, so_id: "o1", delivery_date: "2026-11-08", status: "completed", total: 12_500_000, ar_invoice_id: null },
];
const returns = [
  { id: "r1", return_number: "RET-2026-0001", customer: cust, delivery: { dn_number: "BL-2026-000031", ar_invoice_id: null }, credit_note: null, return_date: "2026-11-10", reason: "Matériel endommagé pendant le transport routier entre Bobo-Dioulasso et Ouagadougou", status: "completed", total: 250_000, lines: [] },
];
const invoices = [
  { id: "i1", invoice_number: "FAC-2026-000987", customer_id: "c1", customer: cust, invoice_date: "2026-11-09", due_date: "2026-12-09", status: "partially_paid", subtotal: 12_500_000, tax_amount: 2_250_000, total: 14_750_000, amount_paid: 4_000_000, currency: "XOF", notes: "Livraison partielle" },
  { id: "i2", invoice_number: "BROUILLON-1a2b3c4d", customer_id: "c1", customer: cust, invoice_date: "2026-11-20", due_date: "2026-12-20", status: "draft", subtotal: 500, tax_amount: 90, total: 590, amount_paid: 0, currency: "USD", fx_total: 0.98, exchange_rate: 602.5 },
  { id: "i3", invoice_number: "FAC-2026-000900", customer_id: "c1", customer: cust, invoice_date: "2026-08-01", due_date: "2026-08-31", status: "overdue", subtotal: 3_000_000, tax_amount: 540_000, total: 3_540_000, amount_paid: 0, currency: "XOF" },
];
const payments = [
  { id: "p1", payment_type: "ar_receipt", invoice_id: "i1", customer_id: "c1", payment_date: "2026-11-15", amount: 4_000_000, payment_method: "bank_transfer", reference: "VIR-ORABANK-2026-11-15-000123", status: "completed", journal_entry_id: "je1" },
];
const creditNotes = [
  { id: "cn1", credit_note_number: "AV-2026-0001", invoice_id: "i1", customer_id: "c1", invoice: { invoice_number: "FAC-2026-000987" }, customer: cust, credit_date: "2026-11-16", reason: "Remise commerciale accordée après réclamation", subtotal: 100_000, tax_amount: 18_000, total: 118_000, amount_allocated: 118_000, amount_refunded: 0, lines: [] },
];
const advances = [
  { id: "a1", advance_number: "ACP-2026-0001", customer_id: "c1", customer: cust, received_date: "2026-11-01", amount: 2_000_000, amount_applied: 500_000, amount_refunded: 0, reference: "Chèque BOA 0001234" },
];
const aging = [
  { customer_id: "c1", customer_name: longCustomer, invoice_id: "i3", invoice_number: "FAC-2026-000900", due_date: "2026-08-31", outstanding: 3_540_000, days_overdue: 88, bucket: "61-90", current: 0, days_1_30: 0, days_31_60: 0, days_61_90: 3_540_000, days_over_90: 0 },
];
// V497 : position des clients à une date (une facture échue, un acompte non utilisé) et comptes 411 / 4191 à la même date.
const agingAt = [
  { kind: "invoice", document_id: "i3", document_number: "FAC-2026-000900", customer_id: "c1", customer_name: longCustomer, document_date: "2026-08-01", due_date: "2026-08-31", total: 3_540_000, settled: 0, outstanding: 3_540_000, days_overdue: 88, currency: null, fx_total: null },
  { kind: "advance", document_id: "a1", document_number: "ACP-2026-0001", customer_id: "c1", customer_name: longCustomer, document_date: "2026-11-01", due_date: "2026-11-01", total: 2_000_000, settled: 500_000, outstanding: -1_500_000, days_overdue: 0, currency: null, fx_total: null },
];
const ledgerAt = [{ receivable: 3_540_000, receivable_pending: 0, advances: 1_500_000, advances_pending: 0 }];
const exposure = [{ customer_id: "c1", customer_name: longCustomer, outstanding: 14_290_000, overdue: 3_540_000, credit_limit: 25_000_000, available: 10_710_000 }];

const rows: Record<string, unknown> = {
  customers, quotations, sales_orders: orders, delivery_notes: deliveries, customer_returns: returns, ar_invoices: invoices,
  payments, ar_credit_notes: creditNotes, ar_customer_advances: advances, ar_aging_view: aging, ar_credit_exposure_view: exposure,
};

async function seed(page: Page) {
  const access = { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "sales.view", "ar.view", "customers.view", "customers.manage", "ar.invoice", "ar.receipt", "ar.credit_note", "ar.refund", "ar.settings", "sales.settings", "sales.export", "taxes.manage", "documents.attach"] };
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: access }));
  await page.route("**/rest/v1/rpc/ar_aging_at*", route => route.fulfill({ json: agingAt }));
  await page.route("**/rest/v1/rpc/ar_ledger_at*", route => route.fulfill({ json: ledgerAt }));
  for (const [table, json] of Object.entries(rows)) {
    await page.route(`**/rest/v1/${table}?*`, route => route.request().method() === "GET"
      ? route.fulfill({ json: route.request().headers()["accept"]?.includes("vnd.pgrst.object") ? (json as unknown[])[0] : json })
      : route.fallback());
  }
}

const routes = ["/sales", "/sales/transactions", "/sales/master-data", "/sales/reporting", "/sales/control", "/sales/settings",
  "/receivables", "/receivables/transactions", "/receivables/aging", "/receivables/reporting", "/receivables/control", "/receivables/settings", "/customers"];

async function measure(page: Page, where: string, failures: string[]) {
  const overflow = await page.evaluate(() => {
    const main = document.querySelector("main");
    return { document: document.documentElement.scrollWidth - document.documentElement.clientWidth, main: main ? main.scrollWidth - main.clientWidth : 0 };
  });
  if (overflow.document > 1 || overflow.main > 1) {
    const culprits = await page.evaluate(() => {
      const limit = document.querySelector("main")?.getBoundingClientRect().right ?? innerWidth;
      return [...document.querySelectorAll("main *")].filter(el => {
        const r = el.getBoundingClientRect();
        if (r.right <= limit + 1 || !r.width) return false;
        // Les zones à défilement local sont admises : seul ce qui dépasse sans conteneur défilant compte.
        for (let p = el.parentElement; p && p.tagName !== "MAIN"; p = p.parentElement) {
          const s = getComputedStyle(p);
          if (/(auto|scroll|hidden)/.test(s.overflowX)) return false;
        }
        return true;
      }).slice(0, 4).map(el => `${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 3).join(".")} «${(el.textContent ?? "").trim().slice(0, 40)}»`);
    });
    failures.push(`${where} : débordement ${JSON.stringify(overflow)} ${culprits.join(" | ")}`);
  }
  const unnamed = await page.locator("main table:visible").evaluateAll(t => t.filter(x => !x.getAttribute("aria-label") && !x.getAttribute("aria-labelledby") && !x.querySelector("caption")).length);
  if (unnamed) failures.push(`${where} : ${unnamed} tableau(x) sans nom`);
  const fields = await page.locator('main input:not([type="hidden"]):not([type="checkbox"]), main select, main textarea, main [role="combobox"]').evaluateAll(els => els
    .filter(el => el.getClientRects().length && !(el as HTMLInputElement).labels?.length && !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby"))
    .map(el => `${el.tagName} ${el.getAttribute("placeholder") || el.id || ""}`));
  if (fields.length) failures.push(`${where} : champs sans libellé ${fields.join(", ")}`);
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    // Cibles tactiles : 44 px sur téléphone (docs/design-system.md, « Densité »).
    const small = await page.locator('main button:visible, main a[href]:visible, main [role="tab"]:visible, main [role="checkbox"]:visible').evaluateAll(els => els
      .filter(el => el.isConnected).map(el => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ el, r }) => r.height < 43.5 && !(el.getAttribute("role") === "switch" && parseFloat(getComputedStyle(el, "::after").height) >= 43.5) && !el.closest("nav[aria-label*='Fil'], nav[aria-label*='fil']") && !el.closest("p, li > span"))
      .map(({ el, r }) => `${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 22)} ${Math.round(r.width)}×${Math.round(r.height)}`));
    if (small.length) failures.push(`${where} : ${small.length} cible(s) < 44 px : ${[...new Set(small)].slice(0, 8).join(" ; ")}`);
  }
}

test.describe.configure({ mode: "parallel" });

for (const width of [320, 390, 768, 1440]) for (const route of routes) {
  test(`${route} à ${width}px`, async ({ page }, info) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    const failures: string[] = [];
    let where = route;
    page.on("pageerror", error => failures.push(`${where} : erreur ${error.message}`));
    await page.goto(route, { waitUntil: "networkidle" });
    await expect(page.locator("h1:visible").first()).toBeVisible({ timeout: 10_000 });
    await measure(page, route, failures);
    const seen = new Set<string>();
    // Les onglets imbriqués apparaissent après un clic : on relit la liste à chaque tour.
    for (let guard = 0; guard < 25; guard++) {
      const names = (await page.locator('main [role="tab"]:visible').allInnerTexts()).map(n => n.trim()).filter(Boolean);
      const next = names.find(n => !seen.has(n));
      if (!next) break;
      seen.add(next);
      where = `${route} › ${next}`;
      const tab = page.locator('main [role="tab"]:visible').filter({ hasText: next }).first();
      try { await tab.click({ timeout: 5000 }); } catch { failures.push(`${where} : onglet non cliquable`); continue; }
      // Sans cette attente, la mesure peut lire l'onglet précédent pendant qu'il disparaît (cibles « 0×0 »).
      await expect(tab, where).toHaveAttribute("aria-selected", "true");
      await page.waitForLoadState("networkidle");
      await measure(page, where, failures);
    }
    if (width === 390) await page.screenshot({ path: info.outputPath("page.png"), fullPage: true });
    if (failures.length) console.log(`CONSTATS ${width}px ${JSON.stringify(failures)}`);
    expect(failures).toEqual([]);
  });
}

const dialogs: { route: string; opener: string; tab?: string }[] = [
  { route: "/sales/transactions", opener: "Nouveau devis" },
  { route: "/sales/transactions", opener: "Nouvelle commande" },
  { route: "/receivables/transactions", opener: "Nouvelle facture client" },
  { route: "/receivables/transactions", opener: "Encaissement client" },
  { route: "/receivables/transactions", opener: "Acompte client" },
  { route: "/receivables/transactions", opener: "Relevé de compte" },
  { route: "/customers", opener: "Ajouter un client" },
];

for (const width of [320, 390]) for (const { route, opener, tab } of dialogs) {
  test(`dialogue « ${opener} » à ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await seed(page);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(route, { waitUntil: "networkidle" });
    if (tab) await page.getByRole("tab", { name: tab, exact: true }).click();
    await page.getByRole("button", { name: opener }).first().click();
    const dialog = page.getByRole("dialog").last();
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(400); // animation de zoom à l'ouverture
    const report = await dialog.evaluate(root => {
      const box = root.getBoundingClientRect();
      const controls = [...root.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), select, textarea, button, [role="combobox"]')]
        .filter(el => el.getClientRects().length && !el.closest('[role="table"], table'));
      const small = controls
        .map(el => ({ el, r: el.getBoundingClientRect(), s: getComputedStyle(el) }))
        .filter(({ el, r, s }) => r.height < 43.5 || (el.matches("input, select, textarea, [role=combobox]") && parseFloat(s.fontSize) < 16))
        .map(({ el, r, s }) => `${el.tagName.toLowerCase()}«${(el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || el.id || "").trim().slice(0, 25)}» ${Math.round(r.height)}px/${s.fontSize}`);
      return { controls: controls.length, left: box.left, right: innerWidth - box.right, overflow: root.scrollWidth - root.clientWidth, small: small.slice(0, 12), smallCount: small.length };
    });
    const findings = [
      ...(report.left < -1 || report.right < -1 ? [`hors écran ${JSON.stringify(report)}`] : []),
      ...(report.overflow > 1 ? [`débordement interne ${report.overflow}px`] : []),
      ...(report.smallCount ? [`${report.smallCount} contrôle(s) < 44 px ou texte < 16 px : ${report.small.join(", ")}`] : []),
      ...errors.map(e => `erreur ${e}`),
    ];
    // Garde-fou : une mesure sans aucun contrôle trouvé ne prouverait rien.
    expect(report.controls).toBeGreaterThan(2);
    if (findings.length) console.log(`CONSTATS ${width}px ${opener} ${JSON.stringify(findings)}`);
    expect(findings).toEqual([]);
  });
}

// La souris restée sur l'onglet peut se trouver au-dessus du graphique : l'infobulle d'un nom long ne doit pas élargir la page.
for (const width of [390, 768]) test(`infobulle du graphique clients contenue à ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await seed(page);
  await page.goto("/receivables/reporting", { waitUntil: "networkidle" });
  const tabs = page.locator('main [role="tab"]:visible');
  let shown = 0;
  for (let i = 0; i < await tabs.count(); i++) {
    await tabs.nth(i).click();
    await page.waitForLoadState("networkidle");
    for (const chart of await page.locator("main .recharts-wrapper:visible").all()) {
      await chart.scrollIntoViewIfNeeded();
      const box = (await chart.boundingBox())!;
      for (const x of [0.4, 0.9]) {
        await page.mouse.move(box.x + box.width * x, box.y + box.height * 0.4);
        const tip = chart.locator(".recharts-tooltip-wrapper");
        await expect(tip).toBeVisible();
        shown++;
        await page.waitForTimeout(500); // fin du déplacement animé de l'infobulle
        expect(await page.locator("main").evaluate((m) => m.scrollWidth - m.clientWidth)).toBeLessThanOrEqual(1);
      }
    }
  }
  expect(shown).toBeGreaterThan(0);
});
