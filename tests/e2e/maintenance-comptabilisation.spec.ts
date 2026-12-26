import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Paramètres de la Maintenance → Comptabilisation (V479, audit 65 D5) : comptes par rôles facultatifs, un seul écran de saisie.
// Les règles (nature, miroir avec les réglages) sont prouvées par GrandLivreMaintenanceIT ; ce parcours prouve l'écran.

const ROLES = [
  { code: "MAINTENANCE_ABSORPTION", label: "x", module: "MNT", description: "x", optional: true },
  { code: "MAINTENANCE_LABOUR", label: "x", module: "MNT", description: "x", optional: true },
  { code: "MAINTENANCE_PARTS", label: "x", module: "MNT", description: "x", optional: true },
  { code: "SALES_REVENUE", label: "x", module: "AR", description: "x", optional: false },
];
const ACCOUNTS = [
  { id: "g-6242", code: "6242", name: "Entretien, main-d'œuvre", account_type: "expense", is_active: true },
  { id: "g-6243", code: "6243", name: "Entretien, pièces", account_type: "expense", is_active: true },
];

for (const width of [1440, 390]) {
  test(`comptes de la Maintenance à ${width} px`, async ({ page, context }) => {
    const written: { method: string; body: unknown; url: string }[] = [];
    let parts: string | null = "g-6243";
    const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    await seedMaintenance(page);
    await context.route(/\/rest\/v1\/posting_roles/, (r) => r.fulfill(json(ROLES)));
    await context.route(/\/rest\/v1\/gl_accounts/, (r) => r.fulfill(json(ACCOUNTS)));
    await context.route(/\/rest\/v1\/rpc\/is_tenant_admin/, (r) => r.fulfill(json(true)));
    await context.route(/\/rest\/v1\/tenant_posting_accounts/, (r) => {
      const method = r.request().method();
      if (method === "GET") return r.fulfill(json(parts ? [{ role_code: "MAINTENANCE_PARTS", gl_account_id: parts }] : []));
      written.push({ method, body: r.request().postDataJSON(), url: r.request().url() });
      if (method === "DELETE") parts = null;
      return r.fulfill(json([{ role_code: "MAINTENANCE_PARTS" }]));
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/maintenance/settings?tab=posting");

    const section = page.getByTestId("eam-settings-posting-section");
    // Seuls les rôles de la Maintenance ; sans compte, un rôle facultatif n'est pas « manquant ».
    await expect(section.getByTestId("posting-role-MAINTENANCE_LABOUR")).toContainText("Facultatif");
    await expect(section.getByTestId("posting-role-MAINTENANCE_PARTS")).toContainText("Prêt");
    await expect(section.getByTestId("posting-role-SALES_REVENUE")).toHaveCount(0);
    await expect(section.getByTestId("posting-accounts-complete")).toBeVisible();

    await section.getByLabel("Compte pour Main-d'œuvre de maintenance").selectOption("g-6242");
    await expect.poll(() => written.length).toBe(1);
    expect(written[0].body).toMatchObject({ role_code: "MAINTENANCE_LABOUR", gl_account_id: "g-6242" });

    // Vider le compte des pièces : retour à la variation de stock.
    await section.getByLabel("Compte pour Pièces consommées par la maintenance").selectOption("");
    await expect.poll(() => written.at(-1)?.method).toBe("DELETE");
    expect(written.at(-1)?.url).toContain("role_code=eq.MAINTENANCE_PARTS");
    await expect(section.getByTestId("posting-role-MAINTENANCE_PARTS")).toContainText("Facultatif");

    // La liste reste lisible au téléphone : elle ne se réduit pas à la largeur d'une flèche.
    const boite = await section.getByLabel("Compte pour Main-d'œuvre de maintenance").boundingBox();
    expect(boite!.width).toBeGreaterThan(200);

    await page.getByRole("tab", { name: "Exécution et préventif" }).click();
    // La carte du préventif montre les comptes sans les saisir ; activer la main-d'œuvre sans comptes est bloqué et expliqué.
    await expect(page.getByTestId("eam-settings-accounts")).toContainText("Variation de stock");
    await page.locator("#eam-settings-post").click();
    await expect(page.getByText("Choisissez d'abord les deux comptes de main-d'œuvre")).toBeVisible();
    await expect(page.getByRole("button", { name: "Enregistrer le préventif et la comptabilisation" })).toBeDisabled();

    // « Modifier les comptes » ouvre l'onglet des comptes, et la saisie commencée n'est pas perdue.
    await page.getByRole("button", { name: "Modifier les comptes" }).click();
    await expect(section).toBeVisible();
    await page.getByRole("tab", { name: "Exécution et préventif" }).click();
    await expect(page.locator("#eam-settings-post")).toBeChecked();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}
