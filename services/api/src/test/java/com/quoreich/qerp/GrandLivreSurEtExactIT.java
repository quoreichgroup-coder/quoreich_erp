package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V538 et V539 — verrous, intangibilité, contre-passation d'un mois clos, clôture, lettrage et abonnements (audit 72). */
@SpringBootTest
class GrandLivreSurEtExactIT {
  private static final String DB = "qerp_it_grand_livre_sur";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String USER = PostgresFixture.ALPHA_USER;

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, USER, "admin", A);
    PostgresFixture.applySyscohada(DB, A);
  }

  /** Une transaction au nom de l'utilisateur, avec les droits de l'API (RLS active). */
  private static final class Session implements AutoCloseable {
    private final Connection c;
    Session() throws SQLException {
      c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD);
      c.setAutoCommit(false);
      run("SELECT set_config('request.jwt.claims', '{\"sub\":\"" + USER + "\",\"role\":\"authenticated\"}', true)");
    }
    void run(String sql) throws SQLException { try (Statement s = c.createStatement()) { s.execute(sql); } }
    String text(String sql) throws SQLException {
      try (Statement s = c.createStatement(); ResultSet rs = s.executeQuery(sql)) { return rs.next() ? rs.getString(1) : null; }
    }
    void commit() throws SQLException { c.commit(); }
    @Override public void close() throws SQLException { c.rollback(); c.close(); }
  }

  private static String text(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static void admin(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String account(String code) { return text("SELECT id::text FROM gl_accounts WHERE tenant_id='" + A + "' AND code='" + code + "'"); }

  private static String lines(String debitAccount, int amount) {
    return "'[{\"account_id\":\"" + account(debitAccount) + "\",\"debit\":" + amount + "},{\"account_id\":\"" + account("521") + "\",\"credit\":" + amount + "}]'::jsonb";
  }

  private static String entry(String date, String debitAccount, int amount, boolean post) throws SQLException {
    try (Session s = new Session()) {
      String id = s.text("SELECT create_journal_entry(jsonb_build_object('entry_number','SUR-" + UUID.randomUUID().toString().substring(0, 8)
          + "','entry_date','" + date + "'), " + lines(debitAccount, amount) + ", " + post + ", NULL)->>'id'");
      s.commit();
      return id;
    }
  }

  /** Exécute `second` pendant que `first` garde sa transaction ouverte ; rend l'erreur de `second`, ou null. */
  private static Throwable during(Session first, Runnable second) throws Exception {
    CompletableFuture<Void> other = CompletableFuture.runAsync(second);
    Thread.sleep(700);
    first.commit();
    try { other.get(20, TimeUnit.SECONDS); return null; } catch (java.util.concurrent.ExecutionException e) { return e.getCause(); }
  }

  private static void asUser(String sql) {
    try (Session s = new Session()) { s.run(sql); s.commit(); } catch (SQLException e) { throw new CompletionException(e); }
  }

  @Test @DisplayName("une écriture comptabilisée ne s'annule pas par une modification directe de son état")
  void postedEntryCannotBeCancelledDirectly() throws Exception {
    String e = entry("2026-05-10", "601", 100, true);
    for (String status : new String[] {"cancelled", "reversed"})
      assertThatThrownBy(() -> asUser("UPDATE journal_entries SET status='" + status + "' WHERE id='" + e + "'"))
          .hasStackTraceContaining("s'annule par une contre-passation");
    assertThat(text("SELECT status FROM journal_entries WHERE id='" + e + "'")).isEqualTo("posted");
  }

  @Test @DisplayName("ajouter une ligne pendant la comptabilisation est refusé, l'écriture reste équilibrée")
  void lineAddedWhilePostingIsRefused() throws Exception {
    String e = entry("2026-05-11", "601", 100, false);
    try (Session posting = new Session()) {
      posting.run("SELECT * FROM post_manual_journal_entries(ARRAY['" + e + "'::uuid])");
      Throwable refused = during(posting, () -> asUser("INSERT INTO journal_lines(entry_id,account_id,debit,credit) VALUES ('" + e + "','" + account("601") + "',50,0)"));
      assertThat(refused).hasStackTraceContaining("figée");
    }
    assertThat(text("SELECT status||' '||(SELECT sum(debit)-sum(credit) FROM journal_lines WHERE entry_id=e.id) FROM journal_entries e WHERE id='" + e + "'"))
        .isEqualTo("posted 0.00");
  }

  @Test @DisplayName("corriger puis comptabiliser un brouillon ne s'interbloque plus avec une autre saisie")
  void editingAndPostingDoesNotDeadlock() throws Exception {
    String e = entry("2026-05-12", "601", 100, false);
    try (Session editing = new Session()) {
      editing.run("UPDATE journal_entries SET description='Libellé corrigé' WHERE id='" + e + "'");
      CompletableFuture<Void> other = CompletableFuture.runAsync(() -> asUser("SELECT create_journal_entry(jsonb_build_object('entry_number','SUR-B','entry_date','2026-05-12'), "
          + lines("601", 40) + ", true, NULL)"));
      Thread.sleep(700);
      editing.run("SELECT * FROM post_manual_journal_entries(ARRAY['" + e + "'::uuid])");
      editing.commit();
      other.get(20, TimeUnit.SECONDS);
    }
    assertThat(text("SELECT status FROM journal_entries WHERE id='" + e + "'")).isEqualTo("posted");
  }

  @Test @DisplayName("deux validations simultanées du même fichier : une seule comptabilise")
  void sameFileIsImportedOnce() throws Exception {
    admin("INSERT INTO chart_import_settings(tenant_id, require_second_person) VALUES ('" + A + "', false) ON CONFLICT (tenant_id) DO UPDATE SET require_second_person=false");
    String rows = "'[{\"piece\":\"IMP-DOUBLE\",\"date\":\"2026-05-13\",\"code\":\"601\",\"label\":\"Achat\",\"debit\":\"70\",\"credit\":\"\"},"
        + "{\"piece\":\"IMP-DOUBLE\",\"date\":\"2026-05-13\",\"code\":\"521\",\"label\":\"Banque\",\"debit\":\"\",\"credit\":\"70\"}]'::jsonb";
    String[] ids = new String[2];
    for (int i = 0; i < 2; i++) try (Session s = new Session()) {
      s.run("SELECT prepare_gl_entry_import('achats.csv', " + rows + ")");
      s.commit();
      ids[i] = text("SELECT id::text FROM gl_entry_imports WHERE tenant_id='" + A + "' ORDER BY created_at DESC LIMIT 1");
    }
    assertThat(ids[0]).isNotEqualTo(ids[1]);
    try (Session first = new Session()) {
      first.run("SELECT validate_gl_entry_import('" + ids[0] + "')");
      assertThat(during(first, () -> asUser("SELECT validate_gl_entry_import('" + ids[1] + "')"))).hasStackTraceContaining("déjà présente au journal");
    }
    assertThat(text("SELECT count(*)::text FROM journal_entries WHERE tenant_id='" + A + "' AND entry_number='IMP-DOUBLE'")).isEqualTo("1");
  }

  @Test @DisplayName("une écriture d'un mois clos se contre-passe à une date ouverte, sans changer le mois clos")
  void closedMonthEntryIsReversedAtAnOpenDate() throws Exception {
    String e = entry("2026-01-20", "601", 300, true);
    admin("INSERT INTO period_locks(tenant_id,period,module,status) VALUES ('" + A + "','2026-01','GL','closed')");
    try {
      String january = "SELECT md5(string_agg(t::text,'|' ORDER BY code)) FROM gl_balance('2026-01-01','2026-01-31',false) t";
      try (Session s = new Session()) {
        String before = s.text(january);
        String reversal = s.text("SELECT reverse_journal_entry('" + e + "','2026-02-05','Chèque impayé')::text");
        assertThat(s.text(january)).isEqualTo(before);
        assertThat(s.text("SELECT entry_date||' '||status FROM journal_entries WHERE id='" + reversal + "'")).isEqualTo("2026-02-05 posted");
        assertThat(s.text("SELECT status FROM journal_entries WHERE id='" + e + "'")).isEqualTo("reversed");
      }
      try (Session s = new Session()) {
        assertThatThrownBy(() -> s.run("SELECT reverse_journal_entry('" + e + "','2026-01-31','Date close')")).hasMessageContaining("clôturée");
      }
    } finally {
      admin("DELETE FROM period_locks WHERE tenant_id='" + A + "' AND period='2026-01'");
    }
  }

  @Test @DisplayName("l'écriture de résultat solde un compte désactivé ; la saisie reste refusée")
  void yearEndResultClearsInactiveAccount() throws Exception {
    String line = "INSERT INTO journal_lines(entry_id,account_id,debit,credit) VALUES ('%s','" + account("601") + "',0,10)";
    String result = UUID.randomUUID().toString();
    admin("INSERT INTO journal_entries(id,tenant_id,entry_number,entry_date,source,status,created_by) VALUES ('" + result + "','" + A + "','CLO-ESSAI','2026-12-31','year_end_result','draft','" + USER + "')");
    String manual = entry("2026-05-14", "521", 5, false);
    admin("UPDATE gl_accounts SET is_active=false WHERE id='" + account("601") + "'");
    try {
      assertThatCode(() -> admin(line.formatted(result))).doesNotThrowAnyException();
      assertThatThrownBy(() -> admin(line.formatted(manual))).hasStackTraceContaining("inactif");
    } finally {
      admin("UPDATE gl_accounts SET is_active=true WHERE id='" + account("601") + "'; DELETE FROM journal_entries WHERE id='" + result + "'");
    }
  }

  @Test @DisplayName("une écriture contre-passée se lettre avec sa contre-passation")
  void reversedPairCanBeLettered() throws Exception {
    admin("UPDATE gl_accounts SET reconcilable=true WHERE id='" + account("521") + "'");
    String e = entry("2026-05-15", "601", 777, true);
    try (Session s = new Session()) {
      String reversal = s.text("SELECT reverse_journal_entry('" + e + "','2026-05-16','Erreur')::text");
      String pair = "SELECT array_agg(l.id)::text FROM journal_lines l WHERE l.account_id='" + account("521") + "' AND l.entry_id IN ('" + e + "','" + reversal + "')";
      assertThat(s.text("SELECT count(*)::text FROM gl_lettering_proposals('" + account("521") + "') WHERE amount=777")).isEqualTo("1");
      assertThat(s.text("SELECT letter_gl_lines('" + s.text(pair) + "'::uuid[], NULL)->>'kind'")).isEqualTo("full");
    }
  }

  @Test @DisplayName("la piste d'audit nomme la personne qui contre-passe une écriture de module")
  void auditNamesTheActor() throws Exception {
    String e = UUID.randomUUID().toString();
    admin("INSERT INTO journal_entries(id,tenant_id,entry_number,entry_date,source,status,created_by) VALUES ('" + e + "','" + A + "','MOD-" + e.substring(0, 6)
        + "','2026-05-17','reclassification','draft','" + PostgresFixture.BETA_USER + "');"
        + "INSERT INTO journal_lines(entry_id,account_id,debit,credit) VALUES ('" + e + "','" + account("601") + "',9,0),('" + e + "','" + account("521") + "',0,9);"
        + "UPDATE journal_entries SET status='posted' WHERE id='" + e + "'");
    asUser("SELECT reverse_journal_entry('" + e + "','2026-05-18','Erreur')");
    assertThat(text("SELECT user_name FROM gl_audit_logs WHERE entry_id='" + e + "' AND action='Reversed'")).isEqualTo(USER);
  }

  @Test @DisplayName("une ligne ne porte ni montant négatif, ni débit et crédit à la fois")
  void lineHasOnePositiveSide() {
    for (String bad : new String[] {"\"debit\":-5", "\"debit\":5,\"credit\":5"})
      assertThatThrownBy(() -> asUser("SELECT create_journal_entry(jsonb_build_object('entry_number','SUR-NEG','entry_date','2026-05-19'), '[{\"account_id\":\""
          + account("601") + "\"," + bad + "},{\"account_id\":\"" + account("521") + "\",\"credit\":5}]'::jsonb, false, NULL)"))
          .hasStackTraceContaining("débit ou un crédit positif");
  }

  @Test @DisplayName("une extourne dont le mois est clos attend, les autres abonnements sont générés")
  void blockedReversalDoesNotStopRecurringRun() throws Exception {
    admin("INSERT INTO gl_recurring_entries(tenant_id,code,description,frequency,day_of_month,start_date,end_date,auto_reverse,active,lines,created_by) VALUES ('" + A
        + "','PROV-EAU','Provision eau','monthly',28,'2027-01-28','2027-01-31',true,true," + lines("601", 60) + ",'" + USER + "')");
    asUser("SELECT * FROM run_gl_recurring_entries('2027-01-31', false)");
    admin("INSERT INTO gl_recurring_entries(tenant_id,code,description,frequency,day_of_month,start_date,auto_reverse,active,lines,created_by) VALUES ('" + A
        + "','LOYER','Loyer','monthly',5,'2027-03-05',false,true," + lines("601", 90) + ",'" + USER + "');"
        + "INSERT INTO period_locks(tenant_id,period,module,status) VALUES ('" + A + "','2027-02','GL','closed')");
    try (Session s = new Session()) {
      assertThat(s.text("SELECT string_agg(action, ',' ORDER BY action) FROM run_gl_recurring_entries('2027-03-10', false)")).isEqualTo("generate,waiting");
      s.run("UPDATE gl_recurring_entries SET end_date='2027-12-31' WHERE code='PROV-EAU'");
      assertThat(s.text("SELECT next_run_date::text FROM gl_recurring_entries WHERE code='PROV-EAU'")).isEqualTo("2027-02-28");
    }
  }
}
