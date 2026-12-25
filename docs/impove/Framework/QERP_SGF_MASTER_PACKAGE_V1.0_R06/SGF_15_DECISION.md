# D-SGF-015 — Extensibility, Versioning & Evolution Governance

QUOREICH GROUP SARL — Intelligence Beyond Boundaries

Option C — Federated Versioning, Controlled Extensibility & Evolution Governance. Approuvée le 09 décembre 2026, observations : Aucune. Transcription manuelle des tableaux originaux; revue indépendante en attente. Addendum QBMG conservé séparément.

## Conditions originales

| ID | Texte original |
|---|---|
| SGF-15-C001 | Établir le cadre QEEG. |
| SGF-15-C002 | Intégrer QEEG au Governance Engine. |
| SGF-15-C003 | Préserver l'autorité MASTER. |
| SGF-15-C004 | Réutiliser les politiques SGF-04. |
| SGF-15-C005 | Réutiliser les cycles de vie SGF-05. |
| SGF-15-C006 | Réutiliser le métamodèle SGF-06. |
| SGF-15-C007 | Réutiliser les registres QDMR. |
| SGF-15-C008 | Réutiliser le registre QERC. |
| SGF-15-C009 | Externaliser les politiques d'évolution. |
| SGF-15-C010 | Interdire les mécanismes de gouvernance concurrents. |
| SGF-15-C011 | Identifier les ressources versionnables. |
| SGF-15-C012 | Distinguer identité et version. |
| SGF-15-C013 | Permettre le versionnement indépendant. |
| SGF-15-C014 | Versionner les modules. |
| SGF-15-C015 | Versionner les capacités. |
| SGF-15-C016 | Versionner les contrats. |
| SGF-15-C017 | Versionner les schémas documentaires. |
| SGF-15-C018 | Versionner les extensions. |
| SGF-15-C019 | Préserver les versions historiques. |
| SGF-15-C020 | Interdire les renumérotations historiques injustifiées. |
| SGF-15-C021 | Définir les conventions MAJOR. |
| SGF-15-C022 | Définir les conventions MINOR. |
| SGF-15-C023 | Définir les conventions PATCH. |
| SGF-15-C024 | Définir les versions préliminaires. |
| SGF-15-C025 | Définir les métadonnées de build. |
| SGF-15-C026 | Documenter les contrats publics concernés. |
| SGF-15-C027 | Identifier les exceptions de versionnement. |
| SGF-15-C028 | Préserver les conventions historiques applicables. |
| SGF-15-C029 | Vérifier la cohérence entre changements et versions. |
| SGF-15-C030 | Interdire l'assimilation automatique de version et maturité. |
| SGF-15-C031 | Classifier chaque changement. |
| SGF-15-C032 | Identifier les corrections. |
| SGF-15-C033 | Identifier les améliorations. |
| SGF-15-C034 | Identifier les extensions. |
| SGF-15-C035 | Identifier les changements réglementaires. |
| SGF-15-C036 | Identifier les changements de sécurité. |
| SGF-15-C037 | Identifier les migrations. |
| SGF-15-C038 | Identifier les modifications architecturales. |
| SGF-15-C039 | Appliquer la classification des risques SGF-04. |
| SGF-15-C040 | Soumettre les classifications ambiguës à arbitrage. |
| SGF-15-C041 | Évaluer la compatibilité syntaxique. |
| SGF-15-C042 | Évaluer la compatibilité sémantique. |
| SGF-15-C043 | Évaluer la compatibilité comportementale. |
| SGF-15-C044 | Évaluer la compatibilité des données. |
| SGF-15-C045 | Évaluer la compatibilité de sécurité. |
| SGF-15-C046 | Évaluer la compatibilité opérationnelle. |
| SGF-15-C047 | Évaluer la compatibilité réglementaire. |
| SGF-15-C048 | Identifier les consommateurs affectés. |
| SGF-15-C049 | Documenter les preuves de compatibilité. |
| SGF-15-C050 | Interdire les déclarations de compatibilité sans preuve suffisante. |
| SGF-15-C051 | Identifier les ruptures contractuelles. |
| SGF-15-C052 | Identifier les ruptures fonctionnelles. |
| SGF-15-C053 | Identifier les ruptures de données. |
| SGF-15-C054 | Identifier les ruptures opérationnelles. |
| SGF-15-C055 | Justifier chaque rupture. |
| SGF-15-C056 | Identifier les alternatives compatibles. |
| SGF-15-C057 | Évaluer les impacts directs et indirects. |
| SGF-15-C058 | Préparer les stratégies de transition. |
| SGF-15-C059 | Soumettre les ruptures aux autorités compétentes. |
| SGF-15-C060 | Interdire les ruptures non autorisées. |
| SGF-15-C061 | Référencer les frontières approuvées du Core. |
| SGF-15-C062 | Identifier les modifications du Core. |
| SGF-15-C063 | Évaluer les impacts systémiques. |
| SGF-15-C064 | Privilégier les extensions compatibles. |
| SGF-15-C065 | Préserver les mécanismes fondamentaux. |
| SGF-15-C066 | Préserver les contrats critiques. |
| SGF-15-C067 | Préserver l'isolation multisociété. |
| SGF-15-C068 | Prévoir les tests de non-régression. |
| SGF-15-C069 | Exiger les autorisations renforcées applicables. |
| SGF-15-C070 | Interdire les modifications injustifiées du Protected Core. |
| SGF-15-C071 | Définir les points d'extension autorisés. |
| SGF-15-C072 | Identifier les propriétaires des extensions. |
| SGF-15-C073 | Définir leurs contrats. |
| SGF-15-C074 | Définir leurs dépendances. |
| SGF-15-C075 | Définir leurs permissions. |
| SGF-15-C076 | Définir leurs restrictions. |
| SGF-15-C077 | Définir leur compatibilité. |
| SGF-15-C078 | Définir leurs mécanismes de qualification. |
| SGF-15-C079 | Préserver les invariants du domaine étendu. |
| SGF-15-C080 | Interdire les extensions contournant les contrôles fondamentaux. |
| SGF-15-C081 | Définir les Sector Packages. |
| SGF-15-C082 | Identifier leurs périmètres métier. |
| SGF-15-C083 | Réutiliser les modules existants. |
| SGF-15-C084 | Réutiliser les capacités QERC. |
| SGF-15-C085 | Identifier les règles spécialisées. |
| SGF-15-C086 | Identifier les configurations sectorielles. |
| SGF-15-C087 | Préserver les contrats communs. |
| SGF-15-C088 | Prévoir les tests sectoriels. |
| SGF-15-C089 | Qualifier les extensions avant commercialisation. |
| SGF-15-C090 | Interdire les forks sectoriels injustifiés. |
| SGF-15-C091 | Définir les Country Packages. |
| SGF-15-C092 | Identifier les juridictions applicables. |
| SGF-15-C093 | Identifier les obligations réglementaires. |
| SGF-15-C094 | Versionner les règles nationales. |
| SGF-15-C095 | Définir les dates d'effet. |
| SGF-15-C096 | Préserver les règles historiques. |
| SGF-15-C097 | Référencer les sources réglementaires. |
| SGF-15-C098 | Prévoir les tests par juridiction. |
| SGF-15-C099 | Préserver les configurations multisociétés. |
| SGF-15-C100 | Interdire les déclarations de conformité non vérifiées. |
| SGF-15-C101 | Versionner les règles métier évolutives. |
| SGF-15-C102 | Identifier leurs décisions sources. |
| SGF-15-C103 | Identifier leurs dates d'effet. |
| SGF-15-C104 | Préserver les règles antérieures. |
| SGF-15-C105 | Préserver les paramètres historiques nécessaires. |
| SGF-15-C106 | Préserver la traçabilité des calculs. |
| SGF-15-C107 | Identifier les transactions affectées. |
| SGF-15-C108 | Encadrer les corrections rétroactives. |
| SGF-15-C109 | Tester les transitions entre règles. |
| SGF-15-C110 | Interdire les recalculs historiques non autorisés. |
| SGF-15-C111 | Versionner les schémas documentaires. |
| SGF-15-C112 | Identifier les ressources affectées. |
| SGF-15-C113 | Préserver les identifiants historiques. |
| SGF-15-C114 | Préserver les décisions originales. |
| SGF-15-C115 | Préserver les conditions approuvées. |
| SGF-15-C116 | Préserver les réserves originales. |
| SGF-15-C117 | Documenter les correspondances de migration. |
| SGF-15-C118 | Vérifier les références après migration. |
| SGF-15-C119 | Préserver les preuves d'intégrité. |
| SGF-15-C120 | Interdire les pertes documentaires silencieuses. |
| SGF-15-C121 | Identifier les composants techniques affectés. |
| SGF-15-C122 | Identifier les dépendances de versions. |
| SGF-15-C123 | Définir les prérequis techniques. |
| SGF-15-C124 | Préparer les environnements de test. |
| SGF-15-C125 | Prévoir les transitions compatibles. |
| SGF-15-C126 | Évaluer les interruptions de service. |
| SGF-15-C127 | Préparer les stratégies de récupération. |
| SGF-15-C128 | Vérifier les performances après migration. |
| SGF-15-C129 | Documenter les résultats. |
| SGF-15-C130 | Interdire les migrations techniques non autorisées. |
| SGF-15-C131 | Identifier les données concernées. |
| SGF-15-C132 | Identifier les propriétaires des données. |
| SGF-15-C133 | Définir les transformations. |
| SGF-15-C134 | Préserver les identités métier. |
| SGF-15-C135 | Préserver l'intégrité référentielle. |
| SGF-15-C136 | Préserver les données historiques. |
| SGF-15-C137 | Préserver l'isolation multisociété. |
| SGF-15-C138 | Prévoir la réconciliation. |
| SGF-15-C139 | Prévoir les sauvegardes et stratégies de récupération. |
| SGF-15-C140 | Interdire les transformations destructives non maîtrisées. |
| SGF-15-C141 | Préserver l'historique des migrations appliquées. |
| SGF-15-C142 | Vérifier l'intégrité des migrations. |
| SGF-15-C143 | Préférer les migrations correctives nouvelles. |
| SGF-15-C144 | Identifier les changements de schéma incompatibles. |
| SGF-15-C145 | Évaluer les verrouillages. |
| SGF-15-C146 | Évaluer les volumes de données. |
| SGF-15-C147 | Vérifier les contraintes d'intégrité. |
| SGF-15-C148 | Vérifier les fonctions et politiques RLS affectées. |
| SGF-15-C149 | Tester les migrations dans un environnement représentatif. |
| SGF-15-C150 | Interdire les modifications directes non autorisées des bases clientes. |
| SGF-15-C151 | Identifier les besoins de coexistence. |
| SGF-15-C152 | Définir les versions supportées simultanément. |
| SGF-15-C153 | Définir les consommateurs concernés. |
| SGF-15-C154 | Définir les adaptateurs nécessaires. |
| SGF-15-C155 | Préserver les invariants métier. |
| SGF-15-C156 | Prévenir les divergences de données. |
| SGF-15-C157 | Prévoir les tests croisés. |
| SGF-15-C158 | Définir les critères de fin de coexistence. |
| SGF-15-C159 | Documenter les restrictions temporaires. |
| SGF-15-C160 | Interdire les coexistences non gouvernées. |
| SGF-15-C161 | Identifier les ressources à déprécier. |
| SGF-15-C162 | Justifier la dépréciation. |
| SGF-15-C163 | Identifier les consommateurs. |
| SGF-15-C164 | Identifier les alternatives. |
| SGF-15-C165 | Définir les restrictions de nouveaux usages. |
| SGF-15-C166 | Définir les conditions de support. |
| SGF-15-C167 | Préparer les migrations. |
| SGF-15-C168 | Communiquer les changements applicables. |
| SGF-15-C169 | Suivre les consommateurs restant à migrer. |
| SGF-15-C170 | Interdire les dépréciations silencieuses. |
| SGF-15-C171 | Définir les critères de retrait. |
| SGF-15-C172 | Vérifier les dépendances restantes. |
| SGF-15-C173 | Vérifier les migrations nécessaires. |
| SGF-15-C174 | Vérifier les obligations contractuelles. |
| SGF-15-C175 | Préserver les données historiques applicables. |
| SGF-15-C176 | Préserver les contrats historiques. |
| SGF-15-C177 | Préserver les décisions sources. |
| SGF-15-C178 | Archiver les ressources nécessaires. |
| SGF-15-C179 | Soumettre les retraits à autorisation. |
| SGF-15-C180 | Interdire les retraits prématurés non maîtrisés. |
| SGF-15-C181 | Identifier chaque release QERP. |
| SGF-15-C182 | Référencer les versions exactes des modules. |
| SGF-15-C183 | Référencer les versions des capacités. |
| SGF-15-C184 | Référencer les versions des contrats. |
| SGF-15-C185 | Référencer les extensions incluses. |
| SGF-15-C186 | Vérifier la compatibilité de la composition. |
| SGF-15-C187 | Préserver les preuves de qualification. |
| SGF-15-C188 | Préserver l'intégrité des artefacts. |
| SGF-15-C189 | Permettre la reproduction des compositions historiques. |
| SGF-15-C190 | Interdire les releases composées de versions non qualifiées. |
| SGF-15-C191 | Définir les canaux de release. |
| SGF-15-C192 | Définir les politiques de support. |
| SGF-15-C193 | Identifier les versions installées. |
| SGF-15-C194 | Identifier les configurations applicables. |
| SGF-15-C195 | Définir les chemins de mise à niveau. |
| SGF-15-C196 | Identifier les prérequis clients. |
| SGF-15-C197 | Préserver les configurations autorisées. |
| SGF-15-C198 | Identifier les versions en fin de support. |
| SGF-15-C199 | Préserver les engagements contractuels applicables. |
| SGF-15-C200 | Interdire les mises à niveau forcées non autorisées. |
| SGF-15-C201 | Identifier les Feature Flags. |
| SGF-15-C202 | Définir leur finalité. |
| SGF-15-C203 | Identifier leurs propriétaires. |
| SGF-15-C204 | Définir leurs valeurs par défaut. |
| SGF-15-C205 | Définir leurs périmètres d'activation. |
| SGF-15-C206 | Journaliser les changements applicables. |
| SGF-15-C207 | Tester les états activés et désactivés. |
| SGF-15-C208 | Définir les critères de retrait des flags temporaires. |
| SGF-15-C209 | Préserver les contrôles de sécurité indépendants. |
| SGF-15-C210 | Interdire le contournement des Gates par Feature Flag. |
| SGF-15-C211 | Préserver les décisions originales. |
| SGF-15-C212 | Préserver les preuves d'approbation. |
| SGF-15-C213 | Enregistrer les demandes de modification. |
| SGF-15-C214 | Identifier les conditions affectées. |
| SGF-15-C215 | Préserver les conditions non affectées. |
| SGF-15-C216 | Identifier les relations entre décisions. |
| SGF-15-C217 | Documenter les justifications. |
| SGF-15-C218 | Soumettre les nouvelles décisions à validation humaine. |
| SGF-15-C219 | Préserver la chronologie des arbitrages. |
| SGF-15-C220 | Interdire la réécriture silencieuse des décisions historiques. |
| SGF-15-C221 | Identifier les autorisations affectées par un changement. |
| SGF-15-C222 | Vérifier les périmètres autorisés. |
| SGF-15-C223 | Vérifier les baselines concernées. |
| SGF-15-C224 | Vérifier les restrictions applicables. |
| SGF-15-C225 | Réévaluer les autorisations lorsque nécessaire. |
| SGF-15-C226 | Préserver les suspensions et révocations. |
| SGF-15-C227 | Appliquer les contrôles de changement SGF-04. |
| SGF-15-C228 | Distinguer Gate B et autorisation de release. |
| SGF-15-C229 | Bloquer les opérations sans autorisation applicable. |
| SGF-15-C230 | Interdire le transfert automatique des Gates entre baselines. |
| SGF-15-C231 | Versionner le Governance Engine. |
| SGF-15-C232 | Versionner les interfaces CLI. |
| SGF-15-C233 | Versionner les politiques exécutables. |
| SGF-15-C234 | Versionner les schémas. |
| SGF-15-C235 | Versionner les templates. |
| SGF-15-C236 | Préserver les registres existants. |
| SGF-15-C237 | Tester les migrations du framework. |
| SGF-15-C238 | Tester les contrôles historiques. |
| SGF-15-C239 | Exiger une validation indépendante des changements de gouvernance. |
| SGF-15-C240 | Interdire l'auto-approbation des modifications du moteur. |
| SGF-15-C241 | Versionner les profils d'agents. |
| SGF-15-C242 | Versionner les compétences réutilisables. |
| SGF-15-C243 | Versionner les adaptateurs fournisseurs. |
| SGF-15-C244 | Préserver les instructions canoniques. |
| SGF-15-C245 | Préserver les permissions applicables. |
| SGF-15-C246 | Vérifier la compatibilité Claude Code. |
| SGF-15-C247 | Vérifier la compatibilité Codex. |
| SGF-15-C248 | Tester les reprises de sessions. |
| SGF-15-C249 | Préserver les preuves historiques des agents. |
| SGF-15-C250 | Interdire l'affaiblissement des contrôles par un nouvel adaptateur. |
| SGF-15-C251 | Automatiser les vérifications de versions applicables. |
| SGF-15-C252 | Automatiser la détection des incompatibilités détectables. |
| SGF-15-C253 | Générer les matrices de compatibilité. |
| SGF-15-C254 | Générer les rapports d'impact. |
| SGF-15-C255 | Tester les évolutions compatibles. |
| SGF-15-C256 | Tester les Breaking Changes. |
| SGF-15-C257 | Tester les migrations et réconciliations. |
| SGF-15-C258 | Tester les tentatives de contournement des Gates. |
| SGF-15-C259 | Soumettre QEEG à une vérification indépendante. |
| SGF-15-C260 | Interdire toute déclaration de conformité sans preuves suffisantes. |

## Réserves originales

| ID | Texte original |
|---|---|
| SGF-15-RT001 | Les conventions historiques de versionnement QERP doivent être inventoriées. |
| SGF-15-RT002 | Les niveaux de versionnement doivent être réconciliés avec SGF-06. |
| SGF-15-RT003 | Les contrats publics réellement exposés doivent être identifiés. |
| SGF-15-RT004 | Les exceptions au versionnement sémantique doivent être documentées. |
| SGF-15-RT005 | Les critères de compatibilité doivent être calibrés. |
| SGF-15-RT006 | Les mécanismes de comparaison des contrats restent à qualifier. |
| SGF-15-RT007 | Les frontières exactes du Protected Core doivent être confirmées. |
| SGF-15-RT008 | Les points d'extension réellement disponibles doivent être inventoriés. |
| SGF-15-RT009 | Les mécanismes techniques d'extension restent à sélectionner. |
| SGF-15-RT010 | Les Sector Packages doivent être réconciliés avec la stratégie commerciale. |
| SGF-15-RT011 | Les Country Packages doivent être réconciliés avec les programmes réglementaires. |
| SGF-15-RT012 | Les obligations nationales doivent être vérifiées auprès de sources compétentes. |
| SGF-15-RT013 | Les mécanismes de versionnement des règles métier doivent être qualifiés. |
| SGF-15-RT014 | Les règles historiques Finance et Paie doivent être préservées et vérifiées. |
| SGF-15-RT015 | Les contrats Production, EAM et Downtime doivent être réconciliés intégralement. |
| SGF-15-RT016 | Les migrations documentaires historiques doivent être inventoriées. |
| SGF-15-RT017 | Les migrations Flyway existantes doivent être vérifiées dans un audit autorisé. |
| SGF-15-RT018 | Les contraintes PostgreSQL réelles doivent être confirmées. |
| SGF-15-RT019 | Les stratégies de coexistence doivent être testées. |
| SGF-15-RT020 | Les mécanismes de sauvegarde et restauration doivent être qualifiés. |
| SGF-15-RT021 | Les stratégies de récupération des migrations irréversibles restent à formaliser. |
| SGF-15-RT022 | Les durées de dépréciation restent à arbitrer. |
| SGF-15-RT023 | Les durées de support et politiques LTS restent à arbitrer. |
| SGF-15-RT024 | Les engagements contractuels clients doivent être pris en compte. |
| SGF-15-RT025 | Les mécanismes de composition des releases restent à qualifier. |
| SGF-15-RT026 | Les Feature Flags existants doivent être inventoriés. |
| SGF-15-RT027 | Les relations entre décisions doivent être harmonisées avec SGF-06. |
| SGF-15-RT028 | Les règles de réévaluation des Gates doivent être réconciliées avec MASTER. |
| SGF-15-RT029 | Les mécanismes de migration du Governance Engine restent à développer. |
| SGF-15-RT030 | Les schémas définitifs doivent être consolidés dans SGF-16. |
| SGF-15-RT031 | Les commandes CLI proposées restent à implémenter et tester. |
| SGF-15-RT032 | Les évolutions des adaptateurs Claude Code et Codex restent à qualifier. |
| SGF-15-RT033 | Les performances des contrôles de compatibilité restent à mesurer. |
| SGF-15-RT034 | QEEG doit être testé sur des évolutions compatibles, incompatibles et des migrations représentatives. |
| SGF-15-RT035 | La validation de D-SGF-015 n'autorise ni EXEC-000, ni EXEC-001, ni ouverture des Gates. |

