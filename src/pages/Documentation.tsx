import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Table } from "@/components/ui/table";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { Book, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Search } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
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
      { id: "smart-notes", title: "Mes notes et calculatrice", level: 2 },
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
      { id: "maint-echanges", title: "Échanges avec les autres modules", level: 2 },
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
  {
    id: "production", title: "Production", level: 1, children: [
      { id: "prod-roles", title: "Rôles", level: 2 },
      { id: "prod-preparer", title: "Préparer la fabrication", level: 2 },
      { id: "prod-ordres", title: "Exécuter un ordre", level: 2 },
      { id: "prod-cloture", title: "Fin de mois et comptabilisation", level: 2 },
    ]
  },
  { id: "faq", title: "FAQ", level: 1, children: [] },
];

/* ── Sous-partie repliable : l'état ouvert est tenu par la page (sommaire, « Tout déplier ») ── */
interface DocState { isOpen: (id: string) => boolean; toggle: (id: string) => void }
const DocContext = createContext<DocState>({ isOpen: () => true, toggle: () => {} });

const DocSub = ({ id, title, children }: { id: string; title: string; children: React.ReactNode }) => {
  const { isOpen, toggle } = useContext(DocContext);
  const open = isOpen(id);
  const panelId = `${useId()}-panel`;
  return (
    <div id={id} className="scroll-mt-6 rounded-lg border bg-card">
      <h3 className="text-base font-semibold">
        <Button
          type="button"
          variant="ghost"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => toggle(id)}
          className="flex h-auto w-full items-center justify-between gap-3 whitespace-normal rounded-lg px-4 py-3 text-left text-base font-semibold"
        >
          <span>{title}</span>
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />
        </Button>
      </h3>
      {open && <div id={panelId} className="border-t px-4 py-3 space-y-3">{children}</div>}
    </div>
  );
};

/* ── Helper: sub-page table for standardized modules ── */
const SubPageTable = ({ routes }: { routes: { path: string; name: string; desc: string }[] }) => (
  <>
  {/* Téléphone : une carte par écran, la colonne « Contenu » d'un tableau à trois colonnes y serait coupée. */}
  <ul className="space-y-2 sm:hidden" aria-label="Écrans du module">
    {routes.map(r => (
      <li key={r.path} className="rounded-lg border p-3">
        <p className="font-medium">{r.name}</p>
        <code className="mt-1 inline-block break-all bg-muted px-1.5 py-0.5 rounded text-xs font-mono">{r.path}</code>
        <p className="mt-1 text-muted-foreground">{r.desc}</p>
      </li>
    ))}
  </ul>
  <div className="hidden sm:block rounded-lg border overflow-hidden">
    <Table aria-label="Documentation" className="w-full text-sm">
      <thead><tr className="bg-muted/50"><th className="text-left p-3 font-medium">Sous-page</th><th className="text-left p-3 font-medium">Route</th><th className="text-left p-3 font-medium">Contenu</th></tr></thead>
      <tbody className="divide-y">
        {routes.map(r => (
          <tr key={r.path}><td className="p-3 font-medium">{r.name}</td><td className="p-3"><code className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">{r.path}</code></td><td className="p-3 text-muted-foreground">{r.desc}</td></tr>
        ))}
      </tbody>
    </Table>
  </div>
  </>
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
        <DocSub id="architecture-standardisee" title={"Architecture standardisée"}>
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
        </DocSub>
        <DocSub id="profils-utilisateurs" title={"Profils utilisateurs"}>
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
        </DocSub>
      </div>
    )
  },
  {
    id: "prise-en-main", title: "2. Prise en main",
    content: (
      <div className="space-y-6">
        <DocSub id="navigation" title={"Navigation"}>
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
        </DocSub>
        <DocSub id="structure-des-ecrans" title={"Structure des écrans"}>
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
        </DocSub>
        <DocSub id="actions-communes" title={"Actions communes sur les tableaux"}>
          <ul className="space-y-2 text-muted-foreground">
            <li className="flex items-start gap-2"><span className="text-primary font-bold">•</span><span><strong className="text-foreground">Tri par colonne</strong> : Cliquer sur l'en-tête pour trier (asc/desc).</span></li>
            <li className="flex items-start gap-2"><span className="text-primary font-bold">•</span><span><strong className="text-foreground">Recherche</strong> : Barre de recherche avec filtrage en temps réel.</span></li>
            <li className="flex items-start gap-2"><span className="text-primary font-bold">•</span><span><strong className="text-foreground">Filtres avancés</strong> : Menus déroulants avec badge de filtres actifs.</span></li>
            <li className="flex items-start gap-2"><span className="text-primary font-bold">•</span><span><strong className="text-foreground">Pagination</strong> : Navigation par page avec compteur.</span></li>
            <li className="flex items-start gap-2"><span className="text-primary font-bold">•</span><span><strong className="text-foreground">Export</strong> : Bouton Export (CSV / PDF)</span></li>
            <li className="flex items-start gap-2"><span className="text-primary font-bold">•</span><span><strong className="text-foreground">Drill-down</strong> : Cliquer sur une ligne pour le panneau de détails</span></li>
          </ul>
        </DocSub>
        <DocSub id="smart-notes" title={"Mes notes et calculatrice (Smart Notes)"}>
          <p className="text-muted-foreground">Bouton « Mes notes » de la barre du haut, dans le Grand livre, la Maintenance, l'Approvisionnement et les Stocks. Les notes et les calculs sont visibles par leur auteur seul. La fonction est éteinte au départ : Paramètres → « Fonctionnalités par module », avec l'accord d'une autre personne. Un résultat inséré dans un champ n'enregistre rien : vous validez le document vous-même. Guide complet : <code>docs/guides/guide-utilisateur-smart-notes.md</code> (anglais : <code>user-guide-smart-notes.en.md</code>).</p>
        </DocSub>
      </div>
    )
  },
  {
    id: "tableau-de-bord-cfo", title: "3. Tableau de bord CFO",
    content: (
      <div className="space-y-6">
        <p className="text-muted-foreground">Accès : <code className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">/</code></p>
        <DocSub id="vue-densemble" title={"Vue d'ensemble"}>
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
        </DocSub>
        <DocSub id="score-de-risque" title={"Score de risque"}>
          <p className="text-muted-foreground mb-2">Le score global (0–100) est calculé à partir de :</p>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Niveau de liquidité</li><li>Vieillissement des créances</li><li>Conformité réglementaire</li><li>Tendance des flux de trésorerie</li>
          </ul>
          <div className="flex gap-4 mt-3">
            <span className="inline-flex items-center gap-1.5 text-sm"><span className="w-3 h-3 rounded-full bg-success" /> Faible (0–30)</span>
            <span className="inline-flex items-center gap-1.5 text-sm"><span className="w-3 h-3 rounded-full bg-warning" /> Modéré (31–60)</span>
            <span className="inline-flex items-center gap-1.5 text-sm"><span className="w-3 h-3 rounded-full bg-destructive" /> Élevé (61–100)</span>
          </div>
        </DocSub>
        <DocSub id="alertes-critiques" title={"Alertes critiques"}>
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
        </DocSub>
        <DocSub id="gl-posting-engine-cfo" title={"GL Posting Engine — Vue consolidée"}>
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
        </DocSub>
        <DocSub id="audit-trail-gl" title={"Audit Trail GL"}>
          <p className="text-muted-foreground mb-3">Journal immutable sécurisé par <strong className="text-foreground">chaîne de hachage SHA-256</strong> :</p>
          <div className="rounded-lg border overflow-hidden mb-3">
            <Table aria-label="Documentation — 6" className="w-full text-sm">
              <thead><tr className="bg-muted/50"><th className="text-left p-3 font-medium">Champ</th><th className="text-left p-3 font-medium">Description</th></tr></thead>
              <tbody className="divide-y">
                <tr><td className="p-3 font-medium">Horodatage</td><td className="p-3 text-muted-foreground">Date et heure de l'action</td></tr>
                <tr><td className="p-3 font-medium">N° de lot</td><td className="p-3 text-muted-foreground">Identifiant unique du lot</td></tr>
                <tr><td className="p-3 font-medium">Action</td><td className="p-3 text-muted-foreground">Créé, Soumis, Approuvé, Rejeté, Comptabilisé, Annulé, Contre-passé, Annulation</td></tr>
                <tr><td className="p-3 font-medium">Utilisateur</td><td className="p-3 text-muted-foreground">Utilisateur ayant effectué l'action</td></tr>
                <tr><td className="p-3 font-medium">Chaînage</td><td className="p-3 text-muted-foreground">Hash SHA-256 courant + référence au hash précédent</td></tr>
              </tbody>
            </Table>
          </div>
          <div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 text-sm">
            <strong className="text-foreground">Rollback</strong> — Les lots postés peuvent être annulés via le bouton ↩. Un dialogue de confirmation crée des écritures compensatoires au GL. L'action est elle-même auditée.
          </div>
        </DocSub>
      </div>
    )
  },
  {
    id: "comptes-clients-ar", title: "4. Comptes Clients (AR)",
    content: (
      <div className="space-y-6">
        <DocSub id="ar-dashboard" title={"4.1 Dashboard"}><p className="text-muted-foreground">KPIs : Total Receivables, Overdue, DSO, Collection Effectiveness Index. Graphique d'aging par tranche.</p></DocSub>
        <DocSub id="ar-transactions" title={"4.2 Transactions"}>
          <p className="text-muted-foreground mb-3">Accès : <code className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">/receivables/transactions</code></p>
          <div className="grid grid-cols-2 gap-2">
            {[{ s: "Open", d: "En attente de paiement" }, { s: "Partially Paid", d: "Paiement partiel reçu" }, { s: "Paid", d: "Intégralement réglée" }, { s: "Overdue", d: "Échéance dépassée" }].map(x => (
              <div key={x.s} className="rounded-lg border p-3">
                <span className="font-medium text-sm">{x.s}</span>
                <p className="text-xs text-muted-foreground mt-0.5">{x.d}</p>
              </div>
            ))}
          </div>
        </DocSub>
        <DocSub id="ar-aging" title={"4.3 Aging Analysis"}>
          <div className="flex flex-col gap-1.5 text-sm text-muted-foreground">
            <span className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-success" /> Courant (dans les délais)</span>
            <span className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-warning" /> Retard modéré (1–60 jours)</span>
            <span className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-destructive" /> Retard critique (60+ jours)</span>
          </div>
        </DocSub>
        <DocSub id="ar-reporting" title={"4.4 Reporting"}><p className="text-muted-foreground">Rapports analytiques : aging détaillé, performance des collecteurs, tendances mensuelles.</p></DocSub>
        <DocSub id="ar-control" title={"4.5 Control"}><p className="text-muted-foreground">Workflow d'approbation, gestion des limites de crédit, règles de validation.</p></DocSub>
        <DocSub id="ar-settings" title={"4.6 Settings"}><p className="text-muted-foreground">Configuration du module : règles de relance, paramètres de dunning.</p></DocSub>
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
        <DocSub id="ap-fournisseurs" title={"5.1 Fiche fournisseur"}>
          <p className="text-muted-foreground">La fiche porte l'identité légale (raison sociale, IFU / NIF, RCCM), la devise, l'Incoterm et le délai par défaut, le jeu de comptes et la catégorie de retenue à la source. Une modification des coordonnées bancaires les marque « non vérifiées ». Une autre personne que l'auteur de la modification doit les vérifier avant tout virement.</p>
        </DocSub>
        <DocSub id="ap-factures" title={"5.2 Factures fournisseurs"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Saisissez la facture par lignes, ou reprenez les lignes reçues non facturées de la commande.</li>
            <li>Le total de contrôle (TTC du papier) doit égaler le total calculé au moment de la soumission.</li>
            <li>Selon les paramètres, la soumission vérifie la commande, la réception et le rapprochement à trois (quantités et prix, avec tolérance).</li>
            <li>Les niveaux d'approbation suivent les seuils de la société. L'auteur ne peut pas approuver sa propre facture.</li>
            <li>L'approbation passe l'écriture au journal des achats (AC) avec les comptes du paramétrage comptable.</li>
          </ul>
        </DocSub>
        <DocSub id="ap-reglements" title={"5.3 Règlements, avances et avoirs"}>
          <p className="text-muted-foreground">« Règlement fournisseur » : choisissez d'abord le fournisseur, puis répartissez le montant sur ses factures ouvertes. Le compte de trésorerie, la devise et la retenue à la source estimée sont affichés. Une avance fournisseur s'impute plus tard sur une facture. Un avoir réduit le reste à payer. Un règlement erroné s'annule avec un motif : rien n'est supprimé.</p>
        </DocSub>
        <DocSub id="ap-parametres" title={"5.4 Paramètres et contrôle"}>
          <p className="text-muted-foreground">Chaque règle se paramètre par société et peut être désactivée : commande obligatoire, réception avant facture, rapprochement à trois et tolérances, seuils d'approbation, numérotation, retenue à la source (taux datés, seuil, arrondi). L'écran Contrôle montre la file de validation réelle et la piste d'audit.</p>
        </DocSub>
      </div>
    )
  },
  {
    id: "grand-livre-gl", title: "6. Grand Livre (GL)",
    content: (
      <div className="space-y-6">
        <DocSub id="gl-dashboard" title={"6.1 Dashboard / Écritures"}>
          <p className="text-muted-foreground mb-3">Accès : <code className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">/journal</code></p>
          <div className="flex gap-3">
            <span className="inline-flex items-center gap-1.5 text-sm rounded-full px-3 py-1 bg-success/10 text-success dark:text-success border border-success/30">Balanced</span>
            <span className="inline-flex items-center gap-1.5 text-sm rounded-full px-3 py-1 bg-destructive/10 text-destructive border border-destructive/30">Unbalanced</span>
          </div>
        </DocSub>
        <DocSub id="gl-transactions" title={"6.2 Transactions"}><p className="text-muted-foreground">Écritures manuelles et automatiques avec validation en temps réel.</p></DocSub>
        <DocSub id="gl-master-data" title={"6.3 Plan comptable (Master Data)"}>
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
        </DocSub>
        <DocSub id="gl-reporting" title={"6.4 Reporting"}><p className="text-muted-foreground">Balance générale, compte de résultat, bilan.</p></DocSub>
        <DocSub id="gl-control" title={"6.5 Control"}><p className="text-muted-foreground">Gestion des périodes, clôture, piste d'audit.</p></DocSub>
        <DocSub id="gl-settings" title={"6.6 Settings"}><p className="text-muted-foreground">Configuration GL, comptes par défaut.</p></DocSub>
      </div>
    )
  },
  {
    id: "tresorerie", title: "7. Trésorerie",
    content: (
      <div className="space-y-6">
        <DocSub id="treasury-dashboard" title={"7.1 Dashboard"}>
          <p className="text-muted-foreground">Position de trésorerie consolidée multi-banques, graphique 30 jours.</p>
        </DocSub>
        <DocSub id="treasury-transactions" title={"7.2 Transactions"}>
          <p className="text-muted-foreground mb-3">Rapprochement bancaire — interface à 3 colonnes :</p>
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg border p-3"><span className="font-medium text-sm">Gauche</span><p className="text-xs text-muted-foreground mt-0.5">Transactions GL</p></div>
            <div className="rounded-lg border p-3"><span className="font-medium text-sm">Centre</span><p className="text-xs text-muted-foreground mt-0.5">Suggestions (score de confiance)</p></div>
            <div className="rounded-lg border p-3"><span className="font-medium text-sm">Droite</span><p className="text-xs text-muted-foreground mt-0.5">Relevé bancaire</p></div>
          </div>
        </DocSub>
        <DocSub id="treasury-master-data" title={"7.3 Master Data"}><p className="text-muted-foreground">Comptes bancaires, contreparties, instruments.</p></DocSub>
        <DocSub id="treasury-reporting" title={"7.4 Reporting"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li><strong className="text-foreground">4 scénarios</strong> : Optimiste, Base, Pessimiste, Stress</li>
            <li>Prévision 13 semaines avec stress testing</li>
            <li>Forecast vs Actual hebdomadaire</li>
          </ul>
        </DocSub>
        <DocSub id="treasury-control" title={"7.5 Control"}><p className="text-muted-foreground">Contrôles de rapprochement, scoring de confiance.</p></DocSub>
        <DocSub id="treasury-settings" title={"7.6 Settings"}><p className="text-muted-foreground">Paramètres de trésorerie, connectivité bancaire.</p></DocSub>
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
        <DocSub id="assets-dashboard" title={"8.1 Dashboard"}><p className="text-muted-foreground">KPIs : Valeur Nette Comptable totale, charge d'amortissement, nombre d'actifs. Répartition par catégorie, évolution mensuelle.</p></DocSub>
        <DocSub id="assets-transactions" title={"8.2 Transactions"}><p className="text-muted-foreground">Registre des acquisitions, cessions et réévaluations. Workflow de validation. Journal GL automatique.</p></DocSub>
        <DocSub id="assets-master-data" title={"8.3 Master Data"}>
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
        </DocSub>
        <DocSub id="assets-reporting" title={"8.4 Reporting"}>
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
        </DocSub>
        <DocSub id="assets-control" title={"8.5 Control"}><p className="text-muted-foreground">Alertes fin de vie, maintenance, garantie. Vérifications d'intégrité. Rapprochement GL.</p></DocSub>
        <DocSub id="assets-settings" title={"8.6 Settings"}><p className="text-muted-foreground">Méthodes d'amortissement, catégories, mapping comptes GL, cycles maintenance.</p></DocSub>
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
        <DocSub id="budget-dashboard" title={"9.1 Dashboard"}>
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
        </DocSub>
        <DocSub id="budget-transactions" title={"9.2 Transactions"}><p className="text-muted-foreground">Écritures budgétaires, révisions, historique des modifications avec piste d'audit.</p></DocSub>
        <DocSub id="budget-master-data" title={"9.3 Master Data"}><p className="text-muted-foreground">Lignes budgétaires par département et entité. Configuration des enveloppes. Règles d'allocation.</p></DocSub>
        <DocSub id="budget-reporting" title={"9.4 Reporting & Scénarios"}>
          <p className="text-muted-foreground mb-2">4 scénarios de prévision :</p>
          <div className="grid grid-cols-2 gap-2">
            {[{ s: "Optimistic", d: "Hypothèses favorables" }, { s: "Base", d: "Scénario central" }, { s: "Pessimistic", d: "Hypothèses défavorables" }, { s: "Stress Test", d: "Conditions extrêmes" }].map(x => (
              <div key={x.s} className="rounded-lg border p-3">
                <span className="font-medium text-sm">{x.s}</span>
                <p className="text-xs text-muted-foreground mt-0.5">{x.d}</p>
              </div>
            ))}
          </div>
        </DocSub>
        <DocSub id="budget-control" title={"9.5 Control"}><p className="text-muted-foreground">Alertes dépassement, contrôle des engagements, blocage automatique si over-budget.</p></DocSub>
        <DocSub id="budget-settings" title={"9.6 Settings"}><p className="text-muted-foreground">Périodes fiscales, devises, seuils d'alerte, règles d'approbation.</p></DocSub>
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
        <DocSub id="project-dashboard" title={"10.1 Dashboard"}><p className="text-muted-foreground">KPIs : Projets Actifs, Revenu Total, Coûts Totaux, Marge Moyenne. Burndown budgétaire.</p></DocSub>
        <DocSub id="project-transactions" title={"10.2 Transactions"}><p className="text-muted-foreground">Écritures de coûts et revenus par projet. Liens avec GL, AP et AR.</p></DocSub>
        <DocSub id="project-master-data" title={"10.3 Master Data & Kanban"}>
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
        </DocSub>
        <DocSub id="project-reporting" title={"10.4 Reporting & Gantt"}><p className="text-muted-foreground">P&L par projet, Gantt timeline, analyse Labor vs Materials vs Overhead.</p></DocSub>
        <DocSub id="project-control" title={"10.5 Control"}><p className="text-muted-foreground">Alertes dépassement budget par projet, suivi des retards, rapprochement GL.</p></DocSub>
        <DocSub id="project-settings" title={"10.6 Settings"}><p className="text-muted-foreground">Catégories de coûts, taux horaires, règles de comptabilisation GL.</p></DocSub>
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
        <DocSub id="procurement-cycle" title={"11.1 Du besoin à la commande"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>La demande d'achat est saisie par lignes, avec l'article du catalogue ou une ligne libre.</li>
            <li>Soumise, elle suit les niveaux d'approbation de la société, dans l'ordre. L'auteur ne peut jamais approuver sa propre pièce. Un refus demande un motif et rend la pièce modifiable.</li>
            <li>Une demande approuvée devient une commande (conversion), ou passe d'abord par une demande de prix.</li>
            <li>Demande de prix : consultez plusieurs fournisseurs, saisissez leurs offres, comparez-les, puis attribuez chaque ligne. Choisir une offre plus chère demande un motif.</li>
          </ul>
        </DocSub>
        <DocSub id="procurement-commande" title={"11.2 Commande fournisseur"}>
          <p className="text-muted-foreground">La commande porte la devise, l'Incoterm et la date de livraison prévue, proposés depuis la fiche fournisseur. Le prix d'un article vient du tarif fournisseur et doit être accepté explicitement. Une fois approuvée, la commande s'imprime et peut être archivée en PDF officiel, réimprimé à l'identique. L'accusé de réception du fournisseur et tout report de date sont tracés dans « Suivi des livraisons ».</p>
        </DocSub>
        <DocSub id="procurement-reception" title={"11.3 Réception et retours"}>
          <p className="text-muted-foreground">« Nouvelle réception » : choisissez le fournisseur, puis sa commande. Une quantité supérieure au reste à recevoir est refusée. Pour un service, saisissez l'avancement (0,3 sur 1 = 30 %). La réception validée crée les mouvements de stock. Un retour fournisseur se crée depuis une réception validée, avec ou sans remplacement attendu.</p>
        </DocSub>
        <DocSub id="procurement-import" title={"11.4 Achats internationaux"}>
          <p className="text-muted-foreground">Une commande est « locale » ou « import ». La nature est proposée automatiquement : un fournisseur d'un autre pays que la société (zone UEMOA comprise, sauf paramètre) donne une commande import. Dans « Commandes fournisseurs », choisissez la vue Toutes, Locales ou Import ; la vue Import montre la devise, l'Incoterm, le dossier et l'arrivée prévue. À l'approbation d'une commande import, le dossier d'import s'ouvre seul, rempli depuis la commande et la fiche fournisseur (transitaire et transport par défaut). Le dossier regroupe les commandes d'une expédition, ses frais (fret, assurance, transit, douane) estimés puis réels, et le suivi de l'expédition. Les frais sont répartis sur les articles reçus pour calculer le coût de revient. La catégorie douanière (TEC) vient des articles : classez les catégories d'articles, ou un article à part, dans Paramètres → Achats internationaux ; elle reste modifiable dans le dossier, et les droits ne sont estimés qu'avec un pays et une catégorie. Les autres réglages sont au même endroit ; le stock en consolidation est dans Rapports.</p>
        </DocSub>
        <DocSub id="procurement-settings" title={"11.5 Paramètres"}>
          <p className="text-muted-foreground">Chaque règle est un paramètre de la société, désactivable : demande obligatoire avant commande, seuils et niveaux d'approbation, double contrôle des coordonnées bancaires, délai de grâce du suivi, réception de service par une autre personne, rapprochement à trois, mentions et signatures imprimées.</p>
        </DocSub>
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
        <DocSub id="stock-articles" title={"12.1 Articles et catalogue"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Le code de l'article est attribué à l'enregistrement par la série de sa catégorie, ou par la série par défaut. Il n'est pas à inventer.</li>
            <li>La catégorie propose l'unité, le type, la série, le dépôt et le jeu de comptes. Vérifiez ces valeurs dans l'aperçu, puis cliquez sur « Appliquer les valeurs de la catégorie ».</li>
            <li>Le type d'article est <strong className="text-foreground">stocké</strong>, <strong className="text-foreground">non stocké</strong> ou <strong className="text-foreground">service</strong>. Seul un article stocké crée des mouvements de stock.</li>
            <li>La quantité en stock et le coût moyen sont calculés par les mouvements. Ils ne se saisissent pas sur la fiche.</li>
            <li>La fiche porte un prix d'achat de référence et un prix de vente avec sa devise.</li>
            <li>Sélectionnez plusieurs articles pour les modifier en lot ou les exporter en CSV. Un lot est appliqué en entier, ou pas du tout si une fiche est invalide.</li>
          </ul>
        </DocSub>
        <DocSub id="stock-import" title={"12.2 Import des articles"}>
          <p className="text-muted-foreground">Dans Données de base, cliquez sur « Importer des articles ». Faites correspondre les colonnes du fichier, choisissez le format des nombres et contrôlez la devise. L'aperçu montre les erreurs avant l'application. Chaque lot compte au plus 500 lignes et s'applique en entier ou pas du tout. Les quantités en stock ne s'importent pas ici : passez par un ajustement de stock.</p>
        </DocSub>
        <DocSub id="stock-mouvements" title={"12.3 Mouvements, transferts et ajustements"}>
          <p className="text-muted-foreground">Les réceptions, livraisons et retours créent leurs mouvements automatiquement. Un ajustement de stock demande un motif si le paramètre l'exige. Un transfert déplace une quantité d'un dépôt à un autre de la même société. Cliquez sur un mouvement pour en consulter le détail.</p>
        </DocSub>
        <DocSub id="stock-inventaires" title={"12.4 Inventaires physiques"}>
          <p className="text-muted-foreground">Le comptage se fait à l'aveugle : le compteur ne voit pas la quantité attendue. Le dépôt est figé pendant la campagne. Une autre personne que le compteur contrôle les écarts. Les seuils de recomptage se définissent dans Paramètres. La validation enregistre les écarts comme mouvements de stock.</p>
        </DocSub>
        <DocSub id="stock-reappro" title={"12.5 Réapprovisionnement"}>
          <p className="text-muted-foreground">Définissez les règles par article et par dépôt dans Données de base. La projection tient compte du stock, des commandes en cours et des réservations. Calculez les propositions dans Approvisionnement, puis convertissez-les en demandes d'achat brouillon.</p>
        </DocSub>
        <DocSub id="stock-equipements" title={"12.6 Équipements"}>
          <p className="text-muted-foreground">Le registre des équipements suit chaque matériel et son journal de garde : remise, restitution, changement de détenteur, inspection. Un matériel issu du stock est rangé dans un dépôt à usage « Parc de garde ». Un équipement peut être relié à une immobilisation existante.</p>
        </DocSub>
        <DocSub id="stock-prix" title={"12.7 Articles dans les achats et les ventes"}>
          <p className="text-muted-foreground">Dans une demande d'achat, une commande, un devis ou une facture, choisissez l'article dans la ligne. QERP propose le tarif du fournisseur ou le prix de vente de base. Vous acceptez ce prix explicitement. Sans tarif applicable, le prix reste vide jusqu'à votre décision. Un prix modifié à la main est enregistré comme prix manuel.</p>
        </DocSub>
        <DocSub id="stock-parametres" title={"12.8 Comptabilisation et paramètres"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li><strong className="text-foreground">Inventaire permanent</strong> : chaque mouvement passe une écriture stock / variation de stock (SYSCOHADA 311 / 6031).</li>
            <li><strong className="text-foreground">Inventaire intermittent</strong> : aucune écriture par mouvement.</li>
            <li><strong className="text-foreground">Changer de régime</strong> : Paramètres → Comptabilité montre l'écriture de régularisation avant de la passer. Un motif est demandé et la date ne peut pas précéder le dernier mouvement.</li>
            <li><strong className="text-foreground">Stock et Grand livre</strong> : Contrôle compare la valeur du stock au solde de chaque compte, à la date choisie. Les écritures passées sans document de stock y sont comptées à part.</li>
            <li>Une sortie est comptabilisée au coût moyen. Celle qui vide un article solde aussi son reste d'arrondi.</li>
            <li>Le stock d'un dépôt de transit ou de consolidation reste en compte 381 jusqu'à son transfert vers un dépôt de la société.</li>
            <li>Les unités, catégories et séries de numérotation se gèrent dans Paramètres, onglet catalogue. Chaque action demande le droit correspondant du catalogue des droits.</li>
          </ul>
        </DocSub>
      </div>
    )
  },
  {
    id: "maintenance", title: "13. Maintenance",
    content: (
      <div className="space-y-6">
        <SubPageTable routes={[
          { path: "/maintenance", name: "Tableau de bord", desc: "Indicateurs du mois, ordres en retard et en attente, tendances" },
          { path: "/maintenance/transactions", name: "Transactions", desc: "Onglets Notifications, Ordres de travail, Prélèvement, Préventif (plans et stratégies, points de mesure, alertes, échéancier), Planification, Mes travaux, Réclamations" },
          { path: "/maintenance/master-data", name: "Données de base", desc: "Emplacements fonctionnels, équipements, postes de travail, classes, gammes, calendriers, équipes et cycles de rotation, garanties, pièces critiques" },
          { path: "/maintenance/reporting", name: "Rapports", desc: "Période et indicateurs (MTTR, MTBF, disponibilité), puis un onglet par sujet : Coûts, Conduite du travail, Fiabilité, Techniciens, Garanties, Ordres" },
          { path: "/maintenance/control", name: "Contrôle", desc: "Un onglet par contrôle, avec son nombre de cas : ordres en retard, avis non traités, écarts d'heures, séparation des tâches" },
          { path: "/maintenance/settings", name: "Paramètres", desc: "Sept onglets : données de base, ordres de travail, exécution et préventif, comptabilisation, planification et équipes, fiabilité et objectifs, garanties" },
        ]} />
        <p className="text-muted-foreground">Le module doit être actif pour la société (Administration → Modules). Rien n'est prérempli : référentiels, calendriers, gammes et comptes sont saisis par la société. Les équipements viennent du registre Stocks → Données de base → Matériel ; la maintenance les décrit et en suit l'historique. Guide complet : <code>docs/guides/guide-utilisateur-maintenance.md</code> (anglais : <code>user-guide-maintenance.en.md</code>).</p>
        <DocSub id="maint-droits" title={"13.1 Droits"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Par défaut, seul l'administrateur a les droits <code>maintenance.*</code> : créez des rôles sur mesure (technicien, préparateur, responsable) dans Paramètres → Rôles et autorisations.</li>
            <li><strong className="text-foreground">Déclarer</strong> (notify), <strong className="text-foreground">préparer</strong> (plan), <strong className="text-foreground">libérer</strong> (release), <strong className="text-foreground">exécuter</strong> (execute : pièces et temps), <strong className="text-foreground">clôturer</strong> (close), <strong className="text-foreground">clôturer financièrement</strong> (financial_close).</li>
            <li>Données de base (master_data), ingénierie (engineering : gammes, classes, postes, calendriers), préventif (preventive), relevés (measure), approbation du planning figé (approve_baseline), rapports (reports), export (export), paramètres (settings).</li>
            <li>Séparation des tâches : l'auteur d'un ordre ne peut pas le libérer ; l'auteur d'un planning figé ne peut pas l'approuver si le paramètre l'exige.</li>
          </ul>
        </DocSub>
        <DocSub id="maint-parametres" title={"13.2 Paramétrer le module"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Libération des ordres : par une autre personne que l'auteur (activé par défaut).</li>
            <li>Préventif et clôture : horizon d'appel, tolérance, contrôles de fin d'intervention obligatoires avant la clôture technique.</li>
            <li>Comptabilisation : compte de charge et compte de contrepartie de la main-d'œuvre ; compte des pièces consommées (vide = variation de stock ; le changer exige aussi le droit sur le plan comptable). Si le plan remplace un de ces comptes, le paramétrage suit le nouveau compte.</li>
            <li>Disponibilité : heures d'ouverture par jour ouvré, calendrier d'ouverture, approbation du planning figé par un tiers.</li>
            <li>Référentiels : symptômes, causes, dommages, parties d'objet, motifs de refus, de report et d'attente.</li>
          </ul>
        </DocSub>
        <DocSub id="maint-donnees" title={"13.3 Données de base"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Emplacements fonctionnels en arborescence, importables depuis Excel. La fiche d'un emplacement montre ses équipements, ses avis, ses ordres, ses plans et ses pièces. Dix niveaux au plus ; la colonne « Niveau » les affiche. Pour désactiver un emplacement, déplacez ou désactivez d'abord ce qu'il porte.</li>
            <li>Équipements : « Décrire » (emplacement, parent, criticité, classe), « Fiche » (mise en service, installation, démontage, déclassement), « Historique », étiquettes QR et « Identifier » par code.</li>
            <li>Postes de travail (effectif, heures par jour, taux horaire), classes et caractéristiques, gammes versionnées (seule une version libérée s'applique), calendriers et exceptions datées.</li>
          </ul>
        </DocSub>
        <DocSub id="maint-ordres" title={"13.4 Notifications et ordres de travail"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Une anomalie se déclare depuis un poste ou un téléphone ; le préparateur la qualifie, la refuse avec un motif ou crée l'ordre.</li>
            <li>Ordre : Brouillon → Libéré → En cours → Clôturé techniquement, ou Annulé avec motif. Préparation : opérations, heures, pièces, prestations ; une gamme peut être appliquée.</li>
            <li>« Demander l'achat » crée une demande d'achat brouillon pour les pièces manquantes et les prestations, sans doublon. L'onglet Composants dit pour chaque pièce : en stock, livraison à temps, à risque, demandée ou à demander. Replanifiez l'ordre à la livraison, ou mettez-le en attente.</li>
            <li><strong className="text-foreground">Liste de prélèvement</strong> : l'onglet « Prélèvement » montre les ordres qui attendent des pièces. Préparez-en un ou plusieurs, imprimez, prélevez, corrigez la quantité sortie, puis « Sortir du stock ».</li>
            <li><strong className="text-foreground">Sortie non prévue</strong> : consommable ou pièce oubliée, sortie du stock sur un ordre ouvert avec son motif. Pour des consommables d'atelier sans travail précis, ouvrez un ordre permanent.</li>
            <li><strong className="text-foreground">Relations</strong> : reliez deux ordres (fin → début, début → début, décalage en jours) dans l'onglet « Relations » ou en tirant une barre du Gantt vers une autre. Une date trop tôt est signalée ; « Recaler les suivants » les déplace à la demande.</li>
            <li>« Annuler la sortie » corrige une erreur, depuis l'ordre ou depuis « Prélèvement », onglet « Sorties récentes ». Une sortie entière s'annule en une fois : les pièces reviennent au même emplacement, avec le même lot et le même coût. « Retourner des pièces » sert aux pièces non utilisées.</li>
            <li>Urgence : déclarer, créer et libérer l'ordre en un geste. « Travail déjà fait » consigne une petite intervention sans créer d'ordre.</li>
            <li>Exécution : sortie et retour de pièces (mouvement de stock et écriture avec la section analytique de l'ordre), temps réels et contre-passation, contrôles, pièces jointes, confirmation finale.</li>
            <li><strong className="text-foreground">Mettre en attente</strong> : dire pourquoi un ordre n'avance pas (pièces, arrêt, prestataire…). Son statut ne change pas ; la clôture technique attend « Reprendre les travaux ». Les jours d'attente par motif sont dans « Rapports », onglet « Conduite du travail ».</li>
            <li><strong className="text-foreground">Rouvrir l'ordre</strong> : avec un motif, tant que la clôture financière n'est pas faite. Le compte rendu est gardé et se complète à la prochaine clôture.</li>
            <li><strong className="text-foreground">Permis de travail</strong> (option de la société) : préparer, poser les cadenas, vérifier l'absence d'énergie, faire autoriser par une autre personne. Sans permis valable, le travail ne démarre pas ; l'ordre se clôture une fois les cadenas retirés et le permis clos.</li>
            <li>Clôture technique (compte rendu, cause, état de l'équipement), puis clôture financière : coûts figés et, si paramétré, main-d'œuvre comptabilisée.</li>
          </ul>
        </DocSub>
        <DocSub id="maint-preventif" title={"13.5 Préventif et planification"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Stratégies et plans calendaires ou au compteur ; les prochains appels s'affichent avant l'enregistrement du plan ; un relevé de compteur crée l'ordre dû une seule fois ; alertes de seuil.</li>
            <li>Ordre créé à l'avance selon la société, en jours ou en part du cycle écoulée ; jamais avant l'échéance précédente ; le plan peut attendre que l'ordre précédent soit fait.</li>
            <li>Échéance un jour non travaillé : date gardée, avancée ou reculée au jour travaillé voisin, selon le poste de travail de la gamme ; le rythme du plan ne change pas.</li>
            <li>Listes à jour sans recharger : le travail d'un collègue apparaît en quelques secondes, les indicateurs en une minute au plus.</li>
            <li>Échéances proches : une tolérance en jours réunit les cycles voisins dans un seul ordre, à la première date ; chaque cycle garde son rythme.</li>
            <li>La gamme (task list) d'un cycle se choisit ou se crée depuis le plan.</li>
            <li>« Semaine » : heures disponibles, prévues et réalisées par jour, qui travaille quand, travail prévu non terminé et motifs de report.</li>
            <li>Gantt par semaine, mois, trimestre ou semestre (souris ou clavier), charge des postes jusqu'aux techniciens (heures restantes, réparties selon la rotation de chaque équipe : 7/7, 14/14 ou la vôtre, jour de montée et de descente au choix ; périodes de travail et de repos visibles par équipe ; bleu sous-chargé, vert normal, rouge surcharge), technicien choisi par matricule et poste à l'affectation comme à la confirmation, avec ou sans compte, conflits de capacité et de calendrier, report motivé, arrêts planifiés, planning figé comparé au réalisé.</li>
          </ul>
        </DocSub>
        <DocSub id="maint-suivi" title={"13.6 Rapports et contrôle"}>
          <p className="text-muted-foreground">Carnet de travail en semaines, respect du planning et du préventif, criticité des équipements, MTTR, MTBF, disponibilité rapportée au temps d'ouverture, coûts prévus et réels par ordre, Pareto des défaillances. Un indicateur sans données affiche « non disponible », jamais zéro. Le contrôle liste les ordres en retard, les notifications non traitées et les écarts d'heures des ordres clôturés.</p>
        </DocSub>
        <DocSub id="maint-echanges" title={"13.7 Échanges avec les autres modules"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Disponibilité d'une pièce : le stock du dépôt, moins le stock bloqué ou en contrôle, les ventes, les ordres de fabrication lancés, les réservations de Stocks et les autres ordres de travail.</li>
            <li>Stocks : sorties, retours et réservations de pièces. Achats : demandes d'achat, dates de livraison et réceptions.</li>
            <li>Fournisseurs : une prestation facturée et approuvée passe de l'engagé au réel. La clôture financière attend un engagé à zéro.</li>
            <li>Grand livre : pièces et, si activé, main-d'œuvre, avec la section analytique. RH : matricules, équipes, congés et jours fériés.</li>
            <li>Arrêts et Production citent les avis et les postes de travail de la Maintenance.</li>
          </ul>
        </DocSub>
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
        <DocSub id="rh-roles" title={"14.1 Rôles et droits"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li><strong className="text-foreground">Gestionnaire RH</strong> : salariés, mouvements, congés, création d'un cycle. Ne voit pas les montants.</li>
            <li><strong className="text-foreground">Approbateur RH</strong> : approuve mouvements, congés, cycles et lots de paiement.</li>
            <li><strong className="text-foreground">Gestionnaire de paie</strong> : exécute la paie, gère rémunérations et banques, prépare les lots de paiement.</li>
            <li><strong className="text-foreground">Auditeur RH</strong> : consulte tout, sans rien modifier. <strong className="text-foreground">Administrateur RH</strong> : tous les droits RH.</li>
            <li>Séparation des tâches : l'auteur d'un cycle, d'une variable, d'un mouvement, d'un congé ou d'une règle ne peut pas l'approuver.</li>
            <li>Les droits se donnent dans Paramètres → Rôles et autorisations ; un rôle sur mesure se construit à partir du catalogue.</li>
          </ul>
        </DocSub>
        <DocSub id="rh-parametres" title={"14.2 Paramétrer la société"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Avant de commencer : identité et logo de la société dans Paramètres → Société (PNG ou JPEG, 290 Ko au plus) ; le logo s'imprime sur les bulletins.</li>
            <li>Référentiels et mouvements : types de contrat, services, postes, catégories, types et motifs de mouvement, dans un seul tableau filtrable (« Modifier », « Désactiver » ; le code ne change pas après création).</li>
            <li>Règles de paie : pays, devise, cotisations et plafonds, tranches d'impôt, prorata, date d'effet, source ; puis « Confirmer les barèmes » par une autre personne.</li>
            <li>Rubriques : gains, retenues, charges employeur ; montant fixe, % d'une base, quantité × taux, barème ou formule (bouton « Tester la formule »).</li>
            <li>Comptabilisation : comptes de salaires, charges, rémunérations dues, organismes sociaux, impôt. Un compte manquant bloque la comptabilisation.</li>
            <li>Matricules, avances sur salaire, contrats et échéances, règles de sortie : chacun dans son onglet.</li>
          </ul>
        </DocSub>
        <DocSub id="rh-salaries" title={"14.3 Salariés et mouvements"}>
          <p className="text-muted-foreground">Créez le salarié (contrat, service, poste, devise, salaire, mode de règlement) ou importez un fichier : l'import est simulé et les erreurs sont listées avant confirmation. Tout changement (salaire, poste, suspension, départ) passe par un mouvement daté, soumis puis approuvé par une autre personne. La paie d'un mois utilise l'état valable ce mois-là. Le bouton « Détails » ouvre la fiche complète en lecture seule ; la liste se recherche et s'affiche par pages de 15.</p>
        </DocSub>
        <DocSub id="rh-conges" title={"14.4 Congés et absences"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Créez les types (jour ou heure, ouvrés ou calendaires, solde, acquisition mensuelle, rubrique de paie, libre-service, mode d'approbation) et les jours fériés.</li>
            <li>Le salarié demande dans « Mon espace RH » ; les RH peuvent saisir pour lui. Une demande porte sur un seul mois.</li>
            <li>Soldes : « Acquérir les congés du mois » et « Ajuster le solde » avec un motif.</li>
            <li>Dans le cycle, « Reprendre les temps approuvés » fait passer les demandes approuvées en paie.</li>
          </ul>
        </DocSub>
        <DocSub id="rh-cycle" title={"14.5 Cycle de paie"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Nouveau cycle (période, date de paie), puis reprise des temps et saisie des variables du mois ; chaque variable est approuvée par une autre personne.</li>
            <li>« Générer les lignes » calcule chaque salarié actif ; contrôlez les lignes, le bulletin PDF et l'aperçu de l'écriture (débit = crédit).</li>
            <li>Le bulletin PDF porte le logo de la société, le mode de règlement du salarié, une référence BUL-période-matricule-cycle et la pagination X / Y.</li>
            <li>Le précontrôle est obligatoire ; il bloque si une donnée a changé depuis le calcul.</li>
            <li>Approbation par une autre personne, puis comptabilisation au journal de paie. Une erreur se corrige par contrepassation ou par un cycle de régularisation.</li>
          </ul>
        </DocSub>
        <DocSub id="rh-paiement" title={"14.6 Paiement des salaires"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li>Une fois : décrivez le format de fichier de votre banque (colonnes, séparateur, encodage, dates, décimales).</li>
            <li>Préparez le lot (cycle comptabilisé, mode de règlement, compte payeur), faites-le approuver, générez le fichier, puis saisissez les retours de la banque (payé / rejeté).</li>
            <li>Un règlement confirmé passe l'écriture et la trésorerie ; une ligne rejetée reste due et se paie dans un nouveau lot.</li>
            <li>Avances : demande, approbation, paiement, puis « Proposer la retenue » dans un cycle brouillon.</li>
          </ul>
        </DocSub>
        <DocSub id="rh-sortie" title={"14.7 Sortie d'un salarié"}>
          <p className="text-muted-foreground">Paramétrez une fois les règles de sortie (indemnité de congés non pris, jours par mois, indemnité de départ par tranches d'ancienneté, motifs, source) et faites-les valider par une autre personne. Au départ : mouvement approuvé, puis panneau « Solde de tout compte » dans le cycle du dernier mois ; les montants deviennent des variables à approuver, puis le cycle suit son circuit normal.</p>
        </DocSub>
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
        <DocSub id="risk-dashboard" title={"15.1 Dashboard"}><p className="text-muted-foreground">KPIs : Risques Totaux, Critiques/Élevés, Score Moyen, % Mitigés. Radar chart et heat map.</p></DocSub>
        <DocSub id="risk-transactions" title={"15.2 Transactions"}><p className="text-muted-foreground">Registre des événements de risque, incidents, actions correctives.</p></DocSub>
        <DocSub id="risk-master-data" title={"15.3 Master Data"}>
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
        </DocSub>
        <DocSub id="risk-reporting" title={"15.4 Reporting"}><p className="text-muted-foreground">Évolution des scores, stress testing, rapports par catégorie et entité.</p></DocSub>
        <DocSub id="risk-control" title={"15.5 Control"}><p className="text-muted-foreground">Suivi des plans de mitigation, alertes SLA, gestion des escalades.</p></DocSub>
        <DocSub id="risk-settings" title={"15.6 Settings"}><p className="text-muted-foreground">Matrices impact/probabilité, seuils, catégories, règles de notification.</p></DocSub>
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
        <DocSub id="compliance-dashboard" title={"16.1 Dashboard"}><p className="text-muted-foreground">KPIs : Efficacité des contrôles (%), Constats ouverts. Tendances de conformité.</p></DocSub>
        <DocSub id="compliance-transactions" title={"16.2 Transactions"}><p className="text-muted-foreground">Log des exécutions de tests de contrôle, résultats, historique.</p></DocSub>
        <DocSub id="compliance-master-data" title={"16.3 Master Data"}><p className="text-muted-foreground">Catalogue contrôles internes, référentiels (SOX, IFRS, ISO 27001), mapping responsables.</p></DocSub>
        <DocSub id="compliance-reporting" title={"16.4 Reporting"}><p className="text-muted-foreground">Rapports d'audit, tendances conformité, gap analysis, progression des remédiations.</p></DocSub>
        <DocSub id="compliance-control" title={"16.5 Control"}>
          <p className="text-muted-foreground mb-3">Registre des constats d'audit avec suivi de remédiation et détection SoD.</p>
          <div className="grid grid-cols-2 gap-2">
            {[{ s: "Critical", c: "border-destructive/30 bg-destructive/5" }, { s: "High", c: "border-warning/30 bg-warning/5" },
              { s: "Medium", c: "border-warning/30 bg-warning/5" }, { s: "Low", c: "border-info/30 bg-info/5" }].map(x => (
              <div key={x.s} className={cn("rounded-lg border p-2.5 text-center text-sm font-medium", x.c)}>{x.s}</div>
            ))}
          </div>
        </DocSub>
        <DocSub id="compliance-settings" title={"16.6 Settings"}><p className="text-muted-foreground">Référentiels actifs, fréquences de test, seuils, notifications.</p></DocSub>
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
        <DocSub id="workflow-engine" title={"Moteur de workflow"}>
          <ul className="space-y-1.5 text-muted-foreground ml-2">
            <li className="flex items-start gap-2"><span className="text-primary">•</span>Conditions multi-variables (montant, devise, centre de coût, département)</li>
            <li className="flex items-start gap-2"><span className="text-primary">•</span>Combinateurs AND / OR pour logique complexe</li>
            <li className="flex items-start gap-2"><span className="text-primary">•</span>Délégation temporaire d'approbateurs</li>
            <li className="flex items-start gap-2"><span className="text-primary">•</span>Escalade conditionnelle selon SLA</li>
            <li className="flex items-start gap-2"><span className="text-primary">•</span>Simulation dry-run avant activation</li>
          </ul>
        </DocSub>
        <DocSub id="permissions" title={"Matrice de permissions (RBAC)"}>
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
        </DocSub>
        <DocSub id="audit-conformite" title={"Audit & Conformité"}>
          <p className="text-muted-foreground">Journal d'audit inviolable avec horodatage, adresse IP, chaîne de hachage SHA-256.</p>
        </DocSub>
      </div>
    )
  },
  {
    id: "module-manager", title: "19. Gestionnaire de Modules",
    content: (
      <div className="space-y-6">
        <p className="text-muted-foreground">Accès : <code className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">/admin/modules</code></p>
        <DocSub id="tenant-selector" title={"Sélecteur de tenant"}>
          <p className="text-muted-foreground">Basculer entre entités pour voir l'état des modules et licences.</p>
        </DocSub>
        <DocSub id="license-management" title={"Gestion des licences"}>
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
        </DocSub>
        <DocSub id="module-dependencies" title={"Dépendances entre modules"}>
          <ul className="space-y-1.5 text-muted-foreground ml-2">
            <li><strong className="text-foreground">AR / AP</strong> → nécessite GL</li>
            <li><strong className="text-foreground">Trésorerie</strong> → nécessite GL</li>
            <li><strong className="text-foreground">Immobilisations</strong> → nécessite GL</li>
            <li><strong className="text-foreground">Budget</strong> → nécessite GL</li>
            <li><strong className="text-foreground">Comptabilité de Projet</strong> → nécessite GL + AR + AP</li>
            <li><strong className="text-foreground">Achats</strong> → nécessite AP</li>
            <li><strong className="text-foreground">Risques / Conformité</strong> → autonomes</li>
          </ul>
        </DocSub>
      </div>
    )
  },
  {
    id: "production", title: "20. Production",
    content: (
      <div className="space-y-6">
        <SubPageTable routes={[
          { path: "/production", name: "Tableau de bord", desc: "Ordres à traiter, retards, composants manquants, en-cours et fiches à valider ; chaque chiffre ouvre la liste des mêmes lignes" },
          { path: "/production/transactions", name: "Transactions", desc: "Ordres, Planification (prévisions, programme directeur, conversion), Approbations, Comptabilisation" },
          { path: "/production/master-data", name: "Données de base", desc: "Nomenclatures, sites, postes, gammes et versions" },
          { path: "/production/reporting", name: "Rapports", desc: "Besoins composants, temps des gammes, traçabilité des lots" },
          { path: "/production/control", name: "Contrôle", desc: "Historique des révisions et des décisions" },
          { path: "/production/settings", name: "Paramètres", desc: "Règles de gestion, comptabilisation, autorisations" },
        ]} />
        <DocSub id="prod-roles" title={"20.1 Rôles"}>
          <ul className="list-disc list-inside text-muted-foreground space-y-1 ml-2">
            <li><strong>Opérateur de production</strong> : consulte les ordres et déclare la production.</li>
            <li><strong>Planificateur de production</strong> : prépare les fiches, crée et lance les ordres, publie le plan.</li>
            <li><strong>Responsable de production</strong> : tout le cycle, dont l'approbation et la clôture. Le paramétrage reste à l'administrateur.</li>
          </ul>
        </DocSub>
        <DocSub id="prod-preparer" title={"20.2 Préparer la fabrication"}>
          <p className="text-muted-foreground">Une nomenclature et une gamme approuvées forment une version productive. Par défaut, une autre personne que le préparateur approuve. Un ordre se crée depuis une version, ou depuis un besoin du programme directeur.</p>
        </DocSub>
        <DocSub id="prod-ordres" title={"20.3 Exécuter un ordre"}>
          <p className="text-muted-foreground">Deux gestes suffisent pour un ordre simple : Lancer, puis Déclarer la production. Les composants, les temps et l'entrée en stock sont proposés et enregistrés ensemble. Une erreur se contre-passe avec un motif.</p>
        </DocSub>
        <DocSub id="prod-cloture" title={"20.4 Fin de mois et comptabilisation"}>
          <p className="text-muted-foreground">Clôturez les ordres terminés, puis comptabilisez l'en-cours du mois dans Transactions, Comptabilisation. L'écriture est contre-passée le lendemain. Les comptes se choisissent dans Paramètres, Comptabilisation.</p>
        </DocSub>
      </div>
    )
  },
  {
    id: "faq", title: "21. FAQ",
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
const ALL_SECTIONS = tocData.map((item) => item.id);
const ALL_SUBS = tocData.flatMap((item) => (item.children ?? []).map((child) => child.id));
const sectionOf = (id: string) => tocData.find((item) => item.id === id || item.children?.some((c) => c.id === id))?.id;

const Documentation = () => {
  const [activeSection, setActiveSection] = useState("introduction");
  const [search, setSearch] = useState("");
  const [openSections, setOpenSections] = useState<string[]>(["introduction"]);
  const [openSubs, setOpenSubs] = useState<Set<string>>(new Set());
  const sectionRefs = useRef<Map<string, HTMLElement>>(new Map());
  const pendingScroll = useRef<string | null>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => entries.forEach((entry) => { if (entry.isIntersecting) setActiveSection(entry.target.id); }),
      { rootMargin: "-20% 0px -60% 0px", threshold: 0.1 },
    );
    sectionRefs.current.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);

  // Le contenu d'une section repliée n'est pas rendu : on défile une fois la section (et la sous-partie) ouverte.
  useEffect(() => {
    const id = pendingScroll.current;
    if (!id) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
      pendingScroll.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [openSections, openSubs]);

  const goTo = (id: string) => {
    const section = sectionOf(id);
    if (!section) return;
    pendingScroll.current = id;
    setOpenSections((current) => (current.includes(section) ? [...current] : [...current, section]));
    if (id !== section) setOpenSubs((current) => new Set(current).add(id));
  };

  const docState: DocState = {
    isOpen: (id) => openSubs.has(id),
    toggle: (id) => setOpenSubs((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    }),
  };

  const expandAll = () => { setOpenSections(ALL_SECTIONS); setOpenSubs(new Set(ALL_SUBS)); };
  const collapseAll = () => { setOpenSections([]); setOpenSubs(new Set()); };

  const needle = search.trim().toLowerCase();
  const matches = (item: TocItem) =>
    !needle || item.title.toLowerCase().includes(needle) || item.children?.some((c) => c.title.toLowerCase().includes(needle));
  const visibleToc = tocData.filter(matches);
  const visibleIds = new Set(visibleToc.map((item) => item.id));
  const shownSections = sections.filter((section) => visibleIds.has(section.id));

  return (
    <PageShell>
      <PageHeader title="Documentation QERP" description="Retrouvez les repères et les procédures de votre application." />
      <div className="flex gap-8 max-w-7xl mx-auto">
        {/* ── Sommaire (écrans larges) ── */}
        <aside className="hidden lg:block w-72 flex-shrink-0" aria-label="Sommaire de la documentation">
          <div className="sticky top-6">
            <div className="flex items-center gap-2 mb-4">
              <Book className="h-5 w-5 text-primary" aria-hidden="true" />
              <h2 className="font-semibold text-lg">Sommaire</h2>
            </div>
            <ScrollArea className="h-[calc(100vh-12rem)]">
              <nav className="space-y-0.5 pr-2">
                {visibleToc.map((item) => (
                  <div key={item.id}>
                    <Button variant="ghost"
                      onClick={() => goTo(item.id)}
                      className={cn(
                        "w-full justify-start text-left text-sm px-3 py-1.5 h-auto whitespace-normal rounded-md transition-colors flex items-center gap-1.5",
                        activeSection === item.id
                          ? "bg-primary/10 text-primary font-medium"
                          : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                      )}
                    >
                      <ChevronRight className={cn("h-3 w-3 shrink-0 transition-transform", openSections.includes(item.id) && "rotate-90")} aria-hidden="true" />
                      {item.title}
                    </Button>
                    {openSections.includes(item.id) && item.children && item.children.length > 0 && (
                      <div className="ml-5 space-y-0.5 mt-0.5">
                        {item.children
                          .filter((c) => !needle || item.title.toLowerCase().includes(needle) || c.title.toLowerCase().includes(needle))
                          .map((child) => (
                          <Button variant="ghost"
                            key={child.id}
                            onClick={() => goTo(child.id)}
                            className={cn(
                              "w-full justify-start text-left text-xs px-2.5 py-1 h-auto whitespace-normal rounded transition-colors",
                              openSubs.has(child.id) ? "text-primary font-medium" : "text-muted-foreground hover:text-foreground"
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
            <p className="text-xs text-muted-foreground mt-4 pt-4 border-t">QERP · Guide d’utilisation</p>
          </div>
        </aside>

        {/* ── Contenu : une section par module, repliable ── */}
        <article className="flex-1 min-w-0 pb-24">
          <div className="sticky top-0 z-10 -mx-1 mb-4 flex flex-wrap items-center gap-2 bg-background/95 px-1 py-2 backdrop-blur">
            <div className="relative flex-1 min-w-[12rem]">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <Input
                aria-label="Rechercher une section"
                placeholder="Rechercher une section (ex. Maintenance, Paie)…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8 h-9 text-sm"
              />
            </div>
            <Button type="button" variant="outline" size="sm" onClick={expandAll}>
              <ChevronsUpDown className="h-4 w-4 mr-1.5" aria-hidden="true" /> Tout déplier
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={collapseAll}>
              <ChevronsDownUp className="h-4 w-4 mr-1.5" aria-hidden="true" /> Tout replier
            </Button>
          </div>

          {shownSections.length === 0 && (
            <p className="text-sm text-muted-foreground py-8 text-center">Aucune section ne correspond à « {search} ».</p>
          )}

          <DocContext.Provider value={docState}>
            <Accordion type="multiple" value={openSections} onValueChange={setOpenSections} className="space-y-3">
              {shownSections.map((section) => (
                <AccordionItem
                  key={section.id}
                  value={section.id}
                  id={section.id}
                  ref={(el: HTMLDivElement | null) => { if (el) sectionRefs.current.set(section.id, el); }}
                  className="scroll-mt-20 rounded-xl border bg-card px-4 shadow-sm"
                >
                  <AccordionTrigger className="text-left text-lg font-semibold hover:no-underline">
                    {section.title}
                  </AccordionTrigger>
                  <AccordionContent className="space-y-4 text-sm">
                    {section.content}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </DocContext.Provider>
        </article>
      </div>
    </PageShell>
  );
};

export default Documentation;
