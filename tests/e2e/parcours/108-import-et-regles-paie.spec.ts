import { test, expect } from "@playwright/test";
import { identifiants, RUN, surveiller } from "./outils";

/*
 * Import des salariés et règles de paie (D7 / D8, 2 déc. 2026) : une ligne dont le contrat est absent du
 * référentiel est signalée sur sa ligne avant l'envoi et seule la ligne valide est importée ; un brouillon de
 * règles avec un code de cotisation que la base refuserait est bloqué avec le motif, puis enregistré une fois
 * corrigé. S'appuie sur le contrat « CDI » et le service « Finance E2E » créés par le parcours 95.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

test("RH : import des salariés contrôlé ligne à ligne, brouillon de règles de paie contrôlé avant l'envoi", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const nom = `Import-${RUN}`;

  obs.etape("import : une ligne valide, une ligne au contrat inconnu");
  await page.goto("/hr/employees");
  await page.getByRole("button", { name: /Importer CSV/ }).click();
  const d = page.getByRole("dialog", { name: "Importer des salariés (CSV)" });
  const csv = `prenom,nom,contrat,service\nAwa,${nom},CDI,Finance E2E\nIssa,${nom},CONTRAT-INCONNU-${RUN},\n`;
  await d.locator('input[type="file"]').setInputFiles({ name: "salaries.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf-8") });
  await expect(d.getByText("1 lignes importables · 1 à corriger")).toBeVisible();
  await expect(d.getByText(`Contrat « CONTRAT-INCONNU-${RUN} » absent du référentiel de la société`, { exact: false })).toBeVisible();
  // V178 : la base contrôle la ligne valide sans rien créer, puis l'import est lancé.
  await d.getByRole("button", { name: "Simuler l’import" }).click();
  await expect(d.getByRole("status")).toContainText("Contrôle par la base : 1 ligne(s) acceptée(s), 0 refusée(s)");
  await expect(d.getByText("Accepté par la base")).toBeVisible();
  await d.getByRole("button", { name: "Importer 1 salarié(s)" }).click();
  await expect(d).toBeHidden();
  await page.getByPlaceholder(/Rechercher/).first().fill(nom).catch(() => undefined);
  await expect(page.getByText(nom).first()).toBeVisible();
  await expect(page.getByText(`Issa ${nom}`)).toHaveCount(0);

  obs.etape("import : références manquantes créées depuis la fenêtre d'import");
  await page.getByRole("button", { name: /Importer CSV/ }).click();
  const d2 = page.getByRole("dialog", { name: "Importer des salariés (CSV)" });
  // Journal V178 : la simulation du fichier et l'import qui a suivi.
  await d2.getByText(/^Journal des imports/).click();
  const journal = d2.getByRole("table", { name: "Journal des simulations et imports de salariés" });
  await expect(journal.getByRole("row").filter({ hasText: "salaries.csv" }).filter({ hasText: "Simulation" }).first()).toBeVisible();
  await expect(journal.getByRole("row").filter({ hasText: "Import" }).first()).toBeVisible();
  const service = `Service ${RUN}`;
  const poste = `Poste ${RUN}`;
  const csv2 = ["prenom,nom,contrat,service,poste", `Moussa,${nom},CDI,${service},${poste}`, ""].join(String.fromCharCode(10));
  await d2.locator('input[type="file"]').setInputFiles({ name: "salaries-2.csv", mimeType: "text/csv", buffer: Buffer.from(csv2, "utf-8") });
  await expect(d2.getByText("0 lignes importables · 1 à corriger")).toBeVisible();
  const manquantes = d2.getByRole("region", { name: "Références absentes du fichier" });
  await expect(manquantes).toContainText(`Services : ${service}`);
  await expect(manquantes).toContainText(`Postes : ${poste}`);
  await manquantes.getByRole("button", { name: "Créer les 2 références manquantes" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "2 référence(s) RH créée(s)" }).first()).toBeVisible();
  await expect(d2.getByText("1 lignes importables · 0 à corriger")).toBeVisible();
  await d2.getByRole("button", { name: "Importer 1 salarié(s)" }).click();
  await expect(d2).toBeHidden();
  await expect(page.getByText(`Moussa ${nom}`).first()).toBeVisible();

  obs.etape("règles de paie : brouillon bloqué puis enregistré");
  await page.goto("/hr/settings");
  await page.getByRole("tab", { name: "Règles de paie" }).click();
  const panneau = page.getByRole("region", { name: "Versions des règles de paie" });
  await panneau.getByRole("button", { name: "Nouvelle version", exact: true }).click();
  const annee = 2100 + (Date.now() % 800);
  await panneau.getByLabel("Code pays (ISO 2)").fill("BF");
  await panneau.getByLabel("Devise (ISO 3)").fill("XOF");
  await panneau.getByLabel("Date d’effet").fill(`${annee}-01-01`);
  await panneau.getByLabel("Source officielle (texte, article, date, URL)").fill(`Recette E2E ${RUN} (non officielle)`);
  await panneau.getByRole("button", { name: "Ajouter une cotisation" }).click();
  await panneau.getByLabel("Code cotisation 1").fill("CNSS AT");
  await panneau.getByLabel("Libellé", { exact: true }).fill("Accidents du travail");
  await panneau.getByLabel("Taux employeur (%)").fill("3.5");
  const aCompleter = panneau.getByRole("status", { name: "À compléter avant l’enregistrement" });
  await expect(aCompleter).toContainText("Cotisation 1 : code obligatoire (lettres, chiffres, . _ -, sans espace)");
  await expect(panneau.getByRole("button", { name: "Enregistrer le brouillon" })).toBeDisabled();
  await panneau.getByLabel("Code cotisation 1").fill("CNSS-AT");
  await expect(aCompleter).toBeHidden();
  await panneau.getByRole("button", { name: "Enregistrer le brouillon" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Version des règles enregistrée (brouillon)." }).first()).toBeVisible();
  const ligne = panneau.getByRole("row").filter({ hasText: `01/01/${annee}` });
  await expect(ligne).toHaveCount(1);
  await expect(ligne).toContainText("CNSS-AT 0 % / 3.5 %");

  await obs.joindre(testInfo);
  expect(obs.inattendus()).toEqual([]);
});

test("RH : une rubrique de paie modifiée garde son historique avant / après (V179)", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const code = `histo-${String(RUN).toLowerCase().replace(/[^a-z0-9]/g, "")}`.slice(0, 40);

  obs.etape("création de la rubrique");
  await page.goto("/hr/settings");
  await page.getByRole("tab", { name: "Rubriques" }).click();
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Libellé", { exact: true }).fill(`Prime historique ${RUN}`);
  await page.getByLabel("Montant", { exact: true }).fill("15000");
  await page.getByRole("button", { name: "Ajouter la rubrique" }).click();
  const tableau = page.getByRole("table", { name: "Rubriques de paie" });
  const ligne = tableau.getByRole("row").filter({ hasText: code });
  await expect(ligne).toBeVisible();

  obs.etape("modification du montant");
  await ligne.getByRole("button", { name: "Modifier" }).click();
  await page.getByLabel("Montant", { exact: true }).fill("20000");
  await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(ligne).toContainText(/20\s?000/);

  obs.etape("historique : création puis modification avant / après");
  await ligne.getByRole("button", { name: `Historique de la rubrique ${code}` }).click();
  const fenetre = page.getByRole("dialog", { name: `Historique de la rubrique ${code}` });
  const evenements = fenetre.getByRole("list", { name: "Modifications de la rubrique" }).getByRole("listitem");
  await expect(evenements).toHaveCount(2);
  await expect(evenements.first()).toContainText("Modification");
  await expect(evenements.first()).toContainText("Montant / taux");
  await expect(evenements.first()).toContainText(/15\s?000/);
  await expect(evenements.first()).toContainText(/20\s?000/);
  await expect(evenements.last()).toContainText("Création");

  await obs.joindre(testInfo);
  expect(obs.inattendus()).toEqual([]);
});
