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
 * V425 — Grand livre + Clients (audit 54) : l'écriture d'une pièce de module ne se contre-passe pas depuis le grand
 * livre ; l'encours client ne compte que des factures émises, net des acomptes et avoirs non imputés, et la balance
 * âgée ignore les brouillons.
 */
@SpringBootTest
class GrandLivreClientsIT {

  private static final String DATABASE = "qerp_it_gl_clients";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String COMPTABLE = "aaaaaaaa-0425-0000-0000-000000000002";
  private static final String COMPTABLE_SANS_DROIT = "aaaaaaaa-0425-0000-0000-000000000003";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    for (String u : new String[] {COMPTABLE, COMPTABLE_SANS_DROIT}) {
      owner("INSERT INTO auth.users (id) VALUES ('" + u + "') ON CONFLICT DO NOTHING;"
          + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + u + "', '" + A + "', 'Membre') ON CONFLICT (id) DO NOTHING");
    }
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, COMPTABLE, "accountant", A, COMPTABLE_SANS_DROIT, "viewer", A);
  }

  private static String client() {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO customers (id, tenant_id, name, credit_limit) VALUES ('" + id + "', '" + A + "', 'Client V425 " + id.substring(0, 6) + "', 500)");
    return id;
  }

  private static String banque() throws SQLException {
    String code = "521" + (int) (Math.random() * 90000 + 10000);
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '" + code + "', 'Banque V425', 'asset')");
    String gl = texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '" + code + "'");
    return asUser(ADMIN, "INSERT INTO bank_accounts (tenant_id, name, bank_name, account_type, currency, gl_account_id)"
        + " VALUES ('" + A + "', 'Banque " + code + "', 'BOA', 'bank', 'XOF', '" + gl + "') RETURNING id::text");
  }

  private static String facture(String client, int montant, boolean emettre) throws SQLException {
    String id = asUser(COMPTABLE, "INSERT INTO ar_invoices (tenant_id, invoice_number, customer_id, invoice_date, due_date, subtotal, tax_amount, status, created_by)"
        + " VALUES (get_user_tenant_id(auth.uid()), 'F425-" + UUID.randomUUID().toString().substring(0, 8) + "', '" + client + "', CURRENT_DATE - 40, CURRENT_DATE - 35, "
        + montant + ", 0, 'draft', auth.uid()) RETURNING id::text");
    if (emettre) {
      asUser(COMPTABLE, "UPDATE ar_invoices SET status = 'sent' WHERE id = '" + id + "' RETURNING id::text");
    }
    return id;
  }

  private static String encours(String client) {
    return texte("SELECT outstanding::numeric(18,2) || '/' || overdue::numeric(18,2) || '/' || risk_score || ' ' || customer_credit_exposure('" + client
        + "')::numeric(18,2) FROM ar_credit_exposure_view WHERE customer_id = '" + client + "'");
  }

  @Test
  @DisplayName("encours : brouillon ignoré, facture émise comptée, réglée puis avoir non imputé en crédit ; balance âgée sans brouillon")
  void encours() throws SQLException {
    String c = client();
    String brouillon = facture(c, 400, false);
    assertThat(encours(c)).as("un brouillon n'est pas une créance").isEqualTo("0.00/0.00/15 0.00");
    assertThat(texte("SELECT count(*)::text FROM ar_aging_view WHERE invoice_id = '" + brouillon + "'")).isEqualTo("0");

    String f = facture(c, 1000, true);
    assertThat(encours(c)).as("au-delà de la limite de 500 : score 95").isEqualTo("1000.00/1000.00/95 1000.00");
    assertThat(texte("SELECT bucket FROM ar_aging_view WHERE invoice_id = '" + f + "'")).isEqualTo("31-60");

    String b = banque();
    asUser(ADMIN, "SELECT (record_settlement('ar', '" + c + "', CURRENT_DATE, 'bank_transfer', 'R425', '[{\"invoice_id\":\"" + f
        + "\",\"amount\":1000}]'::jsonb, '" + b + "'))[1]::text");
    assertThat(encours(c)).isEqualTo("0.00/0.00/15 0.00");
    asUser(COMPTABLE, "SELECT create_ar_credit_note('" + f + "', 'Retour', CURRENT_DATE, NULL)::text");
    assertThat(encours(c)).as("avoir sur facture soldée : crédit client non imputé").isEqualTo("-1000.00/0.00/15 -1000.00");
  }

  @Test
  @DisplayName("V426 : seuils de retard du score réglés par la société, valeurs de V425 par défaut, ordre imposé")
  void seuilsDeRisque() throws SQLException {
    String c = UUID.randomUUID().toString();
    owner("INSERT INTO customers (id, tenant_id, name) VALUES ('" + c + "', '" + A + "', 'Client V426')");
    facture(c, 300, true);  // échue depuis 35 jours
    String score = "SELECT risk_score::text FROM ar_credit_exposure_view WHERE customer_id = '" + c + "'";
    owner("DELETE FROM ar_general_settings WHERE tenant_id = '" + A + "'");
    assertThat(texte(score)).as("sans paramètres : 35 jours > 30, risque modéré").isEqualTo("60");
    asUser(ADMIN, "INSERT INTO ar_general_settings (tenant_id, risk_watch_days, risk_medium_days, risk_high_days) VALUES ('" + A
        + "', 10, 40, 90) RETURNING tenant_id::text");
    assertThat(texte(score)).as("35 jours : au-delà de 10, en deçà de 40").isEqualTo("40");
    asUser(ADMIN, "UPDATE ar_general_settings SET risk_watch_days = 5, risk_medium_days = 20, risk_high_days = 30 RETURNING tenant_id::text");
    assertThat(texte(score)).isEqualTo("80");
    assertThatThrownBy(() -> asUser(ADMIN, "UPDATE ar_general_settings SET risk_medium_days = 50 RETURNING tenant_id::text"))
        .as("modéré au-delà d'élevé").hasMessageContaining("ar_general_settings_risk_days_order");
    // Sans ar.settings, la sécurité par ligne ne laisse rien modifier : aucune ligne touchée, seuil inchangé.
    assertThat(asUser(COMPTABLE_SANS_DROIT, "UPDATE ar_general_settings SET risk_high_days = 365 RETURNING tenant_id::text")).isNull();
    assertThat(texte("SELECT risk_high_days::text FROM ar_general_settings WHERE tenant_id = '" + A + "'")).isEqualTo("30");
    owner("DELETE FROM ar_general_settings WHERE tenant_id = '" + A + "'");
  }

  @Test
  @DisplayName("contre-passation : écriture de facture ou d'avoir refusée au grand livre et nommée, écriture sans pièce toujours contre-passable")
  void contrePassation() throws SQLException {
    String c = client();
    String f = facture(c, 700, true);
    String ecriture = texte("SELECT journal_entry_id::text FROM ar_invoices WHERE id = '" + f + "'");
    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT reverse_journal_entry('" + ecriture + "', CURRENT_DATE, 'x')::text"))
        .hasMessageContaining("une facture client");
    String avoir = asUser(COMPTABLE, "SELECT create_ar_credit_note('" + f + "', 'Erreur de prix', CURRENT_DATE, NULL)::text");
    String ecritureAvoir = texte("SELECT journal_entry_id::text FROM ar_credit_notes WHERE id = '" + avoir + "'");
    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT reverse_journal_entry('" + ecritureAvoir + "', CURRENT_DATE, 'x')::text"))
        .hasMessageContaining("un avoir client");
    assertThat(texte("SELECT status FROM journal_entries WHERE id = '" + ecriture + "'")).isEqualTo("posted");

    // Doublon d'un ancien déclencheur : même compte, même montant, mais aucune pièce ne le cite.
    String doublon = UUID.randomUUID().toString();
    owner("INSERT INTO journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('" + doublon + "', '" + A
        + "', 'DBL-" + doublon.substring(0, 8) + "', CURRENT_DATE, 'Doublon', 'ar_invoice', 'draft', '" + ADMIN + "');"
        + "INSERT INTO journal_lines (entry_id, account_id, debit, credit) SELECT '" + doublon + "', account_id, debit, credit FROM journal_lines WHERE entry_id = '" + ecriture + "';"
        + "UPDATE journal_entries SET status = 'posted' WHERE id = '" + doublon + "'");
    asUser(COMPTABLE, "SELECT reverse_journal_entry('" + doublon + "', CURRENT_DATE, 'Doublon de déclencheur')::text");
    assertThat(texte("SELECT status FROM journal_entries WHERE id = '" + doublon + "'")).isEqualTo("reversed");
  }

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
