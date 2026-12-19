import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Table } from "@/components/ui/table";
import { useState, useEffect, useRef } from "react";
import { PageShell } from "@/components/PageShell";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { Book, ChevronRight, Search, ExternalLink } from "lucide-react";
import { Input } from "@/components/ui/input";

/* ── Table of contents structure ── */
interface TocItem {
  id: string;
  title: string;
  level: number;
  children?: TocItem[];
}

const tocData: TocItem[] = [
  {
    id: "introduction", title: "Introduction", level: 1, children: [
      { id: "architecture-standardisee", title: "Architecture standardisée", level: 2 },
      { id: "profils-utilisateurs", title: "Profils utilisateurs", level: 2 },
    ]
  },
  {
    id: "prise-en-main", title: "Prise en main", level: 1, children: [
      { id: "navigation", title: "Navigation", level: 2 },
      { id: "structure-des-ecrans", title: "Structure des écrans", level: 2 },
      { id: "actions-communes", title: "Actions communes", level: 2 },
    ]
  },
  {
    id: "tableau-de-bord-cfo", title: "Tableau de bord CFO", level: 1, children: [
      { id: "vue-densemble", title: "Vue d'ensemble", level: 2 },
      { id: "score-de-risque", title: "Score de risque", level: 2 },
      { id: "alertes-critiques", title: "Alertes critiques", level: 2 },
      { id: "gl-posting-engine-cfo", title: "GL Posting Engine", level: 2 },
      { id: "audit-trail-gl", title: "Audit Trail GL", level: 2 },
    ]
  },
  {
    id: "comptes-clients-ar", title: "Comptes Clients (AR)", level: 1, children: [
      { id: "ar-dashboard", title: "Dashboard", level: 2 },
      { id: "ar-transactions", title: "Transactions", level: 2 },
      { id: "ar-aging", title: "Aging Analysis", level: 2 },
      { id: "ar-reporting", title: "Reporting", level: 2 },
      { id: "ar-control", title: "Control", level: 2 },
      { id: "ar-settings", title: "Settings", level: 2 },
    ]
  },
  {
    id: "comptes-fournisseurs-ap", title: "Comptes fournisseurs", level: 1, children: [
      { id: "ap-fournisseurs", title: "Fiche fournisseur", level: 2 },
      { id: "ap-factures", title: "Factures fournisseurs", level: 2 },
      { id: "ap-reglements", title: "Règlements, avances et avoirs", level: 2 },
      { id: "ap-parametres", title: "Paramètres et contrôle", level: 2 },
    ]
  },
  {
    id: "grand-livre-gl", title: "Grand Livre (GL)", level: 1, children: [
      { id: "gl-dashboard", title: "Dashboard", level: 2 },
      { id: "gl-transactions", title: "Transactions", level: 2 },
      { id: "gl-master-data", title: "Master Data", level: 2 },
      { id: "gl-reporting", title: "Reporting", level: 2 },
      { id: "gl-control", title: "Control", level: 2 },
      { id: "gl-settings", title: "Settings", level: 2 },
    ]
  },
  {
    id: "tresorerie", title: "Trésorerie", level: 1, children: [
      { id: "treasury-dashboard", title: "Dashboard", level: 2 },
      { id: "treasury-transactions", title: "Transactions", level: 2 },
      { id: "treasury-master-data", title: "Master Data", level: 2 },
      { id: "treasury-reporting", title: "Reporting", level: 2 },
      { id: "treasury-control", title: "Control", level: 2 },
      { id: "treasury-settings", title: "Settings", level: 2 },
    ]
  },
  {
    id: "immobilisations", title: "Immobilisations", level: 1, children: [
      { id: "assets-dashboard", title: "Dashboard", level: 2 },
      { id: "assets-transactions", title: "Transactions", level: 2 },
      { id: "assets-master-data", title: "Master Data", level: 2 },
      { id: "assets-reporting", title: "Reporting", level: 2 },
      { id: "assets-control", title: "Control", level: 2 },
      { id: "assets-settings", title: "Settings", level: 2 },
    ]
  },
  {
    id: "budget-previsions", title: "Budget & Prévisions", level: 1, children: [
      { id: "budget-dashboard", title: "Dashboard", level: 2 },
      { id: "budget-transactions", title: "Transactions", level: 2 },
      { id: "budget-master-data", title: "Master Data", level: 2 },
      { id: "budget-reporting", title: "Reporting & Scénarios", level: 2 },
      { id: "budget-control", title: "Control", level: 2 },
      { id: "budget-settings", title: "Settings", level: 2 },
    ]
  },
  {
    id: "comptabilite-projet", title: "Comptabilité de Projet", level: 1, children: [
      { id: "project-dashboard", title: "Dashboard", level: 2 },
      { id: "project-transactions", title: "Transactions", level: 2 },
      { id: "project-master-data", title: "Master Data & Kanban", level: 2 },
      { id: "project-reporting", title: "Reporting & Gantt", level: 2 },
      { id: "project-control", title: "Control", level: 2 },
      { id: "project-settings", title: "Settings", level: 2 },
    ]
  },
  {
    id: "achats-procurement", title: "Approvisionnement", level: 1, children: [
      { id: "procurement-cycle", title: "Du besoin à la commande", level: 2 },
      { id: "procurement-commande", title: "Commande fournisseur", level: 2 },
      { id: "procurement-reception", title: "Réception et retours", level: 2 },
      { id: "procurement-import", title: "Achats internationaux", level: 2 },
      { id: "procurement-settings", title: "Paramètres", level: 2 },
    ]
  },
  {
    id: "stocks", title: "Stocks", level: 1, children: [
      { id: "stock-articles", title: "Articles et catalogue", level: 2 },
      { id: "stock-import", title: "Import des articles", level: 2 },
      { id: "stock-mouvements", title: "Mouvements et ajustements", level: 2 },
      { id: "stock-inventaires", title: "Inventaires physiques", level: 2 },
      { id: "stock-reappro", title: "Réapprovisionnement", level: 2 },
      { id: "stock-equipements", title: "Équipements", level: 2 },
      { id: "stock-prix", title: "Articles dans les pièces", level: 2 },
      { id: "stock-parametres", title: "Comptabilisation et paramètres", level: 2 },
    ]
  },
  {
    id: "maintenance", title: "Maintenance", level: 1, children: [
      { id: "maint-droits", title: "Droits", level: 2 },
      { id: "maint-parametres", title: "Paramétrer le module", level: 2 },
      { id: "maint-donnees", title: "Données de base", level: 2 },
      { id: "maint-ordres", title: "Notifications et ordres", level: 2 },
      { id: "maint-preventif", title: "Préventif et planification", level: 2 },
      { id: "maint-suivi", title: "Rapports et contrôle", level: 2 },
    ]
  },
  {
    id: "rh-paie", title: "RH et paie", level: 1, children: [
      { id: "rh-roles", title: "Rôles et droits", level: 2 },
      { id: "rh-parametres", title: "Paramétrer la société", level: 2 },
      { id: "rh-salaries", title: "Salariés et mouvements", level: 2 },
      { id: "rh-conges", title: "Congés et absences", level: 2 },
      { id: "rh-cycle", title: "Cycle de paie", level: 2 },
      { id: "rh-paiement", title: "Paiement des salaires", level: 2 },
      { id: "rh-sortie", title: "Sortie d'un salarié", level: 2 },
    ]
  },
  {
    id: "gestion-risques", title: "Gestion des Risques", level: 1, children: [
      { id: "risk-dashboard", title: "Dashboard", level: 2 },
      { id: "risk-transactions", title: "Transactions", level: 2 },
      { id: "risk-master-data", title: "Master Data", level: 2 },
      { id: "risk-reporting", title: "Reporting", level: 2 },
      { id: "risk-control", title: "Control", level: 2 },
      { id: "risk-settings", title: "Settings", level: 2 },
    ]
  },
  {
    id: "conformite-audit", title: "Conformité & Audit", level: 1, children: [
      { id: "compliance-dashboard", title: "Dashboard", level: 2 },
      { id: "compliance-transactions", title: "Transactions", level: 2 },
      { id: "compliance-master-data", title: "Master Data", level: 2 },
      { id: "compliance-reporting", title: "Reporting", level: 2 },
      { id: "compliance-control", title: "Control", level: 2 },
      { id: "compliance-settings", title: "Settings", level: 2 },
    ]
  },
  {
    id: "centre-de-reporting", title: "Centre de Reporting", level: 1, children: []
  },
  {
    id: "administration", title: "Administration", level: 1, children: [
      { id: "workflow-engine", title: "Moteur de workflow", level: 2 },
      { id: "permissions", title: "Matrice de permissions", level: 2 },
      { id: "audit-conformite", title: "Audit & Conformité", level: 2 },
    ]
  },
  {
    id: "module-manager", title: "Gestionnaire de Modules", level: 1, children: [
      { id: "tenant-selector", title: "Sélecteur de tenant", level: 2 },
      { id: "license-management", title: "Gestion des licences", level: 2 },
      { id: "module-dependencies", title: "Dépendances modules", level: 2 },
    ]
  },
  { id: "faq", title: "FAQ", level: 1, children: [] },
];

/* ── Helper: sub-page table for standardized modules ── */
const SubPageTable = ({ routes }: { routes: { path: string; name: string; desc: string }[] }) => (
  <div className="rounded-lg border overflow-hidden">
    <Table aria-label="Documentation" className="w-full text-sm">
      <thead><tr className="bg-muted/50"><th className="text-left p-3 font-medium">Sous-page</th><th className="text-left p-3 font-medium">Route</th><th className="text-left p-3 font-medium">Contenu</th></tr></thead>
      <tbody className="divide-y">
        {routes.map(r => (
          <tr key={r.path}><td className="p-3 font-medium">{r.name}</td><td className="p-3"><code className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">{r.path}</code></td><td className="p-3 text-muted-foreground">{r.desc}</td></tr>
        ))}
      </tbody>
    </Table>
  </div>
);

/* ── Content sections ── */
const sections: { id: string; title: string; content: React.ReactNode }[] = [
  {
    id: "introduction", title: "1. Introduction",
    content: (
      <div className="space-y-4">
        <p className="text-muted-foreground leading-relaxed">
          QUOREICH est un ERP financier d'entreprise conçu pour les organisations de 500+ employés.
          Il couvre l'ensemble du cycle financier : comptes clients, comptes fournisseurs, grand livre,
          trésorerie, immobilisations, budgétisation, comptabilité de projet, achats, gestion des risques,
          conformité et reporting consolidé.
        </p>
        <div id="architecture-standardisee">
          <h3 className="text-lg font-semibold mb-3">Architecture standardisée</h3>
          <p className="text-muted-foreground mb-3">Tous les 10 modules métier suivent une architecture à <strong className="text-foreground">6 sous-pages</strong> :</p>
          <div className="rounded-lg border overflow-hidden">
            <Table aria-label="Documentation — 2" className="w-full text-sm">
              <thead><tr className="bg-muted/50"><th className="text-left p-3 font-medium">Sous-page</th><th className="text-left p-3 font-medium">Fonction</th></tr></thead>
              <tbody className="divide-y">
                <tr><td className="p-3 font-medium">Dashboard</td><td className="p-3 text-muted-foreground">KPIs, graphiques, alertes proactives, résumé exécutif</td></tr>
                <tr><td className="p-3 font-medium">Transactions</td><td className="p-3 text-muted-foreground">Écritures opérationnelles, workflows d'approbation, écritures GL</td></tr>
                <tr><td className="p-3 font-medium">Master Data</td><td className="p-3 text-muted-foreground">Données de référence, registres, catalogues, configuration</td></tr>
                <tr><td className="p-3 font-medium">Reporting</td><td className="p-3 text-muted-foreground">Analyses, consolidation, scénarios, export (PDF/CSV)</td></tr>
                <tr><td className="p-3 font-medium">Control</td><td className="p-3 text-muted-foreground">Alertes, contrôles de conformité, rapprochement GL, SoD</td></tr>
                <tr><td className="p-3 font-medium">Settings</td><td className="p-3 text-muted-foreground">Configuration du module, seuils, mapping GL</td></tr>
              </tbody>
            </Table>
          </div>
        </div>
        <div id="profils-utilisateurs">
          <h3 className="text-lg font-semibold mb-3">Profils utilisateurs</h3>
          <div className="rounded-lg border overflow-hidden">
            <Table aria-label="Documentation — 3" className="w-full text-sm">
              <thead><tr className="bg-muted/50"><th className="text-left p-3 font-medium">Rôle</th><th className="text-left p-3 font-medium">Modules principaux</th></tr></thead>
              <tbody className="divide-y">
                <tr><td className="p-3">CFO / Directeur Financier</td><td className="p-3 text-muted-foreground">Dashboard Global, Reporting, Trésorerie, Risques</td></tr>
                <tr><td className="p-3">Contrôleur de Gestion</td><td className="p-3 text-muted-foreground">Grand Livre, Budget, Reporting, Immobilisations</td></tr>
                <tr><td className="p-3">Responsable AR</td><td className="p-3 text-muted-foreground">Comptes Clients, Aging Analysis</td></tr>
                <tr><td className="p-3">Responsable AP</td><td className="p-3 text-muted-foreground">Comptes Fournisseurs, Payment Planning</td></tr>
                <tr><td className="p-3">Trésorier</td><td className="p-3 text-muted-foreground">Trésorerie, Cash Forecast, Rapprochement</td></tr>
                <tr><td className="p-3">Chef de Projet</td><td className="p-3 text-muted-foreground">Comptabilité de Projet, Budget</td></tr>
                <tr><td className="p-3">Risk Officer</td><td className="p-3 text-muted-foreground">Gestion des Risques, Conformité</td></tr>
                <tr><td className="p-3">Responsable Achats</td><td className="p-3 text-muted-foreground">Procurement, Contrats fournisseurs</td></tr>
                <tr><td className="p-3">Administrateur</td><td className="p-3 text-muted-foreground">Administration, Workflow, Permissions, Module Manager</td></tr>
              </tbody>
            </Table>
          </div>
        </div>
      </div>
    )
  },
  {
    id: "prise-en-main", title: "2. Prise en main",
    content: (
      <div className="space-y-6">
        <div id="navigation">
          <h3 className="text-lg font-semibold mb-3">Navigation</h3>
          <p className="text-muted-foreground leading-relaxed mb-3">
            L'application utilise une barre latérale (sidebar) à gauche, organisée en deux sections :
          </p>
          <ul className="list-disc list-inside space-y-1 text-muted-foreground ml-2">
            <li><strong className="text-foreground">Finance</strong> — AR, AP, GL, Trésorerie, Immobilisations, Budget, Projets</li>
            <li><strong className="text-foreground">Global</strong> — Procurement, Risques, Conformité, Reporting, Administration</li>
          </ul>
          <p className="text-muted-foreground mt-3">
            Chaque module dispose de <strong className="text-foreground">6 sous-menus</strong> : Dashboard, Transactions, Master Data, Reporting, Control, Settings.
          </p>
        </div>
        <div id="structure-des-ecrans">
          <h3 className="text-lg font-semibold mb-3">Structure des écrans</h3>
          <div className="bg-muted/30 border rounded-lg p-4 font-mono text-xs leading-relaxed overflow-x-auto">
            <pre>{`┌──────────────────────────────────────────────────┐
│ Breadcrumb : Finance > Module > Sous-page        │
├──────────────────────────────────────────────────┤
│ Titre de page                    [Actions]        │
├──────────────────────────────────────────────────┤
│ Cartes KPI (indicateurs clés)                     │
├───────┬──────────────────────────┬───────────────┤
│       │                          │               │
│Filtres│   Table de données       │ Panneau       │
│       │   principale             │ contextuel    │
│       │                          │ (détails)     │
│       │                          │               │
├───────┴──────────────────────────┴───────────────┤
│ Pagination                                        │
└──────────────────────────────────────────────────┘`}</pre>
          </div>
        </div>
        <div id="actions-communes">
          <h3 className="text-lg font-semibold mb-3">Actions communes sur les tableaux</h3>
          <ul className="space-y-2 text-muted-foreground">
            <li className="flex items-start gap-2"><span className="text-primary font-bold">•</span><span><strong className="text-foreground">Tri par colonne</strong> : Cliquer sur l'en-tête pour trier (asc/desc).</span></li>
            <li className="flex items-start gap-2"><span className="text-primary font-bold">•</span><span><strong className="text-foreground">Recherche</strong> : Barre de recherche avec filtrage en temps réel.</span></li>
            <li className="flex items-start gap-2"><span className="text-primary font-bold">•</span><span><strong className="text-foreground">Filtres avancés</strong> : Menus déroulants avec badge de filtres actifs.</span></li>
            <li className="flex items-start gap-2"><span className="text-primary font-bold">•</span><span><strong className="text-foreground">Pagination</strong> : Navigation par page avec compteur.</span></li>
            <li className="flex items-start gap-2"><span className="text-primary font-bold">•</span><span><strong className="text-foreground">Export</strong> : Bouton Export (CSV / PDF)</span></li>
            <li className="flex items-start gap-2"><span className="text-primary font-bold">•</span><span><strong className="text-foreground">Drill-down</strong> : Cliquer sur une ligne pour le panneau de détails</span></li>
          </ul>
        </div>
      </div>
    )
  },
  {
    id: "tableau-de-bord-cfo", title: "3. Tableau de bord CFO",
    content: (
      <div className="space-y-6">
        <p className="text-muted-foreground">Accès : <code className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">/</code></p>
        <div id="vue-densemble">
          <h3 className="text-lg font-semibold mb-3">Vue d'ensemble</h3>
          <div className="rounded-lg border overflow-hidden">
            <Table aria-label="Documentation — 4" className="w-full text-sm">
              <thead><tr className="bg-muted/50"><th className="text-left p-3 font-medium">KPI</th><th className="text-left p-3 font-medium">Signification</th><th className="text-left p-3 font-medium">Interprétation</th></tr></thead>
              <tbody className="divide-y">
                <tr><td className="p-3 font-medium">Cash Position</td><td className="p-3 text-muted-foreground">Trésorerie consolidée</td><td className="p-3 text-muted-foreground">Baisse → analyse de trésorerie</td></tr>
                <tr><td className="p-3 font-medium">Net Working Capital</td><td className="p-3 text-muted-foreground">BFR</td><td className="p-3 text-muted-foreground">Positif = bon, négatif = tension</td></tr>
                <tr><td className="p-3 font-medium">DSO</td><td className="p-3 text-muted-foreground">Délai moyen d'encaissement</td><td className="p-3 text-muted-foreground">&lt; 30j excellent, &gt; 60j attention</td></tr>
                <tr><td className="p-3 font-medium">DPO</td><td className="p-3 text-muted-foreground">Délai moyen de paiement</td><td className="p-3 text-muted-foreground">Optimiser sans nuire aux fournisseurs</td></tr>
                <tr><td className="p-3 font-medium">EBITDA</td><td className="p-3 text-muted-foreground">Résultat d'exploitation</td><td className="p-3 text-muted-foreground">Tendance haussière = positif</td></tr>
                <tr><td className="p-3 font-medium">Ratio d'endettement</td><td className="p-3 text-muted-foreground">Dette / Actifs totaux</td><td className="p-3 text-muted-foreground">&lt; 50% sain, &gt; 70% risque</td></tr>
              </tbody>
            </Table>
          </div>
        </div>
        <div id="score-de-risque">
          <h3 className="text-lg font-semibold mb-3">Score de risque</h3>
          <p className="text-muted-foreground mb-2">Le score global (0–100) est calculé à partir de :</p>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Niveau de liquidité</li><li>Vieillissement des créances</li><li>Conformité réglementaire</li><li>Tendance des flux de trésorerie</li>
          </ul>
          <div className="flex gap-4 mt-3">
            <span className="inline-flex items-center gap-1.5 text-sm"><span className="w-3 h-3 rounded-full bg-success" /> Faible (0–30)</span>
            <span className="inline-flex items-center gap-1.5 text-sm"><span className="w-3 h-3 rounded-full bg-warning" /> Modéré (31–60)</span>
            <span className="inline-flex items-center gap-1.5 text-sm"><span className="w-3 h-3 rounded-full bg-destructive" /> Élevé (61–100)</span>
          </div>
        </div>
        <div id="alertes-critiques">
          <h3 className="text-lg font-semibold mb-3">Alertes critiques</h3>
          <div className="space-y-2">
            {[{ level: "Critical", color: "bg-destructive/10 border-destructive/30 text-destructive", desc: "Action immédiate requise" },
              { level: "Warning", color: "bg-warning/10 border-warning/30 text-warning", desc: "Surveillance nécessaire" },
              { level: "Info", color: "bg-info/10 border-info/30 text-info", desc: "Information à noter" },
            ].map(a => (
              <div key={a.level} className={cn("rounded-lg border px-4 py-2.5 text-sm", a.color)}>
                <strong>{a.level}</strong> — {a.desc}
              </div>
            ))}
          </div>
        </div>
        <div id="gl-posting-engine-cfo">
          <h3 className="text-lg font-semibold mb-3">GL Posting Engine — Vue consolidée</h3>
          <p className="text-muted-foreground mb-3">Le CFO Dashboard intègre un tableau consolidé du moteur de posting GL :</p>
          <div className="rounded-lg border overflow-hidden mb-3">
            <Table aria-label="Documentation — 5" className="w-full text-sm">
              <thead><tr className="bg-muted/50"><th className="text-left p-3 font-medium">Colonne</th><th className="text-left p-3 font-medium">Contenu</th></tr></thead>
              <tbody className="divide-y">
                <tr><td className="p-3 font-medium">Module</td><td className="p-3 text-muted-foreground">Module source (AR, AP, Treasury, Assets, Budget, Projects, Procurement)</td></tr>
                <tr><td className="p-3 font-medium">Pending</td><td className="p-3 text-muted-foreground">Nombre de lots en attente de posting</td></tr>
                <tr><td className="p-3 font-medium">Posted</td><td className="p-3 text-muted-foreground">Nombre de lots postés au GL</td></tr>
                <tr><td className="p-3 font-medium">Total Posted (XOF)</td><td className="p-3 text-muted-foreground">Montant total posté en devise de base</td></tr>
              </tbody>
            </Table>
          </div>
          <div className="space-y-2 text-sm text-muted-foreground">
            <p><strong className="text-foreground">Post All Pending</strong> — Bouton vert permettant de poster tous les lots en attente. Dialogue de confirmation avec montants détaillés.</p>
            <p><strong className="text-foreground">Audit Trail</strong> — Toggle pour afficher/masquer l'historique d'audit complet.</p>
          </div>
        </div>
        <div id="audit-trail-gl">
          <h3 className="text-lg font-semibold mb-3">Audit Trail GL</h3>
          <p className="text-muted-foreground mb-3">Journal immutable sécurisé par <strong className="text-foreground">chaîne de hachage SHA-256</strong> :</p>
          <div className="rounded-lg border overflow-hidden mb-3">
            <Table aria-label="Documentation — 6" className="w-full text-sm">
              <thead><tr className="bg-muted/50"><th className="text-left p-3 font-medium">Champ</th><th className="text-left p-3 font-medium">Description</th></tr></thead>
              <tbody className="divide-y">
                <tr><td className="p-3 font-medium">Timestamp</td><td className="p-3 text-muted-foreground">Date et heure de l'action</td></tr>
                <tr><td className="p-3 font-medium">Batch ID</td><td className="p-3 text-muted-foreground">Identifiant unique du lot</td></tr>
                <tr><td className="p-3 font-medium">Action</td><td className="p-3 text-muted-foreground">Created, Submitted, Approved, Rejected, Posted, Cancelled, Reversed, Rollback</td></tr>
                <tr><td className="p-3 font-medium">User</td><td className="p-3 text-muted-foreground">Utilisateur ayant effectué l'action</td></tr>
                <tr><td className="p-3 font-medium">Hash Chain</td><td className="p-3 text-muted-foreground">Hash SHA-256 courant + référence au hash précédent</td></tr>
              </tbody>
            </Table>
          </div>
          <div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 text-sm">
            <strong className="text-foreground">Rollback</strong> — Les lots postés peuvent être annulés via le bouton ↩. Un dialogue de confirmation crée des écritures compensatoires au GL. L'action est elle-même auditée.
          </div>
        </div>
      </div>
    )
  },
  {
    id: "comptes-clients-ar", title: "4. Comptes Clients (AR)",
    content: (
      <div className="space-y-6">
        <div id="ar-dashboard"><h3 className="text-lg font-semibold mb-2">4.1 Dashboard</h3><p className="text-muted-foreground">KPIs : Total Receivables, Overdue, DSO, Collection Effectiveness Index. Graphique d'aging par tranche.</p></div>
        <div id="ar-transactions">
          <h3 className="text-lg font-semibold mb-3">4.2 Transactions</h3>
          <p className="text-muted-foreground mb-3">Accès : <code className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">/receivables/transactions</code></p>
          <div className="grid grid-cols-2 gap-2">
            {[{ s: "Open", d: "En attente de paiement" }, { s: "Partially Paid", d: "Paiement partiel reçu" }, { s: "Paid", d: "Intégralement réglée" }, { s: "Overdue", d: "Échéance dépassée" }].map(x => (
              <div key={x.s} className="rounded-lg border p-3">
                <span className="font-medium text-sm">{x.s}</span>
                <p className="text-xs text-muted-foreground mt-0.5">{x.d}</p>
              </div>
            ))}
          </div>
        </div>
        <div id="ar-aging">
          <h3 className="text-lg font-semibold mb-3">4.3 Aging Analysis</h3>
          <div className="flex flex-col gap-1.5 text-sm text-muted-foreground">
            <span className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-success" /> Courant (dans les délais)</span>
            <span className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-warning" /> Retard modéré (1–60 jours)</span>
            <span className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-destructive" /> Retard critique (60+ jours)</span>
          </div>
        </div>
        <div id="ar-reporting"><h3 className="text-lg font-semibold mb-2">4.4 Reporting</h3><p className="text-muted-foreground">Rapports analytiques : aging détaillé, performance des collecteurs, tendances mensuelles.</p></div>
        <div id="ar-control"><h3 className="text-lg font-semibold mb-2">4.5 Control</h3><p className="text-muted-foreground">Workflow d'approbation, gestion des limites de crédit, règles de validation.</p></div>
        <div id="ar-settings"><h3 className="text-lg font-semibold mb-2">4.6 Settings</h3><p className="text-muted-foreground">Configuration du module : règles de relance, paramètres de dunning.</p></div>
      </div>
    )
  },
  {
    id: "comptes-fournisseurs-ap", title: "5. Comptes fournisseurs",
    content: (
      <div className="space-y-6">
        <SubPageTable routes={[
          { path: "/payables", name: "Tableau de bord", desc: "Dettes fournisseurs, échéances, factures en approbation" },
          { path: "/payables/transactions", name: "Transactions", desc: "Factures, règlements, approbations, avoirs, comptabilisation" },
          { path: "/suppliers", name: "Données de base", desc: "Fiches fournisseurs, coordonnées bancaires, retenue à la source" },
          { path: "/payables/reporting", name: "Rapports", desc: "Balance âgée, analyse par poste, performance fournisseurs, prévision des paiements, retenues à la source" },
          { path: "/payables/control", name: "Contrôle", desc: "File de validation, seuils d'approbation, dépassements, alertes budget, piste d'audit" },
          { path: "/payables/payment-planning", name: "Planification des paiements", desc: "Échéances à payer cette semaine et ce mois, trésorerie disponible" },
          { path: "/payables/settings", name: "Paramètres", desc: "Général, approbation, numérotation, modes de paiement, devises, retenue à la source, impression, comptabilisation" },
        ]} />
        <div id="ap-fournisseurs">
          <h3 className="text-lg font-semibold mb-2">5.1 Fiche fournisseur</h3>
          <p className="text-muted-foreground">La fiche porte l'identité légale (raison sociale, IFU / NIF, RCCM), la devise, l'Incoterm et le délai par défaut, le jeu de comptes et la catégorie de retenue à la source. Une modification des coordonnées bancaires les marque « non vérifiées ». Une autre personne que l'auteur de la modification doit les vérifier avant tout virement.</p>
        </div>
        <div id="ap-factures">
          <h3 className="text-lg font-semibold mb-2">5.2 Factures fournisseurs</h3>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Saisissez la facture par lignes, ou reprenez les lignes reçues non facturées de la commande.</li>
            <li>Le total de contrôle (TTC du papier) doit égaler le total calculé au moment de la soumission.</li>
            <li>Selon les paramètres, la soumission vérifie la commande, la réception et le rapprochement à trois (quantités et prix, avec tolérance).</li>
            <li>Les niveaux d'approbation suivent les seuils de la société. L'auteur ne peut pas approuver sa propre facture.</li>
            <li>L'approbation passe l'écriture au journal des achats (AC) avec les comptes du paramétrage comptable.</li>
          </ul>
        </div>
        <div id="ap-reglements">
          <h3 className="text-lg font-semibold mb-2">5.3 Règlements, avances et avoirs</h3>
          <p className="text-muted-foreground">« Règlement fournisseur » : choisissez d'abord le fournisseur, puis répartissez le montant sur ses factures ouvertes. Le compte de trésorerie, la devise et la retenue à la source estimée sont affichés. Une avance fournisseur s'impute plus tard sur une facture. Un avoir réduit le reste à payer. Un règlement erroné s'annule avec un motif : rien n'est supprimé.</p>
        </div>
        <div id="ap-parametres">
          <h3 className="text-lg font-semibold mb-2">5.4 Paramètres et contrôle</h3>
          <p className="text-muted-foreground">Chaque règle se paramètre par société et peut être désactivée : commande obligatoire, réception avant facture, rapprochement à trois et tolérances, seuils d'approbation, numérotation, retenue à la source (taux datés, seuil, arrondi). L'écran Contrôle montre la file de validation réelle et la piste d'audit.</p>
        </div>
      </div>
    )
  },
  {
    id: "grand-livre-gl", title: "6. Grand Livre (GL)",
    content: (
      <div className="space-y-6">
        <div id="gl-dashboard">
          <h3 className="text-lg font-semibold mb-3">6.1 Dashboard / Écritures</h3>
          <p className="text-muted-foreground mb-3">Accès : <code className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">/journal</code></p>
          <div className="flex gap-3">
            <span className="inline-flex items-center gap-1.5 text-sm rounded-full px-3 py-1 bg-success/10 text-success dark:text-success border border-success/30">Balanced</span>
            <span className="inline-flex items-center gap-1.5 text-sm rounded-full px-3 py-1 bg-destructive/10 text-destructive border border-destructive/30">Unbalanced</span>
          </div>
        </div>
        <div id="gl-transactions"><h3 className="text-lg font-semibold mb-2">6.2 Transactions</h3><p className="text-muted-foreground">Écritures manuelles et automatiques avec validation en temps réel.</p></div>
        <div id="gl-master-data">
          <h3 className="text-lg font-semibold mb-3">6.3 Plan comptable (Master Data)</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {[{ t: "Arbre hiérarchique", d: "Actifs, Passifs, Capitaux propres, Produits, Charges" },
              { t: "Tableau de détail", d: "Code, Nom, Type, Compte parent, Devise, Statut" },
              { t: "Configuration", d: "Saisies manuelles, TVA, Centre de coût, Département" },
            ].map(x => (
              <div key={x.t} className="rounded-lg border p-3">
                <span className="font-medium text-sm">{x.t}</span>
                <p className="text-xs text-muted-foreground mt-0.5">{x.d}</p>
              </div>
            ))}
          </div>
        </div>
        <div id="gl-reporting"><h3 className="text-lg font-semibold mb-2">6.4 Reporting</h3><p className="text-muted-foreground">Balance générale, compte de résultat, bilan.</p></div>
        <div id="gl-control"><h3 className="text-lg font-semibold mb-2">6.5 Control</h3><p className="text-muted-foreground">Gestion des périodes, clôture, piste d'audit.</p></div>
        <div id="gl-settings"><h3 className="text-lg font-semibold mb-2">6.6 Settings</h3><p className="text-muted-foreground">Configuration GL, comptes par défaut.</p></div>
      </div>
    )
  },
  {
    id: "tresorerie", title: "7. Trésorerie",
    content: (
      <div className="space-y-6">
        <div id="treasury-dashboard">
          <h3 className="text-lg font-semibold mb-3">7.1 Dashboard</h3>
          <p className="text-muted-foreground">Position de trésorerie consolidée multi-banques, graphique 30 jours.</p>
        </div>
        <div id="treasury-transactions">
          <h3 className="text-lg font-semibold mb-3">7.2 Transactions</h3>
          <p className="text-muted-foreground mb-3">Rapprochement bancaire — interface à 3 colonnes :</p>
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg border p-3"><span className="font-medium text-sm">Gauche</span><p className="text-xs text-muted-foreground mt-0.5">Transactions GL</p></div>
            <div className="rounded-lg border p-3"><span className="font-medium text-sm">Centre</span><p className="text-xs text-muted-foreground mt-0.5">Suggestions (score de confiance)</p></div>
            <div className="rounded-lg border p-3"><span className="font-medium text-sm">Droite</span><p className="text-xs text-muted-foreground mt-0.5">Relevé bancaire</p></div>
          </div>
        </div>
        <div id="treasury-master-data"><h3 className="text-lg font-semibold mb-2">7.3 Master Data</h3><p className="text-muted-foreground">Comptes bancaires, contreparties, instruments.</p></div>
        <div id="treasury-reporting">
          <h3 className="text-lg font-semibold mb-3">7.4 Reporting</h3>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li><strong className="text-foreground">4 scénarios</strong> : Optimiste, Base, Pessimiste, Stress</li>
            <li>Prévision 13 semaines avec stress testing</li>
            <li>Forecast vs Actual hebdomadaire</li>
          </ul>
        </div>
        <div id="treasury-control"><h3 className="text-lg font-semibold mb-2">7.5 Control</h3><p className="text-muted-foreground">Contrôles de rapprochement, scoring de confiance.</p></div>
        <div id="treasury-settings"><h3 className="text-lg font-semibold mb-2">7.6 Settings</h3><p className="text-muted-foreground">Paramètres de trésorerie, connectivité bancaire.</p></div>
      </div>
    )
  },
  {
    id: "immobilisations", title: "8. Immobilisations",
    content: (
      <div className="space-y-6">
        <SubPageTable routes={[
          { path: "/assets", name: "Dashboard", desc: "KPIs (VNC, amortissement), répartition par catégorie, alertes" },
          { path: "/assets/transactions", name: "Transactions", desc: "Acquisitions, cessions, réévaluations, GL auto-posting" },
          { path: "/assets/master-data", name: "Master Data", desc: "Registre des actifs, leasing, garanties, maintenance" },
          { path: "/assets/reporting", name: "Reporting", desc: "Tableaux d'amortissement, rapports par catégorie/localisation" },
          { path: "/assets/control", name: "Control", desc: "Alertes fin de vie, intégrité, rapprochement GL" },
          { path: "/assets/settings", name: "Settings", desc: "Méthodes d'amortissement, catégories, mapping GL" },
        ]} />
        <div id="assets-dashboard"><h3 className="text-lg font-semibold mb-2">8.1 Dashboard</h3><p className="text-muted-foreground">KPIs : Valeur Nette Comptable totale, charge d'amortissement, nombre d'actifs. Répartition par catégorie, évolution mensuelle.</p></div>
        <div id="assets-transactions"><h3 className="text-lg font-semibold mb-2">8.2 Transactions</h3><p className="text-muted-foreground">Registre des acquisitions, cessions et réévaluations. Workflow de validation. Journal GL automatique.</p></div>
        <div id="assets-master-data">
          <h3 className="text-lg font-semibold mb-3">8.3 Master Data</h3>
          <div className="rounded-lg border overflow-hidden">
            <Table aria-label="Documentation — 8" className="w-full text-sm">
              <thead><tr className="bg-muted/50"><th className="text-left p-3 font-medium">Champ</th><th className="text-left p-3 font-medium">Description</th></tr></thead>
              <tbody className="divide-y">
                <tr><td className="p-3 font-medium">Code</td><td className="p-3 text-muted-foreground">Identifiant unique (FA-001)</td></tr>
                <tr><td className="p-3 font-medium">Catégorie</td><td className="p-3 text-muted-foreground">IT Equipment, Vehicles, Furniture, Building Equipment</td></tr>
                <tr><td className="p-3 font-medium">Méthode</td><td className="p-3 text-muted-foreground">Linear ou Declining Balance</td></tr>
                <tr><td className="p-3 font-medium">VNC</td><td className="p-3 text-muted-foreground">Coût − Amortissement cumulé</td></tr>
                <tr><td className="p-3 font-medium">Statut</td><td className="p-3 text-muted-foreground">Active, Fully Depreciated, Disposed, Under Maintenance</td></tr>
              </tbody>
            </Table>
          </div>
        </div>
        <div id="assets-reporting">
          <h3 className="text-lg font-semibold mb-3">8.4 Reporting</h3>
          <div className="space-y-3">
            <div className="rounded-lg border p-4 bg-muted/20">
              <h4 className="font-medium mb-1">Méthode linéaire</h4>
              <code className="text-xs font-mono text-primary">Dotation = (Coût − Valeur résiduelle) / Durée d'utilité</code>
            </div>
            <div className="rounded-lg border p-4 bg-muted/20">
              <h4 className="font-medium mb-1">Méthode dégressive</h4>
              <code className="text-xs font-mono text-primary">Dotation = VNC × Taux dégressif (%)</code>
            </div>
          </div>
        </div>
        <div id="assets-control"><h3 className="text-lg font-semibold mb-2">8.5 Control</h3><p className="text-muted-foreground">Alertes fin de vie, maintenance, garantie. Vérifications d'intégrité. Rapprochement GL.</p></div>
        <div id="assets-settings"><h3 className="text-lg font-semibold mb-2">8.6 Settings</h3><p className="text-muted-foreground">Méthodes d'amortissement, catégories, mapping comptes GL, cycles maintenance.</p></div>
      </div>
    )
  },
  {
    id: "budget-previsions", title: "9. Budget & Prévisions",
    content: (
      <div className="space-y-6">
        <SubPageTable routes={[
          { path: "/budget", name: "Dashboard", desc: "Variance KPIs, Budget vs Actual, alertes dépassement" },
          { path: "/budget/transactions", name: "Transactions", desc: "Écritures budgétaires, révisions, historique" },
          { path: "/budget/master-data", name: "Master Data", desc: "Lignes budgétaires par département/entité" },
          { path: "/budget/reporting", name: "Reporting", desc: "Consolidation multi-entity, 4 scénarios, export" },
          { path: "/budget/control", name: "Control", desc: "Alertes dépassement, blocage over-budget, cash flow" },
          { path: "/budget/settings", name: "Settings", desc: "Périodes fiscales, devises, seuils, approbation" },
        ]} />
        <div id="budget-dashboard">
          <h3 className="text-lg font-semibold mb-3">9.1 Dashboard</h3>
          <div className="rounded-lg border overflow-hidden">
            <Table aria-label="Documentation — 9" className="w-full text-sm">
              <thead><tr className="bg-muted/50"><th className="text-left p-3 font-medium">KPI</th><th className="text-left p-3 font-medium">Description</th></tr></thead>
              <tbody className="divide-y">
                <tr><td className="p-3 font-medium">Budget Total</td><td className="p-3 text-muted-foreground">Montant total budgété pour la période</td></tr>
                <tr><td className="p-3 font-medium">Réalisé YTD</td><td className="p-3 text-muted-foreground">Dépenses réelles cumulées</td></tr>
                <tr><td className="p-3 font-medium">Écart Net</td><td className="p-3 text-muted-foreground">Différence budget − réalisé</td></tr>
                <tr><td className="p-3 font-medium">Utilisation</td><td className="p-3 text-muted-foreground">Pourcentage du budget consommé</td></tr>
              </tbody>
            </Table>
          </div>
        </div>
        <div id="budget-transactions"><h3 className="text-lg font-semibold mb-2">9.2 Transactions</h3><p className="text-muted-foreground">Écritures budgétaires, révisions, historique des modifications avec piste d'audit.</p></div>
        <div id="budget-master-data"><h3 className="text-lg font-semibold mb-2">9.3 Master Data</h3><p className="text-muted-foreground">Lignes budgétaires par département et entité. Configuration des enveloppes. Règles d'allocation.</p></div>
        <div id="budget-reporting">
          <h3 className="text-lg font-semibold mb-3">9.4 Reporting & Scénarios</h3>
          <p className="text-muted-foreground mb-2">4 scénarios de prévision :</p>
          <div className="grid grid-cols-2 gap-2">
            {[{ s: "Optimistic", d: "Hypothèses favorables" }, { s: "Base", d: "Scénario central" }, { s: "Pessimistic", d: "Hypothèses défavorables" }, { s: "Stress Test", d: "Conditions extrêmes" }].map(x => (
              <div key={x.s} className="rounded-lg border p-3">
                <span className="font-medium text-sm">{x.s}</span>
                <p className="text-xs text-muted-foreground mt-0.5">{x.d}</p>
              </div>
            ))}
          </div>
        </div>
        <div id="budget-control"><h3 className="text-lg font-semibold mb-2">9.5 Control</h3><p className="text-muted-foreground">Alertes dépassement, contrôle des engagements, blocage automatique si over-budget.</p></div>
        <div id="budget-settings"><h3 className="text-lg font-semibold mb-2">9.6 Settings</h3><p className="text-muted-foreground">Périodes fiscales, devises, seuils d'alerte, règles d'approbation.</p></div>
      </div>
    )
  },
  {
    id: "comptabilite-projet", title: "10. Comptabilité de Projet",
    content: (
      <div className="space-y-6">
        <SubPageTable routes={[
          { path: "/projects", name: "Dashboard", desc: "KPIs marge/WIP/completion, burndown charts" },
          { path: "/projects/transactions", name: "Transactions", desc: "Coûts/revenus par projet, liens GL/AP/AR" },
          { path: "/projects/master-data", name: "Master Data", desc: "Registre projets, équipes, jalons, Kanban" },
          { path: "/projects/reporting", name: "Reporting", desc: "P&L par projet, Gantt, analyse Labor/Materials/Overhead" },
          { path: "/projects/control", name: "Control", desc: "Alertes budget, retards, rapprochement GL" },
          { path: "/projects/settings", name: "Settings", desc: "Catégories coûts, taux horaires, règles GL" },
        ]} />
        <div id="project-dashboard"><h3 className="text-lg font-semibold mb-2">10.1 Dashboard</h3><p className="text-muted-foreground">KPIs : Projets Actifs, Revenu Total, Coûts Totaux, Marge Moyenne. Burndown budgétaire.</p></div>
        <div id="project-transactions"><h3 className="text-lg font-semibold mb-2">10.2 Transactions</h3><p className="text-muted-foreground">Écritures de coûts et revenus par projet. Liens avec GL, AP et AR.</p></div>
        <div id="project-master-data">
          <h3 className="text-lg font-semibold mb-3">10.3 Master Data & Kanban</h3>
          <p className="text-muted-foreground mb-3">Registre des projets avec Kanban board pour le suivi visuel.</p>
          <div className="rounded-lg border overflow-hidden">
            <Table aria-label="Documentation — 10" className="w-full text-sm">
              <thead><tr className="bg-muted/50"><th className="text-left p-3 font-medium">Colonne</th><th className="text-left p-3 font-medium">Description</th></tr></thead>
              <tbody className="divide-y">
                <tr><td className="p-3 font-medium">Projet</td><td className="p-3 text-muted-foreground">Nom et identifiant</td></tr>
                <tr><td className="p-3 font-medium">Client</td><td className="p-3 text-muted-foreground">Client associé</td></tr>
                <tr><td className="p-3 font-medium">Revenu</td><td className="p-3 text-muted-foreground">Montant des revenus</td></tr>
                <tr><td className="p-3 font-medium">Coûts</td><td className="p-3 text-muted-foreground">Montant des dépenses</td></tr>
                <tr><td className="p-3 font-medium">Marge %</td><td className="p-3 text-muted-foreground">Pourcentage de marge</td></tr>
                <tr><td className="p-3 font-medium">Statut</td><td className="p-3 text-muted-foreground">Active, Completed, On Hold</td></tr>
              </tbody>
            </Table>
          </div>
        </div>
        <div id="project-reporting"><h3 className="text-lg font-semibold mb-2">10.4 Reporting & Gantt</h3><p className="text-muted-foreground">P&L par projet, Gantt timeline, analyse Labor vs Materials vs Overhead.</p></div>
        <div id="project-control"><h3 className="text-lg font-semibold mb-2">10.5 Control</h3><p className="text-muted-foreground">Alertes dépassement budget par projet, suivi des retards, rapprochement GL.</p></div>
        <div id="project-settings"><h3 className="text-lg font-semibold mb-2">10.6 Settings</h3><p className="text-muted-foreground">Catégories de coûts, taux horaires, règles de comptabilisation GL.</p></div>
      </div>
    )
  },
  {
    id: "achats-procurement", title: "11. Approvisionnement",
    content: (
      <div className="space-y-6">
        <SubPageTable routes={[
          { path: "/procurement", name: "Tableau de bord", desc: "Demandes et commandes en cours, approbations à traiter" },
          { path: "/procurement/transactions", name: "Transactions", desc: "Demandes d'achat, demandes de prix, commandes, réceptions, retours, réapprovisionnement, suivi des livraisons, dossiers d'import, circuit d'approbation" },
          { path: "/procurement/master-data", name: "Données de base", desc: "Fournisseurs et catalogue fournisseurs (références, prix, délais)" },
          { path: "/procurement/reporting", name: "Rapports", desc: "Dépenses par fournisseur et par catégorie, commandes par mois, délais, taux de livraison à l'heure" },
          { path: "/procurement/control", name: "Contrôle", desc: "Approbations, rapprochement à trois, écarts, délais de traitement" },
          { path: "/procurement/settings", name: "Paramètres", desc: "Général, niveaux d'approbation, contrôles et suivi, rapprochement à trois, délais cibles, impression, comptabilisation" },
        ]} />
        <div id="procurement-cycle">
          <h3 className="text-lg font-semibold mb-2">11.1 Du besoin à la commande</h3>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>La demande d'achat est saisie par lignes, avec l'article du catalogue ou une ligne libre.</li>
            <li>Soumise, elle suit les niveaux d'approbation de la société, dans l'ordre. L'auteur ne peut jamais approuver sa propre pièce. Un refus demande un motif et rend la pièce modifiable.</li>
            <li>Une demande approuvée devient une commande (conversion), ou passe d'abord par une demande de prix.</li>
            <li>Demande de prix : consultez plusieurs fournisseurs, saisissez leurs offres, comparez-les, puis attribuez chaque ligne. Choisir une offre plus chère demande un motif.</li>
          </ul>
        </div>
        <div id="procurement-commande">
          <h3 className="text-lg font-semibold mb-2">11.2 Commande fournisseur</h3>
          <p className="text-muted-foreground">La commande porte la devise, l'Incoterm et la date de livraison prévue, proposés depuis la fiche fournisseur. Le prix d'un article vient du tarif fournisseur et doit être accepté explicitement. Une fois approuvée, la commande s'imprime et peut être archivée en PDF officiel, réimprimé à l'identique. L'accusé de réception du fournisseur et tout report de date sont tracés dans « Suivi des livraisons ».</p>
        </div>
        <div id="procurement-reception">
          <h3 className="text-lg font-semibold mb-2">11.3 Réception et retours</h3>
          <p className="text-muted-foreground">« Nouvelle réception » : choisissez le fournisseur, puis sa commande. Une quantité supérieure au reste à recevoir est refusée. Pour un service, saisissez l'avancement (0,3 sur 1 = 30 %). La réception validée crée les mouvements de stock. Un retour fournisseur se crée depuis une réception validée, avec ou sans remplacement attendu.</p>
        </div>
        <div id="procurement-import">
          <h3 className="text-lg font-semibold mb-2">11.4 Achats internationaux</h3>
          <p className="text-muted-foreground">Une commande est « locale » ou « import ». La nature est proposée automatiquement : un fournisseur d'un autre pays que la société (zone UEMOA comprise, sauf paramètre) donne une commande import. Dans « Commandes fournisseurs », choisissez la vue Toutes, Locales ou Import ; la vue Import montre la devise, l'Incoterm, le dossier et l'arrivée prévue. À l'approbation d'une commande import, le dossier d'import s'ouvre seul, rempli depuis la commande et la fiche fournisseur (transitaire et transport par défaut). Le dossier regroupe les commandes d'une expédition, ses frais (fret, assurance, transit, douane) estimés puis réels, et le suivi de l'expédition. Les frais sont répartis sur les articles reçus pour calculer le coût de revient. La catégorie douanière (TEC) vient des articles : classez les catégories d'articles, ou un article à part, dans Paramètres → Achats internationaux ; elle reste modifiable dans le dossier, et les droits ne sont estimés qu'avec un pays et une catégorie. Les autres réglages sont au même endroit ; le stock en consolidation est dans Rapports.</p>
        </div>
        <div id="procurement-settings">
          <h3 className="text-lg font-semibold mb-2">11.5 Paramètres</h3>
          <p className="text-muted-foreground">Chaque règle est un paramètre de la société, désactivable : demande obligatoire avant commande, seuils et niveaux d'approbation, double contrôle des coordonnées bancaires, délai de grâce du suivi, réception de service par une autre personne, rapprochement à trois, mentions et signatures imprimées.</p>
        </div>
      </div>
    )
  },
  {
    id: "stocks", title: "12. Stocks",
    content: (
      <div className="space-y-6">
        <SubPageTable routes={[
          { path: "/inventory", name: "Tableau de bord", desc: "Vue d'ensemble, articles sous leur seuil, valeur par dépôt" },
          { path: "/inventory/transactions", name: "Transactions", desc: "Mouvements, transferts, ajustements et inventaires, inventaires physiques, tournant ABC, équipements, comptabilisation" },
          { path: "/inventory/master-data", name: "Données de base", desc: "Articles, dépôts, règles de réapprovisionnement" },
          { path: "/inventory/reporting", name: "Rapports", desc: "Valorisation, rotation et vieillissement, analyse ABC, clôtures, historique des exports" },
          { path: "/inventory/control", name: "Contrôle", desc: "Contrôle et clôture des périodes de stock" },
          { path: "/inventory/settings", name: "Paramètres", desc: "Traitement, catalogue, inventaires, documents, comptabilité, droits" },
        ]} />
        <div id="stock-articles">
          <h3 className="text-lg font-semibold mb-2">12.1 Articles et catalogue</h3>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Le code de l'article est attribué à l'enregistrement par la série de sa catégorie, ou par la série par défaut. Il n'est pas à inventer.</li>
            <li>La catégorie propose l'unité, le type, la série, le dépôt et le jeu de comptes. Vérifiez ces valeurs dans l'aperçu, puis cliquez sur « Appliquer les valeurs de la catégorie ».</li>
            <li>Le type d'article est <strong className="text-foreground">stocké</strong>, <strong className="text-foreground">non stocké</strong> ou <strong className="text-foreground">service</strong>. Seul un article stocké crée des mouvements de stock.</li>
            <li>La quantité en stock et le coût moyen sont calculés par les mouvements. Ils ne se saisissent pas sur la fiche.</li>
            <li>La fiche porte un prix d'achat de référence et un prix de vente avec sa devise.</li>
            <li>Sélectionnez plusieurs articles pour les modifier en lot ou les exporter en CSV. Un lot est appliqué en entier, ou pas du tout si une fiche est invalide.</li>
          </ul>
        </div>
        <div id="stock-import">
          <h3 className="text-lg font-semibold mb-2">12.2 Import des articles</h3>
          <p className="text-muted-foreground">Dans Données de base, cliquez sur « Importer des articles ». Faites correspondre les colonnes du fichier, choisissez le format des nombres et contrôlez la devise. L'aperçu montre les erreurs avant l'application. Chaque lot compte au plus 500 lignes et s'applique en entier ou pas du tout. Les quantités en stock ne s'importent pas ici : passez par un ajustement de stock.</p>
        </div>
        <div id="stock-mouvements">
          <h3 className="text-lg font-semibold mb-2">12.3 Mouvements, transferts et ajustements</h3>
          <p className="text-muted-foreground">Les réceptions, livraisons et retours créent leurs mouvements automatiquement. Un ajustement de stock demande un motif si le paramètre l'exige. Un transfert déplace une quantité d'un dépôt à un autre de la même société. Cliquez sur un mouvement pour en consulter le détail.</p>
        </div>
        <div id="stock-inventaires">
          <h3 className="text-lg font-semibold mb-2">12.4 Inventaires physiques</h3>
          <p className="text-muted-foreground">Le comptage se fait à l'aveugle : le compteur ne voit pas la quantité attendue. Le dépôt est figé pendant la campagne. Une autre personne que le compteur contrôle les écarts. Les seuils de recomptage se définissent dans Paramètres. La validation enregistre les écarts comme mouvements de stock.</p>
        </div>
        <div id="stock-reappro">
          <h3 className="text-lg font-semibold mb-2">12.5 Réapprovisionnement</h3>
          <p className="text-muted-foreground">Définissez les règles par article et par dépôt dans Données de base. La projection tient compte du stock, des commandes en cours et des réservations. Calculez les propositions dans Approvisionnement, puis convertissez-les en demandes d'achat brouillon.</p>
        </div>
        <div id="stock-equipements">
          <h3 className="text-lg font-semibold mb-2">12.6 Équipements</h3>
          <p className="text-muted-foreground">Le registre des équipements suit chaque matériel et son journal de garde : remise, restitution, changement de détenteur, inspection. Un matériel issu du stock est rangé dans un dépôt à usage « Parc de garde ». Un équipement peut être relié à une immobilisation existante.</p>
        </div>
        <div id="stock-prix">
          <h3 className="text-lg font-semibold mb-2">12.7 Articles dans les achats et les ventes</h3>
          <p className="text-muted-foreground">Dans une demande d'achat, une commande, un devis ou une facture, choisissez l'article dans la ligne. QERP propose le tarif du fournisseur ou le prix de vente de base. Vous acceptez ce prix explicitement. Sans tarif applicable, le prix reste vide jusqu'à votre décision. Un prix modifié à la main est enregistré comme prix manuel.</p>
        </div>
        <div id="stock-parametres">
          <h3 className="text-lg font-semibold mb-2">12.8 Comptabilisation et paramètres</h3>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li><strong className="text-foreground">Inventaire permanent</strong> : chaque mouvement passe une écriture stock / variation de stock (SYSCOHADA 311 / 6031).</li>
            <li><strong className="text-foreground">Inventaire intermittent</strong> : aucune écriture par mouvement.</li>
            <li>Le stock d'un dépôt de transit ou de consolidation reste en compte 381 jusqu'à son transfert vers un dépôt de la société.</li>
            <li>Les unités, catégories et séries de numérotation se gèrent dans Paramètres, onglet catalogue. Chaque action demande le droit correspondant du catalogue des droits.</li>
          </ul>
        </div>
      </div>
    )
  },
  {
    id: "maintenance", title: "13. Maintenance",
    content: (
      <div className="space-y-6">
        <SubPageTable routes={[
          { path: "/maintenance", name: "Tableau de bord", desc: "Ordres dont le début prévu est dépassé" },
          { path: "/maintenance/transactions", name: "Transactions", desc: "Onglets Notifications, Ordres de travail, Préventif, Planification" },
          { path: "/maintenance/master-data", name: "Données de base", desc: "Emplacements fonctionnels, équipements, postes de travail, classes, gammes, calendriers" },
          { path: "/maintenance/reporting", name: "Rapports", desc: "Indicateurs (MTTR, MTBF, disponibilité), coûts prévus et réels, Pareto des défaillances, export des ordres" },
          { path: "/maintenance/control", name: "Contrôle", desc: "Ordres en retard, notifications non traitées, écarts d'heures, séparation des tâches" },
          { path: "/maintenance/settings", name: "Paramètres", desc: "Libération, préventif, clôture, comptabilisation, temps d'ouverture, planning figé, référentiels" },
        ]} />
        <p className="text-muted-foreground">Le module doit être actif pour la société (Administration → Modules). Rien n'est prérempli : référentiels, calendriers, gammes et comptes sont saisis par la société. Les équipements viennent du registre Stocks → Données de base → Matériel ; la maintenance les décrit et en suit l'historique. Guide complet : <code>docs/guides/guide-utilisateur-maintenance.md</code> (anglais : <code>user-guide-maintenance.en.md</code>).</p>
        <div id="maint-droits">
          <h3 className="text-lg font-semibold mb-2">13.1 Droits</h3>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Par défaut, seul l'administrateur a les droits <code>maintenance.*</code> : créez des rôles sur mesure (technicien, préparateur, responsable) dans Paramètres → Rôles et autorisations.</li>
            <li><strong className="text-foreground">Déclarer</strong> (notify), <strong className="text-foreground">préparer</strong> (plan), <strong className="text-foreground">libérer</strong> (release), <strong className="text-foreground">exécuter</strong> (execute : pièces et temps), <strong className="text-foreground">clôturer</strong> (close), <strong className="text-foreground">clôturer financièrement</strong> (financial_close).</li>
            <li>Données de base (master_data), ingénierie (engineering : gammes, classes, postes, calendriers), préventif (preventive), relevés (measure), approbation du planning figé (approve_baseline), rapports (reports), export (export), paramètres (settings).</li>
            <li>Séparation des tâches : l'auteur d'un ordre ne peut pas le libérer ; l'auteur d'un planning figé ne peut pas l'approuver si le paramètre l'exige.</li>
          </ul>
        </div>
        <div id="maint-parametres">
          <h3 className="text-lg font-semibold mb-2">13.2 Paramétrer le module</h3>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Libération des ordres : par une autre personne que l'auteur (activé par défaut).</li>
            <li>Préventif et clôture : horizon d'appel, tolérance, contrôles de fin d'intervention obligatoires avant la clôture technique.</li>
            <li>Comptabilisation : compte de charge et compte de contrepartie de la main-d'œuvre ; compte des pièces consommées (vide = variation de stock ; le changer exige aussi le droit sur le plan comptable). Si le plan remplace un de ces comptes, le paramétrage suit le nouveau compte.</li>
            <li>Disponibilité : heures d'ouverture par jour ouvré, calendrier d'ouverture, approbation du planning figé par un tiers.</li>
            <li>Référentiels : symptômes, causes, dommages, parties d'objet, motifs de refus et de report.</li>
          </ul>
        </div>
        <div id="maint-donnees">
          <h3 className="text-lg font-semibold mb-2">13.3 Données de base</h3>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Emplacements fonctionnels en arborescence, importables depuis Excel.</li>
            <li>Équipements : « Décrire » (emplacement, parent, criticité, classe), « Fiche » (mise en service, installation, démontage, déclassement), « Historique », étiquettes QR et « Identifier » par code.</li>
            <li>Postes de travail (effectif, heures par jour, taux horaire), classes et caractéristiques, gammes versionnées (seule une version libérée s'applique), calendriers et exceptions datées.</li>
          </ul>
        </div>
        <div id="maint-ordres">
          <h3 className="text-lg font-semibold mb-2">13.4 Notifications et ordres de travail</h3>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Une anomalie se déclare depuis un poste ou un téléphone ; le préparateur la qualifie, la refuse avec un motif ou crée l'ordre.</li>
            <li>Ordre : Brouillon → Libéré → En cours → Clôturé techniquement, ou Annulé avec motif. Préparation : opérations, heures, pièces, prestations ; une gamme peut être appliquée.</li>
            <li>« Demander l'achat » crée une demande d'achat brouillon pour les pièces manquantes et les prestations, sans doublon.</li>
            <li>Exécution : sortie et retour de pièces (mouvement de stock et écriture avec la section analytique de l'ordre), temps réels et contre-passation, contrôles, pièces jointes, confirmation finale.</li>
            <li>Clôture technique (compte rendu, cause, état de l'équipement), puis clôture financière : coûts figés et, si paramétré, main-d'œuvre comptabilisée.</li>
          </ul>
        </div>
        <div id="maint-preventif">
          <h3 className="text-lg font-semibold mb-2">13.5 Préventif et planification</h3>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Stratégies et plans calendaires ou au compteur, simulation des appels ; un relevé de compteur crée l'ordre dû une seule fois ; alertes de seuil.</li>
            <li>Gantt des ordres (souris ou clavier), conflits de capacité et de calendrier, report motivé, arrêts planifiés, planning figé comparé au réalisé.</li>
          </ul>
        </div>
        <div id="maint-suivi">
          <h3 className="text-lg font-semibold mb-2">13.6 Rapports et contrôle</h3>
          <p className="text-muted-foreground">Carnet d'ordres, respect du préventif, MTTR, MTBF, disponibilité rapportée au temps d'ouverture, coûts prévus et réels par ordre, Pareto des défaillances. Un indicateur sans données affiche « non disponible », jamais zéro. Le contrôle liste les ordres en retard, les notifications non traitées et les écarts d'heures des ordres clôturés.</p>
        </div>
      </div>
    )
  },
  {
    id: "rh-paie", title: "14. RH et paie",
    content: (
      <div className="space-y-6">
        <SubPageTable routes={[
          { path: "/hr", name: "Tableau de bord", desc: "Effectif, masse salariale, cycles à traiter, alertes" },
          { path: "/hr/transactions", name: "Saisie de paie", desc: "Créer un cycle de paie et suivre les cycles en cours" },
          { path: "/hr/payroll", name: "Cycles de paie", desc: "Liste des cycles, filtres, export, ouverture d'un cycle" },
          { path: "/hr/time", name: "Temps et absences", desc: "Congés, absences, heures supplémentaires, soldes, jours fériés" },
          { path: "/hr/payments", name: "Paiement des salaires", desc: "Lots de paiement, fichier bancaire, retours, avances" },
          { path: "/hr/employees", name: "Données de base", desc: "Salariés, import, mouvements, contrats" },
          { path: "/hr/reporting", name: "Rapports", desc: "Registre de paie, paie par département, exports" },
          { path: "/hr/control", name: "Contrôle", desc: "Équilibre des écritures de paie" },
          { path: "/hr/me", name: "Mon espace RH", desc: "Le salarié demande ses congés et voit ses soldes" },
          { path: "/hr/settings", name: "Paramètres", desc: "Règles de paie, rubriques, sorties, comptabilisation, référentiels" },
        ]} />
        <p className="text-muted-foreground">Aucun taux légal n'est préenregistré : cotisations, tranches d'impôt, jours fériés et indemnités de sortie sont saisis par la société avec leur source officielle, puis validés par une autre personne. Sans validation, aucun calcul n'est possible. Guide complet : <code>docs/guides/guide-utilisateur-rh-paie.md</code> (anglais : <code>user-guide-hr-payroll.en.md</code>).</p>
        <div id="rh-roles">
          <h3 className="text-lg font-semibold mb-2">14.1 Rôles et droits</h3>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li><strong className="text-foreground">Gestionnaire RH</strong> : salariés, mouvements, congés, création d'un cycle. Ne voit pas les montants.</li>
            <li><strong className="text-foreground">Approbateur RH</strong> : approuve mouvements, congés, cycles et lots de paiement.</li>
            <li><strong className="text-foreground">Gestionnaire de paie</strong> : exécute la paie, gère rémunérations et banques, prépare les lots de paiement.</li>
            <li><strong className="text-foreground">Auditeur RH</strong> : consulte tout, sans rien modifier. <strong className="text-foreground">Administrateur RH</strong> : tous les droits RH.</li>
            <li>Séparation des tâches : l'auteur d'un cycle, d'une variable, d'un mouvement, d'un congé ou d'une règle ne peut pas l'approuver.</li>
            <li>Les droits se donnent dans Paramètres → Rôles et autorisations ; un rôle sur mesure se construit à partir du catalogue.</li>
          </ul>
        </div>
        <div id="rh-parametres">
          <h3 className="text-lg font-semibold mb-2">14.2 Paramétrer la société</h3>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Référentiels et mouvements : types de contrat, services, postes, catégories, types et motifs de mouvement.</li>
            <li>Règles de paie : pays, devise, cotisations et plafonds, tranches d'impôt, prorata, date d'effet, source ; puis « Confirmer les barèmes » par une autre personne.</li>
            <li>Rubriques : gains, retenues, charges employeur ; montant fixe, % d'une base, quantité × taux, barème ou formule (bouton « Tester la formule »).</li>
            <li>Comptabilisation : comptes de salaires, charges, rémunérations dues, organismes sociaux, impôt. Un compte manquant bloque la comptabilisation.</li>
            <li>Matricules, avances sur salaire, contrats et échéances, règles de sortie : chacun dans son onglet.</li>
          </ul>
        </div>
        <div id="rh-salaries">
          <h3 className="text-lg font-semibold mb-2">14.3 Salariés et mouvements</h3>
          <p className="text-muted-foreground">Créez le salarié (contrat, service, poste, devise, salaire, mode de règlement) ou importez un fichier : l'import est simulé et les erreurs sont listées avant confirmation. Tout changement (salaire, poste, suspension, départ) passe par un mouvement daté, soumis puis approuvé par une autre personne. La paie d'un mois utilise l'état valable ce mois-là.</p>
        </div>
        <div id="rh-conges">
          <h3 className="text-lg font-semibold mb-2">14.4 Congés et absences</h3>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Créez les types (jour ou heure, ouvrés ou calendaires, solde, acquisition mensuelle, rubrique de paie, libre-service, mode d'approbation) et les jours fériés.</li>
            <li>Le salarié demande dans « Mon espace RH » ; les RH peuvent saisir pour lui. Une demande porte sur un seul mois.</li>
            <li>Soldes : « Acquérir les congés du mois » et « Ajuster le solde » avec un motif.</li>
            <li>Dans le cycle, « Reprendre les temps approuvés » fait passer les demandes approuvées en paie.</li>
          </ul>
        </div>
        <div id="rh-cycle">
          <h3 className="text-lg font-semibold mb-2">14.5 Cycle de paie</h3>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Nouveau cycle (période, date de paie), puis reprise des temps et saisie des variables du mois ; chaque variable est approuvée par une autre personne.</li>
            <li>« Générer les lignes » calcule chaque salarié actif ; contrôlez les lignes, le bulletin PDF et l'aperçu de l'écriture (débit = crédit).</li>
            <li>Le précontrôle est obligatoire ; il bloque si une donnée a changé depuis le calcul.</li>
            <li>Approbation par une autre personne, puis comptabilisation au journal de paie. Une erreur se corrige par contrepassation ou par un cycle de régularisation.</li>
          </ul>
        </div>
        <div id="rh-paiement">
          <h3 className="text-lg font-semibold mb-2">14.6 Paiement des salaires</h3>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Une fois : décrivez le format de fichier de votre banque (colonnes, séparateur, encodage, dates, décimales).</li>
            <li>Préparez le lot (cycle comptabilisé, mode de règlement, compte payeur), faites-le approuver, générez le fichier, puis saisissez les retours de la banque (payé / rejeté).</li>
            <li>Un règlement confirmé passe l'écriture et la trésorerie ; une ligne rejetée reste due et se paie dans un nouveau lot.</li>
            <li>Avances : demande, approbation, paiement, puis « Proposer la retenue » dans un cycle brouillon.</li>
          </ul>
        </div>
        <div id="rh-sortie">
          <h3 className="text-lg font-semibold mb-2">14.7 Sortie d'un salarié</h3>
          <p className="text-muted-foreground">Paramétrez une fois les règles de sortie (indemnité de congés non pris, jours par mois, indemnité de départ par tranches d'ancienneté, motifs, source) et faites-les valider par une autre personne. Au départ : mouvement approuvé, puis panneau « Solde de tout compte » dans le cycle du dernier mois ; les montants deviennent des variables à approuver, puis le cycle suit son circuit normal.</p>
        </div>
      </div>
    )
  },
  {
    id: "gestion-risques", title: "15. Gestion des Risques",
    content: (
      <div className="space-y-6">
        <SubPageTable routes={[
          { path: "/risk", name: "Dashboard", desc: "KPIs score/critiques, radar chart, heat map" },
          { path: "/risk/transactions", name: "Transactions", desc: "Événements de risque, incidents, actions correctives" },
          { path: "/risk/master-data", name: "Master Data", desc: "Catalogue risques, propriétaires, mitigation" },
          { path: "/risk/reporting", name: "Reporting", desc: "Évolution scores, stress testing, rapports" },
          { path: "/risk/control", name: "Control", desc: "Suivi mitigation, alertes SLA, escalades" },
          { path: "/risk/settings", name: "Settings", desc: "Matrices impact/probabilité, seuils, notifications" },
        ]} />
        <div id="risk-dashboard"><h3 className="text-lg font-semibold mb-2">15.1 Dashboard</h3><p className="text-muted-foreground">KPIs : Risques Totaux, Critiques/Élevés, Score Moyen, % Mitigés. Radar chart et heat map.</p></div>
        <div id="risk-transactions"><h3 className="text-lg font-semibold mb-2">15.2 Transactions</h3><p className="text-muted-foreground">Registre des événements de risque, incidents, actions correctives.</p></div>
        <div id="risk-master-data">
          <h3 className="text-lg font-semibold mb-3">15.3 Master Data</h3>
          <div className="rounded-lg border overflow-hidden">
            <Table aria-label="Documentation — 13" className="w-full text-sm">
              <thead><tr className="bg-muted/50"><th className="text-left p-3 font-medium">Colonne</th><th className="text-left p-3 font-medium">Description</th></tr></thead>
              <tbody className="divide-y">
                <tr><td className="p-3 font-medium">Risque</td><td className="p-3 text-muted-foreground">Nom et description</td></tr>
                <tr><td className="p-3 font-medium">Catégorie</td><td className="p-3 text-muted-foreground">Financial, Operational, Compliance</td></tr>
                <tr><td className="p-3 font-medium">Probabilité</td><td className="p-3 text-muted-foreground">Low, Medium, High</td></tr>
                <tr><td className="p-3 font-medium">Impact</td><td className="p-3 text-muted-foreground">Low, Medium, High, Critical</td></tr>
                <tr><td className="p-3 font-medium">Score</td><td className="p-3 text-muted-foreground">Probabilité × Impact (0–100)</td></tr>
                <tr><td className="p-3 font-medium">Propriétaire</td><td className="p-3 text-muted-foreground">Responsable de la mitigation</td></tr>
              </tbody>
            </Table>
          </div>
        </div>
        <div id="risk-reporting"><h3 className="text-lg font-semibold mb-2">15.4 Reporting</h3><p className="text-muted-foreground">Évolution des scores, stress testing, rapports par catégorie et entité.</p></div>
        <div id="risk-control"><h3 className="text-lg font-semibold mb-2">15.5 Control</h3><p className="text-muted-foreground">Suivi des plans de mitigation, alertes SLA, gestion des escalades.</p></div>
        <div id="risk-settings"><h3 className="text-lg font-semibold mb-2">15.6 Settings</h3><p className="text-muted-foreground">Matrices impact/probabilité, seuils, catégories, règles de notification.</p></div>
      </div>
    )
  },
  {
    id: "conformite-audit", title: "16. Conformité & Audit Interne",
    content: (
      <div className="space-y-6">
        <SubPageTable routes={[
          { path: "/compliance", name: "Dashboard", desc: "KPIs effectiveness/findings, tendances" },
          { path: "/compliance/transactions", name: "Transactions", desc: "Log tests de contrôle, résultats, historique" },
          { path: "/compliance/master-data", name: "Master Data", desc: "Catalogue contrôles, frameworks SOX/IFRS" },
          { path: "/compliance/reporting", name: "Reporting", desc: "Rapports audit, gap analysis, tendances" },
          { path: "/compliance/control", name: "Control", desc: "Findings, remédiation, conflits SoD" },
          { path: "/compliance/settings", name: "Settings", desc: "Frameworks actifs, fréquences, seuils" },
        ]} />
        <div id="compliance-dashboard"><h3 className="text-lg font-semibold mb-2">16.1 Dashboard</h3><p className="text-muted-foreground">KPIs : Efficacité des contrôles (%), Constats ouverts. Tendances de conformité.</p></div>
        <div id="compliance-transactions"><h3 className="text-lg font-semibold mb-2">16.2 Transactions</h3><p className="text-muted-foreground">Log des exécutions de tests de contrôle, résultats, historique.</p></div>
        <div id="compliance-master-data"><h3 className="text-lg font-semibold mb-2">16.3 Master Data</h3><p className="text-muted-foreground">Catalogue contrôles internes, référentiels (SOX, IFRS, ISO 27001), mapping responsables.</p></div>
        <div id="compliance-reporting"><h3 className="text-lg font-semibold mb-2">16.4 Reporting</h3><p className="text-muted-foreground">Rapports d'audit, tendances conformité, gap analysis, progression des remédiations.</p></div>
        <div id="compliance-control">
          <h3 className="text-lg font-semibold mb-3">16.5 Control</h3>
          <p className="text-muted-foreground mb-3">Registre des constats d'audit avec suivi de remédiation et détection SoD.</p>
          <div className="grid grid-cols-2 gap-2">
            {[{ s: "Critical", c: "border-destructive/30 bg-destructive/5" }, { s: "High", c: "border-warning/30 bg-warning/5" },
              { s: "Medium", c: "border-warning/30 bg-warning/5" }, { s: "Low", c: "border-info/30 bg-info/5" }].map(x => (
              <div key={x.s} className={cn("rounded-lg border p-2.5 text-center text-sm font-medium", x.c)}>{x.s}</div>
            ))}
          </div>
        </div>
        <div id="compliance-settings"><h3 className="text-lg font-semibold mb-2">16.6 Settings</h3><p className="text-muted-foreground">Référentiels actifs, fréquences de test, seuils, notifications.</p></div>
      </div>
    )
  },
  {
    id: "centre-de-reporting", title: "17. Centre de Reporting",
    content: (
      <div className="space-y-6">
        <p className="text-muted-foreground">Accès : <code className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">/reports</code></p>
        <div className="rounded-lg border overflow-hidden">
          <Table aria-label="Documentation — 14" className="w-full text-sm">
            <thead><tr className="bg-muted/50"><th className="text-left p-3 font-medium">Rapport</th><th className="text-left p-3 font-medium">Description</th></tr></thead>
            <tbody className="divide-y">
              <tr><td className="p-3 font-medium">Bilan</td><td className="p-3 text-muted-foreground">Actifs / Passifs / Capitaux propres avec comparatif N-1</td></tr>
              <tr><td className="p-3 font-medium">Compte de résultat</td><td className="p-3 text-muted-foreground">Produits vs Charges avec graphique trimestriel</td></tr>
              <tr><td className="p-3 font-medium">Balance générale</td><td className="p-3 text-muted-foreground">Débit / Crédit avec indicateur d'équilibre</td></tr>
              <tr><td className="p-3 font-medium">Balance analytique</td><td className="p-3 text-muted-foreground">Par centre de coût, département, projet ou région</td></tr>
            </tbody>
          </Table>
        </div>
        <p className="text-muted-foreground text-sm">
          Fonctionnalités : Filtres globaux, versioning (Actual/Budget/Forecast), consolidation multi-entité, export PDF/Excel/Print.
        </p>
      </div>
    )
  },
  {
    id: "administration", title: "18. Administration",
    content: (
      <div className="space-y-6">
        <p className="text-muted-foreground">Accès : <code className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">/settings</code></p>
        <div id="workflow-engine">
          <h3 className="text-lg font-semibold mb-3">Moteur de workflow</h3>
          <ul className="space-y-1.5 text-muted-foreground ml-2">
            <li className="flex items-start gap-2"><span className="text-primary">•</span>Conditions multi-variables (montant, devise, centre de coût, département)</li>
            <li className="flex items-start gap-2"><span className="text-primary">•</span>Combinateurs AND / OR pour logique complexe</li>
            <li className="flex items-start gap-2"><span className="text-primary">•</span>Délégation temporaire d'approbateurs</li>
            <li className="flex items-start gap-2"><span className="text-primary">•</span>Escalade conditionnelle selon SLA</li>
            <li className="flex items-start gap-2"><span className="text-primary">•</span>Simulation dry-run avant activation</li>
          </ul>
        </div>
        <div id="permissions">
          <h3 className="text-lg font-semibold mb-3">Matrice de permissions (RBAC)</h3>
          <div className="rounded-lg border overflow-hidden">
            <Table aria-label="Documentation — 15" className="w-full text-sm">
              <thead><tr className="bg-muted/50"><th className="text-left p-3 font-medium">Permission</th><th className="text-left p-3 font-medium">Description</th></tr></thead>
              <tbody className="divide-y">
                <tr><td className="p-3 font-medium">Read</td><td className="p-3 text-muted-foreground">Consulter les données</td></tr>
                <tr><td className="p-3 font-medium">Create</td><td className="p-3 text-muted-foreground">Créer de nouveaux enregistrements</td></tr>
                <tr><td className="p-3 font-medium">Edit</td><td className="p-3 text-muted-foreground">Modifier des enregistrements existants</td></tr>
                <tr><td className="p-3 font-medium">Validate</td><td className="p-3 text-muted-foreground">Approuver / rejeter</td></tr>
                <tr><td className="p-3 font-medium">Delete</td><td className="p-3 text-muted-foreground">Supprimer (avec traçabilité)</td></tr>
                <tr><td className="p-3 font-medium">Export</td><td className="p-3 text-muted-foreground">Exporter les données</td></tr>
              </tbody>
            </Table>
          </div>
          <p className="text-muted-foreground mt-2 text-sm"><strong className="text-foreground">Détection SoD</strong> : Identification automatique des conflits de séparation des tâches.</p>
        </div>
        <div id="audit-conformite">
          <h3 className="text-lg font-semibold mb-3">Audit & Conformité</h3>
          <p className="text-muted-foreground">Journal d'audit inviolable avec horodatage, adresse IP, chaîne de hachage SHA-256.</p>
        </div>
      </div>
    )
  },
  {
    id: "module-manager", title: "19. Gestionnaire de Modules",
    content: (
      <div className="space-y-6">
        <p className="text-muted-foreground">Accès : <code className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">/admin/modules</code></p>
        <div id="tenant-selector">
          <h3 className="text-lg font-semibold mb-3">Sélecteur de tenant</h3>
          <p className="text-muted-foreground">Basculer entre entités pour voir l'état des modules et licences.</p>
        </div>
        <div id="license-management">
          <h3 className="text-lg font-semibold mb-3">Gestion des licences</h3>
          <div className="rounded-lg border overflow-hidden">
            <Table aria-label="Documentation — 16" className="w-full text-sm">
              <thead><tr className="bg-muted/50"><th className="text-left p-3 font-medium">Module</th><th className="text-left p-3 font-medium">Starter</th><th className="text-left p-3 font-medium">Professional</th><th className="text-left p-3 font-medium">Enterprise</th></tr></thead>
              <tbody className="divide-y">
                <tr><td className="p-3">Grand Livre</td><td className="p-3">✅</td><td className="p-3">✅</td><td className="p-3">✅</td></tr>
                <tr><td className="p-3">Comptes Clients</td><td className="p-3">✅</td><td className="p-3">✅</td><td className="p-3">✅</td></tr>
                <tr><td className="p-3">Comptes Fournisseurs</td><td className="p-3">✅</td><td className="p-3">✅</td><td className="p-3">✅</td></tr>
                <tr><td className="p-3">Trésorerie</td><td className="p-3">❌</td><td className="p-3">✅</td><td className="p-3">✅</td></tr>
                <tr><td className="p-3">Immobilisations</td><td className="p-3">❌</td><td className="p-3">✅</td><td className="p-3">✅</td></tr>
                <tr><td className="p-3">Budget & Prévisions</td><td className="p-3">❌</td><td className="p-3">✅</td><td className="p-3">✅</td></tr>
                <tr><td className="p-3">Comptabilité de Projet</td><td className="p-3">❌</td><td className="p-3">❌</td><td className="p-3">✅</td></tr>
                <tr><td className="p-3">Gestion des Risques</td><td className="p-3">❌</td><td className="p-3">❌</td><td className="p-3">✅</td></tr>
                <tr><td className="p-3">Conformité</td><td className="p-3">❌</td><td className="p-3">❌</td><td className="p-3">✅</td></tr>
                <tr><td className="p-3">Achats</td><td className="p-3">❌</td><td className="p-3">✅</td><td className="p-3">✅</td></tr>
              </tbody>
            </Table>
          </div>
        </div>
        <div id="module-dependencies">
          <h3 className="text-lg font-semibold mb-3">Dépendances entre modules</h3>
          <ul className="space-y-1.5 text-muted-foreground ml-2">
            <li><strong className="text-foreground">AR / AP</strong> → nécessite GL</li>
            <li><strong className="text-foreground">Trésorerie</strong> → nécessite GL</li>
            <li><strong className="text-foreground">Immobilisations</strong> → nécessite GL</li>
            <li><strong className="text-foreground">Budget</strong> → nécessite GL</li>
            <li><strong className="text-foreground">Comptabilité de Projet</strong> → nécessite GL + AR + AP</li>
            <li><strong className="text-foreground">Achats</strong> → nécessite AP</li>
            <li><strong className="text-foreground">Risques / Conformité</strong> → autonomes</li>
          </ul>
        </div>
      </div>
    )
  },
  {
    id: "faq", title: "20. FAQ",
    content: (
      <div className="space-y-4">
        {[
          { q: "Comment changer de module ?", a: "Utilisez la sidebar. Cliquez sur le module pour déplier ses 6 sous-menus (Dashboard, Transactions, Master Data, Reporting, Control, Settings)." },
          { q: "Comment exporter des données ?", a: "Chaque tableau a un bouton Export en haut à droite. Formats : CSV et PDF." },
          { q: "Comment filtrer les données ?", a: "Utilisez la barre de filtres au-dessus du tableau. Les filtres sont cumulatifs (AND). Un badge indique les filtres actifs." },
          { q: "Comment trier les données ?", a: "Cliquez sur l'en-tête d'une colonne. Flèche ▲/▼ = direction du tri." },
          { q: "Que signifient les couleurs ?", a: "🟢 Vert = positif (payé, équilibré). 🟡 Jaune = attention (retard modéré). 🔴 Rouge = action urgente (critique, bloqué)." },
          { q: "Comment fonctionne le score de risque ?", a: "Score 0–100 calculé à partir de : liquidité, aging, conformité, tendance des flux." },
          { q: "Comment activer un module ?", a: "Accédez à /admin/modules, sélectionnez le tenant, cliquez Activate. Le système vérifie licences et dépendances." },
          { q: "Où trouver les sous-pages d'un module ?", a: "Chaque module a 6 sous-pages dans la sidebar : Dashboard, Transactions, Master Data, Reporting, Control, Settings." },
          { q: "Comment fonctionne le workflow d'approbation Procurement ?", a: "4 niveaux (L1-L4) basés sur le montant. L1 < 5K, L2 5-25K, L3 25-100K, L4 > 100K." },
          { q: "Quels scénarios budgétaires sont disponibles ?", a: "4 scénarios : Optimistic, Base, Pessimistic et Stress Test, chacun avec des hypothèses distinctes." },
        ].map(faq => (
          <div key={faq.q} className="rounded-lg border p-4">
            <h4 className="font-medium text-sm mb-1">{faq.q}</h4>
            <p className="text-sm text-muted-foreground">{faq.a}</p>
          </div>
        ))}
      </div>
    )
  },
];

/* ── Main component ── */
const Documentation = () => {
  const [activeSection, setActiveSection] = useState("introduction");
  const [tocSearch, setTocSearch] = useState("");
  const sectionRefs = useRef<Map<string, HTMLElement>>(new Map());

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setActiveSection(entry.target.id);
          }
        });
      },
      { rootMargin: "-20% 0px -60% 0px", threshold: 0.1 }
    );

    sectionRefs.current.forEach((element) => {
      observer.observe(element);
    });

    return () => observer.disconnect();
  }, []);

  const scrollToSection = (id: string) => {
    const element = sectionRefs.current.get(id);
    if (element) {
      element.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const filterToc = (items: TocItem[]): TocItem[] => {
    if (!tocSearch) return items;
    const lower = tocSearch.toLowerCase();
    return items.filter(item => {
      const matchSelf = item.title.toLowerCase().includes(lower);
      const matchChild = item.children?.some(c => c.title.toLowerCase().includes(lower));
      return matchSelf || matchChild;
    });
  };

  return (
    <PageShell>
      <PageHeader title="Documentation QERP" description="Retrouvez les repères et les procédures de votre application." />
      <div className="flex gap-8 max-w-7xl mx-auto">
        {/* ── Table of Contents (sticky sidebar) ── */}
        <aside className="hidden lg:block w-72 flex-shrink-0">
          <div className="sticky top-6">
            <div className="flex items-center gap-2 mb-4">
              <Book className="h-5 w-5 text-primary" />
              <h2 className="font-semibold text-lg">Documentation</h2>
            </div>
            <div className="relative mb-3">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                aria-label="Rechercher dans la documentation"
                placeholder="Rechercher…"
                value={tocSearch}
                onChange={(e) => setTocSearch(e.target.value)}
                className="pl-8 h-8 text-xs"
              />
            </div>
            <ScrollArea className="h-[calc(100vh-12rem)]">
              <nav className="space-y-0.5 pr-2">
                {filterToc(tocData).map((item) => (
                  <div key={item.id}>
                    <Button variant="ghost"
                      onClick={() => scrollToSection(item.id)}
                      className={cn(
                        "w-full text-left text-sm px-3 py-1.5 rounded-md transition-colors flex items-center gap-1.5",
                        activeSection === item.id
                          ? "bg-primary/10 text-primary font-medium"
                          : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                      )}
                    >
                      <ChevronRight className={cn("h-3 w-3 transition-transform", activeSection === item.id && "rotate-90")} />
                      {item.title}
                    </Button>
                    {item.children && item.children.length > 0 && (
                      <div className="ml-5 space-y-0.5 mt-0.5">
                        {item.children
                          .filter(c => !tocSearch || c.title.toLowerCase().includes(tocSearch.toLowerCase()))
                          .map((child) => (
                          <Button variant="ghost"
                            key={child.id}
                            onClick={() => scrollToSection(child.id)}
                            className={cn(
                              "w-full text-left text-xs px-2.5 py-1 rounded transition-colors",
                              activeSection === child.id
                                ? "text-primary font-medium"
                                : "text-muted-foreground hover:text-foreground"
                            )}
                          >
                            {child.title}
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </nav>
            </ScrollArea>
            <div className="mt-4 pt-4 border-t">
              <a href="/docs" target="_blank" rel="noopener noreferrer" className="text-xs text-muted-foreground hover:text-primary flex items-center gap-1.5">
                <ExternalLink className="h-3 w-3" /> Voir le Markdown source
              </a>
              <p className="text-xs text-muted-foreground mt-2">QERP · Guide d’utilisation</p>
            </div>
          </div>
        </aside>

        {/* ── Content ── */}
        <article className="flex-1 min-w-0">
          <div className="space-y-12 pb-24">
            {sections.map((section) => (
              <section
                key={section.id}
                id={section.id}
                ref={(el) => { if (el) sectionRefs.current.set(section.id, el); }}
                className="scroll-mt-6"
              >
                <h2 className="text-2xl font-bold mb-6 pb-2 border-b">{section.title}</h2>
                {section.content}
              </section>
            ))}
          </div>
        </article>
      </div>
    </PageShell>
  );
};

export default Documentation;
