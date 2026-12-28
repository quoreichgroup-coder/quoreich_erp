import { ALL_PERMISSIONS, expect, test, type Page } from "./fixtures/test";

/* Smart Notes (V562) : panneau de notes et page d'activation, au téléphone et sur ordinateur. */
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
