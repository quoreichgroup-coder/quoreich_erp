import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { RUN, SOCIETE_E2E, surveiller } from "../parcours/outils";

/*
 * V413 sur site : sauvegarde de la société demandée à l'écran, puis rechargement demandé, impossible à approuver par son
 * auteur, approuvé par le second membre et exécuté par le service. Le client créé après l'archive et le rôle
 * Administrateur donné au second membre après elle doivent avoir disparu : le parcours se nettoie lui-même.
 * Le service de sauvegarde (profil « sauvegarde » du compose) doit tourner.
 */
const SECOND = "test-results-sur-site/.auth/approbateur.json";
const ligne = (page: Page, motif: string) => page.getByTestId("backup-request-row").filter({ hasText: motif });

test("sauvegardes : demande, seconde personne, rechargement réel", async ({ page, browser }, info) => {
  test.setTimeout(600_000);
  const obs = surveiller(page);

  obs.etape("sauvegarde de la société");
  await page.goto("/admin/backups");
  await page.getByRole("button", { name: "Sauvegarder la société" }).click();
  await page.getByLabel("Motif *").fill(`${RUN} sauvegarde`);
  await page.getByRole("dialog").getByRole("button", { name: "Sauvegarder la société" }).click();
  await expect(ligne(page, `${RUN} sauvegarde`)).toContainText("Terminée", { timeout: 180_000 });

  obs.etape("un client créé après l'archive");
  const client = `${RUN} après archive`;
  await page.goto("/customers");
  await page.getByRole("button", { name: "Ajouter un client" }).click();
  await page.getByRole("dialog").getByPlaceholder("Raison sociale ou nom").fill(client);
  await page.getByRole("dialog").getByRole("button", { name: /^(Enregistrer|Créer|Ajouter)/ }).click();
  await page.getByPlaceholder("Rechercher un client...").fill(client);
  await expect(page.getByRole("cell", { name: client, exact: true })).toBeVisible();

  obs.etape("rôle Administrateur du second membre, donné après l'archive");
  const session = JSON.parse(readFileSync(SECOND, "utf8")) as { origins: { localStorage: { name: string; value: string }[] }[] };
  const jeton = session.origins.flatMap((o) => o.localStorage).find((i) => /^sb-.*-auth-token$/.test(i.name));
  const membre = JSON.parse(jeton!.value).user.id as string;
  const roles = async () => {
    await page.goto("/settings?tab=roles");
    await page.getByTestId("authz-tab-users").click();
    const rangee = page.getByTestId(`user-row-${membre}`);
    await expect(rangee).toBeVisible();
    return { rangee, admin: rangee.getByRole("button", { name: /^Retirer Administrateur à / }) };
  };
  let r = await roles();
  await expect(r.admin, "le second membre n'est pas administrateur au départ").toHaveCount(0);
  const choix = r.rangee.getByRole("combobox");
  await choix.selectOption(await choix.locator("option", { hasText: /^Administrateur$/ }).getAttribute("value") ?? "");
  await expect(r.admin).toHaveCount(1);

  obs.etape("rechargement demandé : son auteur ne peut pas l'approuver");
  await page.goto("/admin/backups");
  await page.getByTestId("backup-archive-row").first().getByRole("button", { name: "Recharger" }).click();
  await page.getByLabel("Nom exact de la société *").fill(SOCIETE_E2E);
  await page.getByLabel("Motif *").fill(`${RUN} rechargement`);
  await page.getByRole("button", { name: "Demander le rechargement" }).click();
  const demande = ligne(page, `${RUN} rechargement`);
  await expect(demande).toContainText("En attente d'approbation");
  await expect(demande.getByRole("button", { name: "Approuver" })).toHaveCount(0);

  obs.etape("approbation par le second membre, exécution par le service");
  const ctx = await browser.newContext({ baseURL: info.project.use.baseURL, locale: "fr-FR", storageState: SECOND });
  const second = await ctx.newPage();
  await second.goto("/admin/backups");
  await ligne(second, `${RUN} rechargement`).getByRole("button", { name: "Approuver" }).click();
  await second.getByRole("button", { name: "Approuver le rechargement" }).click();
  await expect(second.locator("[data-sonner-toast]").filter({ hasText: "Rechargement approuvé" })).toBeVisible();
  await ctx.close();
  await expect(demande).toContainText("Terminée", { timeout: 360_000 });

  obs.etape("la société est revenue à l'archive");
  await page.goto("/customers");
  await expect(page.getByRole("cell").first()).toBeVisible();
  await page.getByPlaceholder("Rechercher un client...").fill(client);
  await expect(page.getByRole("cell", { name: client, exact: true })).toHaveCount(0);
  r = await roles();
  await expect(r.admin).toHaveCount(0);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
