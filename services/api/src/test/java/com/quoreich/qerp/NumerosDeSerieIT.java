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
 * V344 (STK-LOT, étape 2) — numéros de série : créés par la base ou indiqués, sortie des plus anciens, transfert,
 * retour d'un numéro sorti, refus (quantité non entière, doublon en stock, numéro absent) ; équipement créé à
 * l'entrée dans un dépôt « parc » seulement.
 */
class NumerosDeSerieIT {
  private static final String DB = "qerp_it_series";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), admin = uuid();
  private final String depot = uuid(), autre = uuid(), parc = uuid(), article = uuid(), outil = uuid();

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
        + "INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('" + depot + "','" + tenant + "','S1','Dépôt 1'),('" + autre + "','"
        + tenant + "','S2','Dépôt 2');"
        + "INSERT INTO warehouses(id,tenant_id,code,name,purpose) VALUES ('" + parc + "','" + tenant + "','PARC','Parc outillage','equipment_custody');"
        + "INSERT INTO items(id,tenant_id,code,name,unit,tracking_mode) VALUES ('" + article + "','" + tenant + "','TEL','Téléphone','u','serial');"
        + "INSERT INTO items(id,tenant_id,code,name,unit,tracking_mode,serial_equipment_on_receipt) VALUES ('" + outil + "','" + tenant
        + "','PERC','Perceuse','u','serial',true)");
  }

  @Test
  @DisplayName("numéros créés ou indiqués, sortie des plus anciens, transfert, retour, refus")
  void numeros() throws Exception {
    adjust(article, depot, 2);
    assertThat(observe("SELECT string_agg(serial_number, ',' ORDER BY serial_number) FROM stock_serials WHERE item_id = '" + article + "'"))
        .matches("SN-\\d{4}-00001,SN-\\d{4}-00002");
    owner(article, depot, 1, "{ABC-1}");
    assertRefusal("QG054", () -> owner(article, depot, 1, "{abc-1}"));
    assertRefusal("QG054", () -> owner(article, depot, 2, "{X1}"));

    adjust(article, depot, -1);
    assertThat(observe("SELECT serial_number FROM stock_serials WHERE item_id = '" + article + "' AND status = 'issued'"))
        .as("la sortie prend le plus ancien").endsWith("-00001");
    asUser("SELECT transfer_stock('" + article + "','" + depot + "','" + autre + "',1,'Vers dépôt 2')::text");
    assertThat(observe("SELECT count(*) FROM stock_serials WHERE item_id = '" + article + "' AND warehouse_id = '" + autre + "'"))
        .as("le transfert déplace un numéro").isEqualTo("1");

    owner(article, depot, -1, "{ABC-1}");
    assertThat(observe("SELECT status FROM stock_serials WHERE serial_number = 'ABC-1'")).isEqualTo("issued");
    owner(article, depot, 1, "{ABC-1}");
    assertThat(observe("SELECT status FROM stock_serials WHERE serial_number = 'ABC-1'")).as("retour d'un numéro sorti").isEqualTo("in_stock");
    assertRefusal("QG054", () -> owner(article, depot, -1, "{INCONNU}"));
    assertThat(observe("SELECT count(*) FROM stock_serials WHERE item_id = '" + article + "' AND status = 'in_stock'"))
        .as("numéros en stock = stock de l'article").isEqualTo(observe("SELECT trim_scale(quantity_on_hand) FROM items WHERE id = '" + article + "'"));
  }

  @Test
  @DisplayName("équipement créé à l'entrée dans un parc, pas dans un dépôt de vente")
  void equipementALaReception() throws Exception {
    adjust(outil, parc, 1);
    assertThat(observe("SELECT e.code || ' ' || e.manufacturer_serial || ' ' || e.origin || ' ' || (s.equipment_code = e.code) FROM stock_serials s"
        + " JOIN inventory_equipment e ON e.id = s.equipment_id WHERE s.item_id = '" + outil + "'")).matches("EQ-\\d{6} SN-\\d{4}-00001 stock true");
    adjust(outil, depot, 1);
    assertThat(observe("SELECT count(*) FROM stock_serials WHERE item_id = '" + outil + "' AND equipment_id IS NULL"))
        .as("hors parc : pas d'équipement").isEqualTo("1");
    asUser("SELECT public.inventory_catalog('save_item', jsonb_build_object('id','" + outil + "','serial_equipment_on_receipt', false))::text");
    assertThat(observe("SELECT serial_equipment_on_receipt FROM items WHERE id = '" + outil + "'")).as("option enregistrée par la fiche").isEqualTo("f");
  }

  // ─── Outils ───

  private void adjust(String item, String warehouse, int qty) throws SQLException {
    asUser("SELECT create_stock_adjustment('" + item + "','" + warehouse + "'," + qty + ",100,CURRENT_DATE,'Série')::text");
  }

  /** Mouvement inséré par le propriétaire avec des numéros de série indiqués. */
  private void owner(String item, String warehouse, int qty, String serials) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
         var s = c.createStatement()) {
      s.execute("INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,movement_type,quantity,unit_cost,movement_date,reference_type,status,"
          + "created_by,serial_numbers) VALUES ('" + tenant + "','" + item + "','" + warehouse + "','adjustment'," + qty + ",100,CURRENT_DATE,"
          + "'adjustment','posted','" + admin + "','" + serials + "')");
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
