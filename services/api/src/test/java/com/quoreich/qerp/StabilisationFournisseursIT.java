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
 * V510 — justesse comptable des fournisseurs (audit 68, lot A) : comptes de l'avoir, retenue après avoir, date comptable,
 * ordre des dates, concordance des avances et part en attente. Une société par test, pour des soldes lisibles.
 */
@SpringBootTest
class StabilisationFournisseursIT {

  private static final String DATABASE = "qerp_it_stabilisation_fournisseurs";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  /** Société d'essai avec son administrateur, son fournisseur, un compte 61899 et une TVA 18 % sur 44529. */
  private record Societe(String id, String user, String fournisseur, String honoraires, String tva) {

    static Societe creer(int n) {
      PostgresFixture.loadReferenceDatasetOnce(DATABASE);
      String x = String.format("%04d", 5100 + n);
      Societe s = new Societe("00000000-0000-0000-0000-0000000a" + x, "00000000-0000-0000-0000-0000000b" + x, "00000000-0000-0000-0000-0000000c" + x,
          "00000000-0000-0000-0000-0000000d" + x, "00000000-0000-0000-0000-0000000e" + x);
      owner("INSERT INTO tenants (id, name) VALUES ('" + s.id + "', 'Quincaillerie du Faso " + n + "');"
          + "INSERT INTO auth.users (id) VALUES ('" + s.user + "');"
          + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + s.user + "', '" + s.id + "', 'Awa Traoré') ON CONFLICT (id) DO NOTHING");
      PostgresFixture.completeCompanyFixture(DATABASE, s.id);
      PostgresFixture.applySyscohada(DATABASE, s.id);
      PostgresFixture.grantRoles(DATABASE, s.user, "admin", s.id);
      owner("INSERT INTO gl_accounts (id, tenant_id, code, name, account_type) VALUES ('" + s.honoraires + "', '" + s.id
          + "', '61899', 'Transports divers', 'expense'), (gen_random_uuid(), '" + s.id + "', '44529', 'TVA récupérable sur services', 'asset'),"
          + " (gen_random_uuid(), '" + s.id + "', '4471', 'État, retenues BIC', 'liability');"
          + "INSERT INTO tax_codes (id, tenant_id, code, name, rate, gl_account_id) SELECT '" + s.tva + "', '" + s.id
          + "', 'TVA18S', 'TVA 18 % services', 18, id FROM gl_accounts WHERE tenant_id = '" + s.id + "' AND code = '44529';"
          + "INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + s.fournisseur + "', '" + s.id + "', 'Transports Sahel')");
      return s;
    }

    /** Facture de 100 000 HT + 18 % sur 61899, en brouillon. */
    String brouillon(String numero, String date) {
      String id = texte("SELECT gen_random_uuid()::text");
      owner("INSERT INTO ap_invoices (id, tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount, total, status, approval_status, created_by)"
          + " VALUES ('" + id + "', '" + this.id + "', '" + numero + "', '" + fournisseur + "', '" + date + "', date '" + date + "' + 30, 0, 0, 0, 'draft', 'draft', '" + user + "');"
          + "INSERT INTO ap_invoice_lines (tenant_id, invoice_id, line_no, description, quantity, unit_price, tax_code_id, expense_account_id) VALUES ('" + this.id
          + "', '" + id + "', 1, 'Transport de marchandises', 1, 100000, '" + tva + "', '" + honoraires + "')");
      return id;
    }

    String facture(String numero, String date) {
      String id = brouillon(numero, date);
      owner("UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = '" + id + "'");
      return id;
    }

    void reglage(String colonne, String valeur) {
      owner("INSERT INTO ap_general_settings (tenant_id, " + colonne + ") VALUES ('" + id + "', '" + valeur + "') ON CONFLICT (tenant_id) DO UPDATE SET "
          + colonne + " = EXCLUDED." + colonne);
    }

    String demander(String sql) throws SQLException {
      return asUser(user, sql);
    }

    String regler(String facture, String date, String montant) throws SQLException {
      return demander("SELECT (record_settlement('ap', '" + fournisseur + "', '" + date + "', 'check', 'CHQ', '[{\"invoice_id\": \"" + facture
          + "\", \"amount\": " + montant + "}]'::jsonb))[1]::text");
    }

    void clore(String periode, String module) throws SQLException {
      demander("SELECT set_period_status('" + periode + "', '" + module + "', 'closed', 'Clôture mensuelle')::text");
    }

    String concordance(String zone, String date) throws SQLException {
      return demander("SELECT subledger::int || ' ' || ledger::int || ' ' || status FROM gl_subledger_reconciliation_ledgers('" + date + "') WHERE area = '" + zone + "'");
    }
  }

  private static String ecriture(String avoir) {
    return texte("SELECT string_agg(g.code || ':' || l.debit::int || '/' || l.credit::int, ' ' ORDER BY g.code) FROM ap_credit_notes c"
        + " JOIN journal_lines l ON l.entry_id = c.journal_entry_id JOIN gl_accounts g ON g.id = l.account_id WHERE c.id = '" + avoir + "'");
  }

  @Test
  @DisplayName("F1 : l'avoir crédite les comptes de charge et de TVA de la facture ; répartition choisie contrôlée")
  void comptesDeLAvoir() throws SQLException {
    Societe s = Societe.creer(1);
    String f = s.facture("TS-001", "2031-03-05");

    String partiel = s.demander("SELECT create_ap_credit_note('" + f + "', 'Trajet non effectué', '2031-03-10', 40000, 7200)::text");
    assertThat(ecriture(partiel)).isEqualTo("401:47200/0 44529:0/7200 61899:0/40000");

    String achats = texte("SELECT gl_account_id::text FROM tenant_posting_accounts WHERE tenant_id = '" + s.id + "' AND role_code = 'PURCHASES'");
    String choix = "'[{\"account_id\":\"" + s.honoraires + "\",\"amount\":10000},{\"account_id\":\"" + achats + "\",\"amount\":5000}]'::jsonb";
    assertThatThrownBy(() -> s.demander("SELECT create_ap_credit_note('" + f + "', 'Remise', '2031-03-11', 20000, 0, NULL, " + choix + ")::text"))
        .hasMessageContaining("ne fait pas le HT");
    String choisi = s.demander("SELECT create_ap_credit_note('" + f + "', 'Remise', '2031-03-11', 15000, 0, NULL, " + choix + ")::text");
    assertThat(ecriture(choisi)).isEqualTo("401:15000/0 601:0/5000 61899:0/10000");

    s.demander("SELECT create_ap_credit_note('" + f + "', 'Annulation', '2031-03-12', 45000, 10800)::text");
    assertThat(texte("SELECT string_agg(code || ':' || solde, ' ' ORDER BY code) FROM (SELECT g.code, sum(l.debit - l.credit)::int AS solde FROM journal_lines l"
        + " JOIN gl_accounts g ON g.id = l.account_id JOIN journal_entries e ON e.id = l.entry_id WHERE e.tenant_id = '" + s.id
        + "' AND g.code IN ('401', '44529') GROUP BY g.code) x")).as("facture entièrement avoirée : dette et TVA à zéro").isEqualTo("401:0 44529:0");
  }

  @Test
  @DisplayName("F2 : la retenue se recalcule sur le net après avoir, sans descendre sous le déjà retenu")
  void retenueApresAvoir() throws SQLException {
    Societe s = Societe.creer(2);
    owner("INSERT INTO ap_withholding_rates (tenant_id, category, rate_pct, gl_account) VALUES ('" + s.id + "', 'Services (BIC)', 5, '4471');"
        + "UPDATE suppliers SET withholding_rate_id = (SELECT id FROM ap_withholding_rates WHERE tenant_id = '" + s.id + "') WHERE id = '" + s.fournisseur + "'");
    String f = s.facture("TS-002", "2031-03-05");
    assertThat(texte("SELECT withholding_amount::int::text FROM ap_invoices WHERE id = '" + f + "'")).isEqualTo("5000");

    s.demander("SELECT create_ap_credit_note('" + f + "', 'Trajet non effectué', '2031-03-10', 40000, 7200)::text");
    assertThat(texte("SELECT i.withholding_amount::int || ' ' || c.withholding_adjustment::int FROM ap_invoices i JOIN ap_credit_notes c ON c.invoice_id = i.id WHERE i.id = '"
        + f + "'")).isEqualTo("3000 2000");
    s.regler(f, "2031-03-20", "70800");
    assertThat(texte("SELECT withholding_amount::int || ' ' || cash_amount::int FROM payments WHERE ap_invoice_id = '" + f + "' AND payment_type = 'ap_payment'"))
        .isEqualTo("3000 67800");

    // Avoir après règlement : la retenue déjà prélevée reste due à l'État.
    s.demander("SELECT create_ap_credit_note('" + f + "', 'Geste commercial', '2031-03-25', 30000, 0)::text");
    assertThat(texte("SELECT withholding_amount::int::text FROM ap_invoices WHERE id = '" + f + "'")).isEqualTo("3000");
    assertThatThrownBy(() -> s.demander("UPDATE ap_invoices SET withholding_amount = 0 WHERE id = '" + f + "' RETURNING id::text")).isInstanceOf(SQLException.class);
  }

  @Test
  @DisplayName("F3 / D1 : période close, la facture se comptabilise au premier jour ouvert ; échéance et âge inchangés")
  void dateComptable() throws SQLException {
    Societe s = Societe.creer(3);
    String avant = s.brouillon("TS-003", "2025-03-20");
    s.clore("2025-03", "AP");
    assertThat(s.demander("SELECT ap_invoice_expected_posting_date('" + avant + "')::text")).isEqualTo("2025-04-01");
    owner("UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = '" + avant + "'");
    assertThat(texte("SELECT i.posting_date || ' ' || e.entry_date || ' ' || i.due_date FROM ap_invoices i JOIN journal_entries e ON e.id = i.journal_entry_id WHERE i.id = '"
        + avant + "'")).isEqualTo("2025-04-01 2025-04-01 2025-04-19");

    // Facture reçue après la clôture : saisie à sa vraie date, comptabilisée en avril.
    String apres = s.facture("TS-004", "2025-03-25");
    assertThat(texte("SELECT posting_date::text FROM ap_invoices WHERE id = '" + apres + "'")).isEqualTo("2025-04-01");
    assertThat(s.demander("SELECT count(*)::text FROM ap_aging_at('2025-03-31')")).isEqualTo("0");
    assertThat(s.concordance("AP", "2025-03-31")).isEqualTo("0 0 pass");
    assertThat(s.concordance("AP", "2025-04-30")).isEqualTo("236000 236000 pass");

    // Date comptable choisie : jamais avant la facture, gardée à l'approbation.
    String choisie = s.brouillon("TS-005", "2025-05-28");
    assertThatThrownBy(() -> owner("UPDATE ap_invoices SET posting_date = '2025-05-01' WHERE id = '" + choisie + "'")).hasStackTraceContaining("précéder la date de facture");
    owner("UPDATE ap_invoices SET posting_date = '2025-06-02' WHERE id = '" + choisie + "'");
    owner("UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = '" + choisie + "'");
    assertThat(texte("SELECT e.entry_date::text FROM ap_invoices i JOIN journal_entries e ON e.id = i.journal_entry_id WHERE i.id = '" + choisie + "'")).isEqualTo("2025-06-02");
    owner("UPDATE ap_invoices SET posting_date = '2025-07-01' WHERE id = '" + choisie + "'");
    assertThat(texte("SELECT posting_date::text FROM ap_invoices WHERE id = '" + choisie + "'")).as("date figée après approbation").isEqualTo("2025-06-02");
  }

  @Test
  @DisplayName("F4 / D4 : règlement, avoir et imputation d'avance ne précèdent pas la facture")
  void ordreDesDates() throws SQLException {
    Societe s = Societe.creer(4);
    String f = s.facture("TS-006", "2031-05-15");
    assertThatThrownBy(() -> s.regler(f, "2031-05-01", "50000")).hasMessageContaining("avance fournisseur");
    assertThatThrownBy(() -> s.demander("SELECT create_ap_credit_note('" + f + "', 'Remise', '2031-05-01', 1000, 0)::text")).hasMessageContaining("ne peut pas précéder");
    String avance = s.demander("SELECT record_supplier_advance('" + s.fournisseur + "', '2031-05-20', 'check', 'CHQ-A', 30000)::text");
    assertThatThrownBy(() -> s.demander("SELECT apply_supplier_advance('" + f + "', '" + avance + "', 30000, '2031-05-16')::text")).hasMessageContaining("ne peut pas précéder");
    s.demander("SELECT apply_supplier_advance('" + f + "', '" + avance + "', 30000, '2031-05-20')::text");
    String paiement = s.regler(f, "2031-05-15", "88000");
    s.demander("SELECT reverse_settlement('" + paiement + "', 'Chèque rejeté', '2031-05-22')::text");

    owner("INSERT INTO customers (id, tenant_id, name) VALUES ('" + s.tva + "', '" + s.id + "', 'Boutique Wend-Kuni');"
        + "INSERT INTO ar_invoices (id, tenant_id, invoice_number, customer_id, invoice_date, due_date, subtotal, tax_amount, total, status, amount_paid, created_by) VALUES ('"
        + s.tva + "', '" + s.id + "', 'FAC-1', '" + s.tva + "', '2031-05-15', '2031-06-15', 100, 0, 100, 'sent', 0, '" + s.user + "')");
    assertThatThrownBy(() -> s.demander("SELECT (record_settlement('ar', '" + s.tva + "', '2031-05-01', 'check', 'E', '[{\"invoice_id\": \"" + s.tva
        + "\", \"amount\": 100}]'::jsonb))[1]::text")).hasMessageContaining("acompte client");
  }

  @Test
  @DisplayName("F8 / F9 : concordance des avances fournisseurs et part en attente de transfert")
  void concordanceEtAttente() throws SQLException {
    Societe s = Societe.creer(5);
    String avance = s.demander("SELECT record_supplier_advance('" + s.fournisseur + "', '2031-05-02', 'check', 'CHQ-A', 30000)::text");
    String f = s.facture("TS-007", "2031-05-15");
    s.demander("SELECT apply_supplier_advance('" + f + "', '" + avance + "', 10000, '2031-05-20')::text");
    assertThat(s.concordance("AP_ADVANCES", "2031-05-10")).isEqualTo("30000 30000 pass");
    assertThat(s.concordance("AP_ADVANCES", "2031-05-31")).isEqualTo("20000 20000 pass");

    owner("INSERT INTO gl_transfer_settings (tenant_id, module_code, timing) VALUES ('" + s.id + "', 'AP', 'on_request')"
        + " ON CONFLICT (tenant_id, module_code) DO UPDATE SET timing = 'on_request'");
    s.facture("TS-008", "2031-06-02");
    assertThat(s.demander("SELECT payable::int || ' ' || payable_pending::int || ' ' || advances::int FROM ap_ledger_at('2031-06-30')")).isEqualTo("108000 118000 20000");
    assertThat(s.demander("SELECT sum(outstanding)::int::text FROM ap_aging_at('2031-06-30')")).isEqualTo("226000");
    assertThat(s.concordance("AP", "2031-06-30")).isEqualTo("226000 108000 pending");
  }

  @Test
  @DisplayName("F6 / F7 : le surplus d'un avoir s'impute sur une autre facture ou se rembourse ; une avance se rembourse")
  void creditsUtilisables() throws SQLException {
    Societe s = Societe.creer(6);
    String payee = s.facture("TS-010", "2031-05-05");
    s.regler(payee, "2031-05-10", "118000");
    String avoir = s.demander("SELECT create_ap_credit_note('" + payee + "', 'Marchandise avariée', '2031-05-12', 50000, 9000)::text");
    String autre = s.facture("TS-011", "2031-05-08");
    assertThatThrownBy(() -> s.demander("SELECT apply_supplier_credit_note('" + autre + "', '" + avoir + "', 60000, '2031-05-15')::text")).hasMessageContaining("crédit disponible");
    assertThatThrownBy(() -> s.demander("SELECT apply_supplier_credit_note('" + autre + "', '" + avoir + "', 1000, '2031-05-11')::text")).hasMessageContaining("ne peut pas précéder");
    s.demander("SELECT apply_supplier_credit_note('" + autre + "', '" + avoir + "', 40000, '2031-05-15')::text");
    assertThat(texte("SELECT amount_paid::int || ' ' || status FROM ap_invoices WHERE id = '" + autre + "'")).isEqualTo("40000 partially_paid");
    s.demander("SELECT refund_supplier_credit('credit_note', '" + avoir + "', 19000, '2031-05-20', 'bank_transfer', 'VIR-1')::text");
    assertThatThrownBy(() -> s.demander("SELECT refund_supplier_credit('credit_note', '" + avoir + "', 1, '2031-05-20')::text")).hasMessageContaining("crédit disponible");
    assertThat(texte("SELECT string_agg(g.code || ':' || l.debit::int || '/' || l.credit::int, ' ' ORDER BY g.code) FROM ap_supplier_refunds r"
        + " JOIN journal_lines l ON l.entry_id = r.journal_entry_id JOIN gl_accounts g ON g.id = l.account_id WHERE r.credit_note_id = '" + avoir + "'"))
        .isEqualTo("401:0/19000 521:19000/0");
    assertThat(texte("SELECT journal_code || ' ' || source FROM journal_entries WHERE id = (SELECT journal_entry_id FROM ap_supplier_refunds WHERE credit_note_id = '" + avoir + "')"))
        .isEqualTo("BQ ap_refund");
    assertThat(s.concordance("AP", "2031-05-16")).as("avant le remboursement").isEqualTo("59000 59000 pass");
    assertThat(s.concordance("AP", "2031-05-31")).isEqualTo("78000 78000 pass");
    assertThat(s.demander("SELECT sum(outstanding)::int::text FROM ap_aging_at('2031-05-16')")).isEqualTo("59000");
    assertThat(s.demander("SELECT sum(outstanding)::int::text FROM ap_aging_at('2031-05-31')")).isEqualTo("78000");

    String avance = s.demander("SELECT record_supplier_advance('" + s.fournisseur + "', '2031-06-02', 'bank_transfer', 'VIR-2', 30000)::text");
    s.demander("SELECT refund_supplier_credit('advance', '" + avance + "', 25000, '2031-06-10', 'bank_transfer')::text");
    assertThat(s.concordance("AP_ADVANCES", "2031-06-05")).isEqualTo("30000 30000 pass");
    assertThat(s.concordance("AP_ADVANCES", "2031-06-30")).isEqualTo("5000 5000 pass");
    assertThatThrownBy(() -> s.demander("SELECT apply_supplier_advance('" + autre + "', '" + avance + "', 6000, '2031-06-12')::text")).hasMessageContaining("disponible");
    assertThatThrownBy(() -> s.demander("INSERT INTO ap_supplier_refunds (tenant_id, supplier_id, source_type, advance_id, refund_date, amount, created_by) VALUES ('" + s.id + "', '"
        + s.fournisseur + "', 'advance', '" + avance + "', '2031-06-10', 1, '" + s.user + "') RETURNING id::text")).hasMessageContaining("permission denied");
  }

  @Test
  @DisplayName("F13 / D5 : avoir sans facture d'origine, compte et motif obligatoires, TVA par ligne, puis imputé")
  void avoirSansFacture() throws SQLException {
    Societe s = Societe.creer(7);
    String lignes = "'[{\"account_id\":\"" + s.honoraires + "\",\"amount\":20000,\"tax_code_id\":\"" + s.tva + "\"}]'::jsonb";
    assertThatThrownBy(() -> s.demander("SELECT create_supplier_credit_note('" + s.fournisseur + "', ' ', '2031-12-31', " + lignes + ")::text")).hasMessageContaining("Motif");
    assertThatThrownBy(() -> s.demander("SELECT create_supplier_credit_note('" + s.fournisseur + "', 'Ristourne', '2031-12-31', '[{\"amount\":100}]'::jsonb)::text"))
        .hasMessageContaining("compte actif");
    String avoir = s.demander("SELECT create_supplier_credit_note('" + s.fournisseur + "', 'Ristourne annuelle 2031', '2031-12-31', " + lignes + ", 'AV-F-9')::text");
    assertThat(ecriture(avoir)).isEqualTo("401:23600/0 44529:0/3600 61899:0/20000");
    assertThat(texte("SELECT net::int || ' ' || tax::int || ' ' || (tax_code_id = '" + s.tva + "') FROM vat_return_documents('" + s.id + "', '2031-12-01', '2031-12-31') v(direction, kind, tax_code_id, net, tax, entry_status) WHERE kind = 'ap_credit_note'"))
        .isEqualTo("-20000 -3600 true");
    assertThat(s.concordance("AP", "2031-12-31")).isEqualTo("-23600 -23600 pass");
    String f = s.facture("TS-012", "2032-01-05");
    s.demander("SELECT apply_supplier_credit_note('" + f + "', '" + avoir + "', 23600, '2032-01-06')::text");
    s.regler(f, "2032-01-20", "94400");
    assertThat(texte("SELECT status FROM ap_invoices WHERE id = '" + f + "'")).isEqualTo("paid");
    assertThat(s.concordance("AP", "2032-01-31")).isEqualTo("0 0 pass");
    // Un autre fournisseur ne profite pas du crédit.
    owner("INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + s.tva + "', '" + s.id + "', 'Garage du Centre')");
    String reste = s.demander("SELECT create_supplier_credit_note('" + s.tva + "', 'Remise', '2032-01-10', " + lignes + ")::text");
    String g = s.facture("TS-013", "2032-01-12");
    assertThatThrownBy(() -> s.demander("SELECT apply_supplier_credit_note('" + g + "', '" + reste + "', 100, '2032-01-15')::text")).hasMessageContaining("autre fournisseur");
  }

  @Test
  @DisplayName("F10 / D7 : factures non traitées signalées à la clôture ; avertir par défaut, bloquer ou taire selon la société")
  void facturesNonTraiteesALaCloture() throws SQLException {
    Societe s = Societe.creer(8);
    String etape = "SELECT status || ' ' || blocking || ' ' || issues FROM gl_close_checklist('2031-03') WHERE code = 'AP_INVOICES'";
    assertThat(s.demander(etape)).isEqualTo("pass false 0");
    String f = s.brouillon("TS-080", "2031-03-28");
    s.brouillon("TS-081", "2031-04-02");
    assertThat(s.demander(etape)).as("avertir par défaut ; avril ne compte pas").isEqualTo("warning false 1");
    assertThat(s.demander("SELECT detail FROM gl_close_checklist('2031-03') WHERE code = 'AP_INVOICES'")).contains("TS-080").doesNotContain("TS-081");
    s.reglage("close_control", "block");
    assertThat(s.demander(etape)).isEqualTo("fail true 1");
    s.demander("UPDATE ap_invoices SET posting_date = '2031-04-01' WHERE id = '" + f + "' RETURNING id::text");
    assertThat(s.demander(etape)).as("comptabilisée le mois suivant : le mois se clôt").isEqualTo("pass false 0");
    s.demander("UPDATE ap_invoices SET posting_date = NULL WHERE id = '" + f + "' RETURNING id::text");
    s.reglage("close_control", "off");
    assertThat(s.demander(etape)).as("contrôle désactivé : étape absente").isNull();

    String client = texte("SELECT gen_random_uuid()::text");
    owner("INSERT INTO customers (id, tenant_id, name) VALUES ('" + client + "', '" + s.id + "', 'Boulangerie Wend Konta');"
        + "INSERT INTO ar_invoices (tenant_id, invoice_number, customer_id, invoice_date, due_date, subtotal, tax_amount, total, status, created_by) VALUES ('"
        + s.id + "', 'BR-1', '" + client + "', '2031-03-15', '2031-04-15', 50000, 0, 50000, 'draft', '" + s.user + "')");
    assertThat(s.demander("SELECT status || ' ' || issues FROM gl_close_checklist('2031-03') WHERE code = 'AR_INVOICES'")).isEqualTo("warning 1");
  }

  @Test
  @DisplayName("F12 / D6 : le lot se soumet en une fois, chaque facture se comptabilise à son approbation")
  void lotsDeSaisie() throws SQLException {
    Societe s = Societe.creer(9);
    String mars = s.brouillon("TS-090", "2031-03-05");
    String lotMars = texte("SELECT entry_batch_id::text FROM ap_invoices WHERE id = '" + mars + "'");
    assertThat(texte("SELECT auto_period FROM ap_invoice_batches WHERE id = '" + lotMars + "'")).as("rangement automatique du mois").isEqualTo("2031-03");
    String avril = s.brouillon("TS-091", "2031-04-05");
    String lot = s.demander("SELECT id::text FROM create_ap_invoice_batch('Transports du chantier Kaya')");
    assertThatThrownBy(() -> s.demander("SELECT move_ap_invoices_to_batch(ARRAY['" + avril + "']::uuid[], '" + lotMars + "')::text")).hasMessageContaining("2031-03");
    String faux = s.brouillon("TS-092", "2031-03-07");
    owner("UPDATE ap_invoices SET control_total = 1 WHERE id = '" + faux + "'");
    assertThat(s.demander("SELECT move_ap_invoices_to_batch(ARRAY['" + mars + "', '" + avril + "', '" + faux + "']::uuid[], '" + lot + "')::text")).isEqualTo("3");
    assertThatThrownBy(() -> s.demander("SELECT delete_ap_invoice_batch('" + lot + "')::text")).hasMessageContaining("seul un lot vide");
    s.reglage("po_required", "optional");

    String resultat = "string_agg(invoice_number || ':' || submitted || ':' || (code IS NOT NULL), ' ' ORDER BY invoice_number)";
    String refus = "TS-092:false:true";
    String avant = texte("SELECT count(*) || ' ' || (SELECT count(*) FROM ap_invoice_approvals WHERE tenant_id = '" + s.id + "') FROM journal_entries WHERE tenant_id = '" + s.id + "'");
    assertThat(s.demander("SELECT " + resultat + " FROM submit_ap_invoice_batch('" + lot + "', NULL, true)")).as("vérifier n'enregistre rien")
        .isEqualTo("TS-090:false:false TS-091:false:false " + refus);
    String prevu = "SELECT string_agg((x ->> 'debit')::numeric::int || '/' || (x ->> 'credit')::numeric::int || ' ' || (x -> 'account' ->> 'code'), ', ')"
        + " FROM ap_invoice_batch_entries('" + lot + "', ARRAY['" + mars + "']::uuid[]) e, jsonb_array_elements(e.lines) x WHERE e.preview";
    assertThat(s.demander(prevu)).isEqualTo("18000/0 44529, 100000/0 61899, 0/118000 401");
    assertThat(texte("SELECT count(*) || ' ' || (SELECT count(*) FROM ap_invoice_approvals WHERE tenant_id = '" + s.id + "') FROM journal_entries WHERE tenant_id = '" + s.id + "'"))
        .as("ni écriture ni approbation gardée par la vérification ou la prévision").isEqualTo(avant);

    assertThat(s.demander("SELECT " + resultat + " FROM submit_ap_invoice_batch('" + lot + "')")).isEqualTo("TS-090:true:false TS-091:true:false " + refus);
    assertThat(texte("SELECT draft_count || ' ' || submitted_count || ' ' || posted_count || ' ' || total::int FROM ap_invoice_batch_summary WHERE id = '" + lot + "'")).startsWith("1 2 0 ");
    assertThat(texte("SELECT count(*)::text FROM journal_entries WHERE tenant_id = '" + s.id + "'")).as("soumettre ne comptabilise pas").isEqualTo("0");
    assertThatThrownBy(() -> s.demander("SELECT move_ap_invoices_to_batch(ARRAY['" + mars + "']::uuid[], NULL)::text")).hasMessageContaining("brouillon ou rejetées");

    owner("UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = '" + mars + "'");
    assertThat(s.demander("SELECT preview || ' ' || (piece_number IS NOT NULL) || ' ' || jsonb_array_length(lines) FROM ap_invoice_batch_entries('" + lot + "', ARRAY['" + mars + "']::uuid[])"))
        .isEqualTo("false true 3");
    assertThat(texte("SELECT posted_count || ' ' || cardinality(gl_batches) FROM ap_invoice_batch_summary WHERE id = '" + lot + "'")).isEqualTo("1 1");

    Societe autre = Societe.creer(10);
    assertThatThrownBy(() -> autre.demander("SELECT invoice_number FROM submit_ap_invoice_batch('" + lot + "')")).hasMessageContaining("introuvable");
    assertThat(autre.demander("SELECT count(*)::text FROM ap_invoice_batches WHERE id = '" + lot + "'")).isEqualTo("0");
  }

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }

  private static String texte(String sql) {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
        Statement st = c.createStatement();
        ResultSet rs = st.executeQuery(sql)) {
      return rs.next() ? rs.getString(1) : null;
    } catch (SQLException e) {
      throw new IllegalStateException(e);
    }
  }

  private static String asUser(String user, String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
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
}
