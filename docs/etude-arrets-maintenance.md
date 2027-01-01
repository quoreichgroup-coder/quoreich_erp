# Arrêts et Maintenance : étude comparée et dernier lot (lot F)

1er janvier 2027. Statut : **étude et proposition. Rien n'est codé, ni publié, ni déployé.**

## 1. Réponse courte

Nos deux modules sont bien séparés, comme chez SAP : Arrêts garde le temps perdu, la Maintenance garde la réparation. Le défaut est dans l'échange : il ne va que dans un sens et s'arrête en route.

Un seul lot suffit pour clore le module : **fermer la boucle entre l'arrêt, l'avis et l'équipement**. Les autres liens étudiés (coût, RH, stocks, capacité) n'ont pas à entrer dans Arrêts.

## 2. Ce que font les autres logiciels

« Non trouvé » veut dire absent des pages lues, pas inexistant.

| Question | SAP | Odoo 19 | Dynamics 365 | IBM Maximo | ERPNext 16 |
|---|---|---|---|---|---|
| Arrêt → maintenance | L'opérateur crée l'avis depuis l'arrêt, prérempli ; un responsable approuve par défaut ([MII OEE 15.1.5](https://help.sap.com/docs/r/386f983a90564cc8bda9a53dffda9691/15.1.5/en-US/4853fb55fc43e263e10000000a44538d.html)) | « Bloquer » et « Demander la maintenance » sont deux gestes séparés | Un seul arrêt, partagé par l'atelier et la maintenance ([source](https://learn.microsoft.com/en-us/dynamics365/supply-chain/production-control/production-floor-execution-use)) | Un seul historique par équipement ([IBM](https://www.ibm.com/docs/en/maximo-manage/cd?topic=assets-reporting-asset-downtimes)) | Aucun lien trouvé dans le code |
| Qui déclare la reprise | L'opérateur, pas la maintenance ([ME 15.5](https://help.sap.com/docs/SAP_MANUFACTURING_EXECUTION/e1adc70af32241619335c8768a892edb/4aa560361dc84420b366f8c1d74d4246.html)) | « Débloquer », à part de la clôture de la demande | Les deux | Question posée à la clôture de l'ordre ([Maximo Secrets](https://maximosecrets.com/2022/09/09/asset-downtime-2/)) | Sans objet |
| Fin oubliée | Aucun transfert automatique trouvé | Non trouvé | Information, alerte ou blocage, au choix ([source](https://learn.microsoft.com/en-us/dynamics365/supply-chain/asset-management/setup-for-work-orders/work-order-lifecycle-states)) | Question facultative | Fin obligatoire à la saisie |
| Criticité | Indicateur ABC affiché à côté de la priorité ; absent de la formule documentée ([priorité](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/e72f747389b340229f7fa343975bfa57/7b7a565479614c23a11c15035dd99152.html), [ABC](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/9a02a02d849d4b38a7320d94a71d2a22/75e9ecd8ebcb4ab582c365beddbb2c76.html)) | Aucune sur l'équipement ([code](https://github.com/odoo/odoo/blob/19.0/addons/maintenance/models/maintenance.py)) | Entre dans le score de planification ([source](https://learn.microsoft.com/en-us/dynamics365/supply-chain/asset-management/work-order-scheduling/schedule-work-orders)) | Donne une priorité calculée ([IBM](https://www.ibm.com/support/pages/node/6987735)) | Aucune trouvée |

- **Oracle** garde deux faits, l'un côté maintenance, l'autre côté atelier. La date de disponibilité y est distincte de la clôture de l'ordre ([source](https://docs.oracle.com/en/cloud/saas/supply-chain-and-manufacturing/25d/fasrp/use_case_create_a_failure_event.html)).
- **Sage X3** n'a pas de pièce « arrêt ». L'arrêt est un temps divers ou une exception de capacité ([aide](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/FUNBENCHO.htm)).
- **Normes** : l'IEC rattache MTTR à la remise en service et déconseille « temps moyen de réparation » ([Electropedia](https://electropedia.org/iev/iev.nsf/display?openform=&ievref=192-07-23), lu en extrait). Le projet NORSOK Z-008 dit que la priorité ne peut pas être fixée automatiquement ([projet 2024](https://nfv.no/wp-content/uploads/2025/10/NORSOK-Z-008_2024-Risk-Based-Maintenance-oktober-2025.pdf)).

**Trois règles à retenir :**
1. La Maintenance dit « travail terminé », la Production dit « la machine tourne ». Aucune n'écrase l'heure de l'autre en silence.
2. La criticité propose, une personne décide.
3. Un écart entre les deux modules se montre ; il ne se corrige pas tout seul.

## 3. Ce qui ne va pas chez nous

Essai du 1er janvier 2027, base locale en V680, transaction annulée : arrêt clos de 08:00 à 10:00, avis de panne créé depuis l'arrêt.

| Mesure | Arrêts | Maintenance |
|---|---|---|
| Durée de la panne | 2 h | **23,91 h**, et elle continue |
| MTTR | sans objet | vide |
| Disponibilité de l'équipement | sans objet ici | **25,07 %** |
| Après annulation de l'arrêt | annulé | **inchangé** : 23,91 h, une panne |

| N° | Défaut | Preuve |
|---|---|---|
| 1 | La fin de l'arrêt n'est jamais envoyée, même quand elle est connue | Essai ; V561:378-380 |
| 2 | Un arrêt annulé laisse la panne courir | Essai ; V561:344-348 |
| 3 | L'opérateur Arrêts ne peut pas prévenir la Maintenance | Code ; V561:255-256 |
| 4 | L'avis part toujours en priorité moyenne, quelle que soit la machine | Essai ; `DowntimeStopPanel.tsx:148` |
| 5 | La criticité n'apparaît nulle part dans Arrêts | Code |
| 6 | La fiche équipement ne montre pas ses arrêts | Code |
| 7 | L'ordre peut se clore sans fin de panne, sans avertir | Code ; V468:173-176, 254 |
| 8 | Le relevé de quart oublie les pannes déjà en réparation | Code ; V563:245 |
| 9 | Une panne passée est refusée si une panne plus récente existe | Code ; V561:368-374 |
| 10 | On peut lier un avis d'une autre période, et corriger les heures ne signale pas l'avis lié | Code ; V561:306-357 |

Les défauts 3 et 5 à 10 viennent d'une lecture du code. Chacun aura d'abord un test qui échoue.

## 4. Le lot F

| N° | Contenu | Défauts |
|---|---|---|
| F1 | **Prévenir la Maintenance en un geste** : case « C'est une panne : prévenir la Maintenance » dans la déclaration et sur l'arrêt. S'il existe déjà un avis ouvert sur la machine, l'écran le propose | 3, 9 |
| F2 | **Fin de panne** : à la reprise, l'écran propose « La panne est terminée à cette heure ». Un avis créé depuis un arrêt clos reçoit la proposition tout de suite | 1 |
| F3 | **Annulation et correction** : l'écran nomme l'avis lié et propose de retirer la panne ou d'aligner ses heures | 2, 10 |
| F4 | **Clôture de l'ordre** : avertir si la panne n'a pas de fin ou si l'arrêt est encore ouvert. Réglage : rien, avertir, bloquer | 7 |
| F5 | **Criticité** : affichée et triable dans la liste, le tableau de bord et les alertes d'Arrêts ; lue dans la Maintenance, jamais copiée | 5 |
| F6 | **Priorité proposée** selon la criticité, d'après une table réglable par société ; la personne peut la changer | 4 |
| F7 | **Fiche équipement** : ses arrêts, avec durée, motif et avis | 6 |
| F8 | **Liste des écarts** dans Contrôle : arrêt de panne sans avis, panne encore ouverte après la reprise, heures différentes au-delà d'un seuil, avis rejeté ou d'une autre période | 1, 2, 10 |
| F9 | Relevé de quart : ajouter les pannes en réparation | 8 |

Chaque automatisme est réglable par société. Les deux calculs restent séparés : la Maintenance compte par équipement et par heures d'ouverture, Arrêts par quart.

Une migration à réserver au moment de coder. Elle doit dépasser la dernière de `main` (V713 ou plus), car Flyway refuse un numéro inférieur : la plage V602 à V609 n'est plus utilisable.

## 5. Les autres modules

| Module | Décision | Raison |
|---|---|---|
| Production | Garder le TRS actuel. Ne rien ajouter dans Arrêts | La capacité réservée par un ordre de maintenance (SAP, Oracle) relève de la planification de Production |
| Stocks, pièces | Rien | Les pièces restent sur l'ordre de maintenance, comme dans les logiciels étudiés |
| Comptabilité | Rien | Le coût de réparation est déjà sur l'ordre. Le coût d'une production perdue est une estimation, jamais une écriture |
| RH | Rien | Aucun lien arrêt → temps de travail trouvé chez SAP |
| Qualité | Rien | Déjà présente dans le TRS |
| Risques, permis | Rien | Les permis restent sur l'ordre ; le quart les affiche déjà |

**Reporté après la clôture, seulement si une vraie société le demande :** estimation du coût de production perdue, correspondance motif d'arrêt et cause de panne, réservation de capacité en Production, saisie hors ligne, connexion aux machines.

## 6. Décisions attendues

| N° | Question | Recommandation |
|---|---|---|
| D1 | Qui peut prévenir la Maintenance depuis un arrêt ? | Un droit limité, donné à l'opérateur Arrêts : il crée l'avis, sans lire la Maintenance |
| D2 | Comment donner la fin de panne ? | Case proposée et cochée, confirmée par la personne qui déclare la reprise |
| D3 | Clôture d'un ordre sans fin de panne ? | Avertir, réglable |
| D4 | Priorité selon la criticité ? | Faible → basse, moyenne → moyenne, élevée → haute ; « urgente » reste un choix humain |

D2 change la règle écrite en V561 (« la reprise de la panne appartient à la Maintenance ») : l'opérateur pourra la donner, et la Maintenance pourra toujours la corriger.

## 7. Critères de clôture du module

1. L'essai de la section 3 donne 2 h dans les deux modules, et une panne annulée ne compte plus.
2. Un opérateur sans accès à la Maintenance la prévient depuis la déclaration.
3. Un test et un parcours réel couvrent chaque ligne de F1 à F9, avec téléphone et anglais.
4. Les parcours 160 à 166 restent verts.
5. Vous acceptez la recette, puis la mise en production est autorisée à part.

## 8. Limites

- SAP, Dynamics, Oracle et Odoo : lecture des documentations et du code public, aucun logiciel essayé.
- Infor EAM : sources anciennes (2020), écarté du tableau.
- EN 13306 et ISO 22400 : textes payants, non lus en entier.
- Aucun éditeur lu ne documente une alerte déclenchée par la criticité : F5 et F6 vont un peu plus loin que SAP.
