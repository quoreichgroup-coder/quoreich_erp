import { expect as attendre, test, type BrowserContext, type Page } from "@playwright/test";
import { activerModule, creerSociete, inscrire, toast } from "./societe";

/*
 * RECETTE DE SMART NOTES (AT01 à AT24 du dossier), sur site : front → API Java → PostgreSQL, aucune donnée simulée.
 * Chaque exécution crée trois comptes et deux sociétés neuves par les écrans. AT25 (non-régression) = intégration continue.
 *
 *   E2E_TUTORIEL=1 E2E_SUR_SITE_PORT=8183 E2E_API_URL=http://localhost:8190 \
 *     npx playwright test smart-notes -c playwright.sur-site.config.ts --project tutoriel-grand-livre
 */
const expect = attendre.configure({ timeout: 15_000 });
const RUN = new Date().toISOString().replace(/\D/g, "").slice(2, 14);
const API = process.env.E2E_API_URL!;
const compte = (qui: string, nom: string) => ({ email: `notes-${qui}-${RUN}@quoreich-tutoriel.invalid`, nom, motDePasse: `Notes-${RUN}-Recette!` });
const MODULES = { GL: "Grand livre", Maintenance: "Maintenance (en développement)", Procurement: "Approvisionnement", Inventory: "Gestion des stocks" };

test.describe.configure({ mode: "serial" });
test.setTimeout(8 * 60_000);

type Session = { ctx: BrowserContext; page: Page; jeton?: string };
let awa: Session, issa: Session, autre: Session;
const incidents: string[] = [];
const sorties = new Set<string>(); // adresses hors du poste (AT24)
const contenus: string[] = []; // adresses et stockage : aucun contenu de note (confidentialité)

function observer(s: Session) {
  s.page.on("request", (r) => {
    const u = new URL(r.url());
    if (/^https?:$/.test(u.protocol) && !["localhost", "127.0.0.1"].includes(u.hostname)) sorties.add(u.hostname);
    if (r.url().startsWith(API)) { contenus.push(decodeURIComponent(r.url())); s.jeton = r.headers().authorization ?? s.jeton; }
  });
}
const panneau = (page: Page) => page.getByTestId("smart-notes-panel");
const etat = (page: Page) => panneau(page).getByTestId("note-save-state");
async function ouvrirNotes(page: Page, adresse = "/journal") {
  await page.goto(adresse);
  await page.locator("#smart-notes-launcher").click();
  await expect(panneau(page)).toBeVisible();
}
async function ecrire(page: Page, titre: string, texte: string) {
  await panneau(page).getByRole("button", { name: "Nouvelle", exact: true }).click();
  await panneau(page).getByLabel("Titre").fill(titre);
  await panneau(page).getByLabel("Votre note").fill(texte);
  await expect(etat(page)).toHaveText("Enregistré");
}
const retour = (page: Page) => panneau(page).getByRole("button", { name: "Retour à la liste" }).click();

test.afterAll(async () => { for (const s of [awa, issa, autre]) await s?.ctx.close(); });

test("préparation : société, modules et second administrateur", async ({ browser }, info) => {
  const base = info.project.use.baseURL!;
  awa = await inscrire(browser, base, compte("awa", "Awa Administratrice"), incidents);
  await creerSociete(awa.page, `Recette Notes ${RUN}`);
  for (const nom of Object.values(MODULES)) await activerModule(awa.page, nom);
  await awa.page.goto("/settings?tab=roles");
  await awa.page.getByTestId("authz-tab-invitations").click();
  const roles = awa.page.getByTestId("invitation-role");
  await roles.selectOption(await roles.locator("option", { hasText: /^Administrateur$/ }).getAttribute("value") ?? "");
  await awa.page.getByTestId("invitation-note").fill("Second administrateur");
  await awa.page.getByTestId("invitation-create").click();
  const code = (await awa.page.getByTestId("invitation-last-code").locator("code").innerText()).trim();
  issa = await inscrire(browser, base, compte("issa", "Issa Administrateur"), incidents);
  await issa.page.getByRole("button", { name: "Rejoindre une entreprise", exact: true }).click();
  await issa.page.getByLabel(/Code d.invitation/).fill(code);
  await issa.page.getByRole("button", { name: /Rejoindre/ }).last().click();
  await issa.page.waitForURL((u) => !u.pathname.startsWith("/onboarding"), { timeout: 60_000 });
  observer(awa); observer(issa);
});

test("activation : éteinte au départ, décidée par une autre personne", async () => {
  const info = test.info();
  const a = awa.page, i = issa.page;
  await a.goto("/journal");
  await expect(a.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(a.locator("#smart-notes-launcher")).toHaveCount(0);
  await a.goto("/settings?tab=capabilities");
  for (const m of Object.keys(MODULES)) {
    const ligne = a.getByTestId(`capability-${m}`);
    await ligne.getByRole("button", { name: /^Demander/ }).click();
    await a.getByRole("dialog").getByLabel("Motif *").fill("Recette");
    await a.getByRole("dialog").getByRole("button", { name: "Demander", exact: true }).click();
    await expect(ligne).toContainText("Une autre personne doit décider.");
    await expect(ligne.getByRole("button", { name: /^Approuver/ })).toHaveCount(0);
  }
  await i.goto("/settings?tab=capabilities");
  for (const m of Object.keys(MODULES)) {
    const ligne = i.getByTestId(`capability-${m}`);
    await ligne.getByRole("button", { name: /^Approuver/ }).click();
    await i.getByRole("dialog").getByRole("button", { name: "Approuver", exact: true }).click();
    await ligne.getByRole("button", { name: /^Mettre en service/ }).click();
    await expect(ligne).toContainText("En service");
  }
  await info.attach("activation", { body: await i.screenshot({ fullPage: true }), contentType: "image/png" });
});

test("AT01 à AT08 : notes", async () => {
  const info = test.info();
  const p = awa.page, n = panneau(p);
  await ouvrirNotes(p);
  await test.step("AT01 créer plusieurs notes", async () => {
    await ecrire(p, "Banque", "Relancer le relevé"); await retour(p);
    await ecrire(p, "Inventaire", "Compter l'allée 3"); await retour(p);
    await expect(n.getByText("2 notes")).toBeVisible();
  });
  await test.step("AT07 liste de contrôle", async () => {
    await n.getByText("Banque").click();
    await n.getByRole("button", { name: "Ajouter une ligne à cocher" }).click();
    await n.getByLabel("Texte de la ligne 1").fill("Appeler");
    await n.getByLabel("Ligne 1 faite").check();
    await expect(etat(p)).toHaveText("Enregistré");
  });
  await test.step("AT02 modifier, AT08 annuler", async () => {
    const texte = n.getByLabel("Votre note");
    await texte.fill("Relancer le relevé de décembre");
    await expect(etat(p)).toHaveText("Enregistré");
    await n.getByRole("button", { name: "Annuler la modification" }).click();
    await expect(texte).toHaveValue("Relancer le relevé");
    await n.getByRole("button", { name: "Rétablir la modification" }).click();
    await expect(texte).toHaveValue("Relancer le relevé de décembre");
    await expect(etat(p)).toHaveText("Enregistré");
  });
  await test.step("AT06 épingler : en tête", async () => {
    await retour(p);
    await n.getByText("Inventaire").click();
    await n.getByLabel("Votre note").fill("Compter l'allée 4"); // la plus récente, donc première
    await expect(etat(p)).toHaveText("Enregistré");
    await retour(p);
    await expect(n.getByRole("listitem").first()).toContainText("Inventaire");
    await n.getByText("Banque").click();
    await n.getByRole("button", { name: "Épingler", exact: true }).click();
    await expect(etat(p)).toHaveText("Enregistré");
    await retour(p);
    await n.getByText("Inventaire").click();
    await n.getByLabel("Votre note").fill("Compter l'allée 5");
    await expect(etat(p)).toHaveText("Enregistré");
    await retour(p);
    await expect(n.getByRole("listitem").first()).toContainText("Banque");
  });
  await test.step("AT05 rechercher", async () => {
    await n.getByLabel("Rechercher dans mes notes").fill("allée 5");
    await expect(n.getByText("1 note", { exact: true })).toBeVisible();
    await expect(n.getByRole("listitem")).toContainText("Inventaire");
  });
  await test.step("AT04 actualiser, AT03 changer de module", async () => {
    await p.reload();
    if (!(await n.isVisible())) await p.locator("#smart-notes-launcher").click();
    await n.getByText("Banque").click();
    await expect(n.getByLabel("Votre note")).toHaveValue("Relancer le relevé de décembre");
    await expect(n.getByLabel("Ligne 1 faite")).toBeChecked();
    await ouvrirNotes(p, "/inventory");
    await expect(n.getByText("Banque")).toBeVisible();
  });
  await info.attach("notes", { body: await p.screenshot(), contentType: "image/png" });
});

test("AT09 à AT14 et AT23 : calculatrice", async () => {
  const info = test.info();
  const p = awa.page, n = panneau(p);
  await ouvrirNotes(p);
  await n.getByRole("tab", { name: "Calculatrice" }).click();
  const resultat = n.getByTestId("calculator-result");
  const calculer = async (texte: string) => { await n.getByLabel("Calcul", { exact: true }).fill(texte); await n.getByRole("button", { name: "Calculer", exact: true }).click(); };
  await test.step("AT09 12 × 14 500", async () => { await calculer("12 × 14 500"); await expect(resultat).toContainText(/= 174\s000/); });
  await test.step("AT10 18 % de 174 000", async () => { await calculer("174 000 × 18 %"); await expect(resultat).toContainText(/= 31\s320/); });
  await test.step("AT11 TTC", async () => { await calculer("174 000 + 31 320"); await expect(resultat).toContainText(/= 205\s320/); });
  await test.step("AT12 division par zéro", async () => { await calculer("5/0"); await expect(n.getByText("Division par zéro impossible.")).toBeVisible(); });
  await test.step("AT13 expression malveillante", async () => {
    await calculer("alert(document.cookie)"); await expect(n.getByText("Ce calcul n'est pas lisible.")).toBeVisible();
    await expect(resultat).not.toContainText("=");
  });
  await test.step("AT14 reprendre un calcul", async () => {
    await n.getByRole("button", { name: /^Reprendre 12/ }).click();
    await n.getByRole("button", { name: "Calculer", exact: true }).click();
    await expect(resultat).toContainText(/= 174\s000/);
  });
  await info.attach("calculatrice", { body: await p.screenshot(), contentType: "image/png" });
  await test.step("AT23 de 22 h à 6 h le lendemain", async () => {
    await n.getByRole("button", { name: "Temps", exact: true }).click();
    await n.getByLabel("Début").fill("22:00");
    await n.getByLabel("Fin", { exact: true }).fill("06:00");
    await n.getByLabel("La fin est le lendemain").check();
    await n.getByRole("button", { name: "Calculer", exact: true }).click();
    await expect(resultat).toContainText("8 h");
  });
});

test("AT15 et AT16 : insertion dans une écriture, sans rien enregistrer", async () => {
  const info = test.info();
  const p = awa.page;
  await p.goto("/journal?new=1");
  const debit = p.getByRole("spinbutton", { name: "Débit", includeHidden: true }).first();
  const bulle = p.getByTestId("insert-result");
  await p.getByRole("button", { name: "Calculer pour le champ « Débit, ligne 1 »" }).click();
  await bulle.getByRole("list").getByRole("button", { name: /205/ }).click();
  await expect(debit).toHaveValue("");
  await bulle.getByRole("button", { name: "Insérer dans le champ" }).click();
  await expect(debit).toHaveValue("205320");
  await info.attach("insertion", { body: await p.screenshot(), contentType: "image/png" });
  // AT16 : la fonction est éteinte par l'autre personne pendant que l'écran reste ouvert.
  await p.getByRole("button", { name: "Calculer pour le champ « Crédit, ligne 2 »" }).click();
  await bulle.getByRole("list").getByRole("button", { name: /205/ }).click();
  const ligne = issa.page.getByTestId("capability-GL");
  await issa.page.goto("/settings?tab=capabilities");
  await ligne.getByRole("button", { name: /^Éteindre/ }).click();
  await issa.page.getByRole("dialog").getByLabel("Motif *").fill("Essai de refus");
  await issa.page.getByRole("dialog").getByRole("button", { name: "Éteindre", exact: true }).click();
  await expect(ligne).toContainText("Éteinte");
  const inserer = bulle.getByRole("button", { name: "Insérer dans le champ" });
  if (await inserer.isVisible()) await inserer.click();
  await expect(p.getByRole("button", { name: /^Calculer pour le champ/ })).toHaveCount(0);
  await expect(p.getByRole("spinbutton", { name: "Crédit", includeHidden: true }).nth(1)).toHaveValue("");
  await expect(debit).toHaveValue("205320"); // la saisie en cours n'est pas perdue
  const liste = await p.request.get(`${API}/api/v1/gl/journal-entries`, { headers: { authorization: awa.jeton! } });
  expect(liste.ok(), `${liste.status()} ${liste.url()}`).toBe(true);
  expect(await liste.text()).not.toContain("205320");
});

test("AT17 et AT18 : autre personne, autre société", async ({ browser }, info) => {
  const i = issa.page;
  await ouvrirNotes(i, "/inventory");
  await expect(panneau(i).getByText("Aucune note pour l'instant.")).toBeVisible();
  await expect(panneau(i).getByText("Banque")).toHaveCount(0);
  autre = await inscrire(browser, info.project.use.baseURL!, compte("autre", "Fanta Voisine"), incidents);
  observer(autre);
  await creerSociete(autre.page, `Recette Voisine ${RUN}`);
  await activerModule(autre.page, MODULES.Inventory);
  await autre.page.goto("/inventory");
  await expect(autre.page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(autre.page.locator("#smart-notes-launcher")).toHaveCount(0);
  const refus = await autre.page.request.post(`${API}/api/v1/notes/search?module=Inventory`, { headers: { authorization: autre.jeton! }, data: { search: "" } });
  expect(refus.status()).toBe(403);
});

test("AT19 à AT22 : thème sombre, anglais, téléphone, panneau réduit", async () => {
  const info = test.info();
  const p = awa.page, n = panneau(p);
  await ouvrirNotes(p, "/inventory");
  await n.getByText("Banque").click();
  await test.step("AT22 réduire et rouvrir", async () => {
    await n.getByLabel("Titre").fill("Banque BCB");
    await n.getByRole("button", { name: "Réduire" }).click();
    await expect(n.getByLabel("Titre")).toBeHidden();
    await n.getByRole("button", { name: "Déplier" }).click();
    await expect(n.getByLabel("Titre")).toHaveValue("Banque BCB");
    await expect(etat(p)).toHaveText("Enregistré");
  });
  await test.step("AT21 téléphone", async () => {
    await p.setViewportSize({ width: 320, height: 640 });
    expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await info.attach("telephone", { body: await p.screenshot(), contentType: "image/png" });
    await p.setViewportSize({ width: 1280, height: 720 });
  });
  await test.step("AT19 thème sombre", async () => {
    const clair = await n.evaluate((e) => getComputedStyle(e).backgroundColor);
    await p.evaluate(() => document.documentElement.classList.add("dark"));
    expect(await n.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(clair);
    await info.attach("sombre", { body: await p.screenshot(), contentType: "image/png" });
  });
  await test.step("AT20 anglais", async () => {
    await p.goto("/inventory");
    await p.getByTestId("language-en").first().click();
    await p.locator("#smart-notes-launcher").click();
    await expect(n.getByRole("heading", { name: "My notes" })).toBeVisible();
    await expect(n.getByText("Visibles par vous seul")).toHaveCount(0);
    await info.attach("anglais", { body: await p.screenshot(), contentType: "image/png" });
  });
});

test("AT24 et confidentialité : rien ne sort du poste, aucun contenu dans les adresses ni le navigateur", async () => {
  expect([...sorties]).toEqual([]);
  expect(contenus.filter((u) => /Banque|allée|relevé|14500|205320/i.test(u))).toEqual([]);
  const stocke = await awa.page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(stocke).not.toMatch(/Banque BCB|allée|relevé de décembre|205320/);
  expect(incidents).toEqual([]);
  expect(await toast(awa.page, /erreur/i).count()).toBe(0);
});
