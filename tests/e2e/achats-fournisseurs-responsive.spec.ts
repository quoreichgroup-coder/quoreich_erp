import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

// Audit du module Achats et fournisseurs : chaque page, chaque onglet, quatre largeurs, avec des
// données aux libellés longs (le contrôle global des routes ne voit que des listes vides).
// Même méthode que ventes-clients-responsive.spec.ts.

const longSupplier = "Compagnie ouest-africaine d'importation de pièces détachées et de matériels miniers SA";
const sup = { id: "s1", name: longSupplier, payment_terms: 45 };
const suppliers = [
  { id: "s1", code: "FRS-000000000001", name: longSupplier, legal_name: longSupplier, email: "comptabilite.clients@importation-miniere.ci", phone: "+225 27 20 00 00 00",
    city: "Abidjan", country: "CI", currency: "EUR", default_incoterm: "CIF", lead_time_days: 45, payment_terms: 45, status: "active", is_active: true,
    tax_id: "CI-ABJ-2015-B-123456", bank_name: "Société Générale Côte d'Ivoire", bank_account: "CI008 01001 012345678901 23", bank_swift: "SGCICIAB", bank_verified: false },
  { id: "s2", code: "FRS-2", name: "Fournisseur court", status: "inactive", is_active: false, payment_terms: 0, currency: "XOF" },
];
const prLines = [{ id: "rl1", description: "Roulement à rouleaux coniques pour concasseur primaire, référence constructeur 32222-J2/Q", quantity: 4, estimated_unit_cost: 1_250_000, total: 5_000_000 }];
const requisitions = [
  { id: "pr1", pr_number: "DA-2026-000123", requested_by: "u1", request_date: "2026-11-02", needed_by: "2026-12-02", description: "Pièces de rechange du concasseur primaire de l'usine de traitement", status: "pending_approval", estimated_total: 5_000_000, justification: "Remplacement préventif avant la campagne de production", lines: prLines, created_by: "u2" },
  { id: "pr2", pr_number: "DA-2026-000124", request_date: "2026-11-03", status: "draft", estimated_total: 1000, lines: [], created_by: "u1" },
];
const poLines = [{ id: "pl1", description: prLines[0].description, quantity: 4, unit_cost: 1_250_000, total: 5_000_000, quantity_received: 2 }];
const orders = [
  { id: "po1", po_number: "BC-2026-000045", supplier_id: "s1", supplier: sup, order_date: "2026-11-05", expected_date: "2026-12-20", status: "partially_received", subtotal: 5_000_000, tax_amount: 900_000, total: 5_900_000, currency: "EUR", exchange_rate: 655.957, fx_total: 8994.49, incoterm: "CIF", lines: poLines, created_by: "u2" },
  { id: "po2", po_number: "BC-2026-000046", supplier_id: "s2", supplier: { name: "Fournisseur court" }, order_date: "2026-11-06", status: "draft", total: 500, lines: [], created_by: "u1" },
];
const receipts = [
  { id: "gr1", gr_number: "BR-2026-000031", po_id: "po1", po: { po_number: "BC-2026-000045", supplier: { name: longSupplier } }, receipt_date: "2026-11-20", status: "completed", notes: "Deux roulements livrés, reliquat attendu au prochain départ maritime", lines: [{ id: "gl1", po_line_id: "pl1", quantity_received: 2, description: prLines[0].description }] },
];
const apInvoices = [
  { id: "ai1", invoice_number: "FF-CI-2026-000987654", supplier_id: "s1", supplier: sup, po_id: "po1", invoice_date: "2026-11-21", due_date: "2027-01-05", status: "open", approval_status: "approved", subtotal: 2_500_000, tax_amount: 450_000, total: 2_950_000, amount_paid: 1_000_000, currency: "EUR", exchange_rate: 655.957, fx_total: 4497.24, created_by: "u2" },
  { id: "ai2", invoice_number: "FF-2", supplier_id: "s2", supplier: { name: "Fournisseur court" }, invoice_date: "2026-11-22", due_date: "2026-12-22", status: "draft", approval_status: "draft", subtotal: 500, tax_amount: 90, total: 590, amount_paid: 0, created_by: "u1" },
];
const payments = [
  { id: "p1", payment_type: "ap_payment", invoice_id: "ai1", supplier_id: "s1", payment_date: "2026-11-25", amount: 1_000_000, payment_method: "bank_transfer", reference: "VIR-SGCI-2026-11-25-000123456", status: "completed", journal_entry_id: "je1" },
];
const creditNotes = [
  { id: "acn1", credit_note_number: "AVF-2026-0001", invoice_id: "ai1", supplier_id: "s1", invoice: { invoice_number: "FF-CI-2026-000987654" }, supplier: { name: longSupplier }, credit_date: "2026-11-26", reason: "Roulement non conforme retourné au fournisseur après contrôle qualité", subtotal: 100_000, tax_amount: 18_000, total: 118_000, amount_allocated: 118_000 },
];
const supplierReturns = [
  { id: "sr1", return_number: "RTF-2026-0001", supplier: { name: longSupplier }, gr: { gr_number: "BR-2026-000031" }, po: { po_number: "BC-2026-000045" }, return_date: "2026-11-24", reason: "Roulement non conforme à la référence commandée", status: "completed", total: 1_250_000, lines: [] },
];
const aging = [{ supplier_id: "s1", supplier_name: longSupplier, invoice_id: "ai1", invoice_number: "FF-CI-2026-000987654", due_date: "2027-01-05", outstanding: 1_950_000, days_overdue: 0, current: 1_950_000, days_1_30: 0, days_31_60: 0, days_61_90: 0, days_over_90: 0 }];
const followup = [{ po_id: "po1", po_number: "BC-2026-000045", supplier_id: "s1", supplier_name: longSupplier, order_date: "2026-11-05", expected_date: "2026-12-20", promised_date: "2026-12-20", ordered_qty: 4, received_qty: 2, remaining_qty: 2, days_late: 0, state: "on_time", status: "partially_received" }];
const supplierItems = [{ id: "si1", supplier_id: "s1", supplier: { name: longSupplier }, item_id: "it1", item: { sku: "ROUL-32222", name: prLines[0].description }, supplier_ref: "32222-J2/Q", price: 1_250_000, currency: "EUR", lead_time_days: 45, min_order_qty: 2, order_multiple: 2, is_preferred: true, is_active: true }];
const rfqs = [{ id: "rfq1", rfq_number: "DP-2026-0001", status: "sent", requisition: { pr_number: "DA-2026-000123" }, response_due: "2026-11-30", title: "Roulements pour concasseur primaire", lines: [{ id: "x" }], suppliers: [{ status: "invited" }, { status: "quoted" }] }];
const importFiles = [{ id: "if1", file_number: "IMP-2026-0001", supplier: { name: longSupplier }, orders: [{ po_id: "po1" }], status: "in_transit", transport_mode: "sea", bill_of_lading: "MEDU1234567890", eta: "2026-12-15", origin_country: "FR", destination_country: "BF", created_at: "2026-11-10" }];

const rows: Record<string, unknown> = {
  suppliers, purchase_requisitions: requisitions, purchase_orders: orders, goods_receipts: receipts, ap_invoices: apInvoices, payments,
  ap_credit_notes: creditNotes, supplier_returns: supplierReturns, ap_aging_view: aging, purchase_order_followup_view: followup,
  supplier_items: supplierItems, rfqs, import_files: importFiles, requisition_lines: prLines, po_lines: poLines,
};

async function seed(page: Page) {
  const access = { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "procurement.requisition", "procurement.order", "procurement.receive", "procurement.settings",
    "procurement.followup", "procurement.replenish", "procurement.return", "procurement.rfq", "procurement.rfq_award", "procurement.import",
    "suppliers.manage", "suppliers.delete", "suppliers.verify_bank", "ap.invoice", "ap.pay", "ap.credit_note", "ap.settings", "documents.attach"] };
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: access }));
  for (const [table, json] of Object.entries(rows)) {
    await page.route(`**/rest/v1/${table}?*`, route => route.request().method() === "GET"
      ? route.fulfill({ json: route.request().headers()["accept"]?.includes("vnd.pgrst.object") ? (json as unknown[])[0] : json })
      : route.fallback());
  }
}

const routes = ["/procurement", "/procurement/transactions", "/procurement/master-data", "/procurement/reporting", "/procurement/control", "/procurement/settings",
  "/payables", "/payables/transactions", "/payables/payment-planning", "/payables/reporting", "/payables/control", "/payables/settings", "/suppliers"];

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
          if (/(auto|scroll|hidden)/.test(getComputedStyle(p).overflowX)) return false;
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
    test.setTimeout(150_000);
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    const failures: string[] = [];
    let where = route;
    page.on("pageerror", error => failures.push(`${where} : erreur ${error.message}`));
    await page.goto(route, { waitUntil: "networkidle" });
    // Une page blanche est presque toujours une exception de rendu : on la montre plutôt qu'un simple « h1 absent ».
    await expect(page.locator("h1:visible").first(), failures.join(" | ")).toBeVisible({ timeout: 10_000 });
    await measure(page, route, failures);
    const seen = new Set<string>();
    // Les onglets imbriqués apparaissent après un clic : on relit la liste à chaque tour.
    for (let guard = 0; guard < 30; guard++) {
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

const dialogs: { route: string; opener: string | RegExp; tab?: string }[] = [
  { route: "/procurement/transactions", opener: /^(New Requisition|Nouvelle demande)/ },
  { route: "/procurement/transactions", opener: /^(New PO|Nouvelle commande)/ },
  { route: "/procurement/transactions", opener: "Nouvelle réception" },
  { route: "/payables/transactions", opener: /^(Create Invoice|Nouvelle facture|Créer)/ },
  { route: "/payables/transactions", opener: "Règlement fournisseur" },
  { route: "/payables/transactions", opener: "Avance fournisseur" },
  { route: "/suppliers", opener: "Ajouter un fournisseur" },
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
      const culprits = [...root.querySelectorAll("*")].filter(el => {
        const r = el.getBoundingClientRect();
        if (r.right <= box.right + 1 || !r.width) return false;
        for (let p = el.parentElement; p && p !== root; p = p.parentElement) if (/(auto|scroll|hidden)/.test(getComputedStyle(p).overflowX)) return false;
        return true;
      }).slice(0, 4).map(el => `${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 4).join(".")}`);
      return { controls: controls.length, left: box.left, right: innerWidth - box.right, overflow: root.scrollWidth - root.clientWidth, culprits, small: small.slice(0, 12), smallCount: small.length };
    });
    const findings = [
      ...(report.left < -1 || report.right < -1 ? [`hors écran ${JSON.stringify(report)}`] : []),
      ...(report.overflow > 1 ? [`débordement interne ${report.overflow}px ${report.culprits.join(" | ")}`] : []),
      ...(report.smallCount ? [`${report.smallCount} contrôle(s) < 44 px ou texte < 16 px : ${report.small.join(", ")}`] : []),
      ...errors.map(e => `erreur ${e}`),
    ];
    // Garde-fou : une mesure sans aucun contrôle trouvé ne prouverait rien.
    expect(report.controls).toBeGreaterThan(2);
    if (findings.length) console.log(`CONSTATS ${width}px ${opener} ${JSON.stringify(findings)}`);
    expect(findings).toEqual([]);
  });
}
