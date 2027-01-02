import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { chercherEquipement, actionOrdre, ongletOrdre } from "./maintenance-outils";

/*
 * Maintenance corrective (V265, module « en développement ») : activation du module, équipement du registre
 * Stocks, anomalie, ordre de travail, séparation des tâches à la libération, pièce sortie puis retournée
 * (mouvements de stock), temps réel, clôture technique, historique de l'équipement.
 * Joué dans le nuage et sur site (V265–V270 déployées le 11/12/2026).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

async function activerMaintenance(page: Page) {
  await page.goto("/admin/modules");
  const activer = page.getByRole("button", { name: /^Activer Maintenance/ });
  const desactiver = page.getByRole("button", { name: /^Désactiver Maintenance/ });
  // Pendant le chargement des modules de la société, la page montre « Activer » désactivé : attendre un bouton actif.
  await expect(activer.or(desactiver)).toBeEnabled();
  if (await desactiver.isVisible()) return;
  await activer.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /Confirmer/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(desactiver).toBeVisible();
}

async function separationDesTaches(page: Page, active: boolean) {
  await page.goto("/maintenance/settings?tab=orders");
  const sod = page.getByRole("switch", { name: /ne peut pas le libérer/ });
  await expect(sod).toBeVisible();
  if ((await sod.getAttribute("aria-checked")) === String(active)) return;
  await sod.click();
  await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Paramètres enregistrés" })).toBeVisible();
}

test("maintenance corrective : anomalie, ordre, pièces, temps, clôture technique", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const piece = `JOINT-${RUN}`, depot = `MNT-${RUN}`, equipement = `Compresseur ${RUN}`;

  obs.etape("activation du module");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await activerMaintenance(page);

  obs.etape("dépôt et pièce en stock");
  await page.goto("/inventory/master-data?tab=warehouses");
  await page.getByRole("button", { name: "Nouveau dépôt" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Code").fill(depot);
  await d.getByLabel("Libellé").fill(`Magasin ${depot}`);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.getByRole("tab", { name: /Articles/ }).click();
  await page.getByRole("button", { name: "Nouvel article" }).click();
  d = page.getByRole("dialog");
  // Code attribué par la série de numérotation : l'article est retrouvé par son libellé.
  await d.getByLabel("Libellé", { exact: true }).fill(piece);
  await d.getByLabel("Unité", { exact: true }).selectOption({ index: 1 });
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.goto("/inventory/transactions");
  await page.getByRole("button", { name: "Ajustement de stock" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Article").selectOption({ label: await d.getByLabel("Article").locator("option", { hasText: piece }).innerText() });
  await d.getByLabel("Dépôt").selectOption({ label: `${depot} — Magasin ${depot}` });
  await d.getByLabel("Quantité (±)").fill("10");
  await d.getByLabel("Coût unitaire (excédent)").fill("2500");
  await d.getByLabel("Motif (obligatoire)").fill(`Stock maintenance ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  await expect(d).toBeHidden();

  obs.etape("équipement du registre Stocks");
  await page.goto("/inventory/transactions?tab=equipment");
  await page.getByRole("tab", { name: "Équipements" }).click();
  await page.getByRole("button", { name: "Nouvel équipement" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Désignation").fill(equipement);
  await d.getByLabel("Origine").click();
  await page.getByRole("option", { name: "Parc administratif" }).click();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();

  obs.etape("anomalie déclarée et qualifiée");
  await page.goto("/maintenance/transactions");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Équipement *").selectOption({ label: await d.getByLabel("Équipement *").locator("option", { hasText: equipement }).innerText() });
  await d.getByLabel("Objet *").fill(`Fuite ${RUN}`);
  await d.getByLabel("Priorité").selectOption("high");
  await d.getByRole("button", { name: "Déclarer" }).click();
  await expect(d).toBeHidden();
  const notification = page.locator("tr").filter({ hasText: `Fuite ${RUN}` });
  await expect(notification).toContainText(/AVM-\d{4}-\d{4}/);
  await notification.getByRole("button", { name: "Qualifier" }).click();
  d = page.getByRole("dialog");
  await expect(d).toContainText(`Fuite ${RUN}`);
  await d.getByLabel("Priorité").selectOption("urgent");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(notification).toContainText("Qualifiée");

  obs.etape("ordre de travail préparé");
  await notification.getByRole("button", { name: "Créer l'ordre" }).click();
  await expect(page.getByRole("tab", { name: "Ordres de travail" })).toHaveAttribute("data-state", "active");
  const ligneOrdre = page.locator("tr").filter({ hasText: `Fuite ${RUN}` });
  await expect(ligneOrdre).toContainText(/OTM-\d{4}-\d{4}/);
  await ligneOrdre.click();

  obs.etape("photo de la fuite jointe à l'ordre (document technique)");
  await ongletOrdre(page, "Pièces jointes");
  const pjOrdre = page.getByTestId("attachments");
  await pjOrdre.getByTestId("attachment-file").setInputFiles({ name: `fuite-${RUN}.pdf`, mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n% constat de fuite E2E\n") });
  await pjOrdre.getByTestId("attachment-category").selectOption({ label: "Autre document" });
  await pjOrdre.getByTestId("attachment-upload").click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Pièce jointe ajoutée" }).first()).toBeVisible();
  await expect(pjOrdre.getByTestId("attachment-row").filter({ hasText: `fuite-${RUN}.pdf` })).toBeVisible();

  await actionOrdre(page, "Modifier");
  d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Ajouter une opération" }).click();
  await d.getByLabel("Opération 1").fill("Remplacer le joint");
  await d.getByLabel("Heures prévues 1", { exact: true }).fill("2");
  await d.getByRole("tab", { name: /^Composants/ }).click();
  await d.getByRole("button", { name: "Ajouter une pièce" }).click();
  await d.getByLabel("Article 1").selectOption({ label: await d.getByLabel("Article 1").locator("option", { hasText: piece }).innerText() });
  await d.getByLabel("Dépôt").selectOption({ label: `Magasin ${depot}` });
  await d.getByLabel("Quantité").fill("3");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();

  obs.etape("séparation des tâches puis libération");
  await expect(page.getByRole("button", { name: "Libérer" })).toBeDisabled();
  await expect(page.getByText(/la libération revient à une autre personne/)).toBeVisible();
  await separationDesTaches(page, false);
  try {
    await page.goto("/maintenance/transactions?tab=orders");
    await page.locator("tr").filter({ hasText: `Fuite ${RUN}` }).click();
    await actionOrdre(page, "Libérer");
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Ordre libéré" })).toBeVisible();

    // V483 : une sortie saisie par erreur s'annule avec son motif ; le stock et l'état de l'ordre reviennent comme avant.
    obs.etape("sortie annulée");
    await actionOrdre(page, "Sortir des pièces");
    d = page.getByRole("dialog");
    await d.getByLabel(new RegExp(`${piece}.*disponible 10`)).fill("3");
    await d.getByRole("button", { name: "Sortir" }).click();
    await expect(d).toBeHidden();
    await page.getByTestId("eam-order-part-moves").getByRole("button", { name: /Annuler la sortie/ }).click();
    d = page.getByRole("dialog");
    await d.getByLabel("Motif").fill("Mauvaise quantité");
    await d.getByRole("button", { name: "Remettre en stock (1)" }).click();
    await expect(d).toBeHidden();
    await expect(page.getByTestId("eam-order-part-moves")).toContainText("Mauvaise quantité");
    await expect(page.getByTestId("eam-order-parts").locator("tbody tr").getByRole("cell")).toContainText([piece, "Prévu3", "Sorti0", "Retourné0", "Reste à sortir3", "Disponible10"]);

    // V482 : la liste de prélèvement dit quoi prendre et où ; elle s'imprime, puis la même fenêtre sort les pièces.
    obs.etape("liste de prélèvement imprimée, pièces sorties, puis une retournée");
    const adresseOrdre = page.url();
    await page.goto("/maintenance/transactions?tab=orders");
    await page.locator("tr").filter({ hasText: `Fuite ${RUN}` }).getByRole("checkbox").check();
    await page.getByTestId("eam-orders-bulk").getByRole("button", { name: "Liste de prélèvement (1)" }).click();
    const liste = page.getByTestId("eam-pick-list");
    await expect(liste).toContainText(piece);
    const [papier] = await Promise.all([page.waitForEvent("download"), liste.getByRole("button", { name: "Exporter" }).click().then(() => page.getByTestId("btn-document-pdf-download").click())]);
    await papier.saveAs(testInfo.outputPath("liste-de-prelevement.pdf"));
    await testInfo.attach("liste-de-prelevement.pdf", { path: testInfo.outputPath("liste-de-prelevement.pdf"), contentType: "application/pdf" });
    await liste.getByLabel(/^Quantité sortie/).fill("2");
    await liste.getByRole("button", { name: "Sortir du stock (1)" }).click();
    await expect(liste).toBeHidden();
    // V502 : la sortie s'annule depuis l'écran du magasinier, sans ouvrir l'ordre, puis se refait.
    const numero = (await page.locator("tr").filter({ hasText: `Fuite ${RUN}` }).innerText()).match(/OTM-\d{4}-\d+/)![0];
    await page.goto("/maintenance/transactions?tab=picking");
    await page.getByTestId("eam-picking-tabs").getByRole("tab", { name: "Sorties récentes" }).click();
    const recente = page.getByTestId("eam-recent-issues").locator("tbody tr").filter({ hasText: numero }).first();
    await recente.getByRole("button", { name: /Annuler la sortie/ }).click();
    await page.getByTestId("eam-cancel-issue").getByLabel("Motif").fill("Sortie trop tôt");
    await page.getByTestId("eam-cancel-issue").getByRole("button", { name: "Remettre en stock (1)" }).click();
    await expect(recente).toContainText("Annulée");
    await page.getByTestId("eam-picking-tabs").getByRole("tab", { name: /À servir/ }).click();
    await page.getByRole("button", { name: `Préparer le prélèvement de ${numero}` }).click();
    await liste.getByLabel(/^Quantité sortie/).fill("2");
    await liste.getByRole("button", { name: "Sortir du stock (1)" }).click();
    await expect(liste).toBeHidden();
    await page.goto(adresseOrdre);
    await ongletOrdre(page, "Composants");
    await expect(page.getByTestId("eam-order-parts").locator("tbody tr").getByRole("cell")).toContainText([piece, "Prévu3", "Sorti2", "Retourné0", "Reste à sortir1", "Disponible8"]);
    await actionOrdre(page, "Retourner des pièces");
    d = page.getByRole("dialog");
    await d.getByRole("group", { name: new RegExp(piece) }).getByLabel(/Quantité retournée \(2 au plus\)/).fill("1");
    await d.getByRole("button", { name: "Retourner" }).click();
    await expect(d).toBeHidden();
    await expect(page.getByTestId("eam-order-parts").locator("tbody tr").getByRole("cell")).toContainText([piece, "Prévu3", "Sorti2", "Retourné1", "Reste à sortir2", "Disponible9"]);

    // Lot E2 : l'opération affectée à soi-même apparaît dans « Mes travaux », puis le temps se saisit depuis l'ordre.
    obs.etape("affectation et Mes travaux");
    await ongletOrdre(page, "Opérations");
    await page.getByRole("button", { name: /^Affecter / }).first().click();
    d = page.getByRole("dialog");
    const moi = (await d.locator("option", { hasText: "(Moi)" }).textContent())!;
    await d.getByLabel("Technicien", { exact: true }).selectOption({ label: moi });
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();
    await expect(page.getByTestId("eam-order-operations")).toContainText("Affectée à");
    const ordre = page.url();
    await page.goto("/maintenance/transactions?tab=my-work");
    await expect(page.getByTestId("eam-my-work-item").filter({ hasText: `Fuite ${RUN}` })).toBeVisible();
    await page.goto(ordre);

    // V503 : l'ordre attend, la liste le montre, puis les travaux reprennent.
    obs.etape("mise en attente et reprise");
    await actionOrdre(page, "Mettre en attente");
    d = page.getByTestId("eam-wait-order");
    await d.getByLabel("Motif d'attente").selectOption({ label: "Pièces" });
    await d.getByLabel("Note").fill("Joint en cours de livraison");
    await d.getByRole("button", { name: "Mettre en attente" }).click();
    await expect(page.getByTestId("eam-order-wait")).toContainText("En attente : Pièces.");
    await page.goto("/maintenance/transactions?tab=orders&waiting=1");
    await expect(page.locator("tbody tr").filter({ hasText: `Fuite ${RUN}` })).toContainText("Pièces");
    await page.goto(ordre);
    await actionOrdre(page, "Reprendre les travaux");
    await expect(page.getByTestId("eam-order-wait")).toBeHidden();

    obs.etape("temps réel et clôture technique");
    await actionOrdre(page, "Saisir du temps");
    d = page.getByRole("dialog");
    await d.getByLabel("Durée réelle (heures) *").fill("1,5");
    await d.getByRole("switch", { name: /Travaux terminés/ }).click();
    await d.getByRole("button", { name: "Enregistrer" }).click();
    // V468 : dernière opération terminée, la clôture technique s'ouvre seule.
    await expect(page.locator("#eam-close-notes")).toBeVisible();
    d = page.getByRole("dialog");
    await d.getByLabel("Compte rendu *").fill(`Joint remplacé, essai concluant ${RUN}`);
    await d.getByLabel("État de l'équipement *").selectOption("serviceable");
    await d.getByRole("button", { name: "Clôturer" }).click();
    await expect(d).toBeHidden();
    // Le statut de l’ordre ouvert, pas l’option du même nom dans le filtre par statut.
    await expect(page.locator("p").getByText("Clôturé techniquement", { exact: true })).toBeVisible();

    // V503 : la fuite revient, l'ordre se rouvre avec son avis, puis se clôt de nouveau avec le même compte rendu.
    obs.etape("réouverture puis nouvelle clôture");
    await actionOrdre(page, "Rouvrir l'ordre");
    d = page.getByTestId("eam-reopen-order");
    await d.getByLabel("Motif *").fill("Fuite revenue au redémarrage");
    const avis = d.getByRole("checkbox", { name: /Rouvrir aussi l'avis/ });
    await expect(avis).toBeVisible();
    await avis.check();
    await d.getByRole("button", { name: "Rouvrir l'ordre" }).click();
    await expect(d).toBeHidden();
    await ongletOrdre(page, "Historique");
    await expect(page.getByTestId("eam-order-history")).toContainText("Réouverture : Fuite revenue au redémarrage");
    await actionOrdre(page, "Clôture technique");
    d = page.getByRole("dialog");
    await expect(d.getByLabel("Compte rendu *")).toHaveValue(`Joint remplacé, essai concluant ${RUN}`);
    await d.getByRole("button", { name: "Clôturer" }).click();
    await expect(d).toBeHidden();
    await expect(page.locator("p").getByText("Clôturé techniquement", { exact: true })).toBeVisible();

    // REM-T25 / R13 : le bon d'intervention s'ouvre réellement en PDF et en Excel (signatures de fichier).
    obs.etape("bon d'intervention PDF et Excel");
    const impression = page.getByTestId("eam-order-print");
    for (const [menu, signature] of [["btn-document-pdf-download", "%PDF"], ["btn-document-xlsx", "PK"]] as const) {
      await impression.getByRole("button", { name: /Exporter/ }).click();
      const [fichier] = await Promise.all([page.waitForEvent("download"), page.getByTestId(menu).click()]);
      const contenu = readFileSync((await fichier.path())!);
      expect(contenu.subarray(0, signature.length).toString("latin1")).toBe(signature);
      expect(contenu.length).toBeGreaterThan(1000);
    }

    // Lot E5 : la job card (fiche terrain, sans coût) lue par read_job_card, en PDF paysage et en Excel.
    obs.etape("job card PDF et Excel");
    await page.getByTestId("eam-job-card-preview").click();
    const lien = page.getByRole("dialog").getByRole("link", { name: /Télécharger/ });
    await expect(lien).toBeVisible({ timeout: 30_000 });
    const [pdf] = await Promise.all([page.waitForEvent("download"), lien.click()]);
    const octets = readFileSync((await pdf.path())!);
    expect(octets.subarray(0, 4).toString("latin1")).toBe("%PDF");
    await page.keyboard.press("Escape");
    const [xlsx] = await Promise.all([page.waitForEvent("download"), page.getByTestId("eam-job-card-xlsx").click()]);
    expect(readFileSync((await xlsx.path())!).subarray(0, 2).toString("latin1")).toBe("PK");
    expect(xlsx.suggestedFilename()).toMatch(/^job-card-.+\.xlsx$/);
  } finally {
    await separationDesTaches(page, true);
  }

  obs.etape("historique de l'équipement et rapport");
  await page.goto("/maintenance/master-data");
  await chercherEquipement(page, equipement);
  await page.locator("tr").filter({ hasText: equipement }).getByRole("button", { name: "Historique" }).click();
  d = page.getByRole("dialog");
  await expect(d).toContainText(`Fuite ${RUN}`);
  await expect(d).toContainText("Clôturé techniquement");
  await page.keyboard.press("Escape");
  await page.goto("/maintenance/reporting?tab=orders");
  await expect(page.locator("tr").filter({ hasText: /OTM-/ }).first()).toBeVisible();
  await page.goto("/inventory/transactions");
  await expect(page.getByTestId("stock-movement-row").filter({ hasText: piece }).first()).toBeVisible();

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
