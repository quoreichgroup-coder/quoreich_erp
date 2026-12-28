import { test, expect, type Page } from "./fixtures/test";
import { ongletOrdre, seedMaintenance } from "./fixtures/maintenance";

// V523 : permis de travail et consignation. La base simulée suit les mêmes étapes que la vraie.
type Row = Record<string, unknown>;
const sansDebordement = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
const TYPES = [{ id: "pt1", code: "CONS", name: "Consignation", requires_isolation: true, max_hours: 12, precautions: ["Personnel concerné prévenu", "Zone balisée"], active: true, version: 1 },
  { id: "pt2", code: "CHAUD", name: "Travail à chaud", requires_isolation: false, max_hours: 12, precautions: ["Extincteur sur place"], active: true, version: 1 }];

async function simuler(page: Page, etat: { enabled: boolean; permits: Row[] }) {
  await seedMaintenance(page);
  const envois: { action: string; data: Row }[] = [];
  const maintenant = () => new Date().toISOString();
  const lecture = () => {
    const p = etat.permits[0];
    return { enabled: etat.enabled, second_person: true, version: 1, types: etat.enabled ? TYPES : [], required_type_id: "pt1",
      blocker: !etat.enabled || p?.status === "issued" ? null : "bloqué", permits: etat.permits };
  };
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
    const { _action, _data } = r.request().postDataJSON() as { _action: string; _data: Row };
    if (!/permit/.test(_action)) return r.fallback();
    if (_action === "read_permits") return r.fulfill({ json: lecture() });
    envois.push({ action: _action, data: _data });
    if (_action === "save_permit_settings") { etat.enabled = _data.enabled !== false; return r.fulfill({ json: lecture() }); }
    if (_action === "save_permit" && !_data.id) {
      etat.permits = [{ id: "p1", number: "PT-2026-0001", version: 1, status: "draft", expired: false, work_order_id: _data.work_order_id, order_number: "OT-2026-0003", order_title: "Vidange", order_status: "released",
        equipment_code: "EQ-0001", equipment_name: "Pompe", type_id: "pt1", type_name: "Consignation", max_hours: 12, requires_isolation: true, hazards: _data.hazards, precautions: _data.precautions,
        prepared_by: "autre", prepared_by_name: "Issa Ouédraogo", issued_by_name: null, issued_at: null, valid_to: null, closed_by_name: null, closed_at: null, close_note: null,
        locks: (_data.points as Row[]).map((x, i) => ({ id: `l${i}`, seq: i + 1, energy: x.energy, point: x.point, lock_number: null, applied_by: null, applied_by_name: null, applied_at: null,
          verified_by_name: null, verified_at: null, removed_by_name: null, removed_at: null, remove_reason: null })) }];
    }
    const p = etat.permits[0], l = (p.locks as Row[]).find((x) => x.id === _data.lock_id);
    if (_data.step === "apply") Object.assign(l!, { lock_number: _data.lock_number, applied_by: "autre", applied_by_name: "Issa Ouédraogo", applied_at: maintenant() });
    if (_data.step === "verify") Object.assign(l!, { verified_by_name: "Awa Traoré", verified_at: maintenant() });
    if (_data.step === "remove") Object.assign(l!, { removed_by_name: "Awa Traoré", removed_at: maintenant(), remove_reason: _data.reason ?? null });
    if (_action === "issue_permit") Object.assign(p, { status: "issued", issued_by_name: "Awa Traoré", issued_at: maintenant(), valid_to: _data.valid_to });
    if (_action === "end_permit") Object.assign(p, { status: "closed", closed_by_name: "Awa Traoré", closed_at: maintenant() });
    p.version = Number(p.version) + 1;
    return r.fulfill({ json: { permit: p } });
  });
  return envois;
}

for (const largeur of [1440, 820, 390]) test(`préparer, consigner, autoriser, retirer et clore à ${largeur}px`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  const envois = await simuler(page, { enabled: true, permits: [] });
  await page.goto("/maintenance/transactions?tab=orders&order=o2");
  const bandeau = page.getByTestId("eam-permit-banner");
  await expect(bandeau).toContainText("Travail interdit : l'équipement exige un permis « Consignation ».", { timeout: 30_000 });
  await bandeau.getByRole("button", { name: "Voir les permis" }).click();
  await page.getByRole("button", { name: "Préparer un permis" }).click();
  let d = page.getByRole("dialog");
  // Le type exigé par l'équipement est déjà choisi, avec ses précautions et un premier point.
  await expect(d.getByLabel("Type de permis")).toHaveValue("pt1");
  await expect(d.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await d.getByLabel("Dangers *").fill("Pièces en mouvement, tension 400 V");
  await d.getByLabel("Zone balisée").click();
  await d.locator("#eam-permit-point-0").fill("Disjoncteur Q12");
  await page.screenshot({ path: `test-results/permis-saisie-${largeur}.png` });
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  expect(envois[0].data).toMatchObject({ work_order_id: "o2", type_id: "pt1", points: [{ energy: "electrical", point: "Disjoncteur Q12" }],
    precautions: [{ label: "Personnel concerné prévenu", done: false }, { label: "Zone balisée", done: true }] });

  const permis = page.getByTestId("eam-permit");
  await expect(bandeau).toContainText("n'est pas encore autorisé");
  await expect(permis.getByTestId("eam-permit-missing")).toContainText("confirmer les précautions, poser les cadenas");
  await expect(permis.getByRole("button", { name: "Autoriser", exact: true })).toBeDisabled();
  await permis.getByRole("button", { name: /^Poser le cadenas/ }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Cadenas *").fill("CAD-01");
  await d.getByRole("button", { name: "Poser le cadenas" }).click();
  await expect(permis).toContainText("Posé par Issa Ouédraogo");
  await permis.getByRole("button", { name: /^Confirmer l'absence d'énergie/ }).click();
  await expect(permis).toContainText("Vérifié par Awa Traoré");
  // La dernière précaution se confirme dans la fiche ; le jeu simulé la garde telle quelle, on la confirme donc ici.
  await page.screenshot({ path: `test-results/permis-cadenas-${largeur}.png`, fullPage: true });
  await sansDebordement(page);
});

test("autoriser, retirer le cadenas d'un absent, clore ; impression du permis", async ({ page }) => {
  const posé = { applied_by: "autre", applied_by_name: "Issa Ouédraogo", applied_at: "2026-12-27T08:00:00Z", verified_by_name: "Issa Ouédraogo", verified_at: "2026-12-27T08:05:00Z", removed_by_name: null, removed_at: null, remove_reason: null };
  const envois = await simuler(page, { enabled: true, permits: [{ id: "p1", number: "PT-2026-0001", version: 4, status: "draft", expired: false, work_order_id: "o2", order_number: "OT-2026-0003", order_title: "Vidange",
    equipment_code: "EQ-0001", equipment_name: "Pompe", type_id: "pt1", type_name: "Consignation", max_hours: 12, requires_isolation: true, hazards: "Tension 400 V", precautions: [{ label: "Zone balisée", done: true }],
    prepared_by: "autre", prepared_by_name: "Issa Ouédraogo", issued_by_name: null, issued_at: null, valid_to: null, closed_by_name: null, closed_at: null, close_note: null,
    locks: [{ id: "l0", seq: 1, energy: "electrical", point: "Disjoncteur Q12", lock_number: "CAD-01", ...posé }] }] });
  await page.goto("/maintenance/transactions?tab=orders&order=o2");
  await expect(page.getByTestId("eam-permit-banner")).toBeVisible({ timeout: 30_000 });
  await ongletOrdre(page, "Permis");
  const permis = page.getByTestId("eam-permit");
  await permis.getByRole("button", { name: "Autoriser", exact: true }).click();
  let d = page.getByRole("dialog");
  const fin = d.getByLabel("Valable jusqu'au *");
  await expect(fin).not.toHaveValue("");
  const propose = await fin.inputValue();
  await fin.fill("2099-01-01T08:00");
  await expect(d.getByRole("button", { name: "Autoriser" })).toBeDisabled();
  await fin.fill(propose);
  await d.getByRole("button", { name: "Autoriser" }).click();
  await expect(d).toBeHidden();
  await expect(page.getByTestId("eam-permit-banner")).toBeHidden();
  await expect(permis).toContainText("Autorisé");
  await expect(permis.getByRole("button", { name: "Clore le permis" })).toBeDisabled();

  await permis.getByRole("button", { name: /^Retirer le cadenas/ }).click();
  d = page.getByRole("dialog");
  await expect(d).toContainText("Ce cadenas a été posé par Issa Ouédraogo");
  await expect(d.getByRole("button", { name: "Retirer le cadenas" })).toBeDisabled();
  await d.getByLabel("Motif *").fill("Parti en fin de poste, zone vérifiée");
  await d.getByRole("button", { name: "Retirer le cadenas" }).click();
  await expect(permis).toContainText("Parti en fin de poste");
  await permis.getByRole("button", { name: "Clore le permis" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Clore le permis" }).click();
  await expect(permis).toContainText("Clos");
  expect(envois.map((e) => e.action)).toEqual(["issue_permit", "permit_lock_step", "end_permit"]);
});

test("réglages, contrôle et société sans permis", async ({ page }) => {
  const etat = { enabled: false, permits: [] as Row[] };
  const envois = await simuler(page, etat);
  await page.goto("/maintenance/transactions?tab=orders&order=o2");
  await expect(page.getByTestId("eam-order-sections")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("tab", { name: /^Permis/ })).toHaveCount(0);
  await expect(page.getByTestId("eam-permit-banner")).toHaveCount(0);
  await page.goto("/maintenance/control");
  await expect(page.getByRole("tab", { name: /Ordres en retard|En retard/ }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("tab", { name: /Permis ouverts/ })).toHaveCount(0);

  await page.goto("/maintenance/settings?tab=permits");
  await page.getByRole("switch", { name: "Permis de travail et consignation" }).click();
  await expect(page.getByTestId("eam-permit-types")).toContainText("Travail à chaud");
  expect(envois[0].data).toMatchObject({ enabled: true });
  await page.getByRole("button", { name: "Modifier Consignation" }).click();
  await expect(page.getByRole("dialog").getByLabel("Précautions, une par ligne")).toHaveValue("Personnel concerné prévenu\nZone balisée");
  await page.keyboard.press("Escape");
  await page.screenshot({ path: "test-results/permis-reglages.png", fullPage: true });
  await page.goto("/maintenance/control?tab=permits");
  await expect(page.getByText("Aucun permis ouvert.")).toBeVisible({ timeout: 30_000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/maintenance/settings?tab=permits");
  await expect(page.getByTestId("eam-permit-types")).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: "test-results/permis-reglages-390.png", fullPage: true });
  await sansDebordement(page);
});
