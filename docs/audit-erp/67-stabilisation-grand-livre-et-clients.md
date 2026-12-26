# 67. Stabilisation du couple Clients et Grand livre

26/12/2026. Demande du propriétaire : rejouer le processus, croiser tous les rapports et corriger les anomalies avant de
passer à un autre module. Branche `feature/gl/vitesse-et-droits`, migrations V497 à V499. **Rien n'est en production.**
Le Scope Freeze n'est pas prononcé.

## 1. Processus rejoué

Facture avec remise et TVA, encaissement partiel, acompte reçu puis imputé, avoir partiel, chèque impayé annulé cinq jours
plus tard, acompte remboursé, facture en dollars soldée à deux cours, avoir total imputé puis remboursé, transfert au grand livre.

Après chaque étape et à dix dates, quatre lectures doivent être égales au centime :

1. les pièces du client (factures moins règlements, avoirs et acomptes), par une requête indépendante de l'ERP ;
2. les lignes des comptes 411 et 4191, comptabilisées ou en attente ;
3. la balance âgée ;
4. le relevé de compte.

Le test est automatique, dans les deux modes de transfert : `ProcessusClientsGrandLivreIT`. Il vérifie aussi que la balance et
le grand livre égalent la somme brute des lignes, et que le bilan est équilibré.

## 2. Anomalies trouvées et corrigées

| N° | Gravité | Anomalie | Correction |
|---|---|---|---|
| ST-1 | Forte | Un règlement en attente de transfert, annulé à une autre date, disparaissait du grand livre. Clients et comptes différaient entre les deux dates. | V497 : les deux écritures restent en attente et partent ensemble. Vaut pour tous les modules. |
| ST-2 | Forte | Une opération commencée pendant une clôture pouvait s'inscrire dans la période close. | V497 : la clôture attend les opérations en cours sur le mois. Une opération qui arrive pendant la clôture est refusée avec un message. |
| ST-3 | Forte | Compte de résultat et bilan par comptes cumulaient toutes les dates, écriture de clôture comprise. | États datés, titres et exports datés, ligne « résultat non encore clôturé ». |
| ST-4 | Forte | Balance âgée, tableau de bord et rapports Clients ne donnaient pas le même total (brouillons, avoirs et acomptes). | V497 : une seule lecture à date, `ar_aging_at`, comparée à l'écran aux comptes 411 et 4191. |
| ST-5 | Forte | Les écrans d'écritures chargeaient tout le grand livre. | V499 et liste limitée ; les compteurs restent exacts, une liste tronquée le dit. |
| ST-6 | Moyenne | Saisir et comptabiliser une écriture dépendait du rôle, pas d'un droit. | V498 : `accounting.entry` et `accounting.post_entry`, donnés au départ aux mêmes rôles. |
| ST-7 | Moyenne | Contrôles trop lents : plus de 15 s à 100 000 écritures. | V497 : lectures groupées, index, règles de lecture évaluées une fois. Résultats identiques sur 21 anomalies provoquées. |
| ST-8 | Moyenne | Piste d'audit en anglais, avec des identifiants à la place des noms. | Actions traduites, pièce et libellé, nom de la personne. Le texte scellé dans la chaîne ne change pas. |
| ST-9 | Faible | « XOF » et seuils de retard écrits en dur dans les écrans Clients ; anglais dans l'interface française. | Devise et seuils de la société, textes français et anglais. |

## 3. Vitesse à 100 000 écritures

Base jetable, poste chargé, sécurité par ligne active, `scripts/volume/`.

| Lecture | Durée |
|---|---|
| Balance générale, exercice | 1,1 s |
| Bilan SYSCOHADA | 0,9 s |
| Grand livre d'un mois, tous comptes | 0,6 s |
| Concordance des livres | 1,0 s |
| Recherche d'anomalies, un mois | 0,3 s |
| Résumé des écritures | 0,6 s |
| Liste des 50 dernières écritures | 0,01 s |
| Contrôle d'intégrité complet | 3,2 s, dont 1,75 s pour la chaîne d'audit |
| Préparation de clôture | 4,2 s, contrôle d'intégrité compris |

Les deux dernières dépassent 2 s. La chaîne d'audit recalcule une empreinte par événement : l'échantillonner la viderait de son sens.
Sur site, la compilation à la volée de PostgreSQL est coupée, comme sur Supabase : elle coûtait plus que les lectures.

