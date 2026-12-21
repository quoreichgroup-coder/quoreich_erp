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
 * V421 / V422 — Grand livre + Trésorerie (audit 53) : la contre-passation exige un droit et ne casse plus le solde de
 * banque, un mouvement s'annule des deux côtés, la concordance compare la même date, le tableau des flux suit le rôle
 * des rubriques et non leur code.
 */
@SpringBootTest
class GrandLivreTresorerieIT {

  private static final String DATABASE = "qerp_it_gl_tresorerie";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String LECTEUR = "aaaaaaaa-0421-0000-0000-000000000001";
  private static final String COMPTABLE = "aaaaaaaa-0421-0000-0000-000000000002";
  private static final String CAISSIER = "aaaaaaaa-0421-0000-0000-000000000003";
  private static final String CLIENT = "c0000001-0000-0000-0000-000000000000";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    for (String u : new String[] {LECTEUR, COMPTABLE}) {
      owner("INSERT INTO auth.users (id) VALUES ('" + u + "') ON CONFLICT DO NOTHING;"
          + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + u + "', '" + A + "', 'Membre') ON CONFLICT (id) DO NOTHING");
    }
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, LECTEUR, "viewer", A, COMPTABLE, "accountant", A);
  }

  private static String gl(String code, String nom, String type) {
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '" + code + "', '" + nom + "', '" + type + "') ON CONFLICT (tenant_id, code) DO NOTHING");
    return texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '" + code + "'");
  }

  private static String tresorerie(String type, String nom, String glCode, int ouverture) throws SQLException {
    String id = asUser(ADMIN, "INSERT INTO bank_accounts (tenant_id, name, bank_name, account_type, currency, gl_account_id, opening_balance, opening_date)"
        + " VALUES ('" + A + "', '" + nom + "', 'BOA', '" + type + "', 'XOF', '" + gl(glCode, nom, "asset") + "', " + ouverture + ", '2036-01-01') RETURNING id::text");
    asUser(ADMIN, "SELECT set_default_treasury_account('" + id + "')::text");
    return id;
  }

  private static String solde(String compte) {
    return texte("SELECT balance::numeric(18,2)::text FROM bank_accounts WHERE id = '" + compte + "'");
  }

  private static String facture(int montant) throws SQLException {
    String id = asUser(ADMIN, "INSERT INTO ar_invoices (tenant_id, invoice_number, customer_id, invoice_date, due_date, subtotal, tax_amount, status, created_by)"
        + " VALUES (get_user_tenant_id(auth.uid()), 'F421-" + UUID.randomUUID().toString().substring(0, 8) + "', '" + CLIENT + "', '2036-03-01', '2036-06-30', " + montant
        + ", 0, 'draft', auth.uid()) RETURNING id::text");
    asUser(ADMIN, "UPDATE ar_invoices SET status = 'sent' WHERE id = '" + id + "' RETURNING id::text");
    return id;
  }

  private static String mouvement(String compte, String date, int montant, String libelle) throws SQLException {
    return asUser(ADMIN, "SELECT record_treasury_movement('" + compte + "', '" + date + "', " + montant + ", '" + gl("6311", "Frais bancaires", "expense") + "', '" + libelle + "')::text");
  }

  private static String ecritureDe(String mouvement) {
    return texte("SELECT journal_entry_id::text FROM bank_transactions WHERE id = '" + mouvement + "'");
  }

  private static String annuler(String mouvement, String date, String motif) throws SQLException {
    return asUser(ADMIN, "SELECT reverse_treasury_movement('" + mouvement + "', '" + date + "', '" + motif + "')::text");
  }

  /** « auxiliaire/grand livre/état » d'un livre à une date ; pour la trésorerie, le compte nommé. */
  private static String concordance(String livre, String nom, String date) throws SQLException {
    return asUser(ADMIN, "SELECT subledger || '/' || ledger || '/' || status FROM gl_subledger_reconciliation('" + date + "') WHERE area = '" + livre
        + "' AND label LIKE '%" + nom + "%'");
  }

  @Test
  @DisplayName("contre-passer depuis le grand livre : droit exigé, écriture portant un mouvement de trésorerie refusée, module d'origine toujours libre")
  void contrePassation() throws SQLException {
    String banque = tresorerie("bank", "Banque V421-1", "52141", 0);
    String m = mouvement(banque, "2036-04-01", -900, "Frais");
    String autre = texte("SELECT id::text FROM journal_entries WHERE id = '" + ecritureDe(m) + "'");
    assertThatThrownBy(() -> asUser(LECTEUR, "SELECT reverse_journal_entry('" + autre + "', '2036-04-02', 'x')::text"))
        .hasMessageContaining("accounting.reverse_entry");
    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT reverse_journal_entry('" + autre + "', '2036-04-02', 'x')::text"))
        .hasMessageContaining("porte un mouvement de trésorerie");

    String f = facture(1000);
    String p = asUser(ADMIN, "SELECT (record_settlement('ar', '" + CLIENT + "', '2036-04-03', 'bank_transfer', 'R421', '[{\"invoice_id\":\"" + f
        + "\",\"amount\":1000}]'::jsonb, '" + banque + "'))[1]::text");
    String ecriture = texte("SELECT journal_entry_id::text FROM payments WHERE id = '" + p + "'");
    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT reverse_journal_entry('" + ecriture + "', '2036-04-04', 'x')::text"))
        .as("un règlement s'annule dans son module").hasMessageContaining("dans son module");
    assertThat(solde(banque)).isEqualTo("100.00");
    asUser(COMPTABLE, "SELECT reverse_settlement('" + p + "', 'Chèque rejeté', '2036-04-04')::text");
    assertThat(solde(banque)).as("le module passe par le corps interne").isEqualTo("-900.00");
    assertThat(concordance("TRE", "Banque V421-1", "2036-12-31")).isEqualTo("-900.00/-900.00/pass");
    assertThat(texte("SELECT count(*)::text FROM pg_proc WHERE prosrc LIKE '%public.reverse_journal_entry(%'")).as("aucun module ne dépend du droit du grand livre").isEqualTo("0");
  }

  @Test
  @DisplayName("annuler un mouvement : banque et grand livre ensemble, une seule fois, motif, date, période ouverte, droit ; virement annulé des deux côtés")
  void annulation() throws SQLException {
    String banque = tresorerie("bank", "Banque V421-2", "52142", 0);
    String caisse = tresorerie("cash", "Caisse V421-2", "57142", 0);
    String m = mouvement(banque, "2036-05-02", -300, "Mauvaise contrepartie");
    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT reverse_treasury_movement('" + m + "', '2036-05-03', 'x')::text")).hasMessageContaining("treasury.reverse_txn");
    assertThatThrownBy(() -> annuler(m, "2036-05-03", " ")).hasMessageContaining("Motif");
    assertThatThrownBy(() -> annuler(m, "2036-05-01", "x")).hasMessageContaining("avant le mouvement");
    annuler(m, "2036-05-03", "Mauvaise contrepartie");
    assertThat(solde(banque)).isEqualTo("0.00");
    assertThat(texte("SELECT amount::numeric(18,2) || '/' || reversal_reason FROM bank_transactions WHERE reversal_of = '" + m + "'")).isEqualTo("300.00/Mauvaise contrepartie");
    assertThatThrownBy(() -> annuler(m, "2036-05-04", "x")).hasMessageContaining("déjà annulé");

    String v = asUser(ADMIN, "SELECT transfer_between_treasury_accounts('" + banque + "', '" + caisse + "', '2036-05-05', 1000, 'Alimentation')::text");
    assertThat(solde(banque) + " " + solde(caisse)).isEqualTo("-1000.00 1000.00");
    annuler(texte("SELECT id::text FROM bank_transactions WHERE journal_entry_id = '" + v + "' AND amount > 0"), "2036-05-06", "Virement non exécuté");
    assertThat(solde(banque) + " " + solde(caisse)).isEqualTo("0.00 0.00");
    for (String n : new String[] {"Banque V421-2", "Caisse V421-2"}) {
      assertThat(concordance("TRE", n, "2036-12-31")).isEqualTo("0.00/0.00/pass");
    }

    String fige = mouvement(banque, "2036-05-20", -50, "Frais de mai");
    owner("INSERT INTO period_locks (tenant_id, period, module, status) VALUES ('" + A + "', '2036-07', 'TREASURY', 'closed')");
    assertThatThrownBy(() -> annuler(fige, "2036-07-01", "x")).as("période de trésorerie fermée").isInstanceOf(SQLException.class);
    assertThat(solde(banque)).as("aucun effet partiel").isEqualTo("-50.00");
  }

  @Test
  @DisplayName("mouvement rapproché : annulation refusée ; mouvement annulé jamais proposé au rapprochement ni en suspens")
  void rapprochement() throws SQLException {
    String banque = tresorerie("bank", "Banque V421-3", "52143", 0);
    String faux = mouvement(banque, "2036-06-02", -400, "Frais faux compte");
    annuler(faux, "2036-06-02", "Mauvais compte");
    String bon = mouvement(banque, "2036-06-02", -400, "Frais bon compte");
    asUser(ADMIN, "SELECT import_bank_statement('" + banque + "', 'juin.csv', '2036-06-01', '2036-06-30', 0, -400,"
        + " '[{\"date\":\"2036-06-03\",\"label\":\"FRAIS\",\"amount\":-400}]'::jsonb)::text");
    assertThat(texte("SELECT matched_transaction_id::text FROM bank_statement_lines WHERE bank_account_id = '" + banque + "'"))
        .as("le mouvement annulé ne crée plus d'ambiguïté").isEqualTo(bon);
    assertThatThrownBy(() -> annuler(bon, "2036-06-10", "x")).hasMessageContaining("rapproché");
    String r = asUser(ADMIN, "SELECT prepare_bank_reconciliation('" + banque + "', '2036-06-30')::text");
    assertThat(texte("SELECT outstanding_receipts || '/' || outstanding_payments || '/' || unmatched_statement_lines FROM bank_reconciliations WHERE id = '" + r + "'"))
        .isEqualTo("0.00/0.00/0");
    asUser(ADMIN, "SELECT validate_bank_reconciliation('" + r + "')::text");
  }

  @Test
  @DisplayName("concordance à une date passée : trésorerie et clients comparés à la même date que le grand livre")
  void concordanceDatee() throws SQLException {
    String banque = tresorerie("bank", "Banque V421-4", "52144", 0);
    mouvement(banque, "2036-08-10", -100, "Frais août");
    mouvement(banque, "2036-09-10", -70, "Frais septembre");
    assertThat(concordance("TRE", "Banque V421-4", "2036-08-31")).isEqualTo("-100.00/-100.00/pass");
    assertThat(concordance("TRE", "Banque V421-4", "2036-09-30")).isEqualTo("-170.00/-170.00/pass");

    String avant = concordance("AR", "", "2036-08-31");
    String f = facture(5000);
    asUser(ADMIN, "SELECT (record_settlement('ar', '" + CLIENT + "', '2036-09-05', 'bank_transfer', 'R421-B', '[{\"invoice_id\":\"" + f
        + "\",\"amount\":5000}]'::jsonb, '" + banque + "'))[1]::text");
    String[] a = avant.split("/"), b = concordance("AR", "", "2036-08-31").split("/");
    assertThat(new java.math.BigDecimal(b[0]).subtract(new java.math.BigDecimal(a[0]))).as("ouverte fin août, encaissée en septembre").isEqualByComparingTo("5000");
    assertThat(new java.math.BigDecimal(b[1]).subtract(new java.math.BigDecimal(a[1]))).isEqualByComparingTo("5000");
  }

  @Test
  @DisplayName("écart de trésorerie : pièces en cause listées ; mouvement dont l'écriture a été contre-passée seule, régularisé à la même date")
  void ecarts() throws SQLException {
    String banque = tresorerie("bank", "Banque V421-5", "52145", 0);
    String m = mouvement(banque, "2036-10-10", -250, "Frais octobre");
    // État laissé par la contre-passation d'avant V421 : le grand livre seul.
    asUserOwner("SELECT qerp_module_internal.reverse_journal_entry('" + ecritureDe(m) + "', '2036-10-12', 'avant V421')");
    assertThat(concordance("TRE", "Banque V421-5", "2036-12-31")).isEqualTo("-250.00/0.00/warning");
    assertThat(asUser(ADMIN, "SELECT string_agg(kind || ':' || entry_date || ':' || ledger_amount || ':' || treasury_amount, ' ') FROM treasury_reconciliation_gaps('2036-12-31')"
        + " WHERE account_name = 'Banque V421-5'")).isEqualTo("ledger_only:2036-10-12:250.00:0.00");
    annuler(m, "2036-11-30", "Régularisation");
    assertThat(texte("SELECT transaction_date::text FROM bank_transactions WHERE reversal_of = '" + m + "'")).as("à la date de la contre-passation").isEqualTo("2036-10-12");
    assertThat(texte("SELECT count(*)::text FROM journal_entries WHERE source = 'reversal' AND description LIKE '%avant V421%'")).as("pas de seconde contre-passation").isEqualTo("1");
    assertThat(concordance("TRE", "Banque V421-5", "2036-10-31")).isEqualTo("0.00/0.00/pass");
    assertThat(asUser(ADMIN, "SELECT count(*)::text FROM treasury_reconciliation_gaps('2036-12-31') WHERE account_name = 'Banque V421-5'")).isEqualTo("0");
  }

  @Test
  @DisplayName("tableau des flux : les rubriques de contrôle sont reconnues par leur rôle, quels que soient leurs codes")
  void rolesDesRubriques() throws SQLException {
    owner("INSERT INTO report_layouts (code, name, kind, framework_code) SELECT 'TFT_ESSAI', 'Flux à codes différents', kind, framework_code FROM report_layouts WHERE code = 'TFT_SYSCOHADA';"
        + "INSERT INTO report_lines (layout_code, code, label, line_order, kind, sign, formula, control_role) SELECT 'TFT_ESSAI', 'C' || code, label, line_order, kind, sign,"
        + " (SELECT jsonb_agg(jsonb_build_array('C' || (f ->> 0), f -> 1)) FROM jsonb_array_elements(formula) f), control_role FROM report_lines WHERE layout_code = 'TFT_SYSCOHADA';"
        + "INSERT INTO report_line_rules (layout_code, line_code, prefix, balance_side) SELECT 'TFT_ESSAI', 'C' || line_code, prefix, balance_side FROM report_line_rules WHERE layout_code = 'TFT_SYSCOHADA'");
    mouvement(tresorerie("bank", "Banque V421-6", "52146", 0), "2037-02-01", -600, "Frais 2037");
    String somme = "SELECT string_agg(ltrim(line_code, 'C') || ':' || amount, ' ' ORDER BY line_order) FROM financial_statement('%s', '2037-01-01', '2037-12-31')";
    // ltrim retire aussi un « C » du code d'origine : même traitement des deux côtés.
    String reference = asUser(ADMIN, somme.formatted("TFT_SYSCOHADA"));
    assertThat(reference).contains("-600.00");
    assertThat(asUser(ADMIN, somme.formatted("TFT_ESSAI"))).isEqualTo(reference);
    assertThat(asUser(ADMIN, "SELECT count(*)::text FROM cash_flow_details('TFT_ESSAI', '2037-01-01', '2037-12-31') WHERE line_code = 'CZA'")).isEqualTo("0");
  }

  @Test
  @DisplayName("isolation : une autre société ne lit ni n'annule un mouvement, un compte ou une écriture qui ne lui appartient pas")
  void isolation() throws SQLException {
    String beta = PostgresFixture.BETA_USER;
    PostgresFixture.grantRoles(DATABASE, beta, "admin", PostgresFixture.BETA_TENANT);
    String banque = tresorerie("bank", "Banque V421-7", "52147", 0);
    String m = mouvement(banque, "2036-03-02", -800, "Frais Alpha");
    String e = ecritureDe(m);
    // Écart volontaire chez Alpha : Beta ne doit pas en voir les pièces.
    asUserOwner("SELECT qerp_module_internal.reverse_journal_entry('" + e + "', '2036-03-03', 'écart Alpha')");
    assertThat(asUser(ADMIN, "SELECT count(*)::text FROM treasury_reconciliation_gaps('2036-12-31') WHERE account_name = 'Banque V421-7'")).isEqualTo("1");

    String avant = texte("SELECT (SELECT count(*) FROM bank_transactions) || '/' || (SELECT count(*) FROM journal_entries)");
    assertThatThrownBy(() -> asUser(beta, "SELECT reverse_treasury_movement('" + m + "', '2036-03-04', 'x')::text")).hasMessageContaining("introuvable");
    assertThatThrownBy(() -> asUser(beta, "SELECT reverse_journal_entry('" + e + "', '2036-03-04', 'x')::text")).isInstanceOf(SQLException.class);
    assertThat(asUser(beta, "SELECT coalesce(treasury_balance_at('" + banque + "', '2036-12-31')::text, 'rien')")).isEqualTo("rien");
    assertThat(asUser(beta, "SELECT count(*)::text FROM treasury_reconciliation_gaps('2036-12-31')")).isEqualTo("0");
    assertThat(asUser(beta, "SELECT count(*)::text FROM gl_subledger_reconciliation('2036-12-31') WHERE label LIKE '%V421%'")).isEqualTo("0");
    assertThat(texte("SELECT (SELECT count(*) FROM bank_transactions) || '/' || (SELECT count(*) FROM journal_entries)")).as("aucune écriture").isEqualTo(avant);
    annuler(m, "2036-03-04", "Régularisation");
  }

  @Test
  @DisplayName("un rôle de module sans droit du grand livre annule sa pièce ; fournisseurs et acomptes concordent à une date passée")
  void moduleSansDroitDuGrandLivre() throws SQLException {
    String banque = tresorerie("bank", "Banque V421-8", "52148", 0);
    String role = UUID.randomUUID().toString();
    owner("INSERT INTO auth.users (id) VALUES ('" + CAISSIER + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + CAISSIER + "', '" + A + "', 'Caissier') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO erp_roles (id, tenant_id, name, is_system) VALUES ('" + role + "', '" + A + "', 'Annulation des règlements', false);"
        + "INSERT INTO erp_role_permissions (role_id, permission_code) VALUES ('" + role + "', 'ap.reverse_payment');"
        + "INSERT INTO user_role_assignments (user_id, role_id, tenant_id, assigned_by) VALUES ('" + CAISSIER + "', '" + role + "', '" + A + "', '" + ADMIN + "')");
    assertThat(asUser(CAISSIER, "SELECT has_permission(auth.uid(), 'accounting.reverse_entry')::text")).isEqualTo("false");

    String fournisseur = UUID.randomUUID().toString();
    String f = UUID.randomUUID().toString();
    owner("INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + fournisseur + "', '" + A + "', 'Fournisseur V421');"
        + "INSERT INTO ap_invoices (id, tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount, status, approval_status, created_by)"
        + " VALUES ('" + f + "', '" + A + "', 'FF-V421', '" + fournisseur + "', '2036-08-02', '2036-09-30', 7000, 0, 'draft', 'draft', '" + ADMIN + "');"
        + "UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = '" + f + "'");
    String dette = concordance("AP", "", "2036-08-31");
    String p = asUser(ADMIN, "SELECT (record_settlement('ap', '" + fournisseur + "', '2036-09-05', 'check', 'CHQ-V421', '[{\"invoice_id\":\"" + f
        + "\",\"amount\":7000}]'::jsonb, '" + banque + "'))[1]::text");
    assertThat(concordance("AP", "", "2036-08-31")).as("dette de fin août, payée en septembre").isEqualTo(dette).endsWith("/pass").doesNotStartWith("0");
    assertThat(solde(banque)).isEqualTo("-7000.00");

    asUser(CAISSIER, "SELECT reverse_settlement('" + p + "', 'Chèque perdu', '2036-09-06')::text");
    assertThat(solde(banque)).isEqualTo("0.00");
    assertThat(concordance("TRE", "Banque V421-8", "2036-09-30")).isEqualTo("0.00/0.00/pass");

    String acompte = asUser(ADMIN, "SELECT record_customer_advance('" + CLIENT + "', '2036-08-10', 'check', 'ACP-V421', 3000, NULL, '" + banque + "')::text");
    String avances = concordance("ADVANCES", "", "2036-08-31");
    assertThat(avances).endsWith("/pass").doesNotStartWith("0");
    asUser(ADMIN, "SELECT apply_customer_credit('" + facture(3000) + "', 'advance', '" + acompte + "', 3000, '2036-09-10')::text");
    assertThat(concordance("ADVANCES", "", "2036-08-31")).as("acompte imputé en septembre").isEqualTo(avances);
  }

  @Test
  @DisplayName("V423 : règlements passés avant le compte de trésorerie, repris du grand livre une seule fois ; ouverture proposée jamais comptée deux fois")
  void repriseDuGrandLivre() throws SQLException {
    owner("UPDATE bank_accounts SET is_default = false WHERE tenant_id = '" + A + "'");
    String reglement = "SELECT (record_settlement('ar', '" + CLIENT + "', '%s', 'bank_transfer', '%s', '[{\"invoice_id\":\"%s\",\"amount\":%d}]'::jsonb, NULL))[1]::text";
    String p1 = asUser(ADMIN, reglement.formatted("2036-03-10", "R423-1", facture(4000), 4000));
    String p2 = asUser(ADMIN, reglement.formatted("2036-03-11", "R423-2", facture(1500), 1500));
    assertThat(texte("SELECT coalesce(bank_account_id::text, 'aucun') FROM payments WHERE id = '" + p1 + "'")).isEqualTo("aucun");
    asUser(ADMIN, "SELECT reverse_settlement('" + p2 + "', 'Chèque rejeté', '2036-03-12')::text");
    String compte = texte("SELECT a.id::text FROM journal_lines l JOIN gl_accounts a ON a.id = l.account_id WHERE l.debit = 4000 AND l.entry_id = (SELECT journal_entry_id FROM payments WHERE id = '" + p1 + "')");
    assertThat(asUser(ADMIN, "SELECT treasury_opening_proposal('" + compte + "', '2036-03-11')::numeric(18,2)::text")).isEqualTo("5500.00");
    assertThat(asUser(PostgresFixture.BETA_USER, "SELECT treasury_opening_proposal('" + compte + "', '2036-03-11')::text")).as("autre société").isEqualTo("0");

    String creer = "INSERT INTO bank_accounts (tenant_id, name, bank_name, account_type, currency, gl_account_id, opening_balance, opening_date) VALUES ('" + A
        + "', 'Banque V423', 'BOA', 'bank', 'XOF', '" + compte + "', %d, '2036-03-11') RETURNING id::text";
    String banque = asUser(ADMIN, creer.formatted(0));
    assertThat(concordance("TRE", "Banque V423", "2036-12-31")).isEqualTo("0.00/4000.00/warning");
    assertThatThrownBy(() -> asUser(LECTEUR, "SELECT adopt_ledger_entries('" + banque + "')::text")).hasMessageContaining("treasury.manage_accounts");
    PostgresFixture.grantRoles(DATABASE, PostgresFixture.BETA_USER, "admin", PostgresFixture.BETA_TENANT);
    assertThatThrownBy(() -> asUser(PostgresFixture.BETA_USER, "SELECT adopt_ledger_entries('" + banque + "')::text")).hasMessageContaining("introuvable");
    String ecritures = texte("SELECT count(*)::text FROM journal_entries");
    assertThat(asUser(ADMIN, "SELECT adopt_ledger_entries('" + banque + "')::text")).as("deux règlements et une annulation").isEqualTo("3");
    assertThat(asUser(ADMIN, "SELECT adopt_ledger_entries('" + banque + "')::text")).as("une seule fois").isEqualTo("0");
    assertThat(texte("SELECT count(*)::text FROM journal_entries")).as("aucune écriture créée").isEqualTo(ecritures);
    assertThat(concordance("TRE", "Banque V423", "2036-12-31")).isEqualTo("4000.00/4000.00/pass");
    assertThat(texte("SELECT string_agg(source || ':' || amount::int || ':' || (payment_id IS NOT NULL) || ':' || (reversal_of IS NOT NULL), ' ' ORDER BY transaction_date) FROM bank_transactions WHERE bank_account_id = '"
        + banque + "'")).isEqualTo("payment:4000:true:false payment:1500:true:false payment:-1500:true:true");
    // Le règlement repris s'annule ensuite comme les autres, des deux côtés.
    asUser(ADMIN, "SELECT reverse_settlement('" + p1 + "', 'Impayé', '2036-03-20')::text");
    assertThat(concordance("TRE", "Banque V423", "2036-12-31")).isEqualTo("0.00/0.00/pass");

    // Même situation, mais avec l'ouverture proposée : rien à reprendre, sauf la pièce antidatée passée ensuite.
    owner("DELETE FROM bank_transactions WHERE bank_account_id = '" + banque + "'; UPDATE payments SET bank_account_id = NULL WHERE bank_account_id = '" + banque
        + "'; DELETE FROM bank_accounts WHERE id = '" + banque + "'");
    String avecOuverture = asUser(ADMIN, creer.formatted(5500));
    assertThat(asUser(ADMIN, "SELECT adopt_ledger_entries('" + avecOuverture + "')::text")).as("annulations du 12 et du 20 mars seulement").isEqualTo("2");
    assertThat(concordance("TRE", "Banque V423", "2036-12-31")).isEqualTo("0.00/0.00/pass");
  }

  @Test
  @DisplayName("V424 : comptes attendus lus du référentiel de la société, les mêmes que ceux du contrôle de la base")
  void comptesAttendus() throws SQLException {
    String lire = "SELECT string_agg(account_type || ':' || array_to_string(prefixes, ','), ' ' ORDER BY account_type) FROM treasury_account_prefixes()";
    assertThat(asUser(LECTEUR, lire)).isEqualTo("bank:52,53,57 cash:57 mobile_money:55");
    String plan = "UPDATE charts SET framework_code = '%s' WHERE tenant_id = '" + A + "' AND kind = 'operational'";
    asUser(ADMIN, "SELECT operational_chart_id('" + A + "')::text");
    owner(plan.formatted("PCG_FR"));
    try {
      assertThat(asUser(ADMIN, lire)).isEqualTo("bank:51,53 cash:53 mobile_money:51");
      assertThat(tresorerie("bank", "Banque V424", "512", 0)).as("512 accepté par la base sous PCG").isNotBlank();
      assertThatThrownBy(() -> tresorerie("cash", "Caisse V424", "57424", 0)).hasMessageContaining("53x");
    } finally {
      owner(plan.formatted("SYSCOHADA_REVISE"));
    }
  }

  /** Corps interne appelé au nom d'un utilisateur, comme le font les modules. */
  private static void asUserOwner(String sql) {
    owner("BEGIN; SELECT set_config('request.jwt.claims', '{\"sub\":\"" + ADMIN + "\",\"role\":\"authenticated\"}', true); " + sql + "; COMMIT;");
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
