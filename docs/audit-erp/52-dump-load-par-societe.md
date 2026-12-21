# 52 — Dump / Load par société (audit avant le lot)

20 décembre 2026. Schéma observé : `qerp-main`, V410 (copie conforme de `main` 19dad1f).

## 1. Ce que font les références

- **Sage 300 (Database Dump / Load)** : une société = une base. Le *Dump* exporte toute la base
  société dans un format indépendant du moteur ; le *Load* la recharge dans une base société **vide**,
  créée au préalable, avec **les mêmes versions** des applications. On s'en sert pour changer de
  moteur, archiver une société, ou fournir une copie au support.
- **SAP** : copie de mandant (client copy / client export-import) : profil de données (paramétrage,
  données de base, mouvements), système cible à la même version, mandant cible vide.
- Règle commune : **même version, cible vide, aucune fusion** avec des données existantes.

## 2. Ce que contient une société dans QUOREICH (V410)

| Catégorie | Nombre | Comment l'extraire |
|---|---|---|
| Tables avec `tenant_id` | 362 | `WHERE tenant_id = :societe` |
| dont `tenant_id` nullable (lignes de référence globales) | 6 : `budget_lines`, `customs_tariffs`, `depreciation_entries`, `exchange_rates`, `import_profiles`, `profiles` | lignes de la société seulement ; les lignes globales viennent du schéma |
| Tables de lignes sans `tenant_id` | 14 : `po_lines`, `journal_lines`, `so_lines`, `gr_lines`… | par la pièce parente (même liste que `install_tenant_isolation_triggers`) |
| Référentiel global | 31 : référentiels comptables, catalogue des droits, rôles système, `tenants`, `flyway_schema_history`… | jamais exporté : fourni par les migrations de la cible |
| Utilisateurs | 20 clés étrangères vers `auth.users` (17 tables) | `auth.users`, `qerp_identity.accounts` (empreinte bcrypt), `profiles` des membres |
| Fichiers hors base | `document_attachments.storage_path`, `issued_documents.storage_path`, `expense_lines.receipt_path` | copie des fichiers sous `<tenant>/…` (dossier `qerp.files.dir` sur site, buckets `documents` / `expense-receipts` au nuage) |

Taille de la base vide : 60 Mo.

## 3. Points durs

1. **Piste d'audit chaînée (V120).** `gl_audit_hash` inclut `seq`, numéro **global** (identity
   partagée par toutes les sociétés). Renuméroter `seq` au chargement casse la chaîne SHA-256
   (`gl_audit_chain_breaks` la signalerait). Douze tables d'historique ont une séquence globale
   (`gl_audit_logs`, `erp_authorization_audit` — `seq` unique —, `eam_events` — `seq` clé
   primaire —, `supplier_change_log`, `gl_account_history`, `hr_leave_ledger`…).
   Conséquence : on ne peut charger une société **qu'en gardant ses numéros**, donc dans une base
   où ils sont libres.
2. **573 déclencheurs.** Le chargement doit les neutraliser (`session_replication_role = replica`),
   sinon il recomptabilise, renumérote et refuse les pièces closes. Possible sur site (propriétaire)
   et au nuage (déjà fait le 13/11/2026 pour la reprise Lovable).
3. **Séquences** : après chargement, `setval` au maximum de chaque séquence (17 dans `public`).
4. **Utilisateurs** : un compte de la cible avec la même adresse mais un autre identifiant est un
   conflit ; même identifiant = même personne, réutilisé.
5. **Version** : le dump porte la version Flyway ; le chargement refuse toute autre version.

## 4. Ce qui est livré (21/12/2026)

- `scripts/sauvegarde/plan-societe.sql` : tables, lignes et colonnes d'une société, **lues dans le
  catalogue** par les deux scripts. Une table qu'aucune règle ne rattache à une société arrête le
  script : une migration qui en ajoute une doit la rattacher (clé étrangère obligatoire vers une
  table de la société) ou la déclarer globale.
- **Dump** `dump-societe.sh` : lecture seule, une photo `REPEATABLE READ`. Refuse une société en
  anomalie. Archive = données, structure, nombre de lignes et empreinte de contenu par table,
  numéros de séquence, utilisateurs cités, fichiers joints (sur site, avec `API`), SHA-256. Source :
  sur site ou nuage (le registre du nuage est traduit en numéro Flyway).
- **Load** `charger-societe.sh` : simulation par défaut. Refuse une archive altérée, une autre
  version, une autre structure, un numéro ou un identifiant pris par une autre société, un membre
  d'une autre société. **Remplace** la société si elle existe (D1), sans toucher aux autres.
  Déclencheurs neutralisés ; avant d'enregistrer, il compare chaque table à l'archive et vérifie
  toutes les clés étrangères, l'équilibre des écritures et la piste d'audit. L'enregistrement exige
  le nom exact de la société et une sauvegarde complète préalable (automatique).
- **Profils d'import communs** : leur identifiant est tiré au sort dans chaque base ; le Load les
  retrouve par leur code. Toute autre référence sans cible refuse le chargement.
- **Essais du 21/12/2026** : société de test sur site (382 tables, 2 468 lignes) chargée, altérée
  puis rechargée, empreinte identique et société voisine intacte ; société de test du nuage (V412,
  25 976 lignes) chargée sur site : 0 rupture de la piste d'audit, les 7 contrôles d'intégrité de
  l'application réussis. Refus vérifiés : archive altérée, autre version, mauvais nom, membre d'une
  autre société, numéro d'audit pris, table non classée.
- **Archive forgée** (relecture du 21/12/2026) : le nom de l'archive ne prouve rien, c'est la
  société présente dans la cible qui doit porter ce nom ; `SOCIETE` impose en plus l'identifiant
  attendu. Une ligne d'une autre société glissée dans l'archive passait inaperçue (elle échappait
  au constat) : le total de chaque table est maintenant vérifié. Les deux archives sont refusées.
- **Sans Docker** (`acces.sh`) : `SITE_DB_URL` et `FICHIERS` remplacent `CONTENEUR`, `BASE` et
  `API`, pour un futur service de sauvegarde qui n'aura jamais le socket Docker. Cycle complet
  essayé dans un conteneur PostgreSQL ordinaire, 7 fichiers joints rendus à l'identique.
- **Limites** : cible sur site seulement ; les fichiers du nuage (buckets) ne sont pas dans
  l'archive, le script le signale avec leur nombre ; pas d'anonymisation.

## 5. Vérification Sage 300 (20/12/2026)

- **Version** : le Load exige un dump de la même version et du même *product update* ; sinon refus
  (« dataset created by unknown version of DBDUMP », « company uses a later version than its system
  database »).
- **Cible** : le Load **remplace** la base société choisie (tables supprimées puis rechargées, après
  avertissement) ; il ne fusionne jamais. Une base société est appariée à une base système.
- **Utilisateurs** : les identifiants de connexion vivent hors de la base société (dossier SITE, base
  système) ; les groupes de sécurité sont dans la base système, répliqués dans la société. Après une
  restauration sur un autre serveur, les utilisateurs sont **recréés à la main** puis les
  autorisations réimportées (plainte récurrente des utilisateurs, outils tiers pour migrer les comptes).
- **Accès** : écrans Database Dump / Database Load dans les *Administrative Services*, plus les
  programmes DBDump / DBLoad lançables hors de Sage 300 ; dans les deux cas une autorisation de
  sécurité dédiée.

Sources : communityhub.sage.com (fils « dataset created by unknown version of DBDUMP », « Company
Database version different than system database version », « Backing up User IDs and Security
Authorizations », « restore security settings »), tek-tips « user authorisations after dump and
load », greytrix « Database utilities with non admin user outside Sage 300 V2016 », guide
d'installation Sage 300 2024.

## 6. Décisions du propriétaire (20/12/2026)

- **D1** : comme Sage 300, le Load exige la même version et **remplace** les données de la société ;
  jamais de fusion dans une base peuplée aux mêmes numéros.
- **D2** : rôles et affectations suivent la société. Les comptes de connexion (empreintes) sont dans
  un fichier **séparé**, écrit et chargé seulement sur demande (`COMPTES`).
- **D3** : scripts d'abord ; l'écran Administration → Sauvegardes, avec un droit dédié, ensuite.

## 7. Écran et service (V413, 21/12/2026)

L'application **ne sauvegarde rien elle-même** : elle dépose une demande, un service séparé l'exécute.
Donner à l'API l'accès propriétaire à la base ou le socket Docker supprimerait l'isolation des sociétés.

| Partie | Rôle |
|---|---|
| Administration → Sauvegardes (`/admin/backups`) | demande, approbation, archives et résultats de la société |
| Droits `backups.run`, `backups.load` | administrateur par défaut, attribuables à un rôle sur mesure |
| Journal `qerp_jobs.backup_*` | fermé aux rôles applicatifs ; lu et écrit par cinq fonctions (refus `QG061`) |
| `scripts/sauvegarde/service.sh` | exécute la file, enregistre l'archive et son empreinte, écrit le résultat |

Règles, toutes imposées par la base ou le service :

- une seule demande en cours par société, motif obligatoire ;
- un rechargement demande le nom exact de la société et l'approbation d'une **autre personne** ;
- une archive modifiée depuis sa création est refusée ; une société ne voit que ses archives ;
- avant un rechargement, le service simule, puis sauvegarde la base entière ;
- le journal n'est pas dans les données de la société : un rechargement ne l'efface pas ;
- un service arrêté en pleine exécution ne rejoue rien : la demande passe en échec, une personne vérifie.

Limite : les utilisateurs ne sont pas déconnectés pendant un rechargement. L'écran demande de les prévenir.
Dans le nuage, il n'y a pas de service : l'écran l'indique et les boutons restent bloqués.
