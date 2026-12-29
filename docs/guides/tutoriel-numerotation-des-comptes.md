# Tutoriel : numérotation des comptes généraux

English version: [tutorial-account-numbering.en.md](tutorial-account-numbering.en.md).

Pour l'administrateur et le comptable. Parcours automatisé : `tests/e2e/tutoriel/numerotation-des-comptes.spec.ts`.

Le numéro commence par la racine comptable (`2442`). Les zéros à droite laissent de la place aux subdivisions (`24420001`, `24420002`).
Un département ou un projet ne se met pas dans le numéro : il se saisit dans les axes analytiques.

## 1. Nouvelle société

1. **Paramètres → Comptabilisation** : choisir le référentiel. La longueur proposée est de 8 caractères ; la changer ou choisir **Libre** si besoin.
2. **Appliquer le référentiel** : les comptes sont créés à la bonne longueur (`41100000`, `40100000`…).

Ensuite, tapez les numéros courts. La fiche de compte montre le numéro qui sera enregistré.
Les fichiers (plan, écritures, soldes d'ouverture, budget) acceptent aussi les numéros courts.

## 2. Société qui a déjà un plan

Dans **Paramètres → Comptabilisation → Numérotation des comptes** :

1. Choisir la nouvelle longueur, écrire le motif, puis **Simuler**. Rien n'est modifié.
2. Corriger les anomalies affichées, puis simuler de nouveau.
3. Une autre personne ouvre le même écran et clique sur **Appliquer**.

| Anomalie | Que faire |
|---|---|
| Même numéro qu'un autre compte (`101` et `1010`) | Désactiver ou remplacer le compte en double. |
| Numéro trop long | Choisir une longueur plus grande. |
| Changement de rubrique d'un état, d'une note ou d'une règle analytique | Préciser le numéro du compte avant de compléter. |

Les comptes, les écritures et les soldes restent les mêmes. L'ancien numéro reste dans l'historique du compte.
Les comptes de regroupement et les comptes désactivés gardent leur numéro.

## 3. Créer un sous-compte

**Grand livre → Données de base** : ouvrir le compte, puis **Créer un sous-compte**. QERP propose le prochain numéro libre et reprend la nature du parent.
Les numéros terminés par 0 ne sont pas proposés : ils servent aux regroupements (`24420010`).

## 4. À savoir

- Un budget sur `60510000` couvre `60510001` et `60511000`.
- Les règles analytiques restent des débuts de numéro : écrire `605`, pas `60500000`.
- Les lettres sont refusées par défaut. **Autoriser les lettres** permet `401DUP00`.
- Deux comptes de même racine (`2442` et `244200`) donnent un avertissement dans le contrôle du plan. Il se règle dans **Plans et référentiels → Règles de qualité**.

## 5. Droits

| Droit | Permet |
|---|---|
| `accounting.chart_admin` | Changer la longueur et autoriser les lettres |
| `accounting.reclassify` | Simuler, appliquer ou annuler un complément |
| `accounting.chart` | Créer un compte ou un sous-compte |

La règle de la deuxième personne est celle de la migration du plan (**Plans et référentiels → Migration**).
