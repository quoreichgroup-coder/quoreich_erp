package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** MVP-11: imported employment and compensation changes enter the existing approval workflow. */
@SpringBootTest
class PayrollEmployeeMovementImportIT {
  private static final String DB = "qerp_it_employee_movement_import";
  private static final String T = PostgresFixture.ALPHA_TENANT, U = PostgresFixture.ALPHA_USER;
  private String matricule;

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) { PostgresFixture.configureContext(DB, registry); }

  @BeforeEach
  void setup() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, U, "admin", T);
    PostgresFixture.completeCompanyFixture(DB, T);
    owner("INSERT INTO hr_movement_references(tenant_id,kind,code,label) VALUES "
        + "('" + T + "','contract_type','cdi','CDI'),"
        + "('" + T + "','movement_type','salary_change','Changement de rémunération'),"
        + "('" + T + "','reason_code','promotion','Promotion') "
        + "ON CONFLICT(tenant_id,kind,code) DO UPDATE SET active=true,label=EXCLUDED.label");
    matricule = "MOV-" + UUID.randomUUID().toString().substring(0, 8);
    owner("INSERT INTO employees(tenant_id,matricule,first_name,last_name,phone,contract_type,hire_date,base_salary,currency,status)"
        + " VALUES ('" + T + "','" + matricule + "','Awa','Traoré','70000000','CDI','2032-01-01',250000,'XOF','active')");
  }

  @Test
  void previewIsReadOnlyAndApplyCreatesPendingMovementWithoutChangingCurrentSalary() throws Exception {
    String rows = rows("71000000", "300000", "salary_change", "promotion");
    String preview = simulate(rows);
    assertThat(preview).contains("\"error_count\": 0");
    assertThat(employee()).isEqualTo("70000000|250000.00");
    assertThat(movementCount()).isZero();

    String run = scalar("SELECT '" + preview + "'::jsonb->>'run_id'");
    asUser("SELECT public.import_hr_employee_updates('" + rows + "'::jsonb,'" + run + "'::uuid)::text");

    assertThat(employee()).isEqualTo("71000000|250000.00");
    assertThat(scalar("SELECT status||'|'||(after_values->>'base_salary') FROM employee_movements "
        + "WHERE tenant_id='" + T + "' AND employee_id=(SELECT id FROM employees WHERE tenant_id='" + T + "' AND matricule='" + matricule + "')"))
        .isEqualTo("pending|300000");
    String movementId = scalar("SELECT m.id::text FROM employee_movements m JOIN employees e ON e.id=m.employee_id "
        + "WHERE m.tenant_id='" + T + "' AND e.matricule='" + matricule + "'");
    assertThat(scalar("SELECT report->0->>'movement_id' FROM hr_import_runs WHERE tenant_id='" + T
        + "' AND source_simulation_id='" + run + "'::uuid")).isEqualTo(movementId);
    assertThatThrownBy(() -> asUser("SELECT public.approve_employee_movement('" + movementId + "'::uuid,'Validation import')::text"))
        .hasMessageContaining("createur");
    assertThatThrownBy(() -> asUser("SELECT public.import_hr_employee_updates('" + rows + "'::jsonb,'" + run + "'::uuid)::text"))
        .hasMessageContaining("utilisée");
    assertThat(movementCount()).isEqualTo(1);
  }

  @Test
  void omittedBankDetailsArePreservedForAnAdministrator() throws Exception {
    owner("UPDATE employees SET bank_account='SYNTHETIC-BANK-218' WHERE tenant_id='" + T + "' AND matricule='" + matricule + "'");
    String rows = "[{\"matricule\":\"" + matricule + "\",\"fields\":{\"phone\":\"71000000\"}}]";
    String preview = simulate(rows);
    assertThat(preview).contains("\"error_count\": 0");
    String run = scalar("SELECT '" + preview + "'::jsonb->>'run_id'");
    asUser("SELECT public.import_hr_employee_updates('" + rows + "'::jsonb,'" + run + "'::uuid)::text");
    assertThat(scalar("SELECT bank_account FROM employees WHERE tenant_id='" + T + "' AND matricule='" + matricule + "'"))
        .isEqualTo("SYNTHETIC-BANK-218");
  }

  @Test
  void invalidConfiguredReasonRejectsWholeRowAndDoesNotApplyIdentityChanges() throws Exception {
    String rows = rows("71000000", "300000", "salary_change", "unknown_reason");
    String preview = simulate(rows);
    assertThat(preview).contains("\"error_count\": 1");
    assertThat(employee()).isEqualTo("70000000|250000.00");
    String run = scalar("SELECT '" + preview + "'::jsonb->>'run_id'");
    assertThatThrownBy(() -> asUser("SELECT public.import_hr_employee_updates('" + rows + "'::jsonb,'" + run + "'::uuid)::text"))
        .hasMessageContaining("erreurs");
    assertThat(movementCount()).isZero();
  }

  @Test
  void movementAddedAfterPreviewMakesBatchStale() throws Exception {
    String rows = rows("71000000", "300000", "salary_change", "promotion");
    String preview = simulate(rows);
    String run = scalar("SELECT '" + preview + "'::jsonb->>'run_id'");
    owner("INSERT INTO employee_movements(tenant_id,employee_id,movement_type,effective_date,reason_code,reason,"
        + "before_values,after_values,status,created_by) SELECT '" + T + "',id,'salary_change','2098-01-01','promotion',"
        + "'Changement concurrent','{}','{\"base_salary\":260000}'::jsonb,'pending','" + U + "' FROM employees "
        + "WHERE tenant_id='" + T + "' AND matricule='" + matricule + "'");
    assertThatThrownBy(() -> asUser("SELECT public.import_hr_employee_updates('" + rows + "'::jsonb,'" + run + "'::uuid)::text"))
        .hasMessageContaining("simulation");
    assertThat(employee()).isEqualTo("70000000|250000.00");
    assertThat(movementCount()).isEqualTo(1);
  }

  private String rows(String phone, String salary, String movementType, String reasonCode) {
    return "[{\"matricule\":\"" + matricule + "\",\"fields\":{\"phone\":\"" + phone + "\"},"
        + "\"movement\":{\"movement_type\":\"" + movementType + "\",\"effective_date\":\"2099-01-01\","
        + "\"reason_code\":\"" + reasonCode + "\",\"reason\":\"Revalorisation validée par la direction\","
        + "\"after_values\":{\"base_salary\":" + salary + "}}}]";
  }

  private String simulate(String rows) throws SQLException {
    return asUser("SELECT public.simulate_hr_employee_updates('" + rows + "'::jsonb,'updates.csv')::text");
  }

  private String employee() {
    return scalar("SELECT phone||'|'||base_salary::text FROM employees WHERE tenant_id='" + T + "' AND matricule='" + matricule + "'");
  }

  private int movementCount() {
    return Integer.parseInt(scalar("SELECT count(*)::text FROM employee_movements m JOIN employees e ON e.id=m.employee_id "
        + "WHERE m.tenant_id='" + T + "' AND e.matricule='" + matricule + "'"));
  }

  private static String scalar(String sql) {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
         Statement s = c.createStatement(); var rs = s.executeQuery(sql)) {
      return rs.next() ? rs.getString(1) : null;
    } catch (SQLException e) { throw new IllegalStateException(e); }
  }

  private static String asUser(String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (var p = c.prepareStatement("SELECT set_config('request.jwt.claims',?,true)")) {
        p.setString(1, "{\"sub\":\"" + U + "\",\"role\":\"authenticated\"}"); p.execute();
      }
      try (Statement s = c.createStatement(); var rs = s.executeQuery(sql)) {
        String result = rs.next() ? rs.getString(1) : null; c.commit(); return result;
      } catch (SQLException e) { c.rollback(); throw e; }
    }
  }

  private static void owner(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
}
