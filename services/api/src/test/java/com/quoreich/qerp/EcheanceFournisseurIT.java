package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * V390 — échéance des factures fournisseurs calculée par la base depuis une date de base (modèle Oracle
 * « Terms Date Basis ») : date de facture par défaut, date de réception des marchandises (+ délai d'acceptation,
 * la plus tardive avec la date de facture), règle propre au fournisseur, échéance saisie conservée, facture
 * approuvée figée.
 */
@SpringBootTest
class EcheanceFournisseurIT {

  private static final String DATABASE = "qerp_it_echeance_fournisseur";
  private static final String T = "33333333-3333-3333-3333-333333333390";
  private static final String U = "cccccccc-0000-0000-0000-000000000390";
  private static final String F = "00000000-0000-0000-0000-0000000f0390";
  private static final String PO = "00000000-0000-0000-0000-0000000a0390";
  private static final String POL = "00000000-0000-0000-0000-0000000b0390";
  private static final String GR = "00000000-0000-0000-0000-0000000c0390";
  private static final String PO2 = "00000000-0000-0000-0000-0000000a0391";
  private static final String POL2 = "00000000-0000-0000-0000-0000000b0391";
  private static final String GR2 = "00000000-0000-0000-0000-0000000c0391";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }

  private static String texte(String sql) {
    return PostgresFixture.textAsAdmin(DATABASE, sql);
  }

  private static String asUser(String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement claims = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + U + "\",\"role\":\"authenticated\"}");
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

  /** Crée une facture en brouillon et rend « base date base | échéance | saisie ». */
  private String facture(String numero, String colonnes, String valeurs) throws SQLException {
    return asUser("INSERT INTO ap_invoices (tenant_id, invoice_number, supplier_id, invoice_date, subtotal, tax_amount, total, status, approval_status, created_by"
        + colonnes + ") VALUES ('" + T + "', '" + numero + "', '" + F + "', '2031-03-10', 1000, 0, 1000, 'draft', 'draft', auth.uid()" + valeurs + ")"
        + " RETURNING terms_date_basis || ' ' || terms_date || ' | ' || due_date || ' | ' || due_date_manual");
  }

  private static String etat(String numero) {
    return texte("SELECT terms_date_basis || ' ' || terms_date || ' | ' || due_date || ' | ' || due_date_manual FROM ap_invoices"
        + " WHERE tenant_id = '" + T + "' AND invoice_number = '" + numero + "'");
  }

  @Test
  @DisplayName("date de facture, réception des marchandises, règle du fournisseur, échéance saisie, facture approuvée figée")
  void echeance() throws SQLException {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    owner("INSERT INTO tenants (id, name) VALUES ('" + T + "', 'Client V390') ON CONFLICT DO NOTHING;"
        + "INSERT INTO auth.users (id) VALUES ('" + U + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + U + "', '" + T + "', 'Comptable V390') ON CONFLICT (id) DO NOTHING");
    PostgresFixture.completeCompanyFixture(DATABASE, T);
    PostgresFixture.grantRoles(DATABASE, U, "admin", T);
    PostgresFixture.applySyscohada(DATABASE, T);
    owner("INSERT INTO suppliers (id, tenant_id, name, payment_terms) VALUES ('" + F + "', '" + T + "', 'Fournisseur V390', 30);"
        + "INSERT INTO ap_general_settings (tenant_id) VALUES ('" + T + "') ON CONFLICT (tenant_id) DO NOTHING;"
        + "INSERT INTO purchase_orders (id, tenant_id, po_number, supplier_id, order_date, status, total, created_by)"
        + " VALUES ('" + PO + "', '" + T + "', 'BC-V390', '" + F + "', '2031-03-01', 'approved', 1000, '" + U + "');"
        + "INSERT INTO po_lines (id, po_id, description, quantity, unit_cost) VALUES ('" + POL + "', '" + PO + "', 'Service V390', 1, 1000);"
        + "INSERT INTO goods_receipts (id, tenant_id, gr_number, po_id, receipt_date, received_by)"
        + " VALUES ('" + GR + "', '" + T + "', 'REC-V390', '" + PO + "', '2031-03-20', '" + U + "');"
        + "INSERT INTO gr_lines (gr_id, po_line_id, quantity_received) VALUES ('" + GR + "', '" + POL + "', 1);"
        + "UPDATE goods_receipts SET status = 'completed' WHERE id = '" + GR + "'");

    // Règle livrée : date de facture + délai du fournisseur (comportement d'avant V390).
    assertThat(facture("A-1", "", "")).isEqualTo("invoice 2031-03-10 | 2031-04-09 | false");

    // Réception des marchandises + 5 jours d'acceptation : réception du 20/03 → départ le 25/03.
    asUser("UPDATE ap_general_settings SET terms_date_basis = 'goods_received', receipt_acceptance_days = 5 WHERE tenant_id = '" + T + "' RETURNING tenant_id::text");
    assertThat(facture("A-2", ", po_id", ", '" + PO + "'")).isEqualTo("goods_received 2031-03-25 | 2031-04-24 | false");
    assertThat(texte("SELECT goods_received_date::text FROM ap_invoices WHERE tenant_id = '" + T + "' AND invoice_number = 'A-2'")).isEqualTo("2031-03-20");

    // Les lignes s'enregistrent après l'en-tête : la ligne liée relance le calcul.
    asUser("INSERT INTO ap_invoice_lines (tenant_id, invoice_id, line_no, po_line_id, description, quantity, unit_price)"
        + " SELECT '" + T + "', id, 1, '" + POL + "', 'Service V390', 1, 1000 FROM ap_invoices WHERE tenant_id = '" + T + "' AND invoice_number = 'A-2'"
        + " RETURNING line_no::text");
    assertThat(etat("A-2")).isEqualTo("goods_received 2031-03-25 | 2031-04-24 | false");

    // Sans commande ni réception : départ provisoire à la date de facture ; avec une réception saisie, elle compte.
    assertThat(facture("A-3", "", "")).isEqualTo("goods_received 2031-03-10 | 2031-04-09 | false");
    assertThat(facture("A-4", ", goods_received_date", ", '2031-03-15'")).isEqualTo("goods_received 2031-03-20 | 2031-04-19 | false");

    // Règle propre au fournisseur : date de réception de la facture.
    asUser("UPDATE suppliers SET terms_date_basis = 'invoice_received' WHERE id = '" + F + "' RETURNING id::text");
    assertThat(facture("A-5", ", invoice_received_date", ", '2031-03-14'")).isEqualTo("invoice_received 2031-03-14 | 2031-04-13 | false");
    asUser("UPDATE suppliers SET terms_date_basis = NULL WHERE id = '" + F + "' RETURNING id::text");

    // Échéance saisie : conservée, avec ou sans indicateur explicite (imports).
    assertThat(facture("A-6", ", due_date, due_date_manual", ", '2031-06-30', true")).isEqualTo("goods_received 2031-03-10 | 2031-06-30 | true");
    assertThat(facture("A-7", ", due_date", ", '2031-07-31'")).isEqualTo("goods_received 2031-03-10 | 2031-07-31 | true");
    // Une échéance envoyée égale au calcul n'est pas une saisie.
    assertThat(facture("A-8", ", due_date", ", '2031-04-09'")).endsWith("| false");

    // Facture approuvée : l'échéance ne bouge plus, même si la règle change.
    owner("UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE tenant_id = '" + T + "' AND invoice_number = 'A-2'");
    asUser("UPDATE ap_general_settings SET terms_date_basis = 'invoice' WHERE tenant_id = '" + T + "' RETURNING tenant_id::text");
    owner("UPDATE ap_invoices SET invoice_number = invoice_number WHERE tenant_id = '" + T + "' AND invoice_number = 'A-2'");
    assertThat(etat("A-2")).isEqualTo("goods_received 2031-03-25 | 2031-04-24 | false");
    // Un brouillon, lui, suit la nouvelle règle à sa prochaine écriture.
    owner("UPDATE ap_invoices SET invoice_number = invoice_number WHERE tenant_id = '" + T + "' AND invoice_number = 'A-4'");
    assertThat(etat("A-4")).isEqualTo("invoice 2031-03-10 | 2031-04-09 | false");

    // Retard calculé à la date du jour : facture approuvée, non soldée, échéance future → pas en retard.
    assertThat(asUser("SELECT days_overdue || ' ' || is_overdue FROM ap_invoice_due_status WHERE invoice_number = 'A-2'")).isEqualTo("0 false");

    // Revue : l'ancienne formule (facture + délai) envoyée par un appelant d'avant V390 n'est pas une saisie.
    asUser("UPDATE ap_general_settings SET terms_date_basis = 'goods_received' WHERE tenant_id = '" + T + "' RETURNING tenant_id::text");
    assertThat(facture("B-1", ", po_id, due_date", ", '" + PO + "', '2031-04-09'")).isEqualTo("goods_received 2031-03-25 | 2031-04-24 | false");
    // Revue : un PATCH qui ne porte que l'échéance la garde comme saisie.
    asUser("UPDATE ap_invoices SET due_date = '2031-08-31' WHERE tenant_id = '" + T + "' AND invoice_number = 'B-1' RETURNING id::text");
    assertThat(etat("B-1")).isEqualTo("goods_received 2031-03-25 | 2031-08-31 | true");

    // Revue : facture approuvée avant la réception ; la réception validée fixe l'échéance définitive.
    owner("INSERT INTO purchase_orders (id, tenant_id, po_number, supplier_id, order_date, status, total, created_by)"
        + " VALUES ('" + PO2 + "', '" + T + "', 'BC-V391', '" + F + "', '2031-03-01', 'approved', 1000, '" + U + "');"
        + "INSERT INTO po_lines (id, po_id, description, quantity, unit_cost) VALUES ('" + POL2 + "', '" + PO2 + "', 'Service V391', 1, 1000)");
    assertThat(facture("C-1", ", po_id", ", '" + PO2 + "'")).isEqualTo("goods_received 2031-03-10 | 2031-04-09 | false");
    owner("UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE tenant_id = '" + T + "' AND invoice_number = 'C-1'");
    owner("INSERT INTO goods_receipts (id, tenant_id, gr_number, po_id, receipt_date, received_by)"
        + " VALUES ('" + GR2 + "', '" + T + "', 'REC-V391', '" + PO2 + "', '2031-03-28', '" + U + "');"
        + "INSERT INTO gr_lines (gr_id, po_line_id, quantity_received) VALUES ('" + GR2 + "', '" + POL2 + "', 1);"
        + "UPDATE goods_receipts SET status = 'completed' WHERE id = '" + GR2 + "'");
    assertThat(etat("C-1")).isEqualTo("goods_received 2031-04-02 | 2031-05-02 | false");

    // Réglages et fonctions internes.
    assertThatThrownBy(() -> owner("UPDATE ap_general_settings SET receipt_acceptance_days = -1 WHERE tenant_id = '" + T + "'"))
        .hasMessageContaining("ap_general_settings_receipt_acceptance_days_ok");
    assertThatThrownBy(() -> owner("SET ROLE authenticated; SELECT public.ap_invoice_goods_received_date('" + PO + "', '" + T + "', NULL)"))
        .hasMessageContaining("permission denied");
  }
}
