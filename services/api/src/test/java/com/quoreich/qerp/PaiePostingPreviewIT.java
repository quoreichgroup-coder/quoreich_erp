package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** MVP-03: preview and posting share the same SQL rows, including the employee on net payable. */
@SpringBootTest
@AutoConfigureMockMvc
class PaiePostingPreviewIT {
  private static final String DB = "qerp_it_payroll_preview";
  private static final String TENANT = PostgresFixture.ALPHA_TENANT;
  private static final String AUTHOR = PostgresFixture.ALPHA_USER;
  private static final String APPROVER = "aaaaaaaa-0000-0000-0000-000000002214";
  @Autowired private MockMvc mockMvc;

  @DynamicPropertySource
  static void configure(DynamicPropertyRegistry registry) { PostgresFixture.configureContext(DB, registry); }

  @BeforeEach
  void setup() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.applySyscohada(DB, TENANT);
    PostgresFixture.grantRoles(DB, AUTHOR, "admin", TENANT);
    owner("INSERT INTO hr_movement_references(tenant_id,kind,code,label) VALUES ('" + TENANT + "','contract_type','cdi','CDI') ON CONFLICT DO NOTHING;");
    owner("INSERT INTO auth.users(id) VALUES ('" + APPROVER + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + APPROVER + "','" + TENANT + "','Valideur test') ON CONFLICT DO NOTHING;"
        + "UPDATE employees SET status='inactive' WHERE tenant_id='" + TENANT + "';"
        + "DELETE FROM hr_payroll_settings WHERE tenant_id='" + TENANT + "';"
        + "INSERT INTO hr_payroll_settings(tenant_id,country_code,currency_code,employee_contribution_pct,employer_contribution_pct,"
        + "income_tax_bands,rules_effective_from,rules_reference) VALUES ('" + TENANT + "','BF','XOF',0,0,"
        + "'[{\"up_to\":null,\"rate_pct\":0}]','2030-01-01','Profil de test, aucun taux légal');");
    PostgresFixture.grantRoles(DB, APPROVER, "hr_approver", TENANT);
  }

  @Test
  void previewEqualsCommittedEntryAndDoesNotWrite() throws Exception {
    String employee = UUID.randomUUID().toString();
    owner("INSERT INTO employees(id,tenant_id,matricule,first_name,last_name,contract_type,hire_date,base_salary,currency,status) VALUES ('"
        + employee + "','" + TENANT + "','PREV-" + employee.substring(0,8) + "','Awa','Test','CDI','2030-01-01',100000,'XOF','active')");
    as(AUTHOR, "SELECT confirm_payroll_rules()::text");
    String run = as(AUTHOR, "SELECT create_payroll_run('2041-01','2041-01-28')::text");
    as(AUTHOR, "SELECT generate_payroll_lines('" + run + "')::text");
    String countBefore = owner("SELECT count(*)::text FROM journal_entries");
    String preview = as(AUTHOR, "SELECT preview_payroll_posting('" + run + "')::text");
    assertThat(preview).contains("total_debit", "total_credit", employee);
    assertThat(owner("SELECT count(*)::text FROM journal_entries")).isEqualTo(countBefore);
    String expected = as(AUTHOR, "SELECT md5(coalesce(jsonb_agg(x ORDER BY x::text),'[]')::text) FROM ("
        + "SELECT jsonb_build_array(v->>'account_id',round((v->>'debit')::numeric,2),round((v->>'credit')::numeric,2),"
        + "v->>'employee_id',coalesce(v->'analytics','[]')) x FROM jsonb_array_elements(preview_payroll_posting('" + run + "')->'lines') v) q");
    as(APPROVER, "SELECT precheck_payroll_run('" + run + "')::text");
    as(APPROVER, "SELECT approve_payroll_run('" + run + "')");
    String entry = as(AUTHOR, "SELECT post_payroll_run('" + run + "')::text");
    String actual = owner("SELECT md5(coalesce(jsonb_agg(x ORDER BY x::text),'[]')::text) FROM ("
        + "SELECT jsonb_build_array(l.account_id::text,round(l.debit,2),round(l.credit,2),l.employee_id::text,"
        + "coalesce((SELECT jsonb_agg(a.value_id::text ORDER BY a.value_id) FROM journal_line_analytics a WHERE a.line_id=l.id),'[]')) x"
        + " FROM journal_lines l WHERE l.entry_id='" + entry + "') q");
    assertThat(actual).isEqualTo(expected);
    assertThat(as(AUTHOR, "SELECT (preview_payroll_posting('" + run + "')->>'balanced')::text")).isEqualTo("true");
  }

  @Test
  void apiExposesSqlPostingPreviewForAuthorizedPayrollReader() throws Exception {
    String employee = UUID.randomUUID().toString();
    owner("INSERT INTO employees(id,tenant_id,matricule,first_name,last_name,contract_type,hire_date,base_salary,currency,status) VALUES ('"
        + employee + "','" + TENANT + "','PREVAPI-" + employee.substring(0,8) + "','Awa','API','CDI','2030-01-01',100000,'XOF','active')");
    as(AUTHOR, "SELECT confirm_payroll_rules()::text");
    String run = as(AUTHOR, "SELECT create_payroll_run('2041-03','2041-03-28')::text");
    as(AUTHOR, "SELECT generate_payroll_lines('" + run + "')::text");

    String body = mockMvc.perform(get("/api/v1/hr/payroll/runs/" + run + "/posting-preview")
            .with(jwt().jwt(token -> token.subject(AUTHOR))))
        .andExpect(status().isOk())
        .andReturn().getResponse().getContentAsString();

    assertThat(body).contains("total_debit", "total_credit", "balanced", employee);
  }

  @Test
  void otherTenantCannotPreviewRun() throws Exception {
    String run = as(AUTHOR, "SELECT create_payroll_run('2041-02','2041-02-28')::text");
    assertThatThrownBy(() -> as(PostgresFixture.BETA_USER, "SELECT preview_payroll_posting('" + run + "')::text"))
        .isInstanceOf(SQLException.class);
  }

  private static String as(String user, String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try {
        try (var claim = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
          claim.setString(1, "{\"sub\":\"" + user + "\",\"role\":\"authenticated\"}");
          claim.execute();
        }
        String value = null;
        try (Statement s = c.createStatement()) {
          if (s.execute(sql)) try (var rs = s.getResultSet()) { if (rs.next()) value = rs.getString(1); }
        }
        c.commit();
        return value;
      } catch (SQLException e) { c.rollback(); throw e; }
    }
  }
  private static String owner(String sql) {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
         Statement s = c.createStatement()) {
      boolean result = s.execute(sql);
      if (!result) return null;
      try (var rs = s.getResultSet()) { return rs.next() ? rs.getString(1) : null; }
    } catch (SQLException e) { throw new IllegalStateException(e); }
  }
}
