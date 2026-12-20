package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;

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
 * V392 — date de règlement d'une facture fournisseur (SAP : date de compensation AUGDT), tenue par la base : date du
 * règlement qui solde la facture, effacée si elle redevient due, jamais saisissable. Elle alimente la performance de
 * paiement des fournisseurs (audit 51, GAP-019).
 */
@SpringBootTest
class DateReglementFournisseurIT {

  private static final String DATABASE = "qerp_it_date_reglement_fournisseur";
  private static final String T = "33333333-3333-3333-3333-333333333392";
  private static final String U = "cccccccc-0000-0000-0000-000000000392";
  private static final String F = "00000000-0000-0000-0000-0000000f0392";
  private static final String I = "00000000-0000-0000-0000-00000001f392";
  private static final String D = "00000000-0000-0000-0000-00000002f392";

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

  private static String payer(String date, String ref, int montant) throws SQLException {
    return asUser("SELECT (record_settlement('ap', '" + F + "', '" + date + "', 'check', '" + ref + "', '[{\"invoice_id\": \"" + I
        + "\", \"amount\": " + montant + "}]'::jsonb))::text");
  }

  private static String regleLe(String id) {
    return texte("SELECT coalesce(paid_on::text, '-') FROM ap_invoices WHERE id = '" + id + "'");
  }

  @Test
  @DisplayName("date du règlement qui solde, effacée à l'annulation, reprise au nouveau règlement, jamais saisie")
  void dateDeReglement() throws SQLException {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    owner("INSERT INTO tenants (id, name) VALUES ('" + T + "', 'Client V392') ON CONFLICT DO NOTHING;"
        + "INSERT INTO auth.users (id) VALUES ('" + U + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + U + "', '" + T + "', 'Comptable V392') ON CONFLICT (id) DO NOTHING");
    PostgresFixture.completeCompanyFixture(DATABASE, T);
    PostgresFixture.applySyscohada(DATABASE, T);
    PostgresFixture.grantRoles(DATABASE, U, "admin", T);
    owner("INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + F + "', '" + T + "', 'Fournisseur V392');"
        + "INSERT INTO ap_invoices (id, tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount, total, status, approval_status, created_by)"
        + " VALUES ('" + I + "', '" + T + "', 'DR-1', '" + F + "', '2031-06-01', '2031-07-01', 100000, 0, 100000, 'draft', 'draft', '" + U + "'),"
        + " ('" + D + "', '" + T + "', 'DR-2', '" + F + "', '2031-06-01', '2031-07-01', 100000, 0, 100000, 'draft', 'draft', '" + U + "');"
        + "UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = '" + I + "'");

    // Un brouillon ne reçoit pas de date de règlement, même saisie.
    asUser("UPDATE ap_invoices SET paid_on = '2031-06-02' WHERE id = '" + D + "' RETURNING id::text");
    assertThat(regleLe(D)).isEqualTo("-");

    // Paiement partiel : pas encore réglée.
    payer("2031-06-10", "CHQ-1", 40000);
    assertThat(regleLe(I)).isEqualTo("-");

    // Le règlement qui solde donne la date.
    payer("2031-07-15", "CHQ-2", 60000);
    assertThat(texte("SELECT status FROM ap_invoices WHERE id = '" + I + "'")).isEqualTo("paid");
    assertThat(regleLe(I)).isEqualTo("2031-07-15");

    // Annulation du règlement qui soldait : la facture redevient due, la date s'efface.
    String chq2 = texte("SELECT id::text FROM payments WHERE reference = 'CHQ-2' AND tenant_id = '" + T + "' AND reversal_of IS NULL");
    asUser("SELECT reverse_settlement('" + chq2 + "', 'Chèque rejeté', '2031-07-16')::text");
    assertThat(regleLe(I)).isEqualTo("-");

    // Nouveau règlement : sa date, pas celle du règlement annulé.
    payer("2031-07-20", "VIR-3", 60000);
    assertThat(regleLe(I)).isEqualTo("2031-07-20");
  }
}
