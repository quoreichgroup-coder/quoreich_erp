# Session Production · 16 décembre 2026

## VS-03 - correction des messages et demande previsionnelle seule

- V299 normalise les messages francais des erreurs historiques tout en conservant les codes SQLSTATE. La migration est jumelee dans Supabase.
- V300/V301 permettent de simuler et publier un bucket de prevision sans ligne de vente selectionnee. V305 ajoute un parcours prevision seule sans dependance au module Sales; V306/V307 corrigent le dispatch des actions du wrapper SQL.
- Le calcul et la publication sans ventes retournent zero en commandes et toute la prevision comme demande; ils fonctionnent sans Sales. Le rapprochement de commandes conserve son controle Sales.

## VS-03 - instantanes MPS groupes

- V302 cree un instantane MPS atomique par version de prevision, avec ses buckets publies, sa couverture attendue/publiee et ses details consultables. V303/V304 corrigent le chemin historique de publication sans ventes et un identificateur SQL ambigu.
- Le panneau MPS est integre a **Production > Rapports > Programme directeur**. Il regroupe les buckets publies pour une prevision, charge l'historique par pages et ouvre les details a la demande, y compris les sources de chaque bucket. Aucun onglet racine n'a ete ajoute.
- Un hash de contenu rend les relances identiques idempotentes; un verrou par societe serialise les numeros. Une couverture partielle est signalee; la publication d'un bucket supplementaire cree une nouvelle version MPS. Aucun MRP ni ordre n'est lance.
- V308 expose les compteurs de sources dans le detail de chaque bucket MPS; l'UI ouvre ensuite les references et lignes de vente a la demande.
- V296/V297 interdisent la reutilisation d'une ligne de vente entre buckets et serialisent leur numerotation. L'integration Java a aussi confirme le tenant scope et le detail des unites.

## Qualification locale finale

- 234 controles PostgreSQL par base jetable (`qerp_pp_test`, `qerp_pp_qualification`) sur le conteneur local 55438; toutes les ecritures des scenarios SQL sont annulees.
- 11 scenarios de concurrence et 32 scenarios HTTP Java passent sur la base de qualification.
- 199 paires de migrations jusqu'a V308; TypeScript, ESLint cible et i18n coherents.
- L'apercu est disponible sur `http://localhost:8088/production/reporting?tab=demand-plans`; API locale `http://127.0.0.1:8098`. Qualification 8099 arretee apres les appels HTTP.
- Gate B non accordee : aucun deploiement cloud, MRP industriel ni ordre operationnel n'est revendique.

## Recette du MPS local

1. Ouvrir `http://localhost:8088/production/reporting?tab=forecast-preview` et se connecter avec `preparateur@pp.test` / `DemoPP2026!` (compte de la base jetable seulement).
2. Ouvrir la prevision de demonstration. Sans cocher de ligne de commande, lancer la simulation : PP-A, le 1er mars 2027, reste a 100 unites; les ventes selectionnees sont a zero et le residuel a 100.
3. Enregistrer le bucket. Ouvrir `http://localhost:8088/production/reporting?tab=demand-plans`, choisir cette prevision et creer l'instantane MPS. Couverture attendue : 1/1. Ouvrir le detail du MPS pour consulter le bucket, sa date, son site, son produit et son unite.
4. Relancer la creation avec le meme contenu : le serveur retourne le meme instantane. Aucun ordre n'est cree.

## Limite de compilation locale

Le controle final `npm run build` est bloque avant Vite par le cache natif SWC. Le binaire Windows manquant a ete restaure localement depuis le cache npm, sans changer `package.json` ni le lockfile. SWC refuse ensuite les emplacements de cache disponibles : son dossier de profil a un proprietaire different et les ancetres accessibles du cache temporaire autorisent un autre SID a le remplacer; les emplacements de repli sont interdits par le poste. `tsc --noEmit` et ESLint cible passent. Les permissions des dossiers parents n'ont pas ete modifiees.
