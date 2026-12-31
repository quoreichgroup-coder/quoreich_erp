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
 * V340 — registre transverse des numérotations (CODIF-1, docs/audit-erp/45 §8) : le registre ne dépend plus du
 * module Comptes clients, il s'écrit avec numbering.settings, une série absente naît du catalogue, la remise à
 * zéro mensuelle fonctionne, et les bons de transfert et ajustements de stock sont numérotés par la base.
 */
@SpringBootTest
class NumerotationTransverseIT {

  private static final String DATABASE = "qerp_it_numerotation_transverse";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String LECTEUR = "aaaaaaaa-0000-0000-0000-000000000340";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    owner("INSERT INTO auth.users (id) VALUES ('" + LECTEUR + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + LECTEUR + "', '" + A + "', 'Lecteur V340')"
        + " ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO inventory_settings (tenant_id, auto_je_on_movement) VALUES ('" + A + "', false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET auto_je_on_movement = false");
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, LECTEUR, "viewer", A);
  }

  @Test
  @DisplayName("registre lisible sans le module Comptes clients ; écriture réservée à numbering.settings ; type hors catalogue refusé")
  void registreTransverse() throws SQLException {
    owner("INSERT INTO ar_numbering_series (tenant_id, doc_type, prefix, format) VALUES ('" + A + "', 'eam_work_order', 'OTM-',"
        + " 'OTM-YYYY-####') ON CONFLICT (tenant_id, doc_type) DO NOTHING");
    owner("UPDATE tenant_modules SET status = 'inactive' WHERE tenant_id = '" + A + "' AND module_name = 'AR'");
    try {
      assertThat(asUser(LECTEUR, "SELECT count(*)::text FROM ar_numbering_series WHERE doc_type = 'eam_work_order'"))
          .as("le registre ne dépend plus du module Comptes clients").isEqualTo("1");
      assertThat(asUser(LECTEUR, "SELECT count(*)::text FROM numbering_document_types WHERE module = 'Inventory'"))
          .as("catalogue lisible par tout membre (transfert, ajustement, équipement, transfert entre emplacements, lot, numéro de série, changement de type, réservation)").isEqualTo("8");
      assertThat(asUser(LECTEUR, "WITH u AS (UPDATE ar_numbering_series SET prefix = 'X-' WHERE tenant_id = '" + A
              + "' RETURNING 1) SELECT count(*)::text FROM u"))
          .as("lecteur : aucune modification").isEqualTo("0");
      assertThat(asUser(ADMIN, "WITH u AS (UPDATE ar_numbering_series SET prefix = 'OM-', format = 'OM-YYYY-#####' WHERE tenant_id = '"
              + A + "' AND doc_type = 'eam_work_order' RETURNING 1) SELECT count(*)::text FROM u"))
          .as("administrateur (numbering.settings) : modification sans le module AR").isEqualTo("1");
      assertThat(asUser(LECTEUR, "SELECT count(*)::text || ' ' || bool_or(doc_type = 'stock_transfer' AND prefix = 'BT-')::text"
              + " FROM numbering_registry"))
          .as("la vue du registre montre chaque type du catalogue, configuré ou non").isEqualTo("50 true"); // V711 : crm_opportunity ; V653 : purchase_contract ; V627 : ap_payment_proposal ; V566 : downtime_report ; V523 : eam_permit ; V519 : cash_count ; V513 : ap_invoice_batch ; V484 : 11 données de base Maintenance ; V495 : gl_entry_batch ; V492 : ar_invoice_batch ; V410 : production_order ; V433 : downtime_stop ; V461 : eam_warranty_claim
      assertThatThrownBy(() -> asUser(ADMIN, "UPDATE ar_numbering_series SET reset_frequency = 'monthly' WHERE tenant_id = '" + A
              + "' AND doc_type = 'eam_work_order' RETURNING id::text"))
          .as("remise à zéro mensuelle sans mois dans le format : doublons évités").hasMessageContaining("ar_numbering_series_month_in_format");
    } finally {
      owner("UPDATE tenant_modules SET status = 'active' WHERE tenant_id = '" + A + "' AND module_name = 'AR'");
    }
    assertThatThrownBy(() -> asUser(ADMIN, "INSERT INTO ar_numbering_series (tenant_id, doc_type, prefix, format) VALUES ('" + A
            + "', 'type_inconnu', 'Z-', 'Z-YYYY-####') RETURNING id::text"))
        .as("une série ne vise qu'un type du catalogue").hasMessageContaining("ar_numbering_series_doc_type_catalog");
    assertThatThrownBy(() -> asUser(ADMIN, "UPDATE numbering_document_types SET default_prefix = 'X-' RETURNING code"))
        .as("catalogue en lecture seule").hasMessageContaining("permission denied");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT next_document_number('" + B + "', 'stock_transfer', CURRENT_DATE)"))
        .as("l'attribution n'est pas appelable directement").hasMessageContaining("permission denied");
  }

  @Test
  @DisplayName("série absente créée depuis le catalogue ; remise à zéro mensuelle ; numéros sans trou")
  void creationEtRemiseAZero() {
    assertThat(texte("SELECT next_document_number('" + B + "', 'eam_notification', DATE '2041-03-10')"))
        .as("série créée à la première utilisation avec le format du catalogue").isEqualTo("AVM-2041-0001");
    assertThat(texte("SELECT prefix || ' ' || format || ' ' || reset_frequency FROM ar_numbering_series WHERE tenant_id = '" + B
        + "' AND doc_type = 'eam_notification'")).isEqualTo("AVM- AVM-YYYY-#### yearly");
    owner("INSERT INTO ar_numbering_series (tenant_id, doc_type, prefix, format, reset_frequency) VALUES ('" + B
        + "', 'expense_report', 'NDF-', 'PREFIX-YYYYMM-###', 'monthly')");
    assertThat(texte("SELECT next_document_number('" + B + "', 'expense_report', DATE '2041-03-10')")).isEqualTo("NDF-204103-001");
    assertThat(texte("SELECT next_document_number('" + B + "', 'expense_report', DATE '2041-03-20')")).isEqualTo("NDF-204103-002");
    assertThat(texte("SELECT next_document_number('" + B + "', 'expense_report', DATE '2041-04-02')"))
        .as("nouveau mois : la numérotation repart à 1").isEqualTo("NDF-204104-001");
    assertThatThrownBy(() -> owner("INSERT INTO ar_numbering_series (tenant_id, doc_type, prefix, format, reset_frequency) VALUES ('"
            + B + "', 'rfq', 'DP-', 'DP-####', 'weekly')"))
        .hasMessageContaining("ar_numbering_series_reset_frequency_check");
  }

  @Test
  @DisplayName("bon de transfert : un numéro pour les deux lignes ; ajustement : son propre numéro ; séries de stock distinctes")
  void piecesDeStockNumerotees() throws SQLException {
    String art = UUID.randomUUID().toString(), d1 = UUID.randomUUID().toString(), d2 = UUID.randomUUID().toString();
    owner("INSERT INTO items (id, tenant_id, code, name, quantity_on_hand, average_cost) VALUES ('" + art + "', '" + A + "', 'N-"
        + art.substring(0, 6) + "', 'Article V340', 10, 1000);"
        + "INSERT INTO warehouses (id, tenant_id, code, name) VALUES ('" + d1 + "', '" + A + "', 'N1-" + d1.substring(0, 4)
        + "', 'Dépôt 1'), ('" + d2 + "', '" + A + "', 'N2-" + d2.substring(0, 4) + "', 'Dépôt 2');"
        + "INSERT INTO item_locations (tenant_id, item_id, warehouse_id, quantity_on_hand) VALUES ('" + A + "', '" + art + "', '" + d1
        + "', 10);"
        + "INSERT INTO stock_valuation_layers (tenant_id, item_id, warehouse_id, layer_date, qty_in, cost_in, qty_remaining) VALUES ('"
        + A + "', '" + art + "', '" + d1 + "', CURRENT_DATE, 10, 1000, 10)");

    asUser(ADMIN, "SELECT transfer_stock('" + art + "', '" + d1 + "', '" + d2 + "', 3, 'Réassort')::text");
    asUser(ADMIN, "SELECT transfer_stock('" + art + "', '" + d1 + "', '" + d2 + "', 2, 'Réassort bis')::text");
    assertThat(texte("SELECT string_agg(n || ':' || c, ',' ORDER BY n) FROM (SELECT document_number n, count(*) c FROM stock_movements"
            + " WHERE item_id = '" + art + "' AND reference_type = 'stock_transfer' GROUP BY document_number) x"))
        .as("deux transferts, chacun un numéro porté par ses deux lignes")
        .matches("BT-\\d{4}-00001:2,BT-\\d{4}-00002:2");

    String ajustement = asUser(ADMIN, "SELECT create_stock_adjustment('" + art + "', '" + d1 + "', -1, 0, CURRENT_DATE, 'Casse')::text");
    assertThat(texte("SELECT document_number FROM stock_movements WHERE id = '" + ajustement + "'"))
        .as("l'ajustement a sa propre série").matches("AJ-\\d{4}-00001");
    assertThat(texte("SELECT count(*)::text FROM stock_movements WHERE item_id = '" + art + "' AND document_number IS NULL"))
        .isEqualTo("0");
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
