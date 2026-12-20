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
 * V348 (STK-UOM) — unités alternatives : facteur par article, saisie d'un ajustement et d'un transfert en carton,
 * stock tenu en unité de base, unité et quantité saisies figées sur le mouvement, conversion inexacte refusée.
 */
class UnitesAlternativesIT {
  private static final String DB = "qerp_it_unites_alternatives";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), admin = uuid();
  private final String depot = uuid(), depot2 = uuid(), article = uuid();
  private final String unite = uuid(), carton = uuid(), demi = uuid(), palette = uuid();

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() {
    execute("INSERT INTO tenants(id,name) VALUES ('" + tenant + "','Unites " + tenant.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, tenant);
    execute("INSERT INTO auth.users(id) VALUES ('" + admin + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + admin + "','" + tenant + "','Magasinier')");
    PostgresFixture.grantRoles(DB, admin, "admin", tenant);
    execute("INSERT INTO inventory_settings(tenant_id,auto_je_on_movement) VALUES ('" + tenant + "',false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET auto_je_on_movement=false;"
        + "INSERT INTO inventory_units(id,tenant_id,code,name,precision) VALUES ('" + unite + "','" + tenant + "','U','Unité',0),"
        + "('" + carton + "','" + tenant + "','CT','Carton',0),('" + demi + "','" + tenant + "','DEMI','Demi',0),"
        + "('" + palette + "','" + tenant + "','PAL','Palette',0);"
        + "INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('" + depot + "','" + tenant + "','U1','Dépôt 1'),"
        + "('" + depot2 + "','" + tenant + "','U2','Dépôt 2');"
        + "INSERT INTO items(id,tenant_id,code,name,unit,unit_id) VALUES ('" + article + "','" + tenant + "','EAU','Eau 1,5 L','U','" + unite + "')");
  }

  @Test
  @DisplayName("carton de 12 : ajustement et transfert en carton, stock en unités, saisie figée, conversion inexacte refusée")
  void unitesAlternatives() throws Exception {
    save("[{\"unit_id\":\"" + carton + "\",\"numerator\":12,\"purchase_default\":true},"
        + "{\"unit_id\":\"" + demi + "\",\"numerator\":1,\"denominator\":2}]");
    assertThat(observe("SELECT count(*) || ' ' || bool_or(purchase_default) FROM item_units WHERE item_id = '" + article + "'")).isEqualTo("2 true");
    assertThat(asUser("SELECT trim_scale(item_unit_to_base('" + article + "','" + carton + "',3))::text")).isEqualTo("36");

    asUser("SELECT create_stock_adjustment_in_unit('" + article + "','" + depot + "',2,'" + carton + "',1200,CURRENT_DATE,'Arrivage')::text");
    assertThat(onHand(depot)).as("2 cartons = 24 unités").isEqualTo("24");
    assertThat(observe("SELECT trim_scale(quantity) || '|' || trim_scale(unit_cost) || '|' || trim_scale(entry_quantity) || '|' || (entry_unit_id = '"
        + carton + "') FROM stock_movements WHERE item_id = '" + article + "'")).as("coût ramené à l'unité, saisie figée").isEqualTo("24|100|2|true");

    asUser("SELECT transfer_stock_in_unit('" + article + "','" + depot + "','" + depot2 + "',1,'" + carton + "','Réassort')::text");
    assertThat(onHand(depot) + "/" + onHand(depot2)).isEqualTo("12/12");
    assertThat(observe("SELECT string_agg(trim_scale(entry_quantity)::text, ',' ORDER BY entry_quantity) FROM stock_movements"
        + " WHERE item_id = '" + article + "' AND entry_unit_id IS NOT NULL")).isEqualTo("-1,1,2");

    asUser("SELECT create_stock_adjustment_in_unit('" + article + "','" + depot + "',-2,NULL,NULL,CURRENT_DATE,'Casse')::text");
    assertThat(onHand(depot)).as("saisie en unité de base : pas d'unité saisie").isEqualTo("10");
    assertThat(observe("SELECT count(*) FROM stock_movements WHERE item_id = '" + article + "' AND entry_unit_id IS NULL")).isEqualTo("1");

    assertRefusal("QG056", () -> asUser("SELECT create_stock_adjustment_in_unit('" + article + "','" + depot + "',3,'" + demi
        + "',10,CURRENT_DATE,'Demi')::text"));
    assertRefusal("QG056", () -> asUser("SELECT create_stock_adjustment_in_unit('" + article + "','" + depot + "',1,'" + palette
        + "',10,CURRENT_DATE,'Palette')::text"));
    assertRefusal("QG056", () -> save("[{\"unit_id\":\"" + unite + "\",\"numerator\":1}]"));
    assertRefusal("QG056", () -> save("[{\"unit_id\":\"" + carton + "\",\"numerator\":12},{\"unit_id\":\"" + carton + "\",\"numerator\":6}]"));
    assertRefusal("QG056", () -> save("[{\"unit_id\":\"" + carton + "\",\"numerator\":0}]"));
    assertRefusal("42501", () -> asUser("INSERT INTO item_units(tenant_id,item_id,unit_id,numerator) VALUES ('" + tenant + "','" + article
        + "','" + palette + "',100) RETURNING id::text"));

    save("[{\"unit_id\":\"" + carton + "\",\"numerator\":6}]");
    assertThat(observe("SELECT trim_scale(entry_quantity) || '|' || trim_scale(quantity) FROM stock_movements WHERE item_id = '" + article
        + "' AND movement_type = 'adjustment' AND entry_unit_id IS NOT NULL")).as("un nouveau facteur ne change pas le passé").isEqualTo("2|24");
  }

  // ─── Outils ───

  private void save(String json) throws SQLException {
    asUser("SELECT item_units_save('" + article + "','" + json + "'::jsonb)::text");
  }

  private String onHand(String warehouse) {
    return observe("SELECT trim_scale(quantity_on_hand) FROM item_locations WHERE item_id = '" + article + "' AND warehouse_id = '" + warehouse + "'");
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
