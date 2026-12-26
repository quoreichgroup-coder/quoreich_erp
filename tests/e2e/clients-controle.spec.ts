import { test, expect, type Page } from "./fixtures/test";

// Grand livre + Clients (audit 54) : écran de contrôle des comptes clients, encours net, piste d'audit lue par lot client,
// en français et en anglais, sans débordement au téléphone.

const longClient = "Société burkinabè de distribution de matériels agricoles et d'équipements industriels";
const exposures = [
  { tenant_id: "t-1", customer_id: "c1", customer_name: longClient, credit_limit: 5_000_000, outstanding: 7_250_000, overdue: 7_250_000, dso: 48, risk_score: 95 },
  { tenant_id: "t-1", customer_id: "c2", customer_name: "Client à jour", credit_limit: 0, outstanding: 120_000, overdue: 0, dso: 3, risk_score: 15 },
  { tenant_id: "t-1", customer_id: "c3", customer_name: "Client créditeur", credit_limit: 0, outstanding: -750_000, overdue: 0, dso: 0, risk_score: 15 },
];
const audit = [
  { id: "a1", seq: 12, batch_id: "GLB-AR-20261221", action: "Posted", user_name: "Comptable E2E", details: "Facture FAC-2026-000987 comptabilisée", created_at: "2026-12-21T09:15:00Z" },
  { id: "a2", seq: 11, batch_id: "GLB-AR_C-20261221", action: "Posted", user_name: "Comptable E2E", details: "Avoir AV-2026-0001", created_at: "2026-12-21T09:10:00Z" },
];

async function seed(page: Page) {
  await page.route(/\/rest\/v1\/ar_credit_exposure_view/, (r) => r.fulfill({ json: exposures }));
  await page.route(/\/rest\/v1\/gl_audit_logs/, (r) => r.fulfill({ json: audit }));
}

test("piste d'audit : lue par lot client et affichée", async ({ page }) => {
  await seed(page);
  const requete = page.waitForRequest((r) => r.url().includes("/rest/v1/gl_audit_logs"));
  await page.goto("/receivables/control", { waitUntil: "networkidle" });
  await expect(page.getByRole("cell", { name: "Client créditeur" })).toBeVisible();
  await page.getByRole("tab", { name: "Piste d'audit" }).click();
  expect(decodeURIComponent((await requete).url())).toContain("batch_id=ilike.GLB-AR%");
  const table = page.getByRole("table", { name: "Piste d'audit des lots clients" });
  await expect(table.getByRole("cell", { name: "GLB-AR_C-20261221" })).toBeVisible();
  await expect(table.getByRole("cell", { name: "Facture FAC-2026-000987 comptabilisée" })).toBeVisible();
});

test("encours : un client créditeur n'entre pas dans la répartition par risque, âge moyen en jours", async ({ page }) => {
  await seed(page);
  await page.goto("/receivables/control", { waitUntil: "networkidle" });
  const table = page.getByRole("table", { name: "Encours et limites de crédit" });
  await expect(table.getByRole("columnheader", { name: "Âge moyen" })).toBeVisible();
  await expect(table.getByRole("cell", { name: "48 jours" })).toBeVisible();
  await expect(page.getByText("Les brouillons ne comptent pas.", { exact: false })).toBeVisible();
});

test("encours et balance âgée : l'écart des pièces datées après aujourd'hui est annoncé ; parts de risque lisibles", async ({ page }) => {
  await seed(page);
  // Encours 6 620 000 ; à ce jour 6 000 000 : une facture de 620 000 est datée de demain.
  await page.route("**/rest/v1/rpc/ar_aging_at*", (r) => r.fulfill({ json: [{ kind: "invoice", customer_id: "c1", outstanding: 6_000_000, days_overdue: 0 }] }));
  await page.goto("/receivables/control", { waitUntil: "networkidle" });
  await expect(page.locator("main")).toContainText(/dont 620\s000 de pièces datées après aujourd'hui/);
  await expect(page.locator(".recharts-legend-wrapper")).toContainText(/· 98 %/);
});

const contexteAnglais = { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr", user_language: "en", user_locale: "en-GB",
  tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] };
const donnees = [longClient, "Client à jour", "Client créditeur", "Comptable E2E", "Facture FAC-2026-000987 comptabilisée", "Avoir AV-2026-0001"];
const FRANCAIS = /[àâçéèêëîïôûù«»]|\b(le|la|les|des|du|une?|aucune?|compte|solde|montant|client|encours|période|clôturer)\b/i;
const CLE_BRUTE = /\breceivables[.:][a-z_.]+\b/;
const ONGLETS = ["Credit control", "Notifications", "Customer dunning", "Audit trail", "Period closing"];

for (const width of [1440, 390]) {
  test(`contrôle clients en anglais à ${width}px`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    await page.route(/\/rest\/v1\/rpc\/my_language_context/, (r) => r.fulfill({ json: contexteAnglais }));
    await page.route(/\/rest\/v1\/languages/, (r) => r.fulfill({ json: [{ code: "fr", label: "Français", direction: "ltr", default_locale: "fr-FR", is_source: true },
      { code: "en", label: "English", direction: "ltr", default_locale: "en-GB", is_source: false }] }));
    await page.route(/\/rest\/v1\/supported_locales/, (r) => r.fulfill({ json: [{ code: "fr-BF", language: "fr", label: "Français (Burkina Faso)" }, { code: "en-GB", language: "en", label: "English (United Kingdom)" }] }));
    const constats: string[] = [];
    page.on("pageerror", (e) => constats.push(`erreur ${e.message}`));
    await page.goto("/receivables/control", { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("lang", /^en/);
    for (const [i, nom] of ONGLETS.entries()) {
      await page.getByRole("main").getByRole("tab", { name: nom }).click();
      await page.waitForLoadState("networkidle");
      // Le contenu de l'onglet seulement : le menu et l'en-tête appartiennent à d'autres écrans.
      const textes = await page.getByRole("tabpanel").evaluate((panel) => {
        const vu = panel.innerText.split("\n");
        for (const el of panel.querySelectorAll("[aria-label],[title],[placeholder]")) for (const a of ["aria-label", "title", "placeholder"]) vu.push(el.getAttribute(a) ?? "");
        return [...new Set(vu.map((t) => t.trim()).filter(Boolean))];
      });
      for (const t of textes) {
        const reste = donnees.reduce((s, d) => s.split(d).join(" "), t);
        if (FRANCAIS.test(reste) || CLE_BRUTE.test(reste)) constats.push(`${nom} : ${t}`);
      }
      const deborde = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (deborde > 1) constats.push(`${nom} : débordement horizontal de ${deborde}px`);
      await page.screenshot({ path: info.outputPath(`onglet-${i}.png`), fullPage: true });
    }
    if (constats.length) console.log(`CONSTATS ${width}px\n${constats.join("\n")}`);
    expect(constats).toEqual([]);
  });
}
