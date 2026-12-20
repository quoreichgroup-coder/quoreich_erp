# QUOREICH GROUP | QERP
*Intelligence Beyond Boundaries*

# MAINTENANCE (EAM) — Gel du périmètre MVP

**Référence : EAM-FREEZE-001 | Version 0.1 | 20 décembre 2026**
**Statut : PROPOSÉ — non prononcé. Le gel ne vaut qu'après réponse du propriétaire aux décisions bloquantes (§6) et
recette métier (§7). Le gel du périmètre ne signifie pas réception du produit.**

## 1. Objet et baseline

Fixer ce qui est livré dans le MVP Maintenance et ce qui ne l'est pas, pour que toute évolution ultérieure passe par
une décision explicite. Base de référence :

| Élément | Valeur |
|---|---|
| Socle fusionné | `origin/main` `697bbdb` : V265–V270 (EAM), V350–V351 (audit 47) |
| Corrections de l'audit approfondi | branche `module/maintenance-audit-profond`, commits locaux `3197a54` (V400), `37cdd1a` (V401), `c6849b0` (V402), `e65a22b` (V403), puis écran et documentation |
| Rapport d'audit | `QERP-audits/AUDIT_MAINTENANCE_PROFOND_2026-12-20.md` (constats M-01 à M-24, décisions D-A à D-F) |
| Documents liés | `docs/maintenance-matrice-p0.md`, `docs/recette-maintenance-mvp.md`, `docs/maintenance-technique.md`, guides utilisateur FR / EN |
| Déploiement | V350–V351 au nuage le 19/12/2026 ; **V400–V403 ni poussées ni déployées** |

Règles applicables : Reuse First, Protected Core, Gate A / Gate B, « tout paramétrable », isolation stricte des
sociétés, une branche par module. Aucune migration destructive, aucun moteur parallèle.

## 2. Périmètre MVP (dans le gel)

| Domaine | Capacités | Référence |
|---|---|---|
| Objets techniques | Emplacements, équipements depuis les classes et caractéristiques, montage / démontage daté, nomenclature, import, identification | FC-05-P0 objets ; P114, P116, P120, P122, P124 |
| Avis | Déclaration (téléphone compris), qualification, conversion en ordre, liste filtrée et paginée | P111, P125 ; V403 |
| Ordres de travail | Brouillon → libéré → en cours → clôture technique → clôture financière ; annulation motivée ; **ordre direct sans avis** ; **ajout de lignes motivé après libération** ; gammes ; contrôles ; prestations ; pièces jointes ; **bon de travail imprimable** | P111, P115, P120 ; V400 ; M-23 |
| Pièces | Réservation, sortie / retour en `stock_movements`, gel d'inventaire respecté, **tolérance de sortie paramétrable**, demande d'achat brouillon unique, **besoin net du reçu** | P111 ; V400, V402 |
| Temps | Confirmations partielles et finales, contre-passation, **imputation obligatoire à une opération quand l'ordre en a plusieurs** | V400 |
| Préventif | Plans calendaires et au compteur, stratégies, simulation, appel unique, **calcul automatique toutes les heures**, **plan en échec isolé et signalé**, report motivé | P113, P121 ; V401 |
| Planification | Calendriers, capacité, conflits internes, référence figée et approuvée, arrêts déclarés | P117–P119, P126 |
| Coûts et comptabilité | Coûts prévus / réels / engagés, compte des pièces paramétrable, section analytique de l'ordre sur les pièces **et sur la demande d'achat**, main-d'œuvre optionnelle à la clôture financière | V269, V350, V351, V402 |
| Indicateurs | Backlog, respect du préventif (**compteur compris**), MTTR, MTBF, disponibilité (« non disponible » plutôt que zéro, **équipements sans panne selon paramètre**), Pareto ; **tableau de bord du mois** | V269, V270, V401 ; M-13 |
| Droits et contrôle | 14 droits `maintenance.*`, **rôles système technicien / planificateur / responsable**, séparation des tâches (libération par un tiers, **levée pour les ordres générés**), idempotence par `request_id` **stable**, verrou de version | V402 ; M-06, M-17 |
| Technique | Point d'entrée unique `public.maintenance`, parité nuage / sur site, temps réel sur avis / ordres / alertes, purge des réponses de rejeu, FR / EN, 390 px, axe-core 0 violation | V401, V402 ; P125, P127, P128 |

## 3. Hors périmètre (décidé)

| Sujet | Décision |
|---|---|
| Garanties, réparables, rondes, multicompteurs, NSR, analyse des causes | P1 annulé le 11/12/2026 |
| Permis de travail, consignation | Bilan 48 §8, hors MVP |
| Mode hors ligne, envoi d'e-mails | Bilan 48 §8, hors MVP |
| MRP et module Production ; conflit Production–Maintenance (UAT-EAM-11) | Audit 47 §7 ; repris avec le module Production |
| Module Arrêts (UAT-EAM-18) | Arrêts déclarés à la main dans le MVP |
| Hiérarchie des paquets de stratégie (M-14) | Hors MVP ; V401 évite seulement la double copie d'une même gamme |
| Technicien lié aux salariés, coût par personne (M-15) | Post-MVP, avec le module RH |
| Source unique de « prochaine maintenance » avec les immobilisations (M-16) | Post-MVP |

## 4. Corrections livrées par l'audit approfondi

| Constat | Correction | Preuve |
|---|---|---|
| M-01 | Ajout de lignes après libération, ordre direct, dialogues à l'écran | V400 ; `MaintenanceAuditProfondIT.ajoutApresLiberation`, `ordreDirect` |
| M-02 | Opération unique imputée d'office, sinon refus ; écran sans « Ordre entier » à plusieurs opérations | V400 ; `confirmationSansOperation` ; `maintenance-audit.test.ts` |
| M-03 | Calcul isolé par plan, dépôt exigé, erreur affichée | V401 ; `planEnEchecIsole` |
| M-04 | Ordonnanceur horaire sur site et nuage, désactivable par société | V401 ; `ordonnanceurAutomatique` |
| M-05 | Paramètre `availability_includes_failure_free` (défaut : non), nombre d'équipements retourné | V401 ; `indicateursPreventifEtDisponibilite` |
| M-06 | `request_id` stable pour une même écriture | `maintenance-audit.test.ts` |
| M-07 | Paramètre `analytics_required_before_issue` (défaut : non) | V400 ; `sectionAvantSortie` |
| M-08, M-10 | Section sur la demande d'achat ; demandé net du reçu | V402 ; `demandeAchatSectionEtRecu` |
| M-12 | Listes filtrées, bornées, paginées | V403 ; `listesBornees` |
| M-13 | Tableau de bord du mois | écran ; vérifié par `tsc` et tests unitaires seulement |
| M-17, M-18 | Ordres générés libérables ; tolérance de sortie | V400 ; `ordreGenereLiberable`, `toleranceDeSortie` |
| M-19, M-22 | Respect du préventif au compteur ; purge | V401 |
| M-20 | Temps réel | V402 ; `tempsReel` |
| M-23 | Bon de travail imprimable | écran ; `maintenance-audit.test.ts` |
| M-24 | Rôles système | V402 ; `rolesSysteme` |
| M-07 (D-B) | Section analytique par défaut sur l'équipement, reprise sur chaque nouvel ordre ; champ sur la fiche | V404 ; `sectionParDefautEquipement` |
| M-11 (D-D) | Tables `eam_*` lisibles seulement par un administrateur ou un titulaire d'un droit `maintenance.*` ; réservations de stock toujours visibles des Stocks | V404 ; `coutsReservesAuxDroits` |
| M-09 (D-A) | Main-d'œuvre comptabilisée à chaque saisie de temps, datée du jour des travaux, au taux figé ; contre-passation inversée ; clôture ne reprend que les temps sans écriture ; réglage `labour_posting_timing` | V405 ; `mainOeuvreAuMoisDesTravaux` |

## 5. Écarts ouverts (non corrigés)

| Constat | Raison | Bloquant pour le gel ? |
|---|---|---|
| Capitalisation du gros entretien | Décision de l'expert-comptable (D-C) | Non (hors MVP si refusée) |
| M-21 Rangement du menu | Choix de navigation (D-E) | Non |
| M-14, M-15, M-16 | Hors MVP (§3) | Non |
| Main-d'œuvre : section lue à la saisie | Un `set_order_analytics` ultérieur ne ré-impute pas les temps déjà comptabilisés (règle, conséquence de D-A) | Non |
| Main-d'œuvre : règle analytique « obligatoire » sur le compte de charge | Peut refuser une saisie de temps (QG002) si l'ordre n'a pas de section | Non |
| Pièce comptable de main-d'œuvre sur l'ordre | En mode « à la saisie », l'ordre n'affiche pas de pièce : les écritures sont sur les confirmations | Non |

## 6. Décisions du propriétaire (20/12/2026)

| Décision | Réponse | Traduction |
|---|---|---|
| **D-A** moment de comptabilisation de la main-d'œuvre | Au mois des travaux | V405 (réglage société, « à la clôture » reste possible) |
| **D-B** section analytique par défaut | Sur l'équipement | V404 |
| **D-D** coûts des membres sans accès Maintenance | Masqués | V404 (politique restrictive `eam_access_read`) |
| **D-F** équipements sans panne dans la disponibilité | Non par défaut | V401 (déjà le défaut) |
| D-C capitalisation du gros entretien | Ouverte, à l'expert-comptable | Hors MVP si refusée ; non bloquante |
| D-E rangement du menu | Ouverte | Non bloquante |

## 7. Conditions de prononcé du gel

- [x] Réponses D-A, D-B, D-D, D-F consignées et traduites (V404, V405 ; D-F déjà en V401).
- [ ] Branche `module/maintenance-audit-profond` poussée, CI verte, PR fusionnée.
- [ ] V400–V405 déployées au nuage avec l'accord du propriétaire (`deploy-supabase.sh`), pg_cron vérifié.
- [ ] Parcours 111 et 113–128 rejoués sur site et dans le nuage après V405 ; parcours ajoutés pour l'ordre direct,
      l'ajout de lignes et l'impression du bon de travail.
- [ ] Recette métier du propriétaire sur `docs/recette-maintenance-mvp.md` (UAT-EAM-01 à 25).
- [ ] Signature du propriétaire sur la présente version.

## 8. Règle après le gel

Toute demande nouvelle va au backlog Post-MVP, sauf défaut bloquant constaté en recette. Un défaut bloquant se corrige
dans la plage de migrations réservée, avec test d'intégration rouge puis vert et parcours rejoué. Un changement de
périmètre exige une nouvelle version de ce document, signée.
