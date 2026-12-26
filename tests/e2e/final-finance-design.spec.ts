import { test, expect } from "./fixtures/test";

const entry = {
  id: "final-gl-1", entry_number: "JE-FINAL-001", piece_number: "OD-FINAL-001", journal_code: "OD",
  entry_date: "2026-11-01", description: "Écriture manuelle de contrôle du clavier", source: "manual", status: "posted", batch: null,
  lines: [{ debit: 1500, credit: 0, description: "Débit", account: { code: "411", name: "Clients" } },
    { debit: 0, credit: 1500, description: "Crédit", account: { code: "701", name: "Ventes" } }],
};

test("finance : les onglets Radix et le détail du grand livre sont utilisables au clavier", async ({ page }) => {
  await page.route("**/rest/v1/journal_entries?*", r => r.fulfill({ json: [entry] }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/journal/transactions");
  const tabs = page.getByRole("tablist", { name: "Origines des écritures" });
  await tabs.getByRole("tab").first().focus();
  // Livres auxiliaires → Lots → Lots de saisie → Écritures manuelles. Radix déplace le focus en différé : on l'attend avant la touche suivante.
  await page.keyboard.press("ArrowRight");
  await expect(tabs.getByRole("tab").nth(1)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(tabs.getByRole("tab").nth(2)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(tabs.getByRole("tab").nth(3)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(tabs.getByRole("tab", { name: /Écritures manuelles/ })).toHaveAttribute("aria-selected", "true");
  const reference = page.getByRole("button", { name: entry.piece_number, exact: true });
  await reference.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: `Écriture ${entry.piece_number}`, exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(reference).toBeFocused();
  expect(await page.locator("main").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test("finance : une confirmation annulée ne supprime rien et restitue le focus", async ({ page }) => {
  let deletions = 0;
  let nativeDialogs = 0;
  page.on("dialog", dialog => { nativeDialogs++; void dialog.dismiss(); });
  await page.route("**/rest/v1/ar_payment_terms?*", r => {
    if (r.request().method() === "DELETE") { deletions++; return r.fulfill({ json: [{ id: "term-final" }] }); }
    return r.fulfill({ json: [{ id: "term-final", tenant_id: "t-1", code: "NET30", label: "À trente jours", days: 30, discount_percent: 0, is_active: true }] });
  });
  await page.goto("/receivables/settings");
  await page.getByRole("tab", { name: "Conditions de paiement", exact: true }).click();
  const remove = page.getByRole("row").filter({ hasText: "NET30" }).getByRole("button", { name: "Supprimer", exact: true });
  await remove.click();
  await expect(page.getByRole("alertdialog")).toContainText("Supprimer le terme NET30 ?");
  expect(deletions).toBe(0);
  await page.getByRole("alertdialog").getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(remove).toBeFocused();
  expect(deletions).toBe(0);
  await remove.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirmer", exact: true }).click();
  await expect.poll(() => deletions).toBe(1);
  expect(nativeDialogs).toBe(0);
});

test("finance : le motif de contre-passation est attendu, validé puis normalisé avant mutation", async ({ page }) => {
  const reversals: Record<string, unknown>[] = [];
  await page.route("**/rest/v1/journal_entries?*", r => r.fulfill({ json: [entry] }));
  await page.route("**/rest/v1/rpc/reverse_journal_entry", r => {
    reversals.push(r.request().postDataJSON());
    return r.fulfill({ json: null });
  });
  await page.goto("/journal/transactions");
  await page.getByRole("tab", { name: /Écritures manuelles/ }).click();
  await page.getByRole("checkbox", { name: `Sélectionner ${entry.piece_number}`, exact: true }).check();
  const reverse = page.getByTestId("bulk-bar-gl").getByRole("button", { name: /Contre-passer/ });
  await reverse.click();
  const prompt = page.getByRole("dialog");
  await expect(prompt).toContainText("Motif de la contre-passation de 1 écriture(s) manuelle(s)");
  expect(reversals).toHaveLength(0);
  await prompt.getByRole("textbox").fill("   ");
  await prompt.getByRole("button", { name: "Confirmer", exact: true }).click();
  await expect(prompt).toHaveCount(0);
  expect(reversals).toHaveLength(0);
  await reverse.click();
  await page.getByRole("dialog").getByRole("textbox").fill("  Correction validée  ");
  await page.getByRole("dialog").getByRole("button", { name: "Confirmer", exact: true }).click();
  await expect.poll(() => reversals.length).toBe(1);
  expect(reversals[0]._reason).toBe("Correction validée");
  expect(reversals[0]._entry_id).toBe(entry.id);
});

test("finance : le formulaire AP s'empile sur téléphone et conserve ses champs au redimensionnement", async ({ page }) => {
  await page.route("**/rest/v1/ap_general_settings?*", r => r.fulfill({ json: { default_payment_method: "bank", default_currency: "USD", po_required: "mandatory" } }));
  await page.route("**/rest/v1/ap_payment_methods?*", r => r.fulfill({ json: [{ id: "method-final", code: "bank", label: "Virement bancaire", is_active: true }] }));
  // La liste des devises ne propose que la devise de la société et celles qui ont un cours connu.
  await page.route("**/rest/v1/exchange_rates?*", r => r.fulfill({ json: [{ id: "fx-eur", tenant_id: null, base_currency: "XOF", currency: "EUR", rate_date: "2026-01-01", rate: 655.957, buy_rate: null, sell_rate: null, reference_kind: "parity", source: "BCEAO", created_at: "2026-01-01T00:00:00Z" }] }));
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/payables/settings");
  const general = page.getByRole("tabpanel", { name: "Général", exact: true });
  const method = general.getByRole("combobox", { name: "Mode de paiement par défaut", exact: true });
  const currency = general.getByRole("combobox", { name: "Devise par défaut", exact: true });
  await expect(method).toBeVisible();
  // Distinguer les paramètres reçus du repli initial XOF avant de modifier le formulaire.
  await expect(currency).toHaveValue("USD");
  await currency.selectOption("EUR");
  await expect(currency).toHaveValue("EUR");
  const first = await method.boundingBox();
  const second = await currency.boundingBox();
  expect(second!.y).toBeGreaterThan(first!.y + first!.height);
  expect(first!.height).toBeGreaterThanOrEqual(44);
  expect(await currency.evaluate(el => getComputedStyle(el).fontSize)).toBe("16px");
  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(currency).toHaveValue("EUR");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(currency).toHaveValue("EUR");
  expect(await page.locator("main").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test("finance : le dialogue CRM avec autoFocus revient explicitement à son bouton d'ouverture", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/crm/opportunities");
  const trigger = page.getByRole("button", { name: "Nouvelle", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Nouvelle opportunité", exact: true });
  await expect(dialog.getByLabel("Nom de l’opportunité *", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(trigger).toBeFocused();
});

test("finance : les contrôles clients et GL restent contenus à 320 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  for (const path of ["/receivables/control", "/journal/control"]) {
    await page.goto(path);
    await expect(page.getByRole("tabpanel")).toBeVisible();
    await expect.poll(() => page.locator("main").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  const reviewed = page.getByRole("checkbox", { name: "Afficher les anomalies examinées", exact: true });
  await reviewed.check();
  await expect(reviewed).toBeChecked();
  const from = await page.getByLabel("Du", { exact: true }).boundingBox();
  const to = await page.getByLabel("au", { exact: true }).boundingBox();
  expect(to!.y).toBeGreaterThan(from!.y + from!.height);
});
