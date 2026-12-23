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
 * V371 (ST-26) — emplacement choisi sur une ligne de réception (rangement) et sur une ligne de livraison
 * (prélèvement) ; refus d'un emplacement d'un autre dépôt ; sans choix, les règles R1 / R2 de V342 restent.
 */
class EmplacementsReceptionLivraisonIT {
  private static final String DB = "qerp_it_emplacements_rl";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), admin = uuid();
  private final String depot = uuid(), autre = uuid(), article = uuid(), article2 = uuid();
  private final String reception = uuid(), a01 = uuid(), a02 = uuid();
  private final String fournisseur = uuid(), commande = uuid(), ligneCommande = uuid();
  private final String client = uuid(), commandeClient = uuid(), ligneClient = uuid();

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
  @DisplayName("réception rangée dans l'emplacement choisi, livraison prélevée dans l'emplacement choisi")
  void receptionEtLivraisonParEmplacement() throws Exception {
    asUser("UPDATE warehouses SET bin_managed = true, receiving_bin_id = '" + reception + "' WHERE id = '" + depot + "' RETURNING id::text");
    execute("INSERT INTO suppliers(id,tenant_id,name,currency) VALUES ('" + fournisseur + "','" + tenant + "','Fournisseur','XOF');"
        + "INSERT INTO purchase_orders(id,tenant_id,po_number,supplier_id,created_by,supply_type,status) VALUES ('" + commande + "','"
        + tenant + "','X','" + fournisseur + "','" + admin + "','local','approved');"
        + "INSERT INTO po_lines(id,po_id,item_id,description,quantity,unit_cost) VALUES ('" + ligneCommande + "','" + commande + "','"
        + article + "','Vis',10,5)");

    // Réception : 6 dans A02 (choisi), 4 sans emplacement → zone de réception (R1, pas d'emplacement fixe).
    String gr = asUser("INSERT INTO goods_receipts(tenant_id,po_id,received_by,warehouse_id,status) VALUES ('" + tenant + "','" + commande
        + "','" + admin + "','" + depot + "','pending') RETURNING id::text");
    assertRefusal("QG052", () -> asUser("INSERT INTO gr_lines(gr_id,po_line_id,item_id,quantity_received,bin_id) VALUES ('" + gr + "','"
        + ligneCommande + "','" + article + "',1,'" + uuid() + "') RETURNING id::text"));
    asUser("INSERT INTO gr_lines(gr_id,po_line_id,item_id,quantity_received,bin_id) VALUES ('" + gr + "','" + ligneCommande + "','"
        + article + "',6,'" + a02 + "'),('" + gr + "','" + ligneCommande + "','" + article + "',4,NULL) RETURNING id::text");
    asUser("UPDATE goods_receipts SET status = 'completed' WHERE id = '" + gr + "' RETURNING id::text");
    assertThat(bin(a02, article)).isEqualTo("6");
    assertThat(bin(reception, article)).isEqualTo("4");
    assertThat(observe("SELECT string_agg(coalesce(b.code,'-'), ',' ORDER BY m.quantity DESC) FROM stock_movements m"
        + " LEFT JOIN warehouse_bins b ON b.id = m.bin_id WHERE m.reference_id = '" + gr + "'"))
        .as("le mouvement garde l'emplacement choisi ; sans choix, R1 range sans le recopier (V342)").isEqualTo("A02,-");

    // Livraison : 3 prélevés dans A02 (choisi) alors que la règle FIFO aurait pu prendre ailleurs.
    execute("INSERT INTO customers(id,tenant_id,name) VALUES ('" + client + "','" + tenant + "','Client');"
        + "INSERT INTO sales_orders(id,tenant_id,customer_id,status,order_date,created_by) VALUES ('" + commandeClient + "','" + tenant
        + "','" + client + "','confirmed',CURRENT_DATE,'" + admin + "');"
        + "INSERT INTO so_lines(id,so_id,item_id,description,quantity,unit_price) VALUES ('" + ligneClient + "','" + commandeClient + "','"
        + article + "','Vis',5,10)");
    assertRefusal("QG052", () -> asUser("SELECT post_delivery('" + commandeClient + "', jsonb_build_array(jsonb_build_object('so_line_id','"
        + ligneClient + "','quantity',1,'bin_id','" + a01 + "','warehouse_id','" + autre + "')))::text"));
    String dn = asUser("SELECT post_delivery('" + commandeClient + "', jsonb_build_array(jsonb_build_object('so_line_id','" + ligneClient
        + "','quantity',3,'bin_id','" + a02 + "')))::text");
    assertThat(bin(a02, article)).isEqualTo("3");
    assertThat(bin(reception, article)).isEqualTo("4");
    assertThat(observe("SELECT b.code FROM dn_lines l JOIN warehouse_bins b ON b.id = l.bin_id WHERE l.dn_id = '" + dn + "'")).isEqualTo("A02");
    assertThat(observe("SELECT warehouse_id::text FROM stock_movements WHERE reference_id = '" + dn + "'"))
        .as("l'emplacement fixe le dépôt de sortie").isEqualTo(depot);

    // V452 : le retour client revient dans le dépôt et l'emplacement de la sortie, choisi ou automatique.
    execute("DELETE FROM ar_invoices WHERE dn_id = '" + dn + "'");
    String ligne = observe("SELECT id::text FROM dn_lines WHERE dn_id = '" + dn + "'");
    String retour = asUser("SELECT create_customer_return('" + dn + "', 'Erreur de référence', CURRENT_DATE, jsonb_build_array(jsonb_build_object("
        + "'dn_line_id', '" + ligne + "', 'quantity', 1)), false)::text");
    assertThat(bin(a02, article)).as("retour dans l'emplacement de prélèvement").isEqualTo("4");
    assertThat(observe("SELECT warehouse_id::text FROM stock_movements WHERE reference_id = '" + retour + "'")).isEqualTo(depot);

    String auto = asUser("SELECT post_delivery('" + commandeClient + "', jsonb_build_array(jsonb_build_object('so_line_id','" + ligneClient
        + "','quantity',1)))::text");
    String avant = observe("SELECT trim_scale(sum(quantity)) FROM item_bin_stock WHERE item_id = '" + article + "'");
    execute("DELETE FROM ar_invoices WHERE dn_id = '" + auto + "'");
    String ligneAuto = observe("SELECT id::text FROM dn_lines WHERE dn_id = '" + auto + "'");
    String retourAuto = asUser("SELECT create_customer_return('" + auto + "', 'Colis refusé', CURRENT_DATE, jsonb_build_array(jsonb_build_object("
        + "'dn_line_id', '" + ligneAuto + "', 'quantity', 1)), false)::text");
    assertThat(observe("SELECT warehouse_id::text FROM stock_movements WHERE reference_id = '" + retourAuto + "'"))
        .as("sortie sans emplacement choisi : le retour revient dans le même dépôt").isEqualTo(depot);
    assertThat(observe("SELECT trim_scale(sum(quantity) - " + avant + ") FROM item_bin_stock WHERE item_id = '" + article + "'"))
        .as("l'unité retournée est rangée dans un emplacement du dépôt").isEqualTo("1");
  }

  @Test
  @DisplayName("V373 : une structure d'emplacements vérifie les codes et se fige dès le premier emplacement")
  void structureEmplacementsFigee() throws Exception {
    String structure = asUser("INSERT INTO code_structures(tenant_id,object_kind,code,label,edit_mask,level_ends,level_names) VALUES ('"
        + tenant + "','warehouse_bin','ALLEE','Allée et niveau','ANN-N','{3,5}','{Allée,Niveau}') RETURNING id::text");
    // Pas encore utilisée : le masque se corrige librement.
    asUser("UPDATE code_structures SET edit_mask = 'ANN-N' WHERE id = '" + structure + "' RETURNING id::text");
    assertRefusal("QG051", () -> asUser("INSERT INTO warehouse_bins(tenant_id,warehouse_id,code,structure_id) VALUES ('" + tenant + "','"
        + depot + "','B1','" + structure + "') RETURNING id::text"));
    asUser("INSERT INTO warehouse_bins(tenant_id,warehouse_id,code,structure_id) VALUES ('" + tenant + "','" + depot + "','B03-2','"
        + structure + "') RETURNING id::text");
    assertRefusal("QG051", () -> asUser("UPDATE code_structures SET edit_mask = 'ANNN-N', level_ends = '{4,6}' WHERE id = '"
        + structure + "' RETURNING id::text"));
    assertThat(asUser("UPDATE code_structures SET label = 'Allée / niveau' WHERE id = '" + structure + "' RETURNING label"))
        .as("le libellé reste modifiable").isEqualTo("Allée / niveau");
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
