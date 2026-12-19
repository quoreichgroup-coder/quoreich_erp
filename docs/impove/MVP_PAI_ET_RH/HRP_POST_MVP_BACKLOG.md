# QERP — RH & Paie : backlog Post-MVP

**Référence : HRP-BACKLOG-001 | Version 1.0 | 19 décembre 2026**
**Statut : ouvert.** Ces points ne bloquent pas la réception du MVP (HRP-ACCEPT-001). Ils doivent être **levés avant la mise en production** des traitements de paie concernés : solde de tout compte, indemnité de départ, indemnité de congés non pris, et prorata des entrées et sorties.

Documents liés : [HRP_ACCEPTANCE_RECORD.md](HRP_ACCEPTANCE_RECORD.md), [HRP_SCOPE_FREEZE_REGISTER.md](HRP_SCOPE_FREEZE_REGISTER.md), [guide utilisateur §3.3 et §8](../../guides/guide-utilisateur-rh-paie.md), [fiche de réception](../../guides/rh-mvp-reception-metier.md).

## 1. Situation juridique vérifiée le 19 décembre 2026

Ce relevé n'est **pas un avis juridique**. Il indique les textes lus et ce qu'il reste à faire confirmer par un juriste ou un conseil social habilité.

| Point | Constat | Source | Niveau de preuve |
|---|---|---|---|
| Nouveau Code du travail | Loi n° 013-2026/ALP du 6 mai 2026 portant Code du travail au Burkina Faso (441 articles) | Texte signé, joint au décret ci-dessous (PDF de 128 pages) | Source primaire lue |
| Promulgation | Décret n° 2026-0613/PF du **25 mai 2026**. Article 2 : « Le présent décret sera publié au Journal officiel du Faso. » | [SIG, page du décret](https://gouvernement.gov.bf/actualites/decret-promulguant-la-loi-du-06-mai-2026-portant-code-du-travail-au-burkina-faso/) et [PDF officiel](https://gouvernement.gov.bf/wp-content/uploads/2026/06/DECRET-N%C2%B02026-0613-PF.pdf). Le 12 juin 2026 est la date de mise en ligne, pas celle du décret | Source primaire lue |
| Publication au Journal officiel | **Non vérifiée** : numéro et date du JO introuvables en ligne | — | À confirmer |
| Ancien code | Abrogé : « La présente loi abroge la loi n° 028-2008/AN du 13 mai 2008 […] » (art. 440) | Loi 013-2026, p. 126 | Source primaire lue |
| Délai de mise en conformité | « […] les employeurs et les travailleurs […] disposent d'un délai de six mois pour se conformer à ses dispositions » à compter de l'entrée en vigueur (art. 438) | Loi 013-2026, p. 126 | Source primaire lue. Date de fin inconnue tant que l'entrée en vigueur n'est pas datée |
| Conventions collectives | « Les conventions collectives conclues antérieurement à la présente loi restent en vigueur. » Leurs extensions aussi (art. 439). Un décret peut abroger celles contraires à la loi (art. 140) | Loi 013-2026, p. 45 et 126 | Source primaire lue |
| Indemnité de licenciement | « calculée selon les modalités prévues par les conventions collectives ou à défaut par les textes réglementaires » ; pas due en cas de faute lourde (art. 81). La loi ne fixe **aucun barème** | Loi 013-2026, p. 25 | Source primaire lue |
| Fin de CDD | Indemnité de fin de contrat « calculée sur les mêmes bases que l'indemnité de licenciement telles que définies par les conventions collectives » (art. 71) ; saisonnier : art. 58 | Loi 013-2026, p. 20 et 23 | Source primaire lue |
| Indemnité pour rupture irrégulière | Trois mois de salaire (licenciement) ; un mois (démission non notifiée) (art. 84) ; base = salaire global mensuel moyen des six derniers mois (art. 85) | Loi 013-2026, p. 26-27 | Source primaire lue |
| Barème conventionnel | Convention collective interprofessionnelle (CCI) du 9 juillet 1974, art. 35 : au moins **1 an** de service continu, pas de faute grave ; **25 %** du salaire global mensuel moyen par année pour les 5 premières années, **30 %** de la 6e à la 10e, **40 %** au-delà | [WageIndicator, mis à jour le 23/01/2026](https://wageindicator.org/fr-bf/travail-au-burkina-faso/droit-du-travail/contrats-et-licenciements/preavis-et-indemnite-de-depart/) | **Source secondaire.** Le texte intégral de l'art. 35 n'a pas pu être lu (copie en ligne limitée à 2 pages). D'autres sites donnent des chiffres contradictoires |
| Congé payé | « deux jours et demi calendaires par mois de service effectif, sauf dispositions plus favorables des conventions collectives ou du contrat » (art. 180) ; majorations d'ancienneté (art. 181) | Loi 013-2026, p. 56 | Source primaire lue |
| Jours par mois (diviseur) | **Aucun article lu ne fixe le diviseur** du salaire mensuel (30, 26, jours réels). Le congé se compte en jours calendaires (art. 180) | Loi 013-2026, pages lues : 18-29, 38-47, 52-63, 124-126 | Non tranché par la loi lue : décision de la société |

## 2. Éléments du backlog

### PMV-01 — Barème de l'indemnité de départ (D-04)

**Objet.** Saisir et faire valider le barème qui s'applique à la société.

**Référence juridique.** Art. 71, 81 et 439 de la loi 013-2026 ; art. 35 de la CCI du 9 juillet 1974, à lire dans sa version officielle ; convention sectorielle ou accord d'établissement plus favorable, s'il existe (art. 136 et 144).

**Paramétrage, déjà possible (V326).** Paramètres RH → **Sortie des salariés** :

1. **Rubrique de l'indemnité de départ** : rubrique de gain dédiée.
2. **Assiette** : nombre de mois de paie comptabilisée, de 1 à 36. Le texte retenu dit lequel (par exemple 12 mois, ou 6 mois si la convention le prévoit).
3. **Tranches d'ancienneté** : « à partir de » (années), « jusqu'à » (vide pour la dernière), taux par année en % de l'assiette. Les tranches sont contiguës depuis 0 an. Exemple de saisie **à valider avant usage** si l'art. 35 est confirmé : 0 → 5 : 25 % ; 5 → 10 : 30 % ; 10 → (vide) : 40 %.
4. **Motifs qui ouvrent droit** : cocher les licenciements, ne pas cocher la faute lourde ni la démission.
5. **Source** : « Loi 013-2026/ALP art. 81 ; CCI 09/07/1974 art. 35 » et la date d'application.
6. **Ancienneté minimale** et **décompte des années** (V335) : à saisir selon le texte confirmé.
7. **Valider les règles** par une autre personne que l'auteur.

**Écarts à traiter avant production.** Ils viennent de la comparaison avec l'art. 35 tel que rapporté :

| Écart | Situation actuelle | Proposition |
|---|---|---|
| E-01 Ancienneté minimale | Aucun seuil : un salarié de 8 mois touche le taux de la 1re tranche au prorata **Réalisé V335 (PR #64, déployée le 19/12/2026)** : paramètre « Ancienneté minimale ouvrant droit (ans) », vide = aucun seuil ; en dessous, aucune indemnité et l'aperçu le signale |
| E-02 Fraction d'année | Ancienneté au prorata exact : jours ÷ 365,25 (constante de conversion, pas un taux légal) **Réalisé V335 (PR #64, déployée le 19/12/2026)** : paramètre « Décompte des années d'ancienneté » : prorata (défaut), mois complets ou années complètes |
| E-03 Contenu de l'assiette | Moyenne du **brut** des paies comptabilisées | Faire confirmer que le brut couvre le « salaire global » (primes et avantages réguliers) ; sinon choisir les rubriques de l'assiette |
| E-04 Indemnité de fin de CDD | Le motif de sortie doit être coché pour que le calcul s'applique | Prévoir un motif « fin de CDD » dans les référentiels et le cocher si la règle le prévoit |

E-01 et E-02 demandent une migration (jumelle Flyway et Supabase), un test d'intégration et la mise à jour du parcours 130. Numéro de migration à réserver dans `QERP-audits/COORDINATION-MIGRATIONS.md`.

**Critère de clôture.** Texte officiel de l'art. 35 (ou de la convention applicable) lu et joint au dossier, règles saisies et validées, deux soldes témoins calculés à la main égaux au calcul QUOREICH (un salarié < 5 ans, un salarié > 10 ans), visa du juriste ou du conseil social.

### PMV-02 — Jours par mois (D-05)

**Objet.** Fixer le diviseur du salaire mensuel utilisé par la société.

**Référence juridique.** Aucun article lu de la loi 013-2026 ne le fixe. Le congé payé se compte en jours **calendaires** (art. 180), ce qui rend cohérent un diviseur calendaire (30 jours, ou jours réels du mois). Une convention ou un usage d'entreprise peut en décider autrement.

**Paramétrage, déjà possible.** Deux réglages distincts :

| Réglage | Où | Valeurs | Utilisé par |
|---|---|---|---|
| Prorata des entrées et sorties | Paramètres RH → **Règles de paie** (`hr_payroll_settings.proration_method`, V148) | « jours calendaires du mois » ou « mois de 30 jours » | Salaire du mois d'entrée ou de sortie |
| Jours par mois de l'indemnité de congés | Paramètres RH → **Sortie des salariés** (`hr_exit_settings.leave_daily_divisor`, V326) | 0 à 31, **vide par défaut** | Taux journalier de l'indemnité de congés non pris |

Les deux réglages doivent suivre **la même règle** de la société. Toute modification des règles de paie efface leur confirmation : la seconde personne doit les confirmer de nouveau.

**Écart à traiter.** E-05 : le prorata n'offre pas les jours ouvrés ou ouvrables réels, que Sage Paie propose. À ajouter seulement si la société ou la convention l'exige.

**Critère de clôture.** Règle écrite de la société (convention, accord ou note de la direction) jointe au dossier, deux réglages saisis et confirmés, un bulletin témoin d'entrée en cours de mois égal au calcul manuel.

### PMV-03 — Statut du Code du travail 2026

- Obtenir le numéro et la date du Journal officiel qui publie la loi 013-2026 et son décret de promulgation.
- En déduire la date d'entrée en vigueur et la fin du délai de six mois (art. 438). Si la loi est entrée en vigueur à sa promulgation, ce délai serait échu fin novembre 2026 : à faire confirmer.
- Lister les décrets d'application publiés depuis (par exemple placement et travail temporaire) et ceux qui touchent la paie.

### PMV-04 — Conventions collectives applicables

- Confirmer la convention qui couvre chaque société cliente : CCI de 1974, convention sectorielle (commerce, mines, etc.) ou accord d'établissement.
- Retenir la règle la plus favorable au salarié lorsque plusieurs textes s'appliquent (art. 130 et 136).
- Pour ROXGOLD SANGO (société minière), vérifier l'existence d'une convention ou d'un accord du secteur minier.

## 3. Règle de gouvernance

- Aucun taux, barème ou diviseur n'est écrit dans le code. Toute valeur est un **paramètre de la société**, daté, sourcé et validé par une seconde personne (règle « Tout paramétrable »).
- Un changement de loi se traite par une **nouvelle saisie datée** des règles, sans modifier le code. Les cycles déjà calculés gardent la photo des règles utilisées.
- Les montants de test (parcours 95, 130 et `PayrollExitSettlementIT`) sont fictifs. Ils ne valident aucune règle légale.

## 4. Autres éléments Post-MVP (rappel)

Repris du registre de gel §4 et des décisions D-01 / D-02 : panneau latéral d'édition du salarié, temps travaillé et soldes de congés sur le bulletin, bulletin dans « Mon espace RH », recrutement, formation, évaluations, application mobile, connexion bancaire directe, retours bancaires automatiques, localisation d'autres pays, formats bancaires ou déclaratifs non validés.
