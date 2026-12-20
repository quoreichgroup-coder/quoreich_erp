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
 * V391 — lettrage automatique du compte fournisseur quand une facture est soldée (SAP : le paiement compense la
 * facture). Le groupe est un lettrage du grand livre (V363, origine « ap_auto ») : il se délettre comme les autres,
 * disparaît de la situation des postes ouverts, et se défait quand la facture redevient due.
 */
@SpringBootTest
class LettrageFournisseursIT {

  private static final String DATABASE = "qerp_it_lettrage_fournisseurs";
  private static final String T = "33333333-3333-3333-3333-333333333391";
  private static final String U = "cccccccc-0000-0000-0000-000000000391";
  private static final String F = "00000000-0000-0000-0000-0000000f0391";
  private static final String I1 = "00000000-0000-0000-0000-00000001f391";
  private static final String I2 = "00000000-0000-0000-0000-00000002f391";
  private static final String I3 = "00000000-0000-0000-0000-00000003f391";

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

  private static String payer(String facture, String date, String ref, int montant) throws SQLException {
    return asUser("SELECT (record_settlement('ap', '" + F + "', '" + date + "', 'check', '" + ref + "', '[{\"invoice_id\": \"" + facture
        + "\", \"amount\": " + montant + "}]'::jsonb))::text");
  }

  /** Lignes du 401 liées à la facture (facture, règlements, annulations) : « nombre lettrées / nombre », codes distincts. */
  private static String lignes401(String facture) {
    return texte("WITH e AS (SELECT journal_entry_id AS id FROM ap_invoices WHERE id = '" + facture + "'"
        + " UNION SELECT journal_entry_id FROM payments WHERE ap_invoice_id = '" + facture + "' AND journal_entry_id IS NOT NULL)"
        + " SELECT count(l.lettering_code) || '/' || count(*) || ' ' || coalesce(string_agg(DISTINCT l.lettering_code, ','), '-')"
        + " FROM journal_lines l JOIN gl_accounts g ON g.id = l.account_id WHERE l.entry_id IN (SELECT id FROM e) AND g.code = '401'");
  }

  @Test
  @DisplayName("facture soldée lettrée, délettrée si elle redevient due, relettrée, paramètre désactivable, délettrage manuel")
  void lettrage() throws SQLException {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    owner("INSERT INTO tenants (id, name) VALUES ('" + T + "', 'Client V391') ON CONFLICT DO NOTHING;"
        + "INSERT INTO auth.users (id) VALUES ('" + U + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + U + "', '" + T + "', 'Comptable V391') ON CONFLICT (id) DO NOTHING");
    PostgresFixture.completeCompanyFixture(DATABASE, T);
    PostgresFixture.applySyscohada(DATABASE, T);
    PostgresFixture.grantRoles(DATABASE, U, "admin", T);
    owner("INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + F + "', '" + T + "', 'Fournisseur V391');"
        + "INSERT INTO ap_general_settings (tenant_id) VALUES ('" + T + "') ON CONFLICT (tenant_id) DO NOTHING;"
        + "INSERT INTO ap_invoices (id, tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount, total, status, approval_status, created_by)"
        + " VALUES ('" + I1 + "', '" + T + "', 'FL-1', '" + F + "', '2031-06-01', '2031-07-01', 100000, 18000, 118000, 'draft', 'draft', '" + U + "'),"
        + " ('" + I2 + "', '" + T + "', 'FL-2', '" + F + "', '2031-06-01', '2031-07-01', 50000, 0, 50000, 'draft', 'draft', '" + U + "'),"
        + " ('" + I3 + "', '" + T + "', 'FL-3', '" + F + "', '2031-06-01', '2031-07-01', 50000, 0, 50000, 'draft', 'draft', '" + U + "');"
        + "UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id IN ('" + I1 + "', '" + I2 + "', '" + I3 + "')");

    // Paramètre livré : actif.
    assertThat(texte("SELECT auto_lettering::text FROM ap_general_settings WHERE tenant_id = '" + T + "'")).isEqualTo("true");

    // Paiement partiel : rien n'est lettré.
    payer(I1, "2031-06-10", "CHQ-1", 59000);
    assertThat(lignes401(I1)).isEqualTo("0/2 -");

    // Solde : facture + deux règlements lettrés sous un même code (majuscules = complet), groupe du grand livre.
    payer(I1, "2031-06-20", "CHQ-2", 59000);
    assertThat(texte("SELECT status FROM ap_invoices WHERE id = '" + I1 + "'")).isEqualTo("paid");
    String code = texte("SELECT code FROM gl_letterings WHERE ap_invoice_id = '" + I1 + "' AND ended_on IS NULL");
    assertThat(code).matches("[A-Z]+");
    assertThat(lignes401(I1)).isEqualTo("3/3 " + code);
    assertThat(texte("SELECT source || ' ' || kind || ' ' || debit_total::int || ' ' || credit_total::int || ' ' || lettered_on"
        + " FROM gl_letterings WHERE ap_invoice_id = '" + I1 + "' AND ended_on IS NULL")).isEqualTo("ap_auto full 118000 118000 2031-06-20");
    assertThat(texte("SELECT count(*)::text FROM gl_lettering_lines m JOIN gl_letterings g ON g.id = m.lettering_id WHERE g.ap_invoice_id = '" + I1 + "'"))
        .isEqualTo("3");
    // Situation des postes ouverts du 401 : la facture soldée n'y figure plus, les deux factures non réglées y restent.
    String compte401 = texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + T + "' AND code = '401'");
    assertThat(asUser("SELECT coalesce(sum(credit - debit), 0)::int::text FROM gl_open_items('" + compte401 + "', '2031-12-31')")).isEqualTo("100000");

    // Annulation d'un règlement : la facture redevient due, le groupe est terminé (conservé), les codes retirés.
    String chq2 = texte("SELECT id::text FROM payments WHERE reference = 'CHQ-2' AND tenant_id = '" + T + "' AND reversal_of IS NULL");
    asUser("SELECT reverse_settlement('" + chq2 + "', 'Chèque rejeté', '2031-06-21')::text");
    assertThat(texte("SELECT status FROM ap_invoices WHERE id = '" + I1 + "'")).isNotEqualTo("paid");
    assertThat(lignes401(I1)).isEqualTo("0/4 -");
    assertThat(texte("SELECT end_reason || ' ' || coalesce(cancel_reason, '') FROM gl_letterings WHERE code = '" + code + "' AND tenant_id = '" + T + "'"))
        .isEqualTo("cancelled Facture fournisseur redevenue due");

    // Nouveau règlement : nouveau groupe, qui reprend aussi le règlement annulé et son annulation (débit = crédit).
    payer(I1, "2031-06-25", "VIR-3", 59000);
    String code2 = texte("SELECT code FROM gl_letterings WHERE ap_invoice_id = '" + I1 + "' AND ended_on IS NULL");
    assertThat(code2).isNotEqualTo(code);
    assertThat(lignes401(I1)).isEqualTo("5/5 " + code2);

    // Délettrage manuel (V363) : accepté, motif tracé ; la facture reste soldée, pas de relettrage automatique.
    String groupe = texte("SELECT id::text FROM gl_letterings WHERE code = '" + code2 + "' AND tenant_id = '" + T + "'");
    asUser("SELECT unletter_gl('" + groupe + "', 'Contrôle du comptable')::text");
    assertThat(lignes401(I1)).isEqualTo("0/5 -");
    assertThat(texte("SELECT status FROM ap_invoices WHERE id = '" + I1 + "'")).isEqualTo("paid");

    // Paramètre désactivé : la facture soldée reste à lettrer à la main.
    asUser("UPDATE ap_general_settings SET auto_lettering = false WHERE tenant_id = '" + T + "' RETURNING tenant_id::text");
    payer(I2, "2031-06-26", "CHQ-4", 50000);
    assertThat(texte("SELECT status FROM ap_invoices WHERE id = '" + I2 + "'")).isEqualTo("paid");
    assertThat(lignes401(I2)).isEqualTo("0/2 -");
    assertThat(texte("SELECT count(*)::text FROM gl_letterings WHERE ap_invoice_id = '" + I2 + "'")).isEqualTo("0");

    // Hors session (migration, script de rattrapage) : le lettrage se fait aussi, sans auteur.
    owner("SELECT letter_ap_invoice('" + I2 + "')");
    String code3 = texte("SELECT code FROM gl_letterings WHERE ap_invoice_id = '" + I2 + "' AND ended_on IS NULL");
    assertThat(lignes401(I2)).isEqualTo("2/2 " + code3);

    // Avoir entièrement imputé sur la facture : son écriture est lettrée avec elle.
    asUser("UPDATE ap_general_settings SET auto_lettering = true WHERE tenant_id = '" + T + "' RETURNING tenant_id::text");
    asUser("SELECT create_ap_credit_note('" + I3 + "', 'Remise', '2031-06-27', 20000, 0, 'AVF-F')::text");
    payer(I3, "2031-06-28", "CHQ-5", 30000);
    String code4 = texte("SELECT code FROM gl_letterings WHERE ap_invoice_id = '" + I3 + "' AND ended_on IS NULL");
    assertThat(texte("SELECT count(*)::text FROM gl_lettering_lines m JOIN gl_letterings g ON g.id = m.lettering_id WHERE g.code = '" + code4
        + "' AND g.tenant_id = '" + T + "'")).isEqualTo("3");
  }
}
