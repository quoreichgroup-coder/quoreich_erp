package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.*;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** V325 : points 1, 2 et 4 de la revue V170 / V180 (audit 43 §7). */
class AchatsRevueV170IT {
  private static final String DATABASE = "qerp_it_achats_revue_v170";
  private final String tenant = id(), actor = id(), supplier = id(), item = id();

  private static String id() { return UUID.randomUUID().toString(); }

  @BeforeAll static void migrate() {
    PostgresFixture.configureContext(DATABASE, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
  }

  @BeforeEach void setup() {
    owner("INSERT INTO tenants(id,name,currency) VALUES ('" + tenant + "','Revue achats','XOF'); INSERT INTO auth.users(id) VALUES ('" + actor + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + actor + "','" + tenant + "','Acheteur')");
    PostgresFixture.completeCompanyFixture(DATABASE, tenant);
    PostgresFixture.grantRoles(DATABASE, actor, "admin", tenant);
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('" + supplier + "','" + tenant + "','Fournisseur');"
        + "INSERT INTO items(id,tenant_id,code,name,item_type) VALUES ('" + item + "','" + tenant + "','" + item + "','Article','stock')");
  }

  @Test void uneCommandeNeCitePlusUneDemandeAnnuleeOuRejetee() throws Exception {
    String draftLine = requisitionLine("draft"), cancelled = requisitionLine("cancelled"), rejected = requisitionLine("rejected");
    String po = order();
    String insert = "INSERT INTO po_lines(po_id,item_id,description,quantity,unit_cost,requisition_line_id) VALUES ('" + po + "','" + item + "','Article',1,10,'";
    assertThat(asUser(insert + draftLine + "') RETURNING requisition_line_id")).as("V170 : brouillon citable").isEqualTo(draftLine);
    assertThatThrownBy(() -> asUser(insert + cancelled + "') RETURNING id"))
        .isInstanceOf(SQLException.class).hasMessageContaining("annulée").satisfies(e -> assertThat(((SQLException) e).getSQLState()).isEqualTo("QG007"));
    assertThatThrownBy(() -> asUser(insert + rejected + "') RETURNING id")).isInstanceOf(SQLException.class).hasMessageContaining("rejetée");
    String line = text("SELECT id FROM po_lines WHERE po_id='" + po + "'");
    assertThatThrownBy(() -> asUser("UPDATE po_lines SET requisition_line_id='" + cancelled + "' WHERE id='" + line + "' RETURNING id"))
        .isInstanceOf(SQLException.class).hasMessageContaining("annulée");
  }

  @Test void leTarifNestRevérifiéQueSiLaLigneChangeDePrix() throws Exception {
    String supplierItem = id(), po = order();
    owner("INSERT INTO supplier_items(id,tenant_id,supplier_id,item_id,unit_price,currency,valid_from,valid_to) VALUES ('" + supplierItem + "','"
        + tenant + "','" + supplier + "','" + item + "',12,'XOF','2026-01-01','2026-12-31');"
        + "UPDATE purchase_orders SET order_date='2026-06-01' WHERE id='" + po + "'");
    // Le tarif se résout dans la session de l'utilisateur (société active).
    String line = asUser("INSERT INTO po_lines(po_id,item_id,description,quantity,unit_cost,price_amount,price_currency,price_source,supplier_item_id) VALUES ('"
        + po + "','" + item + "','Article',1,12,'12','XOF','supplier_item','" + supplierItem + "') RETURNING id");
    // La pièce sort de la période du tarif : seul un changement de prix ou de quantité doit le revérifier.
    owner("UPDATE purchase_orders SET order_date='2027-02-01' WHERE id='" + po + "'");
    assertThat(asUser("UPDATE po_lines SET description='Libellé corrigé' WHERE id='" + line + "' RETURNING price_source")).isEqualTo("supplier_item");
    assertThatThrownBy(() -> asUser("UPDATE po_lines SET quantity=2 WHERE id='" + line + "' RETURNING id"))
        .isInstanceOf(SQLException.class).hasMessageContaining("Tarif incompatible");
  }

  @Test void leBrouillonDeFactureRefuseLEtatHeritePending() throws Exception {
    String invoice = id();
    owner("INSERT INTO ap_invoices(id,tenant_id,invoice_number,supplier_id,due_date,created_by,status,approval_status) VALUES ('"
        + invoice + "','" + tenant + "','HERITE','" + supplier + "',current_date,'" + actor + "','draft','pending')");
    String lines = "[{\"description\":\"Service\",\"quantity\":1,\"unit_price\":5}]";
    assertThatThrownBy(() -> asUser("SELECT save_document_draft('AP','" + invoice + "','" + tenant + "','{}'::jsonb,'" + lines + "'::jsonb)->>'id'"))
        .isInstanceOf(SQLException.class).hasMessageContaining("ne peut plus être modifiée");
    owner("UPDATE ap_invoices SET approval_status='draft' WHERE id='" + invoice + "'");
    assertThat(asUser("SELECT save_document_draft('AP','" + invoice + "','" + tenant + "','{}'::jsonb,'" + lines + "'::jsonb)->>'id'")).isEqualTo(invoice);
  }

  private String requisitionLine(String status) {
    String pr = id(), line = id();
    owner("INSERT INTO purchase_requisitions(id,tenant_id,requested_by,status) VALUES ('" + pr + "','" + tenant + "','" + actor + "','" + status + "');"
        + "INSERT INTO requisition_lines(id,requisition_id,item_id,description,quantity,estimated_unit_cost) VALUES ('" + line + "','" + pr + "','" + item + "','Article',1,10)");
    return line;
  }

  private String order() {
    String po = id();
    owner("INSERT INTO purchase_orders(id,tenant_id,supplier_id,created_by) VALUES ('" + po + "','" + tenant + "','" + supplier + "','" + actor + "')");
    return po;
  }

  private String asUser(String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement claims = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + actor + "\",\"role\":\"authenticated\"}");
        claims.execute();
      }
      try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
        String result = rs.next() ? rs.getString(1) : null;
        c.commit();
        return result;
      } catch (SQLException e) {
        c.rollback();
        throw e;
      }
    }
  }

  private static void owner(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql); }
  private static String text(String sql) { return PostgresFixture.textAsAdmin(DATABASE, sql); }
}
