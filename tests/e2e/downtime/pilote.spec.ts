import { test, expect as attendre, type Browser, type BrowserContext, type Page } from "@playwright/test";

const expect = attendre.configure({ timeout: 15_000 });

/*
 * PILOTE DOWNTIME en session réelle : front → API Java → PostgreSQL local, aucune requête vers Supabase.
 * Chaque exécution crée ses comptes et sa société. Données synthétiques SYN- uniquement, aucun indicateur officiel.
 * Lancement : voir le projet « downtime-pilote » de playwright.sur-site.config.ts.
 */
const RUN = process.env.DOWNTIME_RUN ?? new Date().toISOString().replace(/\D/g, "").slice(2, 14);
const SOCIETE = `Pilote Downtime ${RUN}`;
const MOT_DE_PASSE = `Pilote-${RUN}-Downtime!`;
type Compte = { ctx: BrowserContext; page: Page };
let admin: Compte;
let compta: Compte;
const incidents: string[] = [];
const refus: string[] = [];

test.describe.configure({ mode: "serial" });
test.setTimeout(5 * 60_000);
test.afterAll(async () => { await admin?.ctx.close(); await compta?.ctx.close(); });
test.afterEach(() => { expect(incidents).toEqual([]); });

async function inscrire(browser: Browser, baseURL: string, role: string, nom: string): Promise<Compte> {
  const ctx = await browser.newContext({ baseURL, locale: "fr-FR", timezoneId: "Africa/Ouagadougou" });
  const page = await ctx.newPage();
  page.on("request", (r) => { if (/supabase\.co\//.test(r.url())) incidents.push(`nuage : ${r.url()}`); });
  page.on("pageerror", (e) => incidents.push(`page : ${e.message}`));
  page.on("response", async (r) => {
    if (r.status() >= 500) incidents.push(`${r.status()} ${r.request().method()} ${r.url()}`);
    else if (r.status() >= 400 && r.url().includes("/downtime")) refus.push(`${r.status()} ${await r.text().catch(() => "")}`);
  });
  await page.goto("/login");
  await page.getByRole("button", { name: "Créer un compte" }).click();
  await page.getByLabel(/Nom complet/).fill(nom);
  await page.getByPlaceholder("vous@entreprise.com").fill(`${role}-${RUN}@quoreich-downtime.invalid`);
  await page.getByLabel("Mot de passe", { exact: true }).fill(MOT_DE_PASSE);
  await page.locator("button[type=submit]").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
  await expect(page).toHaveURL(/\/onboarding/);
  return { ctx, page };
}

/** Instant local (Ouagadougou = UTC) décalé, au format d'un champ date-heure. */
const local = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString().slice(0, 16);
const hier = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

async function declarer(p: Page, point: string, debut: string, options: { planifie?: boolean; note?: string } = {}) {
  await p.getByLabel("Point", { exact: true }).selectOption(point);
  await p.getByLabel("État", { exact: true }).selectOption("STOPPED");
  await p.getByLabel("Début", { exact: true }).fill(debut);
  await p.getByLabel("Arrêt planifié").setChecked(options.planifie ?? false);
  await p.getByLabel("Observation", { exact: true }).fill(options.note ?? "");
  await p.getByRole("button", { name: "Déclarer l'événement" }).click();
}
const evenement = (p: Page, point: string) =>
  p.getByRole("table", { name: "Registre des événements" }).locator("tbody tr").filter({ hasText: point });
const indicateur = (p: Page, titre: string) =>
  p.getByText(titre, { exact: true }).locator("xpath=ancestor::*[.//strong][1]").locator("strong");

test("1. l'administrateur crée la société, active Downtime et initialise le pilote", async ({ browser }, info) => {
  admin = await inscrire(browser, info.project.use.baseURL!, "admin", "Awa Administratrice");
  const p = admin.page;
  await p.getByRole("button", { name: "Créer une entreprise", exact: true }).click();
  await p.getByLabel("Nom de l’entreprise *").fill(SOCIETE);
  await p.getByRole("checkbox", { name: /Je confirme être administrateur/ }).check();
  await p.getByRole("button", { name: "Créer et continuer" }).click();
  await expect(p.getByText("Étape 2 sur 4")).toBeVisible({ timeout: 60_000 });
  await p.getByLabel("Raison sociale *").fill(`${SOCIETE} SARL`);
  await p.getByLabel("Adresse *").fill("Avenue Kwame Nkrumah, Ouagadougou");
  await p.getByRole("button", { name: "Enregistrer et continuer" }).click();
  await expect(p.getByText("Étape 3 sur 4")).toBeVisible();
  await p.getByRole("combobox", { name: "Langue par défaut *" }).click();
  await p.getByRole("option", { name: /^Français/ }).first().click();
  await p.getByRole("combobox", { name: "Formats régionaux *" }).click();
  await p.getByRole("option").first().click();
  await p.getByRole("combobox", { name: "Fuseau horaire *" }).fill("Africa/Ouagadougou");
  await p.getByRole("button", { name: "Enregistrer et continuer" }).click();
  await p.getByRole("button", { name: "Terminer la configuration" }).click();
  await p.waitForURL((u) => !u.pathname.startsWith("/onboarding"), { timeout: 60_000 });

  await p.goto("/admin/modules");
  await p.getByRole("button", { name: "Activer Downtime", exact: true }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Confirmer l’activation" }).click();
  await expect(p.getByRole("button", { name: "Désactiver Downtime", exact: true })).toBeVisible();

  await p.goto("/downtime");
  await p.getByRole("button", { name: "Initialiser les points synthétiques" }).click();
  await expect(p.getByText("SYN-P1 · Point de concassage")).toBeVisible();
  await expect(indicateur(p, "Points à l'état inconnu")).toHaveText("4");
  await expect(p.getByText(/Disponibilité opérationnelle: Non calculable/)).toBeVisible();
  expect(refus).toEqual([]);
});

test("2. un arrêt est déclaré, contrôlé et clos à l'heure réelle de reprise", async () => {
  const p = admin.page;
  await p.goto("/downtime/transactions");
  await declarer(p, "SYN-P1", local(120));
  await expect(p.getByRole("alert")).toContainText("ne peut pas être dans le futur");

  await declarer(p, "SYN-P1", `${hier}T17:00`, { note: "Bourrage synthétique" });
  await expect(evenement(p, "SYN-P1")).toContainText("Ouvert");
  await declarer(p, "SYN-P1", `${hier}T17:30`);
  await expect(p.getByRole("alert")).toContainText("est encore ouvert sur ce point");

  await evenement(p, "SYN-P1").getByRole("button", { name: "Confirmer la reprise" }).click();
  const d = p.getByRole("dialog");
  await d.getByLabel("Heure de reprise").fill(`${hier}T16:00`);
  await d.getByRole("button", { name: "Confirmer la reprise" }).click();
  await expect(d.getByRole("alert")).toContainText("précède le début de l’arrêt");
  await d.getByLabel("Heure de reprise").fill(`${hier}T19:00`);
  await d.getByRole("button", { name: "Confirmer la reprise" }).click();
  await expect(d).toHaveCount(0);
  await expect(evenement(p, "SYN-P1")).toContainText("Clos");

  await declarer(p, "SYN-P1", `${hier}T18:30`);
  await expect(p.getByRole("alert")).toContainText("déjà clos sur ce point");
  await declarer(p, "SYN-P2A", local(-10), { planifie: true });
  await expect(evenement(p, "SYN-P2A")).toContainText("Ouvert");
  expect(refus).toHaveLength(4);
  expect(refus.every((r) => r.startsWith("422"))).toBe(true);
});

test("3. le quart répartit l'arrêt et les compteurs concordent", async () => {
  const p = admin.page;
  await p.goto("/downtime/shifts");
  await p.getByLabel("Date du quart").fill(hier);
  for (const quart of ["Q1", "Q2"]) {
    await p.getByLabel("Quart", { exact: true }).selectOption(quart);
    await expect(p.getByText(/Minutes d’arrêt sur ce quart: 60$/)).toBeVisible();
    await expect(p.getByRole("table", { name: "Journal de relève" })).toContainText(quart === "Q1" ? "continue après" : "commencé avant");
  }
  await p.goto("/downtime/reporting");
  await expect(indicateur(p, "Minutes d'arrêt clos")).toHaveText("120");
  await expect(indicateur(p, "Événements ouverts")).toHaveText("1");
  await expect(indicateur(p, "Événements planifiés")).toHaveText("1");
});

test("4. une observation ne contredit pas un arrêt ouvert", async () => {
  const p = admin.page;
  const avant = refus.length;
  await p.goto("/downtime/control");
  await p.getByLabel("Point", { exact: true }).selectOption("SYN-P2A");
  await p.getByLabel("État", { exact: true }).selectOption("RUNNING");
  await p.getByRole("button", { name: "Enregistrer l'observation" }).click();
  await expect(p.getByRole("alert")).toContainText("Confirmer d’abord la reprise");
  await p.getByLabel("Point", { exact: true }).selectOption("SYN-P3");
  await p.getByLabel("Observation", { exact: true }).fill("Tour de contrôle synthétique");
  await p.getByRole("button", { name: "Enregistrer l'observation" }).click();
  await expect(p.getByText("Tour de contrôle synthétique")).toBeVisible();
  expect(refus.length - avant).toBe(1);
});

const ENTETES = ["source_system", "source_event_id", "source_revision", "company_ref", "site_ref", "point_ref", "event_state",
  "event_start_local", "event_end_local", "timezone_iana", "utc_offset_start", "utc_offset_end", "recorded_at_utc", "source_quality"];
const lot = (...lignes: string[][]) => ({ name: "lot.csv", mimeType: "text/csv",
  buffer: Buffer.from([ENTETES, ...lignes].map((l) => l.join(",")).join("\r\n"), "utf-8") });
const ligneCsv = (id: string, debut: string, fin: string) => ["SYNTHETIC_SOURCE", id, "1", "SYN-COMPANY-01", "SYN-SITE-01", "SYN-POINT-01", "STOPPED",
  debut, fin, "Africa/Ouagadougou", "+00:00", "+00:00", "2026-01-15T23:00:00Z", "SYNTHETIC_VERIFIED"];

test("5. un lot conforme attend la revue, un lot fautif est bloqué", async () => {
  const p = admin.page;
  await p.goto("/downtime/import");
  const enregistrer = p.getByRole("button", { name: "Enregistrer le lot pour revue" });
  await p.locator("#downtime-csv").setInputFiles(lot(ligneCsv("SYN-1", "2026-01-15T10:00:00", "2026-01-15T09:00:00")));
  await expect(p.getByText("Fin antérieure au début.")).toBeVisible();
  await expect(enregistrer).toBeDisabled();

  await p.locator("#downtime-csv").setInputFiles(lot(
    ligneCsv(`SYN-${RUN}-1`, "2026-01-15T08:00:00", "2026-01-15T09:00:00"), ligneCsv(`SYN-${RUN}-2`, "2026-01-15T10:00:00", "2026-01-15T11:00:00")));
  await enregistrer.click();
  await expect(p.getByText(/Lot en attente de revue/)).toBeVisible();
  // Le lot attend la revue : il ne crée aucun événement.
  await p.goto("/downtime/reporting");
  await expect(indicateur(p, "Minutes d'arrêt clos")).toHaveText("120");
});

test("6. un membre sans droit Downtime ne lit rien et n'agit pas", async ({ browser }, info) => {
  const p = admin.page;
  await p.goto("/settings?tab=roles");
  await p.getByTestId("authz-tab-invitations").click();
  const roles = p.getByTestId("invitation-role");
  await roles.selectOption(await roles.locator("option", { hasText: /^Comptable$/ }).getAttribute("value") ?? "");
  await p.getByTestId("invitation-note").fill("Comptable sans droit Downtime");
  await p.getByTestId("invitation-create").click();
  const code = (await p.getByTestId("invitation-last-code").locator("code").innerText()).trim();
  compta = await inscrire(browser, info.project.use.baseURL!, "compta", "Issa Comptable");
  const c = compta.page;
  await c.getByRole("button", { name: "Rejoindre une entreprise", exact: true }).click();
  await c.getByLabel(/Code d.invitation/).fill(code);
  await c.getByRole("button", { name: /Rejoindre/ }).last().click();
  await c.waitForURL((u) => !u.pathname.startsWith("/onboarding"), { timeout: 60_000 });
  await c.goto("/downtime/transactions");
  await expect(c.getByRole("alert")).toContainText("Accès refusé");
  await expect(c.getByText("SYN-P1")).toHaveCount(0);
  await expect(c.getByRole("button", { name: "Déclarer l'événement" })).toHaveCount(0);

  // La protection ne tient pas à l'écran : le même compte est refusé par l'API, l'administrateur est servi.
  const lire = (page: Page) => page.evaluate(async (api) => {
    const cle = Object.keys(localStorage).find((k) => k.endsWith("-auth-token"))!;
    const jeton = JSON.parse(localStorage.getItem(cle)!).access_token as string;
    const headers = { Authorization: `Bearer ${jeton}`, "Content-Type": "application/json" };
    const moi = await (await fetch(`${api}/api/v1/me`, { headers })).json();
    const societe = moi.tenant_id as string;
    const r = await fetch(`${api}/api/v1/downtime/pilot/snapshot`, { method: "POST", headers, body: JSON.stringify({ expected_tenant: societe }) });
    return { societe, statut: r.status };
  }, process.env.E2E_API_URL!);
  const servi = await lire(p);
  expect(servi).toEqual({ societe: expect.stringMatching(/^[0-9a-f-]{36}$/), statut: 200 });
  expect(await lire(c)).toEqual({ societe: servi.societe, statut: 403 });
});

test("7. au téléphone, l'arrêt ouvert se clôt sans débordement", async () => {
  const info = test.info();
  const p = admin.page;
  await p.setViewportSize({ width: 360, height: 780 });
  await p.goto("/downtime/transactions");
  await p.getByRole("button", { name: "Confirmer la reprise" }).click();
  const d = p.getByRole("dialog");
  await expect(d.getByLabel("Heure de reprise")).toBeInViewport();
  await info.attach("téléphone", { body: await p.screenshot(), contentType: "image/png" });
  expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await d.getByRole("button", { name: "Confirmer la reprise" }).click();
  await expect(d).toHaveCount(0);
  await p.goto("/downtime");
  await expect(indicateur(p, "Événements ouverts")).toHaveText("0");
});
