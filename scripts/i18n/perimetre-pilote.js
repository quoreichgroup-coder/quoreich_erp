/**
 * Fichiers du périmètre pilote i18n (PoC du 26 nov. 2026) : aucun texte visible en dur n'y est
 * accepté (règle ESLint i18next/no-literal-string, en erreur) ni aucune locale codée en dur.
 * Un fichier entre dans cette liste quand il est entièrement traduit ; il n'en sort jamais.
 */
export const FICHIERS_PILOTES = [
  "src/pages/Login.tsx",
  "src/components/AuthShell.tsx",
  "src/components/TopNav.tsx",
  "src/components/DashboardSidebar.tsx",
  "src/components/CommandPalette.tsx",
  "src/components/NotificationBell.tsx",
  "src/components/AppearanceSettings.tsx",
  "src/components/PageShell.tsx",
  "src/pages/Settings.tsx",
  "src/components/LanguageSettingsPanel.tsx",
  "src/components/LanguageSwitcher.tsx",
  "src/pages/Sales.tsx",
  "src/components/CommercialLinesEditor.tsx",
  "src/components/DocumentEditions.tsx",
  "src/components/Breadcrumb.tsx",
  "src/pages/ProductionEngineering.tsx",
  "src/components/production/ProductionBomEditor.tsx",
  "src/components/production/ProductionBomReview.tsx",
  "src/components/production/ProductionBomStructure.tsx",
  "src/components/production/ProductionResources.tsx",
  "src/components/production/ProductionRoutings.tsx",
  "src/components/production/ProductionOperationReuse.tsx",
  "src/components/production/ProductionRoutingReview.tsx",
  "src/components/production/ProductionVersions.tsx",
  "src/components/production/ProductionVersionSources.tsx",
  "src/components/production/ProductionMaterialPaths.tsx",
  "src/components/production/ProductionForecastPreview.tsx",
  "src/components/production/ProductionForecastSales.tsx",
];
