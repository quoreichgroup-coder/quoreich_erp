package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

/**
 * V374 (ST-32) — codes articles structurés : une série à format « {CAT}-{SEQ4} » numérote par catégorie (QUI-0001,
 * QUI-0002, ELC-0001), une série sans format garde préfixe + largeur, un format invalide est refusé, une série par
 * catégorie exige une catégorie, et seul le droit inventory.settings modifie une série.
 */
class CodesArticlesStructuresIT {
  private static final String DB = "qerp_it_codes_articles";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), admin = uuid(), lecteur = uuid();
  private String user;

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() {
    user = admin;
    execute("INSERT INTO tenants(id,name) VALUES ('" + tenant + "','Codes " + tenant.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, tenant);
    execute("INSERT INTO auth.users(id) VALUES ('" + admin + "'),('" + lecteur + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + admin + "','" + tenant + "','Admin'),('" + lecteur + "','" + tenant + "','Lecteur')");
    PostgresFixture.grantRoles(DB, admin, "admin", tenant);
    PostgresFixture.grantRoles(DB, lecteur, "viewer", tenant);
  }

  @Test
  @DisplayName("format à segments par catégorie, série sans format inchangée, refus (format, catégorie absente, lecteur)")
  void codesStructures() throws Exception {
    String famille = save("save_series", "{\"code\":\"FAM\",\"name\":\"Par famille\",\"prefix\":\"F\",\"width\":6,\"format\":\"{cat}-{SEQ4}\"}");
    assertThat(asUser("SELECT format FROM inventory_item_series WHERE id = '" + famille + "'")).as("format normalisé").isEqualTo("{CAT}-{SEQ4}");
    String classique = save("save_series", "{\"code\":\"LEG\",\"name\":\"Classique\",\"prefix\":\"L-\",\"width\":3}");
    String qui = save("save_category", "{\"code\":\"QUI\",\"name\":\"Quincaillerie\",\"series_id\":\"" + famille + "\"}");
    String elc = save("save_category", "{\"code\":\"ELC\",\"name\":\"Électricité\",\"series_id\":\"" + famille + "\"}");
    String div = save("save_category", "{\"code\":\"DIV\",\"name\":\"Divers\",\"series_id\":\"" + classique + "\"}");

    assertThat(save("save_item", "{\"name\":\"Vis\",\"category_id\":\"" + qui + "\"}")).isEqualTo("QUI-0001");
    assertThat(save("save_item", "{\"name\":\"Écrou\",\"category_id\":\"" + qui + "\"}")).isEqualTo("QUI-0002");
    assertThat(save("save_item", "{\"name\":\"Câble\",\"category_id\":\"" + elc + "\"}")).as("compteur propre à la catégorie").isEqualTo("ELC-0001");
    assertThat(save("save_item", "{\"name\":\"Saisi\",\"code\":\"QUI-0003\",\"category_id\":\"" + qui + "\"}")).as("code saisi accepté").isEqualTo("QUI-0003");
    assertThat(save("save_item", "{\"name\":\"Rondelle\",\"category_id\":\"" + qui + "\"}")).as("code déjà pris sauté").isEqualTo("QUI-0004");
    assertThat(save("save_item", "{\"name\":\"Divers\",\"category_id\":\"" + div + "\"}")).as("série sans format").isEqualTo("L-001");

    assertRefusal("QG015", () -> save("save_item", "{\"name\":\"Sans catégorie\",\"series_id\":\"" + famille + "\"}"));
    assertRefusal("QG015", () -> save("save_series", "{\"id\":\"" + famille + "\",\"format\":\"{CAT}-{SEQ4}-{SEQ2}\"}"));
    assertRefusal("QG015", () -> save("save_series", "{\"id\":\"" + famille + "\",\"format\":\"{FAMILLE}-{SEQ4}\"}"));
    // Pas d'écriture directe sur les séries (seule la lecture est accordée) : les compteurs restent à la base.
    assertRefusal("42501", () -> asUser("UPDATE inventory_item_series SET category_next = '{}' WHERE id = '" + famille + "' RETURNING id::text"));

    user = lecteur;
    assertRefusal("42501", () -> save("save_series", "{\"id\":\"" + famille + "\",\"format\":\"{SEQ6}\"}"));
  }

  // ─── Outils ───

  private String save(String action, String json) throws SQLException {
    return asUser("SELECT inventory_catalog('" + action + "','" + json.replace("'", "''") + "'::jsonb)->>'"
        + ("save_item".equals(action) ? "code" : "id") + "'");
  }

  private String asUser(String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (var s = c.prepareStatement("SELECT set_config('request.jwt.claims',?,true)")) {
        s.setString(1, JSON.createObjectNode().put("sub", user).put("role", "authenticated").toString());
        s.execute();
      }
      try (var s = c.createStatement(); var r = s.executeQuery(sql)) {
        String value = r.next() ? r.getString(1) : null;
        c.commit();
        return value;
      } catch (SQLException e) {
        c.rollback();
        throw e;
      }
    }
  }

  private static void assertRefusal(String state, org.assertj.core.api.ThrowableAssert.ThrowingCallable action) {
    assertThatThrownBy(action).isInstanceOfSatisfying(SQLException.class, error -> assertThat(error.getSQLState()).isEqualTo(state));
  }

  private static void execute(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String uuid() { return UUID.randomUUID().toString(); }
}
