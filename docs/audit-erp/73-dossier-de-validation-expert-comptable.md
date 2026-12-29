# 73. Dossier de validation par l'expert-comptable

**État : 28/12/2026, préparé. Version à remplir et signer : `73-dossier-de-validation-expert-comptable.docx`.**

QUOREICH produit des écritures, des déclarations et des états. Treize points demandent l'avis d'un expert-comptable avant une mise en service réelle.

Pour chaque point : ce que fait le logiciel, un exemple chiffré, la question, votre réponse. Les montants sont en francs CFA.

## À savoir

- Les références au code général des impôts viennent de l'édition 2023 publiée par la DGI du Burkina. Vérifiez les changements des lois de finances suivantes.
- Nous n'avons pas pu lire le texte de l'AUDCIF. Les points qui en dépendent le signalent.
- Tant que ce document n'est pas signé, le référentiel reste marqué « non validé » dans QUOREICH.

## 1. Comptes utilisés par les écritures automatiques

Chaque écriture automatique passe par un rôle comptable (« Clients », « TVA collectée »…). La société choisit le compte de chaque rôle. À la création, QUOREICH propose les 39 comptes de l'annexe A.

Questions :

- Les 39 comptes de l'annexe A conviennent-ils comme valeurs proposées ?
- Les pertes et gains de change sur factures clients et fournisseurs vont-ils en 676 et 776, ou dans des comptes réservés aux créances et dettes commerciales ?

Réponse : à remplir.

## 2. TVA sur les ventes de biens : exigible à la facture

Code TVA « à la facture » (valeur par défaut). La TVA est collectée à la date de la facture et entre dans la déclaration de ce mois.

| Opération | Compte | Débit | Crédit |
|---|---|---:|---:|
| Facture du 10 mars : 1 000 000 HT, TVA 18 % | 411 Clients | 1 180 000 |  |
|  | 701 Ventes |  | 1 000 000 |
|  | 4431 TVA facturée |  | 180 000 |

Source : CGI Burkina, édition 2023, art. 316 : pour les biens, la livraison ; la facture si elle est émise avant.

Question :

- La date de facture peut-elle servir de date d'exigibilité quand la livraison a lieu un autre mois ?

Réponse : à remplir.

## 3. TVA à l'encaissement : compte d'attente

Code TVA « à l'encaissement », au choix de la société. La TVA de la facture reste dans un compte d'attente. À chaque règlement, la part encaissée est transférée et déclarée ce mois-là. Même mécanisme pour les achats, avec la TVA récupérable.

Un avoir réduit d'abord la TVA en attente. Un règlement annulé fait revenir la TVA en attente.

| Opération | Compte | Débit | Crédit |
|---|---|---:|---:|
| Facture du 10 mars | 411 Clients | 1 180 000 |  |
|  | 701 Ventes |  | 1 000 000 |
|  | 44391 TVA en attente d'encaissement |  | 180 000 |
| Encaissement du 12 mai : 590 000 | 521 Banque | 590 000 |  |
|  | 411 Clients |  | 590 000 |
| TVA devenue exigible en mai | 44391 TVA en attente d'encaissement | 90 000 |  |
|  | 4431 TVA facturée |  | 90 000 |

Source : CGI Burkina, édition 2023, art. 316 (professions libérales : à l'encaissement ; services : à l'exécution, les acomptes rendant la taxe exigible) et art. 326 (la déduction naît quand la taxe devient exigible chez le fournisseur).

Questions :

- Dans quels cas ce régime s'applique-t-il à nos clients ?
- Quels numéros retenir pour les deux comptes d'attente ? 44391 et 44591 sont des exemples : la société les crée elle-même.

Réponse : à remplir.

## 4. TVA sur les acomptes reçus : écart connu

QUOREICH ne calcule aucune TVA à la réception d'un acompte. La TVA est constatée à la facture, ou à l'imputation de l'acompte si le code est « à l'encaissement ».

| Opération | Compte | Débit | Crédit |
|---|---|---:|---:|
| Acompte reçu le 10 mai sur une prestation | 521 Banque | 590 000 |  |
|  | 4191 Clients, avances reçues |  | 590 000 |
| Facture et imputation en juin : TVA déclarée en juin | 4191 Clients, avances reçues | 590 000 |  |
|  | 411 Clients |  | 590 000 |

Source : CGI Burkina, édition 2023, art. 316 : les avances et acomptes rendent la taxe exigible à hauteur du montant encaissé, pour les services et travaux.

Questions :

- Pour les services et travaux, faut-il déclarer 90 000 dès mai ? Le texte lu le laisse penser. Si oui, nous ajoutons une facture d'acompte avec TVA.
- D'ici là, quelle pratique conseiller aux sociétés de services ?

Réponse : à remplir.

## 5. Déclaration de TVA et liquidation

La déclaration est préparée depuis les pièces, puis comparée aux comptes de TVA. À la validation, la période est figée et l'écriture de liquidation est passée à la fin du mois. Le crédit d'un mois est repris le mois suivant.

| Opération | Compte | Débit | Crédit |
|---|---|---:|---:|
| Liquidation au 31 mai : collectée 90 000, déductible 36 000 | 4431 TVA facturée | 90 000 |  |
|  | 4452 TVA récupérable |  | 36 000 |
|  | 4441 État, TVA due |  | 54 000 |

Source : CGI Burkina, édition 2023, art. 327 : imputation mensuelle.

Questions :

- 4441 (TVA due) et 4449 (crédit à reporter) conviennent-ils ?
- Une seule TVA collectée (4431) et une seule récupérable (4452) sont proposées. Faut-il séparer services, transport et immobilisations (4432, 4451, 4453, 4454) dès la création ?
- Pouvez-vous nous fournir le formulaire officiel en vigueur, pour vérifier les lignes ?

Réponse : à remplir.

## 6. Retenue à la source après un avoir

La retenue est calculée au paiement. Si un avoir réduit la facture, elle est recalculée sur le net après avoir. Aucun taux n'est fourni par QUOREICH : le taux de 5 % ci-dessous est un exemple.

| Opération | Compte | Débit | Crédit |
|---|---|---:|---:|
| Facture 1 000 000 HT, avoir 200 000 HT, sans TVA | 401 Fournisseurs | 800 000 |  |
| Retenue : 800 000 × 5 % | 447 État, retenues à la source |  | 40 000 |
| Payé au fournisseur | 521 Banque |  | 760 000 |

Question :

- La base est-elle bien le net après avoir, même si l'avoir est reçu après un premier paiement ?

Réponse : à remplir.

## 7. Écarts de change

Sur factures : écart réalisé au règlement en 676 ou 776. À la clôture, écart latent en 478 ou 479, extourné le lendemain, et provision des pertes latentes en 194 par 697.

Sur comptes bancaires en devise : réévaluation directe en 676 ou 776, sans compte 478 ou 479.

| Opération | Compte | Débit | Crédit |
|---|---|---:|---:|
| Facture de 1 000 USD au cours de 600, réglée à 610 | 401 Fournisseurs | 600 000 |  |
|  | 676 Pertes de change | 10 000 |  |
|  | 521 Banque |  | 610 000 |

Questions :

- La réévaluation directe des comptes bancaires en 676 et 776 est-elle correcte ?
- La provision 194 / 697 convient-elle quand la dette est à moins d'un an ?

Réponse : à remplir.

## 8. Correction d'une écriture comptabilisée

Une écriture comptabilisée ne se modifie pas et ne se supprime pas. Elle se corrige par une contre-passation : mêmes comptes, débit et crédit inversés, motif obligatoire. Les montants négatifs sont refusés à la saisie et à l'import.

| Opération | Compte | Débit | Crédit |
|---|---|---:|---:|
| Écriture d'origine | 601 Achats | 150 000 |  |
|  | 401 Fournisseurs |  | 150 000 |
| Contre-passation | 401 Fournisseurs | 150 000 |  |
|  | 601 Achats |  | 150 000 |

Source : AUDCIF, art. 20 : texte non lu par nos soins. À confirmer sur le texte officiel.

Question :

- La contre-passation inversée suffit-elle, ou l'inscription en négatif est-elle exigée ?

Réponse : à remplir.

## 9. Clôture de l'exercice

Toutes les périodes doivent être closes, sans brouillon. Une écriture datée du dernier jour solde les comptes de gestion en 131 ou 139. Le compte de résultat reste lisible : cette écriture en est exclue.

Aucune écriture d'à-nouveau n'est passée : les soldes de bilan se cumulent d'un exercice à l'autre. L'état des à-nouveaux s'imprime.

| Opération | Compte | Débit | Crédit |
|---|---|---:|---:|
| Clôture au 31 décembre : produits 900 000, charges 300 000 | 701 Ventes | 900 000 |  |
|  | 601 Achats |  | 300 000 |
|  | 131 Résultat net : bénéfice |  | 600 000 |

Source : AUDCIF, art. 34 (intangibilité du bilan d'ouverture) : texte non lu par nos soins.

Question :

- L'absence d'écriture d'à-nouveaux est-elle acceptable, l'état imprimé faisant foi ?

Réponse : à remplir.

## 10. Réouverture exceptionnelle d'un exercice clos

Seul le dernier exercice clos peut être rouvert. Il faut un droit réservé, un motif, et une autre personne que celle qui a clôturé (réglage modifiable). L'écriture de résultat est contre-passée. Les mois restent clos : chacun se rouvre à part. Tout est inscrit au journal.

| Opération | Compte | Débit | Crédit |
|---|---|---:|---:|
| Réouverture : annulation du résultat | 131 Résultat net : bénéfice | 600 000 |  |
|  | 601 Achats | 300 000 |  |
|  | 701 Ventes |  | 900 000 |

Questions :

- Jusqu'à quand cette réouverture est-elle permise : dépôt de la DSF, approbation des comptes ?
- Faut-il la bloquer dans QUOREICH après cette date ?

Réponse : à remplir.

## 11. Stocks et marchandises non facturées

Inventaire permanent, au choix de la société : la facture d'achat débite 601, l'entrée en stock passe par 311 et 6031.

En option, la réception non facturée crédite 408, soldé par la facture.

| Opération | Compte | Débit | Crédit |
|---|---|---:|---:|
| Réception de 500 000 | 311 Marchandises | 500 000 |  |
|  | 6031 Variation des stocks |  | 500 000 |
| Facture d'achat, hors TVA | 601 Achats | 500 000 |  |
|  | 401 Fournisseurs |  | 500 000 |

Questions :

- Ce schéma convient-il ?
- Recommandez-vous le 408 à chaque réception, ou seulement à la clôture ?

Réponse : à remplir.

## 12. Numéro d'un compte déjà utilisé

Une société peut imposer une longueur de compte fixe. « Compléter les numéros » ajoute des zéros à droite : 411 devient 41100000. Aucun solde ne bouge, une seconde personne valide, l'ancien numéro reste dans l'historique.

Question :

- Ce changement est-il acceptable sur un compte déjà mouvementé ? Seulement en début d'exercice ?

Réponse : à remplir.

## 13. États financiers

Le bilan, le compte de résultat et le tableau des flux de trésorerie sont calculés par racine de compte (annexe B). 14 notes annexes sont préparées. Chaque société peut reclasser un compte.

Questions :

- Les racines de l'annexe B sont-elles justes, ligne par ligne ?
- Quelles notes annexes manquent pour vos dossiers ?

Réponse : à remplir.

## Annexe A. Comptes proposés

| Rôle | Compte | Intitulé |
|---|---|---|
| Résultat net de l'exercice : bénéfice | 131 | Résultat net : bénéfice |
| Résultat net de l'exercice : perte | 139 | Résultat net : perte |
| Provisions pour pertes de change | 194 | Provisions pour pertes de change |
| Stocks de marchandises | 311 | Marchandises |
| En-cours de production | 341 | Produits en cours |
| Marchandises en cours de route | 381 | Marchandises en cours de route |
| Compte fournisseurs | 401 | Fournisseurs, dettes en compte |
| Fournisseurs, factures non parvenues | 408 | Fournisseurs, factures non parvenues |
| Fournisseurs, avances et acomptes versés | 4091 | Fournisseurs, avances et acomptes versés |
| Compte clients | 411 | Clients |
| Avances clients | 4191 | Clients, avances et acomptes reçus |
| Avances sur salaire à récupérer | 4211 | Personnel, avances |
| Personnel, avances sur frais | 4211 | Personnel, avances |
| Personnel, notes de frais à rembourser | 422 | Personnel, rémunérations dues |
| Personnel, rémunérations dues | 422 | Personnel, rémunérations dues |
| Organismes sociaux | 431 | Sécurité sociale |
| TVA collectée | 4431 | État, TVA facturée sur ventes |
| État, TVA due | 4441 | État, TVA due |
| État, crédit de TVA à reporter | 4449 | État, crédit de TVA à reporter |
| TVA récupérable | 4452 | État, TVA récupérable sur achats |
| État, impôts retenus à la source | 447 | État, impôts retenus à la source |
| Écarts de conversion – actif | 478 | Écarts de conversion – actif |
| Écarts de conversion – passif | 479 | Écarts de conversion – passif |
| Créances sur cessions d'immobilisations | 485 | Créances sur cessions d'immobilisations |
| Banque | 521 | Banques |
| Monnaie électronique | 552 | Monnaie électronique — téléphone portable |
| Caisse | 571 | Caisse siège social |
| Achats | 601 | Achats de marchandises |
| Variation des stocks | 6031 | Variations des stocks de marchandises |
| Rémunérations du personnel | 661 | Rémunérations directes versées au personnel national |
| Charges sociales patronales | 664 | Charges sociales |
| Pertes de change | 676 | Pertes de change financières |
| Dotations aux provisions financières | 697 | Dotations aux provisions et dépréciations financières |
| Ventes | 701 | Ventes de marchandises |
| Variation des en-cours de production | 734 | Variations des stocks de produits en cours |
| Gains de change | 776 | Gains de change financiers |
| Reprises de provisions financières | 797 | Reprises de provisions et dépréciations financières |
| Valeur comptable des cessions | 812 | Valeurs comptables des cessions d'immobilisations corporelles |
| Produits des cessions d'immobilisations | 822 | Produits des cessions d'immobilisations corporelles |

## Annexe B. Lignes des états financiers

### Bilan

| Ligne | Libellé | Racines de comptes ou calcul |
|---|---|---|
| AD | Immobilisations incorporelles | 21, 281, 291 |
| AI | Immobilisations corporelles | 2, 22, 23, 24, 28, 282, 283, 284, 29, 292, 293, 294 |
| AP | Avances et acomptes versés sur immobilisations | 25, 295 |
| AQ | Immobilisations financières | 26, 27, 296, 297 |
| AZ | TOTAL ACTIF IMMOBILISÉ | AD + AI + AP + AQ |
| BA | Actif circulant HAO | 485 (débit), 488 (débit) |
| BB | Stocks et encours | 3 |
| BH | Fournisseurs, avances versées | 40 (débit), 409 (débit) |
| BI | Clients | 41 (débit), 491 |
| BJ | Autres créances | 4 (débit), 42 (débit), 43 (débit), 44 (débit), 49 |
| BK | TOTAL ACTIF CIRCULANT | BA + BB + BH + BI + BJ |
| BQ | Titres de placement | 50, 590 |
| BR | Valeurs à encaisser | 51 |
| BS | Banques, chèques postaux, caisse et assimilés | 5 (débit) |
| BT | TOTAL TRÉSORERIE-ACTIF | BQ + BR + BS |
| BU | Écart de conversion – actif | 478 |
| BZ | TOTAL GÉNÉRAL ACTIF | AZ + BK + BT + BU |
| CA | Capital | 10, 101, 102, 103, 104 |
| CB | Apporteurs capital non appelé | 109 |
| CD | Primes liées au capital social | 105 |
| CE | Écarts de réévaluation | 106 |
| CF | Réserves indisponibles | 111, 112, 113 |
| CG | Réserves libres | 11 |
| CH | Report à nouveau | 12 |
| CJ | Résultat net de l'exercice | 13, 6, 7, 8 |
| CL | Subventions d'investissement | 14 |
| CM | Provisions réglementées | 15 |
| CP | TOTAL CAPITAUX PROPRES ET RESSOURCES ASSIMILÉES | CA + CB + CD + CE + CF + CG + CH + CJ + CL + CM |
| DA | Emprunts et dettes financières diverses | 1, 16, 18 |
| DB | Dettes de location-acquisition | 17 |
| DC | Provisions pour risques et charges | 19 |
| DD | TOTAL DETTES FINANCIÈRES ET RESSOURCES ASSIMILÉES | DA + DB + DC |
| DF | TOTAL RESSOURCES STABLES | CP + DD |
| DH | Dettes circulantes HAO | 481 (crédit), 482 (crédit), 484 (crédit) |
| DI | Clients, avances reçues | 41 (crédit) |
| DJ | Fournisseurs d'exploitation | 40 (crédit) |
| DK | Dettes fiscales et sociales | 42 (crédit), 43 (crédit), 44 (crédit) |
| DM | Autres dettes | 4 (crédit) |
| DN | Provisions pour risques à court terme | 499 |
| DP | TOTAL PASSIF CIRCULANT | DH + DI + DJ + DK + DM + DN |
| DQ | Banques, crédits d'escompte | 564 (crédit), 565 (crédit) |
| DR | Banques, établissements financiers et crédits de trésorerie | 5 (crédit), 56 |
| DT | TOTAL TRÉSORERIE-PASSIF | DQ + DR |
| DV | Écart de conversion – passif | 479 |
| DZ | TOTAL GÉNÉRAL PASSIF | DF + DP + DT + DV |

### Compte de résultat

| Ligne | Libellé | Racines de comptes ou calcul |
|---|---|---|
| TA | Ventes de marchandises | 70, 701 |
| RA | Achats de marchandises | 601 |
| RB | Variation de stocks de marchandises | 603, 6031 |
| XA | MARGE COMMERCIALE | TA − RA − RB |
| TB | Ventes de produits fabriqués | 702, 703, 704 |
| TC | Travaux, services vendus | 705, 706 |
| TD | Produits accessoires | 707 |
| XB | CHIFFRE D'AFFAIRES | TA + TB + TC + TD |
| TE | Production stockée (ou déstockage) | 73 |
| TF | Production immobilisée | 72 |
| TG | Subventions d'exploitation | 71 |
| TH | Autres produits | 7, 75 |
| TI | Transferts de charges d'exploitation | 78, 781 |
| RC | Achats de matières premières et fournitures liées | 602 |
| RD | Variation de stocks de matières premières | 6032 |
| RE | Autres achats | 60, 604, 605, 608 |
| RF | Variation de stocks d'autres approvisionnements | 6033 |
| RG | Transports | 61 |
| RH | Services extérieurs | 62, 63 |
| RI | Impôts et taxes | 64 |
| RJ | Autres charges | 6, 65 |
| XC | VALEUR AJOUTÉE | XA + TB + TC + TD + TE + TF + TG + TH + TI − RC − RD − RE − RF − RG − RH − RI − RJ |
| RK | Charges de personnel | 66 |
| XD | EXCÉDENT BRUT D'EXPLOITATION | XC − RK |
| TJ | Reprises d'amortissements, provisions et dépréciations | 79, 791, 798, 799 |
| RL | Dotations aux amortissements, provisions et dépréciations | 68, 681, 69, 691 |
| XE | RÉSULTAT D'EXPLOITATION | XD + TJ − RL |
| TK | Revenus financiers et assimilés | 77 |
| TL | Reprises de provisions et dépréciations financières | 797 |
| TM | Transferts de charges financières | 787 |
| RM | Frais financiers et charges assimilées | 67 |
| RN | Dotations aux provisions et dépréciations financières | 697 |
| XF | RÉSULTAT FINANCIER | TK + TL + TM − RM − RN |
| XG | RÉSULTAT DES ACTIVITÉS ORDINAIRES | XE + XF |
| TN | Produits des cessions d'immobilisations | 82 |
| TO | Autres produits HAO | 84, 86, 88 |
| RO | Valeurs comptables des cessions d'immobilisations | 81 |
| RP | Autres charges HAO | 83, 85 |
| XH | RÉSULTAT HORS ACTIVITÉS ORDINAIRES | TN + TO − RO − RP |
| RQ | Participation des travailleurs | 87 |
| RS | Impôts sur le résultat | 89 |
| XI | RÉSULTAT NET | XG + XH − RQ − RS |

### Tableau des flux de trésorerie

| Ligne | Libellé | Racines de comptes ou calcul |
|---|---|---|
| ZA | Trésorerie nette au début de la période (A) | 5 |
| FA | Capacité d'autofinancement globale (CAFG) | 6, 7, 8 |
| FB | Variation de l'actif circulant HAO | 488 |
| FC | Variation des stocks | 3 |
| FD | Variation des créances | 409, 41, 445, 476 |
| FE | Variation du passif circulant | 4, 40, 419 |
| ZB | Flux de trésorerie provenant des activités opérationnelles (B) | FA + FB + FC + FD + FE |
| FF | Décaissements liés aux acquisitions d'immobilisations incorporelles | 20, 21 (débit) |
| FG | Décaissements liés aux acquisitions d'immobilisations corporelles | 22 (débit), 23 (débit), 24 (débit), 25 (débit), 481, 482 |
| FH | Décaissements liés aux acquisitions d'immobilisations financières | 26 (débit), 27 (débit) |
| FI | Encaissements liés aux cessions d'immobilisations incorporelles et corporelles | 485, 82 |
| FJ | Encaissements liés aux cessions d'immobilisations financières | 27 (crédit), 826 |
| ZC | Flux de trésorerie provenant des activités d'investissement (C) | FF + FG + FH + FI + FJ |
| FK | Augmentations de capital par apports nouveaux | 10 (crédit) |
| FL | Subventions d'investissement reçues | 14 (crédit) |
| FM | Prélèvements sur le capital | 10 (débit) |
| FN | Dividendes versés | 11, 12, 13, 465 |
| ZD | Flux de trésorerie provenant des capitaux propres (D) | FK + FL + FM + FN |
| FO | Emprunts | 16 (crédit) |
| FP | Autres dettes financières | 17 (crédit), 18 (crédit) |
| FQ | Remboursements des emprunts et autres dettes financières | 16 (débit), 17 (débit), 18 (débit) |
| ZE | Flux de trésorerie provenant des capitaux étrangers (E) | FO + FP + FQ |
| ZF | Flux de trésorerie provenant des activités de financement (F = D + E) | ZD + ZE |
| ZG | Variation de la trésorerie nette de la période (G = B + C + F) | ZB + ZC + ZF |
| ZH | Trésorerie nette à la fin de la période (H = G + A) | ZG + ZA |
| ZK | Contrôle : trésorerie nette au bilan à la fin de la période | Trésorerie nette du bilan (classe 5) |
| ZN | Contrôle : opérations sans effet de trésorerie (doit être nul) | 14 (débit), 15, 19, 21 (crédit), 22 (crédit), 23 (crédit), 24 (crédit), 25 (crédit), 26 (crédit), 28, 29, 39, 49, 68, 69, 79, 81, 85, 86 |
| ZU | Contrôle : mouvements non classés (doit être nul) | Tout mouvement sans ligne |
| ZX | Écart à justifier (H − trésorerie au bilan) | ZH − ZK |
