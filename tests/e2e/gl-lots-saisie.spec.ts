import { test, expect, type Page } from "./fixtures/test";
import { accounts, seedGl } from "./fixtures/gl";

// Lots de saisie des écritures manuelles (V495), base simulée : nommer un lot, y saisir plusieurs écritures, vérifier, comptabiliser, ranger.
const acc = (id: string) => { const a = accounts.find((x) => x.id === id)!; return { id: a.id, code: a.code, name: a.name }; };
const lots = () => [
  { id: "b1", batch_number: "LS-GL-000001", description: "Régularisations de décembre", created_at: "2026-12-20T10:00:00Z", entry_count: 3, draft_count: 3, submitted_count: 0, booked_count: 0,
    total_debit: 465000, total_credit: 460000, first_date: "2026-11-30", last_date: "2026-12-23", gl_batches: null as string[] | null },
  { id: "b2", batch_number: "LS-GL-000002", description: "Inventaire annuel", created_at: "2026-12-21T10:00:00Z", entry_count: 0, draft_count: 0, submitted_count: 0, booked_count: 0,
    total_debit: 0, total_credit: 0, first_date: null, last_date: null, gl_batches: null },
  // Un lot en partie comptabilisé, aux montants longs : la largeur se juge sur lui.
  { id: "b0", batch_number: "LS-GL-000003", description: "Provisions pour charges et régularisations de fin d'exercice", created_at: "2026-12-22T10:00:00Z", entry_count: 12, draft_count: 2, submitted_count: 1, booked_count: 9,
    total_debit: 1234567890, total_credit: 1234567890, first_date: "2026-11-30", last_date: "2026-12-31", gl_batches: ["LOT-OD-2026-11", "LOT-OD-2026-12"] },
];
const entry = (n: number, date: string, label: string, debit: number, credit = debit, batch: string | null = "b1") => ({
  id: `e${n}`, tenant_id: "t-1", entry_number: `REG-${n}`, piece_number: `OD-2026-00000${n}`, journal_code: "OD", entry_date: date, description: label, source: "manual", status: "draft",
  approval_status: null, entry_batch_id: batch, batch: { batch_number: `LOT-OD-${date.slice(0, 7)}` },
  lines: [{ id: `l${n}a`, account_id: "a601", debit, credit: 0, description: label, account: acc("a601") }, { id: `l${n}b`, account_id: "a521", debit: 0, credit, description: label, account: acc("a521") }] });
const MOTIF = "Écriture REG-3 non équilibrée : débit 40000, crédit 35000";

/** Sur un ordinateur, aucune colonne ne sort du cadre. */
const cut = (page: Page) => page.locator("[data-qerp-table]").evaluateAll((all) => all.map((t) => t.scrollWidth - t.parentElement!.clientWidth).filter((n) => n > 1));
const contained = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

async function seed(page: Page, role = "accountant") {
  await seedGl(page);
  const batches = lots();
  const entries = [entry(1, "2026-12-22", "Peinture des bureaux", 185000), entry(2, "2026-12-23", "Câbles de chantier", 240000), entry(3, "2026-11-30", "Fournitures de novembre", 40000, 35000),
    entry(4, "2026-12-24", "Écriture sans lot", 5000, 5000, null)];
  const calls: { name: string; body: any }[] = [];
  const get = (data: () => unknown[]) => (r: any) => r.request().method() === "GET"
    ? r.fulfill({ json: data(), headers: { "content-range": `0-${Math.max(0, data().length - 1)}/${data().length}`, "access-control-expose-headers": "content-range" } }) : r.fallback();
  await page.route("**/rest/v1/journal_entries?*", get(() => entries));
  await page.route("**/rest/v1/gl_entry_batch_summary?*", get(() => batches));
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: [role], permissions: ["accounting.view", "accounting.transfer", ...(role === "viewer" ? [] : ["accounting.entry", "accounting.post_entry"])] } }));
  for (const name of ["create_gl_entry_batch", "delete_gl_entry_batch", "move_journal_entries_to_batch", "post_manual_journal_entries", "create_journal_entry"]) {
    await page.route(`**/rest/v1/rpc/${name}`, (r) => {
      const body = r.request().postDataJSON(); calls.push({ name, body });
      if (name === "create_gl_entry_batch") { batches.unshift({ ...lots()[1], id: "b3", batch_number: "LS-GL-000004", description: body._description }); return r.fulfill({ json: batches[0] }); }
      if (name === "post_manual_journal_entries") return r.fulfill({ json: body._entries.map((id: string) => {
        const e = entries.find((x) => x.id === id)!;
        if (id === "e3") return { entry_id: id, entry_number: e.entry_number, outcome: "refused", code: "P0001", message: MOTIF };
        if (!body._simulate) e.status = "posted";
        return { entry_id: id, entry_number: e.entry_number, outcome: "posted", code: null, message: null };
      }) });
      if (name === "move_journal_entries_to_batch") { for (const id of body._entries) entries.find((x) => x.id === id)!.entry_batch_id = body._batch; return r.fulfill({ json: body._entries.length }); }
      if (name === "create_journal_entry") {
        const b = batches.find((x) => x.id === body._entry.entry_batch_id); if (b) b.entry_count++;
        return r.fulfill({ json: { id: "n", entry_number: body._entry.entry_number, status: "draft", replayed: false } });
      }
      return r.fulfill({ json: null });
    });
  }
  return calls;
}

for (const width of [1440, 768, 390, 320]) {
  test(`un lot : vérifier, comptabiliser, garder la refusée avec son motif à ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const calls = await seed(page);
    await page.goto("/journal/transactions?tab=entry-batches");
    await expect(page.getByTestId("gl-entry-batch-row")).toHaveCount(3);
    if (width >= 1440) expect(await cut(page)).toEqual([]);
    await contained(page);
    await info.attach(`lots-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    await page.getByRole("button", { name: "LS-GL-000001" }).click();
    await expect(page).toHaveURL(/batch=b1/);
    const rows = page.getByTestId("gl-entry-row");
    await expect(rows).toHaveCount(3);
    await page.getByRole("button", { name: "Vérifier le lot" }).click();
    await expect(rows.filter({ hasText: MOTIF })).toHaveCount(1);
    await expect(rows.filter({ hasText: "Comptabilisée" })).toHaveCount(0);
    await page.getByRole("button", { name: "Comptabiliser le lot (3)" }).click();
    await page.getByRole("alertdialog").getByRole("button").last().click();
    await expect(rows.filter({ hasText: "Comptabilisée" })).toHaveCount(2);
    await expect(rows.filter({ hasText: MOTIF })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Comptabiliser le lot (1)" })).toBeVisible();
    expect(calls.map((c) => [c.name, [...c.body._entries].sort(), c.body._simulate])).toEqual([
      ["post_manual_journal_entries", ["e1", "e2", "e3"], true], ["post_manual_journal_entries", ["e1", "e2", "e3"], false]]);
    if (width >= 1440) expect(await cut(page)).toEqual([]);
    await contained(page);
    await info.attach(`lot-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    await page.getByRole("button", { name: "Débits et crédits" }).click();
    await expect(page.getByTestId("gl-lot-line")).toHaveCount(6);
    await contained(page);
  });
}

for (const width of [1440, 390]) {
  test(`créer un lot et y saisir deux écritures de suite à ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const calls = await seed(page);
    await page.goto("/journal/transactions?tab=entry-batches");
    await page.getByRole("button", { name: "Nouveau lot" }).click();
    await page.getByLabel("Description").fill("Écarts de caisse");
    await page.getByRole("button", { name: "Créer le lot" }).click();
    await expect(page).toHaveURL(/batch=b3/);
    await page.getByRole("link", { name: "Nouvelle écriture dans ce lot" }).click();
    await expect(page.getByTestId("je-batch-banner")).toContainText("LS-GL-000004");
    await expect(page.getByLabel("Lot de saisie")).toBeDisabled();
    for (const n of [1, 2]) {
      await page.getByPlaceholder("Libellé de l'écriture").fill(`Écart ${n}`);
      for (const [i, name] of [[0, "601000"], [1, "521000"]] as const) {
        await page.getByRole("combobox", { name: "Compte de la ligne" }).nth(i).click();
        await page.getByRole("option", { name: new RegExp(name) }).click();
      }
      await page.getByRole("spinbutton", { name: "Débit" }).first().fill("1000");
      await page.getByRole("spinbutton", { name: "Crédit" }).nth(1).fill("1000");
      await contained(page);
      if (n === 1) await info.attach(`saisie-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
      await page.getByRole("button", { name: "Enregistrer en brouillon" }).click();
      // La saisie reste ouverte dans le lot, vide, prête pour l'écriture suivante.
      await expect(page.getByTestId("je-batch-banner")).toContainText(n === 1 ? "1 écriture" : "2 écritures");
      await expect(page.getByRole("spinbutton", { name: "Débit" }).first()).toHaveValue("");
    }
    const created = calls.filter((c) => c.name === "create_journal_entry");
    expect(created.map((c) => [c.body._entry.entry_batch_id, c.body._post])).toEqual([["b3", false], ["b3", false]]);
    expect(created[0].body._request_id).not.toBe(created[1].body._request_id);
    await page.getByRole("link", { name: "Retour au lot LS-GL-000004" }).click();
    await expect(page).toHaveURL(/tab=entry-batches&batch=b3/);
  });
}

test("ranger un brouillon coché dans un lot, puis lire son lot dans l'écriture", async ({ page }) => {
  const calls = await seed(page);
  await page.goto("/journal/transactions?tab=manual");
  const row = page.getByTestId("gl-entry-row").filter({ hasText: "Écriture sans lot" });
  await row.getByRole("checkbox").check();
  await page.getByLabel("Ranger dans un lot…").selectOption({ label: "LS-GL-000002 · Inventaire annuel" });
  await expect(page.getByTestId("bulk-bar-gl")).toHaveCount(0);
  expect(calls).toEqual([{ name: "move_journal_entries_to_batch", body: { _entries: ["e4"], _batch: "b2" } }]);
  await page.goto("/journal/transactions?tab=entry-batches&batch=b2");
  await expect(page.getByTestId("gl-entry-row")).toHaveCount(1);
});

test("un lecteur voit les lots sans pouvoir y saisir ni comptabiliser", async ({ page }) => {
  await seed(page, "viewer");
  await page.goto("/journal/transactions?tab=entry-batches&batch=b1");
  await expect(page.getByTestId("gl-entry-row")).toHaveCount(3);
  await expect(page.getByRole("link", { name: "Nouvelle écriture dans ce lot" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Comptabiliser le lot|Vérifier le lot/ })).toHaveCount(0);
});
