package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * V618 — solder le reliquat d'une commande fournisseur : le reste n'est plus attendu ni engagé nulle part,
 * le reçu reste facturable et engagé, et la réouverture remet tout en l'état.
 */
@SpringBootTest
class SoldeCommandeFournisseurIT {

  private static final String DATABASE = "qerp_it_solde_commande";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String LECTEUR = "aaaaaaaa-0000-0000-0000-000000006181";
  private static final String FOURNISSEUR = "00000000-0000-0000-0000-0000000f0618";
  private static final String ENGAGE = "SELECT budget_committed('" + A + "', '601', '2020-01-01', '2099-12-31')::text";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    owner("INSERT INTO auth.users (id) VALUES ('" + LECTEUR + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + LECTEUR + "', '" + A + "', 'Lecteur') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + FOURNISSEUR + "', '" + A + "', 'Fournisseur V618') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO procurement_settings (tenant_id) VALUES ('" + A + "') ON CONFLICT (tenant_id) DO NOTHING;"
        + "UPDATE procurement_settings SET grni_on_receipt = false, require_gr_before_ap = true, three_way_tolerance_pct = 0, three_way_tolerance_amount = 0"
        + " WHERE tenant_id = '" + A + "';"
        + "UPDATE ap_general_settings SET three_way_match = true WHERE tenant_id = '" + A + "';"
        + "INSERT INTO budget_settings (tenant_id, control_mode) VALUES ('" + A + "', 'off') ON CONFLICT (tenant_id) DO UPDATE SET control_mode = 'off'");
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, LECTEUR, "viewer", A);
  }

  @Test
  @DisplayName("Livrée en partie : le reliquat soldé n'est plus attendu, prévu ni engagé ; le reçu le reste")
  void solder() throws SQLException {
    String item = article();
    Commande c = commande(item, 10, 100);
    owner("UPDATE purchase_orders SET total = 1000 WHERE id = '" + c.id + "'");
    recevoir(c, "4");
    double avant = nombre(ENGAGE);
    assertThat(prevu(item)).isEqualTo("6");
    assertThat(suivi(c)).isEqualTo("6 600.00");

    assertThatThrownBy(() -> asUser(LECTEUR, solde(c, "Rupture"))).hasMessageContaining("Droit insuffisant");
    assertThatThrownBy(() -> asUser(ADMIN, solde(c, "  "))).hasMessageContaining("Motif du solde obligatoire");
    PostgresFixture.grantRoles(DATABASE, PostgresFixture.BETA_USER, "admin", PostgresFixture.BETA_TENANT);
    assertThatThrownBy(() -> asUser(PostgresFixture.BETA_USER, solde(c, "Rupture"))).hasMessageContaining("introuvable");
    assertThatThrownBy(() -> asUser(ADMIN, "UPDATE po_lines SET quantity_closed = 6 WHERE id = '" + c.ligne + "' RETURNING id::text"))
        .hasMessageContaining("reliquat se solde");

    asUser(ADMIN, solde(c, "Rupture chez le fournisseur"));
    assertThat(texte("SELECT status || ' ' || total FROM purchase_orders WHERE id = '" + c.id + "'")).as("pièce inchangée").isEqualTo("received 1000.00");
    assertThat(prevu(item)).isEqualTo("0");
    assertThat(suivi(c)).isNull();
    assertThat(avant - nombre(ENGAGE)).as("seul le non-livré est libéré, GRNI éteint").isEqualTo(600);
    assertThat(texte("SELECT event || ' ' || reason || ' ' || (details->0->>'quantity') || ' ' || created_by FROM purchase_order_followup_log WHERE po_id = '" + c.id + "'"))
        .isEqualTo("closed Rupture chez le fournisseur 6 " + ADMIN);
    assertThatThrownBy(() -> recevoir(c, "1")).hasMessageContaining("received");
    assertThatThrownBy(() -> asUser(ADMIN, solde(c, "Encore"))).hasMessageContaining("non soldée");

    assertThatThrownBy(() -> facturer(c, "5")).as("jamais plus que le reçu").isInstanceOf(SQLException.class);
    String f = facturer(c, "4");
    assertThat(texte("SELECT approval_status FROM ap_invoices WHERE id = '" + f + "'")).isEqualTo("submitted");
    owner("SET session_replication_role = replica; UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = '" + f + "'");
    assertThat(avant - nombre(ENGAGE)).as("facturée : plus rien d'engagé").isEqualTo(1000);
  }

  @Test
  @DisplayName("Rouvrir : motif obligatoire, le reliquat est de nouveau attendu ; refusé si le budget libéré a été consommé")
  void rouvrir() throws SQLException {
    String item = article();
    Commande c = commande(item, 10, 100);
    recevoir(c, "4");
    assertThatThrownBy(() -> asUser(ADMIN, rouvre(c, "Erreur"))).hasMessageContaining("aucun reliquat soldé");
    asUser(ADMIN, solde(c, "Rupture"));
    assertThatThrownBy(() -> asUser(ADMIN, rouvre(c, ""))).hasMessageContaining("Motif de réouverture obligatoire");
    assertThatThrownBy(() -> asUser(LECTEUR, rouvre(c, "Erreur"))).hasMessageContaining("Droit insuffisant");

    String budget = UUID.randomUUID().toString();
    owner("SET session_replication_role = replica; INSERT INTO budgets (id, tenant_id, name, fiscal_year, scenario, total_amount, status, is_control, created_by) VALUES ('"
        + budget + "', '" + A + "', 'Budget V618', '2031', 'base', 0, 'approved', true, '" + ADMIN + "');"
        + "INSERT INTO budget_lines (tenant_id, budget_id, gl_account_id, period, planned_amount) VALUES ('" + A + "', '" + budget
        + "', (SELECT id FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '601'), '2031', 500);"
        + "UPDATE purchase_orders SET order_date = '2031-03-01' WHERE id = '" + c.id + "';"
        + "UPDATE budget_settings SET control_mode = 'block' WHERE tenant_id = '" + A + "'");
    assertThatThrownBy(() -> asUser(ADMIN, rouvre(c, "Le fournisseur livrera"))).hasMessageContaining("Budget").hasMessageContaining("rouvert");
    assertThat(texte("SELECT status FROM purchase_orders WHERE id = '" + c.id + "'")).as("refus sans effet").isEqualTo("received");
    owner("UPDATE budget_settings SET control_mode = 'off' WHERE tenant_id = '" + A + "'");

    asUser(ADMIN, rouvre(c, "Le fournisseur livrera"));
    assertThat(texte("SELECT status FROM purchase_orders WHERE id = '" + c.id + "'")).isEqualTo("partially_received");
    assertThat(prevu(item)).isEqualTo("6");
    recevoir(c, "6");
    assertThat(texte("SELECT status FROM purchase_orders WHERE id = '" + c.id + "'")).isEqualTo("received");
  }

  @Test
  @DisplayName("Par ligne : la commande reste ouverte tant qu'une autre ligne attend ; sans réception, on annule au lieu de solder")
  void parLigne() throws SQLException {
    Commande c = commande(article(), 10, 100);
    assertThatThrownBy(() -> asUser(ADMIN, solde(c, "Abandon"))).hasMessageContaining("rien n'a été reçu");
    String l2 = UUID.randomUUID().toString();
    owner("INSERT INTO po_lines (id, po_id, description, quantity, unit_cost) VALUES ('" + l2 + "', '" + c.id + "', 'Sable', 5, 20)");
    asUser(ADMIN, "SELECT close_purchase_order('" + c.id + "', 'Article arrêté', ARRAY['" + l2 + "']::uuid[])::text");
    assertThat(texte("SELECT status FROM purchase_orders WHERE id = '" + c.id + "'")).isEqualTo("approved");
    assertThatThrownBy(() -> recevoir(new Commande(c.id, l2, c.depot), "1")).hasMessageContaining("reliquat de 5 est soldé");
    recevoir(c, "10");
    assertThat(texte("SELECT status FROM purchase_orders WHERE id = '" + c.id + "'")).as("ligne soldée non attendue").isEqualTo("received");
    Commande autre = commande(article(), 1, 1);
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT close_purchase_order('" + autre.id + "', 'X', ARRAY['" + l2 + "']::uuid[])::text")).hasMessageContaining("étrangère");
  }

  @Test
  @DisplayName("Un retour avec remplacement après le solde rouvre seulement la quantité à remplacer")
  void retourApresSolde() throws SQLException {
    Commande c = commande(article(), 10, 100);
    recevoir(c, "4");
    asUser(ADMIN, solde(c, "Rupture"));
    asUser(ADMIN, "SELECT create_supplier_return((SELECT id FROM goods_receipts WHERE po_id = '" + c.id + "'), 'Défaut', CURRENT_DATE,"
        + " jsonb_build_array(jsonb_build_object('gr_line_id', (SELECT l.id FROM gr_lines l WHERE l.po_line_id = '" + c.ligne + "'), 'quantity', 1)), true)::text");
    assertThat(suivi(c)).isEqualTo("1 100.00");
    recevoir(c, "1");
    assertThat(texte("SELECT status FROM purchase_orders WHERE id = '" + c.id + "'")).isEqualTo("received");
  }

  @Test
  @DisplayName("Commande issue d'une demande, en devise : le solde passe tous les déclencheurs et la demande ne redevient pas à acheter")
  void demandeEtDevise() throws SQLException {
    String pr = UUID.randomUUID().toString();
    String item = article();
    owner("INSERT INTO purchase_requisitions (id, tenant_id, requested_by, description, status) VALUES ('" + pr + "', '" + A + "', '" + ADMIN + "', 'Besoin V618', 'draft');"
        + "INSERT INTO requisition_lines (requisition_id, item_id, description, quantity, estimated_unit_cost) VALUES ('" + pr + "', '" + item + "', 'Ciment', 10, 65595.70);"
        + "UPDATE purchase_requisitions SET status = 'approved' WHERE id = '" + pr + "'");
    String po = asUser(ADMIN, "SELECT convert_pr_to_po('" + pr + "', '" + FOURNISSEUR + "')::text");
    String depot = UUID.randomUUID().toString();
    owner("INSERT INTO warehouses (id, tenant_id, code, name) VALUES ('" + depot + "', '" + A + "', 'D" + depot.substring(0, 6) + "', 'Dépôt V618');"
        + "UPDATE purchase_orders SET currency = 'EUR', warehouse_id = '" + depot + "' WHERE id = '" + po + "';"
        + "UPDATE po_lines SET fx_unit_cost = 100 WHERE po_id = '" + po + "';"
        + "UPDATE purchase_orders SET status = 'approved' WHERE id = '" + po + "'");
    Commande c = new Commande(po, texte("SELECT id FROM po_lines WHERE po_id = '" + po + "' AND requisition_line_id IS NOT NULL"), depot);
    recevoir(c, "4");
    String piece = "SELECT total || ' ' || fx_total || ' ' || exchange_rate FROM purchase_orders WHERE id = '" + po + "'";
    String ligne = "SELECT (to_jsonb(l) - 'quantity_closed')::text FROM po_lines l WHERE id = '" + c.ligne + "'";
    String pieceAvant = texte(piece);
    String ligneAvant = texte(ligne);
    double engage = nombre(ENGAGE);
    asUser(ADMIN, solde(c, "Rupture"));
    assertThat(texte(piece)).isEqualTo(pieceAvant).contains("655.957");
    assertThat(texte(ligne)).isEqualTo(ligneAvant);
    assertThat(engage - nombre(ENGAGE)).isCloseTo(393574.20, org.assertj.core.data.Offset.offset(0.001));
    assertThat(prevu(item)).isEqualTo("0");
    assertThat(texte("SELECT status FROM purchase_requisitions WHERE id = '" + pr + "'")).isEqualTo("converted");
    asUser(ADMIN, rouvre(c, "Livraison annoncée"));
    assertThat(texte(ligne)).isEqualTo(ligneAvant);
    assertThat(prevu(item)).isEqualTo("6");
  }

  private record Commande(String id, String ligne, String depot) {}

  private static String article() {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO items (id, tenant_id, code, name) VALUES ('" + id + "', '" + A + "', 'V618-" + id.substring(0, 8) + "', 'Ciment')");
    return id;
  }

  private static Commande commande(String item, int quantite, int prix) {
    String po = UUID.randomUUID().toString();
    String ligne = UUID.randomUUID().toString();
    String depot = UUID.randomUUID().toString();
    owner("INSERT INTO warehouses (id, tenant_id, code, name) VALUES ('" + depot + "', '" + A + "', 'D" + depot.substring(0, 6) + "', 'Dépôt V618');"
        + "INSERT INTO purchase_orders (id, tenant_id, supplier_id, warehouse_id, order_date, total, status, created_by) VALUES ('" + po + "', '" + A + "', '" + FOURNISSEUR
        + "', '" + depot + "', CURRENT_DATE, " + quantite * prix + ", 'draft', '" + ADMIN + "');"
        + "INSERT INTO po_lines (id, po_id, item_id, description, quantity, unit_cost) VALUES ('" + ligne + "', '" + po + "', '" + item + "', 'Ciment', " + quantite + ", " + prix + ");"
        + "UPDATE purchase_orders SET status = 'approved' WHERE id = '" + po + "'");
    return new Commande(po, ligne, depot);
  }

  private static void recevoir(Commande c, String quantite) {
    String gr = UUID.randomUUID().toString();
    owner("INSERT INTO goods_receipts (id, tenant_id, po_id, warehouse_id, received_by) VALUES ('" + gr + "', '" + A + "', '" + c.id + "', '" + c.depot + "', '" + ADMIN + "');"
        + "INSERT INTO gr_lines (gr_id, po_line_id, item_id, quantity_received) SELECT '" + gr + "', id, item_id, " + quantite + " FROM po_lines WHERE id = '" + c.ligne + "';"
        + "UPDATE goods_receipts SET status = 'completed' WHERE id = '" + gr + "'");
  }

  private static String facturer(Commande c, String quantite) throws SQLException {
    String f = asUser(ADMIN, "INSERT INTO ap_invoices (tenant_id, invoice_number, supplier_id, po_id, invoice_date, due_date, subtotal, tax_amount, amount_paid, status, approval_status, created_by)"
        + " VALUES ('" + A + "', 'FF-V618-" + UUID.randomUUID().toString().substring(0, 8) + "', '" + FOURNISSEUR + "', '" + c.id
        + "', CURRENT_DATE, CURRENT_DATE + 30, 0, 0, 0, 'draft', 'draft', '" + ADMIN + "') RETURNING id::text");
    asUser(ADMIN, "INSERT INTO ap_invoice_lines (tenant_id, invoice_id, line_no, po_line_id, description, quantity, unit_price) VALUES ('" + A + "', '" + f + "', 1, '"
        + c.ligne + "', 'Ciment', " + quantite + ", 100) RETURNING id::text");
    asUser(ADMIN, "SELECT ap_invoice_submit('" + f + "')::text");
    return f;
  }

  private static String solde(Commande c, String motif) {
    return "SELECT close_purchase_order('" + c.id + "', '" + motif + "')::text";
  }

  private static String rouvre(Commande c, String motif) {
    return "SELECT reopen_purchase_order('" + c.id + "', '" + motif + "')::text";
  }

  private static String prevu(String item) throws SQLException {
    return asUser(ADMIN, "SELECT trim_scale(on_order)::text FROM stock_projection_view WHERE item_id = '" + item + "'");
  }

  private static String suivi(Commande c) throws SQLException {
    return asUser(ADMIN, "SELECT trim_scale(qty_remaining) || ' ' || value_remaining FROM purchase_order_followup_view WHERE po_id = '" + c.id + "'");
  }

  private static double nombre(String sql) {
    return Double.parseDouble(texte(sql));
  }

  private static String asUser(String user, String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(
            PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement claims = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + user + "\",\"role\":\"authenticated\"}");
        claims.execute();
      }
      try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
        String r = rs.next() ? rs.getString(1) : null;
        c.commit();
        return r;
      } catch (SQLException e) {
        c.rollback();
        throw e;
      }
    }
  }

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }

  private static String texte(String sql) {
    try (Connection c = DriverManager.getConnection(
            PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
        Statement st = c.createStatement();
        var rs = st.executeQuery(sql)) {
      return rs.next() ? rs.getString(1) : null;
    } catch (SQLException e) {
      throw new IllegalStateException(e);
    }
  }
}
