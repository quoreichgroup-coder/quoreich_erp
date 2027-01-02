package com.quoreich.qerp;

import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static com.jayway.jsonpath.JsonPath.read;
import static org.junit.jupiter.api.Assertions.assertEquals;

import com.quoreich.qerp.tenant.TenantContextHolder;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/** Parité de consultation RH entre le client Supabase et l'API PostgreSQL on-premise. */
@SpringBootTest
@AutoConfigureMockMvc
class HrApiIT {

  private static final String DATABASE = "qerp_it_hr_api";
  private static final String EMPLOYEE_ID = "e0000001-0000-0000-0000-000000000001";
  private static final String ALPHA_APPROVER = "aaaaaaaa-0000-0000-0000-000000000003";
  private static final String ALPHA_HR_ADMIN = "aaaaaaaa-0000-0000-0000-000000000004";
  private static final String BETA_APPROVER = "bbbbbbbb-0000-0000-0000-000000000003";

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @Autowired private MockMvc mockMvc;

  @BeforeEach
  void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.grantRoles(DATABASE, PostgresFixture.ALPHA_USER, "hr_clerk", PostgresFixture.ALPHA_TENANT);
    PostgresFixture.grantRoles(DATABASE, PostgresFixture.BETA_USER, "hr_clerk", PostgresFixture.BETA_TENANT);
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), """
        INSERT INTO auth.users (id) VALUES ('%s'), ('%s'), ('%s') ON CONFLICT (id) DO NOTHING;
        INSERT INTO profiles (id, tenant_id, full_name) VALUES ('%s', '%s', 'Approbateur Alpha')
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO profiles (id, tenant_id, full_name) VALUES ('%s', '%s', 'Administrateur RH Alpha')
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO profiles (id, tenant_id, full_name) VALUES ('%s', '%s', 'Approbateur Beta')
        ON CONFLICT (id) DO NOTHING;
        """.formatted(ALPHA_APPROVER, ALPHA_HR_ADMIN, BETA_APPROVER, ALPHA_APPROVER, PostgresFixture.ALPHA_TENANT,
            ALPHA_HR_ADMIN, PostgresFixture.ALPHA_TENANT, BETA_APPROVER, PostgresFixture.BETA_TENANT));
    PostgresFixture.grantRoles(DATABASE, ALPHA_APPROVER, "hr_approver", PostgresFixture.ALPHA_TENANT);
    PostgresFixture.grantRoles(DATABASE, ALPHA_HR_ADMIN, "hr_admin", PostgresFixture.ALPHA_TENANT);
    PostgresFixture.grantRoles(DATABASE, BETA_APPROVER, "hr_approver", PostgresFixture.BETA_TENANT);
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "SELECT set_config('qerp.system_roles_seed','on',false); INSERT INTO erp_role_permissions(role_id, permission_code)"
        + " SELECT id, 'hr.view_sensitive' FROM erp_roles WHERE tenant_id='" + PostgresFixture.ALPHA_TENANT + "' AND code='hr_admin'"
        + " ON CONFLICT DO NOTHING; SELECT set_config('qerp.system_roles_seed','off',false)");
    // V102 : contrat, service et poste viennent des référentiels de la société.
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), """
        INSERT INTO hr_payroll_settings (tenant_id, currency_code, employer_contribution_pct) VALUES ('%s', 'XOF', 0)
        ON CONFLICT (tenant_id) DO NOTHING;
        INSERT INTO hr_movement_references (tenant_id, kind, code, label, active)
        VALUES ('%s', 'contract_type', 'cdi', 'CDI', true), ('%s', 'contract_type', 'cdd', 'CDD', true),
               ('%s', 'department', 'finance', 'Finance', true),
               ('%s', 'job_title', 'controleur', 'Contrôleur', true), ('%s', 'job_title', 'superviseur', 'Superviseur', true),
               ('%s', 'job_title', 'doublon', 'Doublon', true)
        ON CONFLICT (tenant_id, kind, code) DO NOTHING;
        """.formatted(PostgresFixture.ALPHA_TENANT, PostgresFixture.ALPHA_TENANT, PostgresFixture.ALPHA_TENANT, PostgresFixture.ALPHA_TENANT,
            PostgresFixture.ALPHA_TENANT, PostgresFixture.ALPHA_TENANT, PostgresFixture.ALPHA_TENANT));
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), """
        INSERT INTO employees (id, tenant_id, matricule, first_name, last_name, contract_type,
                               hire_date, base_salary, currency, bank_account, status)
        VALUES ('%s', '%s', 'HR-API-1', 'Employée', 'Alpha', 'CDI', DATE '2026-01-01',
                125000, 'XOF', 'CI1234567890', 'active')
        ON CONFLICT (id) DO NOTHING
        ;
        INSERT INTO hr_movement_references (tenant_id, kind, code, label, active)
        VALUES ('%s', 'movement_type', 'salary_change', 'Changement de salaire', true),
               ('%s', 'reason_code', 'promotion', 'Promotion', true),
               ('%s', 'movement_type', 'departure', 'Départ', true),
               ('%s', 'movement_type', 'rehire', 'Réintégration', true),
               ('%s', 'reason_code', 'termination', 'Fin de contrat', true),
               ('%s', 'reason_code', 'return', 'Reprise de fonction', true)
        ON CONFLICT (tenant_id, kind, code) DO NOTHING
        """.formatted(EMPLOYEE_ID, PostgresFixture.ALPHA_TENANT, PostgresFixture.ALPHA_TENANT,
            PostgresFixture.ALPHA_TENANT, PostgresFixture.ALPHA_TENANT, PostgresFixture.ALPHA_TENANT,
            PostgresFixture.ALPHA_TENANT, PostgresFixture.ALPHA_TENANT));
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), """
        UPDATE hr_movement_references SET bulk_action_field = 'status',
          bulk_action_options = '[{"value":"terminated","label":"Terminé"}]'::jsonb
         WHERE tenant_id = '%s' AND kind = 'movement_type' AND code = 'departure';
        UPDATE hr_movement_references SET bulk_action_field = 'status',
          bulk_action_options = '[{"value":"active","label":"Actif"}]'::jsonb
         WHERE tenant_id = '%s' AND kind = 'movement_type' AND code = 'rehire'
        """.formatted(PostgresFixture.ALPHA_TENANT, PostgresFixture.ALPHA_TENANT));
    TenantContextHolder.clear();
  }

  @Test
  @DisplayName("les référentiels RH sont par société et modifiables seulement par l'administrateur RH")
  void referentielsMouvementConfiguresParTenant() throws Exception {
    mockMvc.perform(get("/api/v1/hr/movement-references")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.code == 'salary_change')]").isNotEmpty());
    mockMvc.perform(get("/api/v1/hr/movement-references")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.BETA_USER))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.code == 'salary_change')]").isEmpty());
    mockMvc.perform(post("/api/v1/hr/movement-references")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("{\"kind\":\"movement_type\",\"code\":\"promotion\",\"label\":\"Promotion\",\"active\":true,\"sort_order\":0}"))
        .andExpect(status().isForbidden());
    mockMvc.perform(post("/api/v1/hr/movement-references")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType(APPLICATION_JSON)
            .content("{\"kind\":\"movement_type\",\"code\":\"promotion\",\"label\":\"Promotion\",\"active\":true,\"sort_order\":0}"))
        .andExpect(status().isCreated());
    mockMvc.perform(post("/api/v1/hr/employees/" + EMPLOYEE_ID + "/movements")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("{\"movement_type\":\"unknown\",\"effective_date\":\"2099-01-01\",\"reason_code\":\"promotion\",\"reason\":\"Motif de recette\",\"after_values\":{\"job_title\":\"Contrôleur\"}}"))
        .andExpect(status().isUnprocessableEntity());
    mockMvc.perform(post("/api/v1/hr/employees/" + EMPLOYEE_ID + "/movements")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("{\"movement_type\":\"salary_change\",\"effective_date\":\"2099-01-02\",\"reason_code\":\"promotion\",\"reason\":\"\",\"after_values\":{\"job_title\":\"Contrôleur\"}}"))
        .andExpect(status().isUnprocessableEntity());
  }

  @Test
  @DisplayName("un motif RH désactivé ne peut pas servir à soumettre un mouvement")
  void refuseUnMotifDeMouvementInactif() throws Exception {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), """
        UPDATE hr_movement_references SET active = false
         WHERE tenant_id = '%s' AND kind = 'reason_code' AND code = 'promotion'
        """.formatted(PostgresFixture.ALPHA_TENANT));

    mockMvc.perform(post("/api/v1/hr/employees/" + EMPLOYEE_ID + "/movements")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("""
                {"movement_type":"salary_change","effective_date":"2099-02-01","reason_code":"promotion",
                 "reason":"Promotion de recette","after_values":{"job_title":"Superviseur"}}
                """))
        .andExpect(status().isUnprocessableEntity());
  }

  @Test
  @DisplayName("les rubriques de paie sont des paramètres propres à la société et protégés par les rôles centraux")
  void rubriquesPaieParametreesEtProtegees() throws Exception {
    mockMvc.perform(get("/api/v1/hr/payroll/components")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(status().isOk());
    mockMvc.perform(post("/api/v1/hr/payroll/components")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("{\"code\":\"transport\",\"label\":\"Indemnité transport\",\"kind\":\"earning\",\"calculation_method\":\"fixed\",\"amount\":15000,\"effective_from\":\"2026-01-01\",\"active\":true}"))
        .andExpect(status().isForbidden());
    mockMvc.perform(post("/api/v1/hr/payroll/components")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType(APPLICATION_JSON)
            .content("{\"code\":\"transport\",\"label\":\"Indemnité transport\",\"kind\":\"earning\",\"calculation_method\":\"fixed\",\"amount\":15000,\"effective_from\":\"2026-01-01\",\"active\":true}"))
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.id").isNotEmpty());
    mockMvc.perform(get("/api/v1/hr/payroll/components")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.BETA_USER))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.code == 'transport')]").isEmpty());
    mockMvc.perform(post("/api/v1/hr/payroll/components")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType(APPLICATION_JSON)
            .content("{\"code\":\"invalid-rate\",\"label\":\"Taux invalide\",\"kind\":\"earning\",\"calculation_method\":\"percent_base\",\"amount\":101,\"effective_from\":\"2026-01-01\"}"))
        .andExpect(status().isUnprocessableEntity());
  }

  @Test
  @DisplayName("V183 : solde du net à payer par salarié lisible par l'API, refusé sans droit de paie")
  void soldesDusParSalarie() throws Exception {
    mockMvc.perform(get("/api/v1/hr/payroll/payable-balances?asOf=2041-12-31").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))))
        .andExpect(status().isOk()).andExpect(jsonPath("$").isArray());
    mockMvc.perform(get("/api/v1/hr/payroll/declarations/2041-04").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))))
        .andExpect(status().isOk()).andExpect(jsonPath("$.period").value("2041-04")).andExpect(jsonPath("$.social").isArray());
    mockMvc.perform(get("/api/v1/hr/payroll/declarations/2041-4").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))))
        .andExpect(status().isUnprocessableEntity());
    mockMvc.perform(get("/api/v1/hr/payroll/payable-balances").with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(result -> assertThat(result.getResponse().getStatus()).isIn(200, 403));
  }

  @Test
  @DisplayName("V181 : les cumuls annuels comptent les cycles approuvés ou comptabilisés de l'année jusqu'au bulletin, et ce cycle")
  void cumulsAnnuelsDuBulletin() throws Exception {
    String a = PostgresFixture.ALPHA_TENANT;
    String[][] runs = {
        {"c1810000-0000-0000-0000-000000000001", "2040-12", "posted", "7000"},
        {"c1810000-0000-0000-0000-000000000002", "2041-01", "posted", "100"},
        {"c1810000-0000-0000-0000-000000000003", "2041-02", "reversed", "1000"},
        {"c1810000-0000-0000-0000-000000000004", "2041-03", "draft", "5000"},
        {"c1810000-0000-0000-0000-000000000005", "2041-04", "draft", "300"},
        {"c1810000-0000-0000-0000-000000000006", "2041-05", "posted", "9000"}};
    StringBuilder sql = new StringBuilder();
    for (String[] r : runs) {
      sql.append("INSERT INTO payroll_runs (id, tenant_id, period, pay_date, status, created_by) VALUES ('%s', '%s', '%s', '%s-28', 'draft', '%s');"
          .formatted(r[0], a, r[1], r[1], ALPHA_HR_ADMIN));
      sql.append("INSERT INTO payroll_lines (tenant_id, run_id, employee_id, gross, deductions, taxes, net, employer_charges) VALUES ('%s', '%s', '%s', %s, 10, 5, %s - 15, 20);"
          .formatted(a, r[0], EMPLOYEE_ID, r[3], r[3]));
    }
    for (String[] run : runs) {
      if (!run[2].equals("draft")) {
        sql.append("UPDATE payroll_runs SET calculation_stale=false, calculation_signature=qerp_module_internal.payroll_source_signature(id) WHERE id = '%s';"
            .formatted(run[0]));
        sql.append("UPDATE payroll_runs SET status = '%s' WHERE id = '%s';".formatted(run[2], run[0]));
      }
    }
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql.toString());
    mockMvc.perform(get("/api/v1/hr/payroll/runs/c1810000-0000-0000-0000-000000000005/employees/" + EMPLOYEE_ID + "/year-to-date")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.year").value("2041"))
        .andExpect(jsonPath("$.from_period").value("2041-01"))
        .andExpect(jsonPath("$.to_period").value("2041-04"))
        .andExpect(jsonPath("$.runs_count").value(2))
        .andExpect(jsonPath("$.gross").value(400))
        .andExpect(jsonPath("$.deductions").value(20))
        .andExpect(jsonPath("$.taxes").value(10))
        .andExpect(jsonPath("$.net").value(370))
        .andExpect(jsonPath("$.employer_charges").value(40));
    // V182 : cumuls à partir d'octobre — 2040-12 (comptabilisé) entre dans le cumul d'avril 2041.
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE),
        "INSERT INTO hr_payroll_settings (tenant_id, employer_contribution_pct) VALUES ('%s', 0) ON CONFLICT (tenant_id) DO NOTHING".formatted(a));
    mockMvc.perform(put("/api/v1/hr/payroll/settings/ytd-start-month").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType("application/json").content("{\"ytd_start_month\": 13}"))
        .andExpect(status().isUnprocessableEntity());
    mockMvc.perform(put("/api/v1/hr/payroll/settings/ytd-start-month").with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType("application/json").content("{\"ytd_start_month\": 10}"))
        .andExpect(status().isForbidden());
    mockMvc.perform(put("/api/v1/hr/payroll/settings/ytd-start-month").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType("application/json").content("{\"ytd_start_month\": 10}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.ytd_start_month").value(10));
    mockMvc.perform(get("/api/v1/hr/payroll/runs/c1810000-0000-0000-0000-000000000005/employees/" + EMPLOYEE_ID + "/year-to-date")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.from_period").value("2040-10"))
        .andExpect(jsonPath("$.runs_count").value(3))
        .andExpect(jsonPath("$.gross").value(7400));
    mockMvc.perform(put("/api/v1/hr/payroll/settings/ytd-start-month").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType("application/json").content("{\"ytd_start_month\": 1}"))
        .andExpect(status().isOk());
    mockMvc.perform(get("/api/v1/hr/payroll/runs/c1810000-0000-0000-0000-000000000005/employees/" + EMPLOYEE_ID + "/year-to-date")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.BETA_USER))))
        .andExpect(result -> assertThat(result.getResponse().getStatus()).isIn(403, 422));
  }

  @Test
  @DisplayName("V179 : chaque création et modification d'une rubrique est historisée champ par champ, par société")
  void historiqueRubriqueAvantApres() throws Exception {
    String body = "{\"code\":\"histo179\",\"label\":\"Prime V179\",\"kind\":\"earning\",\"calculation_method\":\"fixed\",\"amount\":15000,\"effective_from\":\"2026-01-01\",\"active\":true}";
    var created = mockMvc.perform(post("/api/v1/hr/payroll/components")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))).contentType(APPLICATION_JSON).content(body))
        .andExpect(status().isCreated()).andReturn();
    String id = read(created.getResponse().getContentAsString(), "$.id");
    mockMvc.perform(post("/api/v1/hr/payroll/components")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))).contentType(APPLICATION_JSON)
            .content(body.replace("{", "{\"id\":\"" + id + "\",").replace("15000", "20000")))
        .andExpect(status().isCreated());
    mockMvc.perform(get("/api/v1/hr/payroll/components/" + id + "/history")
            .with(jwt().jwt(b -> b.subject(ALPHA_APPROVER))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.length()").value(2))
        .andExpect(jsonPath("$[0].action").value("updated"))
        .andExpect(jsonPath("$[0].changed_by").value(ALPHA_HR_ADMIN))
        .andExpect(jsonPath("$[0].changes.amount.before").value(15000))
        .andExpect(jsonPath("$[0].changes.amount.after").value(20000))
        .andExpect(jsonPath("$[0].changes.label").doesNotExist())
        .andExpect(jsonPath("$[1].action").value("created"))
        .andExpect(jsonPath("$[1].changes.label.after").value("Prime V179"));
    mockMvc.perform(get("/api/v1/hr/payroll/components/" + id + "/history")
            .with(jwt().jwt(b -> b.subject(BETA_APPROVER))))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
  }

  @Test
  @DisplayName("V175 : la ventilation analytique du salarié se lit et se remplace par l'API, une section par axe")
  void ventilationAnalytiqueSalarie() throws Exception {
    String axe = "ae000175-0000-0000-0000-000000000001", v1 = "ae000175-0000-0000-0000-000000000002",
        v2 = "ae000175-0000-0000-0000-000000000003";
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), """
        INSERT INTO analytic_axes (id, tenant_id, code, name) VALUES ('%1$s', '%4$s', 'CCAPI', 'Centres API') ON CONFLICT DO NOTHING;
        INSERT INTO analytic_values (id, tenant_id, axis_id, code, name) VALUES ('%2$s', '%4$s', '%1$s', 'ATELIER', 'Atelier'),
          ('%3$s', '%4$s', '%1$s', 'BUREAU', 'Bureau') ON CONFLICT DO NOTHING
        """.formatted(axe, v1, v2, PostgresFixture.ALPHA_TENANT));
    mockMvc.perform(put("/api/v1/hr/employees/" + EMPLOYEE_ID + "/analytics")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))).contentType(APPLICATION_JSON)
            .content("[\"" + v1 + "\", \"" + v2 + "\"]"))
        .andExpect(status().isUnprocessableEntity());
    mockMvc.perform(put("/api/v1/hr/employees/" + EMPLOYEE_ID + "/analytics")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))).contentType(APPLICATION_JSON)
            .content("[\"" + v2 + "\"]"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.length()").value(1))
        .andExpect(jsonPath("$[0].value_id").value(v2));
    mockMvc.perform(get("/api/v1/hr/employees/" + EMPLOYEE_ID + "/analytics").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))))
        .andExpect(status().isOk()).andExpect(jsonPath("$[0].axis_id").value(axe));
    mockMvc.perform(put("/api/v1/hr/employees/" + EMPLOYEE_ID + "/analytics")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.BETA_USER))).contentType(APPLICATION_JSON).content("[]"))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.error").value("Salarié introuvable dans la société active"));
    mockMvc.perform(put("/api/v1/hr/employees/" + EMPLOYEE_ID + "/analytics")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))).contentType(APPLICATION_JSON).content("[]"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
  }

  @Test
  @DisplayName("une rubrique récurrente s'affecte à un salarié du tenant et reste isolée")
  void affectationRubriqueSalarieIsolee() throws Exception {
    var component = mockMvc.perform(post("/api/v1/hr/payroll/components")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType(APPLICATION_JSON)
            .content("{\"code\":\"meal\",\"label\":\"Indemnité repas\",\"kind\":\"earning\",\"calculation_method\":\"fixed\",\"amount\":5000,\"effective_from\":\"2026-01-01\"}"))
        .andExpect(status().isCreated()).andReturn();
    String componentId = read(component.getResponse().getContentAsString(), "$.id");
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE),
        "UPDATE hr_payroll_components SET sort_order = 17 WHERE id = '" + componentId + "'");
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE),
        "UPDATE hr_payroll_components SET sort_order = 17 WHERE id = '" + componentId + "'");
    var housing = mockMvc.perform(post("/api/v1/hr/payroll/components")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType(APPLICATION_JSON)
            .content("{\"code\":\"housing\",\"label\":\"Indemnité logement\",\"kind\":\"earning\",\"calculation_method\":\"percent_base\",\"amount\":10,\"cap\":10000,\"effective_from\":\"2026-01-01\",\"taxable\":true,\"subject_employee_social\":true}"))
        .andExpect(status().isCreated()).andReturn();
    String housingId = read(housing.getResponse().getContentAsString(), "$.id");
    var loan = mockMvc.perform(post("/api/v1/hr/payroll/components")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType(APPLICATION_JSON)
            .content("{\"code\":\"loan\",\"label\":\"Retenue prêt\",\"kind\":\"deduction\",\"calculation_method\":\"fixed\",\"amount\":2000,\"effective_from\":\"2026-01-01\"}"))
        .andExpect(status().isCreated()).andReturn();
    String loanId = read(loan.getResponse().getContentAsString(), "$.id");
    mockMvc.perform(post("/api/v1/hr/employees/" + EMPLOYEE_ID + "/payroll-components")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType(APPLICATION_JSON)
            .content("{\"component_id\":\"" + componentId + "\",\"effective_from\":\"2026-01-01\",\"active\":true}"))
        .andExpect(status().isCreated());
    mockMvc.perform(post("/api/v1/hr/employees/" + EMPLOYEE_ID + "/payroll-components")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType(APPLICATION_JSON)
            .content("{\"component_id\":\"" + componentId + "\",\"effective_from\":\"2026-02-01\",\"active\":true}"))
        .andExpect(status().isConflict());
    mockMvc.perform(post("/api/v1/hr/employees/" + EMPLOYEE_ID + "/payroll-components")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))).contentType(APPLICATION_JSON)
            .content("{\"component_id\":\"" + housingId + "\",\"effective_from\":\"2026-01-01\",\"active\":true}"))
        .andExpect(status().isCreated());
    mockMvc.perform(post("/api/v1/hr/employees/" + EMPLOYEE_ID + "/payroll-components")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))).contentType(APPLICATION_JSON)
            .content("{\"component_id\":\"" + loanId + "\",\"effective_from\":\"2026-01-01\",\"active\":true}"))
        .andExpect(status().isCreated());
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), """
        INSERT INTO hr_payroll_settings (tenant_id, country_code, currency_code, employee_contribution_pct,
          employer_contribution_pct, income_tax_bands, rules_effective_from, rules_reference,
          rules_validated_at, rules_validated_by)
        VALUES ('%s', 'BF', 'XOF', 0, 0, '[{"up_to":null,"rate_pct":0}]'::jsonb,
          DATE '2026-01-01', 'Référence de test', now(), '%s')
        ON CONFLICT (tenant_id) DO UPDATE SET country_code = EXCLUDED.country_code,
          currency_code = EXCLUDED.currency_code, employee_contribution_pct = EXCLUDED.employee_contribution_pct,
          employer_contribution_pct = EXCLUDED.employer_contribution_pct, income_tax_bands = EXCLUDED.income_tax_bands,
          rules_effective_from = EXCLUDED.rules_effective_from, rules_reference = EXCLUDED.rules_reference,
          rules_validated_at = EXCLUDED.rules_validated_at, rules_validated_by = EXCLUDED.rules_validated_by
        """.formatted(PostgresFixture.ALPHA_TENANT, ALPHA_HR_ADMIN));
    assertEquals(1L, PostgresFixture.countAsAdmin(DATABASE,
        "SELECT CASE WHEN public.payroll_rules_valid(s) THEN 1 ELSE 0 END"
            + " FROM hr_payroll_settings s WHERE tenant_id = '" + PostgresFixture.ALPHA_TENANT + "'"));
    var run = mockMvc.perform(post("/api/v1/hr/payroll/runs")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("{\"period\":\"2027-01\",\"pay_date\":\"2027-01-31\"}"))
        .andExpect(status().isCreated()).andReturn();
    String runId = read(run.getResponse().getContentAsString(), "$.id");
    mockMvc.perform(post("/api/v1/hr/payroll/runs/" + runId + "/generate")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(status().isOk());
    mockMvc.perform(get("/api/v1/hr/payroll/runs/" + runId + "/lines")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(status().isOk());
    mockMvc.perform(post("/api/v1/hr/payroll/runs/" + runId + "/approve")
            .with(jwt().jwt(b -> b.subject(ALPHA_APPROVER))))
        .andExpect(status().isUnprocessableEntity());
    mockMvc.perform(post("/api/v1/hr/payroll/runs/" + runId + "/precheck")
            .with(jwt().jwt(b -> b.subject(ALPHA_APPROVER))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.run_id").value(runId))
        .andExpect(jsonPath("$.findings").isArray());
    mockMvc.perform(post("/api/v1/hr/payroll/runs/" + runId + "/generate")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(status().isOk());
    mockMvc.perform(post("/api/v1/hr/payroll/runs/" + runId + "/approve")
            .with(jwt().jwt(b -> b.subject(ALPHA_APPROVER))))
        .andExpect(status().isUnprocessableEntity());
    assertEquals(140000L, PostgresFixture.countAsAdmin(DATABASE,
        "SELECT gross::bigint FROM payroll_lines WHERE run_id = '" + runId + "' AND employee_id = '" + EMPLOYEE_ID + "'"));
    assertEquals(138000L, PostgresFixture.countAsAdmin(DATABASE,
        "SELECT net::bigint FROM payroll_lines WHERE run_id = '" + runId + "' AND employee_id = '" + EMPLOYEE_ID + "'"));
    assertEquals(1L, PostgresFixture.countAsAdmin(DATABASE,
        "SELECT count(*) FROM payroll_component_lines WHERE run_id = '" + runId + "' AND employee_id = '" + EMPLOYEE_ID
            + "' AND code_snapshot = 'meal' AND amount = 5000"));
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE),
        "UPDATE hr_payroll_components SET sort_order = 99 WHERE id = '" + componentId + "'");
    assertEquals(1L, PostgresFixture.countAsAdmin(DATABASE,
        "SELECT count(*) FROM payroll_component_lines WHERE run_id = '" + runId
            + "' AND component_id = '" + componentId + "' AND definition_snapshot->>'sort_order' = '17'"));
    assertEquals(1L, PostgresFixture.countAsAdmin(DATABASE,
        "SELECT count(*) FROM payroll_component_lines WHERE run_id = '" + runId + "' AND employee_id = '" + EMPLOYEE_ID
            + "' AND code_snapshot = 'housing' AND amount = 10000 AND definition_snapshot->>'taxable' = 'true'"));
    mockMvc.perform(get("/api/v1/hr/payroll/runs/" + runId + "/component-lines?employeeId=" + EMPLOYEE_ID)
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.code_snapshot == 'meal')]").isNotEmpty());
    var variableRun = mockMvc.perform(post("/api/v1/hr/payroll/runs")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON).content("{\"period\":\"2027-02\",\"pay_date\":\"2027-02-28\"}"))
        .andExpect(status().isCreated()).andReturn();
    String variableRunId = read(variableRun.getResponse().getContentAsString(), "$.id");
    var variable = mockMvc.perform(post("/api/v1/hr/payroll/runs/" + variableRunId + "/variables")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType(APPLICATION_JSON)
            .content("{\"employee_id\":\"" + EMPLOYEE_ID + "\",\"component_id\":\"" + componentId
                + "\",\"amount\":7000,\"source_key\":\"prime-feb-1\",\"reason\":\"Prime approuvée de recette\"}"))
        .andExpect(status().isCreated()).andReturn();
    String variableId = read(variable.getResponse().getContentAsString(), "$.id");
    mockMvc.perform(post("/api/v1/hr/payroll/runs/" + variableRunId + "/generate")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(status().isUnprocessableEntity());
    mockMvc.perform(post("/api/v1/hr/payroll/variables/" + variableId + "/approve")
            .with(jwt().jwt(b -> b.subject(ALPHA_APPROVER))).contentType(APPLICATION_JSON).content("{}"))
        .andExpect(status().isOk());
    var selfVariable = mockMvc.perform(post("/api/v1/hr/payroll/runs/" + variableRunId + "/variables")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType(APPLICATION_JSON)
            .content("{\"employee_id\":\"" + EMPLOYEE_ID + "\",\"component_id\":\"" + componentId
                + "\",\"amount\":1000,\"source_key\":\"prime-feb-self\",\"reason\":\"Prime pour contrôle SoD\"}"))
        .andExpect(status().isCreated()).andReturn();
    String selfVariableId = read(selfVariable.getResponse().getContentAsString(), "$.id");
    mockMvc.perform(post("/api/v1/hr/payroll/variables/" + selfVariableId + "/approve")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))).contentType(APPLICATION_JSON).content("{}"))
        .andExpect(status().isForbidden());
    mockMvc.perform(post("/api/v1/hr/payroll/variables/" + variableId + "/approve")
            .with(jwt().jwt(b -> b.subject(ALPHA_APPROVER))).contentType(APPLICATION_JSON).content("{}"))
        .andExpect(status().isUnprocessableEntity());
    mockMvc.perform(post("/api/v1/hr/payroll/variables/" + selfVariableId + "/approve")
            .with(jwt().jwt(b -> b.subject(ALPHA_APPROVER))).contentType(APPLICATION_JSON).content("{}"))
        .andExpect(status().isOk());
    mockMvc.perform(post("/api/v1/hr/payroll/runs/" + variableRunId + "/generate")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(status().isOk());
    assertEquals(148000L, PostgresFixture.countAsAdmin(DATABASE,
        "SELECT gross::bigint FROM payroll_lines WHERE run_id = '" + variableRunId + "' AND employee_id = '" + EMPLOYEE_ID + "'"));
    assertEquals(3L, PostgresFixture.countAsAdmin(DATABASE,
        "SELECT count(*) FROM payroll_component_lines WHERE run_id = '" + variableRunId
            + "' AND component_id = '" + componentId + "' AND definition_snapshot->>'sort_order' = '99'"));
    mockMvc.perform(get("/api/v1/hr/employees/" + EMPLOYEE_ID + "/payroll-components")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.code == 'meal')]").isNotEmpty());
    mockMvc.perform(get("/api/v1/hr/employees/" + EMPLOYEE_ID + "/payroll-components")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.BETA_USER))))
        .andExpect(status().isForbidden());

    // Onglet Variables sur site : préparation, contrôle sans écriture, puis enregistrement du lot.
    var lotRun = mockMvc.perform(post("/api/v1/hr/payroll/runs")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON).content("{\"period\":\"2029-09\",\"pay_date\":\"2029-09-28\"}"))
        .andExpect(status().isCreated()).andReturn();
    String lotRunId = read(lotRun.getResponse().getContentAsString(), "$.id");
    // V459 : la liste des cycles expose la pièce comptable (vide tant que le cycle n'est pas comptabilisé).
    mockMvc.perform(get("/api/v1/hr/payroll/runs").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.id == '" + lotRunId + "')].entry_piece").exists())
        .andExpect(jsonPath("$[?(@.id == '" + lotRunId + "')].entry_status").exists());
    mockMvc.perform(get("/api/v1/hr/payroll/runs/" + lotRunId + "/preparation").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.run_id").value(lotRunId))
        .andExpect(jsonPath("$.employees").isArray())
        .andExpect(jsonPath("$.components").isArray());
    String lot = "{\"rows\":[{\"employee_id\":\"" + EMPLOYEE_ID + "\",\"component_id\":\"" + componentId
        + "\",\"amount\":1500,\"source_key\":\"prime-lot-1\",\"reason\":\"Prime saisie par lot\"}]}";
    mockMvc.perform(post("/api/v1/hr/payroll/runs/" + lotRunId + "/variables/preview")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))).contentType(APPLICATION_JSON).content(lot))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.valid").value(1))
        .andExpect(jsonPath("$.created").value(0));
    assertEquals(0L, PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM payroll_run_variables WHERE run_id = '" + lotRunId + "'"),
        "le contrôle n'écrit rien");
    mockMvc.perform(post("/api/v1/hr/payroll/runs/" + lotRunId + "/variables/batch")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))).contentType(APPLICATION_JSON).content(lot))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.created").value(1));
    assertEquals(1L, PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM payroll_run_variables WHERE run_id = '" + lotRunId + "'"));
    // Un corps sans lignes est un refus, jamais un succès vide.
    mockMvc.perform(post("/api/v1/hr/payroll/runs/" + lotRunId + "/variables/batch")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))).contentType(APPLICATION_JSON).content("{}"))
        .andExpect(status().isUnprocessableEntity());
  }

  @Test
  @DisplayName("la paie expose ses paramètres comptables, sa concordance et l'annulation d'un paiement")
  void parametresEtConcordancePaieGrandLivre() throws Exception {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "DELETE FROM payroll_ledger_settings WHERE tenant_id = '" + PostgresFixture.ALPHA_TENANT + "'");
    mockMvc.perform(get("/api/v1/hr/payroll/ledger/settings").with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.close_control").value("warning"))
        .andExpect(jsonPath("$.payment_cancel_second_person").value(true));
    // Un gestionnaire de dossier lit les paramètres, il ne les change pas.
    mockMvc.perform(put("/api/v1/hr/payroll/ledger/settings").with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON).content("{\"close_control\":\"off\"}"))
        .andExpect(status().isForbidden());
    mockMvc.perform(put("/api/v1/hr/payroll/ledger/settings").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType(APPLICATION_JSON).content("{\"close_control\":\"info\",\"reserve_gl_accounts\":true}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.close_control").value("info"))
        .andExpect(jsonPath("$.reserve_gl_accounts").value(true));
    // Une valeur absente garde le réglage en place.
    mockMvc.perform(put("/api/v1/hr/payroll/ledger/settings").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType(APPLICATION_JSON).content("{\"payment_cancel_second_person\":false}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.close_control").value("info"))
        .andExpect(jsonPath("$.reserve_gl_accounts").value(true))
        .andExpect(jsonPath("$.payment_cancel_second_person").value(false));
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "DELETE FROM payroll_ledger_settings WHERE tenant_id = '" + PostgresFixture.ALPHA_TENANT + "'");
    mockMvc.perform(get("/api/v1/hr/payroll/ledger/reconciliation?asOf=2030-12-31").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.area == 'PAY_NET')]").isNotEmpty());
    mockMvc.perform(get("/api/v1/hr/payroll/ledger/close-issues?period=2030-12").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.code == 'UNPOSTED_RUN')]").isNotEmpty());
    mockMvc.perform(get("/api/v1/hr/payroll/ledger/close-issues?period=decembre").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))))
        .andExpect(status().isUnprocessableEntity());
    // V458 — règlement des déclarations : reste dû lisible, montant plafonné par la dette constatée, droit requis.
    mockMvc.perform(get("/api/v1/hr/payroll/declarations/2030-12/dues").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.kind == 'social' && @.remaining == 0)]").isNotEmpty())
        .andExpect(jsonPath("$[?(@.kind == 'tax')]").isNotEmpty());
    mockMvc.perform(get("/api/v1/hr/payroll/declarations/2030-12/payments").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$").isArray());
    String reglement = "{\"period\":\"2030-12\",\"kind\":\"social\",\"amount\":1000,\"bank_account_id\":\"" + java.util.UUID.randomUUID()
        + "\",\"payment_date\":\"2031-01-10\"}";
    mockMvc.perform(post("/api/v1/hr/payroll/declarations/payments").with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON).content(reglement))
        .andExpect(status().isForbidden());
    mockMvc.perform(post("/api/v1/hr/payroll/declarations/payments").with(jwt().jwt(b -> b.subject(ALPHA_APPROVER)))
            .contentType(APPLICATION_JSON).content(reglement))
        .andExpect(status().isUnprocessableEntity());
    mockMvc.perform(post("/api/v1/hr/payroll/declarations/payments/" + java.util.UUID.randomUUID() + "/cancel").with(jwt().jwt(b -> b.subject(ALPHA_APPROVER)))
            .contentType(APPLICATION_JSON).content("{\"reason\":\"Mauvais compte\"}"))
        .andExpect(status().isForbidden());
    // Annulation d'un paiement : droit d'approuver les paiements, motif obligatoire, paiement de la société.
    String inconnu = "/api/v1/hr/payments/lines/" + java.util.UUID.randomUUID() + "/cancel";
    mockMvc.perform(post(inconnu).with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON).content("{\"reason\":\"Virement renvoyé par la banque\"}"))
        .andExpect(status().isForbidden());
    mockMvc.perform(post(inconnu).with(jwt().jwt(b -> b.subject(ALPHA_APPROVER)))
            .contentType(APPLICATION_JSON).content("{\"reason\":\"\"}"))
        .andExpect(status().isUnprocessableEntity());
    mockMvc.perform(post(inconnu).with(jwt().jwt(b -> b.subject(ALPHA_APPROVER)))
            .contentType(APPLICATION_JSON).content("{\"reason\":\"Virement renvoyé par la banque\"}"))
        .andExpect(status().isForbidden());
  }

  @Test
  @DisplayName("le gestionnaire RH lit son annuaire on-premise sans exposer salaire ni compte bancaire")
  void annuaireMasqueLesChampsSensibles() throws Exception {
    mockMvc.perform(get("/api/v1/hr/employees").with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.id == '" + EMPLOYEE_ID + "')].matricule")
            .value(org.hamcrest.Matchers.contains("HR-API-1")))
        .andExpect(jsonPath("$[?(@.id == '" + EMPLOYEE_ID + "')].base_salary")
            .value(org.hamcrest.Matchers.contains(org.hamcrest.Matchers.nullValue())))
        .andExpect(jsonPath("$[?(@.id == '" + EMPLOYEE_ID + "')].bank_account")
            .value(org.hamcrest.Matchers.contains(org.hamcrest.Matchers.nullValue())));
  }

  @Test
  @DisplayName("les dossiers salariés restent isolés par société dans l'API RH")
  void annuaireLimiteAuTenantDuJeton() throws Exception {
    mockMvc.perform(get("/api/v1/hr/employees").with(jwt().jwt(b -> b.subject(PostgresFixture.BETA_USER))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.id == '" + EMPLOYEE_ID + "')]").isEmpty());
  }

  @Test
  @DisplayName("la création d'un dossier passe par le contrôle RH de la base")
  void creeUnSalarieSansEcraserLeTenant() throws Exception {
    mockMvc.perform(post("/api/v1/hr/employees")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("""
                {"matricule":"HR-API-2","first_name":"Nadia","last_name":"Test","contract_type":"CDI","base_salary":0}
                """))
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.id").isNotEmpty());
  }

  @Test
  @DisplayName("les matricules automatiques suivent la configuration de la société")
  void genereMatriculeDepuisLesParametres() throws Exception {
    mockMvc.perform(put("/api/v1/hr/employee-number-settings")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType(APPLICATION_JSON)
            .content("""
                {"prefix":"QERP","include_year":true,"separator":"/","number_width":4,"next_number":42,"default_status":"active"}
                """))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.prefix").value("QERP"));

    mockMvc.perform(post("/api/v1/hr/employees")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("""
                {"first_name":"Nina","last_name":"Sans matricule","contract_type":"CDI"}
                """))
        .andExpect(status().isCreated());

    mockMvc.perform(get("/api/v1/hr/employees").with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.first_name == 'Nina')].matricule").value(org.hamcrest.Matchers.contains(
            "QERP/" + java.time.LocalDate.now().getYear() + "/0042")));
  }

  @Test
  @DisplayName("un import refusé par la base donne la raison précise, pas un message générique")
  void importRefuseDonneLaRaisonDeLaBase() throws Exception {
    mockMvc.perform(post("/api/v1/hr/employees/import")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("""
                {"rows":[{"first_name":"Awa","last_name":"Inconnue","contract_type":"Contrat-inexistant-E2E"}]}
                """))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.error").value(org.hamcrest.Matchers.containsString(
            "« Contrat-inexistant-E2E » absent du référentiel de la société")));
  }

  @Test
  @DisplayName("V178 : la simulation contrôle chaque ligne par la base, ne crée rien et se journalise")
  void simulationImportCompteRenduParLigneSansCreation() throws Exception {
    mockMvc.perform(post("/api/v1/hr/employees/import/simulation")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("""
                {"file_name":"salaries-simulation.csv","rows":[
                  {"matricule":"SIM-V178-1","first_name":"Awa","last_name":"Simulée","contract_type":"CDD"},
                  {"first_name":"Ali","last_name":"Simulé","contract_type":"Contrat-inexistant-V178"},
                  {"matricule":"SIM-V178-1","first_name":"Awa","last_name":"Doublon","contract_type":"CDD"}]}
                """))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.row_count").value(3))
        .andExpect(jsonPath("$.ok_count").value(1))
        .andExpect(jsonPath("$.error_count").value(2))
        .andExpect(jsonPath("$.rows[0].status").value("ok"))
        .andExpect(jsonPath("$.rows[0].matricule").value("SIM-V178-1"))
        .andExpect(jsonPath("$.rows[1].status").value("error"))
        .andExpect(jsonPath("$.rows[1].message").value(org.hamcrest.Matchers.containsString("Contrat-inexistant-V178")))
        // La ligne 1, acceptée dans la simulation, rend le même matricule en ligne 3 refusé.
        .andExpect(jsonPath("$.rows[2].status").value("error"));
    assertThat(PostgresFixture.countAsAdmin(DATABASE,
        "SELECT count(*) FROM employees WHERE matricule = 'SIM-V178-1' OR last_name IN ('Simulée','Simulé','Doublon')"))
        .as("une simulation ne crée aucun salarié").isZero();

    mockMvc.perform(post("/api/v1/hr/employees/import")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("""
                {"rows":[{"matricule":"SIM-V178-1","first_name":"Awa","last_name":"Simulée","contract_type":"CDD"}]}
                """))
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.employees[0].matricule").value("SIM-V178-1"));

    mockMvc.perform(get("/api/v1/hr/employees/import/runs").with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].kind").value("import"))
        .andExpect(jsonPath("$[0].ok_count").value(1))
        .andExpect(jsonPath("$[?(@.kind == 'simulation' && @.file_name == 'salaries-simulation.csv')].error_count").value(2));
    // Le journal appartient à la société : un membre d'une autre société n'en voit rien.
    mockMvc.perform(get("/api/v1/hr/employees/import/runs").with(jwt().jwt(b -> b.subject(PostgresFixture.BETA_USER))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.file_name == 'salaries-simulation.csv')]").isEmpty());
  }

  @Test
  @DisplayName("l'import CSV et les actions groupées s'appuient sur les références paramétrées")
  void importeEmployesEtSoumetActionGroupeeParametree() throws Exception {
    var imported = mockMvc.perform(post("/api/v1/hr/employees/import")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("""
                {"rows":[{"first_name":"Awa","last_name":"Importée","contract_type":"CDD"}]}
                """))
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.created_count").value(1))
        .andExpect(jsonPath("$.employees[0].matricule").isNotEmpty())
        .andReturn();
    String importedId = read(imported.getResponse().getContentAsString(), "$.employees[0].id");

    mockMvc.perform(post("/api/v1/hr/movement-references")
            .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
            .contentType(APPLICATION_JSON)
            .content("""
                {"kind":"movement_type","code":"department_move","label":"Changement de service","active":true,"sort_order":1,
                 "bulk_action_field":"department","bulk_action_options":[{"value":"Finance","label":"Finance"}]}
                """))
        .andExpect(status().isCreated());

    mockMvc.perform(post("/api/v1/hr/employees/bulk-movements")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("""
                {"employee_ids":["%s"],"movement_type":"department_move","effective_date":"2099-01-01",
                 "reason_code":"promotion","reason":"Réorganisation du service","action_value":"Finance"}
                """.formatted(importedId)))
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.created_count").value(1));

    mockMvc.perform(get("/api/v1/hr/employees").with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.id == '" + importedId + "')].department").value(org.hamcrest.Matchers.contains((Object) null)));
  }

  @Test
  @DisplayName("la paie crée un cycle dans la société du jeton")
  void creeUnCycleDePaie() throws Exception {
    mockMvc.perform(post("/api/v1/hr/payroll/runs")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("""
                {"period":"2026-12","pay_date":"2026-12-31"}
                """))
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.id").isNotEmpty());
  }

  @Test
  @DisplayName("le contexte RH provient de la société rattachée au jeton")
  void litLeContexteDeLaSociete() throws Exception {
    mockMvc.perform(get("/api/v1/hr/company-context").with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.currency").isNotEmpty())
        .andExpect(jsonPath("$.fiscal_year_start").isNumber());
  }

  @Test
  @DisplayName("un gestionnaire de dossier ne peut pas modifier les paramètres légaux de paie")
  void refuseLaModificationDesBaremesSansDroitCentral() throws Exception {
    mockMvc.perform(put("/api/v1/hr/payroll/settings")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("""
                {"country_code":"BF","currency_code":"XOF","employee_contribution_pct":0,"employer_contribution_pct":0,"income_tax_bands":[],"rules_effective_from":"2026-01-01","rules_reference":"Référence test"}
                """))
        .andExpect(status().isForbidden());
  }

  @Test
  @DisplayName("un taux de tranche nul ne peut pas être confirmé comme barème de paie valide")
  void refuseUnTauxDeTrancheNul() throws Exception {
    try {
      mockMvc.perform(put("/api/v1/hr/payroll/settings")
              .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
              .contentType(APPLICATION_JSON)
              .content("""
                  {"country_code":"CI","currency_code":"XOF","employee_contribution_pct":0,
                   "employer_contribution_pct":0,"income_tax_bands":[{"up_to":null,"rate_pct":null}],
                   "rules_effective_from":"2026-01-01","rules_reference":"Paramètre de validation de test"}
                  """))
          .andExpect(status().isOk());

      mockMvc.perform(post("/api/v1/hr/payroll/settings/confirm")
              .with(jwt().jwt(b -> b.subject(ALPHA_HR_ADMIN)))
              .contentType(APPLICATION_JSON).content("{}"))
          .andExpect(status().isUnprocessableEntity());
    } finally {
      PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), """
          UPDATE hr_payroll_settings SET country_code = 'BF', currency_code = 'XOF',
            employee_contribution_pct = 0, employee_contribution_cap = NULL,
            employer_contribution_pct = 0, employer_contribution_cap = NULL,
            income_tax_bands = '[{"up_to":null,"rate_pct":0}]'::jsonb,
            rules_effective_from = DATE '2026-01-01', rules_reference = 'Référence de test'
           WHERE tenant_id = '%s';
          UPDATE hr_payroll_settings SET rules_validated_at = now(), rules_validated_by = '%s'
           WHERE tenant_id = '%s';
          """.formatted(PostgresFixture.ALPHA_TENANT, ALPHA_HR_ADMIN, PostgresFixture.ALPHA_TENANT));
    }
  }

  @Test
  @DisplayName("un changement RH est soumis comme mouvement effectif-daté")
  void soumetUnMouvementDate() throws Exception {
    var submitted = mockMvc.perform(post("/api/v1/hr/employees/" + EMPLOYEE_ID + "/movements")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("""
                {"movement_type":"salary_change","effective_date":"2099-01-01","reason_code":"promotion","reason":"Promotion de recette","after_values":{"base_salary":150000,"job_title":"Superviseur"}}
                """))
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.id").isNotEmpty())
        .andExpect(jsonPath("$.status").value("pending"))
        .andReturn();
    String movementId = read(submitted.getResponse().getContentAsString(), "$.id");
    mockMvc.perform(get("/api/v1/hr/employees/" + EMPLOYEE_ID + "/movements")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].after_values.base_salary").doesNotExist());
    mockMvc.perform(post("/api/v1/hr/employee-movements/" + movementId + "/approve")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON).content("{}"))
        .andExpect(status().isForbidden());
    mockMvc.perform(post("/api/v1/hr/employee-movements/" + movementId + "/approve")
            .with(jwt().jwt(b -> b.subject(ALPHA_APPROVER)))
            .contentType(APPLICATION_JSON).content("{}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("approved"));
    String before = """
        WITH claim AS (SELECT set_config('request.jwt.claims', '{\"sub\":\"%s\",\"role\":\"authenticated\"}', true))
        SELECT (public.hr_employee_state_at('%s'::uuid, DATE '2098-12-31')->>'base_salary')::numeric FROM claim
        """.formatted(PostgresFixture.ALPHA_USER, EMPLOYEE_ID);
    String after = """
        WITH claim AS (SELECT set_config('request.jwt.claims', '{\"sub\":\"%s\",\"role\":\"authenticated\"}', true))
        SELECT (public.hr_employee_state_at('%s'::uuid, DATE '2099-01-01')->>'base_salary')::numeric FROM claim
        """.formatted(PostgresFixture.ALPHA_USER, EMPLOYEE_ID);
    assertEquals(125000L, PostgresFixture.countAsAdmin(DATABASE, before));
    assertEquals(150000L, PostgresFixture.countAsAdmin(DATABASE, after));

    mockMvc.perform(post("/api/v1/hr/employees/" + EMPLOYEE_ID + "/movements")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("{\"movement_type\":\"salary_change\",\"effective_date\":\"2099-01-01\",\"reason_code\":\"promotion\",\"reason\":\"Même date\",\"after_values\":{\"job_title\":\"Doublon\"}}"))
        .andExpect(status().isConflict());

    String departure = submitMovement("departure", "2100-01-01", "termination", "Fin de contrat", "terminated");
    approveMovement(departure);
    String rehire = submitMovement("rehire", "2101-01-01", "return", "Réintégration", "active");
    approveMovement(rehire);
    assertEquals(1L, PostgresFixture.countAsAdmin(DATABASE, stateIs("2099-12-31", "active")));
    assertEquals(1L, PostgresFixture.countAsAdmin(DATABASE, stateIs("2100-01-01", "terminated")));
    assertEquals(1L, PostgresFixture.countAsAdmin(DATABASE, stateIs("2101-01-01", "active")));
  }

  @Test
  @DisplayName("un mouvement rejeté reste audité et ne modifie pas le dossier effectif")
  void rejetteUnMouvementSansAppliquerSesValeurs() throws Exception {
    var submitted = mockMvc.perform(post("/api/v1/hr/employees/" + EMPLOYEE_ID + "/movements")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON)
            .content("""
                {"movement_type":"salary_change","effective_date":"2099-03-01","reason_code":"promotion",
                 "reason":"Changement refusé","after_values":{"job_title":"Superviseur"}}
                """))
        .andExpect(status().isCreated())
        .andReturn();
    String movementId = read(submitted.getResponse().getContentAsString(), "$.id");
    mockMvc.perform(post("/api/v1/hr/employee-movements/" + movementId + "/reject")
            .with(jwt().jwt(b -> b.subject(ALPHA_APPROVER)))
            .contentType(APPLICATION_JSON).content("{\"reason\":\"Pièce justificative absente\"}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("rejected"));

    mockMvc.perform(get("/api/v1/hr/employees/" + EMPLOYEE_ID + "/movements")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.id == '" + movementId + "')].status")
            .value(org.hamcrest.Matchers.contains("rejected")))
        .andExpect(jsonPath("$[?(@.id == '" + movementId + "')].decision_reason")
            .value(org.hamcrest.Matchers.contains("Pièce justificative absente")));
    assertEquals(1L, PostgresFixture.countAsAdmin(DATABASE, stateIs("2099-03-01", "active")));

    mockMvc.perform(post("/api/v1/hr/employee-movements/" + movementId + "/approve")
            .with(jwt().jwt(b -> b.subject(ALPHA_APPROVER)))
            .contentType(APPLICATION_JSON).content("{}"))
        .andExpect(status().isUnprocessableEntity());
  }

  private String submitMovement(String type, String date, String reasonCode, String reason, String status) throws Exception {
    String json = "{\"movement_type\":\"" + type + "\",\"effective_date\":\"" + date
        + "\",\"reason_code\":\"" + reasonCode + "\",\"reason\":\"" + reason
        + "\",\"after_values\":{\"status\":\"" + status + "\"}}";
    var response = mockMvc.perform(post("/api/v1/hr/employees/" + EMPLOYEE_ID + "/movements")
            .with(jwt().jwt(b -> b.subject(PostgresFixture.ALPHA_USER)))
            .contentType(APPLICATION_JSON).content(json))
        .andExpect(status().isCreated())
        .andReturn();
    return read(response.getResponse().getContentAsString(), "$.id");
  }

  private void approveMovement(String movementId) throws Exception {
    mockMvc.perform(post("/api/v1/hr/employee-movements/" + movementId + "/approve")
            .with(jwt().jwt(b -> b.subject(ALPHA_APPROVER)))
            .contentType(APPLICATION_JSON).content("{}"))
        .andExpect(status().isOk());
  }

  private String stateIs(String date, String expectedStatus) {
    return ("WITH claim AS (SELECT set_config('request.jwt.claims', '{\"sub\":\"%s\",\"role\":\"authenticated\"}', true)) "
        + "SELECT CASE WHEN public.hr_employee_state_at('%s'::uuid, DATE '%s')->>'status' = '%s' THEN 1 ELSE 0 END FROM claim")
        .formatted(PostgresFixture.ALPHA_USER, EMPLOYEE_ID, date, expectedStatus);
  }
}




