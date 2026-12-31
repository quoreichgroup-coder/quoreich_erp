import { test, expect } from "@playwright/test";
import { pageApprobateur } from "./actions";
import { confirmerAction, identifiants, surveiller, dernierToast, RUN } from "./outils";

/*
 * V57 : les règles des achats se paramètrent à l'écran (aucune n'est figée dans le code). Le parcours
 * modifie la tolérance de retard et un interrupteur, vérifie qu'ils sont conservés, puis rétablit les
 * valeurs par défaut pour ne pas influencer les autres parcours.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

test("paramètres des achats : contrôles et suivi modifiables, conservés, rétablis", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  // Interrupteur posé dans un état connu (un passage interrompu peut l'avoir laissé dans l'autre état).
  const reservations = async (on: boolean) => {
    const sw = page.getByLabel("Stock prévisionnel : déduire les commandes clients non livrées");
    if ((await sw.getAttribute("aria-checked")) !== String(on)) await sw.click();
    await expect(sw).toHaveAttribute("aria-checked", String(on));
  };
  const onglet = async () => {
    await page.goto("/procurement/settings");
    await page.getByRole("tab", { name: "Contrôles et suivi" }).click();
  };

  obs.etape("modification");
  await onglet();
  await expect(page.getByLabel("Double contrôle des coordonnées bancaires")).toBeChecked();
  await expect(page.getByLabel("Double contrôle des coordonnées bancaires"), "obligatoire pour les virements (V613)").toBeDisabled();
  await expect(page.getByLabel("Virement", { exact: true })).toBeDisabled();
  await page.getByLabel("Tolérance avant « en retard » (jours)").fill("400");
  await expect(page.getByRole("alert")).toContainText("365");
  await page.getByLabel("Tolérance avant « en retard » (jours)").fill("3");
  await page.getByLabel("Chèque").check();
  await reservations(false);
  await page.getByTestId("procurement-controls").getByRole("button", { name: "Enregistrer", exact: true }).click();
  testInfo.annotations.push({ type: "enregistrement", description: await dernierToast(page) });

  obs.etape("valeurs conservées après rechargement");
  await onglet();
  await expect(page.getByLabel("Tolérance avant « en retard » (jours)")).toHaveValue("3");
  await expect(page.getByLabel("Chèque")).toBeChecked();
  await expect(page.getByLabel("Stock prévisionnel : déduire les commandes clients non livrées")).not.toBeChecked();

  obs.etape("valeurs par défaut rétablies");
  await page.getByLabel("Tolérance avant « en retard » (jours)").fill("0");
  await page.getByLabel("Chèque").uncheck();
  await reservations(true);
  await page.getByTestId("procurement-controls").getByRole("button", { name: "Enregistrer", exact: true }).click();
  await dernierToast(page);
  await onglet();
  await expect(page.getByLabel("Tolérance avant « en retard » (jours)")).toHaveValue("0");
  await expect(page.getByLabel("Stock prévisionnel : déduire les commandes clients non livrées")).toBeChecked();

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});

test("séparation entre saisie et approbation (V610) : réglée par l'administrateur, tracée, rétablie ; réglages sans effet retirés", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const regle = async (route: string) => {
    await page.goto(route);
    await page.getByRole("tab", { name: /^(Approbation|Niveaux d'approbation)/ }).click();
    const champ = page.getByLabel("Qui ne peut pas approuver une pièce");
    await expect(champ).toBeEnabled();
    return champ;
  };
  for (const route of ["/procurement/settings", "/payables/settings"]) {
    obs.etape(`${route} : auteur seulement, conservé, rétabli`);
    await expect(await regle(route)).toHaveValue("author_and_editors");
    await (await regle(route)).selectOption("author");
    await dernierToast(page);
    await expect(await regle(route)).toHaveValue("author");
    await (await regle(route)).selectOption("author_and_editors");
    await dernierToast(page);
    await expect(await regle(route)).toHaveValue("author_and_editors");
  }
  await expect(page.getByRole("tab", { name: "Numérotation" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Notifications" })).toHaveCount(0);

  obs.etape("changement tracé dans le journal des autorisations");
  await page.goto("/settings?tab=roles");
  await page.getByTestId("authz-tab-audit").click();
  await expect(page.getByText("Séparation saisie / approbation modifiée").first()).toBeVisible();

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});

test("délégation des approbations : réglage, création par l'approbateur, vue par le remplaçant, retrait", async ({ page, browser, baseURL }, testInfo) => {
  const obs = surveiller(page);
  const motif = `${RUN} congés`;

  obs.etape("réglage : durée maximale de 10 jours, commune aux deux modules");
  await page.goto("/payables/settings");
  await page.getByRole("tab", { name: "Approbation" }).click();
  await page.getByLabel("Durée maximale (jours)").fill("10");
  await page.getByLabel("Durée maximale (jours)").blur();
  await dernierToast(page);

  obs.etape("l'approbateur délègue les factures à l'auteur");
  const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
  await pa.goto("/payables/transactions?tab=approvals");
  await pa.getByRole("button", { name: "Déléguer des approbations" }).click();
  const d = pa.getByRole("dialog");
  await expect(d).toContainText("Durée maximale : 10 jours");
  await expect(d.getByRole("button", { name: "Déléguer", exact: true })).toBeDisabled();
  await d.getByLabel("Remplaçant").selectOption({ index: 1 });
  for (const autre of ["Demandes d'achat", "Commandes"]) await d.getByLabel(autre).uncheck();
  await d.getByLabel("Motif").fill(motif);
  await d.getByRole("button", { name: "Déléguer", exact: true }).click();
  await expect(d).toBeHidden();
  const ligne = (p: typeof page) => p.getByTestId("approval-delegation").filter({ hasText: motif });
  await expect(ligne(pa)).toContainText("En cours");

  obs.etape("l'administrateur la voit côté achats ; l'approbateur la retire");
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: "Circuit d'approbation" }).click();
  await expect(ligne(page)).toContainText("Factures fournisseurs");
  await ligne(pa).getByRole("button", { name: "Retirer" }).click();
  await confirmerAction(pa);
  await expect(ligne(pa)).toContainText("Retirée");
  await ctx.close();

  obs.etape("durée maximale rétablie");
  await page.goto("/procurement/settings");
  await page.getByRole("tab", { name: /^Niveaux d'approbation/ }).click();
  await expect(page.getByLabel("Durée maximale (jours)")).toHaveValue("10");
  await page.getByLabel("Durée maximale (jours)").fill("90");
  await page.getByLabel("Durée maximale (jours)").blur();
  await dernierToast(page);

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});

test("paramètres des ventes et des comptes clients : contrôle de crédit, devis expiré, lettrage", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const ventes = async () => { await page.goto("/sales/settings"); await page.waitForLoadState("networkidle"); };

  obs.etape("ventes : contrôle de crédit en avertissement, devis expiré commandable");
  await ventes();
  await expect(page.getByLabel("Contrôle de la limite de crédit")).toHaveValue("block");
  await page.getByLabel("Contrôle de la limite de crédit").selectOption("warn");
  await page.getByLabel("Refuser de commander un devis expiré").click();
  await page.getByRole("button", { name: "Enregistrer" }).first().click();
  testInfo.annotations.push({ type: "ventes", description: await dernierToast(page) });
  await ventes();
  await expect(page.getByLabel("Contrôle de la limite de crédit")).toHaveValue("warn");
  await expect(page.getByLabel("Refuser de commander un devis expiré")).not.toBeChecked();

  obs.etape("ventes : valeurs par défaut rétablies");
  await page.getByLabel("Contrôle de la limite de crédit").selectOption("block");
  await page.getByLabel("Refuser de commander un devis expiré").click();
  await page.getByRole("button", { name: "Enregistrer" }).first().click();
  await dernierToast(page);
  await ventes();
  await expect(page.getByLabel("Contrôle de la limite de crédit")).toHaveValue("block");
  await expect(page.getByLabel("Refuser de commander un devis expiré")).toBeChecked();

  obs.etape("comptes clients : lettrage automatique désactivé puis rétabli");
  await page.goto("/receivables/settings");
  await page.waitForLoadState("networkidle");
  const lettrage = page.getByLabel("Lettrage automatique des factures soldées");
  await expect(lettrage).toHaveValue("1");
  await lettrage.selectOption("0");
  await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await dernierToast(page);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(lettrage).toHaveValue("0");
  await lettrage.selectOption("1");
  await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await dernierToast(page);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(lettrage).toHaveValue("1");

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});

test("impression des pièces d'achat et fournisseurs (V160) : mentions et signatures conservées, rétablies", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const panneau = async (route: string, scope: "procurement" | "ap") => {
    await page.goto(route);
    await page.getByRole("tab", { name: "Impression" }).click();
    return page.getByTestId(`purchase-print-settings-${scope}`);
  };

  obs.etape("achats : mention et signatures du bon de commande");
  let p = await panneau("/procurement/settings", "procurement");
  await p.getByLabel("Mentions — Bon de commande").fill("Livraison au magasin central (parcours E2E).");
  await p.getByLabel("Signatures — Bon de commande, case 2").fill("Directeur général");
  await page.getByTestId("purchase-print-save-procurement").click();
  testInfo.annotations.push({ type: "achats", description: await dernierToast(page) });
  p = await panneau("/procurement/settings", "procurement");
  await expect(p.getByLabel("Mentions — Bon de commande")).toHaveValue("Livraison au magasin central (parcours E2E).");
  await expect(p.getByLabel("Signatures — Bon de commande, case 2")).toHaveValue("Directeur général");

  obs.etape("fournisseurs : mention de l'avis de paiement");
  let a = await panneau("/payables/settings", "ap");
  await a.getByLabel("Mentions — Avis de paiement").fill("Paiement par virement uniquement (parcours E2E).");
  await page.getByTestId("purchase-print-save-ap").click();
  testInfo.annotations.push({ type: "fournisseurs", description: await dernierToast(page) });
  a = await panneau("/payables/settings", "ap");
  await expect(a.getByLabel("Mentions — Avis de paiement")).toHaveValue("Paiement par virement uniquement (parcours E2E).");

  obs.etape("valeurs par défaut rétablies");
  await a.getByLabel("Mentions — Avis de paiement").fill("");
  await page.getByTestId("purchase-print-save-ap").click();
  await dernierToast(page);
  p = await panneau("/procurement/settings", "procurement");
  await p.getByLabel("Mentions — Bon de commande").fill("");
  await p.getByLabel("Signatures — Bon de commande, case 2").fill("Approuvé par");
  await page.getByTestId("purchase-print-save-procurement").click();
  await dernierToast(page);
  p = await panneau("/procurement/settings", "procurement");
  await expect(p.getByLabel("Mentions — Bon de commande")).toHaveValue("");
  await expect(p.getByLabel("Signatures — Bon de commande, case 2")).toHaveValue("Approuvé par");

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
