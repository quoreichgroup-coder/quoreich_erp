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
 * V157 — grand livre : soldes justes après contre-passation (vues et balance), brouillons exclus,
 * balance à six colonnes sur une période, grand livre avec report à nouveau et solde progressif,
 * réglages d'impression réservés au droit accounting.documents.
 */
@SpringBootTest
class GrandLivreEditionsIT {

  private static final String DATABASE = "qerp_it_grand_livre_editions";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String COMPTABLE = PostgresFixture.ALPHA_USER;
  private static final String LECTEUR = "aaaaaaaa-0000-0000-0000-0000000157e9";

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
    PostgresFixture.grantRoles(DATABASE, COMPTABLE, "accountant", A, LECTEUR, "viewer", A);
  }

  private static String compte(String code) {
    return texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '" + code + "'");
  }

  private static String ecriture(String date, int montant, boolean comptabiliser) {
    String e = UUID.randomUUID().toString();
    owner("INSERT INTO journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('" + e + "', '" + A
        + "', 'JE-157-" + e.substring(0, 8) + "', '" + date + "', 'Test V157', 'manual', 'draft', '" + COMPTABLE + "');"
        + "INSERT INTO journal_lines (entry_id, account_id, debit, credit) VALUES ('" + e + "', '" + compte("601") + "', " + montant + ", 0), ('" + e + "', '"
        + compte("521") + "', 0, " + montant + ")"
        + (comptabiliser ? ";UPDATE journal_entries SET status = 'posted', posted_at = now() WHERE id = '" + e + "'" : ""));
    return e;
  }

  /** Solde net (débit − crédit) du compte 601 dans une colonne de la balance. */
  private static long balance601(String from, String to, String colonnes) throws SQLException {
    String r = asUser(COMPTABLE, "SELECT COALESCE(sum(" + colonnes + "), 0)::bigint::text FROM gl_balance('" + from + "', '" + to + "') WHERE code = '601'");
    return Long.parseLong(r);
  }

  @Test
  @DisplayName("contre-passation neutre, brouillon exclu : vue, balance six colonnes et grand livre concordent")
  void soldesJustes() throws SQLException {
    long avant = balance601("1900-01-01", "2100-12-31", "closing_debit - closing_credit");
    ecriture("2041-01-10", 1000, true);
    String annulee = ecriture("2041-02-10", 600, true);
    asUser(COMPTABLE, "SELECT reverse_journal_entry('" + annulee + "', '2041-02-15', 'Erreur de compte')::text");
    ecriture("2041-03-01", 500, false);

    assertThat(balance601("1900-01-01", "2100-12-31", "closing_debit - closing_credit") - avant)
        .as("seule l'écriture de 1 000 reste : la contre-passation annule les 600 et le brouillon ne compte pas").isEqualTo(1000);
    assertThat(Long.parseLong(asUser(COMPTABLE, "SELECT balance::bigint::text FROM gl_trial_balance WHERE code = '601' AND tenant_id = get_user_tenant_id(auth.uid())")))
        .as("la vue gl_trial_balance donne le même solde").isEqualTo(avant + 1000);

    assertThat(balance601("2041-02-01", "2041-12-31", "opening_debit - opening_credit") - avant).as("ouverture au 1er février").isEqualTo(1000);
    assertThat(balance601("2041-02-01", "2041-12-31", "period_debit")).as("mouvements débit de la période : l'écriture annulée").isEqualTo(600);
    assertThat(balance601("2041-02-01", "2041-12-31", "period_credit")).as("mouvements crédit : sa contre-passation").isEqualTo(600);
    assertThat(asUser(COMPTABLE, "SELECT (sum(closing_debit) = sum(closing_credit) AND sum(period_debit) = sum(period_credit))::text FROM gl_balance('2041-01-01', '2041-12-31')"))
        .as("balance équilibrée").isEqualTo("true");

    String ledger = "FROM gl_ledger('2041-01-01', '2041-12-31', '" + compte("601") + "')";
    assertThat(asUser(COMPTABLE, "SELECT count(*) FILTER (WHERE line_kind = 'line')::text " + ledger)).as("trois lignes : 1 000, 600 et son inverse").isEqualTo("3");
    assertThat(Long.parseLong(asUser(COMPTABLE, "SELECT balance::bigint::text " + ledger + " WHERE line_kind = 'line' ORDER BY entry_date DESC LIMIT 1")) - avant)
        .as("solde progressif final = report + 1 000").isEqualTo(1000);
    assertThat(asUser(COMPTABLE, "SELECT label " + ledger + " WHERE line_kind = 'opening'")).isEqualTo("Report à nouveau");
  }

  @Test
  @DisplayName("réglages d'impression : valeurs par défaut, droit accounting.documents, signatures contrôlées")
  void reglagesImpression() throws SQLException {
    owner("DELETE FROM gl_document_settings WHERE tenant_id = '" + A + "'");
    assertThat(asUser(LECTEUR, "SELECT array_to_string((gl_document_setting()).entry_signatures, '|')")).isEqualTo("Établi par|Validé par");
    assertThatThrownBy(() -> asUser(LECTEUR, "INSERT INTO gl_document_settings (tenant_id, show_signatures) VALUES (get_user_tenant_id(auth.uid()), false)"
        + " RETURNING tenant_id::text")).hasMessageContaining("row-level security");
    asUser(COMPTABLE, "INSERT INTO gl_document_settings (tenant_id, entry_signatures, report_note) VALUES (get_user_tenant_id(auth.uid()),"
        + " ARRAY['Préparé par', 'Contrôlé par', 'Approuvé par'], NULL) RETURNING tenant_id::text");
    assertThat(asUser(LECTEUR, "SELECT array_to_string((gl_document_setting()).entry_signatures, '|') || ':' || COALESCE((gl_document_setting()).report_note, 'aucune')"))
        .isEqualTo("Préparé par|Contrôlé par|Approuvé par:aucune");
    assertThatThrownBy(() -> asUser(COMPTABLE, "UPDATE gl_document_settings SET entry_signatures = ARRAY['a', 'b', 'c', 'd', 'e']"
        + " WHERE tenant_id = get_user_tenant_id(auth.uid()) RETURNING tenant_id::text")).hasMessageContaining("check constraint");
    assertThatThrownBy(() -> asUser(COMPTABLE, "UPDATE gl_document_settings SET report_signatures = ARRAY['  ']"
        + " WHERE tenant_id = get_user_tenant_id(auth.uid()) RETURNING tenant_id::text")).hasMessageContaining("check constraint");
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
