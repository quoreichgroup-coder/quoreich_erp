# 76. CRM, lot 1 : chaîne fiable

**État : 30/12/2026. V620 à V622 écrites, branche locale `module/crm-chaine-fiable`, PR ouverte, pas en production.** Premier des six lots validés après l'audit du CRM.

## Ce qui change

| Sujet | Avant | Après |
|---|---|---|
| Devis tiré d'une affaire | Seulement à « Gagné », une ligne, sans TVA, montant relu dans la devise du client | Dès une étape ouverte, dans la devise de l'affaire, avec articles, remises et TVA |
| Affaire gagnée | Saisie à la main | À la confirmation de la commande (réglable) |
| Affaire perdue | Sans motif | Motif obligatoire (réglable) |
| Affaire close | Modifiable | Verrouillée ; réouverture avec motif, refusée si la commande est confirmée |
| Montant et devise après devis | Modifiables | Suivent le devis |
| Suppression d'une affaire qui a un devis | Possible | Refusée : elle s'archive |
| Montants | Masqués par l'écran seulement | Masqués par la base ; un agent voit ceux de ses affaires |
| Totaux | Devises additionnées telles quelles, archivées comprises | Devise de la société, sans les archivées ; montants non comptés annoncés |
| Journaux | Modifiables par un utilisateur | Tenus par la base |
| Agent et Responsable | Cumul possible par la matrice des rôles | Refusé partout ; les cumuls existants restent |
| Membre à choisir | Identifiant technique à saisir | Liste de noms |

## Réglages par société (Paramètres du CRM, droit `crm.settings`)

| Réglage | Défaut |
|---|---|
| Gagner l'affaire à la commande | Oui |
| Exiger un devis pour gagner | Oui |
| Motif de perte obligatoire | Oui |
| Affaires des collègues visibles | Oui |
| Validité d'un devis | 30 jours |

## À savoir avant le déploiement

- **Base et écrans ensemble.** Après V621, la colonne `amount` ne se lit plus en direct. L'ancien écran ne lira plus les affaires dans le nuage tant que le nouveau n'est pas publié.
- Les affaires déjà closes sans date au journal gardent une date de clôture inconnue.
- `crm.settings` est donné à l'administrateur et à l'administrateur CRM.

## Preuves

- Base : `CrmChaineFiableIT` (scénario `crm-chaine-fiable.sql`), `SchemaMigrationIT`, `IsolationSocietesIT`.
- API : `StocksCrmAssetsApiIT`.
- Écrans simulés : `crm-chaine-fiable.spec.ts` (1440, 768, 390 et 320 px), `crm-link-review.spec.ts`.
- Parcours connectés 60 et 61 : verts sur site le 30/12/2026 (API Java et PostgreSQL jetables, base neuve à V622). Le 60 vérifie que la commande confirmée gagne l'affaire. **Pas encore rejoués dans le nuage.**

## Suite

Lot 2 : étapes, probabilités, sources, motifs, types d'activité et numérotation paramétrables. Aujourd'hui, étapes et probabilités par défaut restent fixes.
