package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/** V813 : corrections de l'audit Ventes et clients, un test par constat (V-01 à V-16) ; V818 : acomptes et avoirs en devise. */
@SpringBootTest
@AutoConfigureMockMvc
class AuditVentesIT {

  private static final String DATABASE = "qerp_it_audit_ventes";
  private static final String T = "33333333-3333-3333-3333-333333333813";
  private static final String U = "cccccccc-0000-0000-0000-000000000813";
  private static final String COMMIS = "cccccccc-0000-0000-0000-000000001813";
  private static final String C = "00000000-0000-0000-0000-0000000c0813";
  private static final String F = "00000000-0000-0000-0000-0000000f0813";
  private static final String BANQUE = "00000000-0000-0000-0000-0000000b0813";
  private static final String BANQUE_2 = "00000000-0000-0000-0000-0000000b1813";
  private static boolean prete;

  @Autowired private MockMvc mockMvc;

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

  @BeforeEach
  void societe() {
    if (prete) return;
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    owner("INSERT INTO tenants (id, name) VALUES ('" + T + "', 'Comptoir des Savanes');"
        + "INSERT INTO auth.users (id) VALUES ('" + U + "'), ('" + COMMIS + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + U + "', '" + T + "', 'Comptable'), ('" + COMMIS + "', '" + T + "', 'Commis')"
        + " ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id;"
        + "INSERT INTO customers (id, tenant_id, name, email) VALUES ('" + C + "', '" + T + "', 'Client Kaya', 'kaya@example.test');"
        + "INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + F + "', '" + T + "', 'Fournisseur Accra')");
    PostgresFixture.completeCompanyFixture(DATABASE, T);
    PostgresFixture.applySyscohada(DATABASE, T);
    PostgresFixture.grantRoles(DATABASE, U, "admin", T);
    owner("INSERT INTO ar_general_settings (tenant_id, auto_numbering) VALUES ('" + T + "', false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET auto_numbering = false;"
        + "INSERT INTO exchange_rates (tenant_id, base_currency, currency, rate_date, rate, source) VALUES"
        + " ('" + T + "', 'XOF', 'USD', '2031-05-01', 600, 'Banque'), ('" + T + "', 'XOF', 'USD', '2031-06-01', 620, 'Banque');"
        + "INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + T + "', '521813', 'Banque principale', 'asset'),"
        + " ('" + T + "', '522813', 'Banque secondaire', 'asset');"
        + "INSERT INTO bank_accounts (id, tenant_id, name, bank_name, account_number, account_type, gl_account_id)"
        + " SELECT '" + BANQUE + "', '" + T + "', 'Principale', 'Banque', '1', 'bank', id FROM gl_accounts WHERE tenant_id = '" + T + "' AND code = '521813';"
        + "INSERT INTO bank_accounts (id, tenant_id, name, bank_name, account_number, account_type, gl_account_id)"
        + " SELECT '" + BANQUE_2 + "', '" + T + "', 'Secondaire', 'Banque', '2', 'bank', id FROM gl_accounts WHERE tenant_id = '" + T + "' AND code = '522813'");
    prete = true;
  }

  /** Brouillon à une ligne (sans TVA), daté du 2 mai 2031 ; prix en devise si une devise est donnée. */
  private static String brouillon(String numero, String devise, String quantite, String prix, String remise) {
    String cur = devise == null ? "NULL" : "'" + devise + "'";
    owner("INSERT INTO ar_invoices (tenant_id, invoice_number, customer_id, invoice_date, due_date, currency, status, created_by)"
        + " VALUES ('" + T + "', '" + numero + "', '" + C + "', '2031-05-02', '2031-06-01', " + cur + ", 'draft', '" + U + "')");
    String id = texte("SELECT id::text FROM ar_invoices WHERE tenant_id = '" + T + "' AND invoice_number = '" + numero + "'");
    owner("INSERT INTO ar_invoice_lines (tenant_id, invoice_id, line_no, description, quantity, unit_price, fx_unit_price, discount_pct)"
        + " VALUES ('" + T + "', '" + id + "', 1, 'Prestation', " + quantite + ", " + prix + ", " + (devise == null ? "NULL" : prix) + ", " + remise + ")");
    return id;
  }

  private static String emise(String numero, String devise, String quantite, String prix, String remise) {
    String id = brouillon(numero, devise, quantite, prix, remise);
    owner("UPDATE ar_invoices SET status = 'sent' WHERE id = '" + id + "'");
    return id;
  }

  private static String etat(String facture) {
    return texte("SELECT total || ' ' || amount_paid || ' ' || status FROM ar_invoices WHERE id = '" + facture + "'");
  }

  @Test
  @DisplayName("V-01, V-02 : une relance envoie le message entier, avec le solde dans la devise de la facture")
  void relances() throws SQLException {
    assertThat(texte("SELECT count(template)::text FROM ar_dunning_rules WHERE tenant_id = '" + T + "'"))
        .as("aucun titre proposé à la place du message").isEqualTo("0");
    String f = emise("AV-REL", "USD", "1", "1000", "0");
    owner("ALTER TABLE ar_invoices DISABLE TRIGGER USER; UPDATE ar_invoices SET due_date = CURRENT_DATE - 10 WHERE id = '" + f
        + "'; ALTER TABLE ar_invoices ENABLE TRIGGER USER");
    assertThat(asUser("SELECT balance || ' ' || currency FROM ar_dunning_candidates() WHERE invoice_id = '" + f + "'")).isEqualTo("1000.00 USD");
    assertThat(asUser("SELECT message FROM ar_dunning_candidates() WHERE invoice_id = '" + f + "'"))
        .contains("Client Kaya", "AV-REL", "1000.00 USD", "Merci de procéder à son règlement");
  }

  @Test
  @DisplayName("V-03 : deux avoirs partiels soldent exactement une facture en devise au prix unitaire arrondi")
  void avoirsPartiels() throws SQLException {
    owner("INSERT INTO exchange_rates (tenant_id, base_currency, currency, rate_date, rate, source) VALUES ('" + T + "', 'XOF', 'GBP', '2031-05-01', 600.123, 'Banque')");
    String f = emise("AV-AVOIR", "GBP", "1000", "0.01", "0");
    assertThat(etat(f)).isEqualTo("6001.23 0.00 sent");
    String ligne = texte("SELECT id::text FROM ar_invoice_lines WHERE invoice_id = '" + f + "'");
    asUser("SELECT create_ar_credit_note('" + f + "', 'Retour', '2031-05-10', '[{\"invoice_line_id\":\"" + ligne + "\",\"quantity\":500}]'::jsonb)::text");
    asUser("SELECT create_ar_credit_note('" + f + "', 'Retour du reste', '2031-05-11', NULL)::text");
    assertThat(etat(f)).isEqualTo("6001.23 6001.23 paid");
  }

  @Test
  @DisplayName("V-04 : changer la date d'un brouillon en devise reconvertit ses lignes et son total (client et fournisseur)")
  void coursRecalculeDuBrouillon() throws SQLException {
    String f = brouillon("AV-COURS", "USD", "2", "500", "0");
    asUser("UPDATE ar_invoices SET invoice_date = '2031-06-02', due_date = '2031-07-02' WHERE id = '" + f + "' RETURNING id::text");
    assertThat(texte("SELECT total || ' ' || fx_total FROM ar_invoices WHERE id = '" + f + "'")).isEqualTo("620000.00 1000.00");

    owner("INSERT INTO ap_invoices (tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount, total, currency, created_by)"
        + " VALUES ('" + T + "', 'FF-COURS', '" + F + "', '2031-05-02', '2031-07-02', 0, 0, 0, 'USD', '" + U + "')");
    String a = texte("SELECT id::text FROM ap_invoices WHERE tenant_id = '" + T + "' AND invoice_number = 'FF-COURS'");
    owner("INSERT INTO ap_invoice_lines (tenant_id, invoice_id, line_no, description, quantity, unit_price, fx_unit_price)"
        + " VALUES ('" + T + "', '" + a + "', 1, 'Achat', 2, 500, 500)");
    asUser("UPDATE ap_invoices SET invoice_date = '2031-06-02' WHERE id = '" + a + "' RETURNING id::text");
    assertThat(texte("SELECT total || ' ' || fx_total FROM ap_invoices WHERE id = '" + a + "'")).isEqualTo("620000.00 1000.00");
  }

  @Test
  @DisplayName("V-04 : un cours changé au moment de l'émission se retrouve dans les lignes, l'en-tête et l'écriture")
  void coursRecalculeALEmission() throws SQLException {
    String f = brouillon("AV-EMIS", "USD", "2", "500", "0");
    asUser("UPDATE ar_invoices SET invoice_date = '2031-06-02', due_date = '2031-07-02', status = 'sent' WHERE id = '" + f + "' RETURNING id::text");
    assertThat(etat(f)).isEqualTo("620000.00 0.00 sent");
    assertThat(texte("SELECT unit_price || ' ' || net_amount FROM ar_invoice_lines WHERE invoice_id = '" + f + "'")).isEqualTo("310000.00 620000.00");
    assertThat(texte("SELECT sum(l.debit)::numeric(18,2) || ' ' || sum(l.credit)::numeric(18,2) FROM journal_lines l"
        + " JOIN ar_invoices i ON i.journal_entry_id = l.entry_id WHERE i.id = '" + f + "'")).isEqualTo("620000.00 620000.00");
    assertThat(asUser("SELECT ar_invoice_fx_outstanding('" + f + "')::text")).isEqualTo("1000.00");
  }

  @Test
  @DisplayName("V-05 : un encaissement réparti passe en une transaction, sur le compte de trésorerie choisi")
  void encaissementReparti() throws Exception {
    String f1 = emise("AV-ENC-1", null, "1", "1000", "0");
    String f2 = emise("AV-ENC-2", null, "1", "500", "0");
    encaisser(f1, "1000", f2, "600").andExpect(status().is(422)).andExpect(jsonPath("$.code").value("QG005"));
    assertThat(etat(f1)).as("la seconde imputation refusée annule la première").isEqualTo("1000.00 0.00 sent");

    encaisser(f1, "1000", f2, "200").andExpect(status().isOk());
    assertThat(etat(f1)).isEqualTo("1000.00 1000.00 paid");
    assertThat(etat(f2)).isEqualTo("500.00 200.00 partially_paid");
    assertThat(texte("SELECT count(*)::text FROM payments WHERE bank_account_id = '" + BANQUE_2 + "' AND ar_invoice_id IN ('" + f1 + "', '" + f2 + "')")).isEqualTo("2");
  }

  private org.springframework.test.web.servlet.ResultActions encaisser(String f1, String m1, String f2, String m2) throws Exception {
    return mockMvc.perform(post("/api/v1/ar/settlements").with(jwt().jwt(j -> j.subject(U))).contentType(MediaType.APPLICATION_JSON)
        .content("{\"party_id\":\"" + C + "\",\"payment_date\":\"2031-05-20\",\"payment_method\":\"bank_transfer\",\"reference\":\"VIR\",\"bank_account_id\":\""
            + BANQUE_2 + "\",\"exchange_rate\":null,\"allocations\":[{\"invoice_id\":\"" + f1 + "\",\"amount\":" + m1 + "},{\"invoice_id\":\"" + f2
            + "\",\"amount\":" + m2 + "}]}"));
  }

  @Test
  @DisplayName("V-06 : un rôle de la société qui porte ar.invoice facture par l'API ; l'encaissement demande ar.receipt")
  void droitsDuCatalogue() throws Exception {
    owner("WITH r AS (INSERT INTO erp_roles (tenant_id, name) VALUES ('" + T + "', 'Commis de facturation') RETURNING id),"
        + " p AS (INSERT INTO erp_role_permissions (role_id, permission_code) SELECT id, 'ar.invoice' FROM r)"
        + " INSERT INTO user_role_assignments (user_id, role_id, tenant_id) SELECT '" + COMMIS + "', id, '" + T + "' FROM r");
    mockMvc.perform(post("/api/v1/ar/invoices").with(jwt().jwt(j -> j.subject(COMMIS))).contentType(MediaType.APPLICATION_JSON)
        .content("{\"invoiceNumber\":\"AV-COMMIS\",\"customerId\":\"" + C + "\",\"invoiceDate\":\"2031-05-02\",\"dueDate\":\"2031-06-01\",\"subtotal\":100,\"taxAmount\":0}"))
        .andExpect(status().isCreated());
    String f = texte("SELECT id::text FROM ar_invoices WHERE tenant_id = '" + T + "' AND invoice_number = 'AV-COMMIS'");
    mockMvc.perform(post("/api/v1/ar/invoices/" + f + "/payments").with(jwt().jwt(j -> j.subject(COMMIS))).contentType(MediaType.APPLICATION_JSON)
        .content("{\"amount\":10,\"paymentDate\":\"2031-05-20\"}"))
        .andExpect(status().isForbidden()).andExpect(jsonPath("$.error").value(containsString("ar.receipt")));
  }

  @Test
  @DisplayName("V-07 : l'API rend le hors taxes et la TVA en devise, imprimés sur la facture")
  void totauxEnDevise() throws Exception {
    String f = emise("AV-DEV", "USD", "2", "500", "0");
    mockMvc.perform(get("/api/v1/ar/invoices/" + f).with(jwt().jwt(j -> j.subject(U)))).andExpect(status().isOk())
        .andExpect(jsonPath("$.fxSubtotal").value(1000.0)).andExpect(jsonPath("$.fxTaxAmount").value(0.0)).andExpect(jsonPath("$.fxTotal").value(1000.0));
  }

  @Test
  @DisplayName("V-10 : une période close se dit telle quelle (422, QG003), pas « règles comptables »")
  void periodeCloseExpliquee() throws Exception {
    owner("INSERT INTO period_locks (tenant_id, period, module, status) VALUES ('" + T + "', '2030-01', 'AR', 'closed')");
    mockMvc.perform(post("/api/v1/ar/invoices").with(jwt().jwt(j -> j.subject(U))).contentType(MediaType.APPLICATION_JSON)
        .content("{\"invoiceNumber\":\"AV-CLOSE\",\"customerId\":\"" + C + "\",\"invoiceDate\":\"2030-01-10\",\"dueDate\":\"2030-02-10\",\"subtotal\":100,\"taxAmount\":0}"))
        .andExpect(status().is(422)).andExpect(jsonPath("$.code").value("QG003")).andExpect(jsonPath("$.error").value(containsString("2030-01")));
  }

  @Test
  @DisplayName("V-12 : les acomptes et avoirs à déduire de l'encours se lisent depuis les ventes")
  void creditsDuClient() throws Exception {
    asUser("SELECT record_customer_advance('" + C + "', '2031-05-05', 'bank_transfer', 'ACOMPTE', 250)::text");
    mockMvc.perform(get("/api/v1/sales/customers/" + C + "/credits").with(jwt().jwt(j -> j.subject(U)))).andExpect(status().isOk())
        .andExpect(jsonPath("$.advances.length()").value(1)).andExpect(jsonPath("$.creditNotes").isArray());
  }

  @Test
  @DisplayName("V-13 : une facture remisée à 100 % est soldée dès l'émission")
  void factureNulle() {
    String f = brouillon("AV-ZERO", null, "1", "100", "100");
    assertThat(etat(f)).isEqualTo("0.00 0.00 draft");
    owner("UPDATE ar_invoices SET status = 'sent' WHERE id = '" + f + "'");
    assertThat(etat(f)).isEqualTo("0.00 0.00 paid");
  }

  @Test
  @DisplayName("V-16 : les journaux de rôles ne s'écrivent que par les fonctions ; les stocks y tracent leurs exports")
  void journauxDeRolesFermes() throws SQLException {
    for (String t : new String[] {"sales", "treasury", "budget", "fixed_asset", "expense", "project"}) {
      assertThat(texte("SELECT has_table_privilege('authenticated', 'public." + t + "_role_audit', 'INSERT, UPDATE, DELETE')::text")).as(t).isEqualTo("false");
    }
    assertThatThrownBy(() -> asUser("INSERT INTO sales_role_audit (tenant_id, performed_by, target_user_id, role, action) VALUES ('" + T + "', '" + U + "', '" + U
        + "', 'admin', 'assign') RETURNING id::text")).hasMessageContaining("permission denied");
    asUser("SELECT assign_sales_role('" + COMMIS + "', 'sales_manager', 'assign', 'Remplacement')");
    assertThat(texte("SELECT count(*)::text FROM sales_role_audit WHERE tenant_id = '" + T + "' AND target_user_id = '" + COMMIS + "'")).isEqualTo("1");

    String trace = "INSERT INTO inventory_role_audit (tenant_id, target_user_id, role, action, performed_by, comment) VALUES ('" + T + "', '" + U
        + "', 'inventory_controller', '%s', '" + U + "', 'audit') RETURNING id::text";
    assertThat(asUser(String.format(trace, "export_csv"))).isNotNull();
    assertThatThrownBy(() -> asUser(String.format(trace, "assign"))).hasMessageContaining("row-level security");
  }

  /** Client à part, pour que les soldes et les crédits d'un test ne dépendent pas des autres ; factures en dollars au cours donné. */
  private static String client(String suffixe) {
    String id = "00000000-0000-0000-0000-0000818" + suffixe;
    owner("INSERT INTO customers (id, tenant_id, name) VALUES ('" + id + "', '" + T + "', 'Client devise " + suffixe + "')");
    return id;
  }

  private static String factureUsd(String client, String numero, String montant, String cours) {
    owner("INSERT INTO ar_invoices (tenant_id, invoice_number, customer_id, invoice_date, due_date, currency, exchange_rate, status, created_by)"
        + " VALUES ('" + T + "', '" + numero + "', '" + client + "', '2031-05-02', '2031-06-01', 'USD', " + cours + ", 'draft', '" + U + "')");
    String id = texte("SELECT id::text FROM ar_invoices WHERE tenant_id = '" + T + "' AND invoice_number = '" + numero + "'");
    owner("INSERT INTO ar_invoice_lines (tenant_id, invoice_id, line_no, description, quantity, unit_price, fx_unit_price)"
        + " VALUES ('" + T + "', '" + id + "', 1, 'Prestation', 1, " + montant + ", " + montant + ");"
        + "UPDATE ar_invoices SET status = 'sent' WHERE id = '" + id + "'");
    return id;
  }

  private static String acompteUsd(String client, String montant, String cours) throws SQLException {
    return asUser("SELECT record_customer_advance(_customer_id => '" + client + "', _received_date => '2031-05-03', _payment_method => 'bank_transfer',"
        + " _reference => 'VIR', _amount => NULL, _currency => 'USD', _fx_amount => " + montant + ", _exchange_rate => " + cours + ")::text");
  }

  private static String imputer(String facture, String type, String source, String montant) throws SQLException {
    return asUser("SELECT apply_customer_credit('" + facture + "', '" + type + "', '" + source + "', " + montant + ", '2031-05-20')::text");
  }

  /** Lignes de l'écriture d'un règlement : rôle, débit, crédit. */
  private static String ecriture(String entree) {
    return texte("SELECT string_agg(r.role_code || ' ' || l.debit::numeric(18,0) || ' ' || l.credit::numeric(18,0), ', ' ORDER BY r.role_code)"
        + " FROM journal_lines l JOIN tenant_posting_accounts r ON r.gl_account_id = l.account_id AND r.tenant_id = '" + T + "'"
        + " AND r.role_code IN ('AR_RECEIVABLE', 'CUSTOMER_ADVANCE', 'FX_GAIN', 'FX_LOSS') WHERE l.entry_id = (" + entree + ")");
  }

  private static String lettree(String facture) {
    return texte("SELECT gl_lettered::text FROM ar_letterings WHERE invoice_id = '" + facture + "'");
  }

  @Test
  @DisplayName("V818 : 1 000 USD d'acompte à 600 soldent 1 000 USD de facture à 650, l'écart va en perte de change")
  void acompteEnDevisePerte() throws SQLException {
    String c = client("00001");
    String f = factureUsd(c, "DEV-PERTE", "1000", "650");
    String a = acompteUsd(c, "1000", "600");
    String p = imputer(f, "advance", a, "600000");
    assertThat(etat(f)).isEqualTo("650000.00 650000.00 paid");
    assertThat(lettree(f)).isEqualTo("true");
    assertThat(ecriture("SELECT journal_entry_id FROM payments WHERE id = '" + p + "'"))
        .isEqualTo("AR_RECEIVABLE 0 650000, CUSTOMER_ADVANCE 600000 0, FX_LOSS 50000 0");
    assertThat(texte("SELECT amount_applied || ' ' || fx_amount FROM ar_customer_advances WHERE id = '" + a + "'")).isEqualTo("600000.00 1000.00");
    assertThat(asUser("SELECT count(*)::text FROM ar_aging_at('2031-06-30') WHERE customer_id = '" + c + "'")).as("plus rien en balance âgée").isEqualTo("0");
    assertThat(asUser("SELECT difference::numeric(18,2)::text FROM gl_subledger_reconciliation_ledgers('2031-05-10') WHERE area = 'ADVANCES'")).isEqualTo("0.00");
  }

  @Test
  @DisplayName("V818 : un acompte à 650 imputé en deux fois sur une facture à 600 donne un gain de change ; à cours égal, rien ne change")
  void acompteEnDeviseGainEtCoursEgal() throws SQLException {
    String c = client("00002");
    String f = factureUsd(c, "DEV-GAIN", "1000", "600");
    String a = acompteUsd(c, "1000", "650");
    String p = imputer(f, "advance", a, "325000");
    assertThat(etat(f)).isEqualTo("600000.00 300000.00 partially_paid");
    assertThat(ecriture("SELECT journal_entry_id FROM payments WHERE id = '" + p + "'"))
        .isEqualTo("AR_RECEIVABLE 0 300000, CUSTOMER_ADVANCE 325000 0, FX_GAIN 0 25000");
    imputer(f, "advance", a, "325000");
    assertThat(etat(f)).isEqualTo("600000.00 600000.00 paid");
    assertThat(lettree(f)).isEqualTo("true");

    String egale = factureUsd(c, "DEV-EGAL", "1000", "600");
    String q = imputer(egale, "advance", acompteUsd(c, "1000", "600"), "600000");
    assertThat(ecriture("SELECT journal_entry_id FROM payments WHERE id = '" + q + "'")).isEqualTo("AR_RECEIVABLE 0 600000, CUSTOMER_ADVANCE 600000 0");
    assertThat(texte("SELECT amount || ' ' || COALESCE(cash_amount::text, 'vide') FROM payments WHERE id = '" + q + "'")).isEqualTo("600000.00 vide");
  }

  @Test
  @DisplayName("V818 : le surplus d'un avoir en devise solde une facture à un autre cours, écart de change compris")
  void surplusAvoirEnDevise() throws SQLException {
    String c = client("00003");
    String payee = factureUsd(c, "DEV-PAYEE", "1000", "600");
    asUser("SELECT record_settlement('ar', '" + c + "', '2031-05-04', 'bank_transfer', 'VIR', '[{\"invoice_id\":\"" + payee
        + "\",\"fx_amount\":1000}]'::jsonb, NULL, 600)::text");
    String avoir = asUser("SELECT create_ar_credit_note('" + payee + "', 'Retour', '2031-05-10', NULL)::text");
    String f = factureUsd(c, "DEV-AVOIR", "1000", "650");
    String p = imputer(f, "credit_note", avoir, "600000");
    assertThat(etat(f)).isEqualTo("650000.00 650000.00 paid");
    assertThat(lettree(f)).isEqualTo("true");
    assertThat(ecriture("SELECT journal_entry_id FROM payments WHERE id = '" + p + "'")).isEqualTo("AR_RECEIVABLE 0 50000, FX_LOSS 50000 0");
    assertThat(asUser("SELECT count(*)::text FROM ar_aging_at('2031-06-30') WHERE customer_id = '" + c + "'")).isEqualTo("0");
  }

  @Test
  @DisplayName("V818 : un acompte en devise se rembourse en devise, au cours du remboursement")
  void remboursementEnDevise() throws Exception {
    String c = client("00004");
    String a = acompteUsd(c, "500", "600");
    mockMvc.perform(get("/api/v1/ar/customer-credits").param("customerId", c).with(jwt().jwt(j -> j.subject(U)))).andExpect(status().isOk())
        .andExpect(jsonPath("$.advances[0].currency").value("USD")).andExpect(jsonPath("$.advances[0].exchange_rate").value(600.0));
    // Cours du 1er juin : 620. Le client reçoit ses 500 USD, soit 310 000, pour un acompte de 300 000.
    String r = asUser("SELECT refund_customer_credit('advance', '" + a + "', 300000, '2031-06-02', 'bank_transfer', 'RB')::text");
    assertThat(ecriture("SELECT journal_entry_id FROM ar_customer_refunds WHERE id = '" + r + "'")).isEqualTo("CUSTOMER_ADVANCE 300000 0, FX_LOSS 10000 0");
    assertThat(texte("SELECT sum(l.credit)::numeric(18,2)::text FROM journal_lines l JOIN ar_customer_refunds x ON x.journal_entry_id = l.entry_id WHERE x.id = '"
        + r + "'")).as("sortie de trésorerie").isEqualTo("310000.00");
    assertThat(texte("SELECT (amount - amount_refunded)::text FROM ar_customer_advances WHERE id = '" + a + "'")).isEqualTo("0.00");
  }

  @Test
  @DisplayName("V819 : un acompte ou un avoir ne s'impute pas avant sa propre date ; le jour même, il s'impute")
  void imputationAvantLeCredit() throws SQLException {
    String c = client("00005");
    String payee = factureUsd(c, "DATE-PAYEE", "1000", "600");
    asUser("SELECT record_settlement('ar', '" + c + "', '2031-05-04', 'bank_transfer', 'VIR', '[{\"invoice_id\":\"" + payee
        + "\",\"fx_amount\":1000}]'::jsonb, NULL, 600)::text");
    String avoir = asUser("SELECT create_ar_credit_note('" + payee + "', 'Retour', '2031-05-10', NULL)::text");
    String acompte = acompteUsd(c, "1000", "600");
    String f = factureUsd(c, "DATE-OUVERTE", "2000", "600");
    String acompteLe = "SELECT apply_customer_credit('" + f + "', 'advance', '" + acompte + "', 600000, '%s')::text";
    String avoirLe = "SELECT apply_customer_credit('" + f + "', 'credit_note', '" + avoir + "', 600000, '%s')::text";
    assertThatThrownBy(() -> asUser(acompteLe.formatted("2031-05-02"))).hasMessageContaining("ne peut pas précéder l'acompte");
    assertThatThrownBy(() -> asUser(avoirLe.formatted("2031-05-09"))).hasMessageContaining("ne peut pas précéder l'avoir");
    String rendre = "SELECT refund_customer_credit('%s', '%s', 600000, '%s', 'bank_transfer', 'RB', NULL, 600)::text";
    assertThatThrownBy(() -> asUser(rendre.formatted("advance", acompte, "2031-05-02"))).hasMessageContaining("ne peut pas précéder l'acompte");
    assertThatThrownBy(() -> asUser(rendre.formatted("credit_note", avoir, "2031-05-09"))).hasMessageContaining("ne peut pas précéder l'avoir");
    assertThat(etat(f)).isEqualTo("1200000.00 0.00 sent");
    asUser(acompteLe.formatted("2031-05-03"));
    asUser(avoirLe.formatted("2031-05-10"));
    assertThat(etat(f)).isEqualTo("1200000.00 1200000.00 paid");
  }
}
