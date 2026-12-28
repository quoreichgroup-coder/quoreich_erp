import { expect as attendre, type Browser, type Page } from "@playwright/test";

/* Mise en place d'une société neuve par les écrans, commune aux tutoriels. */
const expect = attendre.configure({ timeout: 15_000 });

/** Numéro enregistré par une société à 8 caractères (V531). */
export const num = (code: string) => code.padEnd(8, "0");

export const toast = (page: Page, texte: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: texte }).first();

/** Toute réponse ≥ 500 et toute erreur de page sont des incidents ; sur site, toute requête vers Supabase aussi. */
export function surveiller(page: Page, incidents: string[], nuage = false) {
  if (!nuage) page.on("request", (r) => { if (/supabase\.co\//.test(r.url())) incidents.push(`nuage : ${r.url()}`); });
  page.on("response", (r) => { if (r.status() >= 500) incidents.push(`${r.status()} ${r.request().method()} ${r.url()}`); });
  page.on("pageerror", (e) => incidents.push(`page : ${e.message}`));
}

export async function inscrire(browser: Browser, baseURL: string, compte: { email: string; nom: string; motDePasse: string; nuage?: boolean }, incidents: string[]) {
  const ctx = await browser.newContext({ baseURL, locale: "fr-FR", timezoneId: "Africa/Ouagadougou" });
  const page = await ctx.newPage();
  surveiller(page, incidents, compte.nuage);
  await page.goto("/login");
  if (!compte.nuage) {
    await page.getByRole("button", { name: "Créer un compte" }).click();
    await page.getByLabel(/Nom complet/).fill(compte.nom);
  }
  await page.getByPlaceholder("vous@entreprise.com").fill(compte.email);
  await page.getByLabel("Mot de passe", { exact: true }).fill(compte.motDePasse);
  await page.locator("button[type=submit]").click();
  // Sur site, l'inscription ouvre la session : le compte entre directement dans l'application (anomalie A2 corrigée).
  // Dans le nuage, le compte préparé (confirmé, sans société) se connecte.
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
  await expect(page.getByText("Chargement…")).toHaveCount(0, { timeout: 60_000 });
  return { ctx, page };
}

/** Écrans d'accueil : raison sociale, préférences, fin de configuration. */
export async function creerSociete(p: Page, societe: string) {
  await p.getByRole("button", { name: "Créer une entreprise", exact: true }).click();
  await p.getByLabel("Nom de l’entreprise *").fill(societe);
  await p.getByRole("checkbox", { name: /Je confirme être administrateur/ }).check();
  await p.getByRole("button", { name: "Créer et continuer" }).click();
  await expect(p.getByText("Étape 2 sur 4")).toBeVisible({ timeout: 60_000 });
  await p.getByLabel("Raison sociale *").fill(`${societe} SARL`);
  await p.getByLabel("Adresse *").fill("Avenue Kwame Nkrumah, Ouagadougou");
  await p.getByRole("button", { name: "Enregistrer et continuer" }).click();
  await expect(p.getByText("Étape 3 sur 4")).toBeVisible();
  // Préférences : XOF proposé ; langue, formats et fuseau choisis par l'administrateur.
  await p.getByRole("combobox", { name: "Langue par défaut *" }).click();
  await p.getByRole("option", { name: /^Français/ }).first().click();
  await p.getByRole("combobox", { name: "Formats régionaux *" }).click();
  await p.getByRole("option").first().click();
  await p.getByRole("combobox", { name: "Fuseau horaire *" }).fill("Africa/Ouagadougou");
  await p.getByRole("button", { name: "Enregistrer et continuer" }).click();
  await expect(p.getByText("Étape 4 sur 4")).toBeVisible();
  await p.getByRole("button", { name: "Terminer la configuration" }).click();
  await p.waitForURL((u) => !u.pathname.startsWith("/onboarding"), { timeout: 60_000 });
}

export async function activerModule(page: Page, libelle: string) {
  await page.goto("/admin/modules");
  const activer = page.getByRole("button", { name: `Activer ${libelle}`, exact: true });
  const desactiver = page.getByRole("button", { name: `Désactiver ${libelle}`, exact: true });
  await expect(activer.or(desactiver)).toBeEnabled();
  if (await desactiver.isVisible()) return;
  await activer.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Confirmer l’activation" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(desactiver).toBeVisible();
}
