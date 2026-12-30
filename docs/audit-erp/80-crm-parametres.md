# 80. CRM, lot 2 : paramètres

**État : 30/12/2026. V623 et V624 écrites, branche locale `module/crm-parametres`, pas en production.** Deuxième des six lots du CRM. Le lot 1 est au [document 79](79-crm-chaine-fiable.md).

## Ce qui change

| Sujet | Avant | Après |
|---|---|---|
| Étapes et probabilités | Six étapes fixes | Liste de la société : libellé, ordre, probabilité, active ou non |
| Source d'un contact | Texte libre | Liste de la société ; les anciens textes restent |
| Motif de perte | Texte libre | Liste de la société, avec une précision facultative |
| Type d'activité | Cinq types fixes | Liste de la société |
| Numéro d'une affaire | Aucun | `AFF-AAAA-#####`, attribué par la base, à la création |

## Règles tenues par la base

- « Gagné » et « Perdu » se renomment, mais restent actifs, à la fin, à 100 % et 0 %.
- Une valeur déjà utilisée ne se supprime pas : elle se désactive. Elle reste lisible, sans être proposée.
- Il reste toujours une étape ouverte et une valeur active par liste.
- Si un collègue a changé la liste entre-temps, l'enregistrement est refusé.
- Sans réglage, une société garde les valeurs de départ, traduites en français et en anglais.
- Le droit `crm.settings` est exigé pour modifier une liste.

## À savoir avant le déploiement

- **Base et écrans ensemble.** Avec V623, un motif de perte exigé se choisit dans la liste : l'ancien écran, qui envoie un texte libre, serait refusé.
- Les affaires existantes reçoivent un numéro, dans l'ordre de leur création et selon leur année.
- Les anciens motifs de perte restent affichés comme précision, sans code.
- À l'import des contacts, une source absente de la liste est signalée ligne par ligne.
- Le format du numéro se règle dans **Paramètres → Numérotation des pièces**.

## Preuves

- Base : `CrmChaineFiableIT` (scénarios `crm-chaine-fiable.sql` et `crm-parametres.sql`), `SchemaMigrationIT`, `IsolationSocietesIT`, `NumerotationTransverseIT`.
- API : `StocksCrmAssetsApiIT`, `NumberingApiIT`.
- Écrans simulés : `crm-parametres.spec.ts` (1440, 768, 390 et 320 px, français et anglais), `crm-chaine-fiable.spec.ts`, `crm-link-review.spec.ts`.
- Parcours connectés 60 et 61 : verts sur site le 30/12/2026 (API Java et PostgreSQL jetables, base neuve à V624). **Pas encore rejoués dans le nuage.**

## Suite

Lot 3 : contacts et clients (doublons, lien avec le client, commercial par nom, anonymisation).
