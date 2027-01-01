# 84. CRM, lot 6 : cartes de visite

**État : 01/01/2027. V714 écrite, branche locale `module/crm-cartes-visite`, pas en production.** Dernier des six lots du CRM. Le lot 5 est au [document 83](83-crm-previsions-rapports.md). La recette du module est dans [recette-crm.md](../recette-crm.md).

## Ce qui change

| Avant | Après |
|---|---|
| Coordonnées dictées ou recopiées à la main | **Ma carte** : un QR code que le téléphone de l'autre personne enregistre, sans Internet |
| Rien à remettre ni à joindre | Vraie carte recto verso, en trois modèles, à imprimer, et fichier contact `.vcf` |
| Coordonnées d'un contact recopiées pour un collègue | Bouton **QR code** sur la fiche du contact |
| Carte reçue ressaisie | **Scanner une carte** : caméra, image d'un QR code ou fichier `.vcf`, fiche préremplie |

## Carte à imprimer

- Trois modèles : **Classique**, **Moderne**, **Élégant**. L'administrateur en choisit un pour toute la société, avec sa couleur. Le logo vient de Paramètres → Société ; sans logo, le nom le remplace.
- **PDF pour l'imprimeur** : 85 × 55 mm, marge de coupe de 3 mm, coupe indiquée dans le fichier (`TrimBox`), textes nets, polices jointes. Les couleurs sont en RVB : l'imprimeur les convertit.
- **PDF A4** : dix cartes, traits de coupe, verso en miroir (retourner sur le bord long).
- **Image** : recto et verso à 300 points par pouce.
- Le dessin est décrit une fois, en millimètres (`src/lib/card-design.ts`), puis rendu à l'écran, en image et en PDF (`src/lib/card-render.ts`). L'aperçu montre donc ce qui sera imprimé.
- Une couleur trop claire ou trop foncée est corrigée pour que le texte se lise. Le QR code reste noir sur blanc. Un texte long se replie, puis rétrécit.
- Un nom hors de l'alphabet latin (arabe, par exemple) est imprimé comme une image à 600 points par pouce.

## Règles

- Nom, société et adresse viennent du profil et de l'identité de la société. Fonction et téléphone sont proposés depuis la fiche employé, l'e-mail depuis le compte. Le membre les vérifie et les corrige.
- Chacun ne lit et n'écrit que sa carte.
- La société choisit ce que montrent les cartes, ou les désactive. Une information retirée garde sa valeur pour plus tard.
- Une carte lue vient d'un inconnu : son texte est nettoyé et borné, et rien n'est enregistré avant la validation de l'utilisateur.
- Un e-mail déjà connu renvoie vers la fiche existante.
- La carte d'un contact ne contient jamais ses notes. La télécharger demande `crm.export`.

## Limites

| Sujet | Limite |
|---|---|
| Caméra | Selon le navigateur : surtout Chrome sur Android. Sur iPhone, passer par le fichier `.vcf` |
| Fichier de plusieurs cartes | Une carte se choisit à la fois ; pour une liste, utiliser l'import |
| Adresse et site d'une carte reçue | Rangés dans les notes : la fiche contact n'a pas ces champs |

## Preuves

- Base et API : `crm-cartes-visite.sql` (`CrmChaineFiableIT`), `StocksCrmAssetsApiIT`.
- Format des cartes : `vcard.test.ts` (iPhone, ancien Android, version 4, MECARD, séparateurs, textes hostiles).
- Dessin : `card-design.test.ts` (textes longs, marges, chevauchements, contraste, planche A4).
- PDF rendus en images et QR codes relus par un décodeur indépendant, pour les trois modèles, le 01/01/2027.
- Écrans simulés : `crm-cartes-visite.spec.ts` (1440, 768, 390 et 320 px, accès WCAG A et AA, téléchargements, caméra simulée, anglais).
- Pas encore fait : lecture du QR code par un vrai téléphone (recette, n° 13 et 14), impression sur papier (n° 16).

## Plus tard

Page web publique de la carte et photo d'une carte papier.
