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
 * V811 : corrections de l'audit des Stocks. Sortie sur réservation avec motifs en liste, lot périmé qui peut être
 * détruit, lot et numéro de série choisis à l'ajustement et au rebut, clôture après deux transferts d'une même
 * transaction, messages du mouvement d'immobilisation.
 */
class AuditStocksIT {
  private static final String DB = "qerp_it_audit_stocks";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), admin = uuid();
  private final String d1 = uuid(), d2 = uuid(), d3 = uuid(), libre = uuid(), lots = uuid(), series = uuid();

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() {
    execute("INSERT INTO tenants(id,name) VALUES ('" + tenant + "','Audit stocks " + tenant.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, tenant);
    execute("INSERT INTO auth.users(id) VALUES ('" + admin + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + admin + "','" + tenant + "','Magasinier')");
    PostgresFixture.grantRoles(DB, admin, "admin", tenant);
    execute("INSERT INTO inventory_settings(tenant_id,auto_je_on_movement) VALUES ('" + tenant + "',false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET auto_je_on_movement=false;"
        + "INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('" + d1 + "','" + tenant + "','D1','Dépôt 1'),('" + d2 + "','"
        + tenant + "','D2','Dépôt 2'),('" + d3 + "','" + tenant + "','D3','Dépôt 3');"
        + "INSERT INTO items(id,tenant_id,code,name,unit,tracking_mode,shelf_life_days) VALUES ('" + libre + "','" + tenant
        + "','SEL','Sel','u','none',NULL),('" + lots + "','" + tenant + "','LAIT','Lait','u','batch',10),('" + series + "','" + tenant
        + "','TEL','Téléphone','u','serial',NULL)");
  }

  @Test
  @DisplayName("une sortie sur réservation passe quand la société impose un motif de la liste ; l'ajustement direct reste refusé")
  void reservationAvecMotifsEnListe() throws Exception {
    ajuster(libre, d1, 10, "CURRENT_DATE");
    regler("adjustment_reason_from_list = true");
    assertRefusal("QG015", () -> ajuster(libre, d1, -1, "CURRENT_DATE"));
    sortirReservation(reserver(libre, 4), 4);
    assertThat(stock(libre)).isEqualTo("6");
    assertRefusal("QG015", () -> ajuster(libre, d1, -1, "CURRENT_DATE"));
  }

  @Test
  @DisplayName("lots périmés bloqués partout : rebut, ajustement négatif et écart d'inventaire passent ; transfert, réservation et livraison non")
  void lotPerimeDetruit() throws Exception {
    ajuster(lots, d1, 10, "CURRENT_DATE - 60");
    regler("expired_batch_policy = 'block_all'");
    assertRefusal("QG053", () -> asUser("SELECT transfer_stock('" + lots + "','" + d1 + "','" + d2 + "',1,'Essai')::text"));
    String reservation = reserver(lots, 1);
    assertRefusal("QG053", () -> sortirReservation(reservation, 1));
    for (String type : new String[] {"delivery", "production_issue", "maintenance_issue"}) {
      assertRefusal("QG053", () -> mouvement(type, type, -1));
    }

    ajuster(lots, d1, -2, "CURRENT_DATE");
    asUser("SELECT change_stock_type('" + lots + "','" + d1 + "',3,'unrestricted','blocked','Périmé')::text");
    asUser("SELECT scrap_restricted_stock('" + lots + "','" + d1 + "',3,'blocked','Périmé')::text");
    mouvement("adjustment", "inventory_count_campaign", -1);
    assertThat(stock(lots)).isEqualTo("4");
  }

  @Test
  @DisplayName("le lot choisi sort à l'ajustement et au rebut ; sans choix, la péremption la plus proche ; refus hors du lot")
  void lotChoisi() throws Exception {
    ajuster(lots, d1, 10, "CURRENT_DATE - 3");
    ajuster(lots, d1, 10, "CURRENT_DATE - 1");
    String ancien = lot("ASC"), recent = lot("DESC");
    ajuster(lots, d1, -2, "CURRENT_DATE");
    assertThat(reste(ancien) + "/" + reste(recent)).as("sans choix : FEFO").isEqualTo("8/10");
    asUser("SELECT create_stock_adjustment('" + lots + "','" + d1 + "',-4,0,CURRENT_DATE,'Sac percé',_batch_id => '" + recent + "')::text");
    assertThat(reste(ancien) + "/" + reste(recent)).isEqualTo("8/6");
    asUser("SELECT change_stock_type('" + lots + "','" + d1 + "',1,'unrestricted','blocked','Abîmé')::text");
    asUser("SELECT scrap_restricted_stock('" + lots + "','" + d1 + "',1,'blocked','Abîmé',_batch_id => '" + recent + "')::text");
    assertThat(reste(ancien) + "/" + reste(recent)).isEqualTo("8/5");

    assertRefusal("QG053", () -> asUser("SELECT create_stock_adjustment('" + lots + "','" + d1 + "',-6,0,CURRENT_DATE,'Trop',_batch_id => '"
        + recent + "')::text"));
    assertRefusal("QG015", () -> asUser("SELECT create_stock_adjustment('" + lots + "',NULL,-1,0,CURRENT_DATE,'Sans dépôt',_batch_id => '"
        + recent + "')::text"));
  }

  @Test
  @DisplayName("le numéro de série choisi sort à l'ajustement et au rebut")
  void numeroDeSerieChoisi() throws Exception {
    ajuster(series, d1, 3, "CURRENT_DATE");
    String dernier = numero("DESC");
    asUser("SELECT create_stock_adjustment('" + series + "','" + d1 + "',-1,0,CURRENT_DATE,'Vol',_serial_numbers => ARRAY['" + dernier + "'])::text");
    assertThat(statut(dernier)).isEqualTo("issued");
    String suivant = numero("DESC"), premier = numero("ASC");
    assertRefusal("QG054", () -> asUser("SELECT create_stock_adjustment('" + series + "','" + d1
        + "',-2,0,CURRENT_DATE,'Vol',_serial_numbers => ARRAY['" + suivant + "'])::text"));
    asUser("SELECT change_stock_type('" + series + "','" + d1 + "',1,'unrestricted','blocked','Écran cassé')::text");
    asUser("SELECT scrap_restricted_stock('" + series + "','" + d1 + "',1,'blocked','Écran cassé',_serial_numbers => ARRAY['" + suivant + "'])::text");
    assertThat(statut(suivant) + "/" + statut(premier)).isEqualTo("issued/in_stock");
  }

  @Test
  @DisplayName("deux transferts enregistrés dans la même transaction ne bloquent plus le calcul de la clôture")
  void clotureApresDeuxTransferts() throws Exception {
    ajuster(libre, d1, 10, "CURRENT_DATE - 60");
    ajuster(libre, d2, 10, "CURRENT_DATE - 59");
    execute("SELECT set_config('request.jwt.claims','{\"sub\":\"" + admin + "\"}',true);"
        + "SELECT inventory_transfer_pair('" + tenant + "','" + libre + "','" + d1 + "','" + d3 + "',10,CURRENT_DATE - 50,'Essai');"
        + "SELECT inventory_transfer_pair('" + tenant + "','" + libre + "','" + d2 + "','" + d3 + "',10,CURRENT_DATE - 50,'Essai')");
    assertThat(observe("SELECT count(DISTINCT created_at) FROM stock_movements WHERE item_id = '" + libre + "' AND reference_type = 'stock_transfer'"))
        .as("même heure pour les deux transferts").isEqualTo("1");
    assertThat(observe("SELECT jsonb_array_length(inventory_month_end_replay('" + tenant + "', CURRENT_DATE - 45, '" + libre + "')->'lines')"))
        .isEqualTo("1");
  }

  @Test
  @DisplayName("refus d'un mouvement d'immobilisation : message lisible")
  void messageImmobilisation() {
    assertThatThrownBy(() -> asUser("SELECT record_asset_movement('" + uuid() + "',CURRENT_DATE,'Atelier',NULL,NULL,'" + uuid() + "')::text"))
        .hasMessageContaining("Droit insuffisant ou société sélectionnée différente");
    assertThat(observe("SELECT count(*) FROM pg_proc WHERE prosrc LIKE '%Ã©%'")).isEqualTo("0");
  }

  // ─── Outils ───

  private void ajuster(String item, String depot, int qty, String date) throws SQLException {
    asUser("SELECT create_stock_adjustment('" + item + "','" + depot + "'," + qty + ",100," + date + ",'Essai')::text");
  }

  private String reserver(String item, int qty) throws SQLException {
    return asUser("SELECT stock_reservation('create', jsonb_build_object('item_id','" + item + "','warehouse_id','" + d1 + "','quantity'," + qty
        + ",'needed_date',CURRENT_DATE,'reason','Chantier'))->>'id'");
  }

  private void sortirReservation(String id, int qty) throws SQLException {
    asUser("SELECT stock_reservation('issue', jsonb_build_object('id','" + id + "','quantity'," + qty + "))::text");
  }

  private void regler(String set) {
    execute("UPDATE inventory_settings SET " + set + " WHERE tenant_id = '" + tenant + "'");
  }

  /** Mouvement inséré par le propriétaire, comme le font les fonctions des pièces. */
  private void mouvement(String type, String reference, int qty) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
         var s = c.createStatement()) {
      s.execute("INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,movement_type,quantity,unit_cost,movement_date,reference_type,status,"
          + "created_by) VALUES ('" + tenant + "','" + lots + "','" + d1 + "','" + type + "'," + qty + ",100,CURRENT_DATE,'" + reference
          + "','posted','" + admin + "')");
    }
  }

  private String stock(String item) { return observe("SELECT trim_scale(quantity_on_hand) FROM items WHERE id = '" + item + "'"); }
  private String lot(String order) { return observe("SELECT id FROM stock_batches WHERE item_id = '" + lots + "' ORDER BY expiry_date " + order + " LIMIT 1"); }
  private String reste(String lot) { return observe("SELECT trim_scale(quantity) FROM item_batch_stock WHERE batch_id = '" + lot + "'"); }
  private String statut(String numero) {
    return observe("SELECT status FROM stock_serials WHERE item_id = '" + series + "' AND serial_number = '" + numero + "'");
  }
  private String numero(String order) {
    return observe("SELECT serial_number FROM stock_serials WHERE item_id = '" + series + "' AND status = 'in_stock' ORDER BY serial_number "
        + order + " LIMIT 1");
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
