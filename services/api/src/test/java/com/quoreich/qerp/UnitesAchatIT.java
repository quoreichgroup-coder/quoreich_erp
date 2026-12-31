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
 * V651 — acheter dans l'unité du fournisseur : demande, consultation, commande, réception et facture en cartons, stock et rapprochement en
 * unités, total exactement celui du fournisseur, facteur figé sur la pièce.
 */
class UnitesAchatIT {
  private static final String DB = "qerp_it_unites_achat";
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
  @DisplayName("5 cartons à 7 000 : 60 unités, 35 000 exactement, de la demande à la facture ; un nouveau facteur ne change pas la pièce")
  void deLaDemandeALaFacture() throws Exception {
    String fournisseur = fournisseur("XOF", "7000", "2", "0");
    String prix = prix(fournisseur, "5", carton);
    assertThat(prix).isEqualTo("7000|CT|supplier_item");
    assertThat(prix(fournisseur, "60", null)).isEqualTo("583.333333333333|Unité|supplier_item");
    assertThat(refus(fournisseur, "1", carton)).as("minimum : 2 cartons").isEqualTo("quantity_mismatch");
    assertThat(refus(fournisseur, "30", null)).as("30 unités = 2 cartons et demi").isEqualTo("quantity_mismatch");
    assertThat(refus(fournisseur, "1", palette)).isEqualTo("missing_unit");

    String pr = piece("PR", "{\"description\":\"Eau\",\"supplier_id\":\"" + fournisseur + "\"}", ligne("5", "estimated_unit_cost", "7000",
        ",\"price_amount\":\"7000\",\"price_unit\":\"CT\",\"price_currency\":\"XOF\",\"price_source\":\"supplier_item\",\"supplier_item_id\":\"" + catalogue + "\""));
    assertThat(observe("SELECT trim_scale(quantity) || '|' || estimated_unit_cost || '|' || price_amount || '|' || price_unit || '|' || trim_scale(entry_quantity) || '|' || entry_unit_code || '|' || base_unit_code || '|' || entry_unit_price"
        + " FROM requisition_lines WHERE requisition_id = '" + pr + "'")).isEqualTo("60|583.333333333333|583.333333333333|Unité|5|CT|U|7000");
    assertThat(observe("SELECT trim_scale(estimated_total) FROM purchase_requisitions WHERE id = '" + pr + "'")).isEqualTo("35000");

    save("[{\"unit_id\":\"" + carton + "\",\"numerator\":10}]");
    execute("UPDATE purchase_requisitions SET status = 'approved' WHERE id = '" + pr + "'");
    String po = asUser("SELECT convert_pr_to_po('" + pr + "','" + fournisseur + "')::text");
    assertThat(ligneCommande(po)).as("facteur de la demande, pas le nouveau").isEqualTo("60|5|CT|7000|35000.00");
    assertThat(observe("SELECT trim_scale(total) FROM purchase_orders WHERE id = '" + po + "'")).isEqualTo("35000");
    assertThat(observe("SELECT document_purchase_order_snapshot(o, 'ED')::text FROM purchase_orders o WHERE id = '" + po + "'"))
        .contains("(soit 60 U)", "\"unit\": \"CT\"", "\"quantity\": \"5\"").containsPattern("\"unit_cost\": \"7.000").containsPattern("\"net_amount\": \"35.000");

    execute("UPDATE purchase_orders SET status = 'approved' WHERE id = '" + po + "'");
    String ligne = observe("SELECT id FROM po_lines WHERE po_id = '" + po + "'");
    recevoir(po, "INSERT INTO gr_lines(gr_id,po_line_id,item_id,entry_unit_id,entry_quantity) VALUES ('%s','" + ligne + "','" + article + "','" + carton + "',3) RETURNING id::text");
    assertThat(onHand(depot)).as("3 cartons").isEqualTo("36");
    recevoir(po, "INSERT INTO gr_lines(gr_id,po_line_id,item_id,quantity_received) VALUES ('%s','" + ligne + "','" + article + "',24) RETURNING id::text");
    assertThat(observe("SELECT status FROM purchase_orders WHERE id = '" + po + "'")).as("le reste reçu en unités").isEqualTo("received");
    assertThat(observe("SELECT round(sum(quantity * unit_cost), 2) FROM stock_movements WHERE item_id = '" + article + "'")).isEqualTo("35000.00");

    assertThat(asUser("SELECT trim_scale(remaining) || '|' || trim_scale(entry_quantity) || '|' || entry_unit_code || '|' || entry_unit_price FROM ap_po_lines_to_invoice('" + po + "')")).isEqualTo("60|5|CT|7000");
    String facture = piece("AP", "{\"supplier_id\":\"" + fournisseur + "\",\"po_id\":\"" + po + "\",\"invoice_number\":\"F-1\",\"invoice_date\":\"2026-12-15\",\"due_date\":\"2027-01-15\",\"control_total\":35000}",
        ligne("5", "unit_price", "7000", ",\"po_line_id\":\"" + ligne + "\""));
    assertThat(observe("SELECT trim_scale(quantity) || '|' || trim_scale(entry_quantity) || '|' || net_amount FROM ap_invoice_lines WHERE invoice_id = '" + facture + "'")).isEqualTo("60|5|35000.00");
    execute("UPDATE ap_general_settings SET three_way_match = true WHERE tenant_id = '" + tenant + "'; UPDATE procurement_settings SET three_way_tolerance_amount = 0, three_way_tolerance_pct = 0 WHERE tenant_id = '" + tenant + "'");
    asUser("SELECT ap_invoice_submit('" + facture + "')::text");
    assertThat(observe("SELECT approval_status FROM ap_invoices WHERE id = '" + facture + "'")).as("rapprochement exact sans tolérance").isIn("submitted", "approved", "pending");
  }

  @Test
  @DisplayName("Devise, article de sept unités, brouillon relu et conversions refusées")
  void deviseEtRefus() throws Exception {
    save("[{\"unit_id\":\"" + carton + "\",\"numerator\":7},{\"unit_id\":\"" + demi + "\",\"numerator\":1,\"denominator\":2}]");
    String fournisseur = fournisseur("USD", "100.05", "0", "0");
    String entete = "{\"supplier_id\":\"" + fournisseur + "\",\"order_date\":\"2026-12-01\",\"currency\":\"USD\",\"exchange_rate\":610}";
    String po = piece("PO", entete, ligne("3", "unit_cost", "100.05", ""));
    assertThat(observe("SELECT trim_scale(quantity) || '|' || fx_total || '|' || (SELECT trim_scale(fx_total) FROM purchase_orders WHERE id = po_id) FROM po_lines WHERE po_id = '" + po + "'"))
        .as("3 x 100,05").isEqualTo("21|300.15|300.15");
    asUser("SELECT save_document_draft('PO','" + po + "','" + tenant + "','" + entete + "','[" + ligne("4", "unit_cost", "100.05", "") + "]')::text");
    assertThat(observe("SELECT count(*) || '|' || max(fx_total) FROM po_lines WHERE po_id = '" + po + "'")).isEqualTo("1|400.20");
    asUser("SELECT save_document_draft('PO','" + po + "','" + tenant + "','" + entete + "','[" + ligne("4", "unit_cost", "100.05", "").replace(carton, "") + "]')::text");
    assertThat(observe("SELECT trim_scale(quantity) || '|' || (entry_unit_id IS NULL) || '|' || (entry_quantity IS NULL) FROM po_lines WHERE po_id = '" + po + "'")).as("retour à l'unité de base").isEqualTo("4|true|true");

    assertThat(piece("PO", "{\"supplier_id\":\"" + fournisseur + "\"}", ligne("100", "unit_cost", "1000", ""))).isNotNull();
    assertThat(observe("SELECT round(total, 2) FROM purchase_orders WHERE tenant_id = '" + tenant + "' AND currency IS NULL")).as("1 000 / 7 x 700").isEqualTo("100000.00");
    assertRefusal("QG056", () -> piece("PO", "{\"supplier_id\":\"" + fournisseur + "\"}", ligne("3", "unit_cost", "10", "").replace(carton, demi)));
    assertRefusal("QG056", () -> piece("PO", "{\"supplier_id\":\"" + fournisseur + "\"}", ligne("3", "unit_cost", "10", "").replace(carton, palette)));
    assertRefusal("QG056", () -> piece("PO", "{\"supplier_id\":\"" + fournisseur + "\"}", ligne("3", "unit_cost", "10", "").replace("\"item_id\":\"" + article + "\",", "")));
    assertRefusal("QG056", () -> asUser("UPDATE supplier_items SET unit_id = '" + palette + "' WHERE id = '" + catalogue + "' RETURNING id::text"));
  }

  @Test
  @DisplayName("Consultation en cartons et réapprovisionnement arrondi au carton entier")
  void consultationEtReapprovisionnement() throws Exception {
    save("[{\"unit_id\":\"" + carton + "\",\"numerator\":12}]");
    String fournisseur = fournisseur("XOF", "7000", "0", "0");
    String pr = piece("PR", "{\"description\":\"Eau\"}", ligne("5", "estimated_unit_cost", "7000", ""));
    execute("UPDATE purchase_requisitions SET status = 'approved' WHERE id = '" + pr + "'; INSERT INTO rfq_settings(tenant_id,award_second_person) VALUES ('" + tenant + "',false) ON CONFLICT (tenant_id) DO UPDATE SET award_second_person=false");
    String dp = asUser("SELECT create_rfq('Eau','" + pr + "')::text");
    asUser("SELECT rfq_send('" + dp + "')::text");
    String ligneDp = observe("SELECT id FROM rfq_lines WHERE rfq_id = '" + dp + "'");
    asUser("SELECT record_rfq_quote('" + dp + "','" + fournisseur + "','[{\"line_id\":\"" + ligneDp + "\",\"unit_price\":6900}]')::text");
    assertThat(asUser("SELECT trim_scale(quantity) || '|' || entry_unit_code || '|' || trim_scale(unit_price_base) || '|' || trim_scale(amount_base) FROM rfq_comparison WHERE rfq_id = '" + dp + "'")).isEqualTo("5|CT|6900|34500");
    asUser("SELECT award_rfq('" + dp + "','[{\"line_id\":\"" + ligneDp + "\",\"supplier_id\":\"" + fournisseur + "\"}]')::text");
    assertThat(ligneCommande(observe("SELECT po_id FROM rfq_awards WHERE rfq_id = '" + dp + "'"))).isEqualTo("60|5|CT|6900|34500.00");

    execute("UPDATE purchase_orders SET status = 'cancelled' WHERE tenant_id = '" + tenant + "'");
    asUser("INSERT INTO item_replenishment_rules(tenant_id,item_id,method,reorder_point,order_qty) VALUES ('" + tenant + "','" + article + "','reorder_point',10,50) RETURNING id::text");
    asUser("SELECT generate_replenishment_proposals()::text");
    assertThat(observe("SELECT trim_scale(quantity) || '|' || trim_scale(entry_quantity) || '|' || entry_unit_code || '|' || price_amount FROM replenishment_proposals WHERE tenant_id = '" + tenant + "'"))
        .as("50 demandés, 5 cartons proposés").isEqualTo("60|5|CT|583.333333333333");
    asUser("SELECT convert_replenishment_proposals(ARRAY(SELECT id FROM replenishment_proposals WHERE tenant_id = '" + tenant + "'))::text");
    assertThat(observe("SELECT trim_scale(l.quantity) || '|' || trim_scale(l.entry_quantity) || '|' || l.entry_unit_price || '|' || trim_scale(h.estimated_total) FROM requisition_lines l JOIN purchase_requisitions h ON h.id = l.requisition_id"
        + " WHERE h.tenant_id = '" + tenant + "' AND l.price_source = 'supplier_item'")).isEqualTo("60|5|7000|35000");
  }

  // ─── Outils ───

  private String catalogue;

  private String fournisseur(String devise, String prix, String minimum, String multiple) throws SQLException {
    if ("0".equals(observe("SELECT count(*) FROM item_units WHERE item_id = '" + article + "'"))) save("[{\"unit_id\":\"" + carton + "\",\"numerator\":12,\"purchase_default\":true}]");
    String id = uuid(); catalogue = uuid();
    execute("INSERT INTO suppliers(id,tenant_id,name,status) VALUES ('" + id + "','" + tenant + "','Brasserie','active')");
    asUser("INSERT INTO supplier_items(id,tenant_id,supplier_id,item_id,unit_id,unit_price,currency,min_order_qty,order_multiple,is_preferred) VALUES ('" + catalogue + "','" + tenant + "','" + id + "','" + article + "','"
        + carton + "'," + prix + ",'" + devise + "'," + minimum + "," + multiple + ",true) RETURNING id::text");
    return id;
  }

  private String prix(String fournisseur, String quantite, String unit) throws SQLException {
    return asUser("SELECT (r->>'amount') || '|' || (r->>'unit') || '|' || (r->>'source') FROM resolve_item_price('" + article + "','purchase','" + fournisseur + "','XOF',CURRENT_DATE," + quantite + "," + (unit == null ? "NULL" : "'" + unit + "'") + ") r");
  }

  private String refus(String fournisseur, String quantite, String unit) throws SQLException {
    return asUser("SELECT r->>'reason' FROM resolve_item_price('" + article + "','purchase','" + fournisseur + "','XOF',CURRENT_DATE," + quantite + "," + (unit == null ? "NULL" : "'" + unit + "'") + ") r");
  }

  private String ligne(String quantite, String colonne, String prix, String suite) {
    return "{\"item_id\":\"" + article + "\",\"entry_unit_id\":\"" + carton + "\",\"description\":\"Eau\",\"quantity\":" + quantite + ",\"" + colonne + "\":" + prix + suite + "}";
  }

  private String piece(String kind, String entete, String lignes) throws SQLException {
    return asUser("SELECT save_document_draft('" + kind + "',NULL,'" + tenant + "','" + entete + "','[" + lignes + "]')->>'id'");
  }

  private String ligneCommande(String po) {
    return observe("SELECT trim_scale(quantity) || '|' || trim_scale(entry_quantity) || '|' || entry_unit_code || '|' || trim_scale(entry_unit_price) || '|' || round(total, 2) FROM po_lines WHERE po_id = '" + po + "'");
  }

  private void recevoir(String po, String insertion) throws SQLException {
    String gr = asUser("INSERT INTO goods_receipts(tenant_id,po_id,received_by,warehouse_id,status) VALUES ('" + tenant + "','" + po + "','" + admin + "','" + depot + "','pending') RETURNING id::text");
    asUser(insertion.formatted(gr));
    asUser("UPDATE goods_receipts SET status = 'completed' WHERE id = '" + gr + "' RETURNING id::text");
  }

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
