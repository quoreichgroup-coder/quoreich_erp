import { test, expect, type Download } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { confirmerAction, identifiants, RUN, surveiller } from "./outils";

test.skip(!identifiants(), "identifiants du compte de test absents");

async function verifierCsv(download: Download, pattern: RegExp, content: string) {
  expect(download.suggestedFilename()).toMatch(pattern);
  const path = await download.path();
  expect(path).not.toBeNull();
  expect(await readFile(path!, "utf8")).toContain(content);
}

async function verifierPdf(download: Download, pattern: RegExp) {
  expect(download.suggestedFilename()).toMatch(pattern);
  const path = await download.path();
  expect(path).not.toBeNull();
  const bytes = await readFile(path!);
  expect(bytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  expect(bytes.byteLength).toBeGreaterThan(1000);
}

test("CRM contacts : CRUD, import, exports et actions groupées", async ({ page }) => {
  const obs = surveiller(page);
  const original = `${RUN} contact CRM`;
  const edited = `${RUN} contact CRM modifié`;
  const imported = `${RUN} contact importé`;
  await page.goto("/crm/contacts");
  await page.getByRole("button", { name: "Nouveau", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await dialog.locator("input").nth(0).fill(original);
  await dialog.locator("input").nth(1).fill(`${RUN.toLowerCase()}@example.com`);
  await dialog.getByLabel("Société", { exact: true }).fill("Quoreich E2E");
  await dialog.getByRole("combobox", { name: "Source" }).click();
  await page.getByRole("option", { name: "Recommandation" }).click();
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByRole("row").filter({ hasText: original })).toBeVisible();

  await page.getByRole("row").filter({ hasText: original }).click();
  dialog = page.getByRole("dialog");
  await dialog.locator("input").nth(0).fill(edited);
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByRole("row").filter({ hasText: edited })).toBeVisible();

  const csv = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  await verifierCsv(await csv, /crm-contacts-.*\.csv/, edited);
  const pdf = page.waitForEvent("download");
  await page.getByRole("button", { name: "PDF", exact: true }).click();
  await verifierPdf(await pdf, /crm-contacts-.*\.pdf/);

  await page.getByRole("button", { name: "Importer", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "contacts-crm-e2e.csv", mimeType: "text/csv",
    buffer: Buffer.from(`full_name,email,status\n${imported},${RUN.toLowerCase()}-import@example.com,active`, "utf8"),
  });
  await expect(dialog.getByText(imported)).toBeVisible();
  await dialog.getByRole("button", { name: /Importer 1 contact/ }).click();
  await expect(page.getByRole("row").filter({ hasText: imported })).toBeVisible();

  const editedRow = page.getByRole("row").filter({ hasText: edited });
  const importedRow = page.getByRole("row").filter({ hasText: imported });
  await editedRow.getByRole("checkbox").check();
  await importedRow.getByRole("checkbox").check();
  await page.getByRole("combobox", { name: "Changer le statut de la sélection" }).click();
  await page.getByRole("option", { name: "Inactif" }).click();
  await expect(editedRow).toContainText("Inactif");
  await expect(importedRow).toContainText("Inactif");
  await importedRow.getByRole("checkbox").check();
  await page.getByTitle("Supprimer la sélection").click();
  await confirmerAction(page);
  await expect(importedRow).toHaveCount(0);
  await editedRow.getByTitle("Supprimer").click();
  await confirmerAction(page);
  await expect(editedRow).toHaveCount(0);
  expect(obs.inattendus(), JSON.stringify(obs.incidents, null, 2)).toEqual([]);
  await obs.joindre(test.info());
});

test("CRM : e-mail unique, client proposé puis validé, affaire rattachée, fusion et anonymisation", async ({ page }) => {
  const obs = surveiller(page);
  const tag = `${RUN}${Date.now().toString(36)}`;
  const [contact, twin, customer, deal] = [`${tag} Awa`, `${tag} Awa bis`, `${tag} Forages`, `${tag} forage`];
  const email = `${tag.toLowerCase()}@example.com`;
  const fiche = page.getByRole("dialog");
  const creer = async (nom: string, adresse: string, societe = "") => {
    await page.getByRole("button", { name: "Nouveau", exact: true }).click();
    await fiche.getByLabel("Nom complet *").fill(nom);
    await fiche.getByLabel("Email", { exact: true }).fill(adresse);
    await fiche.getByLabel("Société", { exact: true }).fill(societe);
    await fiche.getByRole("button", { name: "Enregistrer" }).click();
  };
  await page.goto("/crm/contacts");
  await creer(contact, email, customer);
  await expect(fiche).toBeHidden();
  obs.refusAttendu(/est déjà celui du contact/);
  await creer(twin, email.toUpperCase());
  await expect(page.getByText(`est déjà celui du contact « ${contact} »`)).toBeVisible();
  await fiche.getByLabel("Email", { exact: true }).fill("");
  await fiche.getByRole("button", { name: "Enregistrer" }).click();
  await expect(fiche).toBeHidden();

  await page.getByRole("button", { name: contact, exact: true }).click();
  await fiche.getByRole("button", { name: "Proposer comme client" }).click();
  await expect(fiche.getByLabel("Nom du client *")).toHaveValue(customer);
  await fiche.getByRole("button", { name: "Envoyer à la validation" }).click();
  await expect(fiche).toBeHidden();
  await page.getByRole("tab", { name: /Clients à valider/ }).click();
  await page.getByRole("button", { name: `Traiter ${customer}` }).click();
  await fiche.getByRole("button", { name: "Confirmer" }).click();
  await expect(fiche).toBeHidden();
  await page.getByRole("tab", { name: "Contacts", exact: true }).click();
  const row = page.getByRole("row").filter({ has: page.getByRole("button", { name: contact, exact: true }) });
  await expect(row.getByRole("cell", { name: customer, exact: true })).toHaveCount(2); // société et client

  await page.goto("/crm/opportunities");
  await page.getByRole("button", { name: "Nouvelle", exact: true }).click();
  await fiche.locator("#crm-opportunity-name").fill(deal);
  await fiche.locator("#crm-opportunity-contact").click();
  await page.getByRole("option", { name: new RegExp(`^${contact} · `) }).click();
  await fiche.getByRole("button", { name: "Créer l’opportunité" }).click();
  await expect(fiche).toBeHidden();
  await page.getByRole("button", { name: deal, exact: true }).click();
  await fiche.getByRole("tab", { name: "Conversion" }).click();
  await expect(fiche.locator("#crm-quote-customer")).toHaveText(customer);

  await page.goto("/crm/contacts");
  await page.getByLabel(/Rechercher nom/).fill(tag);
  for (const nom of [contact, twin]) await page.getByRole("checkbox", { name: `Sélectionner ${nom}`, exact: true }).check();
  await page.getByRole("button", { name: "Fusionner" }).click();
  await expect(fiche.getByRole("radio", { name: new RegExp(customer) })).toBeChecked();
  await fiche.getByRole("button", { name: "Fusionner" }).click();
  await expect(page.getByRole("button", { name: twin, exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: contact, exact: true }).click();
  await fiche.getByRole("button", { name: "Anonymiser" }).click();
  const motif = page.getByRole("dialog").filter({ hasText: "sans retour possible" });
  await motif.getByRole("textbox").fill("Essai de bout en bout");
  await motif.getByRole("button", { name: "Confirmer" }).click();
  await expect(page.getByText("Contact anonymisé", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: contact, exact: true })).toHaveCount(0);
  expect(obs.inattendus(), JSON.stringify(obs.incidents, null, 2)).toEqual([]);
  await obs.joindre(test.info());
});

test("CRM opportunités : changement d'étape groupé et archivage", async ({ page }) => {
  const obs = surveiller(page);
  const opportunity = `${RUN} bulk CRM ${Date.now()}`;
  await page.goto("/crm/opportunities?view=board");
  const newButton = page.getByRole("button", { name: "Nouvelle", exact: true });
  await expect(newButton).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await newButton.click();
  const createDialog = page.getByRole("dialog");
  await createDialog.locator("#crm-opportunity-name").fill(opportunity);
  // Mesure après l'animation d'ouverture : le panneau occupe l'écran de 390 px, sans en sortir.
  await expect.poll(async () => {
    const box = await createDialog.boundingBox();
    return box ? Math.abs(box.x + box.width / 2 - 195) : 999;
  }, { message: "panneau de création dans l’écran" }).toBeLessThan(2);
  const dialogBox = await createDialog.boundingBox();
  expect(dialogBox!.width).toBeLessThanOrEqual(390);
  await createDialog.getByRole("button", { name: "Créer l’opportunité" }).click();
  await expect(createDialog).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const card = page.locator("[draggable=true]").filter({ hasText: opportunity });
  await expect(card).toBeVisible();
  await expect(card).toContainText(/AFF-\d{4}-\d{5}/); // V626 : numéro donné par la base
  await page.getByRole("combobox", { name: "Filtrer par conversion" }).click();
  await page.getByRole("option", { name: "Sans conversion" }).click();
  const csv = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  await verifierCsv(await csv, /crm-opportunities-.*\.csv/, opportunity);
  await card.getByRole("checkbox").check();
  await expect(page.getByRole("button", { name: "Effacer" })).toBeVisible();
  await page.getByRole("combobox", { name: "Changer l’étape de la sélection" }).click();
  await page.getByRole("option", { name: "Qualifié" }).click();
  await expect(card).toContainText("30%");
  await card.getByRole("checkbox").check();
  await expect(page.getByRole("button", { name: "Effacer" })).toBeVisible();
  const archiveButton = page.getByRole("button", { name: "Archiver" });
  await expect(archiveButton).toBeEnabled();
  await archiveButton.click();
  await confirmerAction(page);
  await expect(card).toContainText(/Archiv/);

  const reminder = `${opportunity} rappel`;
  await card.click();
  const detail = page.getByRole("dialog");
  await detail.getByRole("tab", { name: /Activités/ }).click();
  await detail.getByPlaceholder("Sujet…").fill(reminder);
  await detail.locator('input[type="datetime-local"]').fill(new Date(Date.now() + 86_400_000).toISOString().slice(0, 16));
  await detail.getByRole("button", { name: "Ajouter" }).click();
  await expect(detail.getByText(reminder)).toBeVisible();
  await page.goto("/crm/reminders");
  const reminderRow = page.getByRole("row").filter({ hasText: reminder });
  await expect(reminderRow).toBeVisible();
  await reminderRow.getByRole("button", { name: /^Marquer terminé/ }).click();
  // Terminé, le rappel quitte « À faire » pour l’onglet « Terminés ».
  await expect(reminderRow).toBeHidden();
  await page.getByRole("tab", { name: /^Terminés/ }).click();
  await expect(reminderRow).toBeVisible();
  expect(obs.inattendus(), JSON.stringify(obs.incidents, null, 2)).toEqual([]);
  await obs.joindre(test.info());
});

test("CRM paramètres : source de la société ajoutée, protégée tant qu'elle sert, puis retirée", async ({ page }) => {
  const obs = surveiller(page);
  const source = `${RUN} salon ${Date.now()}`;
  const contact = `${RUN} contact source ${Date.now()}`;
  const card = page.getByTestId("crm-lists");
  const ouvrir = async () => {
    await page.goto("/crm/settings");
    await card.getByRole("tab", { name: "Sources" }).click();
  };
  const enregistrer = () => card.getByRole("button", { name: "Enregistrer la liste" }).click();
  await ouvrir();
  await card.getByRole("button", { name: "Ajouter" }).click();
  await card.getByRole("textbox").last().fill(source);
  await enregistrer();
  await expect(page.getByText("Liste enregistrée")).toBeVisible();

  await page.goto("/crm/contacts");
  await page.getByRole("button", { name: "Nouveau", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input").nth(0).fill(contact);
  await dialog.getByRole("combobox", { name: "Source" }).click();
  await page.getByRole("option", { name: source }).click();
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  const row = page.getByRole("row").filter({ hasText: contact });
  await expect(row).toBeVisible();

  await ouvrir();
  obs.etape("supprimer une source utilisée : refus");
  obs.refusAttendu(/utilisé/);
  await card.getByRole("button", { name: `Supprimer ${source}` }).click();
  await enregistrer();
  await expect(page.getByText(/est déjà utilisé : désactivez/)).toBeVisible();
  obs.etape("retirer la source devenue libre");

  await page.goto("/crm/contacts");
  await row.getByTitle("Supprimer").click();
  await confirmerAction(page);
  await expect(row).toHaveCount(0);
  await ouvrir();
  await card.getByRole("button", { name: `Supprimer ${source}` }).click();
  await enregistrer();
  await expect(page.getByText("Liste enregistrée")).toBeVisible();
  expect(obs.inattendus(), JSON.stringify(obs.incidents, null, 2)).toEqual([]);
  await obs.joindre(test.info());
});
