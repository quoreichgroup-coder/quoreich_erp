import AxeBuilder from "@axe-core/playwright";
import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

/* Lot 9 des achats : suivi automatique des conteneurs (V656). */
const RIGHTS = [...ALL_PERMISSIONS, "procurement.order", "procurement.import", "procurement.settings"];
const source = (code: string, label: string, o: object = {}) => ({ code, label, needs_secret: false, signup_url: "https://source.example", paid_per_shipment: false, has_key: false, enabled: false, blocked: false,
  last_success_at: null, last_error: null, ...o });
const SHIPSGO = source("shipsgo", "ShipsGo", { paid_per_shipment: true, has_key: true, enabled: true });
const MAERSK = source("maersk", "Maersk", { needs_secret: true });
const file = { id: "f1", tenant_id: "t-1", file_number: "IMP-2026-0007", supplier_id: "s1", supplier: { name: "Usine Ningbo" }, status: "in_transit", transport_mode: "sea", bill_of_lading: "CMDU556677",
  containers: "CMAU1234567", carrier: "CMA CGM", eta: "2027-01-20", initial_eta: "2027-01-15", currency: "USD", orders: [], created_at: "2026-12-01T00:00:00Z" };
const tracking = (o: object = {}) => ({ id: "k1", import_file_id: "f1", provider_code: "shipsgo", reference: "CMDU556677", status: "active", message: null, last_checked_at: "2026-12-30T09:00:00Z", ...o });

async function stub(page: Page, { files = [file], sources = [SHIPSGO, MAERSK], trackings = [] as object[], permissions = RIGHTS } = {}) {
  const state = { trackings, sources, calls: [] as [string, any][] };
  const all: Record<string, unknown[]> = { import_files: files, suppliers: [{ id: "s1", name: "Usine Ningbo", country: "CN", status: "active" }], purchase_orders: [], import_settings: [{ tenant_id: "t-1", number_format: "IMP-{YYYY}-{SEQ4}", tracking_refresh_hours: 6, tracking_auto_start: false }] };
  for (const [table, json] of Object.entries(all)) await page.route(`**/rest/v1/${table}?*`, (r) => r.request().method() === "GET"
    ? r.fulfill({ json, headers: { "content-range": `0-${json.length - 1}/${json.length}`, "access-control-expose-headers": "content-range" } }) : r.fallback());
  await page.route("**/rest/v1/shipment_trackings?*", (r) => r.fulfill({ json: state.trackings }));
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions } }));
  await page.route("**/rest/v1/rpc/shipment_tracking_options", (r) => r.fulfill({ json: state.sources }));
  await page.route("**/rest/v1/rpc/shipment_timeline", (r) => r.fulfill({ json: [] }));
  for (const f of ["start", "refresh", "stop", "source_save"]) await page.route(`**/rest/v1/rpc/shipment_tracking_${f}`, (r) => {
    state.calls.push([f, r.request().postDataJSON()]);
    if (f === "start") state.trackings = [tracking()];
    if (f === "stop") state.trackings = [tracking({ status: "stopped" })];
    if (f === "source_save") state.sources = [SHIPSGO, { ...MAERSK, has_key: true, enabled: true }];
    return r.fulfill({ json: 1 });
  });
  await page.route("**/functions/v1/shipment-tracking", (r) => { state.calls.push(["lecture", r.request().method() === "POST" ? r.request().postDataJSON() : null]);
    return r.fulfill({ json: { read: 1, added: 3 }, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } }); });
  return state;
}
const ouvrir = async (page: Page) => {
  await page.goto("/procurement/transactions?tab=imports&file=f1&section=tracking");
  const bar = page.getByTestId("auto-tracking");
  await expect(bar).toBeVisible();
  return bar;
};
const sansDebordement = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
const accessible = async (page: Page, where: string) => expect((await new AxeBuilder({ page }).include(where).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => `${v.id} ${v.nodes[0].html}`)).toEqual([]);

for (const width of [390, 1440]) test(`suivre un dossier en un clic, puis arrêter, à ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const state = await stub(page);
  const bar = await ouvrir(page);
  await expect(bar.getByText("ShipsGo débite 1 crédit.")).toBeVisible();
  await accessible(page, '[data-testid="auto-tracking"]');
  await bar.getByRole("button", { name: "Suivre automatiquement" }).click();
  await expect(bar.getByText("Suivi actif")).toBeVisible();
  await expect(bar.getByRole("button", { name: "Suivre automatiquement" })).toHaveCount(0);
  expect(state.calls.map(([n]) => n)).toContain("start");
  expect(state.calls.find(([n, b]) => n === "lecture" && b)?.[1]).toEqual({ import_file_id: "f1" });
  await sansDebordement(page);
  await bar.getByRole("button", { name: "Arrêter le suivi" }).click();
  await expect(bar.getByRole("button", { name: "Suivre automatiquement" })).toBeVisible();
});

test("crédit épuisé : le geste à faire est écrit, la relance repart du début", async ({ page }) => {
  const state = await stub(page, { trackings: [tracking({ status: "no_credit" })] });
  const bar = await ouvrir(page);
  await expect(bar.getByText("Rechargez le compte du prestataire, puis relancez le suivi.")).toBeVisible();
  await bar.getByRole("button", { name: "Relancer le suivi" }).click();
  await expect(bar.getByText("Suivi actif")).toBeVisible();
  expect(state.calls[0][0]).toBe("start");
});

test("sans source ou sans référence, l'écran dit quoi faire", async ({ page }) => {
  await stub(page, { sources: [MAERSK] });
  await expect((await ouvrir(page)).getByRole("link", { name: "Ouvrir les paramètres" })).toHaveAttribute("href", "/procurement/settings?tab=international");
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await stub(page, { files: [{ ...file, bill_of_lading: null as never, containers: "" }] });
  const bar = await ouvrir(page);
  await expect(bar.getByRole("button", { name: "Suivre automatiquement" })).toBeDisabled();
  await expect(bar.getByText("Saisissez d'abord le connaissement ou un numéro de conteneur.")).toBeVisible();
});

test("dossier ouvert par la commande : le connaissement se saisit dans le suivi", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const files = [{ ...file, bill_of_lading: null as never, containers: "" }];
  await stub(page, { files });
  await page.route("**/rest/v1/import_files?*", (r) => {
    if (r.request().method() !== "PATCH") return r.fallback();
    Object.assign(files[0], r.request().postDataJSON());
    return r.fulfill({ json: { id: "f1" } });
  });
  const bar = await ouvrir(page);
  await accessible(page, '[data-testid="auto-tracking"]');
  await bar.getByLabel("Connaissement / LTA").fill(" CMDU889900 ");
  await bar.getByRole("button", { name: "Enregistrer les numéros" }).click();
  await expect(bar.getByRole("button", { name: "Suivre automatiquement" })).toBeEnabled();
  await expect(bar.getByTestId("tracking-references")).toHaveCount(0);
  expect(files[0]).toMatchObject({ bill_of_lading: "CMDU889900", containers: null });
  await sansDebordement(page);
});

for (const width of [390, 1440]) test(`raccorder une compagnie dans les paramètres à ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const state = await stub(page);
  const writes: any[] = [];
  await page.route("**/rest/v1/import_settings*", (r) => { if (r.request().method() === "GET") return r.fallback(); writes.push(r.request().postDataJSON()); return r.fulfill({ json: [{ tenant_id: "t-1" }] }); });
  await page.goto("/procurement/settings?tab=international");
  const maersk = page.getByTestId("tracking-source-maersk");
  await expect(maersk.getByText("Non raccordée")).toBeVisible();
  await maersk.getByRole("button", { name: "Raccorder", exact: true }).click();
  await maersk.getByLabel("Clé d'accès (API)").fill("ma-cle");
  await expect(maersk.getByRole("button", { name: "Enregistrer et activer" })).toBeDisabled();
  await maersk.getByLabel("Code secret").fill("mon-code");
  await accessible(page, '[data-testid="tracking-sources"]');
  await sansDebordement(page);
  await maersk.getByRole("button", { name: "Enregistrer et activer" }).click();
  await expect(maersk.getByText("Raccordée", { exact: true })).toBeVisible();
  await expect(maersk.getByLabel("Clé d'accès (API)")).toHaveCount(0);
  expect(state.calls[0]).toEqual(["source_save", { _provider: "maersk", _enabled: true, _api_key: "ma-cle", _api_secret: "mon-code" }]);
  await page.getByLabel("Fréquence de lecture").selectOption("12");
  await expect.poll(() => writes.at(-1)?.tracking_refresh_hours).toBe(12);
});

test("en anglais", async ({ page }) => {
  await stub(page);
  await page.route(/\/rest\/v1\/rpc\/my_language_context/, (r) => r.fulfill({ json: { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr", user_language: "en", user_locale: "en-GB",
    tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] } }));
  await expect((await ouvrir(page)).getByRole("button", { name: "Track automatically" })).toBeVisible();
});
