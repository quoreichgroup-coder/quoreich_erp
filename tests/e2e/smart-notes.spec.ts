import { ALL_PERMISSIONS, expect, test, type Page } from "./fixtures/test";

/* Smart Notes (V575) : panneau de notes et page d'activation, au téléphone et sur ordinateur. */
type Note = { id: string; version: number; title: string; body: string; checklist: { text: string; done: boolean }[]; pinned: boolean; created_at: string; updated_at: string };
const at = "2026-12-28T08:00:00Z";

async function backend(page: Page) {
  const notes: Note[] = [
    { id: "n1", version: 1, title: "Relancer la banque pour le relevé de décembre avant la clôture annuelle", body: "Demander aussi les frais.", checklist: [{ text: "Appeler", done: true }, { text: "Envoyer le courrier", done: false }], pinned: true, created_at: at, updated_at: at },
    { id: "n2", version: 1, title: "", body: "Écart de 12 500 sur le compte 471", checklist: [], pinned: false, created_at: at, updated_at: at },
  ];
  await page.route(/rpc\/my_access/, (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "notes.use", "capabilities.request"] } }));
  await page.route(/rpc\/my_capabilities/, (r) => r.fulfill({ json: [{ capability: "smart_notes", module: "GL" }] }));
  await page.route(/rpc\/smart_notes_list/, (r) => r.fulfill({ json: { total: notes.length, rows: notes } }));
  await page.route(/rpc\/smart_note_save/, (r) => {
    const { _note: sent } = r.request().postDataJSON();
    const { expected_version: _seen, ...draft } = sent;
    let note = notes.find((n) => n.id === sent.id);
    if (!note) { note = { id: `n${notes.length + 1}`, version: 0, title: "", body: "", checklist: [], pinned: false, created_at: at, updated_at: at }; notes.push(note); }
    Object.assign(note, draft, { id: note.id, version: note.version + 1 });
    return r.fulfill({ json: note });
  });
  const calculations: Record<string, unknown>[] = [];
  await page.route(/rpc\/smart_calculations_list/, (r) => r.fulfill({ json: calculations }));
  await page.route(/rpc\/smart_calculation_add/, (r) => {
    calculations.unshift({ id: `c${calculations.length}`, created_at: at, ...r.request().postDataJSON()._entry });
    return r.fulfill({ json: "c" });
  });
  await page.route(/rpc\/capability_overview/, (r) => r.fulfill({ json: {
    can: { request: true, decide: true, configure: true, audit: true },
    states: ["GL", "Inventory", "Maintenance", "Procurement"].map((module, i) => ({ capability: "smart_notes", label: "Smart Notes", module, module_active: i !== 2, enabled: i === 0, version: i === 0 ? 1 : 0, changed_at: null })),
    requests: [{ id: "r1", capability: "smart_notes", module: "Inventory", status: "pending", reason: "Inventaire de fin d'année", mine: false, requested_by_name: "Awa", requested_at: at, decided_by_name: null, decided_at: null, decision_comment: null }],
    events: [{ seq: 1, capability: "smart_notes", module: "GL", action: "enabled", actor_name: "Awa", reason: null, created_at: at }],
  } }));
  return notes;
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1440, 900]] as const) {
  test(`notes : lire, écrire, retrouver son texte à ${width} px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const notes = await backend(page);
    await page.goto("/journal");
    const launcher = page.getByRole("button", { name: "Mes notes" });
    await launcher.click();
    const panel = page.getByTestId("smart-notes-panel");
    await expect(panel.getByText("Écart de 12 500 sur le compte 471")).toBeVisible();
    await page.screenshot({ path: info.outputPath("liste.png") });
    expect(await noOverflow(page)).toBe(true);

    await panel.getByText(/Relancer la banque/).click();
    await panel.getByLabel("Texte de la ligne 2").press("Enter");
    await page.keyboard.type("Classer le relevé");
    await expect(panel.getByTestId("note-save-state")).toHaveText("Enregistré");
    expect(await panel.getByTestId("note-save-state").evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true); // lisible en entier
    await page.screenshot({ path: info.outputPath("note.png") });
    expect(notes[0].checklist.map((i) => i.text)).toEqual(["Appeler", "Envoyer le courrier", "Classer le relevé"]);
    const box = await panel.boundingBox();
    for (const control of await panel.locator("button, input, textarea").all()) {
      const b = await control.boundingBox();
      if (b) expect(b.x >= box!.x - 1 && b.x + b.width <= box!.x + box!.width + 1).toBe(true);
    }

    // Fermer aussitôt après la frappe ne perd rien, et le bouton reprend le focus.
    await panel.getByRole("button", { name: "Retour à la liste" }).click();
    await panel.getByRole("button", { name: "Nouvelle" }).click();
    await panel.getByLabel("Titre").fill("Note rapide");
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(launcher).toBeFocused();
    await expect.poll(() => notes.at(-1)!.title).toBe("Note rapide");
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }).includes("Note rapide"))).toBe(false);
  });
}

for (const [width, height] of [[320, 640], [1440, 900]] as const) {
  test(`modèles : facultatifs, modifiables et annulables à ${width} px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const notes = await backend(page);
    await page.goto("/journal");
    await page.getByRole("button", { name: "Mes notes" }).click();
    const panel = page.getByTestId("smart-notes-panel");
    const templates = panel.getByRole("group", { name: "Partir d'un modèle, si vous le souhaitez" });
    await panel.getByText(/Relancer la banque/).click();
    await expect(templates).toHaveCount(0); // jamais sur une note existante
    await panel.getByRole("button", { name: "Retour à la liste" }).click();
    await panel.getByRole("button", { name: "Nouvelle" }).click();
    await expect(templates.getByRole("button")).toHaveCount(4);
    await page.screenshot({ path: info.outputPath("modeles.png") });

    await panel.getByLabel("Votre note").fill("libre");
    await expect(templates).toHaveCount(0); // une note libre n'en a pas besoin
    await panel.getByLabel("Votre note").fill("");
    await templates.getByRole("button", { name: "Contrôle avant validation" }).click();
    await expect(panel.getByLabel("Titre")).toBeFocused();
    await expect(panel.getByLabel(/^Texte de la ligne/)).toHaveCount(4);
    await panel.getByRole("button", { name: "Annuler la modification" }).click();
    await expect(panel.getByLabel("Titre")).toHaveValue("");
    await templates.getByRole("button", { name: "Réunion" }).click();
    await panel.getByLabel("Titre").fill("Réunion budget");
    await expect(panel.getByTestId("note-save-state")).toHaveText("Enregistré");
    await page.screenshot({ path: info.outputPath("rempli.png") });
    expect(notes.at(-1)).toMatchObject({ title: "Réunion budget", checklist: [{ text: "Envoyer le compte rendu", done: false }] });
    expect(notes.at(-1)!.body).toContain("Décisions :");
    expect(await noOverflow(page)).toBe(true);
  });
}

for (const [width, height] of [[320, 640], [390, 844], [1440, 900]] as const) {
  test(`calculatrice : clavier, modes et historique à ${width} px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await backend(page);
    await page.goto("/journal");
    await page.getByRole("button", { name: "Mes notes" }).click();
    const panel = page.getByTestId("smart-notes-panel");
    await panel.getByRole("tab", { name: "Calculatrice" }).click();
    for (const key of ["1", "2", "×", "1", "4", "5", "0", "0"]) await panel.getByRole("button", { name: key, exact: true }).click();
    await panel.getByRole("button", { name: "Calculer", exact: true }).click();
    const result = panel.getByTestId("calculator-result");
    await expect(result).toContainText(/= 174\s000/);
    await expect(panel.getByRole("button", { name: /^Reprendre/ })).toHaveCount(1);
    await page.screenshot({ path: info.outputPath("standard.png") });

    await panel.getByRole("button", { name: "Commercial" }).click();
    await panel.getByLabel("Quantité").fill("12");
    await panel.getByLabel("Prix unitaire").fill("14 500");
    await panel.getByLabel("Taux de taxe (%)").fill("18");
    await page.keyboard.press("Enter");
    await expect(result).toContainText(/205\s320/);
    await page.screenshot({ path: info.outputPath("commercial.png") });

    await panel.getByRole("button", { name: "Conversion" }).click();
    await panel.getByLabel("Vers").click();
    await page.getByRole("option", { name: "t", exact: true }).click();
    await expect(panel.getByLabel("Vers")).toBeFocused(); // la liste refermée rend le focus
    await panel.getByLabel("Valeur").fill("2500");
    await panel.getByLabel("Valeur").press("Enter");
    await expect(result).toContainText("= 2,5 t");
    await page.screenshot({ path: info.outputPath("conversion.png") });
    expect(await noOverflow(page)).toBe(true);
    const box = (await panel.boundingBox())!;
    for (const control of await panel.locator("button:visible, input:visible").all()) {
      const b = await control.boundingBox();
      if (b) expect(b.x >= box.x - 1 && b.x + b.width <= box.x + box.width + 1).toBe(true);
    }
  });
}

test("panneau : déplacer, redimensionner, réduire, agrandir, raccourci, thème sombre", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await backend(page);
  await page.goto("/journal");
  await expect(page.getByRole("button", { name: "Mes notes" })).toBeVisible();
  await page.keyboard.press("Alt+n");
  const panel = page.getByTestId("smart-notes-panel");
  await panel.getByRole("button", { name: "Nouvelle" }).click();
  await panel.getByLabel("Votre note").fill("en cours");
  const place = async () => (await panel.boundingBox())!;

  const start = await place();
  await page.mouse.move(start.x + 100, start.y + 20);
  await page.mouse.down();
  await page.mouse.move(start.x - 300, start.y + 20, { steps: 5 });
  await page.mouse.up();
  const moved = await place();
  expect(Math.round(moved.x)).toBe(Math.round(start.x - 400));
  const corner = (await panel.getByRole("button", { name: /^Redimensionner/ }).boundingBox())!;
  await page.mouse.move(corner.x + 8, corner.y + 8);
  await page.mouse.down();
  await page.mouse.move(corner.x - 92, corner.y - 192, { steps: 5 });
  await page.mouse.up();
  const resized = await place();
  expect([Math.round(resized.width - moved.width), Math.round(resized.height - moved.height)]).toEqual([100, -200]);
  await panel.getByRole("button", { name: /^Déplacer/ }).press("ArrowRight");
  expect(Math.round((await place()).x - resized.x)).toBe(24);
  await page.screenshot({ path: info.outputPath("flottant.png") });

  await panel.getByRole("button", { name: "Réduire" }).click();
  expect((await place()).height).toBeLessThan(70);
  await page.screenshot({ path: info.outputPath("reduit.png") });
  await panel.getByRole("button", { name: "Déplier" }).click();
  await expect(panel.getByLabel("Votre note")).toHaveValue("en cours");
  await panel.getByRole("button", { name: "Agrandir" }).click();
  expect((await place()).width).toBeGreaterThan(1300);
  await page.screenshot({ path: info.outputPath("agrandi.png") });
  await panel.getByRole("button", { name: "Taille normale" }).click();

  // Écran rétréci : le panneau reste entier à l'écran, puis passe en plein écran au format téléphone.
  await page.setViewportSize({ width: 700, height: 500 });
  const small = await place();
  expect(small.x >= 0 && small.y >= 0 && small.x + small.width <= 700 && small.y + small.height <= 500).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await place()).toMatchObject({ x: 0, y: 0, width: 390, height: 844 });
  await panel.getByRole("button", { name: "Réduire" }).click();
  await page.screenshot({ path: info.outputPath("telephone-reduit.png") });
  expect(await noOverflow(page)).toBe(true);
  await panel.getByRole("button", { name: "Déplier" }).click();
  await page.setViewportSize({ width: 1440, height: 900 });

  await panel.getByRole("button", { name: "Options du panneau" }).click();
  await page.screenshot({ path: info.outputPath("options.png") });
  await page.getByRole("menuitemradio", { name: "Alt + J" }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.locator("#smart-notes-launcher")).toHaveAttribute("aria-keyshortcuts", "Alt+J");
  await expect(panel.getByRole("button", { name: "Options du panneau" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await page.keyboard.press("Alt+n");
  await expect(panel).toBeHidden();
  await page.keyboard.press("Alt+j");
  await expect(panel).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }).includes("en cours"))).toBe(false);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: info.outputPath("sombre.png") });
});

test("notes : absentes d'un module où elles sont éteintes", async ({ page }) => {
  await backend(page);
  let reads = 0;
  page.on("request", (r) => { if (r.url().includes("smart_notes_list")) reads += 1; });
  await page.goto("/inventory");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Mes notes" })).toHaveCount(0);
  expect(reads).toBe(0);
});

for (const width of [390, 1440]) {
  test(`activation : états, décision et journal à ${width} px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await backend(page);
    await page.goto("/settings?tab=capabilities");
    await expect(page.getByTestId("capability-GL")).toContainText("En service");
    await expect(page.getByTestId("capability-Inventory")).toContainText("Demandée par Awa");
    await page.screenshot({ path: info.outputPath("activation.png"), fullPage: true });
    expect(await noOverflow(page)).toBe(true);
    // État et boutons lisibles sans défilement horizontal.
    const refuse = page.getByRole("button", { name: /^Refuser —/ });
    const box = await refuse.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    await refuse.click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Refuser" })).toBeDisabled();
  });
}
