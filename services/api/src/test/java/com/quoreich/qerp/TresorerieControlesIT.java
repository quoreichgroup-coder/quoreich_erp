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
 * V514 à V519 (audit 69, décisions D1 à D9) : protections, rapprochement groupé et automatique, contrôles de clôture, comptes
 * en devise, mouvements à plusieurs lignes et arrêté de caisse.
 */
@SpringBootTest
class TresorerieControlesIT {

  private static final String DATABASE = "qerp_it_tresorerie_controles";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String LECTEUR = "aaaaaaaa-5140-0000-0000-000000000514";
  private static final String CLIENT = "c0000001-0000-0000-0000-000000000000";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    owner("INSERT INTO auth.users (id) VALUES ('" + LECTEUR + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + LECTEUR + "', '" + A + "', 'Lecteur') ON CONFLICT (id) DO NOTHING");
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, LECTEUR, "viewer", A);
    owner("INSERT INTO treasury_settings (tenant_id, match_amount_tolerance, match_difference_account_id, cash_shortage_account_id, cash_surplus_account_id) VALUES ('" + A + "', 100, '"
        + gl("65881", "Écarts de rapprochement", "expense") + "', '" + gl("65882", "Manquants de caisse", "expense") + "', '" + gl("75882", "Excédents de caisse", "revenue")
        + "') ON CONFLICT (tenant_id) DO UPDATE SET match_amount_tolerance = 100, match_difference_account_id = EXCLUDED.match_difference_account_id,"
        + " cash_shortage_account_id = EXCLUDED.cash_shortage_account_id, cash_surplus_account_id = EXCLUDED.cash_surplus_account_id, allow_negative_cash = false, close_control = 'warning'");
  }

  private static String gl(String code, String nom, String type) {
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '" + code + "', '" + nom + "', '" + type + "') ON CONFLICT (tenant_id, code) DO NOTHING");
    return texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '" + code + "'");
  }

  private static String compte(String type, String devise, String nom, String code) throws SQLException {
    return asUser(ADMIN, "INSERT INTO bank_accounts (tenant_id, name, bank_name, account_type, currency, gl_account_id, opening_balance, opening_date) VALUES ('" + A + "', '" + nom
        + "', 'BOA', '" + type + "', '" + devise + "', '" + gl(code, nom, "asset") + "', 0, '2026-01-01') RETURNING id::text");
  }

  private static String mouvement(String compte, String date, String montant, String contrepartie, String libelle, String reference) throws SQLException {
    return asUser(ADMIN, "SELECT record_treasury_movement('" + compte + "', '" + date + "', " + montant + ", '" + contrepartie + "', '" + libelle + "', '" + reference + "')::text");
  }

  private static String importer(String compte, String debut, String fin, String ouverture, String cloture, String lignes) throws SQLException {
    return asUser(ADMIN, "SELECT import_bank_statement('" + compte + "', 'releve.csv', '" + debut + "', '" + fin + "', " + ouverture + ", " + cloture + ", '" + lignes + "'::jsonb)::text");
  }

  private static String ligne(String compte, String montant) {
    return texte("SELECT id::text FROM bank_statement_lines WHERE bank_account_id = '" + compte + "' AND amount = " + montant);
  }

  private static String ecritureDe(String mouvement) {
    return texte("SELECT string_agg(g.code || ':' || l.debit || '/' || l.credit, ' ' ORDER BY g.code) FROM bank_transactions t JOIN journal_lines l ON l.entry_id = t.journal_entry_id"
        + " JOIN gl_accounts g ON g.id = l.account_id WHERE t.id = '" + mouvement + "'");
  }

  @Test
  @DisplayName("D4 et D5 : comptes de tiers et de trésorerie refusés en contrepartie, caisse jamais négative, réglage")
  void protections() throws SQLException {
    String banque = compte("bank", "XOF", "Banque D4", "52141");
    String caisse = compte("cash", "XOF", "Caisse D5", "57141");
    String frais = gl("63181", "Frais bancaires", "expense");
    assertThatThrownBy(() -> mouvement(banque, "2036-02-01", "-500", gl("401", "Fournisseurs", "liability"), "Paiement", "X")).hasMessageContaining("Comptes fournisseurs");
    assertThatThrownBy(() -> mouvement(banque, "2036-02-01", "500", gl("411", "Clients", "asset"), "Encaissement", "X")).hasMessageContaining("Comptes clients");
    assertThatThrownBy(() -> mouvement(banque, "2036-02-01", "-500", gl("57141", "Caisse D5", "asset"), "Retrait", "X")).hasMessageContaining("virement interne");
    assertThat(asUser(ADMIN, "SELECT count(*)::text FROM treasury_refused_counterparts() r JOIN gl_accounts g ON g.id = r.gl_account_id WHERE g.code IN ('401', '411', '52141', '57141')")).isEqualTo("4");

    assertThatThrownBy(() -> mouvement(caisse, "2036-02-01", "-500", frais, "Achat", "X")).hasMessageContaining("insuffisante");
    mouvement(caisse, "2036-02-10", "800", gl("75881", "Produits divers", "revenue"), "Apport", "A1");
    assertThatThrownBy(() -> mouvement(caisse, "2036-02-05", "-500", frais, "Achat antidaté", "X")).as("solde du jour, pas solde final").hasMessageContaining("05/02/2036");
    mouvement(caisse, "2036-02-11", "-300", frais, "Achat", "A2");
    assertThatThrownBy(() -> mouvement(caisse, "2036-02-10", "-600", frais, "Creuse le lendemain", "X")).hasMessageContaining("11/02/2036");
    asUser(ADMIN, "UPDATE treasury_settings SET allow_negative_cash = true WHERE tenant_id = '" + A + "' RETURNING tenant_id::text");
    mouvement(caisse, "2036-02-12", "-900", frais, "Autorisé par la société", "A3");
  }

  @Test
  @DisplayName("T20 : le mouvement d'un règlement annulé n'est plus proposé au rapprochement")
  void reglementAnnule() throws SQLException {
    String banque = compte("bank", "XOF", "Banque T20", "52142");
    String f = asUser(ADMIN, "INSERT INTO ar_invoices (tenant_id, invoice_number, customer_id, due_date, subtotal, tax_amount, status, created_by) VALUES (get_user_tenant_id(auth.uid()), 'F514-"
        + UUID.randomUUID().toString().substring(0, 8) + "', '" + CLIENT + "', '2036-03-30', 700, 0, 'draft', auth.uid()) RETURNING id::text");
    asUser(ADMIN, "UPDATE ar_invoices SET status = 'sent' WHERE id = '" + f + "' RETURNING id::text");
    String p = asUser(ADMIN, "SELECT (record_settlement('ar', '" + CLIENT + "', '2036-03-02', 'bank_transfer', 'VIR-T20', '[{\"invoice_id\":\"" + f + "\",\"amount\":700}]'::jsonb, '" + banque + "'))[1]::text");
    asUser(ADMIN, "SELECT reverse_settlement('" + p + "', 'Virement rejeté', '2036-03-03')::text");
    assertThat(texte("SELECT count(*)::text FROM bank_transactions WHERE bank_account_id = '" + banque + "' AND reversal_of IS NOT NULL")).isEqualTo("1");
    assertThat(importer(banque, "2036-03-01", "2036-03-31", "0", "700", "[{\"date\":\"2036-03-03\",\"label\":\"VIR-T20\",\"amount\":700}]")).contains("\"rapprochees\": 0");
  }

  @Test
  @DisplayName("D1, D3 et D6 : remise rapprochée seule, écart comptabilisé, mouvement tardif rattrapé, validé figé, réouverture motivée")
  void rapprochementGroupe() throws SQLException {
    String banque = compte("bank", "XOF", "Banque D1", "52143");
    String produit = gl("75881", "Produits divers", "revenue");
    String frais = gl("63181", "Frais bancaires", "expense");
    String r1 = mouvement(banque, "2036-04-05", "50000", produit, "Chèque A", "REM-12");
    mouvement(banque, "2036-04-05", "30000", produit, "Chèque B", "REM-12");
    mouvement(banque, "2036-04-08", "-7000", frais, "Chèque émis", "CHQ-77");
    assertThat(importer(banque, "2036-04-01", "2036-04-30", "0", "70950", "[{\"date\":\"2036-04-06\",\"label\":\"REMISE REM-12\",\"amount\":80000},"
        + "{\"date\":\"2036-04-09\",\"label\":\"CHEQUE CHQ-77\",\"amount\":-7050},{\"date\":\"2036-04-20\",\"label\":\"PRLV EAU\",\"amount\":-2000}]")).contains("\"rapprochees\": 2");
    String remise = ligne(banque, "80000");
    assertThat(texte("SELECT m.method || ' ' || (SELECT count(*) FROM bank_transactions t WHERE t.match_id = m.id) FROM bank_matches m JOIN bank_statement_lines l ON l.match_id = m.id WHERE l.id = '" + remise + "'"))
        .isEqualTo("auto 2");
    assertThat(texte("SELECT amount::numeric(18,2)::text FROM bank_transactions WHERE bank_account_id = '" + banque + "' AND source = 'difference'")).as("écart toléré comptabilisé").isEqualTo("-50.00");

    // Le mouvement saisi après le relevé rejoint sa ligne sans autre geste.
    String eau = mouvement(banque, "2036-04-19", "-2000", frais, "Facture d''eau", "");
    assertThat(texte("SELECT is_reconciled::text FROM bank_transactions WHERE id = '" + eau + "'")).isEqualTo("true");

    // Montant différent refusé ; un rapprochement défait n'est pas refait par l'automatisme.
    asUser(ADMIN, "SELECT unmatch_bank_line('" + remise + "')::text");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT match_bank_lines(ARRAY['" + remise + "']::uuid[], ARRAY['" + r1 + "']::uuid[])::text")).hasMessageContaining("Montants différents");
    assertThat(asUser(ADMIN, "SELECT auto_reconcile_account('" + banque + "')::text")).contains("\"matched\": 0").contains("\"remaining\": 1");
    asUser(ADMIN, "SELECT match_bank_lines(ARRAY['" + remise + "']::uuid[], (SELECT transaction_ids FROM suggest_bank_match_groups('" + remise + "') LIMIT 1))::text");

    String cheque = ligne(banque, "-7050");
    asUser(ADMIN, "SELECT unmatch_bank_line('" + cheque + "')::text");
    assertThat(texte("SELECT sum(amount)::numeric(18,2)::text FROM bank_transactions WHERE bank_account_id = '" + banque + "' AND source = 'difference'")).as("écart contre-passé").isEqualTo("0.00");
    asUser(ADMIN, "SELECT match_bank_lines(ARRAY['" + cheque + "']::uuid[], (SELECT transaction_ids FROM suggest_bank_match_groups('" + cheque + "') LIMIT 1))::text");

    String rec = asUser(ADMIN, "SELECT prepare_bank_reconciliation('" + banque + "', '2036-04-30')::text");
    asUser(ADMIN, "SELECT validate_bank_reconciliation('" + rec + "')::text");
    assertThat(texte("SELECT book_balance || ' ' || bank_balance || ' ' || outstanding_receipts || ' ' || outstanding_payments FROM bank_reconciliations WHERE id = '" + rec + "'"))
        .isEqualTo("70950.00 70950.00 0.00 0.00");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT unmatch_bank_line('" + remise + "')::text")).hasMessageContaining("figées");
    assertThat(asUser(ADMIN, "SELECT count(*)::text FROM treasury_close_issues('2036-04') WHERE bank_account_id = '" + banque + "'")).isEqualTo("0");
    assertThatThrownBy(() -> asUser(LECTEUR, "SELECT reopen_bank_reconciliation('" + rec + "', 'x')::text")).hasMessageContaining("treasury.reopen_recon");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT reopen_bank_reconciliation('" + rec + "', ' ')::text")).hasMessageContaining("Motif");
    asUser(ADMIN, "SELECT reopen_bank_reconciliation('" + rec + "', 'Mauvaise ligne rapprochée')::text");
    assertThat(texte("SELECT count(*)::text FROM treasury_audit_trail WHERE action = 'reopened' AND detail LIKE '%Banque D1%Mauvaise ligne%'")).isEqualTo("1");
    assertThatThrownBy(() -> importer(banque, "2036-03-01", "2036-03-31", "0", "10", "[{\"date\":\"2036-03-02\",\"amount\":10}]")).as("continuité avec le relevé suivant").hasMessageContaining("relevé suivant");
  }

  @Test
  @DisplayName("D8 : plusieurs contreparties et TVA, annulation opposée, TVA dans la déclaration, ligne de relevé ventilée")
  void plusieursLignes() throws SQLException {
    String banque = compte("bank", "XOF", "Banque D8", "52144");
    String frais = gl("63181", "Frais bancaires", "expense");
    String produit = gl("75881", "Produits divers", "revenue");
    owner("INSERT INTO tax_codes (tenant_id, code, name, rate) VALUES ('" + A + "', 'TVA18_T', 'TVA 18 %', 18) ON CONFLICT DO NOTHING");
    String tva = texte("SELECT id::text FROM tax_codes WHERE tenant_id = '" + A + "' AND code = 'TVA18_T'");
    String lignes = "[{\"account_id\":\"" + frais + "\",\"amount\":-11800,\"tax_code_id\":\"" + tva + "\"},{\"account_id\":\"" + produit + "\",\"amount\":2000}]";
    String m = asUser(ADMIN, "SELECT record_treasury_entry('" + banque + "', '2036-05-31', 'Agios nets', 'AG-05', '" + lignes + "'::jsonb)::text");
    String compteTva = texte("SELECT g.code FROM tenant_posting_accounts p JOIN gl_accounts g ON g.id = p.gl_account_id WHERE p.tenant_id = '" + A + "' AND p.role_code = 'VAT_INPUT'");
    assertThat(ecritureDe(m)).contains(compteTva + ":1800.00/0.00").contains("52144:0.00/9800.00").contains("63181:10000.00/0.00").contains("75881:0.00/2000.00");
    String declaration = "SELECT COALESCE(sum(vat), 0)::numeric(18,2)::text FROM vat_return_documents('" + A + "', '2036-05-01', '2036-05-31') WHERE origin = 'treasury'";
    assertThat(texte(declaration)).isEqualTo("1800.00");
    asUser(ADMIN, "SELECT reverse_treasury_movement('" + m + "', '2036-05-31', 'Doublon')::text");
    assertThat(texte(declaration)).as("annulation : TVA opposée").isEqualTo("0.00");

    importer(banque, "2036-06-01", "2036-06-30", "0", "-1180", "[{\"date\":\"2036-06-30\",\"label\":\"COMMISSION\",\"amount\":-1180}]");
    String l = ligne(banque, "-1180");
    String ventile = "[{\"account_id\":\"" + frais + "\",\"amount\":%s,\"tax_code_id\":\"" + tva + "\"}]";
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT post_statement_line_entry('" + l + "', '" + ventile.formatted("-1000") + "'::jsonb)::text")).hasMessageContaining("la ligne du relevé");
    String t = asUser(ADMIN, "SELECT post_statement_line_entry('" + l + "', '" + ventile.formatted("-1180") + "'::jsonb)::text");
    assertThat(ecritureDe(t)).contains("63181:1000.00/0.00").contains(compteTva + ":180.00/0.00");
  }

  @Test
  @DisplayName("D2 : compte en euros, écriture en monnaie de la société, vente de devises avec écart de change, réévaluation")
  void devises() throws SQLException {
    owner("UPDATE tenants SET currency = 'XOF' WHERE id = '" + A + "'");
    String euros = compte("bank", "EUR", "Banque euros D2", "52145");
    String banque = compte("bank", "XOF", "Banque D2", "52146");
    String depot = mouvement(euros, "2036-07-01", "1000", gl("75881", "Produits divers", "revenue"), "Dépôt", "D1");
    assertThat(ecritureDe(depot)).contains("52145:655957.00/0.00");
    assertThat(texte("SELECT amount::numeric(18,2) || ' ' || base_amount::numeric(18,2) FROM bank_transactions WHERE id = '" + depot + "'")).isEqualTo("1000.00 655957.00");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT transfer_between_treasury_accounts('" + euros + "', '" + banque + "', '2036-07-02', 400)::text")).hasMessageContaining("montant reçu");
    String v = asUser(ADMIN, "SELECT transfer_between_treasury_accounts('" + euros + "', '" + banque + "', '2036-07-02', 400, 'Vente d''euros', 'VE-1', 260000)::text");
    assertThat(texte("SELECT string_agg(g.code || ':' || l.debit || '/' || l.credit, ' ' ORDER BY g.code) FROM journal_lines l JOIN gl_accounts g ON g.id = l.account_id WHERE l.entry_id = '" + v + "'"))
        .contains("52145:0.00/262382.80").contains("52146:260000.00/0.00").contains(":2382.80/0.00");
    assertThat(texte("SELECT balance::numeric(18,2) || ' ' || base_balance::numeric(18,2) FROM bank_accounts WHERE id = '" + euros + "'")).isEqualTo("600.00 393574.20");
    assertThat(asUser(ADMIN, "SELECT count(*)::text FROM treasury_reconciliation_gaps('2036-12-31') WHERE account_name = 'Banque euros D2'")).as("trésorerie = grand livre").isEqualTo("0");
    owner("UPDATE bank_transactions SET transaction_date = CURRENT_DATE - 1 WHERE bank_account_id = '" + euros + "'");
    owner("INSERT INTO exchange_rates (tenant_id, currency, base_currency, rate_date, rate) VALUES ('" + A + "', 'EUR', 'XOF', CURRENT_DATE, 660)");
    assertThat(asUser(ADMIN, "SELECT revalue_treasury_accounts(CURRENT_DATE, 'Clôture')::text")).isEqualTo("1");
    assertThat(texte("SELECT balance::numeric(18,2) || ' ' || base_balance::numeric(18,2) FROM bank_accounts WHERE id = '" + euros + "'")).as("600 × 660").isEqualTo("600.00 396000.00");
    assertThat(asUser(ADMIN, "SELECT revalue_treasury_accounts(CURRENT_DATE, 'Clôture')::text")).as("déjà au cours").isEqualTo("0");
  }

  @Test
  @DisplayName("D9 et D7 : arrêté de caisse, écart motivé et comptabilisé, mouvement antérieur refusé, annulation ; clôture bloquante au choix")
  void arreteDeCaisse() throws SQLException {
    String caisse = compte("cash", "XOF", "Caisse D9", "57142");
    String jour = texte("SELECT (CURRENT_DATE - 40)::text");
    String veille = texte("SELECT (CURRENT_DATE - 41)::text");
    String produit = gl("75881", "Produits divers", "revenue");
    mouvement(caisse, veille, "5000", produit, "Apport", "C1");
    String comptage = "SELECT record_cash_count('" + caisse + "', '" + jour + "', '[{\"value\":2000,\"quantity\":2},{\"value\":500,\"quantity\":1}]'::jsonb, %s)::text";
    assertThatThrownBy(() -> asUser(LECTEUR, comptage.formatted("'x'"))).hasMessageContaining("treasury.cash_count");
    assertThatThrownBy(() -> asUser(ADMIN, comptage.formatted("NULL"))).hasMessageContaining("motif");
    String arrete = asUser(ADMIN, comptage.formatted("'Monnaie rendue en trop'"));
    assertThat(texte("SELECT count_number || ' ' || book_balance::numeric(18,2) || ' ' || difference::numeric(18,2) FROM cash_counts WHERE id = '" + arrete + "'")).startsWith("ARC-").endsWith("5000.00 -500.00");
    assertThat(ecritureDe(texte("SELECT transaction_id::text FROM cash_counts WHERE id = '" + arrete + "'"))).isEqualTo("57142:0.00/500.00 65882:500.00/0.00");
    assertThatThrownBy(() -> mouvement(caisse, veille, "100", produit, "Oubli", "C2")).hasMessageContaining("Caisse arrêtée");
    asUser(ADMIN, "SELECT cancel_cash_count('" + arrete + "', 'Erreur de comptage')::text");
    assertThat(texte("SELECT balance::numeric(18,2)::text FROM bank_accounts WHERE id = '" + caisse + "'")).isEqualTo("5000.00");

    String mois = jour.substring(0, 7);
    assertThat(asUser(ADMIN, "SELECT string_agg(kind, ',') FROM treasury_close_issues('" + veille.substring(0, 7) + "') WHERE bank_account_id = '" + caisse + "'")).isEqualTo("cash_not_counted");
    asUser(ADMIN, "UPDATE treasury_settings SET close_control = 'block' WHERE tenant_id = '" + A + "' RETURNING tenant_id::text");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT (close_treasury_period('" + veille.substring(0, 7) + "')).id::text")).hasMessageContaining("Clôture refusée");
    assertThat(asUser(ADMIN, "SELECT status FROM gl_close_checklist('" + mois + "') WHERE code = 'TREASURY'")).isIn("fail", "pass");
  }

  // ─── Outils ───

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
