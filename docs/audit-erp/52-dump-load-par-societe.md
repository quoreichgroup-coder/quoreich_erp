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

## 4. Proposition

- **Dump** `scripts/sauvegarde/dump-societe.sh` : contrôle d'intégrité de la société (piste
  d'audit comprise), export des 362 + 14 tables en `COPY` (format PostgreSQL, ordre des clés
  étrangères), utilisateurs membres, fichiers, manifeste (version, nombre de lignes par table,
  SHA-256 de chaque fichier). Lecture seule, une seule transaction `REPEATABLE READ` (photo cohérente).
- **Load** `scripts/sauvegarde/charger-societe.sh` : simulation par défaut ; refuse si la version
  diffère, si la société existe déjà dans la cible, si un `seq` ou un identifiant est déjà pris,
  si une adresse de compte est en conflit. Chargement en une transaction, déclencheurs neutralisés,
  séquences recalées, puis contrôle d'intégrité de la société chargée (piste d'audit, équilibre des
  écritures, nombres de lignes = manifeste). Échec = rien n'est écrit.
- Cas couverts : nuage → sur site (installation neuve) ; restauration d'**une** société dans sa
  propre base après suppression de ses lignes (`supprimer-societe.sql`) sans toucher aux autres ;
  archive d'une société clôturée ; copie pour le support (anonymisation : lot ultérieur).
- Cas refusé : fusionner une société dans une base qui contient déjà d'autres données aux mêmes
  numéros (contraire à la règle « même version, cible vide » et à la piste d'audit).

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

## 6. Décisions à prendre (propriétaire)

- **D1** : le Load se limite-t-il à une base où les numéros sont libres (proposé), ou faut-il un
  mode « copie dans une base peuplée » avec nouvelle société, nouveaux identifiants et piste d'audit
  rescellée (perte de la valeur probante de l'historique) ?
- **D2** : les comptes utilisateurs suivent-ils la société (proposé : oui, avec leur empreinte), ou
  seulement les profils, les personnes se réinscrivant ?
- **D3** : écran dans l'application (Administration → Sauvegardes, droit dédié) ou scripts
  d'exploitation seulement pour ce lot (proposé : scripts d'abord, écran ensuite) ?
