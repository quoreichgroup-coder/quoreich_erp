import { expect, type Page } from "@playwright/test";

/** Prérequis communs, créés par les écrans eux-mêmes (pas d'écriture directe en base). */

export async function creerFournisseur(page: Page, nom: string) {
  await page.goto("/suppliers");
  await page.getByRole("button", { name: "Ajouter un fournisseur" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Nom du fournisseur *").fill(nom);
  await d.getByRole("button", { name: "Créer" }).click();
  await expect(d).toBeHidden();
}

export async function creerClient(page: Page, nom: string) {
  await page.goto("/customers");
  await page.getByRole("button", { name: /Ajouter un client/i }).click();
  const d = page.getByRole("dialog");
  await d.getByPlaceholder("Raison sociale ou nom").fill(nom);
  await d.getByRole("button", { name: "Créer le client" }).click();
  await expect(d).toBeHidden();
}

/**
 * Plan comptable : une société neuve n'en a pas ; sans lui, paiements et encaissements sont
 * refusés (QG001). Appliqué par l'écran Paramètres → Comptabilisation, s'il ne l'est pas déjà.
 */
export async function assurerPlanComptable(page: Page): Promise<string> {
  await page.goto("/settings?tab=posting");
  const bouton = page.getByTestId("btn-apply-framework");
  try {
    await bouton.waitFor({ state: "visible", timeout: 15_000 });
  } catch {
    return "référentiel déjà appliqué (bouton absent)";
  }
  await bouton.click();
  const t = page.locator("[data-sonner-toast]").last();
  await t.waitFor({ state: "visible", timeout: 30_000 });
  return (await t.innerText()).replace(/\s+/g, " ").trim();
}

/** Paramètre des achats « demande obligatoire avant commande », réglé par l'écran des paramètres. */
export async function demandeObligatoire(page: Page, actif: boolean) {
  await page.goto("/procurement/settings");
  await page.waitForLoadState("networkidle");
  const interrupteur = page.getByRole("switch", { name: "Exiger une demande d'achat approuvée avant la commande" });
  await expect(interrupteur).toBeVisible();
  if ((await interrupteur.getAttribute("aria-checked")) !== String(actif)) await interrupteur.click();
  await page.getByRole("button", { name: "Enregistrer", exact: true }).first().click();
  await expect(page.locator("[data-sonner-toast]").last()).toBeVisible();
}

/** Page de l'approbateur (second membre de la société de test, session enregistrée par 01-approbateur). */
export async function pageApprobateur(browser: import("@playwright/test").Browser, baseURL: string | undefined) {
  const ctx = await browser.newContext({ baseURL, locale: "fr-FR", storageState: `${process.env.E2E_AUTH_DIR ?? "test-results-parcours/.auth"}/approbateur.json` });
  return { ctx, page: await ctx.newPage() };
}

/** Paramètres fournisseurs « bon de commande requis » et « rapprochement à 3 voies », par l'écran. */
export async function parametresFournisseurs(page: Page, poRequis: "mandatory" | "optional" | "none", troisVoies: boolean) {
  await page.goto("/payables/settings");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Bon de commande requis").selectOption(poRequis);
  await page.getByLabel("Rapprochement à 3 voies").selectOption(troisVoies ? "true" : "false");
  await page.getByRole("button", { name: "Enregistrer", exact: true }).first().click();
  await expect(page.locator("[data-sonner-toast]").last()).toBeVisible();
}

/** Approbation d'une facture fournisseur par l'approbateur (second membre, rôle Comptable). */
export async function approuverFactureFournisseur(browser: import("@playwright/test").Browser, baseURL: string | undefined,
                                                   numero: string) {
  const { ctx, page } = await pageApprobateur(browser, baseURL);
  await page.goto("/payables/transactions");
  const l = page.locator("tr").filter({ hasText: numero }).first();
  await l.getByRole("button", { name: "Approuver" }).click();
  await expect(l).toContainText("Approuvée");
  await ctx.close();
}

/** Attribue au second membre un rôle (libellé exact, ex. « Approbateur notes de frais ») s'il ne l'a pas. */
export async function assurerRoleApprobateur(browser: import("@playwright/test").Browser, baseURL: string | undefined, page: Page, role: string) {
  const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
  await pa.goto("/");
  const id = await pa.evaluate(() => {
    const k = Object.keys(localStorage).find((n) => /^sb-.*-auth-token$/.test(n));
    return k ? JSON.parse(localStorage.getItem(k)!)?.user?.id : undefined;
  });
  await ctx.close();
  await page.goto("/settings?tab=roles");
  await page.getByTestId("authz-tab-users").click();
  const rangee = page.getByTestId(`user-row-${id}`);
  await expect(rangee).toBeVisible();
  const detenu = rangee.getByRole("button", { name: new RegExp(`^Retirer ${role} à `) });
  if ((await detenu.count()) === 0) {
    const choix = rangee.getByRole("combobox");
    await choix.selectOption(await choix.locator("option", { hasText: new RegExp(`^${role}$`) }).getAttribute("value") ?? "");
    await expect(detenu).toHaveCount(1);
  }
}

/**
 * Une caisse ne devient jamais négative (V514) : elle est alimentée par la banque avant de payer en espèces.
 * L'écran propose la banque et la caisse par défaut ; renvoie le nom de la caisse alimentée.
 */
export async function alimenterCaisse(page: Page, montant = "500000"): Promise<string> {
  await page.goto("/treasury/transactions");
  await page.getByRole("button", { name: "Virement entre comptes" }).click();
  const d = page.getByRole("dialog");
  const caisse = d.getByLabel("Compte crédité");
  await expect(caisse).not.toHaveValue("");
  const nom = (await caisse.locator("option:checked").innerText()).trim();
  await d.getByLabel("Montant").fill(montant);
  await d.getByLabel("Référence").fill("Approvisionnement de la caisse");
  await d.getByRole("button", { name: "Enregistrer le virement" }).click();
  await expect(d).toBeHidden();
  return nom;
}
