import { readFile } from "node:fs/promises";
import { test, expect, ALL_PERMISSIONS, type Page, type Locator } from "./fixtures/test";
import type { Route } from "@playwright/test";

const article = "Matériel de contrôle et de maintenance avec une désignation professionnelle très longue";
const supplier = "Fournisseur international de matériels et de services pour les entreprises";
const code = `ART-${"0123456789".repeat(5)}`;
const items = [{ id: "i1", code, name: article, unit: "unité", item_type: "stock" }, { id: "i2", code: "ART-002", name: "Accessoires", unit: "pièce", item_type: "stock" }, { id: "service", code: "SERVICE-EXCLU", name: "Service", item_type: "service" }];
const suppliers = [{ id: "s1", name: supplier, status: "active" }, { id: "s2", name: "Autre fournisseur", status: "active" }];
const warehouses = [{ id: "w1", code: "DEPOT-PRINCIPAL", name: "Dépôt principal pour les équipements et la maintenance", status: "active", is_default: true }];
const catalog = [{ id: "c1", supplier_id: "s1", item_id: "i1", supplier: suppliers[0], item: items[0], supplier_ref: "REF-FOURNISSEUR-001", unit_price: 125.5, currency: "EUR", lead_time_days: 7, min_order_qty: 2, order_multiple: 3, is_preferred: true },
  { id: "c2", supplier_id: "s2", item_id: "i2", supplier: suppliers[1], item: items[1], supplier_ref: "AUTRE-REF", unit_price: 500, currency: "XOF", lead_time_days: 2, min_order_qty: 1, order_multiple: 1, is_preferred: false }];
const rules = [{ id: "r1", item_id: "i1", warehouse_id: "w1", item: items[0], warehouse: warehouses[0], method: "min_max", reorder_point: 10, safety_stock: 2, max_qty: 20, order_qty: 0, active: true },
  { id: "r2", item_id: "i2", warehouse_id: null, item: items[1], warehouse: null, method: "reorder_point", reorder_point: 5, safety_stock: 1, max_qty: 0, order_qty: 8, active: false }];
// Prévision par règle (V170, `replenishment_rule_scope_view`) : la règle active r1 est sous son point de commande.
const scope = { available_scope: true, scope_conflict: false, overdue_on_order: 0, procurement_mode: "purchased", item_status: "active" };
const projection = [{ ...scope, rule_id: "r1", item_id: "i1", warehouse_id: "w1", on_hand: 4, available_on_hand: 4, on_order: 3, reserved: 2, projected: 5 },
  { ...scope, rule_id: "r2", item_id: "i2", warehouse_id: null, on_hand: 12, available_on_hand: 12, on_order: 0, reserved: 0, projected: 12 }];
const proposals = ["proposed", "proposed", "converted", "dismissed"].map((status, index) => ({ id: `p${index + 1}`, item_id: "i1", item: { ...items[0], code: `PROP-${index + 1}` }, warehouse: warehouses[0], supplier: suppliers[0], status,
  projected: 5, reorder_point: 10, quantity: 15, unit_price: 125.5, price_amount: status === "proposed" ? "125.5" : null, currency: "EUR", needed_by: "2026-12-10", requisition: status === "converted" ? { pr_number: "PR-CREEE-001" } : null }));
const followup = [{ po_id: "po1", po_number: "PO-SUIVI-001", supplier_name: supplier, incoterm: "CIP", order_date: "2026-11-01", promised_date: "2026-11-20", supplier_confirmed_date: null, days_late: 7, grace_days: 2, value_remaining: 12500.5, supplier_reference: "REFERENCE-CONFIRMEE", followup_state: "late" },
  { po_id: "po2", po_number: "PO-SUIVI-002", supplier_name: "Autre fournisseur", incoterm: null, order_date: "2026-11-02", promised_date: null, days_late: 0, value_remaining: 400, supplier_reference: null, followup_state: "unconfirmed" }];

async function rights(page: Page, permissions = [...ALL_PERMISSIONS, "procurement.view", "inventory.view", "procurement.followup", "procurement.replenish"]) {
  const access = { roles: ["admin"], permissions };
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: access }));
  await page.route("**/api/v1/authorizations/me", route => route.fulfill({ json: access }));
}
test.beforeEach(async ({ page }) => {
  // Le même contrôle de rendu peut être dirigé vers l'aperçu sur site ; aucune API réelle n'est appelée.
  await page.route("**/api/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    const metadata: Record<string, unknown> = {
      "/api/v1/me": { id: "e2e-user", tenant_id: "t-1", full_name: "Utilisateur de test" },
      "/api/v1/tenant": { name: "Société de test", currency: "XOF" },
      "/api/v1/fiscal-calendar": { years: [], periods: [], modules: [], locks: [] },
    };
    return route.fulfill({ json: metadata[path] ?? [] });
  });
  await rights(page);
  const data: [string, string, unknown][] = [
    ["items", "inventory/items", items], ["warehouses", "inventory/warehouses", warehouses], ["suppliers", "ap/suppliers", suppliers],
    ["supplier_items", "procurement/supplier-items", catalog], ["item_replenishment_rules", "procurement/replenishment-rules", rules],
    ["replenishment_rule_scope_view", "procurement/replenishment-rule-scope", projection], ["replenishment_proposals", "procurement/replenishment-proposals", proposals],
    ["purchase_order_followup_view", "procurement/followup", followup],
  ];
  for (const [table, api, rows] of data) {
    await page.route(`**/rest/v1/${table}?*`, route => postgrest(route, rows as unknown[]));
    await page.route(`**/api/v1/${api}`, route => route.fulfill({ json: rows }));
  }
});

// Comme PostgREST : `offset` au-delà des lignes = page vide, total dans `content-range` (lectures paginées), et les
// projections `alias:colonne::text` de `select` (lectures exactes des prix et quantités) calculées sur la ligne.
function postgrest(route: Route, list: unknown[]) {
  const url = new URL(route.request().url());
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const casts = [...(url.searchParams.get("select") ?? "").matchAll(/([a-z_]+):([a-z_]+)::text/g)];
  const slice = list.slice(offset).map(row => {
    const out = { ...(row as Record<string, unknown>) };
    for (const [, alias, column] of casts) if (!(alias in out)) out[alias] = out[column] == null ? null : String(out[column]);
    return out;
  });
  return route.fulfill({ json: slice, headers: { "content-range": `${offset}-${offset + slice.length - 1}/${list.length}`,
    "access-control-expose-headers": "content-range" } });
}

async function open(page: Page, kind: "followup" | "catalog" | "rules" | "proposals") {
  if (kind === "catalog") await page.goto("/procurement/master-data");
  else if (kind === "rules") await page.goto("/inventory/master-data?tab=replenishment");
  else { await page.goto("/procurement/transactions"); await page.getByRole("tab", { name: kind === "followup" ? "Suivi des livraisons" : "Réapprovisionnement", exact: true }).click(); }
  return page.getByRole("region", { name: { followup: "Suivi des livraisons", catalog: "Catalogue fournisseurs", rules: "Règles de réapprovisionnement", proposals: "Propositions de réapprovisionnement" }[kind], exact: true });
}
async function contained(page: Page, root?: Locator) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(await page.locator("main").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  if (root) expect(await root.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
}
async function touch(dialog: Locator, fields: Locator[]) {
  await dialog.evaluate(async el => { await Promise.all(el.getAnimations().map(a => a.finished.catch(() => {}))); });
  for (const field of fields) {
    const box = await field.evaluate(el => ({ width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height, size: parseFloat(getComputedStyle(el).fontSize) }));
    expect(box.width).toBeGreaterThan(180); expect(box.height).toBeGreaterThanOrEqual(44); expect(box.size).toBeGreaterThanOrEqual(16);
  }
}

test("les quatre registres gardent leurs données et leurs légendes du mobile au bureau", async ({ page }, info) => {
  test.setTimeout(90_000);
  for (const [kind, label, count] of [["followup", "Suivi des livraisons", 2], ["catalog", "Catalogue fournisseurs", 2], ["rules", "Règles de réapprovisionnement", 2], ["proposals", "Propositions de réapprovisionnement", 4]] as const) {
    const panel = await open(page, kind); const table = panel.getByRole("table", { name: label, exact: true }); await expect(table.locator("tbody tr")).toHaveCount(count);
    for (const width of [320, 390, 767, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 }); await expect.poll(() => table.locator("tbody tr").first().evaluate(el => getComputedStyle(el).display)).toBe(width < 768 ? "grid" : "table-row");
      await expect(table.locator("tbody tr")).toHaveCount(count); await contained(page);
      if (width === 390) {
        const row = table.locator("tbody tr").first(); await expect(row).toContainText(kind === "rules" ? article : supplier);
        const label = kind === "followup" ? "Reste à recevoir" : kind === "rules" ? "Prévisionnel" : "Prix";
        await expect(row.getByRole("cell").filter({ has: page.getByText(label, { exact: true }) })).toContainText(kind === "followup" ? /12\s*500,5/ : kind === "rules" ? "5" : "125,5 EUR");
        await row.screenshot({ path: info.outputPath(`${kind}-390.png`) });
      }
    }
  }
});

test("le suivi filtre et exporte les mêmes commandes", async ({ page }) => {
  const panel = await open(page, "followup"); const late = panel.getByRole("button", { name: "En retard (1)", exact: true }); await late.click(); await expect(late).toHaveAttribute("aria-pressed", "true"); await expect(panel.getByTestId("po-followup-row")).toHaveCount(1);
  const pending = page.waitForEvent("download"); await panel.getByRole("button", { name: "Exporter le suivi des livraisons", exact: true }).click(); const csv = await readFile((await (await pending).path())!, "utf8"); expect(csv).toContain("PO-SUIVI-001"); expect(csv).not.toContain("PO-SUIVI-002");
  await expect(page.getByTestId("btn-export-csv")).toHaveCount(0);
});

test("le catalogue exporte les lignes et les devises affichées", async ({ page }) => {
  const panel = await open(page, "catalog"); await expect(panel.getByTestId("supplier-item-row")).toHaveCount(2); const pending = page.waitForEvent("download"); await panel.getByRole("button", { name: "Exporter le catalogue fournisseurs", exact: true }).click();
  const csv = await readFile((await (await pending).path())!, "utf8"); for (const value of [supplier, article, "REF-FOURNISSEUR-001", "AUTRE-REF", "EUR", "XOF"]) expect(csv).toContain(value);
});

for (const kind of ["ack", "reschedule"] as const) test(`le suivi ${kind} conserve les champs, le contrat et le focus après erreur`, async ({ page }, info) => {
  const calls: unknown[] = []; let done = false;
  await page.route("**/rest/v1/purchase_order_followup_view?*", route => route.fulfill({ json: done && kind === "reschedule" ? [{ ...followup[0], followup_state: "on_time", days_late: 0 }] : followup }));
  await page.route(`**/rest/v1/rpc/${kind === "ack" ? "acknowledge_purchase_order" : "reschedule_purchase_order"}`, route => { calls.push(route.request().postDataJSON()); if (calls.length === 1) return route.fulfill({ status: 400, json: { message: "Action temporairement indisponible" } }); done = true; return route.fulfill({ json: null }); });
  await page.setViewportSize({ width: 320, height: 720 }); const panel = await open(page, "followup"); if (kind === "reschedule") await panel.getByRole("button", { name: "En retard (1)", exact: true }).click();
  const trigger = panel.getByTestId("po-followup-row").first().getByRole("button", { name: kind === "ack" ? "Accusé de réception" : "Replanifier", exact: true }); await trigger.click(); const dialog = page.getByRole("dialog"); await touch(dialog, [dialog.locator("#fu-date"), dialog.locator("#fu-text")]);
  if (kind === "reschedule") await expect(dialog.getByRole("button", { name: "Enregistrer", exact: true })).toBeDisabled();
  await dialog.locator("#fu-date").fill("2026-12-05"); await dialog.locator("#fu-text").fill("  Confirmation fournisseur  "); await page.setViewportSize({ width: 1440, height: 900 }); await page.setViewportSize({ width: 390, height: 720 }); await contained(page, dialog); await dialog.screenshot({ path: info.outputPath(`${kind}-390.png`) });
  await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click(); await expect(page.getByText("Action temporairement indisponible", { exact: true })).toBeVisible(); await expect(dialog.locator("#fu-text")).toHaveValue("  Confirmation fournisseur  "); await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click(); await expect(dialog).toHaveCount(0);
  if (kind === "reschedule") await expect(panel.getByRole("heading", { name: "Suivi des livraisons", exact: true })).toBeFocused(); else await expect(trigger).toBeFocused();
  const payload = kind === "ack" ? { _po_id: "po1", _supplier_reference: "Confirmation fournisseur", _confirmed_date: "2026-12-05" } : { _po_id: "po1", _new_date: "2026-12-05", _reason: "Confirmation fournisseur" }; expect(calls).toEqual([payload, payload]);
});

test("la création catalogue reste tactile et conserve le prix, la devise et le fournisseur préféré", async ({ page }, info) => {
  await page.route("**/rest/v1/exchange_rates?*", route => route.fulfill({ json: [{ id: "eur", tenant_id: null, currency: "EUR", rate_date: "1999-01-01", rate: 655.957 }] }));
  const calls: Record<string, unknown>[] = [];
  await page.route("**/rest/v1/supplier_items?*", route => { if (route.request().method() !== "POST") return postgrest(route, catalog); calls.push(route.request().postDataJSON()); return calls.length === 1 ? route.fulfill({ status: 400, json: { message: "Catalogue indisponible" } }) : route.fulfill({ json: [{ id: "c-new" }] }); });
  await page.setViewportSize({ width: 320, height: 720 }); const panel = await open(page, "catalog"); const trigger = panel.getByRole("button", { name: "Nouvelle ligne de catalogue", exact: true }); await trigger.click(); const dialog = page.getByRole("dialog"); await touch(dialog, [dialog.locator("#si-supplier"), dialog.locator("#si-item"), dialog.locator("#si-unit_price")]);
  await dialog.locator("#si-supplier").selectOption("s1"); await dialog.locator("#si-item").selectOption("i1"); await dialog.locator("#si-supplier_ref").fill("REF-TEST"); await dialog.locator("#si-unit_price").fill("12,5"); await dialog.locator("#si-currency").selectOption("EUR"); await dialog.locator("#si-lead_time_days").fill("2,6"); await expect(dialog.getByRole("alert")).toHaveText("Délai : saisissez un nombre entier de jours positif ou nul."); await expect(dialog.getByRole("button", { name: "Enregistrer", exact: true })).toBeDisabled(); await dialog.locator("#si-lead_time_days").fill("3"); await dialog.locator("#si-min_order_qty").fill("2"); await dialog.locator("#si-order_multiple").fill("3"); await dialog.getByRole("checkbox").check();
  expect((await dialog.getByRole("checkbox").locator("..").boundingBox())!.height).toBeGreaterThanOrEqual(44); await page.setViewportSize({ width: 1440, height: 900 }); await page.setViewportSize({ width: 390, height: 720 }); await contained(page, dialog); await dialog.screenshot({ path: info.outputPath("catalogue-390.png") });
  await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click(); await expect(page.getByText("Catalogue indisponible", { exact: true })).toBeVisible(); await expect(dialog.locator("#si-unit_price")).toHaveValue("12,5"); await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click(); await expect(dialog).toHaveCount(0); await expect(trigger).toBeFocused();
  expect(calls).toEqual([1, 2].map(() => ({ tenant_id: "t-1", supplier_id: "s1", item_id: "i1", supplier_ref: "REF-TEST", unit_price: "12.5", currency: "EUR", lead_time_days: 3, min_order_qty: "2", order_multiple: "3", unit_id: null, is_preferred: true })));
});

test("les règles respectent les deux méthodes et gardent les valeurs après erreur", async ({ page }) => {
  const calls: Record<string, unknown>[] = [];
  await page.route("**/rest/v1/item_replenishment_rules?*", route => { if (route.request().method() !== "POST") return postgrest(route, rules); calls.push(route.request().postDataJSON()); return calls.length === 1 ? route.fulfill({ status: 400, json: { message: "Règle indisponible" } }) : route.fulfill({ json: [{ id: "r-new" }] }); });
  await page.setViewportSize({ width: 320, height: 720 }); const panel = await open(page, "rules"); const trigger = panel.getByRole("button", { name: "Nouvelle règle", exact: true }); await trigger.click(); const dialog = page.getByRole("dialog"); await touch(dialog, [dialog.locator("#rule-item"), dialog.locator("#rule-warehouse"), dialog.locator("#rule-method"), dialog.locator("#rule-reorder_point")]); await expect(dialog.locator("#rule-item option[value=service]")).toHaveCount(0);
  await dialog.locator("#rule-item").selectOption("i1"); await dialog.locator("#rule-reorder_point").fill("10"); await dialog.locator("#rule-safety_stock").fill("11"); await dialog.locator("#rule-max_qty").fill("20"); await expect(dialog.getByRole("button", { name: "Enregistrer", exact: true })).toBeDisabled(); await dialog.locator("#rule-safety_stock").fill("2");
  await dialog.locator("#rule-method").selectOption("reorder_point"); await dialog.locator("#rule-order_qty").fill("8,5"); await page.setViewportSize({ width: 1440, height: 900 }); await page.setViewportSize({ width: 390, height: 720 }); await contained(page, dialog); await expect(dialog.locator("#rule-order_qty")).toHaveValue("8,5");
  await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click(); await expect(page.getByText("Règle indisponible", { exact: true })).toBeVisible(); await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click(); await expect(dialog).toHaveCount(0); await expect(trigger).toBeFocused();
  expect(calls).toEqual([1, 2].map(() => ({ tenant_id: "t-1", item_id: "i1", warehouse_id: null, method: "reorder_point", reorder_point: 10, safety_stock: 2, order_qty: 8.5, max_qty: 0 })));
});

for (const kind of ["catalog", "rules"] as const) test(`la suppression ${kind} demande confirmation et conserve le dialogue après erreur`, async ({ page }) => {
  let removed = false; let calls = 0; const table = kind === "catalog" ? "supplier_items" : "item_replenishment_rules"; const data = kind === "catalog" ? catalog : rules;
  await page.route(`**/rest/v1/${table}?*`, route => { if (route.request().method() !== "DELETE") return postgrest(route, removed ? data.slice(1) : data); calls++; if (calls === 1) return route.fulfill({ status: 400, json: { message: "Suppression indisponible" } }); removed = true; return route.fulfill({ json: [{ id: data[0].id }] }); });
  await page.setViewportSize({ width: 320, height: 720 }); const panel = await open(page, kind); const trigger = panel.getByRole("button", { name: kind === "catalog" ? "Supprimer la ligne" : "Supprimer la règle", exact: true }).first(); await trigger.click(); const dialog = page.getByRole("alertdialog"); await expect(dialog).toBeVisible(); expect(calls).toBe(0); await dialog.getByRole("button", { name: "Annuler", exact: true }).click(); await expect(trigger).toBeFocused(); await trigger.click();
  await dialog.getByRole("button", { name: "Supprimer", exact: true }).click(); await expect(page.getByText("Suppression indisponible", { exact: true })).toBeVisible(); await expect(dialog).toBeVisible(); await dialog.getByRole("button", { name: "Supprimer", exact: true }).click(); await expect(dialog).toHaveCount(0); await expect(panel.getByRole("heading", { name: kind === "catalog" ? "Catalogue fournisseurs" : "Règles de réapprovisionnement", exact: true })).toBeFocused(); expect(calls).toBe(2);
});

test("les modifications sont accessibles au clavier et changent de ligne sans brouillon précédent", async ({ page }) => {
  for (const kind of ["catalog", "rules"] as const) {
    const panel = await open(page, kind); const first = panel.getByRole("button", { name: /^Modifier/ }).first(); await first.focus(); await page.keyboard.press("Enter"); let dialog = page.getByRole("dialog"); await expect(dialog).toBeVisible(); await dialog.locator(kind === "catalog" ? "#si-supplier_ref" : "#rule-reorder_point").fill("99"); await page.keyboard.press("Escape"); await expect(first).toBeFocused();
    await panel.getByRole("button", { name: /^Modifier/ }).nth(1).click(); dialog = page.getByRole("dialog"); await expect(dialog.locator(kind === "catalog" ? "#si-supplier_ref" : "#rule-reorder_point")).toHaveValue(kind === "catalog" ? "AUTRE-REF" : "5"); await page.keyboard.press("Escape");
  }
});

test("la conversion ignore une proposition écartée et conserve la sélection au redimensionnement", async ({ page }) => {
  let dismissed = false; const conversions: unknown[] = []; const rejections: unknown[] = [];
  let release!: () => void; const refreshGate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/rest/v1/replenishment_proposals?*", async route => { if (dismissed) await refreshGate; await postgrest(route, proposals.map(r => r.id === "p1" && dismissed ? { ...r, status: "dismissed" } : r)); });
  await page.route("**/rest/v1/rpc/dismiss_replenishment_proposal", route => { rejections.push(route.request().postDataJSON()); if (rejections.length === 1) return route.fulfill({ status: 400, json: { message: "Rejet indisponible" } }); dismissed = true; return route.fulfill({ json: null }); });
  await page.route("**/rest/v1/rpc/convert_replenishment_proposals", route => { conversions.push(route.request().postDataJSON()); return route.fulfill({ json: 1 }); });
  await page.setViewportSize({ width: 320, height: 720 }); const panel = await open(page, "proposals"); await panel.getByRole("checkbox", { name: "Sélectionner PROP-1", exact: true }).check(); await panel.getByRole("checkbox", { name: "Sélectionner PROP-2", exact: true }).check(); await page.setViewportSize({ width: 1440, height: 900 }); await page.setViewportSize({ width: 390, height: 720 }); await expect(panel.getByRole("checkbox", { name: "Sélectionner PROP-2", exact: true })).toBeChecked();
  await panel.getByTestId("replenishment-proposal-row").filter({ hasText: "PROP-1" }).getByRole("button", { name: "Écarter", exact: true }).click(); const dialog = page.getByRole("dialog"); await touch(dialog, [dialog.getByLabel("Motif (obligatoire)", { exact: true })]); await dialog.getByLabel("Motif (obligatoire)", { exact: true }).fill("  Besoin déjà couvert  "); await dialog.getByRole("button", { name: "Écarter", exact: true }).click(); await expect(page.getByText("Rejet indisponible", { exact: true })).toBeVisible(); await expect(dialog.getByLabel("Motif (obligatoire)", { exact: true })).toHaveValue("  Besoin déjà couvert  "); await dialog.getByRole("button", { name: "Écarter", exact: true }).click(); await expect(dialog).toHaveCount(0); await expect(panel.getByRole("heading", { name: "Propositions de réapprovisionnement", exact: true })).toBeFocused();
  await expect(panel.getByRole("checkbox", { name: "Sélectionner PROP-1", exact: true })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Convertir en demandes d'achat (1)", exact: true })).toBeEnabled(); await panel.getByRole("button", { name: "Convertir en demandes d'achat (1)", exact: true }).click(); expect(conversions).toEqual([{ _ids: ["p2"] }]); expect(rejections).toEqual([1, 2].map(() => ({ _id: "p1", _reason: "Besoin déjà couvert" }))); release();
  await expect(page.getByTestId("btn-export-csv")).toHaveCount(0);
});

test("une prévision en chargement ne ressemble pas à un stock nul", async ({ page }) => {
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); await page.route("**/rest/v1/replenishment_rule_scope_view?*", async route => { await gate; await postgrest(route, projection); });
  const panel = await open(page, "rules"); const row = panel.getByTestId("replenishment-rule-row").first(); await expect(row).toContainText("Prévision indisponible"); await expect(row).not.toContainText("Couvert"); release(); await expect(row).toContainText("À commander");
});

test("la lecture seule ne montre aucun contrôle d'écriture", async ({ page }) => {
  await rights(page, ["procurement.view", "inventory.view"]);
  for (const kind of ["followup", "catalog", "rules", "proposals"] as const) {
    const panel = await open(page, kind); await expect(panel.getByRole("table").locator("tbody tr")).toHaveCount(kind === "proposals" ? 4 : 2);
    await expect(panel.getByRole("button", { name: /Modifier|Supprimer|Accusé|Replanifier|Nouvelle|Calculer|Convertir|Écarter/ })).toHaveCount(0); await expect(panel.getByRole("checkbox")).toHaveCount(0);
  }
});

test("les erreurs de lecture ont une récupération et les états vides restent contenus", async ({ page }) => {
  let available = false;
  await page.route("**/rest/v1/purchase_order_followup_view?*", route => available ? route.fulfill({ json: [] }) : route.fulfill({ status: 500, json: { message: "Lecture du suivi indisponible" } }));
  await page.setViewportSize({ width: 320, height: 720 }); const panel = await open(page, "followup"); await expect(panel.getByRole("alert")).toContainText("Lecture du suivi indisponible", { timeout: 20000 }); await expect(panel).not.toContainText("Aucune commande ouverte."); available = true; await panel.getByRole("button", { name: "Réessayer le chargement du suivi", exact: true }).click(); await expect(panel).toContainText("Aucune commande ouverte."); await contained(page);
  for (const table of ["supplier_items", "item_replenishment_rules", "replenishment_proposals"]) await page.route(`**/rest/v1/${table}?*`, route => postgrest(route, []));
  for (const theme of ["light", "dark"] as const) { await page.emulateMedia({ colorScheme: theme }); for (const kind of ["catalog", "rules", "proposals"] as const) { await open(page, kind); await contained(page); } }
});
