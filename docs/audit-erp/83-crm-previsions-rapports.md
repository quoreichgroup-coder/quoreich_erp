# 83. CRM, lot 5 : prévisions et rapports

**État : 31/12/2026. Branche `module/crm-previsions`, pas en production. Aucune migration.** Cinquième des six lots du CRM. Le lot 4 est au [document 82](82-crm-ecrans.md). La recette du module est dans [recette-crm.md](../recette-crm.md).

## Ce qui change

| Avant | Après |
|---|---|
| Un seul rapport, par étape, où les affaires closes gonflaient la prévision sans le dire | Trois onglets : Prévision, Gagné et perdu, Par étape |
| Pas de prévision par mois ni par commercial | Prévision par mois de clôture et par responsable : nombre, valeur, valeur pondérée |
| Motifs de perte saisis mais jamais comptés | Pertes par motif, résultats par responsable, taux de gain, durée moyenne, sur une période |
| Export CSV et PDF | CSV, Excel et PDF, avec le nombre de montants non comptés |
| Un chiffre ne menait nulle part | Chaque ligne ouvre la liste des affaires qu'elle compte |
| Taux de gain à 0 % sans affaire close | « — » : 0 % voudrait dire « tout perdu » |

## Règles

- Le rapport et la liste emploient la même fonction, `matchesScope` (`src/lib/crm-forecast.ts`) : leurs totaux ne peuvent pas diverger.
- Prévision : affaires en cours seulement, ni closes ni archivées. Une date de clôture passée va dans « Date dépassée », jamais dans un mois ; une affaire sans date va dans « Sans date ».
- Gagné et perdu : la période porte sur la date de clôture réelle. Par défaut, l'exercice en cours ; sans exercice, l'année civile. Une affaire close sans date est annoncée à part.
- Taux de gain = gagnées ÷ (gagnées + perdues), en nombre d'affaires.
- Montants convertis en devise de la société au cours du jour. Le montant d'origine se lit dans la liste. Un montant masqué ou sans cours est signalé, jamais compté pour zéro.
- Les droits ne changent pas : la base masque les montants, l'export demande `crm.export`.

## Limites

- Les objectifs par commercial ne font pas partie du MVP.
- La prévision est celle d'aujourd'hui : l'historique des prévisions passées n'est pas conservé.

## Preuves

- Calculs : `crm-forecast.test.ts` (mois, retard, sans date, mêmes totaux que la liste, périodes, taux).
- Écrans simulés : `crm-rapports.spec.ts` (1440, 768, 390 et 320 px, sans débordement ni défaut d'accès WCAG A et AA ; total du rapport égal à celui de la liste ouverte ; export ; anglais).
- Parcours connectés 60 et 61 : pas rejoués pour ce lot, qui ne change ni l'API ni la base.

## Suite

Lot 6 : [cartes de visite](84-crm-cartes-de-visite.md). Recette par le propriétaire.
