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

Les défauts 3, 4, 7, 9 et 10 sont confirmés par les essais de la section 3 bis. Les défauts 5, 6 et 8 viennent d'une lecture du code. Chacun aura d'abord un test qui échoue.

## 3 bis. Comment les deux modules interagissent, type d'avis par type d'avis

Base locale (V680), un arrêt de 2 h la veille, chaque cas annulé après lecture. Les heures de panne encore ouverte vont jusqu'au moment de l'essai (environ 24 h).

**Les trois types livrés** (modifiables par société), mêmes familles que SAP : demande, panne, compte rendu ([liste SAP](https://help.sap.com/saphelp_470/helpdata/EN/32/543d3854126956e10000009b38f842/content.htm)).

| Type | Sert à | Peut porter « machine à l'arrêt » | Ordre proposé |
|---|---|---|---|
| DEM, demande de travaux (par défaut) | Un besoin, la machine tourne | Non | Correctif |
| PAN, panne | Une défaillance, avec ou sans arrêt | Oui, coché d'office dans la Maintenance | Correctif |
| CRA, compte rendu d'activité | Un travail déjà fait | Non | Aucun |

**Seule la case « machine à l'arrêt » d'un avis PAN compte dans le MTTR, le MTBF et la disponibilité.** Le type seul ne suffit pas.

| Cas | Ce que compte la Maintenance | Jugement |
|---|---|---|
| A. Arrêt sans avis | 0 panne, 0 h | Normal pour une attente ou un réglage ; une vraie panne est perdue |
| B. Avis créé depuis l'arrêt, case panne non cochée | DEM, 0 panne | La case n'est pas cochée d'office : une vraie panne peut être perdue |
| C. Panne, fin saisie aussi dans la Maintenance | 1 panne, 2 h, MTTR 2 h, disponibilité 93,76 % | **Juste**, mais double saisie |
| D. Compte rendu lié à l'arrêt | 0 panne | Juste : une trace |
| E. Avis PAN, machine en marche, lié à un arrêt | 0 panne | La contradiction n'est pas signalée |
| F. Avis rejeté | 0 panne, mais l'arrêt garde le lien | À signaler |
| G. Ordre créé puis annulé | L'avis redevient « qualifié », la panne court : 24 h | Juste pour l'avis ; la fin manque |
| H. Avis sans ordre clos sans fin de panne | Refusé | **Juste** |
| P. Ordre clos sans fin de panne | **Accepté** : ordre clos, avis resté « converti », 24 h, disponibilité 25 % | Incohérent avec H |
| I. Deux arrêts (2 h et 1 h) sur un même avis | 1 panne, **5 h** | Juste si la machine n'était pas réparée entre les deux ; sinon ce sont deux pannes |
| J. Panne du matin déclarée après celle de midi | Refusé | Défaut : les deux périodes ne se touchent pas |
| L. Avis vieux de 90 jours lié à l'arrêt d'hier | Accepté | À signaler |
| M. Début de l'arrêt corrigé de 08:00 à 09:00 | L'avis reste à 08:00 | À signaler |
| Q. « Lancer tout de suite » dans la Maintenance | Ordre urgent, **aucun arrêt** proposé dans Arrêts | À mettre dans la liste des écarts |
| R. Opérateur Arrêts qui crée l'avis | Refusé : « Accès Maintenance requis » | Défaut |

**Statut de la machine :** il reste « en service » après un arrêt (N), et même après un ordre clos avec « machine hors service » (P). C'est une donnée de cycle de vie (en service, déposé, déclassé), pas un état du moment. L'état du moment se lit dans Arrêts.

**Quel avis pour quel arrêt :**

| Ce qui arrive | À faire |
|---|---|
| La machine est tombée en panne | Avis PAN, machine à l'arrêt, début et fin de l'arrêt |
| La machine tourne mais se comporte mal | Avis PAN ou DEM, sans arrêt |
| Attente de matière, réglage, pas d'opérateur | Arrêt seul, aucun avis |
| Entretien prévu | Arrêt lié au plan de la Maintenance, aucun avis |
| Petite intervention déjà faite | Compte rendu d'activité |

## 3 ter. La criticité, aujourd'hui

- **Trois niveaux** : faible, moyenne (par défaut), élevée.
- **Deux façons de la fixer** : à la main, ou par évaluation. L'évaluation note la sécurité, l'environnement, la production et le coût ; **le niveau le plus haut l'emporte**. Une société peut retirer une conséquence et décrire chaque niveau.
- Une machine évaluée ne change de criticité que par une nouvelle évaluation. Chaque changement est tracé.

| Elle sert à | Elle ne sert pas à |
|---|---|
| Filtrer les équipements et les coûts | La priorité de l'avis ou de l'ordre : une machine critique part en « moyenne » (cas K) |
| Score de risque : faible 1, moyenne 2, élevée 3, × nombre de pannes | Les dates souhaitées, qui suivent la priorité |
| Matrice criticité × pannes | Les alertes et le tri des avis |
| Proposer les pièces critiques (machines de niveau élevé) | Arrêts : aucune trace |

- **Criticité et goulot sont deux choses.** La criticité dit la gravité d'une défaillance. Le goulot dit si la machine arrête la ligne. Arrêts utilise déjà le goulot.
- Le score de risque dépend des pannes bien déclarées : les cas A et B le faussent aussi.

**Classe ABC.** La criticité est l'ABC des équipements : A élevée, B moyenne, C faible. Un seul champ, affiché « A · Élevée », « B · Moyenne », « C · Faible » dans les deux modules.

## 3 quater. Codes des avis et ABC des stocks

**Chez SAP** (les mentions « extrait » n'ont été lues que dans un résultat de recherche)

| Sujet | Règle |
|---|---|
| Types | M1 demande, M2 panne, M3 compte rendu, livrés ; chaque société peut créer les siens ([4.6C](https://help.sap.com/saphelp_46c/helpdata/en/44/158bc7dd3c11d29a520000e8a529f3/content.htm?no_cache=true) ; extrait pour S/4HANA). Le modèle S/4HANA récent ajoute Y1, travail réactif ([SAP Learning](https://learning.sap.com/courses/implementing-sap-s-4hana-cloud-public-edition-asset-management/planning-and-approving-maintenance_da03cb70-7173-43ed-9af1-a20fda3dea76)) |
| Numéros | Tranches réglables ; plusieurs types peuvent partager la même (extrait). Aucune source ne dit que le type figure dans le numéro |
| Pièce, dommage, cause | Catalogues et codes que la société peut compléter (extrait) |
| Avis → ordre | Jamais automatique par défaut. Un responsable accepte, rejette ou renvoie l'avis ([SAP Learning](https://learning.sap.com/courses/implementing-sap-s-4hana-cloud-public-edition-asset-management/initiating-and-screening-maintenance_c2b7750e-916c-485a-b22c-b3964f75fb7a)). Exception : l'urgence, où le système crée l'ordre ([SAP Learning](https://learning.sap.com/courses/exploring-functions-and-innovations-in-sap-s-4hana-asset-management/modelling-maintenance-processing_b8e0e043-315c-42e3-bc4f-7f0dfaa12325)) |
| Arrêt → avis | L'utilisateur choisit l'arrêt et peut créer l'avis ([guide SAP ME OEE](https://help.sap.com/doc/6863c71dfbc64c9680df490247309a46/15.2/en-US/sap_me_oee_how_to_guide_en.pdf)). **Aucune création selon l'ABC trouvée : F10 est un choix de QUOREICH** |

**Dans QERP.** Les types portent un code modifiable (DEM, PAN, CRA). Les numéros suivent une seule série par société et par an, AVM-2027-0001, réglable dans Paramètres → Numérotation des pièces. Dommages, causes, pièces et symptômes sont des listes de la société. Un avis ne crée pas d'ordre, sauf « Lancer tout de suite ».

**Recommandation.** Garder une seule série et afficher le code du type à côté : « PAN · AVM-2027-0012 ». Le type d'un avis peut changer après sa création ; un numéro qui contiendrait le type deviendrait faux.

**ABC des stocks.** C'est un autre classement : il range les articles par valeur pour fixer la fréquence d'inventaire. QERP le calcule par dépôt, selon une règle de la société (base, seuils, fréquences), comme le calcul MIBC de SAP. Un défaut : la fiche article affiche une autre classe, enregistrée sur l'article, que ce calcul n'alimente pas. À corriger dans Stocks, hors du lot F : montrer la classe calculée par dépôt. Une pièce de classe C peut être vitale pour une machine A : c'est la liste des pièces critiques de la Maintenance qui le dit, pas l'ABC des stocks.

## 4. Le lot F

| N° | Contenu | Défauts |
|---|---|---|
| F1 | **Prévenir la Maintenance en un geste** : case « C'est une panne : prévenir la Maintenance » dans la déclaration et sur l'arrêt. Le type est choisi selon la réponse (machine arrêtée, ou elle tourne mais se comporte mal). S'il existe déjà un avis ouvert sur la machine, l'écran le propose. Une panne passée n'est refusée que si les périodes se touchent | 3, 9 |
| F2 | **Fin de panne** : à la reprise, l'écran propose « La panne est terminée à cette heure ». Si la machine redémarre sans être réparée, la personne décoche : l'arrêt suivant rejoint le même avis (cas I). Un avis créé depuis un arrêt clos reçoit la proposition tout de suite | 1 |
| F3 | **Annulation et correction** : l'écran nomme l'avis lié et propose de retirer la panne ou d'aligner ses heures | 2, 10 |
| F4 | **Clôture de l'ordre** : avertir si la panne n'a pas de fin ou si l'arrêt est encore ouvert. Réglage : rien, avertir, bloquer | 7 |
| F5 | **Criticité** : affichée et triable dans la liste, le tableau de bord et les alertes d'Arrêts ; lue dans la Maintenance, jamais copiée | 5 |
| F6 | **Priorité proposée** selon la criticité et l'état de la machine (arrêtée ou en marche), d'après une table réglable par société ; la personne peut la changer. Même proposition dans l'avis saisi en Maintenance | 4 |
| F7 | **Fiche équipement** : ses arrêts, avec durée, motif et avis | 6 |
| F8 | **Liste des écarts** dans Contrôle : arrêt de panne sans avis, panne encore ouverte après la reprise, heures différentes au-delà d'un seuil, avis rejeté ou d'une autre période, avis « machine en marche » lié à un arrêt, panne déclarée en Maintenance sans arrêt sur une machine suivie (cas Q) | 1, 2, 10 |
| F9 | Relevé de quart : ajouter les pannes en réparation | 8 |
| F10 | **Avis selon la classe ABC** (demande du propriétaire, 01/01/2027) : une panne déclarée dans Arrêts crée l'avis toute seule, le propose ou ne fait rien, selon la classe de la machine. L'avis naît « nouveau » : la Maintenance décide ensuite de le qualifier, de le rejeter ou de créer un ordre. Jamais d'ordre automatique. Un avis déjà ouvert pour cette panne est repris, pas doublé. Un réglage, une attente ou un arrêt prévu ne crée rien | 3, 5 |
| F11 | Code du type affiché devant le numéro de l'avis | |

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
| D5 | Avis selon la classe ? | A : créé automatiquement. B : proposé. C : rien, mais le bouton reste. Réglable par société |
| D4 | Priorité selon la criticité ? | Machine en marche : faible → basse, moyenne → moyenne, élevée → haute. Machine arrêtée : faible → moyenne, moyenne et élevée → haute. « Urgente » reste un choix humain |

D2 change la règle écrite en V561 (« la reprise de la panne appartient à la Maintenance ») : l'opérateur pourra la donner, et la Maintenance pourra toujours la corriger.

**Audit commun du 01/01/2027.** Le lot F demande d'abord dix corrections (motif « panne », machine non classée, alerte, fin de panne par un rôle Arrêts). Voir [l'audit 86](audit-erp/86-arrets-maintenance-stocks.md), sections 3, 4, 7 et 8. Il corrige D1, F2, F8 et F10 de cette étude.

## 7. Critères de clôture du module

1. L'essai de la section 3 donne 2 h dans les deux modules, et une panne annulée ne compte plus. Chaque cas de la section 3 bis est rejoué.
2. Un opérateur sans accès à la Maintenance la prévient depuis la déclaration.
3. Un test et un parcours réel couvrent chaque ligne de F1 à F11, avec téléphone et anglais.
4. Les parcours 160 à 166 restent verts.
5. Vous acceptez la recette, puis la mise en production est autorisée à part.

## 8. Limites

- SAP, Dynamics, Oracle et Odoo : lecture des documentations et du code public, aucun logiciel essayé.
- Infor EAM : sources anciennes (2020), écarté du tableau.
- EN 13306 et ISO 22400 : textes payants, non lus en entier.
- Aucun éditeur lu ne documente une alerte déclenchée par la criticité : F5 et F6 vont un peu plus loin que SAP.
