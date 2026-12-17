package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.sql.DriverManager;
import java.sql.SQLException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/** Same synthetic payroll through REST and authenticated SQL (including PostgREST RPCs). */
@SpringBootTest
@AutoConfigureMockMvc
class PayrollConfidentialityIT {
  private static final String DB = "qerp_it_payroll_confidentiality";
  private static final String READER = PostgresFixture.ALPHA_USER;
  private static final String SENSITIVE = "aaaaaaaa-0210-0000-0000-000000000001";
  private static final String APPROVER = "aaaaaaaa-0210-0000-0000-000000000003";
  private static final String PAYMENT_ONLY = "aaaaaaaa-0210-0000-0000-000000000002";
  private static final String E = "e0210000-0000-0000-0000-000000000001";
  private static final String R = "a0210000-0000-0000-0000-000000000001";
  private static final String V = "b0210000-0000-0000-0000-000000000001";
  private static final String B = "c0210000-0000-0000-0000-000000000001";
  private static final String C = "d0210000-0000-0000-0000-000000000001";
  @Autowired MockMvc mvc;
  @DynamicPropertySource static void properties(DynamicPropertyRegistry registry) { PostgresFixture.configureContext(DB, registry); }

  @BeforeEach void seed() throws SQLException {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.execute(PostgresFixture.urlOf(DB), """
      INSERT INTO auth.users(id) VALUES ('%1$s'),('%2$s') ON CONFLICT DO NOTHING;
      INSERT INTO profiles(id,tenant_id,full_name) VALUES ('%1$s','%3$s','Sensitive preparer'),
        ('%2$s','%3$s','Distinct payroll approver') ON CONFLICT DO NOTHING;
      """.formatted(SENSITIVE,APPROVER,PostgresFixture.ALPHA_TENANT));
    PostgresFixture.grantRoles(DB, READER,"hr_clerk",PostgresFixture.ALPHA_TENANT,
      SENSITIVE,"hr_admin",PostgresFixture.ALPHA_TENANT,APPROVER,"hr_approver",PostgresFixture.ALPHA_TENANT,PostgresFixture.BETA_USER,"hr_admin",PostgresFixture.BETA_TENANT);
    PostgresFixture.execute(PostgresFixture.urlOf(DB), """
      INSERT INTO auth.users(id) VALUES ('%1$s') ON CONFLICT DO NOTHING;
      INSERT INTO profiles(id,tenant_id,full_name) VALUES ('%1$s','%2$s','Payment metadata') ON CONFLICT DO NOTHING;
      INSERT INTO erp_roles(id,tenant_id,name,is_system,needs_review)
        VALUES ('f0210000-0000-0000-0000-000000000002','%2$s','Payment without salary access',false,false) ON CONFLICT DO NOTHING;
      INSERT INTO erp_role_permissions(role_id,permission_code)
        SELECT 'f0210000-0000-0000-0000-000000000002',p FROM unnest(ARRAY['hr.view_payroll','hr.payroll_payment','hr.audit_payroll']) p
        ON CONFLICT DO NOTHING;
      INSERT INTO user_role_assignments(user_id,role_id,tenant_id)
        VALUES ('%1$s','f0210000-0000-0000-0000-000000000002','%2$s') ON CONFLICT DO NOTHING;
      """.formatted(PAYMENT_ONLY,PostgresFixture.ALPHA_TENANT));
    if (PostgresFixture.countAsAdmin(DB, "SELECT count(*) FROM public.payroll_runs WHERE id='"+R+"'") > 0) {
      assertThat(PostgresFixture.textAsAdmin(DB,"SELECT status FROM public.payroll_runs WHERE id='"+R+"'"))
        .as("The shared fixture must have completed the real payroll workflow").isEqualTo("posted");
      return;
    }
    PostgresFixture.applySyscohada(DB, PostgresFixture.ALPHA_TENANT);
    PostgresFixture.execute(PostgresFixture.urlOf(DB), """
      INSERT INTO hr_movement_references(tenant_id,kind,code,label,active) VALUES
        ('%1$s','contract_type','cdi','CDI',true) ON CONFLICT DO NOTHING;
      INSERT INTO employees(id,tenant_id,matricule,first_name,last_name,contract_type,hire_date,base_salary,currency,status)
        VALUES ('%2$s','%1$s','CONF-210','Historic','Employee','cdi','2026-01-01',321987,'XOF','active');
      INSERT INTO hr_payroll_components(id,tenant_id,code,label,kind,calculation_method,amount,effective_from)
        VALUES ('%3$s','%1$s','conf210','Prime','earning','fixed',12345,'2026-01-01');
      INSERT INTO hr_employee_payroll_components(tenant_id,employee_id,component_id,amount_override,effective_from,active)
        VALUES ('%1$s','%2$s','%3$s',45678,'2026-01-01',false);
      INSERT INTO hr_payroll_settings(tenant_id,country_code,currency_code,employee_contribution_pct,
        employee_contribution_cap,employer_contribution_pct,income_tax_bands,rules_effective_from,rules_reference)
        VALUES ('%1$s','BF','XOF',0,200000,0,'[{"up_to":null,"rate_pct":0}]','2026-01-01','Synthetic confidentiality test, no legal rates')
        ON CONFLICT(tenant_id) DO UPDATE SET country_code='BF',currency_code='XOF',employee_contribution_pct=0,
          employee_contribution_cap=200000,employer_contribution_pct=0,income_tax_bands='[{"up_to":null,"rate_pct":0}]',
          rules_effective_from='2026-01-01',rules_reference='Synthetic confidentiality test, no legal rates';
      INSERT INTO payroll_runs(id,tenant_id,period,pay_date,status,created_by)
        VALUES ('%4$s','%1$s','2026-12','2026-12-31','draft','%8$s');
      INSERT INTO payroll_run_variables(id,tenant_id,run_id,employee_id,component_id,source_key,amount,reason,status,
        created_by,decided_by,decided_at,decision_reason,value_kind)
        VALUES ('%6$s','%1$s','%4$s','%2$s','%3$s','conf-210',12345,'Confidentialite','rejected',
          '%8$s','%5$s',now(),'Synthetic rejected variable','amount');
      INSERT INTO bank_accounts(id,tenant_id,name,bank_name,currency,account_type)
        VALUES ('f0210000-0000-0000-0000-000000000001','%1$s','Caisse test','Test','XOF','cash');
      INSERT INTO payroll_payment_batches(id,tenant_id,batch_number,run_id,bank_account_id,payment_date,currency,
        total_amount,line_count,created_by,payment_method,profile_id,file_content,file_sha256)
        VALUES ('%7$s','%1$s','CONF-210','%4$s','f0210000-0000-0000-0000-000000000001','2026-12-31','XOF',300000,1,'%5$s','cash',NULL,'SECRET 300000','secret-hash');
      INSERT INTO payroll_payment_lines(tenant_id,batch_id,run_id,employee_id,line_number,amount,beneficiary_name,bank_account_snapshot)
        VALUES ('%1$s','%7$s','%4$s','%2$s',1,300000,'Test Confidentialite','SECRET-ACCOUNT');
      """.formatted(PostgresFixture.ALPHA_TENANT,E,C,R,SENSITIVE,V,B,READER));
    // Build a valid frozen payroll through the shared engine and its revision/precheck gates.
    // The inactive assignment and rejected variable stay readable metadata, without entering the totals.
    command(SENSITIVE,"SELECT public.confirm_payroll_rules()::text");
    assertThat(command(SENSITIVE,"SELECT public.generate_payroll_lines('"+R+"')::text")).isEqualTo("1");
    assertThat(PostgresFixture.textAsAdmin(DB,"SELECT created_by::text FROM public.payroll_runs WHERE id='"+R+"'"))
      .as("The real payroll preparer and approver must be distinct").isNotEqualTo(APPROVER);
    assertThat(command(APPROVER,"SELECT public.precheck_payroll_run('"+R+"')::text")).contains("\"passed\": true");
    command(APPROVER,"SELECT public.approve_payroll_run('"+R+"')::text");
    command(SENSITIVE,"SELECT public.post_payroll_run('"+R+"')::text");
    // The historical read must continue using the engine's snapshot after the live identity changes.
    PostgresFixture.execute(PostgresFixture.urlOf(DB),"UPDATE employees SET first_name='Current',last_name='Current' WHERE id='"+E+"'");
  }

  private String sql(String user, String query) throws SQLException { return asUser(user, query, false); }
  private String command(String user, String query) throws SQLException { return asUser(user, query, true); }
  private String asUser(String user, String query, boolean commit) throws SQLException {
    try (var connection=DriverManager.getConnection(PostgresFixture.urlOf(DB),PostgresFixture.API_USER,PostgresFixture.API_PASSWORD)) {
      connection.setAutoCommit(false);
      try (var s=connection.createStatement()) {
        s.execute("SELECT set_config('request.jwt.claim.sub','"+user+"',true)");
        String value;
        try(var r=s.executeQuery(query)) { value = r.next() ? r.getString(1) : null; }
        if (commit) connection.commit();
        return value;
      } finally { connection.rollback(); }
    }
  }
  private void denied(String query) {
    assertThatThrownBy(() -> sql(READER,query)).isInstanceOf(SQLException.class)
      .satisfies(e -> assertThat(((SQLException)e).getSQLState()).isEqualTo("42501"));
  }

  /** V329 : la saisie de paie (hr.create_payroll_run) crée un brouillon par la fonction et par la table ; un autre droit ne suffit pas. */
  @Test void payrollClerkCreatesADraftRunOthersCannot() throws Exception {
    assertThat(sql(READER,"SELECT public.create_payroll_run('2031-07','2031-07-31')::text")).isNotBlank();
    assertThat(sql(READER,"WITH i AS (INSERT INTO payroll_runs(tenant_id,period,pay_date,status) VALUES ('"
        +PostgresFixture.ALPHA_TENANT+"','2031-09','2031-09-30','draft')) SELECT 'ok'")).isEqualTo("ok");
    for (String q : new String[] {"SELECT public.create_payroll_run('2031-08','2031-08-31')::text",
        "WITH i AS (INSERT INTO payroll_runs(tenant_id,period,pay_date,status) VALUES ('"+PostgresFixture.ALPHA_TENANT
          +"','2031-08','2031-08-31','draft')) SELECT 'ok'"}) {
      assertThatThrownBy(() -> sql(PAYMENT_ONLY,q)).isInstanceOf(SQLException.class)
        .satisfies(e -> assertThat(((SQLException)e).getSQLState()).isEqualTo("42501"));
    }
    assertThat(PostgresFixture.countAsAdmin(DB,"SELECT count(*) FROM erp_system_role_permissions"
        +" WHERE role_code='payroll_officer' AND permission_code='hr.payroll_payment'")).isEqualTo(1);
  }

  @Test void readerRetainsRunMetadataButNoMoneyThroughRest() throws Exception {
    mvc.perform(get("/api/v1/hr/payroll/runs").with(jwt().jwt(b->b.subject(READER))))
      .andExpect(status().isOk()).andExpect(jsonPath("$[0].period").value("2026-12"))
      .andExpect(jsonPath("$[0].gross_total").isEmpty()).andExpect(jsonPath("$[0].net_total").isEmpty())
      .andExpect(jsonPath("$[0].deductions_total").isEmpty()).andExpect(jsonPath("$[0].taxes_total").isEmpty())
      .andExpect(jsonPath("$[0].employer_charges_total").isEmpty()).andExpect(jsonPath("$[0].payroll_rules_snapshot").isEmpty());
    mvc.perform(get("/api/v1/hr/payroll/runs/"+R+"/lines").with(jwt().jwt(b->b.subject(READER))))
      .andExpect(status().isOk()).andExpect(jsonPath("$[0].employee.matricule").value("CONF-210"))
      .andExpect(jsonPath("$[0].employee.first_name").value("Historic"))
      .andExpect(jsonPath("$[0].employee.base_salary").doesNotExist())
      .andExpect(jsonPath("$[0].gross").isEmpty()).andExpect(jsonPath("$[0].net").isEmpty());
    mvc.perform(get("/api/v1/hr/payroll/runs/"+R+"/variables").with(jwt().jwt(b->b.subject(READER))))
      .andExpect(status().isOk()).andExpect(jsonPath("$[0].source_key").value("conf-210"))
      .andExpect(jsonPath("$[0].value_kind").value("amount"))
      .andExpect(jsonPath("$[0].amount").isEmpty());
    mvc.perform(get("/api/v1/hr/payroll/register?from=2026-12&to=2026-12").with(jwt().jwt(b->b.subject(READER))))
      .andExpect(status().isOk()).andExpect(jsonPath("$[0].matricule").value("CONF-210"))
      .andExpect(jsonPath("$[0].gross").isEmpty()).andExpect(jsonPath("$[0].net").isEmpty());
  }

  @Test void safeSqlRetainsMetadataAndNullsEveryMonetaryField() throws Exception {
    assertThat(sql(READER,"SELECT bool_and((r->>'gross_total') IS NULL AND (r->>'net_total') IS NULL AND (r->>'deductions_total') IS NULL AND (r->>'taxes_total') IS NULL AND (r->>'employer_charges_total') IS NULL AND (r->>'payroll_rules_snapshot') IS NULL)::text FROM jsonb_array_elements(public.list_payroll_runs()) r")).isEqualTo("true");
    assertThat(sql(READER,"SELECT bool_and((l->>'gross') IS NULL AND (l->>'net') IS NULL AND (l->>'deductions') IS NULL AND (l->>'taxes') IS NULL AND (l->>'employer_charges') IS NULL)::text FROM jsonb_array_elements(public.list_payroll_lines('"+R+"')) l")).isEqualTo("true");
    assertThat(sql(READER,"SELECT (v->>'source_key'='conf-210' AND (v->>'amount') IS NULL)::text FROM jsonb_array_elements(public.list_payroll_run_variables('"+R+"')) v")).isEqualTo("true");
    assertThat(sql(READER,"SELECT (r->>'matricule'='CONF-210' AND (r->>'gross') IS NULL AND (r->>'net') IS NULL)::text FROM jsonb_array_elements(public.list_payroll_register('2026-12','2026-12')) r")).isEqualTo("true");
  }

  @Test void rawSqlAndLegacyRegisterCannotBypassConfidentiality() throws Exception {
    for (String table : new String[]{"payroll_runs","payroll_lines","payroll_run_variables","payroll_component_lines",
        "hr_payroll_components","hr_employee_payroll_components","hr_payroll_component_history","employee_movements","employee_movement_audit"}) {
      assertThat(sql(READER,"SELECT count(*) FROM public."+table)).as(table).isEqualTo("0");
    }
    assertThat(sql(READER,"SELECT count(*) FROM public.payroll_register_view")).isEqualTo("0");
    denied("SELECT base_salary FROM public.employees");
    denied("SELECT before_values FROM public.employee_movements");
    denied("SELECT details FROM public.employee_movement_audit");
    denied("SELECT file_content FROM public.payroll_payment_batches");
    denied("SELECT amount FROM public.payroll_payment_lines");
  }

  @Test void reportsAndExportsRequireSensitivePermission() throws Exception {
    for (String q : new String[]{"SELECT public.payroll_employee_year_to_date('"+R+"','"+E+"')",
        "SELECT * FROM public.payroll_employee_payable_balances(NULL)","SELECT public.payroll_declaration('2026-12')",
        "SELECT * FROM public.compute_payroll_line('"+E+"')","SELECT * FROM public.compute_payroll_line_at('"+E+"',321987)",
        "SELECT public.generate_payroll_payment_file('"+B+"')"}) denied(q);
    for(String path : new String[]{"/api/v1/hr/payroll/declarations/2026-12","/api/v1/hr/payroll/payable-balances",
        "/api/v1/hr/payroll/runs/"+R+"/employees/"+E+"/year-to-date"}) {
      mvc.perform(get(path).with(jwt().jwt(b->b.subject(READER)))).andExpect(status().isForbidden());
    }
    mvc.perform(post("/api/v1/hr/payments/batches/"+B+"/file").with(jwt().jwt(b->b.subject(READER))))
      .andExpect(status().isForbidden());
  }

  @Test void paymentMetadataDoesNotContainAmountsBankDetailsOrFileFingerprint() throws Exception {
    String condition = "((b->>'total_amount') IS NULL AND (b->>'file_sha256') IS NULL AND (b->>'file_content') IS NULL AND (b->'lines'->0->>'amount') IS NULL AND (b->'lines'->0->>'bank_account') IS NULL AND b->>'batch_number'='CONF-210')::text";
    assertThat(sql(READER,"SELECT "+condition+" FROM jsonb_array_elements(public.list_payroll_payment_batches('"+R+"')) b")).isEqualTo("true");
    assertThat(sql(READER,"SELECT ((s->>'net_total') IS NULL AND (s->>'paid') IS NULL AND (s->>'in_progress') IS NULL AND s ? 'rejected_open')::text FROM (SELECT public.payroll_run_payment_status('"+R+"') s) t")).isEqualTo("true");
    mvc.perform(get("/api/v1/hr/payments/batches?runId="+R).with(jwt().jwt(b->b.subject(READER))))
      .andExpect(status().isOk()).andExpect(jsonPath("$[0].total_amount").isEmpty()).andExpect(jsonPath("$[0].lines[0].amount").isEmpty());
  }

  @Test void effectiveStateCannotLeakSalaryAndEmployeeDirectoryStillWorks() throws Exception {
    denied("SELECT public.hr_employee_state_at('"+E+"',CURRENT_DATE)");
    mvc.perform(get("/api/v1/hr/employees").with(jwt().jwt(b->b.subject(READER))))
      .andExpect(status().isOk()).andExpect(jsonPath("$[0].matricule").value("CONF-210"))
      .andExpect(jsonPath("$[0].base_salary").isEmpty());
  }

  @Test void sensitiveReaderRetainsExactAmountsAndTenantIsolation() throws Exception {
    assertThat(sql(SENSITIVE,"SELECT public.list_payroll_runs()->0->>'gross_total'")).isEqualTo("321987.00");
    assertThat(sql(SENSITIVE,"SELECT public.list_payroll_lines('"+R+"')->0->>'gross'")).isEqualTo("321987.00");
    assertThat(sql(SENSITIVE,"SELECT public.list_payroll_run_variables('"+R+"')->0->>'amount'")).isEqualTo("12345.00");
    mvc.perform(get("/api/v1/hr/payroll/runs").with(jwt().jwt(b->b.subject(SENSITIVE))))
      .andExpect(status().isOk()).andExpect(jsonPath("$[0].gross_total").value(321987));
    for(String q : new String[]{"SELECT jsonb_array_length(public.list_payroll_runs())","SELECT jsonb_array_length(public.list_payroll_lines('"+R+"'))",
        "SELECT jsonb_array_length(public.list_payroll_run_variables('"+R+"'))","SELECT jsonb_array_length(public.list_payroll_register('2026-12','2026-12'))"}) {
      assertThat(sql(PostgresFixture.BETA_USER,q)).isEqualTo("0");
    }
    assertThat(sql(PostgresFixture.BETA_USER,"SELECT public.list_payroll_payment_batches('"+R+"')::text")).isEqualTo("[]");
  }

  @Test void componentAndSettingsMetadataNeverExposeMonetaryDefaults() throws Exception {
    assertThat(sql(READER,"SELECT (code='conf210' AND amount IS NULL AND cap IS NULL AND formula IS NULL AND scale IS NULL)::text FROM public.list_hr_payroll_components(true)")).isEqualTo("true");
    assertThat(sql(READER,"SELECT (code='conf210' AND amount IS NULL AND amount_override IS NULL AND cap IS NULL)::text FROM public.list_hr_employee_payroll_components('"+E+"')")).isEqualTo("true");
    assertThat(sql(READER,"SELECT (s->>'currency_code'='XOF' AND (s->>'employee_contribution_cap') IS NULL AND (s->>'income_tax_bands') IS NULL)::text FROM (SELECT public.get_hr_payroll_settings() s) t")).isEqualTo("true");
    assertThat(new java.math.BigDecimal(sql(SENSITIVE,"SELECT public.get_hr_payroll_settings()->>'employee_contribution_cap'")))
      .isEqualByComparingTo("200000");
    mvc.perform(get("/api/v1/hr/payroll/settings").with(jwt().jwt(b->b.subject(READER))))
      .andExpect(status().isOk()).andExpect(jsonPath("$.currency_code").value("XOF"))
      .andExpect(jsonPath("$.employee_contribution_cap").isEmpty());
    mvc.perform(get("/api/v1/hr/payroll/components").with(jwt().jwt(b->b.subject(READER))))
      .andExpect(status().isOk()).andExpect(jsonPath("$[0].code").value("conf210")).andExpect(jsonPath("$[0].amount").isEmpty());
  }

  @Test void customPaymentPermissionDoesNotReplaceSensitiveReadPermission() throws Exception {
    assertThat(sql(PAYMENT_ONLY,"SELECT public.has_hr_perm(auth.uid(),'payroll_payment') AND NOT public.has_hr_perm(auth.uid(),'view_sensitive')")).isEqualTo("t");
    assertThat(sql(PAYMENT_ONLY,"SELECT ((b->>'total_amount') IS NULL AND (b->'lines'->0->>'amount') IS NULL AND (b->'lines'->0->>'bank_account') IS NULL)::text FROM jsonb_array_elements(public.list_payroll_payment_batches('"+R+"')) b")).isEqualTo("true");
    assertThatThrownBy(() -> sql(PAYMENT_ONLY,"SELECT public.generate_payroll_payment_file('"+B+"')"))
      .isInstanceOf(SQLException.class).satisfies(e->assertThat(((SQLException)e).getSQLState()).isEqualTo("42501"));
    mvc.perform(post("/api/v1/hr/payments/batches/"+B+"/file").with(jwt().jwt(b->b.subject(PAYMENT_ONLY))))
      .andExpect(status().isForbidden());
    mvc.perform(get("/api/v1/hr/payroll/runs/"+R+"/audit").with(jwt().jwt(b->b.subject(PAYMENT_ONLY))))
      .andExpect(status().isForbidden());
  }

  @Test void internalFunctionsRemainOwnerOnlyAndPublicModuleGuardRemainsPresent() throws Exception {
    denied("SELECT qerp_module_internal.payroll_employee_year_to_date('"+R+"','"+E+"')");
    assertThat(PostgresFixture.countAsAdmin(DB,"SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='qerp_module_internal' AND p.proname LIKE '%payroll%' AND has_function_privilege('authenticated',p.oid,'EXECUTE')")).isZero();
    assertThat(PostgresFixture.textAsAdmin(DB,"SELECT pg_get_functiondef('public.payroll_employee_year_to_date(uuid,uuid)'::regprocedure)")).contains("require_company_module('HR')");
  }
}
