# 81. CRM, lot 3 : contacts et clients

**État : 30/12/2026. V625 et V626 écrites, branche locale `module/crm-contacts-clients`, pas en production.** Troisième des six lots du CRM. Le lot 2 est au [document 80](80-crm-parametres.md).

## Ce qui change

| Sujet | Avant | Après |
|---|---|---|
| Doublons | Aucun contrôle hors du fichier importé | Un e-mail ne sert qu'à un contact (réglable) ; les anciens doublons se voient et se fusionnent |
| Client d'un contact | Aucun lien | Chaque contact a un client, ou reste « Prospect » |
| Nouveau client | Fiche ressaisie à la main | Le CRM propose la fiche préremplie, une personne habilitée la valide |
| Client d'une affaire | Choisi à la conversion | Repris du contact |
| Commercial | Identifiant technique, ou rien | Nom affiché, filtré, affecté en groupe et exporté |
| Personne qui demande l'effacement | Suppression de la fiche et de ses activités | Anonymisation : la personne est effacée, les affaires restent |

## Règles tenues par la base

- La comparaison des e-mails ignore les majuscules et les espaces. Le refus nomme le contact qui porte déjà l'adresse.
- Une fiche ancienne en double reste modifiable tant que son e-mail ne change pas.
- Proposer un client demande `crm.edit`. Valider demande `customers.manage`. La même personne peut faire les deux si elle a les deux droits.
- Une seule proposition en attente par contact. Une alerte « Client à valider » s'ouvre, puis se ferme seule.
- À la validation, un client de même nom est refusé : il faut s'y rattacher. Délai, limite de crédit et devise viennent de Paramètres des comptes clients.
- Le client retenu est posé sur le contact et sur ses affaires ouvertes sans client. Convertir une affaire en devis rattache aussi le contact.
- Fusionner demande `crm.edit` et `crm.delete`. Deux contacts de clients différents ne se fusionnent pas.
- Anonymiser demande `crm.delete` et un motif. C'est sans retour.

## Ce que l'anonymisation n'efface pas

- Les **notes des affaires** et leur nom : à relire à la main si la personne y est citée.
- La **fiche client**, les devis, commandes et factures : ils ont leur propre durée de conservation, à confirmer avec le comptable.
- Le motif saisi : n'y écrivez pas le nom de la personne.
- Les sauvegardes déjà faites.

## À savoir avant le déploiement

- **Base et écrans ensemble**, après V620 à V624.
- Rien n'est fusionné ni supprimé par la migration. Les doublons existants sont annoncés en haut de la liste des contacts.
- Le module Comptes clients doit être actif pour créer une fiche client. Sinon, seul le rattachement est possible.

## Preuves

- Base : `CrmChaineFiableIT` (scénario `crm-contacts-clients.sql`), `SchemaMigrationIT`, `CompanySetupIT`, `IsolationSocietesIT`, `VitesseGrandLivreIT`.
- API : `StocksCrmAssetsApiIT` (import en double refusé, client proposé puis validé, fusion, anonymisation).
- Écrans simulés : `crm-contacts-clients.spec.ts` (1440, 768, 390 et 320 px, français et anglais), et les trois autres spécifications CRM.
- Parcours connectés 60 et 61 : verts sur site le 30/12/2026 (API Java et PostgreSQL jetables, base neuve à V626). **Pas encore rejoués dans le nuage.**
- Suite Java complète : à lire dans l'intégration continue, après l'envoi de la branche.

`CompanySetupIT` a aussi montré un oubli du lot 2 : trois règles de module manquaient sur `crm_list_values`. V623, pas encore déployée, est corrigée ici.

## Suite

Lot 4 : écrans du CRM au standard commun (listes, adresses, panneaux, téléphone).
