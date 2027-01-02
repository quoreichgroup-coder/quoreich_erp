package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * V812 : corrections de l'audit finance. Cockpit, consolidé, comptes 411 / 401 et trésorerie du bilan donnent les
 * mêmes montants ; une contre-passation annule dans les synthèses et ne précède jamais son écriture ; un mouvement ne
 * précède pas la reprise du solde ; un compte remplacé l'est partout où il sert à comptabiliser.
 */
@SpringBootTest
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class AuditFinanceIT {

  private static final String DATABASE = "qerp_it_audit_finance";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String SECOND = "aaaaaaaa-0812-0000-0000-000000000812";
  private static final String CLIENT = "c0000001-0000-0000-0000-000000000000";
  private static final String FOURNISSEUR = "f0000812-0000-0000-0000-000000000812";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    owner("INSERT INTO auth.users (id) VALUES ('" + SECOND + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + SECOND + "', '" + A + "', 'Second') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + FOURNISSEUR + "', '" + A + "', 'Fournisseur V812') ON CONFLICT DO NOTHING;"
        + "UPDATE ap_general_settings SET po_required = 'optional' WHERE tenant_id = '" + A + "'");
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, SECOND, "admin", A);
  }

  /** En premier : les autres tests reprennent des soldes de banque sans écriture, que le bilan ne peut pas connaître. */
  @Test
  @Order(1)
  @DisplayName("F1, F2, F11 : cockpit = consolidé = comptes 411 et 401 = trésorerie du bilan ; brouillons exclus ; délais sur le facturé")
  void concordance() throws SQLException {
    String banque = banque("5214", "Banque V812", 0);
    asUser(ADMIN, "SELECT record_treasury_movement('" + banque + "', CURRENT_DATE - 30, 900000, '" + gl("1013", "Capital V812", "equity") + "', 'Apport')::text");
    String vente = factureClient("V812-1", 200000);
    String brouillon = asUser(ADMIN, "INSERT INTO ar_invoices (tenant_id, invoice_number, customer_id, invoice_date, due_date, subtotal, tax_amount, status, created_by) VALUES ('"
        + A + "', 'V812-B', '" + CLIENT + "', CURRENT_DATE - 9, CURRENT_DATE - 5, 7000000, 0, 'draft', auth.uid()) RETURNING id::text");
    assertThat(brouillon).isNotNull();
    asUser(ADMIN, "SELECT (record_settlement('ar', '" + CLIENT + "', CURRENT_DATE - 2, 'bank_transfer', 'R812', '[{\"invoice_id\":\"" + vente
        + "\",\"amount\":50000}]'::jsonb, '" + banque + "'))[1]::text");
    String achat = factureFournisseur("V812-A", 80000);
    factureFournisseur("V812-NA", 60000); // jamais approuvée
    asUser(ADMIN, "SELECT ap_invoice_submit('" + achat + "')::text");
    asUser(SECOND, "SELECT ap_invoice_decide(id, true, 'Conforme')::text FROM ap_invoice_approvals WHERE invoice_id = '" + achat + "' AND status = 'pending' ORDER BY level_order LIMIT 1");
    assertThat(texte("SELECT approval_status FROM ap_invoices WHERE id = '" + achat + "'")).isEqualTo("approved");

    String cockpit = asUser(ADMIN, "SELECT concat_ws(' ',"
        + " (SELECT sum((x->>'total')::numeric - (x->>'amount_paid')::numeric)::numeric(18,2) FROM jsonb_array_elements(t->'ar') x WHERE x->>'status' <> 'paid'),"
        + " (SELECT sum((x->>'total')::numeric - (x->>'amount_paid')::numeric)::numeric(18,2) FROM jsonb_array_elements(t->'ap') x WHERE x->>'status' <> 'paid'),"
        + " (t->'cash'->>'total')::numeric(18,2)) FROM (SELECT pilotage_totals() AS t) p");
    String consolide = asUser(ADMIN, "SELECT concat_ws(' ', ar_outstanding::numeric(18,2), ap_outstanding::numeric(18,2), cash_on_hand::numeric(18,2))"
        + " FROM get_consolidated_cfo_kpis(ARRAY['" + A + "'::uuid])");
    String comptes = texte("SELECT concat_ws(' ', " + solde("411", "l.debit - l.credit") + ", " + solde("401", "l.credit - l.debit") + ", " + solde("5214", "l.debit - l.credit") + ")");
    assertThat(comptes).startsWith("150000.00 80000.00 ");
    assertThat(cockpit).as("cockpit = grand livre").isEqualTo(comptes);
    assertThat(consolide).as("consolidé = grand livre").isEqualTo(comptes);
    assertThat(asUser(ADMIN, "SELECT amount::numeric(18,2)::text FROM financial_statement('BILAN_SYSCOHADA', date_trunc('year', CURRENT_DATE)::date, CURRENT_DATE) WHERE line_code = 'BS'"))
        .as("trésorerie du bilan").isEqualTo(comptes.split(" ")[2]);

    assertThat(asUser(ADMIN, "SELECT (t->'sales'->>'total')::numeric(18,0) || ' ' || (t->'sales'->>'days') || ' ' || (t->'purchases'->>'total')::numeric(18,0)"
        + " FROM (SELECT pilotage_totals() AS t) p")).as("facturé de l'année et jours couverts, sans brouillon ni facture non approuvée").isEqualTo("200000 21 80000");
  }

  @Test
  @DisplayName("F2 : un compte en devise sans contre-valeur n'est pas additionné, il est signalé")
  void compteSansContreValeur() throws SQLException {
    String avant = asUser(ADMIN, "SELECT (pilotage_totals()->'cash'->>'total')::numeric(18,2)::text");
    owner("INSERT INTO bank_accounts (tenant_id, name, bank_name, currency, account_type, gl_account_id, opening_date) VALUES ('" + A + "', 'Compte USD V812', 'BOA', 'USD', 'bank', '"
        + gl("5216", "Banque USD V812", "asset") + "', CURRENT_DATE - 60);"
        + "SET session_replication_role = replica; UPDATE bank_accounts SET balance = 1000, base_balance = NULL WHERE name = 'Compte USD V812' AND tenant_id = '" + A + "'");
    try {
      assertThat(asUser(ADMIN, "SELECT (t->'cash'->>'total')::numeric(18,2) || ' ' || (t->'cash'->>'unvalued') FROM (SELECT pilotage_totals() AS t) p")).isEqualTo(avant + " 1");
      assertThat(asUser(ADMIN, "SELECT cash_on_hand::numeric(18,2) || ' ' || cash_unvalued_count FROM get_consolidated_cfo_kpis(ARRAY['" + A + "'::uuid])")).isEqualTo(avant + " 1");
    } finally {
      owner("SET session_replication_role = replica; DELETE FROM bank_accounts WHERE name = 'Compte USD V812' AND tenant_id = '" + A + "'");
    }
  }

  @Test
  @DisplayName("F5, F12 : la contre-passation annule dans les synthèses et ne précède jamais son écriture")
  void contrePassation() throws SQLException {
    String charge = gl("6328", "Honoraires V812", "expense");
    String dette = gl("4718", "Attente V812", "liability");
    String ecriture = asUser(ADMIN, "SELECT create_journal_entry('{\"entry_number\":\"V812-CP\",\"entry_date\":\"2035-03-10\",\"description\":\"Honoraires\"}'::jsonb,"
        + " jsonb_build_array(jsonb_build_object('account_id', '" + charge + "', 'debit', 700, 'credit', 0), jsonb_build_object('account_id', '" + dette + "', 'debit', 0, 'credit', 700)), true)->>'id'");
    assertThat(resultat("2035-03")).isEqualTo("-700.00");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT reverse_journal_entry('" + ecriture + "', '2035-03-09', 'Erreur')::text"))
        .hasMessageContaining("ne peut pas être datée avant");
    asUser(ADMIN, "SELECT reverse_journal_entry('" + ecriture + "', '2035-04-02', 'Erreur')::text");
    assertThat(resultat("2035-03")).as("mars garde l'écriture d'origine").isEqualTo("-700.00");
    assertThat(resultat("2035-04")).as("avril porte l'annulation").isEqualTo("700.00");
    assertThat(asUser(ADMIN, "SELECT total_debit::numeric(18,2)::text FROM gl_periods_view WHERE period = '2035-03' AND tenant_id = '" + A + "'")).isEqualTo("700.00");
  }

  @Test
  @DisplayName("F9 : aucun mouvement avant la date de reprise d'un solde d'ouverture")
  void mouvementAvantOuverture() throws SQLException {
    String repris = banque("5217", "Banque reprise V812", 1000);
    String frais = gl("6318", "Frais V812", "expense");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT record_treasury_movement('" + repris + "', CURRENT_DATE - 61, -10, '" + frais + "', 'Avant')::text"))
        .hasMessageContaining("ouverture");
    assertThat(asUser(ADMIN, "SELECT record_treasury_movement('" + repris + "', CURRENT_DATE - 60, -10, '" + frais + "', 'Le jour même')::text")).isNotNull();
  }

  @Test
  @DisplayName("F10 : risques élevés selon le score net et le seuil de la société")
  void risquesEleves() throws SQLException {
    String lire = "SELECT open_risks_high::text FROM get_consolidated_cfo_kpis(ARRAY['" + A + "'::uuid])";
    int avant = Integer.parseInt(asUser(ADMIN, lire));
    asUser(ADMIN, "INSERT INTO risk_register (tenant_id, risk_code, title, category, likelihood, impact, created_by) VALUES ('" + A + "', 'V812-9', 'Score 9', 'x', 3, 3, auth.uid()) RETURNING id::text");
    assertThat(Integer.parseInt(asUser(ADMIN, lire))).as("sous le seuil (10 par défaut)").isEqualTo(avant);
    asUser(ADMIN, "INSERT INTO risk_register (tenant_id, risk_code, title, category, likelihood, impact, created_by) VALUES ('" + A + "', 'V812-10', 'Score 10', 'x', 5, 2, auth.uid()) RETURNING id::text");
    assertThat(Integer.parseInt(asUser(ADMIN, lire))).isEqualTo(avant + 1);
  }

  @Test
  @DisplayName("F6 : remplacer un compte redirige banque, TVA, immobilisations, frais, règles et abonnements ; autre type refusé")
  void remplacementDeCompte() throws SQLException {
    String tva = gl("4438", "TVA V812", "liability");
    String charge = gl("6338", "Charge V812", "expense");
    String immo = gl("2448", "Matériel V812", "asset");
    String amort = gl("2848", "Amortissement V812", "asset");
    String dotation = gl("6818", "Dotation V812", "expense");
    String banque = banque("5218", "Banque remplacée V812", 0);
    asUser(ADMIN, "SELECT record_treasury_movement('" + banque + "', CURRENT_DATE - 20, 5000, '" + gl("1013", "Capital V812", "equity") + "', 'Apport')::text");
    owner("INSERT INTO tax_codes (tenant_id, code, name, rate, gl_account_id) VALUES ('" + A + "', 'V812', 'TVA', 18, '" + tva + "');"
        + "INSERT INTO expense_categories (tenant_id, code, name, gl_account_id) VALUES ('" + A + "', 'V812', 'Frais', '" + charge + "');"
        + "INSERT INTO bank_statement_rules (tenant_id, label, keywords, gl_account_id) VALUES ('" + A + "', 'V812', ARRAY['FRAIS'], '" + charge + "');"
        + "INSERT INTO asset_categories (tenant_id, name, depreciation_method, useful_life_years, gl_asset_account_id, gl_depreciation_account_id, gl_expense_account_id) VALUES ('"
        + A + "', 'V812', 'straight_line', 5, '" + immo + "', '" + amort + "', '" + dotation + "');"
        + "INSERT INTO gl_recurring_entries (tenant_id, code, description, frequency, day_of_month, start_date, lines) VALUES ('" + A + "', 'V812', 'Abonnement', 'monthly', 1, CURRENT_DATE,"
        + " jsonb_build_array(jsonb_build_object('account_id', '" + charge + "', 'debit', 5, 'credit', 0), jsonb_build_object('account_id', '" + tva + "', 'debit', 0, 'credit', 5)))");

    assertThatThrownBy(() -> remplacer(dotation, "6819", "Dotation bis", "asset")).hasMessageContaining("même type");
    remplacer(tva, "4439", "TVA bis", "liability");
    remplacer(charge, "6339", "Charge bis", "expense");
    remplacer(immo, "2449", "Matériel bis", "asset");
    remplacer(dotation, "6819", "Dotation bis", "expense");
    remplacer(texte("SELECT gl_account_id::text FROM bank_accounts WHERE id = '" + banque + "'"), "5219", "Banque bis", "asset");

    assertThat(texte("SELECT concat_ws(' ', (SELECT g.code FROM tax_codes x JOIN gl_accounts g ON g.id = x.gl_account_id WHERE x.tenant_id = t.id AND x.code = 'V812'),"
        + " (SELECT g.code FROM expense_categories x JOIN gl_accounts g ON g.id = x.gl_account_id WHERE x.tenant_id = t.id AND x.code = 'V812'),"
        + " (SELECT g.code FROM bank_statement_rules x JOIN gl_accounts g ON g.id = x.gl_account_id WHERE x.tenant_id = t.id AND x.label = 'V812'),"
        + " (SELECT a.code || '/' || d.code || '/' || e.code FROM asset_categories x JOIN gl_accounts a ON a.id = x.gl_asset_account_id JOIN gl_accounts d ON d.id = x.gl_depreciation_account_id"
        + "   JOIN gl_accounts e ON e.id = x.gl_expense_account_id WHERE x.tenant_id = t.id AND x.name = 'V812'),"
        + " (SELECT string_agg(g.code, '/' ORDER BY l.ordinality) FROM gl_recurring_entries x, jsonb_array_elements(x.lines) WITH ORDINALITY l JOIN gl_accounts g ON g.id = (l.value->>'account_id')::uuid"
        + "   WHERE x.tenant_id = t.id AND x.code = 'V812'),"
        + " (SELECT g.code FROM bank_accounts x JOIN gl_accounts g ON g.id = x.gl_account_id WHERE x.id = '" + banque + "')) FROM tenants t WHERE t.id = '" + A + "'"))
        .isEqualTo("4439 6339 6339 2449/2848/6819 6339/4439 5219");
    assertThat(asUser(ADMIN, "SELECT record_treasury_movement('" + banque + "', CURRENT_DATE - 10, 100, '" + gl("1013", "Capital V812", "equity") + "', 'Après remplacement')::text")).isNotNull();
    assertThat(asUser(ADMIN, "SELECT difference::numeric(18,2)::text FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE label LIKE '%Banque remplacée V812%'"))
        .as("les écritures de l'ancien compte comptent encore").isEqualTo("0.00");
  }

  /**
   * Toute nouvelle clé étrangère vers gl_accounts doit être redirigée par redirect_gl_account (ou par un déclencheur
   * propre), ou être déclarée ici comme historique : pièce comptabilisée, budget, import, correspondance.
   */
  @Test
  @DisplayName("F6 : chaque référence à un compte est redirigée ou déclarée comme historique")
  void referencesRecensees() {
    String nonRecensees = texte("SELECT string_agg(ref, ', ' ORDER BY ref) FROM (SELECT DISTINCT c.conrelid::regclass::text || '.' || a.attname AS ref"
        + " FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey) AND a.attname <> 'tenant_id'"
        + " WHERE c.contype = 'f' AND c.confrelid = 'public.gl_accounts'::regclass) r WHERE ref <> ALL (ARRAY["
        // redirigées
        + "'ap_invoice_lines.expense_account_id','ar_invoice_lines.revenue_account_id','asset_categories.gl_asset_account_id','asset_categories.gl_depreciation_account_id',"
        + "'asset_categories.gl_expense_account_id','bank_accounts.gl_account_id','bank_statement_rules.gl_account_id','eam_settings.labour_absorption_account_id',"
        + "'eam_settings.labour_expense_account_id','eam_settings.parts_consumption_account_id','expense_categories.gl_account_id','inventory_settings.opening_counterpart_account_id',"
        + "'posting_account_set_lines.gl_account_id','stock_adjustment_reasons.account_id','tax_codes.deferred_account_id','tax_codes.gl_account_id','tenant_posting_accounts.gl_account_id',"
        + "'tenant_report_line_accounts.account_id','treasury_settings.cash_shortage_account_id','treasury_settings.cash_surplus_account_id','treasury_settings.match_difference_account_id',"
        // historiques ou propres au plan
        + "'ap_credit_note_lines.account_id','ar_credit_note_lines.revenue_account_id','bank_transaction_lines.gl_account_id','bank_transactions.counterpart_account_id',"
        + "'budget_forecast_lines.gl_account_id','budget_lines.gl_account_id','chart_import_rows.account_id','chart_mapping_lines.source_account_id','gl_accounts.parent_id',"
        + "'gl_accounts.replaced_by','gl_entry_import_rows.account_id','gl_letterings.account_id','gl_opening_import_rows.account_id','journal_lines.account_id',"
        + "'project_budget_lines.gl_account_id','project_costs.gl_account_id','stock_opening_batches.counterpart_account_id','stock_writedown_lines.account_id'])");
    assertThat(nonRecensees).as("références à rediriger dans redirect_gl_account, ou à déclarer historiques ici").isNull();
  }

  // ─── Outils ───

  private static String gl(String code, String nom, String type) {
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '" + code + "', '" + nom + "', '" + type + "') ON CONFLICT (tenant_id, code) DO NOTHING");
    return texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '" + code + "'");
  }

  private static String banque(String code, String nom, int ouverture) throws SQLException {
    return asUser(ADMIN, "INSERT INTO bank_accounts (tenant_id, name, bank_name, account_type, currency, gl_account_id, opening_balance, opening_date) VALUES ('" + A + "', '" + nom
        + "', 'BOA', 'bank', 'XOF', '" + gl(code, nom, "asset") + "', " + ouverture + ", CURRENT_DATE - 60) RETURNING id::text");
  }

  private static String factureClient(String numero, int montant) throws SQLException {
    String id = asUser(ADMIN, "INSERT INTO ar_invoices (tenant_id, invoice_number, customer_id, invoice_date, due_date, subtotal, tax_amount, status, created_by) VALUES ('" + A + "', '" + numero
        + "', '" + CLIENT + "', CURRENT_DATE - 20, CURRENT_DATE - 5, " + montant + ", 0, 'draft', auth.uid()) RETURNING id::text");
    asUser(ADMIN, "UPDATE ar_invoices SET status = 'sent' WHERE id = '" + id + "' RETURNING id::text");
    return id;
  }

  private static String factureFournisseur(String numero, int montant) throws SQLException {
    return asUser(ADMIN, "INSERT INTO ap_invoices (tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount, created_by) VALUES ('" + A + "', '" + numero + "', '"
        + FOURNISSEUR + "', CURRENT_DATE - 20, CURRENT_DATE + 5, " + montant + ", 0, auth.uid()) RETURNING id::text");
  }

  private static void remplacer(String compte, String code, String nom, String type) throws SQLException {
    asUser(ADMIN, "SELECT replace_gl_account('" + compte + "', '" + code + "', '" + nom + "', '" + type + "')::text");
  }

  private static String resultat(String periode) throws SQLException {
    return asUser(ADMIN, "SELECT resultat_net::numeric(18,2)::text FROM gl_sig_view WHERE period = '" + periode + "' AND tenant_id = '" + A + "'");
  }

  private static String solde(String code, String sens) {
    return "(SELECT coalesce(sum(" + sens + "), 0)::numeric(18,2) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN gl_accounts g ON g.id = l.account_id"
        + " WHERE e.tenant_id = '" + A + "' AND e.status IN ('posted', 'reversed') AND g.code = '" + code + "')";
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
    return PostgresFixture.textAsAdmin(DATABASE, sql);
  }
}
