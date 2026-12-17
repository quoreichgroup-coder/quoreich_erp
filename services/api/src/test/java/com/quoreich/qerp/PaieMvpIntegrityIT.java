package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** MVP-02/05/06: real PostgreSQL gates, applicability, numbering boundaries and historical identity.
 * Run by the coordinating parent: ./mvnw -Dit.test=PaieMvpIntegrityIT verify
 */
@SpringBootTest
class PaieMvpIntegrityIT {
  private static final String DATABASE = "qerp_it_paie_mvp_integrity";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String APPROVER = "aaaaaaaa-0000-0000-0000-000000000003";
  private String employee;
  private String component;
  private String run;

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void prepare() throws SQLException {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A);
    owner("INSERT INTO auth.users(id) VALUES ('" + APPROVER + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + APPROVER + "','" + A + "','Approbateur MVP') ON CONFLICT DO NOTHING");
    PostgresFixture.grantRoles(DATABASE, APPROVER, "hr_approver", A);
    // Release the test period without deleting immutable prechecks from earlier cases.
    owner("UPDATE payroll_runs SET status='reversed' WHERE tenant_id='" + A
        + "' AND period='2038-03' AND status IN ('draft','approved')");
    // The history case renames a reference; restore these fixture labels for every test order.
    owner("INSERT INTO hr_movement_references(tenant_id,kind,code,label) VALUES ('" + A + "','contract_type','cdi','CDI'),"
        + "('" + A + "','job_title','analyste','Analyste initial'),('" + A + "','movement_type','salary_change','Salaire'),('" + A + "','reason_code','promotion','Promotion') ON CONFLICT (tenant_id,kind,code) DO UPDATE SET label=EXCLUDED.label;"
        + "UPDATE employees SET status='inactive' WHERE tenant_id='" + A + "';"
        + "DELETE FROM payroll_rule_versions WHERE tenant_id='" + A + "';"
        + "DELETE FROM hr_payroll_settings WHERE tenant_id='" + A + "';"
        + "INSERT INTO hr_payroll_settings(tenant_id,country_code,currency_code,employee_contribution_pct,employer_contribution_pct,"
        + "income_tax_bands,rules_effective_from,rules_reference) VALUES ('" + A + "','BF','XOF',0,0,"
        + "'[{\"up_to\":null,\"rate_pct\":0}]','2030-01-01','Test MVP sans taux légal');"
        + "UPDATE tenants SET legal_name='Employeur au calcul' WHERE id='" + A + "'");
    user(ADMIN, "SELECT confirm_payroll_rules()::text");
    employee = UUID.randomUUID().toString();
    component = UUID.randomUUID().toString();
    run = UUID.randomUUID().toString();
    owner("INSERT INTO employees(id,tenant_id,matricule,first_name,last_name,contract_type,job_title,hire_date,base_salary,currency,status) VALUES ('"
        + employee + "','" + A + "','MVP-" + employee.substring(0,8) + "','Awa','Initiale','cdi','analyste','2030-01-01',300000,'XOF','active');"
        + "INSERT INTO hr_payroll_components(id,tenant_id,code,label,kind,calculation_method,amount,effective_from) VALUES ('"
        + component + "','" + A + "','mvp-" + component.substring(0,8) + "','Prime initiale','earning','fixed',1000,'2030-01-01');"
        + "INSERT INTO payroll_runs(id,tenant_id,period,pay_date,status,created_by) VALUES ('" + run + "','" + A + "','2038-03','2038-03-28','draft','" + ADMIN + "')");
  }

  @Test
  void clerkCanCalculateItsCounterButCannotReadHistoricalSensitiveSnapshots() throws SQLException {
    String clerk = UUID.randomUUID().toString();
    owner("INSERT INTO auth.users(id) VALUES ('" + clerk + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + clerk + "','" + A + "','Saisie MVP')");
    PostgresFixture.grantRoles(DATABASE, clerk, "hr_clerk", A);
    assertThat(user(clerk, "SELECT generate_payroll_lines('" + run + "')::text")).isEqualTo("1");
    assertThatThrownBy(() -> user(clerk, "SELECT count(*)::text FROM payroll_run_identity_snapshots('" + run + "')"))
        .hasMessageContaining("view_sensitive");
    assertThat(user(clerk, "SELECT job_title FROM payroll_run_job_titles('" + run + "') WHERE employee_id='" + employee + "'")).isEqualTo("Analyste initial");
    assertThat(user(clerk, "SELECT count(*)::text FROM payroll_lines WHERE run_id='" + run + "'")).isEqualTo("0");
  }

  @Test
  void lateVariableRequiresRecalculationAndFreshPrecheck() throws SQLException {
    generate();
    assertThat(precheck()).contains("\"passed\": true");
    variable("approved");
    assertStale();
    assertThat(precheck()).contains("\"passed\": false", "obsol");
    assertThatThrownBy(() -> approve()).hasMessageContaining("recalcul");
    generate();
    assertThat(ownerText("SELECT gross_total::text FROM payroll_runs WHERE id='" + run + "'" )).isEqualTo("301000.00");
    assertThatThrownBy(() -> approve()).hasMessageContaining("précontrôle");
    assertThat(precheck()).contains("\"passed\": true");
    approve();
    assertThat(status()).isEqualTo("approved");
  }

  @Test
  void pendingVariableAddedAfterPrecheckBlocksApprovalUntilDecisionAndRecalculation() throws SQLException {
    generate(); precheck();
    variable("pending");
    assertStale();
    assertThat(precheck()).contains("\"passed\": false");
    assertThatThrownBy(this::approve).hasMessageContaining("recalcul");
    assertThatThrownBy(this::generate).hasMessageContaining("variables");
    owner("UPDATE payroll_run_variables SET status='rejected' WHERE run_id='" + run + "' AND status='pending'");
    generate();
    assertThat(precheck()).contains("\"passed\": true");
    approve();
  }

  @Test
  void applicableAssignmentComponentAndMovementInvalidate() throws SQLException {
    generate();
    owner(assignment("2038-03-01"));
    assertStale();
    generate();
    owner("UPDATE hr_payroll_components SET amount=2000 WHERE id='" + component + "'");
    assertStale();
    generate();
    movement("2038-03-16", "approved");
    assertStale();
    generate();
    assertThat(ownerText("SELECT gross_total::text FROM payroll_runs WHERE id='" + run + "'" )).isEqualTo("317483.87");
  }

  @Test
  void inapplicableSourcesDoNotInvalidateOrReopenApproval() throws SQLException {
    generate();
    precheck();
    approve();
    owner(assignment("2040-01-01"));
    owner("UPDATE hr_payroll_components SET amount=9999 WHERE id='" + component + "'");
    movement("2040-01-01", "approved");
    movement("2038-03-01", "pending");
    variable("rejected");
    assertThat(user(ADMIN, "SELECT payroll_calculation_is_stale('" + run + "')::text")).isEqualTo("false");
    assertThat(status()).isEqualTo("approved");
  }

  @Test
  void approvedCycleReopensAndApplicableLegacyRulesInvalidate() throws SQLException {
    generate(); precheck(); approve();
    owner("UPDATE hr_payroll_settings SET employee_contribution_pct=1 WHERE tenant_id='" + A + "'");
    assertStale();
    assertThat(status()).isEqualTo("draft");
    assertThat(ownerText("SELECT approved_by IS NULL AND approved_at IS NULL FROM payroll_runs WHERE id='" + run + "'")).isEqualTo("t");
    assertThatThrownBy(this::generate).hasMessageContaining("confirm");
  }

  @Test
  void futureOrDraftRuleVersionsDoNotInvalidateAnApplicableVersion() throws SQLException {
    String version = rule("2030-01-01");
    user(ADMIN, "SELECT validate_payroll_rule_version('" + version + "')::text");
    generate();
    String future = rule("2040-01-01");
    user(ADMIN, "SELECT validate_payroll_rule_version('" + future + "')::text");
    rule("2038-01-01");
    assertThat(user(ADMIN, "SELECT payroll_calculation_is_stale('" + run + "')::text")).isEqualTo("false");
    String current = rule("2038-02-01");
    user(ADMIN, "SELECT validate_payroll_rule_version('" + current + "')::text");
    assertStale();
  }

  @Test
  void applicableTimeRequiresTransferAndRecalculationButUnlinkedTimeDoesNot() throws SQLException {
    generate();
    String type = UUID.randomUUID().toString();
    owner("INSERT INTO hr_time_types(id,tenant_id,code,label,kind,unit) VALUES ('" + type + "','" + A + "','mvp-"
        + type.substring(0,8) + "','Temps MVP','overtime','hour');"
        + "INSERT INTO hr_time_requests(tenant_id,employee_id,type_id,start_date,end_date,quantity,reason,status,created_by) VALUES ('"
        + A + "','" + employee + "','" + type + "','2038-03-01','2038-03-01',2,'Temps de test','approved','" + ADMIN + "')");
    assertThat(user(ADMIN, "SELECT payroll_calculation_is_stale('" + run + "')::text")).isEqualTo("false");
    owner("UPDATE hr_time_types SET component_id='" + component + "' WHERE id='" + type + "'");
    assertStale();
    user(ADMIN, "SELECT transfer_hr_time_to_payroll('" + run + "')::text");
    generate();
    assertThat(user(ADMIN, "SELECT payroll_calculation_is_stale('" + run + "')::text")).isEqualTo("false");
    owner("UPDATE hr_time_requests SET quantity=3 WHERE type_id='" + type + "'");
    assertStale();
  }

  @Test
  void numberingRejectsOverflowAndExhaustedCollisionsWithoutTruncation() throws SQLException {
    owner("INSERT INTO hr_employee_number_settings(tenant_id,prefix,number_width,next_number) VALUES ('" + A
        + "','LIMIT',1,9) ON CONFLICT(tenant_id) DO UPDATE SET prefix='LIMIT',include_year=false,separator='-',number_width=1,next_number=9");
    assertThat(ownerText("SELECT next_hr_employee_number('" + A + "')")).isEqualTo("LIMIT-9");
    assertThatThrownBy(() -> ownerText("SELECT next_hr_employee_number('" + A + "')")).hasMessageContaining("capacité");
    owner("UPDATE hr_employee_number_settings SET next_number=9 WHERE tenant_id='" + A + "';"
        + "UPDATE employees SET matricule='LIMIT-9' WHERE id='" + employee + "'");
    assertThatThrownBy(() -> ownerText("SELECT next_hr_employee_number('" + A + "')")).hasMessageContaining("capacité");
    assertThat(ownerText("SELECT next_number::text FROM hr_employee_number_settings WHERE tenant_id='" + A + "'")).isEqualTo("9");
    owner("UPDATE hr_employee_number_settings SET number_width=12,next_number=1000000000000 WHERE tenant_id='" + A + "'");
    assertThatThrownBy(() -> ownerText("SELECT next_hr_employee_number('" + A + "')")).hasMessageContaining("capacité");
  }

  @Test
  void numberingSkipsExistingValueAndReturnsNextWholeNumber() {
    owner("INSERT INTO hr_employee_number_settings(tenant_id,prefix,number_width,next_number) VALUES ('" + A
        + "','SKIP',2,8) ON CONFLICT(tenant_id) DO UPDATE SET prefix='SKIP',include_year=false,separator='-',number_width=2,next_number=8;"
        + "UPDATE employees SET matricule='SKIP-08' WHERE id='" + employee + "'");
    assertThat(ownerText("SELECT next_hr_employee_number('" + A + "')")).isEqualTo("SKIP-09");
  }

  @Test
  void postedIdentityAndDefinitionsSurviveMasterDataChangesAndReversal() throws SQLException {
    owner(assignment("2030-01-01"));
    generate(); precheck(); approve();
    user(ADMIN, "SELECT post_payroll_run('" + run + "')::text");
    String before = user(ADMIN, "SELECT row_to_json(s)::text FROM payroll_run_identity_snapshots('" + run + "') s WHERE employee_id='" + employee + "'");
    owner("UPDATE employees SET first_name='Modifiée',matricule='CHANGED-" + employee.substring(0,8) + "' WHERE id='" + employee + "';"
        + "UPDATE tenants SET legal_name='Employeur modifié' WHERE id='" + A + "';"
        + "UPDATE hr_movement_references SET label='Analyste renomme' WHERE tenant_id='" + A + "' AND kind='job_title' AND code='analyste';"
        + "UPDATE hr_payroll_components SET label='Prime modifiée',amount=9000 WHERE id='" + component + "';"
        + "UPDATE hr_payroll_settings SET employee_contribution_pct=2 WHERE tenant_id='" + A + "'");
    assertThat(status()).isEqualTo("posted");
    assertThat(user(ADMIN, "SELECT payroll_calculation_is_stale('" + run + "')::text")).isEqualTo("false");
    assertThat(user(ADMIN, "SELECT row_to_json(s)::text FROM payroll_run_identity_snapshots('" + run + "') s WHERE employee_id='" + employee + "'")).isEqualTo(before);
    assertThat(before).contains("Awa", "Employeur au calcul", "Analyste initial");
    assertThat(user(ADMIN, "SELECT job_title FROM payroll_run_job_titles('" + run + "') WHERE employee_id='" + employee + "'")).isEqualTo("Analyste initial");
    assertThat(ownerText("SELECT label_snapshot FROM payroll_component_lines WHERE run_id='" + run + "' AND component_id='" + component + "'")).isEqualTo("Prime initiale");
    assertThatThrownBy(() -> owner("UPDATE payroll_lines SET employee_snapshot='{}' WHERE run_id='" + run + "'")).hasMessageContaining("fig");
    assertThatThrownBy(() -> owner("UPDATE payroll_runs SET employer_snapshot='{}' WHERE id='" + run + "'")).hasMessageContaining("fig");
    assertThatThrownBy(this::generate).hasMessageContaining("modifiable");
    user(ADMIN, "SELECT reverse_payroll_run('" + run + "','Correction de test','2038-03-29')::text");
    assertThat(status()).isEqualTo("reversed");
    assertThat(user(ADMIN, "SELECT row_to_json(s)::text FROM payroll_run_identity_snapshots('" + run + "') s WHERE employee_id='" + employee + "'")).isEqualTo(before);
  }

  @Test
  void employmentUsesPeriodEndAndIdentityRefreshesOnlyAtRecalculation() throws SQLException {
    movement("2038-03-16", "approved");
    generate();
    assertThat(ownerText("SELECT employment_snapshot->>'base_salary' FROM payroll_lines WHERE run_id='" + run + "' AND employee_id='" + employee + "'")).isEqualTo("330000");
    owner("UPDATE employees SET first_name='Nouveau prenom' WHERE id='" + employee + "'");
    assertStale();
    assertThat(ownerText("SELECT employee_snapshot->>'first_name' FROM payroll_lines WHERE run_id='" + run + "' AND employee_id='" + employee + "'")).isEqualTo("Awa");
    generate();
    assertThat(ownerText("SELECT employee_snapshot->>'first_name' FROM payroll_lines WHERE run_id='" + run + "' AND employee_id='" + employee + "'")).isEqualTo("Nouveau prenom");
  }

  @Test
  void legacyIdentityRemainsUnknownAndSnapshotReaderIsTenantScoped() throws SQLException {
    // Simulates an old calculated run: no historical identity is reconstructed from today's masters.
    owner("INSERT INTO payroll_lines(tenant_id,run_id,employee_id,gross,deductions,taxes,net,employer_charges) VALUES ('"
        + A + "','" + run + "','" + employee + "',300000,0,0,300000,0)");
    assertThat(user(ADMIN, "SELECT (employee_snapshot IS NULL AND employer_snapshot IS NULL AND captured_at IS NULL)::text FROM payroll_run_identity_snapshots('" + run + "')" )).isEqualTo("true");
    PostgresFixture.grantRoles(DATABASE, PostgresFixture.BETA_USER, "admin", PostgresFixture.BETA_TENANT);
    assertThatThrownBy(() -> user(PostgresFixture.BETA_USER, "SELECT count(*)::text FROM payroll_run_identity_snapshots('" + run + "')")).hasMessageContaining("introuvable");
    assertThatThrownBy(() -> user(PostgresFixture.BETA_USER, "SELECT payroll_calculation_is_stale('" + run + "')::text")).hasMessageContaining("introuvable");
  }

  @Test
  void recalculationInOneTransactionCannotReuseItsEarlierPrecheck() throws SQLException {
    try (Connection c = connection(ADMIN); Statement st = c.createStatement()) {
      st.execute("SELECT generate_payroll_lines('" + run + "')");
      switchActor(st, APPROVER);
      st.execute("SELECT precheck_payroll_run('" + run + "')");
      switchActor(st, ADMIN);
      st.execute("SELECT generate_payroll_lines('" + run + "')");
      switchActor(st, APPROVER);
      assertThatThrownBy(() -> st.execute("SELECT approve_payroll_run('" + run + "')"))
          .hasMessageContaining("contr");
      c.rollback();
    }
  }

  @Test
  void failedPrecheckBeforeRecalculationCannotShadowItsFreshRevisionInOneTransaction() throws SQLException {
    try (Connection c = connection(ADMIN); Statement st = c.createStatement()) {
      st.execute("SELECT generate_payroll_lines('" + run + "')");
      // Use the normal source API: a pending variable makes the existing precheck fail.
      st.execute("SELECT create_payroll_run_variable('" + run + "','" + employee + "','" + component + "',1000,'same-tx','Variable test')");
      switchActor(st, APPROVER);
      try (ResultSet result = st.executeQuery("SELECT precheck_payroll_run('" + run + "')->>'passed'")) {
        result.next(); assertThat(result.getString(1)).isEqualTo("false");
      }
      st.execute("SELECT decide_payroll_run_variable((SELECT id FROM payroll_run_variables WHERE run_id='" + run + "' AND source_key='same-tx'),false,'Rejet de test')");
      switchActor(st, ADMIN);
      st.execute("SELECT generate_payroll_lines('" + run + "')");
      switchActor(st, APPROVER);
      st.execute("SELECT precheck_payroll_run('" + run + "')");
      st.execute("SELECT approve_payroll_run('" + run + "')");
      try (ResultSet result = st.executeQuery("SELECT status FROM payroll_runs WHERE id='" + run + "'")) {
        result.next(); assertThat(result.getString(1)).isEqualTo("approved");
      }
      c.rollback();
    }
  }

  private static void switchActor(Statement st, String actor) throws SQLException {
    st.execute("SELECT set_config('request.jwt.claims','{\"sub\":\"" + actor + "\",\"role\":\"authenticated\"}',true)");
  }

  @Test
  void sourceWriteWaitsForApprovalLockThenReopensTheCycle() throws Exception {
    generate(); precheck();
    String marker = "mvp-source-" + UUID.randomUUID();
    try (Connection approval = connection(APPROVER); Statement st = approval.createStatement()) {
      st.execute("SELECT approve_payroll_run('" + run + "')");
      CompletableFuture<Void> change = CompletableFuture.runAsync(() -> owner("/*" + marker
          + "*/ UPDATE employees SET first_name='Apres approbation' WHERE id='" + employee + "'"));
      try {
        awaitLock(marker);
        assertThat(change.isDone()).as("source writer waits on the same payroll row lock").isFalse();
        approval.commit();
        change.get(10, TimeUnit.SECONDS);
      } finally { approval.rollback(); }
    }
    assertStale();
    assertThat(status()).isEqualTo("draft");
  }

  @Test
  void approvalWaitsForSourceTransactionAndRejectsItsOldCalculation() throws Exception {
    generate(); precheck();
    String marker = "mvp-approve-" + UUID.randomUUID();
    try (Connection source = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE),
        PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD); Statement st = source.createStatement()) {
      source.setAutoCommit(false);
      st.execute("UPDATE employees SET first_name='Avant approbation' WHERE id='" + employee + "'");
      CompletableFuture<String> decision = CompletableFuture.supplyAsync(() -> {
        try { return user(APPROVER, "/*" + marker + "*/ SELECT approve_payroll_run('" + run + "')::text"); }
        catch (SQLException e) { return e.getMessage(); }
      });
      try {
        awaitLock(marker);
        assertThat(decision.isDone()).isFalse();
        source.commit();
        assertThat(decision.get(10, TimeUnit.SECONDS)).contains("recalcul");
      } finally { source.rollback(); }
    }
    assertStale();
  }

  private static void awaitLock(String marker) throws InterruptedException {
    for (int attempt = 0; attempt < 100; attempt++) {
      if ("t".equals(ownerText("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock'"
          + " AND query LIKE '/*" + marker + "*/%')"))) return;
      Thread.sleep(25);
    }
    throw new AssertionError("The concurrent transaction did not wait for the payroll lock: " + marker);
  }

  private String rule(String date) throws SQLException {
    return user(ADMIN, "SELECT save_payroll_rule_version('{\"country_code\":\"BF\",\"currency_code\":\"XOF\",\"effective_from\":\""
        + date + "\",\"reference\":\"Test MVP sans taux légal\",\"income_tax_bands\":[{\"up_to\":null,\"rate_pct\":0}]}'::jsonb)::text");
  }

  private String assignment(String date) {
    return "INSERT INTO hr_employee_payroll_components(tenant_id,employee_id,component_id,effective_from) VALUES ('"
        + A + "','" + employee + "','" + component + "','" + date + "')";
  }

  private void movement(String date, String status) {
    owner("INSERT INTO employee_movements(tenant_id,employee_id,movement_type,effective_date,reason_code,reason,before_values,after_values,status,created_by,decided_by,decided_at) VALUES ('"
        + A + "','" + employee + "','salary_change','" + date + "','promotion','Test MVP','{}','{\"base_salary\":330000}','"
        + status + "','" + ADMIN + "'," + ("approved".equals(status) ? "'" + APPROVER + "',now()" : "NULL,NULL") + ")");
  }

  private void variable(String status) {
    owner("INSERT INTO payroll_run_variables(tenant_id,run_id,employee_id,component_id,source_key,amount,reason,status,created_by) VALUES ('"
        + A + "','" + run + "','" + employee + "','" + component + "','mvp-" + UUID.randomUUID() + "',1000,'Test MVP','" + status + "','" + ADMIN + "')");
  }

  private void generate() throws SQLException { user(ADMIN, "SELECT generate_payroll_lines('" + run + "')::text"); }
  private String precheck() throws SQLException { return user(APPROVER, "SELECT precheck_payroll_run('" + run + "')::text"); }
  private void approve() throws SQLException { user(APPROVER, "SELECT approve_payroll_run('" + run + "')::text"); }
  private String status() { return ownerText("SELECT status FROM payroll_runs WHERE id='" + run + "'"); }
  private void assertStale() throws SQLException { assertThat(user(ADMIN, "SELECT payroll_calculation_is_stale('" + run + "')::text")).isEqualTo("true"); }

  private static Connection connection(String actor) throws SQLException {
    Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD);
    c.setAutoCommit(false);
    try (var st = c.prepareStatement("SELECT set_config('request.jwt.claims',?,true)")) {
      st.setString(1, "{\"sub\":\"" + actor + "\",\"role\":\"authenticated\"}"); st.execute();
    }
    return c;
  }

  private static String user(String actor, String sql) throws SQLException {
    try (Connection c = connection(actor); Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
      String value = rs.next() ? rs.getString(1) : null;
      c.commit();
      return value;
    }
  }
  private static void owner(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql); }
  private static String ownerText(String sql) {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
        Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
      return rs.next() ? rs.getString(1) : null;
    } catch (SQLException e) { throw new IllegalStateException(e); }
  }
}