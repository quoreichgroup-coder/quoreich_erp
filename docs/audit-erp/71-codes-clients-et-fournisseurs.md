# 71. Codes clients et fournisseurs : audit et plan

**État : mis de côté le 27/12/2026. La demande du propriétaire portait sur les numéros de comptes généraux (audit 70). Décisions K1 à K7 non prises, aucun code écrit.**

## 1. Constat dans QERP

| # | Constat | Conséquence |
|---|---|---|
| C1 | `customers` et `suppliers` n'ont pas de code, seulement un nom et un identifiant technique. | Deux tiers de même nom ne se distinguent pas dans les listes de choix. |
| C2 | Aucune unicité ni alerte sur le nom ou l'IFU. | La même entreprise peut être créée deux fois ; son solde est alors coupé en deux. |
| C3 | L'import de clients et de fournisseurs ne fait qu'ajouter. | Importer deux fois le même fichier crée tous les tiers en double. |
| C4 | L'import de factures exige `customer_id` / `supplier_id`, l'identifiant technique. | Un utilisateur ne connaît pas cet identifiant : l'import est peu utilisable. |
| C5 | La reprise des dettes reconnaît le fournisseur par nom, raison sociale ou IFU. | Un nom porté par deux fournisseurs est ambigu. |
| C6 | Les choix de tiers (ventes, achats, règlements, acomptes, projets, imports…) affichent le nom seul. | Recherche par code impossible. |

Ce qui existe déjà et sera réutilisé :
- le lien vers les comptes comptables : jeux de comptes par client et fournisseur (V105), inchangé ;
- la numérotation : registre transverse (V340), `next_document_number`, écran Paramètres → Numérotation des pièces, droit `numbering.settings`. Aucun nouveau moteur.

## 2. Référence

Guide *Sage 300 2023 Accounts Receivable User's Guide* (Sage), lu le 27/12/2026 :
- numéro de client unique, 12 caractères au plus, lettres, chiffres et symboles (« About Customer Numbers ») ;
- le numéro ne se modifie pas ; il faut créer une nouvelle fiche et transférer le solde ;
- le nom, lui, se modifie à tout moment ;
- Sage recommande des codes de même longueur ;
- chaque client reçoit un jeu de comptes, qui contient le compte collectif.

Sage 100 (extraits de l'aide en ligne, pages non ouvertes) : un compte tiers est rattaché à un ou plusieurs comptes généraux, et Sage 100 peut créer un compte général par tiers. **Non retenu ici** : QERP garde un compte collectif et le détail par tiers, comme Sage 300.

## 3. Décisions à prendre

| # | Question | Proposition |
|---|---|---|
| K1 | Forme du code | Obligatoire, unique par société, sans tenir compte des majuscules, 20 caractères au plus. Séries distinctes : `CLI-00001` et `FOU-00001`, sans remise à zéro annuelle. |
| K2 | Qui donne le code ? | QERP, automatiquement. Un réglage par société autorise la saisie, pour garder les codes d'un ancien logiciel. |
| K3 | Peut-on le modifier ? | Oui tant que le tiers n'a aucune pièce ; ensuite il est figé, comme dans Sage 300. Le nom reste modifiable. |
| K4 | Fiches existantes | Numérotées automatiquement, dans l'ordre de création. Aucune pièce ni écriture n'est modifiée. |
| K5 | Doublons | Alerte à la création si le nom ou l'IFU existe déjà ; l'utilisateur peut continuer. Réglable : sans contrôle, alerte, refus. |
| K6 | Import d'un code déjà connu | La ligne est écartée et signalée. Une case « Mettre à jour les fiches existantes » permet la mise à jour. |
| K7 | Import des factures et des reprises | Le tiers se désigne par son code. L'identifiant technique, le nom et l'IFU restent acceptés là où ils le sont déjà. |

## 4. Lots

| Lot | Contenu |
|---|---|
| A. Base | Colonne `code` sur les deux tables, unicité, types `customer` et `supplier` au registre, attribution par la base sur tous les chemins, gel (K3), réglages (K2, K5), numérotation des fiches existantes, jumelle Supabase. |
| B. Écrans | Code dans les fiches, première colonne des listes, recherche, choix « CLI-00001 · Nom », alerte de doublon. Un seul composant de choix du tiers pour tous les écrans. |
| C. Imports | Colonne code pour les clients, fournisseurs, factures et reprises ; import Java et fonction Supabase `import-data` ensemble. |
| D. Impressions et états | Code sur les pièces, relevés, balances âgées, exports, lettrage et détail du grand livre. |
| E. Preuves | Tests Java (unicité, créations simultanées, isolation des sociétés, gel, reprise), tests d'écran, parcours réel sur site, téléphone, tutoriel. |

Ordre : A, puis B et C, puis D et E. A seul ne casse rien : l'ajout au contrat de l'API est facultatif en saisie.

## 5. Points d'attention

- **Créations simultanées :** le compteur est verrouillé dans la transaction. Un code saisi peut occuper un numéro à venir : l'attribution passe alors au suivant.
- **PDF archivés :** les pièces déjà émises gardent leur contenu. Le code n'apparaît que sur les nouvelles éditions.
- **Autres sessions :** les achats sont annoncés dans `COORDINATION-ACHATS-GL.md` avant modification. Les listes de fournisseurs des écrans Maintenance restent à la session Maintenance.
- **Migrations :** V530 ou plus (V520 à V529 réservés par la Maintenance), à réserver au démarrage.
- **Branche :** une branche à part, `module/codes-tiers`, partant de `main` après la fusion de la PR Trésorerie, pour ne pas alourdir celle-ci.
- **Production :** V530 donnera un code à toutes les fiches réelles. Mise en production et redéploiement de `import-data` seulement sur accord nommé, après comptage des fiches et des doublons.
