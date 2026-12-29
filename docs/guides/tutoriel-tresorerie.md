# Tutoriel Trésorerie et Grand livre

English version: [tutorial-treasury.en.md](tutorial-treasury.en.md).

Pour le trésorier, le caissier et le comptable. Les montants sont des exemples ; aucun taux légal n'est proposé.
Parcours automatisé équivalent : `tests/e2e/parcours/153-tresorerie-complete.spec.ts`.

## 1. Préparer les comptes

1. **Trésorerie → Données de base → Ajouter un compte de trésorerie** : une banque, une caisse ou un compte de monnaie électronique.
   Chacun a son propre compte général. Un compte peut être dans une autre devise que la société.
2. **Trésorerie → Paramètres** : choisir le compte des écarts de rapprochement, celui des manquants et celui des excédents de caisse.

## 2. Enregistrer un mouvement

**Transactions → Mouvement de trésorerie** : compte, date, sens, puis une ou plusieurs contreparties. Chaque ligne accepte un code de TVA
et une section analytique. Le montant se saisit TTC. L'écriture part au journal de banque.

- Un paiement de client ou à un fournisseur ne se saisit pas ici : utiliser le règlement ou l'acompte, pour solder les factures.
- Une sortie qui rendrait la caisse négative à sa date est refusée. **Paramètres → Caisse** permet de l'autoriser.

## 3. Virer entre deux comptes

**Virement entre comptes** : comptes débité et crédité, montant. **Ajouter des frais** enregistre la commission dans la même saisie.
Entre deux devises, saisir les deux montants de la banque. L'écart avec le cours passe en perte ou en gain de change.

## 4. Rapprocher la banque

1. **Contrôle → Rapprochement bancaire → Importer un relevé** (Excel ou CSV). Le solde final doit être égal au solde initial plus les lignes.
2. Le rapprochement est automatique : à l'import, à chaque nouveau mouvement et avec **Rapprocher automatiquement**.
   Une ligne n'est rapprochée seule que si un seul choix est possible. Un virement qui règle plusieurs factures compte pour un seul choix.
3. Pour une ligne restée ouverte :

| Cas | Action |
|---|---|
| Le mouvement existe | **Rapprocher** : prendre la proposition, ou cocher un ou plusieurs mouvements. |
| Plusieurs lignes de banque pour un mouvement | Cocher les lignes, puis **Rapprocher ensemble**. |
| Frais inconnus | **Comptabiliser** : contrepartie et TVA. Une règle d'affectation évite de recommencer le mois suivant. |
| Paiement d'un client ou à un fournisseur | **Comptabiliser**, puis règlement ou acompte. L'écran s'ouvre prérempli ; la ligne se rapproche ensuite seule. |

Un écart sous la tolérance est comptabilisé sur le compte des écarts. Au-dessus, la ligne reste ouverte.

4. **Calculer l'état**, puis **Valider le rapprochement**. Il est alors figé. **Rouvrir** ne vaut que pour le dernier, avec un motif et le droit dédié.

## 5. Arrêter la caisse

**Transactions → Arrêtés de caisse → Nouvel arrêté de caisse** : saisir le nombre de billets et de pièces.
Un écart demande un motif, puis il est comptabilisé. Le procès-verbal s'imprime avec les signatures du caissier et du contrôleur.
Après l'arrêté, aucun mouvement antérieur ne peut entrer dans cette caisse. Un arrêté faux s'annule avec un motif.

## 6. Comptes en devise

**Contrôle → Comptes en devise** montre le solde en devise, sa valeur comptable et sa valeur au cours du jour.
**Constater l'écart de change** passe la différence au grand livre.

## 7. Clôturer le mois

**Contrôle → Clôture de période** liste les points à régler : relevé manquant, lignes ou mouvements non rapprochés, rapprochement
non validé, caisse non arrêtée. Par défaut, c'est un avertissement : la clôture du grand livre demande alors une justification. **Paramètres → Clôture du mois** permet d'ignorer, d'informer ou de bloquer.
