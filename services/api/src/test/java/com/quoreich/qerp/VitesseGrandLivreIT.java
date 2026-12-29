package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * V534 à V536 — lectures du grand livre accélérées sans rien changer à ce qui est visible : la société portée par une ligne
 * vient toujours de l'écriture (même sous restauration), une autre société ne lit rien, et les règles d'accès du grand livre
 * sont évaluées une fois par requête.
 */
@SpringBootTest
class VitesseGrandLivreIT {
  private static final String DB = "qerp_it_vitesse_grand_livre";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;
  private static final String USER = PostgresFixture.ALPHA_USER;

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, USER, "admin", A);
    PostgresFixture.applySyscohada(DB, A);
  }

  private static String text(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static void run(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }

  /** Écriture de 100 en brouillon ; la ligne prétend appartenir à l'autre société. */
  private static String draft(String mode) {
    String e = java.util.UUID.randomUUID().toString();
    run("BEGIN; SET LOCAL session_replication_role = " + mode + ";"
        + "INSERT INTO journal_entries(id,tenant_id,entry_number,entry_date,source,status,journal_code,batch_id,piece_number,created_by) SELECT '" + e + "','" + A
        + "','VIT-" + e.substring(0, 8) + "',CURRENT_DATE,'manual','draft','OD',(SELECT id FROM journal_batches WHERE tenant_id='" + A + "' LIMIT 1),'VIT-" + e.substring(0, 8) + "','" + USER + "';"
        + "INSERT INTO journal_lines(entry_id,account_id,debit,credit,entry_tenant_id) SELECT '" + e + "',id,100,0,'" + B + "' FROM gl_accounts WHERE tenant_id='" + A + "' AND code='601';"
        + "INSERT INTO journal_lines(entry_id,account_id,debit,credit) SELECT '" + e + "',id,0,100 FROM gl_accounts WHERE tenant_id='" + A + "' AND code='521'; COMMIT;");
    return e;
  }

  /** Nombre de lignes lues par l'API au nom d'un utilisateur : connexion applicative, sécurité par ligne active. */
  private static int visibleLines(String user, String entry) {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD);
        Statement st = c.createStatement()) {
      c.setAutoCommit(false);
      st.execute("SELECT set_config('request.jwt.claims', '{\"sub\":\"" + user + "\",\"role\":\"authenticated\"}', true)");
      try (ResultSet rs = st.executeQuery("SELECT count(*) FROM journal_lines WHERE entry_id='" + entry + "'")) {
        rs.next();
        return rs.getInt(1);
      }
    } catch (SQLException e) {
      throw new IllegalStateException(e);
    }
  }

  @Test @DisplayName("la société d'une ligne vient de l'écriture, jamais de la saisie, restauration comprise")
  void lineTenantComesFromEntry() {
    String first = draft("origin");
    String restored = draft("replica");
    for (String e : new String[] {first, restored})
      assertThat(text("SELECT string_agg(DISTINCT entry_tenant_id::text, ',') FROM journal_lines WHERE entry_id='" + e + "'")).isEqualTo(A);
    run("UPDATE journal_lines SET entry_tenant_id='" + B + "' WHERE entry_id='" + first + "'");
    assertThat(text("SELECT string_agg(DISTINCT entry_tenant_id::text, ',') FROM journal_lines WHERE entry_id='" + first + "'")).isEqualTo(A);
    assertThatThrownBy(() -> run("UPDATE journal_entries SET tenant_id='" + B + "' WHERE id='" + first + "'"))
        .hasStackTraceContaining("ne change pas de société");
  }

  @Test @DisplayName("la société lit ses lignes, l'autre société n'en lit aucune")
  void isolationIsUnchanged() {
    String e = draft("origin");
    assertThat(visibleLines(USER, e)).isEqualTo(2);
    assertThat(visibleLines(PostgresFixture.BETA_USER, e)).isZero();
  }

  @Test @DisplayName("aucune règle de lecture du grand livre n'est recalculée à chaque ligne")
  void policiesAreEvaluatedOnce() {
    assertThat(text("SELECT coalesce(string_agg(tablename||'/'||policyname, ', '), '') FROM pg_policies WHERE schemaname='public'"
        + " AND tablename ~ '^(gl_|journal_|tenant_journals$|charts$|chart_|tenant_posting_accounts$|posting_|fiscal_|period_locks$|tenant_report_|annex_note_texts$|exchange_rates$|currency_settings$)'"
        + " AND regexp_replace(coalesce(qual,'')||coalesce(with_check,''), '\\( SELECT (get_user_tenant_id|has_permission|is_tenant_admin)\\(', '', 'g')"
        + " ~ '(get_user_tenant_id|has_permission|is_tenant_admin)\\('")).isEmpty();
  }

  @Test @DisplayName("V600 : dans tous les modules, société, droit et rôle ne sont lus qu'une fois par requête")
  void everyModulePolicyIsEvaluatedOnce() {
    // Seules exceptions : un droit choisi selon une colonne de la ligne (CASE), donc impossible à lire une seule fois.
    assertThat(text("SELECT coalesce(string_agg(tablename||'/'||policyname, ', ' ORDER BY tablename), '') FROM pg_policies WHERE schemaname='public'"
        + " AND regexp_replace(coalesce(qual,'')||coalesce(with_check,''), '\\( SELECT (get_user_tenant_id|has_[a-z_]+|is_tenant_admin|tenant_has_any_role)\\(', '', 'g')"
        + " ~ '(get_user_tenant_id|has_[a-z_]+|is_tenant_admin|tenant_has_any_role)\\('"))
        .isEqualTo("document_template_versions/Lecture société, document_templates/Lecture société, issued_documents/Lecture société");
  }

  @Test @DisplayName("V600 : les règlements d'une facture et les lignes d'une pièce se lisent par index")
  void documentLinksAreIndexed() {
    for (String link : new String[] {"payments.ar_invoice_id", "payments.ap_invoice_id", "po_lines.po_id", "gr_lines.gr_id", "so_lines.so_id",
        "dn_lines.dn_id", "quote_lines.quotation_id", "requisition_lines.requisition_id", "inventory_count_lines.count_id", "expense_lines.report_id", "ar_invoices.customer_id", "purchase_orders.supplier_id"}) {
      String[] p = link.split("\\.");
      assertThat(text("SELECT (count(*) > 0)::text FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=i.indkey[0]"
          + " WHERE i.indrelid='public." + p[0] + "'::regclass AND a.attname='" + p[1] + "'")).as(link).isEqualTo("true");
    }
  }

  @Test @DisplayName("la synthèse des lots égale la somme des lignes")
  void batchSummaryMatchesLines() {
    draft("origin");
    assertThat(text("SELECT count(*)::text FROM journal_batch_summary s WHERE s.total_debit <> (SELECT coalesce(sum(l.debit),0) FROM journal_entries e"
        + " JOIN journal_lines l ON l.entry_id=e.id WHERE e.batch_id=s.id AND e.status IN ('posted','reversed'))"
        + " OR s.entry_count <> (SELECT count(*) FROM journal_entries e WHERE e.batch_id=s.id AND e.status IN ('posted','reversed'))"
        + " OR s.draft_count <> (SELECT count(*) FROM journal_entries e WHERE e.batch_id=s.id AND e.status='draft')")).isEqualTo("0");
    assertThat(text("SELECT (sum(draft_count) > 0)::text FROM journal_batch_summary WHERE tenant_id='" + A + "'")).isEqualTo("true");
  }
}
