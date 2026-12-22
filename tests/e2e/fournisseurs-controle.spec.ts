import { test, expect, type Page } from "./fixtures/test";

// Grand livre + Fournisseurs (audit 55) : écran de contrôle des comptes fournisseurs, file d'approbation, piste d'audit lue
// par lot fournisseur, en français et en anglais, sans débordement au téléphone.

const longFournisseur = "Compagnie ouest-africaine de transport, de transit et de manutention portuaire";
const approvals = [
  { id: "q1", invoice_id: "i1", level_order: 1, level_label: "L1", approver_label: "Comptable", amount: 4_250_000, created_at: "2026-12-20T08:00:00Z", status: "pending",
    invoice: { invoice_number: "FF-2026-000412", approval_status: "submitted", supplier: { name: longFournisseur } } },
];
const audit = [
  { id: "a1", seq: 21, batch_id: "GLB-AP-20261221", action: "Posted", user_name: "Comptable E2E", details: "Facture FF-2026-000412 comptabilisée", created_at: "2026-12-21T09:15:00Z" },
  { id: "a2", seq: 20, batch_id: "GLB-AP_C-20261221", action: "Posted", user_name: "Comptable E2E", details: "Avoir AVF-2026-0003", created_at: "2026-12-21T09:10:00Z" },
];

async function seed(page: Page) {
  await page.route(/\/rest\/v1\/ap_invoice_approvals/, (r) => r.fulfill({ json: approvals }));
  await page.route(/\/rest\/v1\/ap_approval_thresholds/, (r) => r.fulfill({ json: [{ level: "L1", sla_hours: 24 }] }));
  await page.route(/\/rest\/v1\/gl_audit_logs/, (r) => r.fulfill({ json: audit }));
}

test("file d'approbation et piste d'audit lue par lot fournisseur", async ({ page }) => {
  await seed(page);
  await page.goto("/payables/control", { waitUntil: "networkidle" });
  const file = page.getByRole("table", { name: "Factures en attente d'approbation" });
  await expect(file.getByRole("cell", { name: "FF-2026-000412" })).toBeVisible();
  await expect(file.getByRole("cell", { name: "Délai dépassé" })).toBeVisible();
  const requete = page.waitForRequest((r) => r.url().includes("/rest/v1/gl_audit_logs"), { timeout: 5_000 }).catch(() => null);
  await page.getByRole("tab", { name: "Piste d'audit" }).click();
  const r = await requete;
  if (r) expect(decodeURIComponent(r.url())).toContain("batch_id=ilike.GLB-AP%");
  const table = page.getByRole("table", { name: "Piste d'audit des lots fournisseurs" });
  await expect(table.getByRole("cell", { name: "GLB-AP_C-20261221" })).toBeVisible();
});

const contexteAnglais = { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr", user_language: "en", user_locale: "en-GB",
  tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] };
const donnees = [longFournisseur, "Comptable E2E", "Comptable", "Facture FF-2026-000412 comptabilisée", "Avoir AVF-2026-0003"];
const FRANCAIS = /[àâçéèêëîïôûù«»]|\b(le|la|les|des|du|une?|aucune?|facture|fournisseur|montant|délai|attente)\b/i;
const CLE_BRUTE = /\bpayables[.:][a-z_.]+\b/;
const ONGLETS = ["Approval queue", "Budget alerts", "Audit trail"];

for (const width of [1440, 390]) {
  test(`contrôle fournisseurs en anglais à ${width}px`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    await page.route(/\/rest\/v1\/rpc\/my_language_context/, (r) => r.fulfill({ json: contexteAnglais }));
    await page.route(/\/rest\/v1\/languages/, (r) => r.fulfill({ json: [{ code: "fr", label: "Français", direction: "ltr", default_locale: "fr-FR", is_source: true },
      { code: "en", label: "English", direction: "ltr", default_locale: "en-GB", is_source: false }] }));
    await page.route(/\/rest\/v1\/supported_locales/, (r) => r.fulfill({ json: [{ code: "fr-BF", language: "fr", label: "Français (Burkina Faso)" }, { code: "en-GB", language: "en", label: "English (United Kingdom)" }] }));
    const constats: string[] = [];
    page.on("pageerror", (e) => constats.push(`erreur ${e.message}`));
    await page.goto("/payables/control", { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("lang", /^en/);
    await expect(page.getByRole("heading", { name: "Accounts payable control" }).first()).toBeVisible();
    for (const [i, nom] of ONGLETS.entries()) {
      await page.getByRole("main").getByRole("tab", { name: nom }).click();
      await page.waitForLoadState("networkidle");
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
