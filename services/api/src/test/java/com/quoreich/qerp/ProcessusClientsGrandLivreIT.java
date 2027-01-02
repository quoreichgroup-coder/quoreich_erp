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
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * V497, V498 (audit 67) — le processus Clients vers Grand livre d'un bout à l'autre, dans les deux modes de transfert.
 * Après chaque étape, la vérité est recalculée depuis les tables par une requête indépendante des fonctions de l'ERP :
 * factures moins règlements, avoirs et acomptes d'un côté, lignes des comptes 411 et 4191 de l'autre. Puis les droits de
 * saisie des écritures et la clôture menée en même temps qu'une comptabilisation.
 */
@SpringBootTest
class ProcessusClientsGrandLivreIT {

  private static final String DATABASE = "qerp_it_processus_clients";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String COMPTABLE = "aaaaaaaa-0497-0000-0000-000000000002";
  private static final String SAISIE = "aaaaaaaa-0497-0000-0000-000000000003";
  private static final String LECTEUR = "aaaaaaaa-0497-0000-0000-000000000004";
  private static final String VALIDEUR = "aaaaaaaa-0497-0000-0000-000000000005";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    for (String u : new String[] {COMPTABLE, SAISIE, LECTEUR, VALIDEUR}) {
      owner("INSERT INTO auth.users (id) VALUES ('" + u + "') ON CONFLICT DO NOTHING;"
          + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + u + "', '" + A + "', 'Membre') ON CONFLICT (id) DO NOTHING");
    }
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, COMPTABLE, "accountant", A, LECTEUR, "viewer", A);
  }

  /** Vérité indépendante à une date : {position nette par les pièces, position nette par les comptes 411 et 4191}. */
  private static String pieces(String client, String d) {
    String regle = "coalesce((SELECT sum(p.amount) FROM payments p WHERE p.%s = x.id AND p.payment_date <= '" + d + "'), 0)";
    String rembourse = "coalesce((SELECT sum(r.amount) FROM ar_customer_refunds r WHERE r.%s = x.id AND r.refund_date <= '" + d + "'), 0)";
    String par = " AND x.customer_id = '" + client + "'";
    return "(SELECT coalesce(sum(x.total - " + regle.formatted("ar_invoice_id") + "), 0) FROM ar_invoices x WHERE x.status NOT IN ('draft', 'cancelled') AND x.invoice_date <= '" + d + "'" + par + ")"
        + " - (SELECT coalesce(sum(x.total - " + regle.formatted("source_credit_note_id") + " - " + rembourse.formatted("credit_note_id") + "), 0) FROM ar_credit_notes x WHERE x.credit_date <= '" + d + "'" + par + ")"
        + " - (SELECT coalesce(sum(x.amount - " + regle.formatted("source_advance_id") + " - " + rembourse.formatted("advance_id") + "), 0) FROM ar_customer_advances x WHERE x.received_date <= '" + d + "'" + par + ")";
  }

  private static String comptes(String d) {
    return "(SELECT coalesce(sum(l.debit - l.credit), 0) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN gl_accounts a ON a.id = l.account_id"
        + " WHERE e.tenant_id = '" + A + "' AND e.status IN ('posted', 'reversed', 'pending') AND e.entry_date <= '" + d + "' AND (a.code LIKE '411%' OR a.code LIKE '4191%'))";
  }

  /** Relevé de compte du client à la même date, calculé comme l'écran : débits moins crédits, sans les imputations internes. */
  private static String releve(String client, String d) {
    return "(SELECT coalesce(sum(total), 0) FROM ar_invoices WHERE status NOT IN ('draft', 'cancelled') AND customer_id = '" + client + "' AND invoice_date <= '" + d + "')"
        + " - (SELECT coalesce(sum(p.amount), 0) FROM payments p JOIN ar_invoices i ON i.id = p.ar_invoice_id WHERE p.payment_type = 'ar_receipt' AND i.customer_id = '" + client + "' AND p.payment_date <= '" + d + "')"
        + " - (SELECT coalesce(sum(total), 0) FROM ar_credit_notes WHERE customer_id = '" + client + "' AND credit_date <= '" + d + "')"
        + " - (SELECT coalesce(sum(amount), 0) FROM ar_customer_advances WHERE customer_id = '" + client + "' AND received_date <= '" + d + "')"
        + " + (SELECT coalesce(sum(amount), 0) FROM ar_customer_refunds WHERE customer_id = '" + client + "' AND refund_date <= '" + d + "')";
  }

  @ParameterizedTest(name = "transfert {0}")
  @CsvSource({"on_post,2041", "on_request,2042"})
  @DisplayName("facture, encaissement, acompte, avoir, annulation, remboursements, devise : pièces = 411 et 4191 = balance âgée = relevé, chaque jour")
  void processusComplet(String mode, String an) throws SQLException {
    owner("INSERT INTO gl_transfer_settings(tenant_id, module_code, timing) VALUES ('" + A + "', 'AR', '" + mode + "') ON CONFLICT (tenant_id, module_code) DO UPDATE SET timing = '" + mode + "', consolidation = 'none'");
    String depart = texte("SELECT " + comptes(an + "-12-31"));
    String c = asUser(ADMIN, "INSERT INTO customers (tenant_id, name, credit_limit) VALUES ('" + A + "', 'Clinique Sainte-Anne " + an + "', 50000000) RETURNING id::text");
    String gl = asUser(ADMIN, "INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '5211" + an + "', 'Banque " + an + "', 'asset') RETURNING id::text");
    String b = "'" + asUser(ADMIN, "INSERT INTO bank_accounts (tenant_id, name, bank_name, account_type, currency, gl_account_id) VALUES ('" + A + "', 'Banque " + an
        + "', 'BOA', 'bank', 'XOF', '" + gl + "') RETURNING id::text") + "'";
    String tva = asUser(ADMIN, "INSERT INTO tax_codes (tenant_id, code, name, rate) VALUES ('" + A + "', 'TVA" + an + "', 'TVA 18 %', 18) RETURNING id::text");

    String f1 = brouillon(c, an + "-11-05", an + "-11-20", "NULL, NULL");
    asUser(COMPTABLE, "INSERT INTO ar_invoice_lines (tenant_id, invoice_id, line_no, description, quantity, unit_price, discount_pct, tax_code_id) VALUES ('" + A + "', '" + f1
        + "', 1, 'Lits médicalisés', 3, 450000, 10, '" + tva + "'), ('" + A + "', '" + f1 + "', 2, 'Installation', 1, 75000, 0, '" + tva + "') RETURNING id::text");
    concordance(mode, "brouillon sans effet", c, an, depart);
    asUser(COMPTABLE, "UPDATE ar_invoices SET status = 'sent' WHERE id = '" + f1 + "' RETURNING id::text");
    concordance(mode, "facture émise", c, an, depart);

    regler(c, an + "-11-25", "bank_transfer", "{\"invoice_id\":\"" + f1 + "\",\"amount\":500000}", b, "NULL");
    concordance(mode, "encaissement partiel", c, an, depart);
    String acompte = asUser(COMPTABLE, "SELECT record_customer_advance('" + c + "', '" + an + "-12-01', 'bank_transfer', 'ACP', 300000, NULL, " + b + ")::text");
    asUser(COMPTABLE, "SELECT apply_customer_credit('" + f1 + "', 'advance', '" + acompte + "', 200000, '" + an + "-12-05')::text");
    concordance(mode, "acompte imputé", c, an, depart);
    asUser(COMPTABLE, "SELECT create_ar_credit_note('" + f1 + "', 'Un lit retourné', '" + an + "-12-08', (SELECT jsonb_build_array(jsonb_build_object('invoice_line_id', id, 'quantity', 1))"
        + " FROM ar_invoice_lines WHERE invoice_id = '" + f1 + "' AND line_no = 1))::text");
    concordance(mode, "avoir partiel", c, an, depart);

    String reste = texte("SELECT (total - amount_paid)::text FROM ar_invoices WHERE id = '" + f1 + "'");
    String cheque = regler(c, an + "-12-10", "bank_transfer", "{\"invoice_id\":\"" + f1 + "\",\"amount\":" + reste + "}", b, "NULL");
    assertThat(texte("SELECT status FROM ar_invoices WHERE id = '" + f1 + "'")).isEqualTo("paid");
    assertThat(texte("SELECT count(*)::text FROM ar_letterings WHERE invoice_id = '" + f1 + "'")).as("soldée : lettrée").isEqualTo("1");
    asUser(ADMIN, "SELECT reverse_settlement('" + cheque + "', 'Chèque impayé', '" + an + "-12-15')::text");
    assertThat(texte("SELECT count(*)::text FROM ar_letterings WHERE invoice_id = '" + f1 + "'")).as("de nouveau due : délettrée").isEqualTo("0");
    // Entre le 10 et le 15, le chèque était en banque : le compte 411 et la balance âgée le montrent tous les deux.
    concordance(mode, "encaissement annulé cinq jours plus tard", c, an, depart);
    asUser(ADMIN, "SELECT refund_customer_credit('advance', '" + acompte + "', 50000, '" + an + "-12-16', 'bank_transfer', 'RB1', " + b + ")::text");
    concordance(mode, "acompte remboursé en partie", c, an, depart);

    String f2 = brouillon(c, an + "-12-02", an + "-12-20", "'USD', 600");
    asUser(COMPTABLE, "INSERT INTO ar_invoice_lines (tenant_id, invoice_id, line_no, description, quantity, unit_price, discount_pct, fx_unit_price, tax_code_id) VALUES ('" + A + "', '" + f2
        + "', 1, 'Consommables importés', 10, 0, 0, 33.33, '" + tva + "') RETURNING id::text");
    asUser(COMPTABLE, "UPDATE ar_invoices SET status = 'sent' WHERE id = '" + f2 + "' RETURNING id::text");
    regler(c, an + "-12-18", "bank_transfer", "{\"invoice_id\":\"" + f2 + "\",\"fx_amount\":200}", b, "620");
    String solde = texte("SELECT (fx_total - 200)::text FROM ar_invoices WHERE id = '" + f2 + "'");
    regler(c, an + "-12-20", "bank_transfer", "{\"invoice_id\":\"" + f2 + "\",\"fx_amount\":" + solde + "}", b, "590");
    concordance(mode, "facture en devise soldée à deux cours", c, an, depart);
    String n2 = asUser(COMPTABLE, "SELECT create_ar_credit_note('" + f2 + "', 'Marchandise refusée', '" + an + "-12-21', NULL)::text");
    asUser(COMPTABLE, "SELECT apply_customer_credit('" + f1 + "', 'credit_note', '" + n2 + "', 100000, '" + an + "-12-22')::text");
    asUser(ADMIN, "SELECT refund_customer_credit('credit_note', '" + n2 + "', 20000, '" + an + "-12-23', 'bank_transfer', 'RB2', " + b + ", 600)::text");
    concordance(mode, "avoir sur facture soldée, imputé puis remboursé", c, an, depart);

    if (mode.equals("on_request")) {
      assertThat(texte("SELECT count(*)::text FROM journal_entries WHERE tenant_id = '" + A + "' AND source LIKE 'ar_%' AND status = 'pending'")).as("rien au grand livre avant le transfert").isNotEqualTo("0");
      String jeton = asUser(ADMIN, "SELECT gl_transfer_snapshot('AR', '" + an + "-12-31') ->> 'token'");
      asUser(ADMIN, "SELECT transfer_gl_snapshot('AR', '" + an + "-12-31', '" + jeton + "')::text");
      assertThat(texte("SELECT count(*)::text FROM journal_entries WHERE tenant_id = '" + A + "' AND status = 'pending'")).isEqualTo("0");
      concordance(mode, "après transfert", c, an, depart);
    }
    // Balance, grand livre et contrôles : mêmes montants que la somme brute des lignes comptabilisées.
    for (String periode : new String[] {an + "-01-01', '" + an + "-12-31", an + "-12-01', '" + an + "-12-31"}) {
      String brut = "SELECT count(*)::text FROM (SELECT a.code, sum(l.debit) d, sum(l.credit) c FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN gl_accounts a ON a.id = l.account_id"
          + " WHERE e.tenant_id = get_user_tenant_id(auth.uid()) AND e.status IN ('posted', 'reversed') AND e.entry_date BETWEEN '" + periode.replace("', '", "' AND '") + "' GROUP BY 1) r FULL JOIN ";
      assertThat(asUser(COMPTABLE, brut + "(SELECT code, period_debit d, period_credit c FROM gl_balance('" + periode + "')) x USING (code) WHERE coalesce(r.d, 0) <> coalesce(x.d, 0) OR coalesce(r.c, 0) <> coalesce(x.c, 0)")).as("balance").isEqualTo("0");
      assertThat(asUser(COMPTABLE, brut + "(SELECT code, sum(debit) d, sum(credit) c FROM gl_ledger('" + periode + "') WHERE line_kind = 'line' GROUP BY 1) x USING (code) WHERE coalesce(r.d, 0) <> coalesce(x.d, 0) OR coalesce(r.c, 0) <> coalesce(x.c, 0)")).as("grand livre").isEqualTo("0");
    }
    assertThat(asUser(COMPTABLE, "SELECT sum(amount)::numeric(18,2)::text FROM financial_statement('BILAN_SYSCOHADA', '" + an + "-01-01', '" + an + "-12-31') WHERE line_code = 'BZ'"))
        .as("bilan équilibré").isEqualTo(asUser(COMPTABLE, "SELECT sum(amount)::numeric(18,2)::text FROM financial_statement('BILAN_SYSCOHADA', '" + an + "-01-01', '" + an + "-12-31') WHERE line_code = 'DZ'"));
    assertThat(asUser(COMPTABLE, "SELECT string_agg(check_code, ',') FROM gl_integrity_checks() WHERE check_code IN ('BALANCED', 'NOT_EMPTY', 'AUDIT_CHAIN') AND status <> 'pass'")).isNull();
  }

  private static String brouillon(String client, String date, String echeance, String devise) throws SQLException {
    return asUser(COMPTABLE, "INSERT INTO ar_invoices (tenant_id, invoice_number, customer_id, invoice_date, due_date, subtotal, tax_amount, status, created_by, currency, exchange_rate) VALUES ('" + A
        + "', 'F497-" + UUID.randomUUID().toString().substring(0, 8) + "', '" + client + "', '" + date + "', '" + echeance + "', 0, 0, 'draft', auth.uid(), " + devise + ") RETURNING id::text");
  }

  private static String regler(String client, String date, String moyen, String facture, String banque, String cours) throws SQLException {
    return asUser(COMPTABLE, "SELECT (record_settlement('ar', '" + client + "', '" + date + "', '" + moyen + "', 'REG', '[" + facture + "]'::jsonb, " + banque + ", " + cours + "))[1]::text");
  }

  private static void concordance(String mode, String etape, String client, String an, String depart) throws SQLException {
    for (String jour : new String[] {"-11-04", "-11-05", "-11-24", "-11-30", "-12-04", "-12-07", "-12-12", "-12-15", "-12-19", "-12-31"}) {
      String d = an + jour;
      String contexte = mode + ", " + etape + ", au " + d;
      String verite = texte("SELECT (" + pieces(client, d) + ")::numeric(18,2)::text");
      assertThat(texte("SELECT (" + comptes(d) + " - " + depart + ")::numeric(18,2)::text")).as("comptes 411 et 4191 : " + contexte).isEqualTo(verite);
      assertThat(texte("SELECT (" + releve(client, d) + ")::numeric(18,2)::text")).as("relevé : " + contexte).isEqualTo(verite);
      assertThat(asUser(COMPTABLE, "SELECT coalesce(sum(outstanding), 0)::numeric(18,2)::text FROM ar_aging_at('" + d + "') WHERE customer_id = '" + client + "'")).as("balance âgée : " + contexte).isEqualTo(verite);
      assertThat(asUser(COMPTABLE, "SELECT (coalesce(sum(receivable + receivable_pending - advances - advances_pending), 0) - " + depart + ")::numeric(18,2)::text FROM ar_ledger_at('" + d + "')")).as("comptes lus par l'écran : " + contexte).isEqualTo(verite);
    }
  }

  @Test
  @DisplayName("V498 : saisir et comptabiliser sont deux droits ; un rôle créé par la société peut saisir sans comptabiliser")
  void droitsDeSaisie() throws SQLException {
    owner("INSERT INTO erp_roles (id, tenant_id, name) VALUES ('aaaaaaaa-0497-0000-0000-0000000000aa', '" + A + "', 'Aide-comptable') ON CONFLICT DO NOTHING;"
        + "INSERT INTO erp_role_permissions (role_id, permission_code) VALUES ('aaaaaaaa-0497-0000-0000-0000000000aa', 'accounting.entry') ON CONFLICT DO NOTHING;"
        + "INSERT INTO user_role_assignments (tenant_id, user_id, role_id) SELECT '" + A + "', '" + SAISIE + "', 'aaaaaaaa-0497-0000-0000-0000000000aa' WHERE NOT EXISTS (SELECT 1 FROM user_role_assignments WHERE user_id = '" + SAISIE + "')");
    String e = ecriture(SAISIE, "2043-01-10");
    assertThatThrownBy(() -> asUser(SAISIE, "UPDATE journal_entries SET status = 'posted' WHERE id = '" + e + "' RETURNING id::text")).hasMessageContaining("accounting.post_entry");
    assertThatThrownBy(() -> asUser(SAISIE, "SELECT post_manual_journal_entries(ARRAY['" + e + "']::uuid[], false)::text")).hasMessageContaining("accounting.post_entry");
    assertThat(texte("SELECT status FROM journal_entries WHERE id = '" + e + "'")).isEqualTo("draft");
    asUser(COMPTABLE, "UPDATE journal_entries SET status = 'posted' WHERE id = '" + e + "' RETURNING id::text");
    assertThat(texte("SELECT status FROM journal_entries WHERE id = '" + e + "'")).isEqualTo("posted");
    assertThatThrownBy(() -> ecriture(LECTEUR, "2043-01-11")).hasMessageContaining("row-level security");
    assertThatThrownBy(() -> asUser(LECTEUR, "SELECT create_gl_entry_batch('Lot du lecteur')::text")).hasMessageContaining("accounting.entry");
  }

  @Test
  @DisplayName("V498 : comptabiliser sans saisir ; une écriture qui exige une approbation part en approbation au lieu de bloquer le lot")
  void comptabiliserSansSaisir() throws SQLException {
    owner("INSERT INTO erp_roles (id, tenant_id, name) VALUES ('aaaaaaaa-0497-0000-0000-0000000000bb', '" + A + "', 'Valideur comptable') ON CONFLICT DO NOTHING;"
        + "INSERT INTO erp_role_permissions (role_id, permission_code) VALUES ('aaaaaaaa-0497-0000-0000-0000000000bb', 'accounting.post_entry') ON CONFLICT DO NOTHING;"
        + "INSERT INTO user_role_assignments (tenant_id, user_id, role_id) VALUES ('" + A + "', '" + VALIDEUR + "', 'aaaaaaaa-0497-0000-0000-0000000000bb') ON CONFLICT DO NOTHING");
    String libre = ecriture(COMPTABLE, "2043-02-10"), soumise = ecriture(COMPTABLE, "2043-02-11");
    assertThat(asUser(VALIDEUR, "SELECT outcome FROM post_manual_journal_entries(ARRAY['" + libre + "']::uuid[], false)")).isEqualTo("posted");
    assertThatThrownBy(() -> ecriture(VALIDEUR, "2043-02-12")).hasMessageContaining("row-level security");
    owner("INSERT INTO gl_control_settings (tenant_id, manual_approval) VALUES ('" + A + "', true) ON CONFLICT (tenant_id) DO UPDATE SET manual_approval = true");
    try {
      assertThat(asUser(VALIDEUR, "SELECT outcome FROM post_manual_journal_entries(ARRAY['" + soumise + "']::uuid[], false)")).isEqualTo("submitted");
      assertThat(texte("SELECT status FROM journal_entries WHERE id = '" + soumise + "'")).isEqualTo("draft");
    } finally {
      owner("UPDATE gl_control_settings SET manual_approval = false WHERE tenant_id = '" + A + "'");
    }
  }

  private static String ecriture(String user, String date) throws SQLException {
    String id = UUID.randomUUID().toString();
    asUser(user, "INSERT INTO journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('" + id + "', '" + A + "', 'OD-" + id.substring(0, 8)
        + "', '" + date + "', 'Écriture d''essai', 'manual', 'draft', auth.uid()) RETURNING id::text");
    asUser(user, "INSERT INTO journal_lines (entry_id, account_id, debit, credit) SELECT '" + id + "', id, CASE WHEN code = '601' THEN 1000 ELSE 0 END, CASE WHEN code = '521' THEN 1000 ELSE 0 END"
        + " FROM gl_accounts WHERE tenant_id = '" + A + "' AND code IN ('601', '521') RETURNING id::text");
    return id;
  }

  private static Connection session(String user) throws SQLException {
    Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD);
    c.setAutoCommit(false);
    try (Statement st = c.createStatement()) {
      st.execute("SELECT set_config('request.jwt.claims', '{\"sub\":\"" + user + "\",\"role\":\"authenticated\"}', false)");
    }
    return c;
  }

  private static CompletableFuture<String> lancer(String user, String sql) {
    return CompletableFuture.supplyAsync(() -> {
      try {
        asUser(user, sql);
        return "fait";
      } catch (SQLException e) {
        return e.getSQLState();
      }
    });
  }

  @Test
  @DisplayName("clôture et comptabilisation en même temps : la seconde attend la première, jamais une écriture oubliée par la clôture")
  void clotureConcurrente() throws Exception {
    owner("INSERT INTO period_locks (tenant_id, period, module, status) SELECT '" + A + "', p, code, 'closed' FROM fiscal_modules, unnest(ARRAY['2044-03', '2044-04']) p"
        + " WHERE code <> 'GL' AND NOT (p = '2044-03' AND code = 'AR') ON CONFLICT DO NOTHING;"
        + "INSERT INTO gl_transfer_settings(tenant_id, module_code, timing) VALUES ('" + A + "', 'AR', 'on_post') ON CONFLICT (tenant_id, module_code) DO UPDATE SET timing = 'on_post';"
        // Les banques de cette société ne sont pas rapprochées : ce n'est pas l'objet du test (V516).
        + "INSERT INTO treasury_settings(tenant_id, close_control) VALUES ('" + A + "', 'off') ON CONFLICT (tenant_id) DO UPDATE SET close_control = 'off'");
    String client = asUser(ADMIN, "INSERT INTO customers (tenant_id, name) VALUES ('" + A + "', 'Client de la clôture') RETURNING id::text");
    String facture = brouillon(client, "2044-03-10", "2044-04-10", "NULL, NULL");
    asUser(COMPTABLE, "UPDATE ar_invoices SET subtotal = 1000 WHERE id = '" + facture + "' RETURNING id::text");
    try (Connection a = session(COMPTABLE); Statement st = a.createStatement()) {
      st.executeUpdate("UPDATE ar_invoices SET status = 'sent' WHERE id = '" + facture + "'");
      CompletableFuture<String> cloture = lancer(ADMIN, "SELECT set_period_status('2044-03', 'AR', 'closed', NULL)::text");
      assertThatThrownBy(() -> cloture.get(1500, TimeUnit.MILLISECONDS)).as("la clôture attend l'émission en cours").isInstanceOf(TimeoutException.class);
      a.commit();
      assertThat(cloture.get(20, TimeUnit.SECONDS)).isEqualTo("fait");
    }
    asUser(ADMIN, "SELECT set_period_status('2044-03', 'GL', 'closed', NULL)::text");
    assertThat(texte("SELECT e.status FROM journal_entries e JOIN ar_invoices i ON i.journal_entry_id = e.id WHERE i.id = '" + facture + "'")).as("l'écriture est comprise dans la clôture").isEqualTo("posted");

    String e2 = ecriture(COMPTABLE, "2044-04-10");
    try (Connection b = session(ADMIN); Statement st = b.createStatement()) {
      // Un brouillon empêche la clôture : on le comptabilise sur avril après l'avoir déplacé hors de la période le temps de clore.
      asUser(COMPTABLE, "UPDATE journal_entries SET entry_date = '2044-05-10' WHERE id = '" + e2 + "' RETURNING id::text");
      st.execute("SELECT set_period_status('2044-04', 'GL', 'closed', NULL)");
      String comptabiliser = "UPDATE journal_entries SET entry_date = '2044-04-10', status = 'posted' WHERE id = '" + e2 + "' RETURNING id::text";
      assertThatThrownBy(() -> asUser(COMPTABLE, comptabiliser)).as("refus immédiat pendant la clôture, sans attente ni blocage croisé").hasMessageContaining("en cours de clôture");
      b.commit();
      assertThatThrownBy(() -> asUser(COMPTABLE, comptabiliser)).as("puis période close").hasMessageContaining("clôturée");
    }
    assertThat(texte("SELECT status FROM journal_entries WHERE id = '" + e2 + "'")).isEqualTo("draft");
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
