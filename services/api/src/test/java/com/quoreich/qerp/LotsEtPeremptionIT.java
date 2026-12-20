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
 * V343 (STK-LOT, étape 1) — lots et péremption : lot créé à l'entrée (LOT-, péremption = date + durée de vie),
 * sortie FEFO, lots périmés exclus des livraisons selon le paramètre, transfert qui garde ses lots, suivi qui ne
 * change qu'avec un stock nul, article sans suivi inchangé.
 */
class LotsEtPeremptionIT {
  private static final String DB = "qerp_it_lots";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), admin = uuid();
  private final String d1 = uuid(), d2 = uuid(), suivi = uuid(), libre = uuid();

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() {
    execute("INSERT INTO tenants(id,name) VALUES ('" + tenant + "','Lots " + tenant.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, tenant);
    execute("INSERT INTO auth.users(id) VALUES ('" + admin + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + admin + "','" + tenant + "','Magasinier')");
    PostgresFixture.grantRoles(DB, admin, "admin", tenant);
    execute("INSERT INTO inventory_settings(tenant_id,auto_je_on_movement) VALUES ('" + tenant + "',false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET auto_je_on_movement=false;"
        + "INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('" + d1 + "','" + tenant + "','L1','Dépôt 1'),('" + d2 + "','" + tenant
        + "','L2','Dépôt 2');"
        + "INSERT INTO items(id,tenant_id,code,name,tracking_mode,shelf_life_days) VALUES ('" + suivi + "','" + tenant
        + "','LAIT','Lait',  'batch',30),('" + libre + "','" + tenant + "','SEL','Sel','none',null)");
  }

  @Test
  @DisplayName("entrée : lot LOT- créé avec la péremption ; sortie FEFO ; transfert qui garde ses lots ; article sans suivi inchangé")
  void lotsEtFefo() throws Exception {
    movement(suivi, d1, 5, "receipt", "DATE '2041-01-01'", null);
    movement(suivi, d1, 4, "receipt", "DATE '2041-01-10'", null);
    assertThat(observe("SELECT string_agg(batch_number || ' ' || expiry_date, ', ' ORDER BY expiry_date) FROM stock_batches WHERE item_id = '"
        + suivi + "'")).matches("LOT-2041-00001 2041-01-31, LOT-2041-00002 2041-02-09");

    movement(suivi, d1, -6, "adjustment", "DATE '2041-01-15'", null);
    assertThat(batchStock("LOT-2041-00001", d1) + "/" + batchStock("LOT-2041-00002", d1)).as("FEFO : le plus proche d'abord").isEqualTo("0/3");

    asUser("SELECT transfer_stock('" + suivi + "','" + d1 + "','" + d2 + "',2,'Vers dépôt 2')::text");
    assertThat(batchStock("LOT-2041-00002", d1) + "/" + batchStock("LOT-2041-00002", d2)).as("le transfert garde le lot").isEqualTo("1/2");
    assertThat(observe("SELECT trim_scale(sum(quantity)) FROM item_batch_stock WHERE item_id = '" + suivi + "'"))
        .as("somme des lots = stock de l'article").isEqualTo(observe("SELECT trim_scale(quantity_on_hand) FROM items WHERE id = '" + suivi + "'"));

    movement(libre, d1, 3, "receipt", "CURRENT_DATE", null);
    assertThat(observe("SELECT count(*) FROM stock_batches WHERE item_id = '" + libre + "'")).as("article sans suivi : aucun lot").isEqualTo("0");
  }

  @Test
  @DisplayName("lot périmé : exclu d'une livraison, prélevé par un ajustement ; lot choisi ; suivi modifiable seulement sans stock")
  void peremptionEtRegles() throws Exception {
    movement(suivi, d1, 2, "receipt", "DATE '2041-03-01'", null);
    assertRefusal("QG053", () -> movement(suivi, d1, -1, "delivery", "DATE '2041-06-01'", null));
    movement(suivi, d1, -1, "adjustment", "DATE '2041-06-01'", null);
    assertThat(batchStock("LOT-2041-00001", d1)).as("un ajustement peut sortir un lot périmé").isEqualTo("1");

    String lot = observe("SELECT id FROM stock_batches WHERE batch_number = 'LOT-2041-00001' AND item_id = '" + suivi + "'");
    movement(suivi, d1, 3, "receipt", "DATE '2041-06-01'", null);
    // Le dépôt a 4 en stock (1 + 3) mais le lot choisi n'en a qu'1 : refus du lot, pas du dépôt.
    assertRefusal("QG053", () -> movement(suivi, d1, -2, "adjustment", "DATE '2041-06-01'", lot));
    assertRefusal("QG053", () -> movement(libre, d1, 1, "receipt", "CURRENT_DATE", lot));
    assertRefusal("QG053", () -> asUser("UPDATE items SET tracking_mode = 'none' WHERE id = '" + suivi + "' RETURNING id::text"));
    assertRefusal("QG053", () -> asUser("DELETE FROM stock_batches WHERE id = '" + lot + "' RETURNING id::text"));

    // La fiche article (inventory_catalog) enregistre le suivi et la durée de vie d'un article sans stock.
    asUser("SELECT public.inventory_catalog('save_item', jsonb_build_object('id','" + libre + "','tracking_mode','batch','shelf_life_days',90))::text");
    assertThat(observe("SELECT tracking_mode || ' ' || shelf_life_days FROM items WHERE id = '" + libre + "'")).isEqualTo("batch 90");
  }

  // ─── Outils ───

  /** Mouvement validé inséré par le propriétaire (comme les fonctions de pièces), au nom du magasinier. */
  private void movement(String item, String warehouse, int qty, String type, String date, String batch) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
         var s = c.createStatement()) {
      s.execute("INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,movement_type,quantity,unit_cost,movement_date,reference_type,status,"
          + "created_by,batch_id) VALUES ('" + tenant + "','" + item + "','" + warehouse + "','" + type + "'," + qty + ",100," + date + ",'"
          + type + "','posted','" + admin + "'," + (batch == null ? "NULL" : "'" + batch + "'") + ")");
    }
  }

  private String batchStock(String number, String warehouse) {
    String v = observe("SELECT trim_scale(s.quantity) FROM item_batch_stock s JOIN stock_batches b ON b.id = s.batch_id"
        + " WHERE b.item_id = '" + suivi + "' AND b.batch_number = '" + number + "' AND s.warehouse_id = '" + warehouse + "'");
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
