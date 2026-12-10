# Harmonisation complète du design system QERP

> **For agentic workers:** Use the parallel-agent workflow for the independent domain migrations, then one integrated verification/review pass.

**Goal:** Terminer l'application des conventions QERP à toutes les pages navigables et à leurs composants métier, avec une vérification exhaustive des routes et des contrôles partagés.

**Spec:** `docs/design-system.md`, charte déjà déposée, choix visuels déjà validés et demande explicite de terminer l'harmonisation. L'orientation existante est conservée, sans nouvelle conception à approuver.

**Architecture:** Tokens et primitives existants ; PageHeader pour les titres métier ; Table pour le confinement accessible des grilles, cartes mobiles conservées sur les listes déjà migrées ; service central de dialogues asynchrones pour remplacer les fenêtres natives ; contrôles tactiles et restitution du focus renforcés dans les primitives. Les tableaux complexes gardent un défilement local plutôt qu'une conversion en cartes qui altérerait leurs regroupements.

**Tech Stack:** React/TypeScript, Tailwind, shadcn/Radix, TanStack Query ; outils de tests installés, aucune nouvelle dépendance.

## Contraintes

- Bleu #0062db, accent #ff8a51 ; Montserrat interface, Playfair Display titres principaux. Thèmes et préférences existants conservés.
- Bandeau blanc du logo QERP inchangé : 56 px, logo 128 px centré, uniquement arrondi inférieur gauche 12 px. Favicon et couleurs/proportions conservés.
- Aucun changement de calcul, mutation, endpoint, droit, cache ou périmètre d'export métier. Invariants CFO/tenants de AGENTS.md prioritaires ; ne pas afficher un montant masqué dans une nouvelle propriété HTML.
- Les modifications du lot précédent restent présentes ; fichiers d'audit utilisateur hors périmètre. Checkout existant `i18n/poc-langues` et snapshots dans `output/design-system-final`.
- Composants natifs spécifiques (calendrier, SVG, contenu imprimé) évalués selon leur usage ; ne pas remplacer leurs contrôles internes à l'aveugle. Exceptions documentées avec motif.
- Sur mobile : contrôles courants au moins 44 px, texte des champs 16 px, formulaires sur une colonne ; KPI sur deux colonnes si lisibles. Aucun masquage global des débordements.
- Les dialogues natifs sont remplacés par des fonctions asynchrones : `appPrompt(message, defaultValue?)`, `appConfirm(message)`, `appAlert(message)` de `@/lib/app-dialogs`, montées par le composant racine. Garder les gardes trim/validation et attendre la réponse avant toute mutation.
- Le parent prend en charge App.tsx, src/components/ui, PageShell/PageHeader, styles et utilitaires partagés, les pages hors domaines, l'audit, la documentation et les tests d'intégration. Les agents ne modifient que leurs fichiers de `output/design-system-final/ownership.json`.

## Tâches

- [x] Socle partagé : champs/boutons/tableaux, noms accessibles, dialogues asynchrones, focus sans Trigger et disparition d'initiateur. Tests en échec avant correction.
- [x] Finance/comptabilité/trésorerie/CRM : en-têtes, tables, formulaires, couleurs sémantiques et confirmations. Invariants CFO conservés.
- [x] Achats/ventes/stocks : mêmes conventions, importations et contrôles compris ; terminer les deux finitions de focus/chargement signalées.
- [x] RH/projets/budgets/notes de frais/risques/conformité : mêmes conventions.
- [x] Pages et composants transverses : accueil, paramètres, documentation, autorisations, pièces jointes et préférences.
- [x] Audit de toutes les routes : absence d'erreurs de rendu et de débordement à 320/390/768/1440, thèmes, en-têtes et formulaires ; scénarios remplis pour les familles métier et confirmations.
- [x] Revue finale indépendante ; TypeScript, lint, tests, compilation et audit de conformité. Actualiser README et documentation sans présenter une migration métier future comme livrée.
- [x] Actualiser l'aperçu 8081 avec son API localhost:8093 conservée ; vérifier la compilation réellement servie et les icônes avec données simulées.

**Inventaire initial :** `output/design-system-final/inventory.json` ; répartition exclusive `ownership.json`. Les compteurs initiaux sont indicatifs et seront affinés par l'analyse JSX pour écarter les chaînes HTML des documents.
