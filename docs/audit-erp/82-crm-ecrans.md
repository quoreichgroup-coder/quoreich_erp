# 82. CRM, lot 4 : écrans au standard commun

**État : 30/12/2026. Branche `module/crm-ecrans`, pas en production. Aucune migration.** Quatrième des six lots du CRM. Le lot 3 est au [document 81](81-crm-contacts-clients.md), le standard des listes et des panneaux au [document 79](79-ecrans-achats-et-import.md).

## Ce qui change

| Écran | Avant | Après |
|---|---|---|
| Opportunités | Pipeline seul, sans recherche | Pipeline ou liste ; recherche ; filtres par état, étape, devis et responsable |
| Fiches et saisies | Fenêtres centrées | Panneaux à droite, plein écran au téléphone |
| Adresse | L'affaire et l'onglet ouverts se perdaient | `?opp=`, `?contact=`, `?tab=`, `?state=`, `?stage=`, `?view=` : un lien ou un rechargement les retrouve |
| Contacts | Tableau sans tri | Tri, filtres de colonne, 15 lignes par page |
| Rappels | Ni recherche ni lien | Recherche, filtre par personne, lien vers l'affaire ou le contact |
| Contrôle | Identifiants techniques | Noms des membres, numéro et nom de l'affaire |
| Tableau de bord | Chiffres seuls | Chaque chiffre et chaque étape ouvrent la liste filtrée |

## Règles

- La recherche ignore les accents et l'ordre des mots.
- Une ligne masquée par la recherche ou un filtre sort de la sélection : une action groupée ne la touche pas.
- L'export contient les lignes affichées, toutes pages confondues : recherche, filtres de la barre et filtres de colonne.
- Fermer un panneau demande confirmation seulement si une saisie n'est pas enregistrée.
- Une affaire archivée n'est ni « en cours » ni « close ». Elle reste visible, mais les totaux l'ignorent.
- Au téléphone, la liste s'ouvre d'abord : une carte ne s'y glisse pas du doigt.
- Contrôle : sans accès aux données sensibles, les noms, les motifs et le nom de l'affaire sont masqués. L'aperçu montre exactement ce qui part dans le fichier.

## Preuves

- Écrans simulés : `crm-ecrans.spec.ts` (neuf vues à 1440, 768, 390 et 320 px, sans débordement ni défaut d'accès WCAG A et AA ; français et anglais), et les quatre autres spécifications qui touchent le CRM.
- Règles : `crm-lists.test.ts` (états d'une affaire), `crm-audit-export.test.ts` (aucun identifiant technique).
- Parcours connectés 60 et 61 : verts sur site le 30/12/2026 (API Java et PostgreSQL jetables, base neuve à V643). **Pas encore rejoués dans le nuage.**
- Suite Java non rejouée : ni l'API ni la base ne changent dans ce lot.

## Suite

Lot 5 : [prévisions et rapports](83-crm-previsions-rapports.md).
