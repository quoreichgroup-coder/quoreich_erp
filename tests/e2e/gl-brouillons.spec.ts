import { test, expect, type Page } from "./fixtures/test";
import { accounts, seedGl } from "./fixtures/gl";

// Corriger ou supprimer un brouillon d'écriture manuelle (V496), base simulée.
const acc = (id: string) => { const a = accounts.find((x) => x.id === id)!; return { id: a.id, code: a.code, name: a.name }; };
const LIBELLE = "Fournitures de l'inventaire annuel";
const make = (over: object = {}) => ({
  id: "d1", tenant_id: "t-1", entry_number: "REG-1", piece_number: "BR-OD-7F3A21C9", journal_code: "OD", entry_date: "2026-11-24", description: LIBELLE, source: "manual", status: "draft",
  approval_status: null as string | null, entry_batch_id: null as string | null, revision: 4, batch: { batch_number: "LOT-OD-2026-11" },
  lines: [{ id: "l1", account_id: "a601", debit: 95000, credit: 0, description: "Papier et étiquettes", account: acc("a601"), cost_center: null, department: "Magasin", project: null, journal_line_analytics: [] },
    { id: "l2", account_id: "a521", debit: 0, credit: 90000, description: "Paiement par banque", account: acc("a521"), cost_center: null, department: null, project: null, journal_line_analytics: [] }], ...over });

async function seed(page: Page, { over = {}, role = "accountant", conflict = false } = {}) {
  await seedGl(page);
  const entries = [make(over)];
  const calls: { name: string; body: any }[] = [];
  await page.route("**/rest/v1/journal_entries?*", (r) => {
    if (r.request().method() !== "GET") return r.fallback();
    const one = r.request().url().includes("id=eq.d1");
    return r.fulfill({ json: one ? entries[0] : entries, headers: { "content-range": `0-0/${entries.length}`, "access-control-expose-headers": "content-range" } });
  });
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: [role], permissions: ["accounting.view", ...(role === "viewer" ? [] : ["accounting.entry", "accounting.post_entry"])] } }));
  await page.route("**/rest/v1/rpc/update_journal_entry", (r) => {
    const body = r.request().postDataJSON(); calls.push({ name: "update", body });
    if (conflict) return r.fulfill({ status: 400, json: { code: "QG071", message: "Écriture BR-OD-7F3A21C9 modifiée entre-temps : rouvrez-la avant de la corriger" } });
    Object.assign(entries[0], { description: body._entry.description, revision: 5, status: body._post ? "posted" : "draft", piece_number: body._post ? "OD-2026-000004" : entries[0].piece_number });
    return r.fulfill({ json: entries[0] });
  });
  await page.route("**/rest/v1/rpc/delete_journal_entry", (r) => { calls.push({ name: "delete", body: r.request().postDataJSON() }); entries.pop(); return r.fulfill({ json: null }); });
  return calls;
}
const contained = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

for (const width of [1440, 768, 390, 320]) {
  test(`corriger un brouillon déséquilibré puis le comptabiliser à ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const calls = await seed(page);
    await page.goto("/journal/transactions?tab=manual");
    await page.getByRole("button", { name: "BR-OD-7F3A21C9" }).first().click();
    await contained(page);
    await page.getByRole("dialog").getByRole("link", { name: "Modifier" }).click();
    await expect(page.getByRole("heading", { name: "Modifier le brouillon BR-OD-7F3A21C9" })).toBeVisible();
    // La saisie reprend tout : référence figée, date, libellé, comptes et montants.
    await expect(page.getByPlaceholder("Générée si vide")).toHaveValue("REG-1");
    await expect(page.getByPlaceholder("Générée si vide")).toBeDisabled();
    await expect(page.getByPlaceholder("Libellé de l'écriture")).toHaveValue(LIBELLE);
    await expect(page.getByRole("button", { name: "24 novembre 2026" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Compte de la ligne" }).first()).toContainText("601000");
    await expect(page.getByRole("button", { name: "Comptabiliser", exact: true })).toBeDisabled();
    await page.getByRole("spinbutton", { name: "Crédit" }).nth(1).fill("95000");
    await contained(page);
    await info.attach(`brouillon-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    await page.getByRole("button", { name: "Comptabiliser", exact: true }).click();
    await expect(page.locator("[data-sonner-toast]")).toContainText("Écriture OD-2026-000004 comptabilisée");
    await expect(page).toHaveURL(/\/journal$/);
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toMatchObject({ _id: "d1", _revision: 4, _post: true, _entry: { entry_date: "2026-11-24", description: LIBELLE, entry_batch_id: null } });
    expect(calls[0].body._lines).toMatchObject([{ account_id: "a601", debit: 95000, credit: 0, department: "Magasin" }, { account_id: "a521", debit: 0, credit: 95000 }]);
  });
}

test("une version dépassée est refusée, la saisie reste à l'écran", async ({ page }) => {
  await seed(page, { conflict: true });
  await page.goto("/journal?edit=d1");
  await page.getByPlaceholder("Libellé de l'écriture").fill("Mon libellé");
  await page.getByRole("button", { name: "Enregistrer en brouillon" }).click();
  await expect(page.locator("[data-sonner-toast]")).toContainText("modifiée entre-temps");
  await expect(page.getByPlaceholder("Libellé de l'écriture")).toHaveValue("Mon libellé");
});

test("supprimer un brouillon demande confirmation", async ({ page }) => {
  const calls = await seed(page);
  await page.goto("/journal/transactions?tab=manual");
  await page.getByRole("button", { name: "BR-OD-7F3A21C9" }).first().click();
  await page.getByTestId("je-delete").click();
  await expect(page.getByRole("alertdialog")).toContainText("BR-OD-7F3A21C9");
  await page.getByRole("alertdialog").getByRole("button").first().click();
  expect(calls).toEqual([]);
  await page.getByTestId("je-delete").click();
  await page.getByRole("alertdialog").getByRole("button").last().click();
  await expect(page.getByTestId("gl-entry-row")).toHaveCount(0);
  expect(calls).toEqual([{ name: "delete", body: { _id: "d1" } }]);
});

test("déjà numéroté : modifiable, pas supprimable ; soumis ou lecteur : aucune action", async ({ page }) => {
  await seed(page, { over: { piece_number: "OD-2026-000002" } });
  await page.goto("/journal/transactions?tab=manual");
  await page.getByRole("button", { name: "OD-2026-000002" }).first().click();
  await expect(page.getByTestId("je-edit")).toBeVisible();
  await expect(page.getByTestId("je-delete")).toHaveCount(0);
  await seed(page, { over: { approval_status: "submitted" } });
  await page.goto("/journal?edit=d1");
  await expect(page.getByRole("alert")).toContainText("ne se corrige plus ici");
  await seed(page, { role: "viewer" });
  await page.goto("/journal/transactions?tab=manual");
  await page.getByRole("button", { name: "BR-OD-7F3A21C9" }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByTestId("je-edit")).toHaveCount(0);
});

test("depuis un lot : Modifier ouvre la saisie et la garde dans son lot", async ({ page }) => {
  const calls = await seed(page, { over: { entry_batch_id: "lot1", entry_batch: { id: "lot1", batch_number: "LS-GL-000001", description: "Régularisations de décembre" } } });
  await page.route("**/rest/v1/gl_entry_batch_summary?*", (r) => r.fulfill({ json: [{ id: "lot1", batch_number: "LS-GL-000001", description: "Régularisations de décembre", created_at: "2026-11-24T08:00:00Z",
    entry_count: 1, draft_count: 1, submitted_count: 0, booked_count: 0, total_debit: 95000, total_credit: 90000, first_date: "2026-11-24", last_date: "2026-11-24", gl_batches: null }] }));
  await page.goto("/journal/transactions?tab=entry-batches&batch=lot1");
  await page.getByRole("button", { name: "BR-OD-7F3A21C9" }).first().click();
  await page.getByTestId("je-edit").click();
  await expect(page.getByRole("heading", { name: "Modifier le brouillon BR-OD-7F3A21C9" })).toBeVisible();
  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(page).toHaveURL(/tab=entry-batches&batch=lot1/);
  expect(calls).toEqual([]);
  await page.goto("/journal?edit=d1");
  await page.getByRole("button", { name: "Enregistrer en brouillon" }).click();
  await expect(page).toHaveURL(/tab=entry-batches&batch=lot1/);
  expect(calls[0].body).toMatchObject({ _post: false, _entry: { entry_batch_id: "lot1" } });
});
