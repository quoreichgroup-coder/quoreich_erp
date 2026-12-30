# Recette de Smart Notes

Exécution du 29 décembre 2026. Mode d'emploi : `docs/guides/guide-utilisateur-smart-notes.md`.

## Conditions

- Base PostgreSQL 18.6 **neuve**, migrations V1 à V577 appliquées par l'API au démarrage.
- API : image publiée depuis `main` (`77f6313f`). Écrans : branche `travail/smart-notes-grand-livre`.
- Trois comptes et deux sociétés créés par les écrans, aucune donnée simulée. Navigateur : Chromium seulement.
- Commande en tête de `tests/e2e/tutoriel/smart-notes.spec.ts`. Résultat : 8 étapes sur 8.

Trois niveaux de preuve : **réel** (navigateur, API et base), **serveur** (`SmartNotesApiIT`, vraie base PostgreSQL), **simulé** (navigateur, réponses du
serveur imitées).

## Les 25 cas

| Cas | Vérifié | Résultat | Preuve |
|---|---|---|---|
| AT01 | Créer plusieurs notes | Réussi | réel |
| AT02 | Modifier une note | Réussi | réel |
| AT03 | Changer de module : le contenu reste | Réussi (Grand livre → Stocks) | réel |
| AT04 | Actualiser la page | Réussi | réel |
| AT05 | Rechercher | Réussi | réel |
| AT06 | Épingler : la note passe en tête | Réussi | réel |
| AT07 | Cocher une ligne | Réussi | réel |
| AT08 | Annuler et rétablir | Réussi | réel |
| AT09 | 12 × 14 500 = 174 000 | Réussi | réel |
| AT10 | 18 % de 174 000 = 31 320 | Réussi | réel |
| AT11 | Total 205 320 | Réussi | réel |
| AT12 | Division par zéro refusée | Réussi | réel |
| AT13 | Expression malveillante refusée | Réussi | réel, serveur |
| AT14 | Reprendre un calcul | Réussi | réel |
| AT15 | Insérer dans un champ, sans rien enregistrer | Réussi (débit d'une écriture) | réel ; simulé pour les trois autres modules |
| AT16 | Refus quand l'insertion n'est plus permise | Réussi (fonction éteinte pendant la saisie) | réel ; écriture comptabilisée : simulé |
| AT17 | Autre personne : rien ne fuit | Réussi | réel, serveur |
| AT18 | Autre société : rien ne fuit | Réussi | serveur (voir ci-dessous) |
| AT19 | Thème sombre | Réussi | réel |
| AT20 | Anglais | Réussi | réel |
| AT21 | Téléphone, 320 px : pas de débordement | Réussi | réel, simulé |
| AT22 | Réduire et rouvrir : la saisie reste | Réussi | réel |
| AT23 | De 22 h à 6 h = 8 h | Réussi | réel |
| AT24 | Aucune IA, aucun appel hors du poste | Réussi | réel |
| AT25 | Le reste de QERP n'a pas régressé | Réussi pour les tests automatiques | intégration continue de la demande de fusion 184 (`4f947b01`) : écrans, parcours simulés et API Java verts ; aucun essai manuel des autres modules |

AT18 : dans le navigateur, l'autre société n'a pas la fonction en service, donc le refus ne prouve pas le cloisonnement. La preuve est
`SmartNotesApiIT.changementDeSociete` : la même personne passe dans une seconde société où la fonction est en service, n'y voit ni ses notes ni ses
calculs, et les retrouve à son retour.

Aussi constaté en réel : la fonction est éteinte au départ, le demandeur ne peut pas approuver sa propre demande, et aucun texte de note ne passe dans les
adresses ni dans le stockage du navigateur.

## Défaut trouvé et corrigé

Dans la grille d'une écriture, le bouton d'insertion écrasait le montant (34 px à 768 px de large, montant coupé à 320 px). Corrigé ; le test contrôle
maintenant que le montant se lit en entier à 320, 390, 768 et 1440 px.

## Ce que cette recette ne couvre pas

- Le cloud (Supabase) : les migrations V575 à V577 n'y ont pas été essayées. La base de recette n'est pas configurée.
- Firefox et Safari ; un lecteur d'écran réel ; la charge.
- Les listes ACTV (20 cas) et QAV (18 cas) n'ont pas fait l'objet d'une campagne cas par cas, même si les tests automatiques en touchent une partie.
- L'acceptation par des utilisateurs métier.
