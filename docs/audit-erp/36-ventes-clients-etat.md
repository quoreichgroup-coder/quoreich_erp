# 36 — Ventes et clients : état au 28 novembre 2026

Module : `/sales`, `/receivables`, `/customers`. Session Claude « Avancement du LOT 2 ». Une session **Codex** (plan
`docs/superpowers/plans/2026-11-28-parcours-et-impressions.md` : bandeau « Prochaine étape », aperçu PDF en Blob) travaille
sur les mêmes écrans et sur le moteur d'impression. Décision du propriétaire (28/11) : Codex termine ; ensuite les écrans
restent à Codex et le moteur PDF ainsi que les modèles d'impression à cette session, qui reprend la recette complète.

## Livré et vérifié

| Sujet | Où | Preuve |
|---|---|---|
| Responsive : 13 pages, tous les onglets, 320 / 390 / 768 / 1440 px, 7 dialogues de saisie | `tests/e2e/ventes-clients-responsive.spec.ts` | 66 / 66 |
| Onglet « Relances clients » qui plantait sur une réponse non tabulaire ; statuts en français | `ARDunningPanel.tsx` | test unitaire |
| Facture, devis, commande, BL, avoir, retour : identité du client, pas de donnée interne, TVA par taux et récapitulatif, devise de la pièce, contre-valeur dans la devise de la société, montant en lettres avec centimes, filigrane brouillon | `ar-invoice-print.ts`, `sales-doc-print.ts`, `document-pdf.ts` | `tests/e2e/ventes-impressions.spec.ts` 8 / 8 + PDF relus dans `output/ventes-impressions/` |
| Facture archivée (serveur) : formats selon la langue, récapitulatif TVA, contre-valeur, montant en lettres | V156 + jumelle | `DocumentsArchivesIT`, `LanguesEtFormatsIT`, sur site 107 / 109 (Gotenberg réel) |
| Mentions et cadres de signature paramétrables par société (rien d'imposé) ; intérêts de retard imprimés s'ils sont paramétrés | V158 + jumelle, Paramètres des ventes et des comptes clients | `VentesClientsParametrablesIT.mentionsImpression`, spec d'impression |
| Devise de la société lue (`useBaseCurrency`), plus de XOF figé dans les impressions | modèles d'impression, avoir | test « société en XAF » |
| Libellés anglais traduits : onglets des ventes, fiche client, contrôle et paramètres AR | écrans du module | parcours adaptés |

Références suivies : CGI Burkina Faso art. 562 / 564 (identité du vendeur et du client, taux et montant de la TVA),
pratique OHADA du montant arrêté en lettres, SAP / Sage (document de livraison non valorisé, mentions par type de pièce).

## À reprendre quand Codex aura terminé

1. Réaligner le moteur sur le découpage de Codex (`document-pdf-render.ts`) : `documentXlsxBytes` appelle `ou`, qui a quitté
   `document-pdf.ts` (« ou is not defined », exports Excel des pièces cassés au 28/11 05:07).
2. Adapter les tests au bandeau « Prochaine étape » (« Enregistrer un encaissement » remplace « Enregistrer paiement ») :
   `tests/e2e/sur-site/10-clients-sur-site.spec.ts`, parcours 40 et 102.
3. Rejouer : unitaires, specs responsive et impressions, Java (`SchemaMigrationIT`, `VentesClientsParametrablesIT`,
   `DocumentsArchivesIT`, `LanguesEtFormatsIT`), sur site (00 / 01 / 10 / 107 / 108 / 109, parcours 25 / 40 / 60), contre
   un build figé (`vite build --mode cloud --outDir .tmp_ventes/dist` + `vite preview --port 8083`) car le serveur de
   développement recharge les fichiers modifiés par les autres sessions.
4. Nuage : V156, V157 (Grand livre) et V158 ne sont pas déployées (nuage en V155). Le parcours 25 « paramètres des ventes »
   y échoue tant que V158 manque. Déploiement sur décision du propriétaire.
5. Le rendu sur site de la facture archivée demande l'API reliée au réseau fermé `qerp-pdf` (`infra/pdf/compose.api.yml`) ;
   le relais temporaire utilisé pour 107 / 109 a été supprimé.

## Reprise du 3 décembre 2026 — module stabilisé

Après la fin du travail de Codex (bandeau « Prochaine étape », aperçu PDF, dialogue de livraison), recette complète rejouée :

| Vérification | Résultat |
|---|---|
| Unitaires (toute l'application) | 172 fichiers, 938 tests |
| e2e simulés ventes (responsive 13 pages × 4 largeurs, dialogues, impressions) | 76 / 76 |
| Java : ventes, avoirs, acomptes et lettrage, retours, numérotation, devises, archives, langues, API clients et lignes | 38 / 38 |
| Sur site (connexion, clients, factures archivées 107 / 109 avec Gotenberg réel, langues, fournisseurs, achats) | 8 / 8 |
| Parcours 25, 40, 60, 102 sur site | 8 / 8 |
| Parcours 25, 40, 60, 102 dans le nuage (Supabase V166) | 8 / 8 |

Parcours adaptés aux écrans actuels, sans changement de produit : quantités de livraison en champs décimaux (`deliver-qty-*`),
lien « Ouvrir la facture » sur la livraison facturée, téléchargement pris sur le lien « Télécharger le PDF » de l'aperçu.

**Défaut ouvert (écran de Codex, `DocumentPdfPreview.tsx`)** : sans lecteur PDF intégré (Chrome Android, navigateur
sans interface), le cadre d'aperçu télécharge lui-même le PDF dès l'ouverture, sous un nom anonyme (`<uuid>.pdf`). Le
lien « Télécharger le PDF » reste correctement nommé. Piste : n'afficher le cadre que si le navigateur sait lire un PDF
(`navigator.pdfViewerEnabled`), sinon proposer seulement « Télécharger » et « Ouvrir pour imprimer ».
