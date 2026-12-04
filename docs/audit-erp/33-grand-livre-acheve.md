# 33 — Module Grand livre : achèvement (27-28 novembre 2026)

Premier module traité selon la règle « achever module par module » : audit des écrans et de la
base, comparaison aux références, responsive, pièces imprimées, parcours connectés nuage et sur
site. Migration **V157** (jumelle Supabase `20261128100000_*`).

## Périmètre

Sept pages : `/journal` (écritures), `/journal/transactions`, `/journal/master-data`,
`/journal/charts`, `/journal/reporting`, `/journal/control`, `/journal/settings`, avec leurs
onglets, la saisie d'écriture et les dialogues du plan comptable.

## Comparaison aux références

Références : SYSCOHADA révisé et Acte uniforme relatif au droit comptable (AUDCIF, art. 17 à 24 :
organisation, pièces justificatives, livre-journal, grand livre, balance, intangibilité,
conservation) ; SAP S/4HANA (FB50 / FB03 saisie et affichage, FBL3N postes individuels, F.08
balance, F.01 états, FAGL_FC_VAL réévaluation) ; Sage 300 (lots, journal de report, balance,
liste des transactions par compte) ; Sage X3 (grand livre, balance, centralisation des journaux).

| Exigence | Référence | État avant | État après |
|---|---|---|---|
| Livre-journal par journal et par période | AUDCIF art. 19 ; X3 « journaux » ; Sage 300 journal de report | Brouillard des seules écritures cochées | « Imprimer » sur `/journal/transactions` : écritures du filtre (journal, période, recherche), par date et pièce, totaux, écart |
| Grand livre par compte, période, report à nouveau, solde progressif | AUDCIF art. 19 ; SAP FBL3N ; Sage 300 liste des transactions | Vue `gl_ledger_detail` sans période, non affichée | `gl_ledger()` + onglet « Grand livre » imprimable (solde avec sens D / C) |
| Balance générale à six colonnes (ouverture, mouvements, clôture) | SYSCOHADA ; SAP F.08 ; Sage 300 balance | Quatre colonnes, sans période | `gl_balance()` + onglet « Balance générale » imprimable, équilibre contrôlé |
| Soldes justes après contre-passation | Toutes | **Faux** : origine « reversed » exclue, inverse gardée (soldes, balance, compte de résultat, bilan, plan comptable, API sur site) ; vue `gl_trial_balance` comptant les brouillons ; lecture tronquée à 1 000 lignes | Vues et API comptent « posted » + « reversed », brouillons exclus, toutes les pages lues |
| Écriture de détermination du résultat | AUDCIF art. 19 (clôture) ; SAP / Sage report à nouveau | Sans objet (éditions absentes) | Exclue des mouvements par défaut (balance « avant affectation »), incluse sur option ; jamais dans l'ouverture d'une période suivante |
| Pièce comptable imprimable (numéro, journal, date, lignes, signatures) | AUDCIF art. 17-18 ; SAP FB03 | Écran Transactions seulement ; `/journal` sans impression | Les deux écrans ; brouillon marqué « SANS VALEUR » |
| Signatures et mentions réglables par société | Règle « tout paramétrable » | Écrites dans l'écran | `gl_document_settings` (droit `accounting.documents`), onglet « Impression » des paramètres |
| Journaux de référence | SYSCOHADA (journaux auxiliaires) ; SAP types de pièces | Libellés recopiés dans l'écran | Lus dans `accounting_journals` |
| Intangibilité, numérotation continue, piste d'audit | AUDCIF art. 19-20 | Déjà en place (V38, V120) | Inchangé ; contrôle d'intégrité mesuré (voir plus bas) |
| Écritures d'abonnement (récurrentes) | SAP FBD1 ; Sage 300 écritures récurrentes | Absent | **Non traité** |
| Extourne automatique (écritures de régularisation) | SAP F.81 ; Sage 300 auto-reverse | Contre-passation manuelle seulement | **Non traité** |
| Lettrage manuel des comptes de tiers et d'attente | SAP F-03 / F-32 ; Sage lettrage | Lettrage automatique des comptes clients seulement (V49) | **Non traité** |

Les trois écarts non traités sont des fonctions nouvelles (lot à part), pas des défauts de
l'existant.

## Écarts trouvés et corrigés

| Écran / objet | Écart | Correction |
|---|---|---|
| Base (V157) | Soldes faux après contre-passation, brouillons comptés, éditions légales absentes | Voir le tableau ci-dessus |
| API Java `/gl/account-balances` | Même exclusion des écritures contre-passées | Corrigée ; routes `/gl/balance`, `/gl/general-ledger`, `/gl/document-settings` |
| `/journal` | Libellés anglais (« Post Entry », « Balanced », « All », « Debit Total », bandeau) | Français partout |
| `/journal` | Sélecteur « Journal » de la saisie jamais envoyé (contrôle mort) | Retiré : « Attribué à l'enregistrement selon l'origine » (`journal_for_source` en base) |
| `/journal` | Équilibre comparé en virgule flottante | Comparaison au centime |
| `/journal` | Filtre d'origine limité à trois codes, origines en code brut | Origines présentes, libellés français |
| `/journal` | Dates ISO, devise « XOF » en dur | JJ/MM/AAAA, devise de la société |
| `useJournalEntries` | Sans pagination ni filtre de société | Toutes les pages, clé `["journal-entries", tenantId]` |
| `/journal/transactions` | ~20 origines affichées en code brut | `src/lib/gl-labels.ts` ; un test échoue si `journal_for_source` nomme une origine sans libellé |
| Impressions | Ni devise, ni marque de brouillon, signatures fixes, dates via `new Date()` | Devise, filigrane brouillon, signatures du réglage, `dateFr` (écriture, brouillard, journal, balance, grand livre, états, notes annexes, à-nouveaux) |
| États SYSCOHADA | Liste brute sans identité de la société | Moteur de pièces : en-tête société, période, comparatif N-1, mention et signatures réglées |
| `/journal/reporting` | « XOF » en dur (8 endroits) ; « Balance de verification » | Devise de la société ; balance générale |
| `/journal/master-data` | Type de compte en anglais, « XOF » en dur | Libellés de `ACCOUNT_TYPES`, devise de la société |
| Notes annexes | Période fixée sur l'année civile | Exercice de la société (`tenants.fiscal_year_start`) |
| `/journal/settings` › Devise | Texte périmé (« les cours BCEAO arrivent avec un lot futur ») | Renvoi vers Paramètres → Devises et cours (V124-V130) |
| États, correspondances | Deux listes déroulantes débordaient à 320 / 390 px | Conteneur et liste rétrécissables |

## Vérifications

| Contrôle | Résultat |
|---|---|
| `GrandLivreEditionsIT` (contre-passation neutre, brouillon exclu, balance six colonnes équilibrée, grand livre, réglages et droit) + `SchemaMigrationIT`, `AuthorizationsApiIT`, `LedgerApiIT`, `OpenApiContractIT` | verts |
| `tests/e2e/gl-responsive.spec.ts` : 7 pages × tous les onglets (dont Grand livre, Impression) × 320 / 390 / 768 / 1440 px, saisie à 320 / 390 / 768 px, 2 dialogues | 35 / 35 |
| `tests/e2e/gl-impressions.spec.ts` : écriture, brouillon, brouillard, pièce depuis `/journal`, balance générale, grand livre, livre-journal, compte de résultat, note annexe, à-nouveaux (PDF relus dans `output/gl-impressions`) | 45 / 45 (avec le responsive) |
| Parcours sur site 50, 97, 98 avec V157 (balance, grand livre, réglage d'impression enregistré par l'API) | 11 / 11 |
| Parcours nuage 50, 97, 98 avec V157 déployée sur Supabase (28 nov., avec V156, V158, V160) | 11 / 11 |

## Contrôle d'intégrité (`gl_integrity_checks`) mesuré sur le nuage

Société de test, 1 457 écritures, 2 968 événements d'audit : 1,4 s au total, dont 75 ms pour la
chaîne SHA-256 et 937 ms pour le contrôle du plan comptable (`chart_of_accounts_issues`). Le coût
suit la taille du plan, pas le nombre d'écritures ; le délai Supabase (8 s) n'est pas proche. Le
dépassement vu une fois pendant les parcours venait de la charge du pooler.

## Points restants

- Écritures d'abonnement, extourne automatique, lettrage manuel : lot à part.
- `GLPostingConfig.tsx` (historique des lots sur le tableau de bord `/`) garde des en-têtes
  anglais : à reprendre avec le tableau de bord.
- `MODULE_JOURNALS` (`use-gl-batches.ts`) associe en dur un module à ses journaux : à dériver de
  `journal_for_source` si un journal change.
