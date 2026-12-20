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
 * V347 (STK-LOT, étape 4) — inventaire par emplacement : détail compté par emplacement dans une campagne, total
 * enregistré comme quantité comptée, détail invisible des autres pendant le comptage, stock par emplacement aligné
 * à la validation.
 */
class InventaireParEmplacementIT {
  private static final String DB = "qerp_it_bin_count";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), admin = uuid(), compteur = uuid();
  private final String depot = uuid(), autre = uuid(), article = uuid(), article2 = uuid();
  private final String reception = uuid(), a01 = uuid(), a02 = uuid();

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() {
    execute("INSERT INTO tenants(id,name) VALUES ('" + tenant + "','Emplacements " + tenant.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, tenant);
    execute("INSERT INTO auth.users(id) VALUES ('" + admin + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + admin + "','" + tenant + "','Magasinier')");
    execute("INSERT INTO auth.users(id) VALUES ('" + compteur + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + compteur + "','" + tenant + "','Compteur')");
    PostgresFixture.grantRoles(DB, admin, "admin", tenant, compteur, "inventory_clerk", tenant);
    execute("INSERT INTO inventory_settings(tenant_id,auto_je_on_movement) VALUES ('" + tenant + "',false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET auto_je_on_movement=false;"
        + "INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('" + depot + "','" + tenant + "','D1','Dépôt géré'),('" + autre + "','"
        + tenant + "','D2','Dépôt simple');"
        + "INSERT INTO items(id,tenant_id,code,name) VALUES ('" + article + "','" + tenant + "','ART-1','Vis'),('" + article2 + "','"
        + tenant + "','ART-2','Écrou');"
        + "INSERT INTO warehouse_bins(id,tenant_id,warehouse_id,code,bin_type) VALUES ('" + reception + "','" + tenant + "','" + depot
        + "','rec','receiving'),('" + a01 + "','" + tenant + "','" + depot + "','A01','storage'),('" + a02 + "','" + tenant + "','" + depot
        + "','A02','storage')");
  }

  @Test
  @DisplayName("détail par emplacement : total compté, aveugle pendant le comptage, stock des emplacements aligné à la validation")
  void inventaireParEmplacement() throws Exception {
    asUser("UPDATE warehouses SET bin_managed = true, receiving_bin_id = '" + reception + "' WHERE id = '" + depot + "' RETURNING id::text");
    adjust(article, depot, 10, 100, "Entrée");
    asUser("SELECT transfer_between_bins('" + article + "','" + reception + "','" + a01 + "',4,'Rangement')::text");
    assertThat(bin(reception, article) + "/" + bin(a01, article)).isEqualTo("6/4");

    String campagne = as(compteur, "SELECT inventory_campaign('open', '" + depot + "')->>'id'");
    as(compteur, "SELECT inventory_campaign_save_bin_counts('" + campagne + "','" + article + "', jsonb_build_array("
        + "jsonb_build_object('bin_id','" + reception + "','quantity',5), jsonb_build_object('bin_id','" + a02 + "','quantity',3)))::text");
    assertThat(observe("SELECT trim_scale(counted) || ' ' || (counted_by = '" + compteur + "') FROM inventory_campaign_lines WHERE campaign_id = '"
        + campagne + "' AND item_id = '" + article + "'")).as("total enregistré comme quantité comptée").isEqualTo("8 true");
    assertThat(as(admin, "SELECT count(*)::text FROM inventory_campaign_bin_counts")).as("comptage à l'aveugle").isEqualTo("0");
    assertRefusal("42501", () -> as(admin, "SELECT inventory_campaign_save_bin_counts('" + campagne + "','" + article
        + "', jsonb_build_array(jsonb_build_object('bin_id','" + a01 + "','quantity',8)))::text"));
    assertRefusal("22023", () -> as(compteur, "SELECT inventory_campaign_save_bin_counts('" + campagne + "','" + article
        + "', jsonb_build_array(jsonb_build_object('bin_id','" + uuid() + "','quantity',1)))::text"));

    String restants = observe("SELECT coalesce(string_agg(item_id::text, ','), '') FROM inventory_campaign_lines WHERE campaign_id = '" + campagne
        + "' AND counted_by IS NULL");
    for (String autreArticle : restants.isEmpty() ? new String[0] : restants.split(",")) {
      as(compteur, "SELECT inventory_campaign('count', '" + campagne + "', '" + autreArticle + "', 0)::text");
    }
    as(compteur, "SELECT inventory_campaign('submit', '" + campagne + "')::text");
    asUser("SELECT inventory_campaign_policy('save', 50, 1000000)::text");
    assertThat(asUser("SELECT inventory_campaign_control('validate', '" + campagne + "')->>'state'")).isEqualTo("validated");

    assertThat(bin(reception, article) + "/" + bin(a01, article) + "/" + bin(a02, article)).as("emplacements alignés sur le comptage")
        .isEqualTo("5/0/3");
    assertThat(observe("SELECT trim_scale(quantity_on_hand) FROM item_locations WHERE item_id = '" + article + "' AND warehouse_id = '" + depot + "'"))
        .isEqualTo("8");
    assertThat(observe("SELECT count(*) FILTER (WHERE applied) || '/' || count(*) FROM inventory_campaign_bin_adjustments WHERE campaign_id = '"
        + campagne + "'")).isNotEqualTo("0/0");
    assertThat(as(admin, "SELECT count(*)::text FROM inventory_campaign_bin_counts")).as("visible après validation").isEqualTo("2");
  }

  // ─── Outils ───

  private void adjust(String item, String warehouse, int qty, int cost, String reason) throws SQLException {
    asUser("SELECT create_stock_adjustment('" + item + "','" + warehouse + "'," + qty + "," + cost + ",CURRENT_DATE,'" + reason + "')::text");
  }

  private String bin(String bin, String item) {
    String v = observe("SELECT trim_scale(quantity) FROM item_bin_stock WHERE bin_id = '" + bin + "' AND item_id = '" + item + "'");
    return v == null ? "0" : v;
  }

  private String as(String user, String sql) throws SQLException {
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

  private String asUser(String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (var s = c.prepareStatement("SELECT set_config('request.jwt.claims',?,true)")) {
        s.setString(1, JSON.createObjectNode().put("sub", admin).put("role", "authenticated").toString());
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
  private static String observe(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static String uuid() { return UUID.randomUUID().toString(); }
}
