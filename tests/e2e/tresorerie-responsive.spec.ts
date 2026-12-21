import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";
import { auditRoute, measure, measureDialog, seedTables } from "./fixtures/audit-module";

// Audit du module Trésorerie : pages, onglets et dialogues, avec des libellés longs (méthode « achever un module »).

const longBank = "Coris Bank International Burkina Faso — compte courant principal des encaissements clients";
const accounts = [
  { id: "a1", tenant_id: "t-1", name: longBank, account_type: "bank", bank_name: "Coris Bank International", account_number: "BF042 01001 012345678901 23",
    currency: "XOF", balance: 125_450_300, opening_balance: 100_000_000, opening_date: "2026-01-01", gl_account_id: "g1", is_default: true, is_active: true,
    min_balance: 5_000_000, max_balance: null, overdraft_limit: 10_000_000 },
  { id: "a2", tenant_id: "t-1", name: "Caisse siège Ouagadougou", account_type: "cash", currency: "XOF", balance: 1_250_000, opening_balance: 0, gl_account_id: "g2", is_default: true, is_active: true },
  { id: "a3", tenant_id: "t-1", name: "Orange Money entreprise", account_type: "mobile_money", currency: "XOF", balance: 350_000, opening_balance: 0, gl_account_id: "g3", is_default: false, is_active: true },
  { id: "a4", tenant_id: "t-1", name: "Compte en euros", account_type: "bank", currency: "EUR", balance: 12_500.55, opening_balance: 0, gl_account_id: "g4", is_default: false, is_active: false },
];
const transactions = Array.from({ length: 6 }, (_, i) => ({
  id: `t${i}`, tenant_id: "t-1", bank_account_id: "a1", bank_account: { name: longBank }, transaction_date: `2026-11-${String(10 + i).padStart(2, "0")}`,
  description: i % 2 ? "Encaissement facture FAC-2026-000987 Société burkinabè de distribution de matériels agricoles" : "Frais de tenue de compte et commissions bancaires du mois",
  amount: i % 2 ? 4_000_000 : -15_750, reference: `VIR-ORABANK-2026-11-${10 + i}-000123456789`, source: i % 2 ? "payment" : "manual", is_reconciled: i % 3 === 0,
  journal_entry_id: "je1", created_at: "2026-11-10T08:00:00Z", journal_entry: { piece_number: `BQ-2026-00012${i}`, entry_number: `JE-${i}` },
}));
const statements = [{ id: "s1", tenant_id: "t-1", bank_account_id: "a1", file_name: "releve-coris-novembre-2026-compte-courant-principal.csv", period_start: "2026-11-01", period_end: "2026-11-30",
  opening_balance: 100_000_000, closing_balance: 125_450_300, status: "imported", line_count: 2, matched_count: 1, created_at: "2026-11-30T10:00:00Z" }];
const statementLines = [
  { id: "l1", statement_id: "s1", line_no: 1, line_date: "2026-11-11", description: "VIR RECU SOCIETE BURKINABE DE DISTRIBUTION FAC-2026-000987", amount: 4_000_000, reference: "VIR-001", matched_transaction_id: "t1" },
  { id: "l2", statement_id: "s1", line_no: 2, line_date: "2026-11-30", description: "COMMISSION TENUE DE COMPTE NOVEMBRE 2026", amount: -15_750, reference: null, matched_transaction_id: null },
];
const reconciliations = [{ id: "r1", tenant_id: "t-1", bank_account_id: "a1", period_end: "2026-10-31", status: "validated", bank_balance: 100_000_000, book_balance: 100_000_000,
  in_transit_receipts: 0, in_transit_payments: 0, created_at: "2026-11-02T08:00:00Z" }];
const forecasts = [{ id: "f1", tenant_id: "t-1", week_start: "2026-12-14", category: "Encaissements clients attendus", amount_forecast: 25_000_000, amount_actual: 0, direction: "inflow", source: "manual", bank_account_id: null, notes: "Factures échues au 15 décembre" }];

const rows: Record<string, unknown> = {
  bank_accounts: accounts, bank_transactions: transactions, bank_statements: statements, bank_statement_lines: statementLines,
  bank_reconciliations: reconciliations, cashflow_forecasts: forecasts,
  bank_statement_rules: [{ id: "r1", tenant_id: "t-1", keywords: "FRAIS|COMMISSION|TENUE DE COMPTE|TENUE CPTE|TAF|CHARGES BANCAIRES|COTISATION CARTE|ABONNEMENT", direction: "out",
    gl_account_id: "g3", label: "Frais bancaires", priority: 20, is_active: true, source: "preset", gl_account: { code: "631100", name: "Frais bancaires et commissions sur opérations" } }],
  journal_batch_summary: [{ id: "b1", batch_number: "LOT-BQ-2026-11", journal_code: "BQ", journal_label: "Journal de banque", period: "2026-11", entry_count: 42,
    total_debit: 1_234_567_890, total_credit: 1_234_567_890, first_piece: "BQ-2026-000101", last_piece: "BQ-2026-000142", status: "open", created_at: "2026-11-01T08:00:00Z" }],
  treasury_settings: { tenant_id: "t-1", require_treasury_account: true, statement_continuity_check: true, match_amount_tolerance: 0, match_date_window_days: 3 },
  treasury_cash_position_view: accounts.map((a) => ({ bank_account_id: a.id, name: a.name, account_type: a.account_type, currency: a.currency, balance: a.balance })),
  treasury_limit_status: accounts.map((a) => ({ bank_account_id: a.id, name: a.name, balance: a.balance, status: "ok" })),
  treasury_audit_trail: transactions.map((t) => ({ id: t.id, occurred_at: t.created_at, account_name: longBank, action: "movement", amount: t.amount, label: t.description })),
  gl_accounts: [{ id: "g1", code: "521100", name: "Banques locales — Coris Bank", account_type: "asset", is_active: true }, { id: "g2", code: "571000", name: "Caisse siège", account_type: "asset", is_active: true },
    { id: "g3", code: "631100", name: "Frais bancaires et commissions sur opérations", account_type: "expense", is_active: true }],
};

/** Textes de référence que l'interface doit traduire elle-même : jamais tolérés en français dans l'écran anglais. */
const reference = {
  posting_roles: [{ code: "BANK", label: "Banque", module: "TRE", description: "Débité des encaissements, crédité des paiements fournisseurs" },
    { code: "MOBILE_MONEY", label: "Monnaie électronique", module: "TRE", description: "Règlements par mobile money sans compte choisi (Orange Money, Wave, Moov…)" }],
};

async function seed(page: Page) {
  const permissions = [...ALL_PERMISSIONS, "treasury.view", "treasury.create_txn", "treasury.manage_accounts", "treasury.import_statement", "treasury.match",
    "treasury.validate_recon", "treasury.settings", "treasury.edit_forecast", "treasury.export"];
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: { roles: ["admin"], permissions } }));
  await seedTables(page, rows);
  await seedTables(page, reference);
}

const routes = ["/treasury", "/treasury/transactions", "/treasury/master-data", "/treasury/reporting", "/treasury/control", "/treasury/settings"];

test.describe.configure({ mode: "parallel" });

for (const width of [320, 390, 768, 1440]) for (const route of routes) {
  test(`${route} à ${width}px`, async ({ page }, info) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    const failures: string[] = [];
    await auditRoute(page, route, failures);
    if (width === 390) await page.screenshot({ path: info.outputPath("page.png"), fullPage: true });
    if (failures.length) console.log(`CONSTATS ${width}px ${JSON.stringify(failures)}`);
    expect(failures).toEqual([]);
  });
}

const dialogs: { route: string; opener: RegExp; tab?: RegExp }[] = [
  { route: "/treasury/transactions", opener: /^Mouvement de trésorerie$/ },
  { route: "/treasury/transactions", opener: /^Virement entre comptes$/ },
  { route: "/treasury/master-data", opener: /Ajouter un compte de trésorerie/ },
  { route: "/treasury/control", opener: /^Importer un relevé$/ },
];

for (const width of [320, 390]) for (const { route, opener } of dialogs) {
  test(`dialogue ${opener.source} à ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await seed(page);
    const failures: string[] = [];
    page.on("pageerror", error => failures.push(`erreur ${error.message}`));
    await page.goto(route, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: opener }).first().click();
    await measureDialog(page, failures, opener.source);
    if (failures.length) console.log(`CONSTATS ${width}px ${JSON.stringify(failures)}`);
    expect(failures).toEqual([]);
  });
}

// Paramètres → « Rapprochement et alertes » : règles d'affectation (V176) et leur dialogue.
for (const width of [320, 390, 768]) {
  test(`règles d'affectation des relevés à ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await seed(page);
    await page.route("**/rest/v1/rpc/ensure_bank_statement_rules", route => route.fulfill({ json: 0 }));
    const failures: string[] = [];
    page.on("pageerror", error => failures.push(`erreur ${error.message}`));
    await page.goto("/treasury/settings", { waitUntil: "networkidle" });
    await page.getByRole("tab", { name: /Rapprochement et alertes/ }).click();
    await expect(page.getByTestId("statement-rule-row")).toHaveCount(1);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) failures.push(`débordement horizontal de ${overflow}px`);
    // Cibles tactiles mesurées sous 768 px, comme les autres dialogues (au-delà, gabarits bureau des composants partagés).
    if (width < 768) {
      await page.getByRole("button", { name: "Nouvelle règle" }).click();
      await measureDialog(page, failures, "Nouvelle règle");
    }
    if (failures.length) console.log(`CONSTATS ${width}px ${JSON.stringify(failures)}`);
    expect(failures).toEqual([]);
  });
}

// Barres d'actions groupées (prévisions, comptes) et outils d'import / export : aucune page ne déborde.
for (const width of [320, 390, 768]) for (const where of ["prévisions", "comptes"] as const) {
  test(`actions groupées des ${where} à ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await seed(page);
    const failures: string[] = [];
    page.on("pageerror", error => failures.push(`erreur ${error.message}`));
    if (where === "prévisions") {
      await page.goto("/treasury/transactions", { waitUntil: "networkidle" });
      await page.getByRole("tab", { name: "Prévisions" }).click();
      await page.getByLabel("Sélectionner toutes les prévisions").check();
      await expect(page.getByTestId("bulk-bar-forecasts")).toBeVisible();
    } else {
      await page.goto("/treasury/master-data", { waitUntil: "networkidle" });
      await page.getByLabel("Sélectionner tous les comptes").check();
      await expect(page.getByTestId("bulk-bar-treasury-accounts")).toBeVisible();
    }
    await measure(page, `${where} ${width}px`, failures);
    if (failures.length) console.log(`CONSTATS ${width}px ${JSON.stringify(failures)}`);
    expect(failures).toEqual([]);
  });
}

// Interface en anglais : chaque écran et chaque onglet, sans texte français ni clé brute, sans débordement au téléphone.
const contexteAnglais = { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr", user_language: "en", user_locale: "en-GB",
  tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] };
/** Textes venus des données (libellés de banque, comptes, noms de fichiers) : ils restent dans leur langue. */
const donnees = [...new Set([...JSON.stringify(rows).matchAll(/"((?:[^"\\]|\\.)*)"/g)].flatMap((m) => [m[1], ...m[1].split("|")]).filter((s) => s.length > 3))].sort((a, b) => b.length - a.length);
const FRANCAIS = /[àâçéèêëîïôûù«»]|\b(le|la|les|des|du|une?|aucune?|compte|solde|montant|libellé|sélection|enregistrer|annuler|modifier|société)\b/i;
const CLE_BRUTE = /\b(treasury|common|transactions|accounts|reconciliation|rules|settings|reports|dashboard|forecast|close|control|roles)[.:][a-z_]+\b/;

for (const route of routes) for (const width of [1440, 390]) {
  test(`${route} en anglais à ${width}px`, async ({ page }, info) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    await page.route(/\/rest\/v1\/rpc\/my_language_context/, (r) => r.fulfill({ json: contexteAnglais }));
    await page.route(/\/rest\/v1\/languages/, (r) => r.fulfill({ json: [{ code: "fr", label: "Français", direction: "ltr", default_locale: "fr-FR", is_source: true },
      { code: "en", label: "English", direction: "ltr", default_locale: "en-GB", is_source: false }] }));
    await page.route(/\/rest\/v1\/supported_locales/, (r) => r.fulfill({ json: [{ code: "fr-BF", language: "fr", label: "Français (Burkina Faso)" }, { code: "en-GB", language: "en", label: "English (United Kingdom)" }] }));
    const constats: string[] = [];
    page.on("pageerror", (e) => constats.push(`erreur ${e.message}`));
    await page.goto(route, { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("lang", /^en/);
    const onglets = page.getByRole("main").getByRole("tab");
    const nombre = await onglets.count();
    for (let i = 0; i < Math.max(nombre, 1); i++) {
      if (nombre) { await onglets.nth(i).click(); await page.waitForLoadState("networkidle"); }
      const ou = nombre ? (await onglets.nth(i).innerText()).trim() : "page";
      const textes = await page.getByRole("main").evaluate((main) => {
        const vu = main.innerText.split("\n");
        for (const el of main.querySelectorAll("[aria-label],[title],[placeholder]")) for (const a of ["aria-label", "title", "placeholder"]) vu.push(el.getAttribute(a) ?? "");
        return [...new Set(vu.map((t) => t.trim()).filter(Boolean))];
      });
      for (const t of textes) {
        const reste = donnees.reduce((s, d) => s.split(d).join(" "), t);
        if (FRANCAIS.test(reste) || CLE_BRUTE.test(reste)) constats.push(`${ou} : ${t}`);
      }
      const deborde = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (deborde > 1) constats.push(`${ou} : débordement horizontal de ${deborde}px`);
      await page.screenshot({ path: info.outputPath(`onglet-${i}.png`), fullPage: true });
    }
    if (constats.length) console.log(`CONSTATS ${route} ${width}px\n${constats.join("\n")}`);
    expect(constats).toEqual([]);
  });
}
