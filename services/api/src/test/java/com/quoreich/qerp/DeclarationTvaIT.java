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
 * Lot GL-8 (V368, audit 48, G-13, décision D6) : déclaration de TVA préparée depuis les pièces comptabilisées, comparée
 * aux comptes de TVA du grand livre, gelée avec son empreinte, crédit reporté sur la période suivante.
 */
@SpringBootTest
class DeclarationTvaIT {
  private static final String DATABASE = "qerp_it_gl_declaration_tva";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String CLIENT = "c0000001-0000-0000-0000-000000000000";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A);
    if (texte("SELECT count(*) FROM tax_codes WHERE tenant_id = '" + A + "' AND code = 'TVA18V368'").equals("0")) {
      String fournisseur = UUID.randomUUID().toString();
      owner("INSERT INTO tax_codes (tenant_id, code, name, rate) VALUES ('" + A + "', 'TVA18V368', 'TVA 18 %', 18);"
          + "INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + fournisseur + "', '" + A + "', 'Fournisseur V368')");
      // Mars 2025 : vente 100 000 HT (TVA 18 000, facture sans lignes), achat 200 000 HT par ligne (TVA 36 000).
      String vente = UUID.randomUUID().toString();
      owner("INSERT INTO ar_invoices (id, tenant_id, invoice_number, customer_id, invoice_date, due_date, subtotal, tax_amount, status, created_by)"
          + " VALUES ('" + vente + "', '" + A + "', 'FV-V368', '" + CLIENT + "', '2025-03-10', '2025-04-10', 100000, 18000, 'draft', '" + ADMIN + "');"
          + "UPDATE ar_invoices SET status = 'sent' WHERE id = '" + vente + "'");
      String achat = UUID.randomUUID().toString();
      owner("INSERT INTO ap_invoices (id, tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount, status, approval_status, created_by)"
          + " VALUES ('" + achat + "', '" + A + "', 'FA-V368', '" + fournisseur + "', '2025-03-12', '2025-04-12', 0, 0, 'draft', 'pending', '" + ADMIN + "');"
          + "INSERT INTO ap_invoice_lines (tenant_id, invoice_id, line_no, description, quantity, unit_price, tax_code_id) VALUES ('" + A + "', '"
          + achat + "', 1, 'Fournitures', 1, 200000, (SELECT id FROM tax_codes WHERE tenant_id = '" + A + "' AND code = 'TVA18V368'));"
          + "UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = '" + achat + "'");
    }
  }

  @Test
  @DisplayName("la déclaration se calcule depuis les pièces, concorde avec le GL, se gèle et reporte son crédit")
  void declarationGeleeEtReport() throws SQLException {
    String mars = asUser("SELECT j->>'output_vat' || ' ' || (j->>'input_vat') || ' ' || (j->'gl'->>'output') || ' ' || (j->'gl'->>'input') || ' '"
        + " || (j->>'gap') || ' ' || (j->>'vat_due') || ' ' || (j->>'credit_to_carry') || ' ' || (j->>'concordant')"
        + " FROM vat_return_preview('2025-03-01', '2025-03-31') j");
    assertThat(mars).as("collectée, déductible, GL collectée, GL déductible, écart, due, crédit, concordance")
        .isEqualTo("18000.00 36000.00 18000.00 36000.00 0.00 0 18000.00 true");
    String parCode = asUser("SELECT string_agg(l->>'origin' || ':' || coalesce(l->>'tax_code', '-') || ':' || (l->>'base') || ':' || (l->>'vat'), ' ' ORDER BY l->>'origin')"
        + " FROM vat_return_preview('2025-03-01', '2025-03-31') j, jsonb_array_elements(j->'lines') l");
    assertThat(parCode).isEqualTo("ap_invoice:TVA18V368:200000.00:36000.00 ar_invoice:-:100000.00:18000.00");

    // Une écriture manuelle sur le compte de TVA déductible est à justifier : le gel exige alors un motif.
    String compte = texte("SELECT a.code FROM tenant_posting_accounts p JOIN gl_accounts a ON a.id = p.gl_account_id WHERE p.tenant_id = '" + A + "' AND p.role_code = 'VAT_INPUT'");
    ecriture("2025-03-20", new String[][] {{compte, "1000", "0"}, {"521", "0", "1000"}});
    assertThat(asUser("SELECT (j->>'concordant') || ' ' || jsonb_array_length(j->'unexplained_entries') || ' ' || (j->>'gap')"
        + " FROM vat_return_preview('2025-03-01', '2025-03-31') j")).isEqualTo("false 1 1000.00"); // écart = déclaration − grand livre
    assertThatThrownBy(() -> asUser("SELECT id FROM freeze_vat_return('2025-03-01', '2025-03-31', NULL)"))
        .hasMessageContaining("indiquez une justification");
    String gelee = asUser("SELECT id::text FROM freeze_vat_return('2025-03-01', '2025-03-31', 'Régularisation de TVA justifiée par pièce')");
    // Liquidation passée au gel : 4431 et 4452 soldés de ce que les pièces y ont porté, crédit à reporter en 4449 ;
    // l'écriture manuelle à justifier reste sur 4452.
    assertThat(texte("SELECT e.source || ' ' || e.entry_date || ' ' || string_agg(a.code || ':' || l.debit || ':' || l.credit, ' ' ORDER BY a.code)"
        + " FROM gl_vat_returns v JOIN journal_entries e ON e.id = v.settlement_entry_id JOIN journal_lines l ON l.entry_id = e.id"
        + " JOIN gl_accounts a ON a.id = l.account_id WHERE v.id = '" + gelee + "' GROUP BY e.source, e.entry_date"))
        .isEqualTo("vat_settlement 2025-03-31 4431:18000.00:0.00 4449:18000.00:0.00 4452:0.00:36000.00");
    assertThat(asUser("SELECT (j->>'sha256_ok') || ' ' || (j->>'changed') FROM vat_return_recheck('" + gelee + "') j")).isEqualTo("true false");
    assertThatThrownBy(() -> asUser("SELECT id FROM freeze_vat_return('2025-03-15', '2025-04-15', 'chevauche')"))
        .hasMessageContaining("couvre déjà");

    // Avril : aucune pièce, le crédit de mars est reporté.
    assertThat(asUser("SELECT (j->>'previous_credit') || ' ' || (j->>'credit_to_carry') FROM vat_return_preview('2025-04-01', '2025-04-30') j"))
        .isEqualTo("18000.00 18000.00");
    String avril = asUser("SELECT id::text FROM freeze_vat_return('2025-04-01', '2025-04-30', NULL)");
    assertThat(texte("SELECT settlement_entry_id IS NULL FROM gl_vat_returns WHERE id = '" + avril + "'")).as("rien à liquider en avril").isEqualTo("t");

    // L'annulation suit l'ordre inverse, avec motif.
    assertThatThrownBy(() -> asUser("SELECT id FROM cancel_vat_return('" + gelee + "', 'erreur')")).hasMessageContaining("plus récente");
    assertThatThrownBy(() -> asUser("SELECT id FROM cancel_vat_return('" + avril + "', ' ')")).hasMessageContaining("Motif");
    asUser("SELECT id FROM cancel_vat_return('" + avril + "', 'Déclaration refaite')");
    assertThat(asUser("SELECT status FROM cancel_vat_return('" + gelee + "', 'Déclaration refaite')")).isEqualTo("cancelled");
    assertThat(texte("SELECT sum(l.debit - l.credit)::text FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN gl_accounts a ON a.id = l.account_id"
        + " WHERE e.tenant_id = '" + A + "' AND a.code = '4449'")).as("liquidation contre-passée").isEqualTo("0.00");
    assertThat(asUser("SELECT (j->>'concordant') || ' ' || (j->>'gap') FROM vat_return_preview('2025-03-01', '2025-03-31') j"))
        .as("liquidation et contre-passation hors concordance").isEqualTo("false 1000.00");

    // Liquidation contre-passée directement (hors annulation) : hors déclaration, l'annulation la rattache sans doublon.
    String refaite = asUser("SELECT id::text FROM freeze_vat_return('2025-03-01', '2025-03-31', 'Déclaration refaite')");
    asUser("SELECT reverse_journal_entry(settlement_entry_id, '2025-03-31', 'Essai')::text FROM gl_vat_returns WHERE id = '" + refaite + "'");
    assertThat(asUser("SELECT (j->>'gap') FROM vat_return_preview('2025-03-01', '2025-03-31') j")).isEqualTo("1000.00");
    asUser("SELECT id FROM cancel_vat_return('" + refaite + "', 'Contre-passée à la main')");
    assertThat(texte("SELECT (settlement_reversal_entry_id IS NOT NULL)::text FROM gl_vat_returns WHERE id = '" + refaite + "'")).isEqualTo("true");
    assertThat(texte("SELECT sum(l.debit - l.credit)::text FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN gl_accounts a ON a.id = l.account_id"
        + " WHERE e.tenant_id = '" + A + "' AND a.code = '4449'")).as("une seule contre-passation").isEqualTo("0.00");

    // Le crédit reporté suit le mode de la déclaration qui l'a dégagé : changer de mode en cours de chaîne est refusé.
    asUser("SELECT post_settlement::text FROM set_vat_settings(false)");
    String sansEcriture = asUser("SELECT id::text FROM freeze_vat_return('2025-03-01', '2025-03-31', 'Sans liquidation')");
    assertThat(texte("SELECT (settlement_entry_id IS NULL)::text FROM gl_vat_returns WHERE id = '" + sansEcriture + "'")).isEqualTo("true");
    asUser("SELECT post_settlement::text FROM set_vat_settings(true)");
    assertThatThrownBy(() -> asUser("SELECT id FROM freeze_vat_return('2025-04-01', '2025-04-30', NULL)")).hasMessageContaining("dégagé sans");
    asUser("SELECT post_settlement::text FROM set_vat_settings(false)");
    asUser("SELECT id FROM freeze_vat_return('2025-04-01', '2025-04-30', NULL)");
  }

  @Test
  @DisplayName("période en cours, période inversée et écriture directe refusées")
  void refus() {
    assertThatThrownBy(() -> asUser("SELECT id FROM freeze_vat_return(CURRENT_DATE - 5, CURRENT_DATE, 'x')")).hasMessageContaining("pas terminée");
    assertThatThrownBy(() -> asUser("SELECT vat_return_preview('2025-03-31', '2025-03-01')")).hasMessageContaining("Période invalide");
    assertThatThrownBy(() -> asUser("INSERT INTO gl_vat_returns (tenant_id, period_from, period_to, output_vat, input_vat, vat_due, credit_to_carry,"
        + " gl_gap, snapshot, sha256) VALUES (get_user_tenant_id(auth.uid()), '2020-01-01', '2020-01-31', 0, 0, 0, 0, 0, '{}', 'x') RETURNING id::text"))
        .hasMessageContaining("permission denied");
  }

  private static String compteId(String code) {
    return texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '" + code + "'");
  }

  private static void ecriture(String date, String[][] lignes) {
    String e = UUID.randomUUID().toString();
    StringBuilder sql = new StringBuilder("INSERT INTO journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('"
        + e + "', '" + A + "', 'JE-V368-" + e.substring(0, 6) + "', '" + date + "', 'Essai V368', 'manual', 'draft', '" + ADMIN + "');");
    for (String[] l : lignes) {
      sql.append("INSERT INTO journal_lines (entry_id, account_id, debit, credit) VALUES ('").append(e).append("', '").append(compteId(l[0]))
          .append("', ").append(l[1]).append(", ").append(l[2]).append(");");
    }
    sql.append("UPDATE journal_entries SET status = 'posted' WHERE id = '").append(e).append("'");
    owner(sql.toString());
  }

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }

  private static String asUser(String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement claims = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + ADMIN + "\",\"role\":\"authenticated\"}");
        claims.execute();
      }
      try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
        String r = rs.next() ? rs.getString(1) : null;
        c.commit();
        return r;
      }
    }
  }

  private static String texte(String sql) {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
        Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
      return rs.next() ? rs.getString(1) : null;
    } catch (SQLException e) {
      throw new IllegalStateException(e);
    }
  }
}
