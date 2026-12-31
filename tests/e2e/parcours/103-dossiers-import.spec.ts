import { test, expect } from "@playwright/test";
import { confirmerAction, identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";

/*
 * Achats internationaux, lot I2 (V129) : dossier d'importation ouvert pour le fournisseur d'une commande reçue (créée par
 * le parcours 20 à chaque passage), commande rattachée, fret ajouté, droits UEMOA estimés et ajoutés, frais répartis dans
 * le coût du stock (dossier figé, détail de la répartition). Sans commande reçue disponible, le parcours s'arrête à
 * l'ouverture du dossier.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

test("dossier d'importation : commande, frais, droits estimés, répartition dans le coût du stock", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);
  const toast = (t: string) => page.locator("[data-sonner-toast]").filter({ hasText: t }).last();

  obs.etape("commande reçue disponible");
  await page.goto("/procurement/transactions");
  await verifierSocieteE2E(page);
  await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  // La liste se lit une fois chargée : comptée trop tôt, elle faisait finir le parcours avant la répartition des frais.
  await expect(page.getByTestId("purchase-order-row").first()).toBeVisible();
  const recue = page.locator("tr").filter({ hasText: "Reçue" }).filter({ hasNotText: "partiellement" }).first();
  const disponible = await recue.count();
  const fournisseur = disponible ? (await recue.locator("td").nth(2).innerText()).trim() : "";
  testInfo.annotations.push({ type: "commande", description: disponible ? `${(await recue.locator("td").nth(1).innerText()).trim()} — ${fournisseur}` : "aucune" });

  // V188 : commandes locales / import séparées (vue « Import » de la liste).
  const vues = page.getByTestId("po-scope");
  await vues.getByRole("radio", { name: /^Import \(\d+\)$/ }).click();
  await expect(page.getByRole("table", { name: "Commandes d'achat" }).getByRole("columnheader", { name: "Dossier d'import" })).toBeVisible();
  await vues.getByRole("radio", { name: /^Toutes \(\d+\)$/ }).click();

  obs.etape("paramètres des achats internationaux");
  // V188 : les réglages de l'import sont sous Paramètres → « Achats internationaux », plus dans les transactions.
  await page.goto("/procurement/settings?tab=international");
  const reglages = page.getByTestId("import-settings");
  const pays = reglages.getByLabel(/Pays de la société/);
  // Enregistré à la sortie du champ, seulement s'il change : on vérifie la valeur relue, pas le message.
  await expect(reglages.getByLabel(/Ouvrir le dossier d'import à l'approbation/)).toBeEnabled();
  await pays.fill("BF");
  await pays.blur();
  await page.waitForLoadState("networkidle");
  await page.reload();
  await expect(reglages.getByLabel(/Pays de la société/)).toHaveValue("BF");
  await expect(reglages.getByLabel(/Ouvrir le dossier d'import à l'approbation/)).toBeChecked();
  // Numéro d'expédition au format de la procédure Sage 300 (ANNÉE-TRANSITAIRE-MODE-NNN), séquence continue.
  const format = reglages.getByLabel("Numéro d'expédition");
  if ((await format.inputValue()) !== "{YYYY}-{FWD}-{MODE}-{SEQ3}") {
    await format.selectOption("{YYYY}-{FWD}-{MODE}-{SEQ3}");
    await expect(toast("Paramètres des dossiers enregistrés")).toBeVisible();
  }
  // V205 : catégorie TEC d'une catégorie d'articles, enregistrée et relue (remise à sa valeur d'origine ensuite).
  const classement = reglages.getByTestId("customs-classification");
  await expect(classement.getByRole("table", { name: "Catégorie TEC par catégorie d'articles" })).toBeVisible();
  const choixTec = classement.getByTestId("customs-category-row").first().getByRole("combobox");
  if (await choixTec.count()) {
    const avant = await choixTec.inputValue();
    const essai = avant === "20" ? "5" : "20";
    for (const valeur of [essai, avant]) {
      const ecriture = page.waitForResponse((r) => r.request().method() === "POST" && /customs-tec|set_customs_tec/.test(r.url()));
      await choixTec.selectOption(valeur);
      expect((await ecriture).ok()).toBe(true);
      await page.reload();
      await expect(choixTec).toHaveValue(valeur);
    }
  }
  // Connecteur de suivi (V134) : adresse de réception propre à la société.
  const connexion = reglages.getByTestId("tracking-connection");
  await connexion.locator("summary").click();
  await connexion.getByTestId("tracking-connection-save").click();
  await expect(toast("Connexion de suivi enregistrée")).toBeVisible();
  const adresse = (await connexion.getByTestId("tracking-webhook-url").locator("code").innerText()).trim();
  expect(adresse).toMatch(/tracking-webhook/);

  obs.etape("dossier d'importation ouvert");
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: "Dossiers d'import" }).click();
  await page.getByRole("button", { name: "Dossier sans commande" }).click();
  const form = page.getByTestId("import-file-form");
  const options = await form.getByLabel("Fournisseur *").locator("option").allTextContents();
  await form.getByLabel("Fournisseur *").selectOption({ label: disponible && options.includes(fournisseur) ? fournisseur : options[1] });
  await form.getByLabel("Transitaire").selectOption({ index: 1 });
  // V188 : plus de transport « mer » imposé ; le fournisseur le propose s'il a un transport par défaut.
  await form.getByLabel("Transport").selectOption("sea");
  await form.getByLabel("Connaissement / LTA").fill(`BL-${RUN}`);
  await form.getByLabel("Catégorie TEC").selectOption("10");
  await page.getByTestId("import-file-create").click();
  await expect(toast("Dossier d'importation ouvert")).toBeVisible();
  // Le dossier créé s'ouvre seul ; cliquer la première ligne avant le rechargement ouvrirait le dossier précédent.
  const detail = page.getByTestId("import-file-detail");
  const section = (nom: string) => detail.getByRole("tab", { name: nom, exact: true }).click();
  await expect(detail).toBeVisible();
  await expect(detail).toContainText(`BL-${RUN}`);
  // Frise des étapes : dossier ouvert = première étape en cours, action suivante proposée.
  await expect(detail.getByTestId("import-steps").locator('[aria-current="step"]')).toContainText("Ouvert");
  await expect(detail.getByTestId("import-next-step")).toContainText("connaissement");
  // V205 : la catégorie TEC du dossier se corrige dans le détail.
  await section("Coûts et douane");
  const tecDossier = detail.getByLabel("Catégorie des articles non classés");
  await expect(tecDossier).toHaveValue("10");
  for (const valeur of ["20", "10"]) {
    await tecDossier.selectOption(valeur);
    await expect(toast("Classement douanier du dossier enregistré")).toBeVisible();
    await expect(tecDossier).toHaveValue(valeur);
    await expect(tecDossier).toBeEnabled();
  }
  await expect(page.getByTestId("import-file-row").first().locator("td").first()).toHaveText(/^(Dossier)?\d{4}-[A-Z]{3}-MER-\d{3}$/);
  // L'adresse garde le dossier et son onglet : un rechargement les retrouve.
  await expect(page).toHaveURL(/tab=imports.*file=.*section=costs/);
  await page.reload();
  await expect(detail).toContainText(`BL-${RUN}`);
  await expect(detail.getByRole("tab", { name: "Coûts et douane", exact: true })).toHaveAttribute("aria-selected", "true");

  if (process.env.E2E_SUR_SITE) {
    obs.etape("événement DCSA reçu du prestataire");
    const reponse = await page.request.post(adresse, { data: { events: [{ eventID: `${RUN}-depa`, eventType: "TRANSPORT", transportEventTypeCode: "DEPA",
      eventClassifierCode: "ACT", eventDateTime: new Date().toISOString(), transportDocumentReference: `BL-${RUN}`,
      transportCall: { UNLocationCode: "CNNGB", vessel: { vesselName: "MSC ANNA" } } }] } });
    expect(await reponse.json()).toMatchObject({ added: 1 });
  }

  obs.etape("processus : frais estimés, commande de transport");
  await section("Résumé");
  const processus = detail.getByTestId("import-process");
  await processus.getByTestId("import-estimate").click();
  await expect(toast("frais estimé(s) d'après les règles")).toBeVisible();
  await processus.getByTestId("import-transport-po").click();
  await expect(toast("Commande de transport créée")).toBeVisible();

  obs.etape("suivi : événement saisi, fichier de suivi importé");
  await section("Suivi");
  const suivi = detail.getByTestId("shipment-tracking");
  const ev = suivi.getByTestId("shipment-event-form");
  await ev.getByLabel("Étape").selectOption({ label: "Départ" });
  await ev.getByLabel("Navire / vol").fill("MSC ANNA");
  await suivi.getByTestId("shipment-event-add").click();
  await expect(toast("Événement de suivi ajouté")).toBeVisible();
  await expect(suivi.getByTestId("timeline-row").filter({ hasText: "Départ" }).first()).toBeVisible();
  const jour = new Date().toISOString().slice(0, 10).split("-").reverse().join("/");
  const csv = `Date;Événement;Lieu;Navire;Conteneur
${jour} 08:00;Vessel arrival;CIABJ;MSC ANNA;MSCU1234567
${jour};Mainlevée accordée (BAE);CIABJ;;
${jour};Inspection;CIABJ;;
`;
  await suivi.getByLabel("Fichier de suivi").setInputFiles({ name: "suivi-transitaire.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf-8") });
  await expect(suivi.getByTestId("shipment-import-preview")).toContainText("2 ligne(s) reconnue(s) sur 3");
  await suivi.getByTestId("shipment-import-confirm").click();
  await expect(toast("Suivi importé : 2 événement(s) ajouté(s)")).toBeVisible();
  await expect(suivi.getByTestId("tracking-state")).toBeVisible();

  if (!disponible || !options.includes(fournisseur)) { expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]); return; }

  obs.etape("commande rattachée, fret, droits estimés");
  await section("Commandes et marchandises");
  const rattacher = detail.getByLabel("Rattacher une commande");
  if (await rattacher.count() === 0) { expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]); return; }
  await rattacher.selectOption({ index: 1 });
  await expect(toast("Commande rattachée au dossier")).toBeVisible();
  await expect(detail.getByTestId("import-file-lines").locator("tbody tr").first()).not.toContainText("Aucune réception");
  await section("Coûts et douane");
  const frais = detail.getByTestId("import-cost-form");
  await frais.getByLabel("Type de frais").selectOption({ label: "Fret international" });
  await frais.getByLabel("Montant HT (XOF)").fill("15000");
  await frais.getByLabel("Libellé / facture").fill(`Fret ${RUN}`);
  await detail.getByTestId("import-cost-add").click();
  await expect(detail.getByTestId("import-cost-row").filter({ hasText: "Fret international" })).toBeVisible();
  await expect(detail.getByTestId("customs-estimate")).toContainText("Redevance statistique");
  await detail.getByRole("button", { name: "Ajouter les droits estimés au dossier" }).click();
  await expect(detail.getByTestId("import-cost-row").filter({ hasText: "Droit de douane" })).toBeVisible();

  obs.etape("répartition dans le coût du stock");
  await detail.getByTestId("import-allocate").click();
  await confirmerAction(page); // appConfirm : boîte de l'application, plus la fenêtre native du navigateur
  await expect(toast("Frais répartis dans le coût du stock")).toBeVisible();
  await expect(detail.getByTestId("import-file-allocations")).toBeVisible();
  await expect(detail.getByTestId("import-cost-form"), "dossier figé").toHaveCount(0);
  // V135 : coût de revient unitaire par article (achat + frais répartis).
  await expect(detail.getByTestId("import-cost-report").getByRole("row").nth(1)).toBeVisible();

  obs.etape("liste : recherche, vues et départ");
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await page.getByRole("searchbox", { name: /Rechercher un dossier/ }).fill(`bl-${RUN}`);
  await expect(page.getByTestId("import-file-row")).toHaveCount(1);
  await expect(page.getByTestId("import-file-row").getByRole("cell").nth(5), "départ réel (V619)").toContainText(new Date().toISOString().slice(0, 10).split("-").reverse().join("/"));
  await page.getByTestId("import-view-done").click();
  await expect(page.getByTestId("import-file-row")).toHaveCount(1);
  await page.getByTestId("import-view-in_transit").click();
  await expect(page.getByTestId("import-file-row")).toHaveCount(0);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
