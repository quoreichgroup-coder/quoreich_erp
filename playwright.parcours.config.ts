import { existsSync, readFileSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

/*
 * Parcours métier de bout en bout, CONNECTÉS au projet Supabase du propriétaire (pas de
 * simulation) : connexion réelle, écrans réels, déclencheurs et RLS réels.
 *
 *   npm run test:e2e:parcours
 *
 * Prérequis : le compte de test (scripts/e2e/compte-de-test.sql) et ses identifiants dans
 * E2E_EMAIL / E2E_PASSWORD, ou dans le fichier désigné par E2E_CREDENTIALS_FILE (par défaut
 * C:/Users/Abdouramane/QERP-backups/e2e-credentials.txt, hors dépôt). Sans identifiants, les
 * parcours sont ignorés.
 *
 * Le front tourne en mode « cloud » (.env.cloud, clé publiable seulement) sur 8081 ; un serveur
 * déjà lancé (`PORT=8081 npm run dev:cloud -- --strictPort`) est réutilisé. Toutes les données
 * créées vont dans la société de test du compte, isolée des sociétés réelles par la RLS, et sont
 * préfixées par un identifiant d'exécution (E2E-xxxx).
 */
const PORT = process.env.E2E_PARCOURS_PORT ?? "8081";
const BASE = `http://localhost:${PORT}`;
const captures = process.env.E2E_PARCOURS_CAPTURE === "1";

// Le tutoriel crée une société et des écritures à chaque exécution : jamais sur le projet de production (DIR-02),
// sauf levée explicite du propriétaire (20/12/2026, tutoriel GL uniquement) : E2E_TUTORIEL_PRODUCTION=1.
if (process.env.E2E_TUTORIEL === "1" && process.env.E2E_TUTORIEL_PRODUCTION !== "1") {
  const env = existsSync(".env.cloud") ? readFileSync(".env.cloud", "utf8") : "";
  const url = process.env.VITE_SUPABASE_URL ?? /VITE_SUPABASE_URL\s*=\s*"?([^"\r\n]+)/.exec(env)?.[1] ?? "";
  if (!url || url.includes("ymomubgdhufwtbsqqnas")) {
    throw new Error("Tutoriel nuage refusé : .env.cloud doit viser le projet de RECETTE, pas la production (ymomubgdhufwtbsqqnas), sauf E2E_TUTORIEL_PRODUCTION=1.");
  }
}

export default defineConfig({
  testDir: "tests/e2e/parcours",
  testMatch: "**/*.spec.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  retries: 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report-parcours" }]],
  outputDir: "test-results-parcours",
  use: {
    baseURL: BASE,
    locale: "fr-FR",
    timezoneId: "Africa/Ouagadougou",
    trace: captures ? "retain-on-failure" : "off",
    screenshot: captures ? "on" : "off",
    actionTimeout: 20_000,
    navigationTimeout: 60_000,
  },
  projects: [
    { name: "connexion", testMatch: /00-connexion\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
    {
      name: "approbateur",
      testMatch: /01-approbateur\.spec\.ts/,
      dependencies: ["connexion"],
      use: { ...devices["Desktop Chrome"], storageState: "test-results-parcours/.auth/session.json" },
    },
    {
      name: "parcours",
      testIgnore: /(?:0[01]-(?:connexion|approbateur)|71-inventaires-physiques|81-tresorerie-lecture)\.spec\.ts/,
      dependencies: ["approbateur"],
      use: { ...devices["Desktop Chrome"], storageState: "test-results-parcours/.auth/session.json" },
    },
    {
      name: "lecture-stock",
      testMatch: /71-inventaires-physiques\.spec\.ts/,
      dependencies: ["connexion"],
      use: { ...devices["Desktop Chrome"], storageState: "test-results-parcours/.auth/session.json" },
    },
    // Tutoriel du grand livre en mode nuage (WP30) : recette uniquement, comptes préparés par scripts/e2e/comptes-tutoriel.sql.
    // E2E_TUTORIEL=1 E2E_TUTORIEL_NUAGE=1 TUTO_RUN=<run> E2E_TUTORIEL_PASSWORD=<mdp> npx playwright test -c playwright.parcours.config.ts --project tutoriel-grand-livre-nuage
    ...(process.env.E2E_TUTORIEL === "1" ? [{
      name: "tutoriel-grand-livre-nuage",
      testDir: "tests/e2e/tutoriel",
      testMatch: /grand-livre\.spec\.ts$/,
      timeout: 20 * 60_000,
      use: { ...devices["Desktop Chrome"] },
    }] : []),
    {
      name: "lecture-tresorerie",
      testMatch: /81-tresorerie-lecture\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `npx vite --mode cloud --port ${PORT} --strictPort`,
    url: BASE,
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
