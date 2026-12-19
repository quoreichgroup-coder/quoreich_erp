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
 * V349 (ST-30) — réservations manuelles et contrôle de disponibilité : avertir inscrit une alerte, bloquer refuse
 * (réservation et confirmation de commande client), sortie sur réservation, annulation motivée, réapprovisionnement.
 */
class ReservationsEtDisponibiliteIT {
  private static final String DB = "qerp_it_reservations";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), admin = uuid();
  private final String depot = uuid(), article = uuid(), client = uuid(), commande = uuid();

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() {
    execute("INSERT INTO tenants(id,name) VALUES ('" + tenant + "','Reservations " + tenant.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, tenant);
    execute("INSERT INTO auth.users(id) VALUES ('" + admin + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + admin + "','" + tenant + "','Magasinier')");
    PostgresFixture.grantRoles(DB, admin, "admin", tenant);
    execute("INSERT INTO inventory_settings(tenant_id,auto_je_on_movement) VALUES ('" + tenant + "',false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET auto_je_on_movement=false;"
        + "INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('" + depot + "','" + tenant + "','R1','Dépôt réservations');"
        + "INSERT INTO items(id,tenant_id,code,name,unit) VALUES ('" + article + "','" + tenant + "','VIS','Vis','u')");
  }

  @Test
  @DisplayName("réserver, avertir, bloquer, sortir sur réservation, annuler, commande client refusée en mode bloquer")
  void reservations() throws Exception {
    owner(10, "receipt", "goods_receipt");
    assertThat(observe("SELECT availability_check FROM inventory_settings WHERE tenant_id = '" + tenant + "'")).isEqualTo("off");
    String first = reserve(6);
    assertThat(observe("SELECT document_number FROM stock_reservations WHERE id = '" + first + "'")).matches("RES-\\d{4}-\\d{5}");

    setting("warn");
    String second = reserve(6);
    assertThat(observe("SELECT trim_scale(free_quantity) || '|' || trim_scale(reserved_quantity) || '|' || trim_scale(shortfall) || '|' || source_kind"
        + " FROM stock_availability_warnings WHERE tenant_id = '" + tenant + "'")).isEqualTo("10|12|2|reservation");

    setting("block");
    assertRefusal("QG057", () -> reserve(1));
    asUser("SELECT stock_reservation('issue', jsonb_build_object('id','" + first + "','quantity',4))::text");
    assertThat(observe("SELECT trim_scale(quantity_on_hand) FROM item_locations WHERE item_id = '" + article + "'")).isEqualTo("6");
    assertThat(observe("SELECT trim_scale(issued_quantity) || '|' || status FROM stock_reservations WHERE id = '" + first + "'")).isEqualTo("4|open");
    assertRefusal("QG057", () -> asUser("SELECT stock_reservation('issue', jsonb_build_object('id','" + first + "','quantity',3))::text"));

    assertRefusal("QG057", () -> asUser("SELECT stock_reservation('cancel', jsonb_build_object('id','" + second + "','reason',''))::text"));
    asUser("SELECT stock_reservation('cancel', jsonb_build_object('id','" + second + "','reason','Besoin reporté'))::text");
    assertThat(observe("SELECT trim_scale(remaining) FROM stock_planning_reservations() WHERE item_id = '" + article + "'"))
        .as("le réapprovisionnement voit le reste de la réservation ouverte").isEqualTo("2");

    // Commande client de 5 : libre 6, déjà réservé 2 → 7 > 6, refusée en mode bloquer.
    execute("INSERT INTO customers(id,tenant_id,name) VALUES ('" + client + "','" + tenant + "','Client');"
        + "INSERT INTO sales_orders(id,tenant_id,customer_id,status,order_date,created_by) VALUES ('" + commande + "','" + tenant + "','" + client + "','draft',CURRENT_DATE,'" + admin + "');"
        + "INSERT INTO so_lines(so_id,item_id,description,quantity,unit_price,warehouse_id) VALUES ('" + commande + "','" + article + "','Vis',5,10,'" + depot + "')");
    assertRefusal("QG057", () -> ownerSql("UPDATE sales_orders SET status = 'confirmed' WHERE id = '" + commande + "'"));
    setting("warn");
    ownerSql("UPDATE sales_orders SET status = 'confirmed' WHERE id = '" + commande + "'");
    assertThat(observe("SELECT count(*) FROM stock_availability_warnings WHERE source_kind = 'sales_order' AND source_id = '" + commande + "'")).isEqualTo("1");
  }

  // ─── Outils ───

  private String reserve(int qty) throws SQLException {
    String json = asUser("SELECT stock_reservation('create', jsonb_build_object('item_id','" + article + "','warehouse_id','" + depot
        + "','quantity'," + qty + ",'needed_date',CURRENT_DATE + 7,'reason','Chantier'))::text");
    return JSON.readTree(json).get("id").asText();
  }

  private void setting(String mode) {
    execute("UPDATE inventory_settings SET availability_check = '" + mode + "' WHERE tenant_id = '" + tenant + "'");
  }

  private void ownerSql(String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
         var s = c.createStatement()) {
      s.execute(sql);
    }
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
