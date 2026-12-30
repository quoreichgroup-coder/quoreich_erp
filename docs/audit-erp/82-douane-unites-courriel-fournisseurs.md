# 82. Douane par article, unités d'achat et bon de commande par courriel

**État : 30/12/2026. V650 à V652 écrites, branche locale `module/achats-unites-douane-email`, pas en production.** Lot 7 du périmètre MVP Achats et fournisseurs.

## Constat avant le lot

| Sujet | Avant |
|---|---|
| Douane | Une seule catégorie pour tout le dossier, même avec des articles à 5 % et à 20 % |
| Droits estimés | Enregistrés comme réels : répartis dans le coût du stock avec les vrais frais |
| Unités | Une seule unité par article. Un prix au carton devait être divisé à la main |
| Envoi de la commande | PDF à télécharger, puis à joindre à la main |

## Douane par article (V650)

Dossier d'import → **Coûts et douane**.

- La catégorie vient de la ligne, sinon de l'article, sinon du champ « Catégorie des articles non classés ».
- L'estimation additionne chaque catégorie. Un pays ou une catégorie manquante est nommée, jamais supposée.
- Un droit estimé reste estimé. Il n'entre pas dans le stock.
- Le droit réel se saisit en total, comme sur la quittance. Il se répartit selon le taux de chaque article.

## Unités d'achat (V651)

- Le catalogue fournisseur porte une unité : prix, minimum et multiple sont dans cette unité.
- Demande, demande de prix, commande, réception et facture gardent la quantité et le prix saisis, et leur équivalent dans l'unité de l'article.
- Le stock reste dans l'unité de l'article. Le total est calculé sur la saisie : 5 cartons à 7 000 font 35 000, sans arrondi au prix de la pièce.
- Le facteur est figé sur la ligne : changer un carton de 12 en carton de 10 ne change aucune pièce passée.
- Une réception peut mélanger cartons et pièces.
- Le réapprovisionnement propose des cartons entiers.
- Sans unité, rien ne change.

**Pour un développeur :** les colonnes historiques (`quantity`, `unit_cost`) restent dans l'unité de base. La saisie est dans `entry_unit_id`, `entry_quantity` et `entry_unit_price`. `trg_a0_entry_unit` convertit avant tout autre déclencheur. Une nouvelle table de lignes d'achat doit porter ces colonnes et ce déclencheur.

## Bon de commande par courriel (V652)

- Livré **éteint**. Activation par société : Approvisionnement → Paramètres → **Courriel**.
- Une adresse d'expéditeur commune à l'installation. Les réponses vont à l'adresse de la société.
- L'acheteur relit le destinataire, l'objet et le texte, puis clique sur **Envoyer**. Rien ne part tout seul.
- La pièce jointe est l'édition archivée (moteur PDF actuel), octet pour octet.
- Chaque envoi est noté : destinataire, texte, édition, auteur, résultat.
- Si le serveur ne répond pas à temps, l'envoi est « incertain ». Un nouvel envoi demande une confirmation.
- Droit `procurement.email`, donné par défaut aux rôles qui font des commandes. Refus : `QG094`.

### Régler le serveur de courriel

Ces valeurs se posent sur le serveur, jamais dans le dépôt. Elles servent aussi aux relances clients.

| Variable | Gmail |
|---|---|
| `QERP_SMTP_HOST` | `smtp.gmail.com` |
| `QERP_SMTP_PORT` | `465` dans le nuage, `587` ou `465` sur site |
| `QERP_SMTP_USERNAME` | l'adresse Gmail |
| `QERP_SMTP_FROM` | la même adresse |
| `QERP_SMTP_PASSWORD` | un **mot de passe d'application** Google, pas celui du compte |

1. Sur le compte Google, activer la validation en deux étapes, puis créer un mot de passe d'application.
2. Nuage : Supabase → Edge Functions → Secrets. Sur site : l'environnement de l'API, ou le fichier `.env` ignoré par Git à côté de `infra/compose.dev.yml`.
3. Nuage : déployer `purchase-email` et `document-render` avec `deploy-fonctions.yml`. `document-render` demande un moteur PDF accessible en HTTPS, non hébergé à ce jour.
4. Installer un modèle de bon : Paramètres → Modèles de documents → Bon de commande.

## Limites

| Sujet | Limite |
|---|---|
| Droits réels par article | Saisie du total seulement, pas du détail de la quittance par article |
| Anciens dossiers | Un droit « estimé » enregistré avant V650 est déjà réel : à vérifier à la main avant répartition |
| Taux de douane | À confirmer par le transitaire (`is_validated = false`) |
| Accusé de lecture, rebond | Non suivis : « Envoyé » veut dire accepté par le serveur de courriel |
| Essai réel | Aucun vrai message envoyé : les essais utilisent un faux serveur local |

## Preuves

`DouaneParArticleIT`, `UnitesAchatIT`, `CommandeParCourrielIT`, `purchase-units.test.ts`, `tests/e2e/achats-unites-courriel.spec.ts` (390, 768, 1440 px, WCAG 2.0 à 2.2), parcours `103-dossiers-import` et `169-achats-unites-et-courriel`.
