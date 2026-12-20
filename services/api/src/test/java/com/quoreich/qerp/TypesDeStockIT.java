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
 * V346 (STK-LOT, étape 3) — types de stock : réception en contrôle qualité, libération, blocage, sortie du seul stock
 * libre, mise au rebut d'un stock bloqué, retour fournisseur qui prend le bloqué puis le contrôle, numéros CS-.
 */
class TypesDeStockIT {
  private static final String DB = "qerp_it_stock_types";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), admin = uuid();
  private final String depot = uuid(), article = uuid();

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() {
    execute("INSERT INTO tenants(id,name) VALUES ('" + tenant + "','Series " + tenant.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, tenant);
    execute("INSERT INTO auth.users(id) VALUES ('" + admin + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + admin + "','" + tenant + "','Magasinier')");
    PostgresFixture.grantRoles(DB, admin, "admin", tenant);
    execute("INSERT INTO inventory_settings(tenant_id,auto_je_on_movement) VALUES ('" + tenant + "',false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET auto_je_on_movement=false;"
        + "INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('" + depot + "','" + tenant + "','Q1','Dépôt qualité');"
        + "INSERT INTO items(id,tenant_id,code,name,unit,receive_into_quality) VALUES ('" + article + "','" + tenant + "','FARINE','Farine','kg',true)");
  }

  @Test
  @DisplayName("contrôle qualité à la réception, libération, blocage, rebut, retour fournisseur")
  void typesDeStock() throws Exception {
    owner(10, "receipt", "goods_receipt");
    assertThat(types()).as("la réception entre en contrôle qualité").isEqualTo("10|0");
    assertRefusal("QG055", () -> adjust(-1));

    asUser("SELECT change_stock_type('" + article + "','" + depot + "',6,'quality','unrestricted','Contrôle conforme')::text");
    adjust(-2);
    asUser("SELECT change_stock_type('" + article + "','" + depot + "',3,'unrestricted','blocked','Sacs abîmés')::text");
    assertThat(types()).isEqualTo("4|3");
    assertRefusal("QG055", () -> adjust(-2));
    assertRefusal("QG055", () -> asUser("SELECT change_stock_type('" + article + "','" + depot + "',2,'unrestricted','blocked','Trop')::text"));

    asUser("SELECT scrap_restricted_stock('" + article + "','" + depot + "',2,'blocked','Rebut sacs abîmés')::text");
    assertThat(types()).isEqualTo("4|1");
    assertThat(observe("SELECT trim_scale(quantity_on_hand) FROM item_locations WHERE item_id = '" + article + "'")).isEqualTo("6");

    owner(-2, "supplier_return", "supplier_return");
    assertThat(types()).as("le retour prend le bloqué puis le contrôle").isEqualTo("3|0");
    assertThat(observe("SELECT count(*) || ' ' || bool_and(document_number ~ '^CS-\\d{4}-\\d{5}$') || ' ' || string_agg(to_type, ',' ORDER BY document_number)"
        + " FROM stock_type_postings WHERE item_id = '" + article + "'")).isEqualTo("3 true unrestricted,blocked,scrapped");
  }

  // ─── Outils ───

  private void adjust(int qty) throws SQLException {
    asUser("SELECT create_stock_adjustment('" + article + "','" + depot + "'," + qty + ",100,CURRENT_DATE,'Type de stock')::text");
  }

  private String types() {
    return observe("SELECT trim_scale(quality_qty) || '|' || trim_scale(blocked_qty) FROM item_stock_types WHERE item_id = '" + article + "'");
  }

  /** Mouvement inséré par le propriétaire (réception d'achat, retour fournisseur). */
  private void owner(int qty, String type, String reference) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
         var s = c.createStatement()) {
      s.execute("INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,movement_type,quantity,unit_cost,movement_date,reference_type,status,"
          + "created_by) VALUES ('" + tenant + "','" + article + "','" + depot + "','" + type + "'," + qty + ",100,CURRENT_DATE,'" + reference
          + "','posted','" + admin + "')");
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
