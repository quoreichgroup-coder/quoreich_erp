# QUOREICH GROUP | QERP
*Intelligence Beyond Boundaries*

# HR & PAYROLL — Final Quality Assurance, Corporate Standardization & MVP Closure

**Référence : HRP-CLOSE-001 | Version 1.0 | 17 décembre 2026**  
**Statut : instructions de clôture proposées — exécution et réception non attestées**

## 1. Mission et baseline

Finaliser le module RH & Paie existant, sans refonte ni extension du périmètre. Réconcilier le présent document avec `docs/impove/QERP_Audit_RH_Paie_MVP.md`, les décisions validées, MASTER, SGF, QBMG et les dernières versions du dépôt `quoreichgroup-coder/quoreich_erp`. Relever branche, commit, migrations, environnement et inventaire des onglets réellement disponibles. Préserver les acquis V80–V104, V148–V154 et V181–V185 identifiés dans l'audit, ainsi que toute évolution ultérieure vérifiée. Les 17 actions MVP de la baseline restent à réceptionner ; ce document ne les remplace pas.

Appliquer Reuse First, Protected Core, Gate A et Gate B. Ne commencer aucune modification sans les autorisations applicables ; ne déployer ni migrer une base métier sans autorisation distincte. Aucun moteur parallèle, aucune duplication de services, aucune migration destructive. Toute nouvelle capacité non indispensable à un acquis approuvé rejoint le backlog Post-MVP. Consigner les écarts de périmètre et obtenir validation explicite. Le gel du périmètre ne signifie pas réception du produit.

## 2. Benchmark Sage et adaptation QERP

| Référence Sage | Application QERP dans le périmètre existant |
|---|---|
| Bulletins personnalisables, détaillés et clarifiés | Modèles d'édition cohérents, détails complets et lecture facile ; variante simplifiée seulement si déjà couverte |
| Éditions PDF individuelles et collectives, duplicatas | Réutiliser Document Center, archivage et contrôles d'accès existants |
| Modélisation comptable | Paramétrage des comptes, simulation fidèle, contrôle des écritures et rapprochement GL |
| États de contrôle et reporting Excel | Exports exploitables, filtres réels, totaux rapprochés |
| Assistants et navigation thématique | Documentation suivant les menus et onglets réels, parcours guidés |
| Distinction validé / payé | États distincts de calcul, approbation, comptabilisation, paiement et rapprochement |

Sage constitue une référence fonctionnelle et non une spécification légale locale. Ne pas importer DSN, PAS, SEPA ni autres dispositifs français. Ne pas introduire une compatibilité PNM ou un nouveau connecteur sans arbitrage. Vérifier les obligations Burkina Faso et le référentiel SYSCOHADA applicable avec un expert habilité et des sources datées.

## 3. Dernières anomalies et harmonisation UI

- HRP-UI-01 : Payroll Entry > Type and Setup > Pay Component (Quantity × Rate or Formula) : corriger alignements, champs conditionnels, unités, validation et responsive.
- HRP-UI-02 : Transactions > Temps et absences > Comptes libres à suivre : pagination ; inventorier les autres listes et réutiliser le composant standard. Pour volumes importants, pagination serveur, tri stable, filtres avant pagination, total exact, export du périmètre sélectionné et non de la seule page sauf choix explicite.
- HRP-UI-03 : Données de base > Employee : clic sur ligne ouvrant un panneau latéral droit accessible, avec sections détaillées selon droits ; réutiliser CRUD et mouvements datés. Archivage privilégié ; aucune suppression d'historique référencé.
- HRP-UI-04 : Rapports : reproduire l'absence de résultats et le sélecteur de dates inactif ; vérifier requêtes, droits, période, société, cache, erreurs et données réelles. Aucun rapport fictif.
- HRP-UI-05 : Paramètres RH / Paie > Référentiels et mouvements : harmoniser tableaux, formulaires, actions, modales et référentiels.
- HRP-UI-06 : Mon espace RH : vérifier liaison compte-salarié, droits individuels, demandes, approbations, soldes, bulletins et reprise en paie selon les fonctions existantes ; documenter le parcours réel.
- HRP-UI-07 : tester ordinateur, tablette et mobile (proposition : 360, 768, 1024, 1440 px), clavier, focus, zoom, libellés longs FR/EN ; aucun chevauchement, débordement ou bouton inaccessible.

## 4. Documentation fluide intégrée au standard des onglets

Inventorier la navigation réelle et reproduire exactement l'ordre, les intitulés FR/EN, les sous-menus et les onglets. Réutiliser le système d'aide QERP ; ne pas créer un portail documentaire parallèle. Pour chaque onglet, fournir : objectif, prérequis, rôles, chemin de navigation, description des champs (obligatoire, unité, source, valeur par défaut), étapes numérotées, exemple anonymisé, résultat attendu, statuts, erreurs fréquentes, actions suivantes et liens vers les onglets dépendants. Ajouter des captures réelles et anonymisées si disponibles ; aucune capture simulée présentée comme réelle.

| Rubrique indicative à réconcilier avec les onglets réels | Documentation attendue |
|---|---|
| Données de base | Salariés, contrats, affectations, imports, mouvements |
| Transactions | Temps, absences, variables, cycles, contrôles, régularisations |
| Payroll Entry / Type and Setup | Rubriques, bases, quantités, taux, formules, dates d'effet |
| Rapports | Filtres, périodes, interprétation, rapprochement et exports |
| Paramètres RH / Paie | Référentiels, règles pays, comptes, journaux, permissions |
| Mon espace RH | Activation, connexion, demandes, bulletins, confidentialité |
| Intégration Finance | Simulation, comptabilisation, paiement, rapprochement, erreurs |

Produire un guide de démarrage rapide, un guide gestionnaire, un guide administrateur, un guide salarié et une référence technique, en évitant les répétitions par liens internes. Inclure un scénario complet configuration → salarié → temps → paie → GL → paiement → rapport. Versionner la documentation avec la release ; vérifier liens, captures, traductions et cohérence avec les écrans. Les fonctionnalités absentes ou non autorisées doivent être identifiées, non décrites comme disponibles.

## 5. Traductions et encodage

Auditer clés i18n, menus, onglets, champs, validations, statuts, notifications, messages API, documents, noms de colonnes et modèles d'import. Maintenir FR/EN, terminologie homogène et formats locaux (dates, nombres, devise). Préserver codes métier et identifiants stables. Éliminer clés brutes, chaînes non traduites et textes tronqués. Corriger le mojibake tel que `BÃ©nÃ©ficiaire` en identifiant la source réelle (base, API, sérialisation, export ou ouverture du fichier). Ne pas réencoder aveuglément les données historiques. Tester notamment Bénéficiaire, Écriture, Prénom, Ouédraogo, Côte d’Ivoire et caractères non latins. Vérifier UTF-8 de bout en bout, XLSX Unicode natif, CSV UTF-8 et BOM selon profil Excel, polices PDF incorporées et glyphes corrects. Tester aller-retour export/import sans perte ni corruption.

## 6. Rôles, accès et Segregation of Duties (SoD)

Réconcilier le catalogue central RBAC, les permissions API, RPC/RLS Supabase, Java et l'interface. Ne pas créer des rôles parallèles. La matrice suivante exprime des responsabilités cibles, à mapper sur les rôles existants ; elle ne crée pas de droits automatiquement.

| Responsabilité | Autorisé selon habilitation | Interdit / séparation |
|---|---|---|
| Administrateur RH | Référentiels, dossiers, mouvements | Pas d'approbation de ses propres mouvements sensibles |
| Gestionnaire paie | Variables, préparation, calcul | Pas d'auto-approbation ni de paiement autonome |
| Approbateur paie | Contrôles et validation | Pas d'approbation de son propre cycle |
| Comptable GL | Contrôle et comptabilisation | Pas de modification des bulletins validés |
| Trésorier | Préparation du paiement | Pas d'auto-approbation du lot |
| Approbateur paiement | Validation du lot | Pas de validation de son propre lot |
| Auditeur | Lecture et preuves autorisées | Aucune modification |
| Salarié | Ses données et demandes autorisées | Aucun accès aux données d'autrui |
| Responsable hiérarchique | Demandes de son périmètre | Pas d'accès salarial par défaut |

Vérifier explicitement `view_payroll` / `view_sensitive`, exports, PDF, liens de téléchargement, accès direct par identifiant, isolation tenant, révocation, délégations et cumul de rôles incompatibles. Contrôles serveur obligatoires, refus explicites, audit des actions sensibles. Tester chaque rôle en positif et négatif sur les deux adaptateurs. Aucune donnée salariale ou bancaire réelle dans les preuves de test.

## 7. Intégration Payroll → General Ledger (GL) → Treasury

Réutiliser les services Finance/GL/Analytique/Trésorerie existants. Identifier les propriétaires et contrats d'intégration ; transmettre une fiche intermodule (source, destination, événement, champs, identifiants, droits, idempotence, erreurs, tests, responsable) à l'agent concerné ou la déposer dans sa documentation de périmètre. Ne pas modifier le cœur GL sans accord.

### 7.1 Paramétrage et simulation

Contrôler société, exercice, période ouverte, journal, devise, comptes actifs et imputables, correspondances par rubrique/cotisation, axes analytiques, règles d'arrondi, références et dates. Les comptes SYSCOHADA sont configurés et validés par le métier, jamais supposés universels. Une correspondance manquante bloque la comptabilisation ; aucun compte d'attente silencieux. Si un compte d'attente est explicitement autorisé, prévoir suivi, justification et apurement.

La simulation doit provenir de la même logique serveur et des mêmes données versionnées que l'écriture définitive ; aucune approximation front. Si les paramètres changent après simulation, invalider l'aperçu et imposer un nouveau contrôle. Préserver les snapshots historiques.

### 7.2 Écritures et rapprochement

| Événement | Débit indicatif | Crédit indicatif |
|---|---|---|
| Constatation paie | Charges de rémunération | Dette nette salarié et dettes fiscales/sociales, autres retenues selon nature |
| Charges patronales | Charges sociales patronales | Organismes sociaux |
| Paiement confirmé | Dette nette salarié | Banque ou compte de règlement configuré |
| Versement aux organismes | Dette fiscale/sociale | Banque |
| Régularisation / contrepassation | Selon écriture d'origine et motif | Selon écriture d'origine et motif |

Ce tableau est un schéma conceptuel à valider, non un plan de comptes ni une instruction de comptabilisation automatique. Vérifier les avances, acomptes, retenues, remboursements et autres rubriques selon leur nature et leur configuration.

Contrôles obligatoires : débit = crédit par écriture et devise ; aperçu = écriture finale ligne à ligne ; rapprochement des charges, dettes et net à payer avec les bulletins ; ventilation analytique totale cohérente ; rapprochement des rémunérations dues par salarié (V183) ; journal et grand livre consultables ; références cycle/bulletin/écriture/lot de paiement traçables. Prévenir doublons par clé d'idempotence, concurrence et retry ; atomicité ou mécanisme de reprise contrôlé ; aucun statut « comptabilisé » sans preuve GL, ni « payé » sans confirmation de règlement. Tester période fermée, compte absent, erreur réseau, double clic, échec partiel, rejet bancaire, régularisation et contrepassation. Ne jamais réécrire une écriture validée silencieusement.

## 8. Standard corporate des documents et exports

Réutiliser QERP Document Center, modèles, services de génération et règles de branding existants. Respecter QUOREICH GROUP (bleu/orange, Montserrat et Playfair selon charte) pour les documents produit ; sur les bulletins et états métier, privilégier identité et logo de la société employeur, avec marque QERP discrète si autorisée. Ne pas substituer le logo QUOREICH à celui du client. Utiliser les actifs et polices autorisés, sans créer de nouvelle charte.

### 8.1 PDF

A4 portrait ou paysage selon contenu, marges régulières, titres hiérarchisés, en-têtes répétés, pied de page, pagination X/Y, société, période, devise, filtres, référence, statut et date d'édition. Tableaux alignés, montants à droite, séparateurs homogènes, totaux visibles, aucune ligne coupée ni colonne hors page. Texte sélectionnable, polices incorporées, rendu lisible en impression noir et blanc. Filigrane brouillon si applicable ; confidentialité et droits vérifiés à la génération et au téléchargement. Tester 1, 2 et plusieurs pages, libellés longs, zéro, négatifs, grands montants et données manquantes. Vérifier visuellement les PDF réels.

### 8.2 Excel XLSX

Vrai fichier XLSX, pas HTML renommé. En-têtes corporate sobres, métadonnées et filtres, tableau structuré, volets figés, largeurs adaptées, dates et montants typés, codes/matricules avec zéros initiaux conservés, devise explicite, totaux contrôlés. Éviter cellules fusionnées dans la zone de données ; séparer synthèse et détail uniquement si utile. Paramétrer impression et répétition des titres. Aucun contenu utilisateur interprété comme formule ; tester ouverture Excel, filtres, tri, grands volumes et concordance avec PDF/GL. Pour fichiers d'import, respecter le schéma existant sans décorations incompatibles.

### 8.3 CSV

Format machine-readable, sans logo, lignes décoratives ni cellules fusionnées. En-têtes stables, UTF-8, profil séparateur/décimales/quoting/BOM documenté ; profil Excel FR si nécessaire, profil intégration conforme au contrat destinataire. Dates ISO, valeurs nulles définies, échappement des séparateurs et retours ligne, protection contre injection de formules pour exports destinés au tableur sans altérer les fichiers d'intégration. Vérifier nombre de lignes, colonnes, totaux, encodage et import réel. Ne pas imposer un format bancaire ou comptable non validé.

### 8.4 Catalogue à réceptionner

Inventorier les documents réellement disponibles : bulletin, registre de paie, journal/aperçu comptable, états de charges, déclarations, cumuls, rémunérations dues, paiements, temps/absences, congés, états salariés et documents de départ si couverts. Pour chaque document : source, modèle, format, droits, filtres, référence, statut, tests et preuve de rendu. Nommage cohérent, par exemple `PAYSLIP_<matricule>_<YYYY-MM>_<version>.pdf`, sans données personnelles superflues.

## 9. Bulletin de paie corporate — priorité de clôture

Produire un bulletin détaillé, professionnel, lisible et complet, inspiré de la clarté des éditions Sage. Utiliser exclusivement les résultats figés du moteur existant et les informations historiques applicables. Le maximum d'informations signifie toutes les informations utiles, disponibles, autorisées et légalement pertinentes, pas une accumulation de données privées.

| Zone | Informations à afficher selon applicabilité et disponibilité |
|---|---|
| En-tête employeur | Logo, raison sociale, adresse, établissement, identifiants légaux/fiscaux/sociaux requis |
| Identification salarié | Nom, prénom, matricule, emploi historique, catégorie/classification, service, date d'entrée, contrat si pertinent, identifiant social si requis |
| Période | Mois, dates début/fin, date de paiement prévue ou effective clairement distinguée, devise, référence, statut |
| Temps | Jours/heures de référence, travaillés, absences, heures supplémentaires et unités pertinentes |
| Rémunération | Salaire de base, primes, indemnités, commissions, rappels, avantages et autres gains applicables |
| Retenues | Cotisations salariales, impôts, avances/acompte et autres retenues autorisées |
| Charges employeur | Bases, taux et montants patronaux lorsque disponibles et pertinents |
| Synthèse | Brut, assiettes utiles, total retenues, net à payer, charges patronales et coût employeur si pertinent |
| Cumuls | Brut, net, impôts, cotisations et autres cumuls disponibles, avec période de cumul explicite |
| Congés | Acquis, pris et solde à date si disponible et validé |
| Pied | Mode de règlement, référence documentaire, date/version, mentions légales validées, confidentialité, pagination |

Tableau principal : code/libellé, quantité ou base, unité si utile, taux, gains, retenues salariales, charges patronales selon modèle. Distinguer assiette et quantité ; ne pas inventer de taux ni afficher zéro pour une donnée inconnue. Masquer les coordonnées bancaires complètes et données non nécessaires. Ne pas inclure de diagnostic médical. Mettre le net à payer en évidence sans surcharger la page. Préférer une page A4 lorsque lisible ; plusieurs pages si nécessaire avec en-têtes répétés et synthèse finale. Ne pas réduire excessivement la police pour forcer une page.

### Maquette structurelle (non contractuelle)

```text
[LOGO EMPLOYEUR]  RAISON SOCIALE              BULLETIN DE PAIE
Identifiants et adresse                      Periode / Reference / Statut
-----------------------------------------------------------------------
SALARIE                                      EMPLOI / CONTRAT / SERVICE
Matricule / Nom / Entree                     Temps / Devise / Paiement
-----------------------------------------------------------------------
Code | Rubrique | Base/Qte | Taux | Gains | Retenues | Part employeur
 ... | Donnees issues du calcul fige et des referentiels historiques
-----------------------------------------------------------------------
BRUT | TOTAL RETENUES | CHARGES EMPLOYEUR         NET A PAYER
-----------------------------------------------------------------------
Cumuls de periode | Conges (si disponibles) | Mentions applicables
Confidentiel | Reference | Version | Page X/Y
```

Tester bulletin normal, entrée/sortie, absence, heures supplémentaires, rappel, acompte, nombreuses rubriques, réédition historique et duplicata. Un bulletin approuvé/clôturé ne change pas après modification du salarié, des rubriques ou des barèmes. Distinguer correction réglementaire via régularisation et simple réédition. Vérifier exactitude des totaux contre moteur et GL, accès individuel, édition collective si existante, et absence de données d'un autre salarié. Le modèle légal Burkina Faso doit être validé par le métier avant production.

## 10. Recette finale et preuves

| ID | Test / preuve obligatoire | Critère |
|---|---|---|
| C01 | Baseline et matrice des 17 actions MVP | Chaque action reliée à une preuve ou réserve |
| C02 | UI et pagination | Scénarios réels, volumes représentatifs, responsive sans anomalie bloquante |
| C03 | Documentation par onglet | Parcours complet reproductible, FR/EN cohérents |
| C04 | Encodage et traduction | Aucun mojibake ni clé brute sur parcours testés |
| C05 | RBAC/SoD et isolation | Aucun accès non autorisé ni auto-approbation interdite |
| C06 | Calcul et historique | Cas témoins validés, aucun écart inexpliqué, snapshots préservés |
| C07 | Simulation et GL | Équilibre exact, concordance ligne à ligne, aucun doublon |
| C08 | Paiements et rapprochement | États justifiés, dettes et règlements rapprochés |
| C09 | PDF corporate | Inspection visuelle de tous les modèles applicables |
| C10 | Bulletin | Exactitude, lisibilité, confidentialité et validation métier |
| C11 | XLSX/CSV | Ouverture et réimport si applicable, typage, encodage, totaux exacts |
| C12 | Rapports | Filtres réels, résultats cohérents avec sources et exports |
| C13 | Mon espace RH | Accès nominatif, demandes et approbations selon périmètre |
| C14 | Parité technique | Java/PostgreSQL et Supabase, migrations jumelles si applicables |
| C15 | Recette intégrée | Deux cycles mensuels de test, régularisation et non-régression |
| C16 | Conformité locale | Barèmes, comptes, documents et cas témoins approuvés par expert |

Exécuter tests unitaires, intégration SQL/API, E2E navigateur, tests de droits et performance. Utiliser données synthétiques anonymisées et environnements autorisés. Pour chaque test : ID, prérequis, jeu de données, étapes, attendu, observé, statut PASS/FAIL/BLOCKED/NOT RUN, preuve, commit et environnement. Ne pas assimiler un test non exécuté à une réussite. Les cibles sont des critères proposés, non des résultats obtenus.

## 11. Livrables de clôture et décision

- `HRP_SCOPE_FREEZE_REGISTER.md` : baseline, inclus/exclus, écarts et décisions.
- `HRP_FINAL_QA_REPORT.md` et matrice CSV des tests et preuves.
- `HRP_RBAC_SOD_MATRIX.csv` : rôles existants, droits, conflits et tests.
- `HRP_GL_RECONCILIATION_REPORT.md` : simulations, écritures, rapprochements et exceptions.
- `HRP_DOCUMENT_CATALOG.csv` : modèles, formats, droits et résultats de contrôle.
- Échantillons PDF, XLSX, CSV anonymisés, incluant bulletins et écritures.
- Documentation FR/EN actualisée dans les emplacements standards existants ; guide Mon espace RH.
- Fiches intermodules, liste des fichiers modifiés, migrations, résultats CI, réserves et backlog Post-MVP.
- `HRP_UAT_HANDOVER.md` : données, comptes de test sans secrets, scénarios et instructions de recette.
- `HRP_GO_NO_GO.md` : recommandation motivée et validations attendues.

Les noms proposés sont à adapter aux conventions existantes sans duplication. Clôturer le Scope Freeze après validation de la baseline ; déclarer READY FOR UAT uniquement après preuves suffisantes et absence d'anomalie bloquante de sécurité, calcul, GL ou confidentialité. La réception UAT et le Go Production restent des décisions distinctes soumises aux autorisations Gate A/B applicables. Si une preuve manque, déclarer BLOCKED ou NO-GO avec motif et action ; ne jamais masquer un écart. Aucun déploiement automatique.

## 12. Sources et limites

Sources internes : `QERP_Audit_RH_Paie_MVP.md` (baseline du 8 décembre 2026), dépôt QERP et observations utilisateur sur les écrans. La baseline a été consultée ; le dépôt n'a pas fait l'objet d'une nouvelle inspection exhaustive pour ce document.

Sources Sage officielles consultées le 17 décembre 2026 :

- [Sage 100 Paie & RH — fiche produit, octobre 2025](https://www.sage.com/fr-fr/-/media/files/sagedotcom/france/documents/pdf/documentation-2/52-fp-sage-100-paie-rh-102025.pdf)
- [Gérer les bulletins PDF depuis Sage Paie](https://fr-kb.sage.com/portal/app/portlets/results/viewsolution.jsp?solutionid=211010150055167&view=print)
- [Importer/exporter le modèle comptable — Sage 100 Paie & RH](https://fr-kb.sage.com/portal/app/portlets/results/viewsolution.jsp?solutionid=210905150045939&view=print)
- [Imports paramétrables Excel — Sage 100 Paie & RH](https://fr-kb.sage.com/portal/app/portlets/results/viewsolution.jsp?solutionid=211010150033521)

Les standards corporate détaillés, la matrice SoD cible, les scénarios de recette et la maquette du bulletin sont des propositions QERP, non des fonctionnalités Sage certifiées ni des obligations légales établies. Aucun code, test, PDF métier ou déploiement n'a été réalisé dans le cadre de la rédaction. La conformité Burkina Faso et l'état des bases restent à vérifier.
