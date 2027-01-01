package com.quoreich.qerp;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.HashSet;
import java.util.Set;
import org.springframework.core.io.ClassPathResource;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

/**
 * PostgreSQL 18.6 jetable partagé par les tests d'intégration.
 *
 * <h2>Un seul conteneur, une base par classe de test</h2>
 * Chaque classe de test travaille dans sa propre base. C'est ce qui permet à
 * {@code SchemaMigrationIT} de vérifier une reconstruction depuis le vide pendant
 * que {@code TenantIsolationIT} travaille sur un schéma déjà peuplé, sans que
 * l'ordre d'exécution des classes change le résultat.
 *
 * <h2>Deux rôles, comme en production</h2>
 * Les migrations tournent sous le rôle d'administration (le « propriétaire »), et
 * l'application se connecte sous {@code qerp_api}, non propriétaire et membre de
 * {@code authenticated}. C'est la seule façon de tester la RLS : si les deux
 * rôles étaient confondus, le propriétaire contournerait les 157 politiques — les
 * tables ne sont pas en {@code FORCE ROW LEVEL SECURITY} — et tous les tests
 * d'isolation passeraient au vert en ne prouvant rien.
 */
public final class PostgresFixture {

  // Jetons de recette d'un conteneur jetable, créé et détruit par la suite de
  // tests, sans réseau entrant hors de la machine locale. Ce ne sont pas des
  // secrets : ils ne donnent accès à aucune donnée réelle, et les remplacer par
  // une variable d'environnement rendrait la suite impossible à lancer sur un
  // poste vierge. Le mot de passe de production, lui, n'existe nulle part dans le
  // dépôt — `application.yml` ne lit que `${QERP_DB_PASSWORD:}`, sans valeur par
  // défaut utilisable.
  public static final String ADMIN_USER = "postgres";
  public static final String ADMIN_PASSWORD = "postgres";
  public static final String API_USER = "qerp_api";
  public static final String API_PASSWORD = "qerp_api_test";

  /** Société et utilisateurs du jeu de recette, figés dans les fixtures. */
  public static final String ALPHA_TENANT = "11111111-1111-1111-1111-111111111111";
  public static final String BETA_TENANT = "22222222-2222-2222-2222-222222222222";
  public static final String ALPHA_USER = "aaaaaaaa-0000-0000-0000-000000000001";
  public static final String BETA_USER = "bbbbbbbb-0000-0000-0000-000000000002";

  private static final boolean EXTERNAL_TEST_FIXTURE =
      "true".equals(System.getenv("QERP_IT_EXTERNAL_TEST_POSTGRES"));
  private static final String FIXTURE_BASE = System.getenv().getOrDefault(
      "QERP_IT_EXTERNAL_POSTGRES_BASE", "jdbc:postgresql://qerp-catalog-pg-20261130:5432/");
  private static final String BOOTSTRAP_URL;
  private static final String RUN_ID = java.util.UUID.randomUUID().toString().substring(0, 8);
  private static final Set<String> LOADED_DATABASES = new HashSet<>();
  private static final String TEMPLATE = "qerp_it_modele";
  private static boolean templateReady;

  static {
    if (EXTERNAL_TEST_FIXTURE) {
      BOOTSTRAP_URL = FIXTURE_BASE + "qerp_bootstrap";
    } else {
      PostgreSQLContainer container =
        new PostgreSQLContainer(DockerImageName.parse("postgres:18.6-alpine"))
            .withDatabaseName("qerp_bootstrap")
            .withUsername(ADMIN_USER)
            .withPassword(ADMIN_PASSWORD)
            // Marge au-delà des 100 connexions par défaut : chaque classe d'IT garde son
            // contexte Spring en cache, donc son pool, jusqu'à la fin du lancement.
            // /dev/shm de 64 Mo par défaut sous Docker : avec une base par classe d'IT, PostgreSQL finit par
            // refuser ses segments de mémoire partagée (SQLSTATE 53100, « No space left on device »).
            .withSharedMemorySize(512L * 1024 * 1024)
            .withCommand("postgres", "-c", "max_connections=200");
      container.start();
      Runtime.getRuntime().addShutdownHook(new Thread(container::stop, "qerp-postgres-stop"));
      BOOTSTRAP_URL = container.getJdbcUrl();
    }
    provisionApiRole();
  }

  private PostgresFixture() {}

  /**
   * Alimente Spring avec une base neuve et les deux rôles.
   *
   * <p>À appeler depuis {@code @DynamicPropertySource} : la méthode s'exécute
   * avant la création du contexte, donc avant que Flyway ne tourne et avant que
   * la source applicative ne prenne sa première connexion.
   */
  public static void configureContext(String databaseName, DynamicPropertyRegistry registry) {
    createDatabaseFromTemplate(databaseName);
    registerContext(databaseName, registry);
  }

  /**
   * Comme {@link #configureContext}, mais sur une base <em>vide</em> : pour les classes qui prouvent la
   * reconstruction du schéma depuis le vide ou une montée de version partielle (cible Flyway).
   */
  public static void configureEmptyContext(String databaseName, DynamicPropertyRegistry registry) {
    createDatabase(databaseName);
    registerContext(databaseName, registry);
  }

  private static void registerContext(String databaseName, DynamicPropertyRegistry registry) {

    // L'application : rôle non privilégié, c'est lui qui subit la RLS.
    registry.add("spring.datasource.url", () -> urlOf(databaseName));
    registry.add("spring.datasource.username", () -> API_USER);
    registry.add("spring.datasource.password", () -> API_PASSWORD);
    // Pool réduit : les tests s'exécutent un par un, et le cache de contextes de Spring
    // garde un pool par classe d'IT. À 10 connexions par pool (défaut de l'application),
    // 13 classes épuisaient les 100 connexions du conteneur : « remaining connection
    // slots are reserved for roles with the SUPERUSER attribute ».
    registry.add("spring.datasource.hikari.maximum-pool-size", () -> 3);
    registry.add("spring.datasource.hikari.minimum-idle", () -> 1);
    // Aucune lecture de site externe pendant les tests (cours BCEAO, V130).
    registry.add("qerp.rates.bceao-enabled", () -> false);
    // Ni calcul préventif automatique pendant les tests (V401) : les tests l'appellent explicitement.
    registry.add("qerp.maintenance.scheduler-enabled", () -> false);
    registry.add("qerp.downtime.alerts-enabled", () -> false);
    registry.add("qerp.purchasing.alerts-enabled", () -> false);
    registry.add("qerp.inventory.alerts-enabled", () -> false);
    registry.add("qerp.purchasing.tracking-enabled", () -> false);
    registry.add("qerp.identity.directory-check-enabled", () -> false);
    // Les migrations : rôle propriétaire, distinct. Spring Boot fabrique pour
    // Flyway une seconde source de données à partir de ces trois propriétés.
    registry.add("spring.flyway.url", () -> urlOf(databaseName));
    registry.add("spring.flyway.user", () -> ADMIN_USER);
    registry.add("spring.flyway.password", () -> ADMIN_PASSWORD);
  }

  public static String urlOf(String databaseName) {
    String base = BOOTSTRAP_URL;
    int query = base.indexOf('?');
    String withoutQuery = query < 0 ? base : base.substring(0, query);
    String url = withoutQuery.substring(0, withoutQuery.lastIndexOf('/') + 1) + fixtureName(databaseName);
    return query < 0 ? url : url + base.substring(query);
  }

  /**
   * Charge le jeu de recette une seule fois par base.
   *
   * <p>Il doit être chargé <em>après</em> les migrations, qui s'exécutent pendant
   * le rafraîchissement du contexte — donc pas depuis {@code @DynamicPropertySource}.
   * Et il doit être chargé sous le rôle propriétaire : les 157 politiques
   * empêcheraient {@code qerp_api} d'insérer des lignes qu'aucun jeton ne lui
   * rattache.
   */
  public static synchronized void loadReferenceDatasetOnce(String databaseName) {
    if (LOADED_DATABASES.add(databaseName)) {
      execute(urlOf(databaseName), readClasspath("fixtures/reference-dataset.sql"));
      // Numérotation automatique (V22) coupée pour les sociétés de recette : les tests
      // désignent leurs factures par numéro. NumerotationFacturesIT la rallume et la teste.
      execute(urlOf(databaseName), "UPDATE ar_general_settings SET auto_numbering = false");
      // Attribution d'un rôle système dans la matrice (V23), comme le fait l'écran : les tests
      // n'ont plus d'autre table où l'écrire depuis que user_roles est supprimée (V32). Schéma à
      // part : SchemaMigrationIT ne compare que public, et rien de l'application ne l'appelle.
      execute(urlOf(databaseName), """
          CREATE SCHEMA IF NOT EXISTS test_support;
          CREATE OR REPLACE FUNCTION test_support.grant_role(_user uuid, _role text, _tenant uuid) RETURNS void
              LANGUAGE sql AS $$
            INSERT INTO public.user_role_assignments (user_id, role_id, tenant_id)
            SELECT _user, r.id, _tenant FROM public.erp_roles r WHERE r.tenant_id = _tenant AND r.code = _role
            ON CONFLICT (user_id, role_id) DO NOTHING
          $$;
          """);
      completeCompanyFixture(databaseName, ALPHA_TENANT, BETA_TENANT);
    }
  }

  /** Existing business fixtures represent companies already configured before their scenario. */
  public static void completeCompanyFixture(String databaseName, String... tenants) {
    for (String tenant : tenants) {
      java.util.UUID.fromString(tenant);
      execute(urlOf(databaseName), "UPDATE public.company_setup SET status='complete',step=4 WHERE tenant_id='" + tenant + "';"
          + "INSERT INTO public.tenant_modules(tenant_id,module_name,status,activated_at)"
          + " SELECT '" + tenant + "',c.key,'active',now() FROM jsonb_each(public.company_module_catalog()) c"
          + " ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active',activated_at=coalesce(tenant_modules.activated_at,now())");
    }
  }

  /** Attribue des rôles système : triplets (utilisateur, code de rôle, société). Idempotent. */
  public static void grantRoles(String databaseName, String... userRoleTenant) {
    if (userRoleTenant.length % 3 != 0) {
      throw new IllegalArgumentException("grantRoles attend des triplets (utilisateur, rôle, société)");
    }
    StringBuilder sql = new StringBuilder();
    for (int i = 0; i < userRoleTenant.length; i += 3) {
      sql.append("SELECT test_support.grant_role('").append(userRoleTenant[i]).append("', '")
          .append(userRoleTenant[i + 1]).append("', '").append(userRoleTenant[i + 2]).append("');");
    }
    execute(urlOf(databaseName), sql.toString());
  }

  /**
   * Exécute une requête sous le rôle d'administration.
   *
   * <p>Sert à observer l'état réel de la base <em>sans</em> passer par la RLS.
   * C'est indispensable pour vérifier l'absence d'effet partiel : une vérification
   * faite sous {@code qerp_api} serait aveugle précisément aux lignes qu'on
   * chercherait à détecter.
   */
  public static long countAsAdmin(String databaseName, String sql) {
    try (Connection connection = DriverManager.getConnection(urlOf(databaseName), ADMIN_USER, ADMIN_PASSWORD);
        Statement statement = connection.createStatement();
        ResultSet resultSet = statement.executeQuery(sql)) {
      resultSet.next();
      return resultSet.getLong(1);
    } catch (SQLException e) {
      throw new IllegalStateException("Requête d'observation échouée : " + sql, e);
    }
  }

  /** Première valeur texte d'une requête d'observation, en propriétaire (hors RLS). */
  public static String textAsAdmin(String databaseName, String sql) {
    try (Connection connection = DriverManager.getConnection(urlOf(databaseName), ADMIN_USER, ADMIN_PASSWORD);
        Statement statement = connection.createStatement();
        ResultSet resultSet = statement.executeQuery(sql)) {
      return resultSet.next() ? resultSet.getString(1) : null;
    } catch (SQLException e) {
      throw new IllegalStateException("Requête d'observation échouée : " + sql, e);
    }
  }

  /**
   * Applique le référentiel SYSCOHADA révisé à une société, en propriétaire, comme le fait
   * l'administrateur via {@code apply_accounting_framework()}. Idempotent.
   */
  public static void applySyscohada(String databaseName, String tenantId) {
    execute(
        urlOf(databaseName),
        "SELECT public.apply_accounting_framework_to('"
            + tenantId
            + "', 'SYSCOHADA_REVISE', NULL)");
  }

  public static void execute(String url, String sql) {
    if (EXTERNAL_TEST_FIXTURE && !url.equals(BOOTSTRAP_URL)
        && !url.matches(java.util.regex.Pattern.quote(FIXTURE_BASE) + "qerp_it_[a-z0-9_]+_" + RUN_ID)) {
      throw new IllegalArgumentException("URL hors de la fixture de test");
    }
    try (Connection connection = DriverManager.getConnection(url, ADMIN_USER, ADMIN_PASSWORD);
        Statement statement = connection.createStatement()) {
      statement.execute(sql);
    } catch (SQLException e) {
      throw new IllegalStateException("Échec SQL : " + e.getMessage(), e);
    }
  }

  /**
   * Base copiée d'un modèle déjà migré.
   *
   * <p>Rejouer toutes les migrations dans chaque base coûtait une vingtaine de secondes par classe d'IT :
   * avec près de 200 classes, la suite dépassait le délai de la CI sans qu'aucun test n'échoue. Le modèle
   * est migré une fois par lancement, avec les réglages Flyway de l'application ; chaque classe en reçoit
   * une copie, où le Flyway de Spring Boot ne trouve plus rien à appliquer et se borne à valider.
   * {@code SchemaMigrationIT} garde une base vide : c'est elle qui prouve la reconstruction complète.
   */
  private static synchronized void createDatabaseFromTemplate(String databaseName) {
    if (!templateReady) {
      execute(BOOTSTRAP_URL, "CREATE DATABASE " + fixtureName(TEMPLATE));
      org.flywaydb.core.Flyway.configure()
          .dataSource(urlOf(TEMPLATE), ADMIN_USER, ADMIN_PASSWORD)
          .locations("classpath:db/migration")
          .outOfOrder(true)
          .load()
          .migrate();
      templateReady = true;
    }
    // CREATE DATABASE … TEMPLATE refuse un modèle où une session est encore ouverte : Flyway a fermé les siennes.
    execute(BOOTSTRAP_URL, "CREATE DATABASE " + fixtureName(databaseName) + " TEMPLATE " + fixtureName(TEMPLATE));
  }

  private static void createDatabase(String databaseName) {
    // Le nom vient d'une constante de test, jamais d'une entrée externe : il
    // n'est pas paramétrable (CREATE DATABASE n'accepte pas de paramètre lié).
    execute(BOOTSTRAP_URL, "CREATE DATABASE " + fixtureName(databaseName));
    if (EXTERNAL_TEST_FIXTURE) {
      execute(urlOf(databaseName), """
          DO $$ BEGIN
            IF EXISTS (SELECT FROM pg_database WHERE datname=current_database()
                        AND pg_has_role('qerp_api',datdba,'MEMBER')) THEN
              RAISE EXCEPTION 'Le rôle applicatif ne doit pas posséder la base de test';
            END IF;
          END $$;
          """);
    }
  }

  private static String fixtureName(String databaseName) {
    if (!EXTERNAL_TEST_FIXTURE) return databaseName;
    if (!databaseName.matches("qerp_it_[a-z0-9_]{1,46}")) throw new IllegalArgumentException("Nom de base de test invalide");
    return databaseName + "_" + RUN_ID;
  }

  /**
   * Dote {@code qerp_api} de la capacité de connexion.
   *
   * <p>V1 crée ce rôle en {@code NOLOGIN} : personne ne s'y connecte depuis le
   * schéma, et c'est voulu — un mot de passe n'a rien à faire dans une migration
   * versionnée. La capacité de connexion est un geste de déploiement ; le test
   * reproduit ce geste. Le rôle est créé ici plutôt qu'attendu de V1, car les
   * rôles PostgreSQL sont globaux au cluster et la source applicative doit
   * pouvoir se connecter avant que Flyway n'ait tourné dans cette base.
   */
  private static void provisionApiRole() {
    execute(
        BOOTSTRAP_URL,
        """
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qerp_api') THEN
            CREATE ROLE qerp_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
          END IF;
          IF EXISTS (SELECT FROM pg_roles WHERE rolname='qerp_api' AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)) THEN
            RAISE EXCEPTION 'Le rôle applicatif de test possède des privilèges incompatibles avec la RLS';
          END IF;
        END $$;
        ALTER ROLE qerp_api LOGIN PASSWORD '"""
            + API_PASSWORD
            + "';");
  }

  private static String readClasspath(String path) {
    try (InputStream stream = new ClassPathResource(path).getInputStream()) {
      return new String(stream.readAllBytes(), StandardCharsets.UTF_8);
    } catch (IOException e) {
      throw new IllegalStateException("Ressource de test illisible : " + path, e);
    }
  }
}
