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
  await d.getByRole("button", { name: "Importer 1 salarié(s)" }).click();
  await expect(d).toBeHidden();
  await page.getByPlaceholder(/Rechercher/).first().fill(nom).catch(() => undefined);
  await expect(page.getByText(nom).first()).toBeVisible();
  await expect(page.getByText(`Issa ${nom}`)).toHaveCount(0);

  obs.etape("règles de paie : brouillon bloqué puis enregistré");
  await page.goto("/hr/settings");
  await page.getByRole("tab", { name: "Règles de paie" }).click();
  const panneau = page.getByRole("region", { name: "Versions des règles de paie" });
  await panneau.getByRole("button", { name: "Nouvelle version" }).click();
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
  await expect(panneau.getByText(`${annee}-01-01`)).toBeVisible();
  await expect(panneau.getByText("CNSS-AT 0 % / 3.5 %")).toBeVisible();

  await obs.joindre(testInfo);
  expect(obs.inattendus()).toEqual([]);
});
