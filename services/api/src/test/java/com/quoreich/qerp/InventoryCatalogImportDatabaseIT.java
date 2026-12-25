package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

class InventoryCatalogImportDatabaseIT {
  private static final String DB = "qerp_it_catalog_import_db";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), actor = uuid();

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureEmptyContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .target("168").load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() {
    createCompany(tenant);
    execute("INSERT INTO auth.users(id) VALUES ('" + actor + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + actor + "','" + tenant + "','Responsable')");
    PostgresFixture.grantRoles(DB, actor, "inventory_manager", tenant);
  }

  @Test
  void actorWithoutProfileCannotPreviewOrApply() {
    execute("DELETE FROM profiles WHERE id='" + actor + "'");
    String batch = uuid();
    ObjectNode data = previewData(batch, "create");
    data.withArray("rows").addObject().put("name", "Profil absent");
    assertThatThrownBy(() -> rpc("preview", data))
        .isInstanceOfSatisfying(SQLException.class, error -> assertThat(error.getSQLState()).isEqualTo("42501"));
    assertThatThrownBy(() -> rpc("apply", lotData(batch)))
        .isInstanceOfSatisfying(SQLException.class, error -> assertThat(error.getSQLState()).isEqualTo("42501"));
    assertThat(observe("SELECT count(*) FROM inventory_import_batches WHERE actor_id='" + actor + "'")).isEqualTo("0");
  }

  @Test
  void priceCannotBeUpdatedWithBlankOrMalformedCurrencyOnEitherKindOfArticle() throws Exception {
    execute("INSERT INTO items(tenant_id,code,name,selling_price,sales_price_currency) VALUES "
        + "('" + tenant + "','KNOWN','Tarif confirmé',5.00,'EUR'),('" + tenant + "','UNKNOWN','Historique',7.00,NULL)");
    for (String currency : new String[]{"\t", "\u00a0\u202f", "\u2028\u2029", "EU", "EUR5"}) {
      String batch = uuid();
      ObjectNode data = previewData(batch, "update");
      data.withArray("rows").addObject().put("code", "KNOWN").put("selling_price", "9,00").put("sales_price_currency", currency);
      data.withArray("rows").addObject().put("code", "UNKNOWN").put("selling_price", "8,00").put("sales_price_currency", currency);
      JsonNode preview = rpc("preview", data);
      assertThat(preview.path("valid").asInt()).as("Devise %s", JSON.writeValueAsString(currency)).isZero();
      var errors = preview.path("errors");
      assertThat(errors.size()).isEqualTo(2);
      assertThat(errors.get(0).path("field").asString()).isEqualTo("sales_price_currency");
      assertThat(errors.get(1).path("field").asString()).isEqualTo("sales_price_currency");
      assertThat(rpc("apply", lotData(batch)).path("updated").asInt()).isZero();
    }
    assertThat(observe("SELECT string_agg(code||'/'||selling_price||'/'||coalesce(sales_price_currency,'?'),',' ORDER BY code)"
        + " FROM items WHERE tenant_id='" + tenant + "'")).isEqualTo("KNOWN/5.00/EUR,UNKNOWN/7.00/?");
  }

  @Test
  void profileSwitchWaitsForPreviewAndCannotMoveItsCatalogueResolution() throws Exception {
    String destination = uuid(), batch = uuid(), connectionName = "inventory-preview-" + batch;
    createCompany(destination);
    PostgresFixture.grantRoles(DB, actor, "inventory_manager", destination);
    String sourceUnit = observe("SELECT id FROM inventory_units WHERE tenant_id='" + tenant + "' AND code='UNIT'");
    String destinationUnit = observe("SELECT id FROM inventory_units WHERE tenant_id='" + destination + "' AND code='UNIT'");
    assertThat(sourceUnit).isNotEqualTo(destinationUnit);
    ObjectNode data = previewData(batch, "create");
    data.withArray("rows").addObject().put("name", "Verrou de portée");

    try (var barrier = owner(); var pool = Executors.newSingleThreadExecutor()) {
      barrier.setAutoCommit(false);
      try (var lock = barrier.prepareStatement("SELECT pg_advisory_xact_lock(hashtextextended('inventory-import:'||?,0))")) {
        lock.setString(1, tenant);
        lock.execute();
      }
      var pending = pool.submit(() -> rpc("preview", data, connectionName));
      boolean waited;
      boolean blocked;
      try {
        waited = awaitAdvisoryWait(connectionName);
        blocked = waited && switchWasBlocked(destination);
      } finally {
        // Always release the barrier, including when a regression makes the test fail.
        barrier.commit();
      }
      JsonNode preview = pending.get(20, TimeUnit.SECONDS);
      assertThat(waited).as("L’aperçu a atteint le verrou du lot après la vérification de société").isTrue();
      assertThat(preview.path("valid").asInt()).isEqualTo(1);
      assertThat(preview.path("rows").get(0).path("unit_id").asString())
          .as("La référence d’unité provient de la société ayant demandé l’aperçu").isEqualTo(sourceUnit);
      assertThat(blocked).as("La réaffectation du profil a attendu l’aperçu").isTrue();
      execute("UPDATE profiles SET tenant_id='" + destination + "' WHERE id='" + actor + "'");
      assertThat(observe("SELECT tenant_id FROM profiles WHERE id='" + actor + "'")).isEqualTo(destination);
      assertThat(observe("SELECT count(*) FROM items WHERE tenant_id IN ('" + tenant + "','" + destination + "')")).isEqualTo("0");
    }
  }

  @Test
  void historicalUnitLabelWithTrailingWhitespaceMatchesTheExactReference() throws Exception {
    execute("INSERT INTO inventory_units(tenant_id,code,name) VALUES ('" + tenant + "','BOX','Carton'),"
        + "('" + tenant + "','BOX-LEGACY','Carton ')");
    String batch = uuid();
    ObjectNode data = previewData(batch, "create");
    data.withArray("rows").addObject().put("name", "Article exact").put("unit", "Carton ");
    JsonNode preview = rpc("preview", data);
    assertThat(preview.path("rows").get(0).path("unit").asString()).isEqualTo("Carton ");
    assertThat(rpc("apply", lotData(batch)).path("inserted").asInt()).isEqualTo(1);
    assertThat(observe("SELECT u.code FROM items i JOIN inventory_units u ON u.id=i.unit_id WHERE i.tenant_id='" + tenant + "'"))
        .isEqualTo("BOX-LEGACY");
  }

  private boolean switchWasBlocked(String destination) throws SQLException {
    try (var connection = owner(); var statement = connection.createStatement()) {
      connection.setAutoCommit(false);
      statement.execute("SET LOCAL lock_timeout='1s'");
      try {
        statement.executeUpdate("UPDATE profiles SET tenant_id='" + destination + "' WHERE id='" + actor + "'");
        connection.commit();
        return false;
      } catch (SQLException e) {
        connection.rollback();
        if (!"55P03".equals(e.getSQLState())) throw e;
        return true;
      }
    }
  }

  private static boolean awaitAdvisoryWait(String connectionName) throws InterruptedException {
    long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
    do {
      if ("true".equals(observe("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name='"
          + connectionName + "' AND wait_event_type='Lock' AND wait_event='advisory')::text"))) return true;
      Thread.sleep(25);
    } while (System.nanoTime() < deadline);
    return false;
  }

  private ObjectNode lotData(String batch) {
    return JSON.createObjectNode().put("batch_id", batch).put("expected_tenant_id", tenant);
  }

  private ObjectNode previewData(String batch, String mode) {
    return lotData(batch).put("mode", mode).put("number_format", "fr");
  }

  private JsonNode rpc(String action, ObjectNode data) throws Exception { return rpc(action, data, "inventory-import-test"); }

  private JsonNode rpc(String action, ObjectNode data, String connectionName) throws Exception {
    try (var connection = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      connection.setAutoCommit(false);
      try (var settings = connection.prepareStatement(
          "SELECT set_config('request.jwt.claims',?,true),set_config('application_name',?,true)")) {
        settings.setString(1, JSON.createObjectNode().put("sub", actor).put("role", "authenticated").toString());
        settings.setString(2, connectionName);
        settings.execute();
      }
      try (var statement = connection.prepareStatement("SELECT public.inventory_import(?,?::jsonb)::text")) {
        statement.setString(1, action);
        statement.setString(2, data.toString());
        try (var result = statement.executeQuery()) {
          assertThat(result.next()).isTrue();
          JsonNode reply = JSON.readTree(result.getString(1));
          connection.commit();
          return reply;
        }
      }
    }
  }

  private static Connection owner() throws SQLException {
    return DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
  }

  private static void createCompany(String id) {
    execute("INSERT INTO tenants(id,name) VALUES ('" + id + "','Vérification import')");
    PostgresFixture.completeCompanyFixture(DB, id);
  }

  private static void execute(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String observe(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static String uuid() { return UUID.randomUUID().toString(); }
}
