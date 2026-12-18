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
 * V342 (STK-EMP) — emplacements dans les dépôts, règles du propriétaire : R1 entrée sans emplacement → emplacement
 * fixe sinon réception ; R2 sortie sans emplacement → fixe puis FIFO ; R3 passage en « géré par emplacement » →
 * stock existant en réception. Un dépôt non géré par emplacement ne change pas.
 */
class EmplacementsDepotsIT {
  private static final String DB = "qerp_it_emplacements";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), admin = uuid();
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
    PostgresFixture.grantRoles(DB, admin, "admin", tenant);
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
  @DisplayName("R3, R1, R2, transfert entre emplacements, invariant, retour arrière et suppression refusés")
  void reglesDesEmplacements() throws Exception {
    adjust(article, depot, 10, 100, "Stock initial");
    assertThat(observe("SELECT count(*) FROM stock_movement_bins WHERE tenant_id = '" + tenant + "'")).as("dépôt non géré : rien ne change").isEqualTo("0");

    execute("INSERT INTO item_fixed_bins(tenant_id,item_id,warehouse_id,bin_id) VALUES ('" + tenant + "','" + article + "','" + depot
        + "','" + a01 + "')");
    asUser("UPDATE warehouses SET bin_managed = true, receiving_bin_id = '" + reception + "' WHERE id = '" + depot + "' RETURNING id::text");
    assertThat(bin(reception, article)).as("R3 : le stock existant va en réception").isEqualTo("10");
    assertThat(observe("SELECT code FROM warehouse_bins WHERE id = '" + reception + "'")).isEqualTo("REC");

    adjust(article, depot, 5, 100, "Entrée");
    assertThat(bin(a01, article)).as("R1 : emplacement fixe de l'article").isEqualTo("5");
    adjust(article2, depot, 3, 50, "Entrée sans emplacement fixe");
    assertThat(bin(reception, article2)).as("R1 : sans emplacement fixe, zone de réception").isEqualTo("3");

    String transfert = asUser("SELECT transfer_between_bins('" + article + "','" + reception + "','" + a02 + "',4,'Rangement')->>'number'");
    assertThat(transfert).matches("TE-\\d{4}-00001");
    assertThat(bin(reception, article) + "/" + bin(a02, article)).isEqualTo("6/4");

    adjust(article, depot, -7, 0, "Sortie");
    assertThat(bin(a01, article) + "/" + bin(reception, article) + "/" + bin(a02, article))
        .as("R2 : fixe d'abord, puis la plus ancienne entrée (réception)").isEqualTo("0/4/4");
    assertThat(observe("SELECT trim_scale(sum(quantity)) FROM item_bin_stock WHERE item_id = '" + article + "'"))
        .as("somme des emplacements = stock du dépôt")
        .isEqualTo(observe("SELECT trim_scale(quantity_on_hand) FROM item_locations WHERE item_id = '" + article + "' AND warehouse_id = '" + depot + "'"));

    asUser("SELECT transfer_stock('" + article + "','" + depot + "','" + autre + "',5,'Vers le dépôt simple')::text");
    assertThat(bin(reception, article) + "/" + bin(a02, article)).as("transfert sortant prélevé selon R2").isEqualTo("0/3");

    assertRefusal("QG052", () -> asUser("SELECT transfer_between_bins('" + article + "','" + reception + "','" + a01 + "',1,null)::text"));
    assertRefusal("QG052", () -> asUser("UPDATE warehouses SET bin_managed = false WHERE id = '" + depot + "' RETURNING id::text"));
    assertRefusal("QG052", () -> asUser("DELETE FROM warehouse_bins WHERE id = '" + a02 + "' RETURNING id::text"));
  }

  @Test
  @DisplayName("sortie demandée sur un emplacement précis : refusée si l'emplacement n'a pas assez de stock")
  void sortieSurEmplacementChoisi() throws Exception {
    asUser("UPDATE warehouses SET bin_managed = true, receiving_bin_id = '" + reception + "' WHERE id = '" + depot + "' RETURNING id::text");
    adjust(article, depot, 6, 100, "Entrée");
    assertThatThrownBy(() -> execute("INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,bin_id,movement_type,quantity,unit_cost,"
        + "movement_date,reference_type,status,created_by) VALUES ('" + tenant + "','" + article + "','" + depot + "','" + a01 + "','adjustment',-2,100,"
        + "CURRENT_DATE,'adjustment','posted','" + admin + "')"))
        .hasMessageContaining("Stock insuffisant dans l'emplacement choisi");
    assertThatThrownBy(() -> asUser("UPDATE warehouses SET receiving_bin_id = NULL WHERE id = '" + depot + "' RETURNING id::text"))
        .isInstanceOfSatisfying(SQLException.class, e -> assertThat(e.getSQLState()).isEqualTo("QG052"));
  }

  // ─── Outils ───

  private void adjust(String item, String warehouse, int qty, int cost, String reason) throws SQLException {
    asUser("SELECT create_stock_adjustment('" + item + "','" + warehouse + "'," + qty + "," + cost + ",CURRENT_DATE,'" + reason + "')::text");
  }

  private String bin(String bin, String item) {
    String v = observe("SELECT trim_scale(quantity) FROM item_bin_stock WHERE bin_id = '" + bin + "' AND item_id = '" + item + "'");
    return v == null ? "0" : v;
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
