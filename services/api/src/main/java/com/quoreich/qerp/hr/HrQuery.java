package com.quoreich.qerp.hr;

import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.JsonNode;

/** Requêtes RH/Paie on-premise. Les contrôles de société et d'action restent dans PostgreSQL. */
@Repository
public class HrQuery {

  private static final ObjectMapper JSON = new ObjectMapper();
  private static final RowMapper<Map<String, Object>> ROW = HrQuery::mapRow;
  private final JdbcTemplate jdbc;

  public HrQuery(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> employees() {
    return jdbc.query("SELECT * FROM public.list_hr_employees()", ROW);
  }

  @Transactional(readOnly = true)
  public Map<String, Object> companyContext() {
    List<Map<String, Object>> rows = jdbc.query(
        "SELECT name, legal_name, address, phone, email, rccm, tax_id, currency, fiscal_year_start,"
            + " (SELECT start_date::text FROM public.fiscal_years WHERE tenant_id = tenants.id AND CURRENT_DATE BETWEEN start_date AND end_date LIMIT 1) AS fiscal_year_from"
            + " FROM public.tenants WHERE id = public.get_user_tenant_id(auth.uid())", ROW);
    return rows.isEmpty() ? Map.of() : rows.getFirst();
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> hrRoleAudit() {
    requirePermission("audit_payroll");
    return jdbc.query("SELECT id, created_at, tenant_id, performed_by, target_user_id, role, action, reason"
        + " FROM public.hr_role_audit ORDER BY created_at DESC, id", ROW);
  }

  @Transactional
  public UUID saveEmployee(Map<String, Object> payload) {
    try {
      return jdbc.queryForObject("SELECT public.save_hr_employee(?::jsonb)", UUID.class, JSON.writeValueAsString(payload));
    } catch (Exception e) {
      if (e instanceof RuntimeException runtime) throw runtime;
      throw new IllegalArgumentException("Dossier salarié invalide", e);
    }
  }

  @Transactional(readOnly = true)
  public Map<String, Object> employeeNumberSettings() {
    List<Map<String, Object>> rows = jdbc.query("SELECT * FROM public.list_hr_employee_number_settings()", ROW);
    return rows.isEmpty() ? Map.of() : rows.getFirst();
  }

  @Transactional
  public Map<String, Object> saveEmployeeNumberSettings(Map<String, Object> input) {
    List<Map<String, Object>> rows = jdbc.query(
        "SELECT * FROM public.save_hr_employee_number_settings(?, ?, ?, ?, ?, ?)", ROW,
        input.get("prefix"), input.getOrDefault("include_year", false), input.get("separator"),
        input.get("number_width"), input.get("next_number"), input.get("default_status"));
    return rows.isEmpty() ? Map.of() : rows.getFirst();
  }

  @Transactional
  public Map<String, Object> importEmployees(List<Map<String, Object>> rows) {
    try {
      String result = jdbc.queryForObject("SELECT public.import_hr_employees(?::jsonb)::text", String.class,
          JSON.writeValueAsString(rows));
      return JSON.readValue(result, Map.class);
    } catch (Exception e) {
      if (e instanceof RuntimeException runtime) throw runtime;
      throw new IllegalArgumentException("Import des salariés invalide", e);
    }
  }

  /** La base annule elle-même les enregistrements simulés ; seule la ligne du journal est conservée. */
  @Transactional
  @SuppressWarnings("unchecked")
  public Map<String, Object> simulateEmployeeImport(List<Map<String, Object>> rows, String fileName) {
    try {
      String result = jdbc.queryForObject("SELECT public.simulate_hr_employee_import(?::jsonb, ?)::text", String.class,
          JSON.writeValueAsString(rows), fileName);
      return JSON.readValue(result, Map.class);
    } catch (Exception e) {
      if (e instanceof RuntimeException runtime) throw runtime;
      throw new IllegalArgumentException("Simulation d'import des salariés invalide", e);
    }
  }

  /** V217 : simuler une mise à jour d'identité, avec empreinte tenant et compte rendu consommable une fois. */
  @Transactional
  @SuppressWarnings("unchecked")
  public Map<String, Object> simulateEmployeeUpdates(List<Map<String, Object>> rows, String fileName) {
    try {
      String result = jdbc.queryForObject("SELECT public.simulate_hr_employee_updates(?::jsonb, ?)::text", String.class,
          JSON.writeValueAsString(rows), fileName);
      return JSON.readValue(result, Map.class);
    } catch (Exception e) {
      if (e instanceof RuntimeException runtime) throw runtime;
      throw new IllegalArgumentException("Simulation de mise à jour RH invalide", e);
    }
  }

  @Transactional
  @SuppressWarnings("unchecked")
  public Map<String, Object> importEmployeeUpdates(List<Map<String, Object>> rows, UUID simulationId) {
    try {
      String result = jdbc.queryForObject("SELECT public.import_hr_employee_updates(?::jsonb, ?)::text", String.class,
          JSON.writeValueAsString(rows), simulationId);
      return JSON.readValue(result, Map.class);
    } catch (Exception e) {
      if (e instanceof RuntimeException runtime) throw runtime;
      throw new IllegalArgumentException("Mise à jour des salariés invalide", e);
    }
  }

  /** RLS : la société de l'appelant et un droit RH de consultation ou de gestion des salariés. */
  @Transactional(readOnly = true)
  @SuppressWarnings("unchecked")
  public List<Map<String, Object>> employeeImportRuns() {
    try {
      String result = jdbc.queryForObject("""
          SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC), '[]'::jsonb)::text FROM (
            SELECT id, kind, file_name, row_count, ok_count, error_count, report, created_by, created_at
              FROM public.hr_import_runs ORDER BY created_at DESC LIMIT 50) r""", String.class);
      return JSON.readValue(result, List.class);
    } catch (Exception e) {
      if (e instanceof RuntimeException runtime) throw runtime;
      throw new IllegalStateException("Journal des imports illisible", e);
    }
  }

  @Transactional
  public Map<String, Object> createEmployeeMovementsBulk(Map<String, Object> input) {
    try {
      String result = jdbc.queryForObject(
          "SELECT public.create_employee_movements_bulk(ARRAY(SELECT jsonb_array_elements_text(?::jsonb)::uuid), ?, ?::date, ?, ?, ?)::text", String.class,
          JSON.writeValueAsString(input.get("employee_ids")), input.get("movement_type"), input.get("effective_date"),
          input.get("reason_code"), input.get("reason"), input.get("action_value"));
      return JSON.readValue(result, Map.class);
    } catch (Exception e) {
      if (e instanceof RuntimeException runtime) throw runtime;
      throw new IllegalArgumentException("Mouvement groupé invalide", e);
    }
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> employeeMovements(UUID employeeId) {
    requirePermission("view_employee_history");
    return jdbc.query("SELECT * FROM public.list_employee_movements(?)", ROW, employeeId);
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> employeeAnalytics(UUID employeeId) {
    return jdbc.query("SELECT axis_id, value_id FROM public.get_employee_analytics(?)", ROW, employeeId);
  }

  /** V175 : remplace la ventilation ; la base contrôle le droit, la société, une section active par axe. */
  @Transactional
  public List<Map<String, Object>> setEmployeeAnalytics(UUID employeeId, List<UUID> valueIds) {
    // Littéral de tableau : les UUID sont déjà typés par Spring, aucune chaîne libre n'entre dans le SQL.
    String values = "{" + String.join(",", (valueIds == null ? List.<UUID>of() : valueIds).stream().map(UUID::toString).toList()) + "}";
    jdbc.query("SELECT public.set_employee_analytics(?, ?::uuid[])", rs -> {}, employeeId, values);
    return employeeAnalytics(employeeId);
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> movementReferences(boolean includeInactive) {
    return jdbc.query("SELECT id, tenant_id, kind, code, label, active, sort_order, bulk_action_field, bulk_action_options::text AS bulk_action_options"
        + " FROM public.list_hr_movement_references(?)", ROW, includeInactive);
  }

  @Transactional
  public UUID saveMovementReference(Map<String, Object> input) {
    try {
      return jdbc.queryForObject("SELECT public.save_hr_movement_reference(?, ?, ?, ?, ?, ?, ?::jsonb)", UUID.class,
        input.get("kind"), input.get("code"), input.get("label"), input.getOrDefault("active", true),
        input.getOrDefault("sort_order", 0), input.get("bulk_action_field"),
        JSON.writeValueAsString(input.getOrDefault("bulk_action_options", List.of())));
    } catch (Exception e) {
      if (e instanceof RuntimeException runtime) throw runtime;
      throw new IllegalArgumentException("Référentiel de mouvement invalide", e);
    }
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> payrollComponents(boolean includeInactive) {
    return jdbc.query("SELECT * FROM public.list_hr_payroll_components(?)", ROW, includeInactive);
  }

  /** V184 : déclaration sociale et fiscale d'une période AAAA-MM. */
  @Transactional(readOnly = true)
  public String payrollDeclaration(String period) {
    requirePermission("view_sensitive");
    return jdbc.queryForObject("SELECT public.payroll_declaration(?)::text", String.class, period);
  }

  /** V183 : solde du net à payer par salarié à une date. */
  @Transactional(readOnly = true)
  public String payrollEmployeePayableBalances(java.time.LocalDate asOf) {
    requirePermission("view_sensitive");
    return jdbc.queryForObject("SELECT COALESCE(jsonb_agg(to_jsonb(b)), '[]'::jsonb)::text FROM public.payroll_employee_payable_balances(?) b",
        String.class, asOf == null ? null : java.sql.Date.valueOf(asOf));
  }

  /** V182 : mois de départ des cumuls annuels (1 = année civile). */
  @Transactional
  public int setPayrollYtdStartMonth(int month) {
    Integer result = jdbc.queryForObject("SELECT public.set_payroll_ytd_start_month(?)", Integer.class, month);
    return result == null ? month : result;
  }

  /** V181 : cumuls de l'année civile du salarié jusqu'à la période du cycle (cycles approuvés / comptabilisés + ce cycle). */
  @Transactional(readOnly = true)
  public String payrollEmployeeYearToDate(UUID runId, UUID employeeId) {
    requirePermission("view_sensitive");
    return jdbc.queryForObject("SELECT public.payroll_employee_year_to_date(?, ?)::text", String.class, runId, employeeId);
  }

  /** V179 : modifications d'une rubrique, champ par champ, la plus récente d'abord (RLS : société et droit paie). */
  @Transactional(readOnly = true)
  public String payrollComponentHistory(UUID componentId) {
    requirePermission("view_sensitive");
    return jdbc.queryForObject("""
        SELECT COALESCE(jsonb_agg(to_jsonb(h) ORDER BY h.seq DESC), '[]'::jsonb)::text
          FROM public.hr_payroll_component_history h WHERE h.component_id = ?""", String.class, componentId);
  }

  @Transactional
  public UUID savePayrollComponent(Map<String, Object> input) {
    try {
      return jdbc.queryForObject("SELECT public.save_hr_payroll_component(?::jsonb)", UUID.class,
          JSON.writeValueAsString(input));
    } catch (Exception e) {
      if (e instanceof RuntimeException runtime) throw runtime;
      throw new IllegalArgumentException("Rubrique de paie invalide", e);
    }
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> employeePayrollComponents(UUID employeeId) {
    return jdbc.query("SELECT * FROM public.list_hr_employee_payroll_components(?)", ROW, employeeId);
  }

  @Transactional
  public UUID saveEmployeePayrollComponent(UUID employeeId, Map<String, Object> input) {
    try {
      return jdbc.queryForObject("SELECT public.save_hr_employee_payroll_component(?, ?::jsonb)", UUID.class,
          employeeId, JSON.writeValueAsString(input));
    } catch (Exception e) {
      if (e instanceof RuntimeException runtime) throw runtime;
      throw new IllegalArgumentException("Affectation de rubrique invalide", e);
    }
  }

  @Transactional(readOnly = true)
  public JsonNode payrollTemplates() {
    try { return JSON.readTree(jdbc.queryForObject("SELECT public.list_hr_payroll_templates()::text", String.class)); }
    catch (Exception e) { throw new IllegalStateException("Lecture des modèles de paie impossible", e); }
  }

  @Transactional
  public JsonNode savePayrollTemplate(Map<String, Object> input) {
    try { return JSON.readTree(jdbc.queryForObject("SELECT public.save_hr_payroll_template(?::jsonb)::text", String.class, JSON.writeValueAsString(input))); }
    catch (Exception e) { if (e instanceof RuntimeException runtime) throw runtime; throw new IllegalArgumentException("Modèle de paie invalide", e); }
  }

  @Transactional
  public JsonNode preparePayrollTemplate(UUID templateId, Map<String, Object> input, boolean confirm) {
    try { return JSON.readTree(jdbc.queryForObject("SELECT public.prepare_hr_payroll_template(?, ?::jsonb, ?)::text", String.class, templateId, JSON.writeValueAsString(input), confirm)); }
    catch (Exception e) { if (e instanceof RuntimeException runtime) throw runtime; throw new IllegalArgumentException("Application de modèle invalide", e); }
  }

  @Transactional
  public UUID createEmployeeMovement(UUID employeeId, Map<String, Object> input) {
    try {
      return jdbc.queryForObject("SELECT public.create_employee_movement(?, ?, ?::date, ?, ?, ?::jsonb)", UUID.class,
          employeeId, input.get("movement_type"), input.get("effective_date"), input.get("reason_code"),
          input.get("reason"), JSON.writeValueAsString(input.get("after_values")));
    } catch (Exception e) {
      if (e instanceof RuntimeException runtime) throw runtime;
      throw new IllegalArgumentException("Mouvement RH invalide", e);
    }
  }

  @Transactional
  public UUID approveEmployeeMovement(UUID movementId, String reason) {
    return jdbc.queryForObject("SELECT public.approve_employee_movement(?, ?)", UUID.class, movementId, reason);
  }

  @Transactional
  public UUID rejectEmployeeMovement(UUID movementId, String reason) {
    return jdbc.queryForObject("SELECT public.reject_employee_movement(?, ?)", UUID.class, movementId, reason);
  }

  @Transactional(readOnly = true)
  public Map<String, Object> payrollSettings() {
    requirePermission("view_payroll");
    List<Map<String, Object>> rows = jdbc.query(
        "SELECT tenant_id, country_code, currency_code, employee_contribution_pct, employee_contribution_cap,"
            + " employer_contribution_pct, employer_contribution_cap, income_tax_bands::text AS income_tax_bands, rules_effective_from,"
            + " rules_reference, rules_validated_at, rules_validated_by, proration_method, ytd_start_month"
            + " FROM jsonb_populate_record(NULL::public.hr_payroll_settings, public.get_hr_payroll_settings()) WHERE tenant_id = public.get_user_tenant_id(auth.uid())", ROW);
    return rows.isEmpty() ? Map.of() : rows.getFirst();
  }

  @Transactional
  public Map<String, Object> savePayrollSettings(Map<String, Object> input) {
    requirePermission("payroll_settings");
    jdbc.update(
        "INSERT INTO public.hr_payroll_settings (tenant_id, country_code, currency_code, employee_contribution_pct,"
            + " employee_contribution_cap, employer_contribution_pct, employer_contribution_cap, income_tax_bands,"
            + " rules_effective_from, rules_reference, proration_method)"
            + " VALUES (public.get_user_tenant_id(auth.uid()), ?, ?, ?, ?, ?, ?, ?::jsonb, ?::date, ?,"
            + " COALESCE(?::text, 'calendar_days'))"
            + " ON CONFLICT (tenant_id) DO UPDATE SET country_code = EXCLUDED.country_code,"
            + " currency_code = EXCLUDED.currency_code, employee_contribution_pct = EXCLUDED.employee_contribution_pct,"
            + " employee_contribution_cap = EXCLUDED.employee_contribution_cap,"
            + " employer_contribution_pct = EXCLUDED.employer_contribution_pct,"
            + " employer_contribution_cap = EXCLUDED.employer_contribution_cap,"
            + " income_tax_bands = EXCLUDED.income_tax_bands, rules_effective_from = EXCLUDED.rules_effective_from,"
            + " rules_reference = EXCLUDED.rules_reference,"
            // V148 : une méthode de prorata absente de la requête ne remplace pas celle enregistrée.
            + " proration_method = COALESCE(?::text, public.hr_payroll_settings.proration_method),"
            + " updated_at = now()",
        input.get("country_code"), input.get("currency_code"), input.get("employee_contribution_pct"),
        input.get("employee_contribution_cap"), input.get("employer_contribution_pct"),
        input.get("employer_contribution_cap"), json(input.get("income_tax_bands")),
        input.get("rules_effective_from"), input.get("rules_reference"), input.get("proration_method"),
        input.get("proration_method"));
    return payrollSettings();
  }

  @Transactional
  public Object confirmPayrollRules() {
    return jdbc.queryForObject("SELECT public.confirm_payroll_rules()", Object.class);
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> payrollRuns() {
    requirePermission("view_payroll");
    // V459 : la liste porte le numéro de pièce de l'écriture de paie, son état et la pièce de contrepassation.
    return jdbc.query("WITH j AS (SELECT public.list_payroll_runs() AS v)"
        + " SELECT r.id, r.tenant_id, r.period, r.pay_date, r.status, r.gross_total, r.net_total, r.deductions_total,"
        + " r.taxes_total, r.employer_charges_total, r.employee_count, r.created_by, r.approved_by, r.executed_by,"
        + " r.approved_at, r.executed_at, r.notes, r.payroll_country_code, r.payroll_currency_code,"
        + " r.payroll_rules_snapshot::text AS payroll_rules_snapshot, r.created_at, r.updated_at,"
        + " r.run_kind, r.regularizes_run_id, r.journal_entry_id, r.reversed_at, r.reversed_by, r.reversal_reason, r.reversal_entry_id,"
        + " x.entry_piece, x.entry_status, x.reversal_piece"
        + " FROM j CROSS JOIN LATERAL jsonb_populate_recordset(NULL::public.payroll_runs, j.v) r"
        + " JOIN LATERAL jsonb_to_recordset(j.v) AS x(id uuid, entry_piece text, entry_status text, reversal_piece text) ON x.id = r.id"
        + " ORDER BY r.pay_date DESC, r.id", ROW);
  }

  /** V151 — contrepassation d'un cycle comptabilisé ; renvoie l'écriture de contrepassation. */
  @Transactional
  public UUID reversePayrollRun(UUID runId, String reason, String reverseDate) {
    return jdbc.queryForObject("SELECT public.reverse_payroll_run(?, ?, COALESCE(?::date, CURRENT_DATE))", UUID.class,
        runId, reason, reverseDate);
  }

  /** V151 — cycle de régularisation d'une période comptabilisée. */
  @Transactional
  public UUID createPayrollRegularization(UUID runId, String payDate, String reason) {
    return jdbc.queryForObject("SELECT public.create_payroll_regularization(?, ?::date, ?)", UUID.class, runId, payDate, reason);
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> payrollRegister(String from, String to) {
    requirePermission("view_payroll");
    if (from == null || to == null || !from.matches("\\d{4}-\\d{2}") || !to.matches("\\d{4}-\\d{2}") || from.compareTo(to) > 0) {
      throw new HrRefusal(org.springframework.http.HttpStatus.BAD_REQUEST, "Période de rapport invalide");
    }
    return jdbc.query("SELECT * FROM jsonb_to_recordset(public.list_payroll_register(?, ?))"
        + " AS r(tenant_id uuid, period text, status text, matricule text, department text, gross numeric, net numeric)",
        ROW, from, to);
  }

  @Transactional
  public UUID createPayrollRun(String period, String payDate) {
    return jdbc.queryForObject("SELECT public.create_payroll_run(?, ?::date)", UUID.class, period, payDate);
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> payrollLines(UUID runId) {
    requirePermission("view_payroll");
    // PostgreSQL keeps the exact numeric values and the V185 effective job title in both adapters.
    return jdbc.query("SELECT * FROM jsonb_to_recordset(public.list_payroll_lines(?))"
        + " AS l(id uuid, tenant_id uuid, run_id uuid, employee_id uuid, gross numeric, deductions numeric,"
        + " taxes numeric, net numeric, employer_charges numeric, department_snapshot text, employee jsonb)", ROW, runId);
  }

  @Transactional(readOnly = true)
  public Object payrollPostingPreview(UUID runId) {
    return jsonResult("SELECT public.preview_payroll_posting(?)::text", runId);
  }

  @Transactional
  public int generatePayrollLines(UUID runId) {
    return jdbc.queryForObject("SELECT public.generate_payroll_lines(?)", Integer.class, runId);
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> payrollComponentLines(UUID runId, UUID employeeId) {
    requirePermission("view_sensitive");
    return jdbc.query("SELECT id, tenant_id, run_id, employee_id, component_id, code_snapshot, label_snapshot,"
        + " kind, calculation_method, calculation_base, rate_snapshot, amount, source_type, source_id,"
        + " definition_snapshot::text AS definition_snapshot FROM public.payroll_component_lines"
        + " WHERE run_id = ? AND (?::uuid IS NULL OR employee_id = ?) ORDER BY employee_id, id",
        ROW, runId, employeeId, employeeId);
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> payrollRunVariables(UUID runId) {
    requirePermission("view_payroll");
    return jdbc.query("SELECT v.id, v.tenant_id, v.run_id, v.employee_id, v.component_id, v.source_key,"
        + " to_jsonb(v)->>'value_kind' AS value_kind, v.amount, v.reason, v.status, v.created_by, v.created_at,"
        + " v.decided_by, v.decided_at, v.decision_reason"
        + " FROM jsonb_populate_recordset(NULL::public.payroll_run_variables, public.list_payroll_run_variables(?)) v"
        + " ORDER BY v.created_at, v.id", ROW, runId);
  }

  @Transactional
  public UUID createPayrollRunVariable(UUID runId, Map<String, Object> input) {
    return jdbc.queryForObject("SELECT public.create_payroll_run_variable(?, ?::uuid, ?::uuid, ?::numeric, ?, ?)",
        UUID.class, runId, input.get("employee_id"), input.get("component_id"), input.get("amount"),
        input.get("source_key"), input.get("reason"));
  }

  @Transactional
  public UUID decidePayrollRunVariable(UUID variableId, boolean approve, String reason) {
    return jdbc.queryForObject("SELECT public.decide_payroll_run_variable(?, ?, ?)", UUID.class,
        variableId, approve, reason);
  }

  @Transactional
  public void approvePayrollRun(UUID runId) {
    jdbc.query("SELECT public.approve_payroll_run(?)", rs -> null, runId);
  }

  @Transactional
  public Map<String, Object> precheckPayrollRun(UUID runId) {
    String result = jdbc.queryForObject("SELECT public.precheck_payroll_run(?)::text", String.class, runId);
    try {
      return JSON.readValue(result, Map.class);
    } catch (Exception e) {
      throw new IllegalStateException("Résultat du précontrôle RH invalide", e);
    }
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> payrollRunPrechecks(UUID runId) {
    requirePermission("view_sensitive");
    requirePermission("view_payroll");
    return jdbc.query("SELECT id, tenant_id, run_id, passed, findings::text AS findings, checked_by, checked_at"
        + " FROM public.payroll_run_prechecks WHERE run_id = ? ORDER BY checked_at DESC, id DESC", ROW, runId);
  }

  /** V456 — paie et grand livre : contrôle de clôture, concordance, cycles à comptabiliser. */
  @Transactional(readOnly = true)
  public Map<String, Object> payrollLedgerSettings() {
    List<Map<String, Object>> rows = jdbc.query("SELECT close_control, entry_date_mode, payment_cancel_second_person, reserve_gl_accounts, beneficiary_separation"
        + " FROM public.payroll_ledger_settings_view()", ROW);
    return rows.isEmpty() ? Map.of() : rows.get(0);
  }

  /**
   * La politique de la table exige le droit hr.payroll_settings (la base refuse sinon). Une valeur absente
   * garde le réglage en place, ou la valeur par défaut de la colonne pour une première écriture.
   */
  @Transactional
  public Map<String, Object> setPayrollLedgerSettings(Map<String, Object> input) {
    String close = input.get("close_control") == null ? null : input.get("close_control").toString();
    String mode = input.get("entry_date_mode") == null ? null : input.get("entry_date_mode").toString();
    Boolean second = input.get("payment_cancel_second_person") instanceof Boolean b ? b : null;
    Boolean reserve = input.get("reserve_gl_accounts") instanceof Boolean b ? b : null;
    Boolean beneficiary = input.get("beneficiary_separation") instanceof Boolean b ? b : null;
    jdbc.update("INSERT INTO public.payroll_ledger_settings AS s (tenant_id, close_control, entry_date_mode, payment_cancel_second_person, reserve_gl_accounts, beneficiary_separation)"
        + " SELECT public.get_user_tenant_id(auth.uid()), COALESCE(?, v.close_control), COALESCE(?, v.entry_date_mode),"
        + " COALESCE(?, v.payment_cancel_second_person), COALESCE(?, v.reserve_gl_accounts), COALESCE(?, v.beneficiary_separation) FROM public.payroll_ledger_settings_view() v"
        + " ON CONFLICT (tenant_id) DO UPDATE SET close_control = EXCLUDED.close_control, entry_date_mode = EXCLUDED.entry_date_mode,"
        + " payment_cancel_second_person = EXCLUDED.payment_cancel_second_person, reserve_gl_accounts = EXCLUDED.reserve_gl_accounts, beneficiary_separation = EXCLUDED.beneficiary_separation",
        close, mode, second, reserve, beneficiary);
    return payrollLedgerSettings();
  }

  /** V457 — annulation d'un salaire payé. */
  @Transactional
  public UUID cancelPayrollPayment(UUID lineId, String reason, String date) {
    return jdbc.queryForObject("SELECT public.cancel_payroll_payment(?, ?, COALESCE(?::date, CURRENT_DATE))", UUID.class, lineId, reason, date);
  }

  /** V458 — ce qui reste dû aux organismes sociaux et à l'État pour une période (cycles comptabilisés). */
  @Transactional(readOnly = true)
  public List<Map<String, Object>> payrollDeclarationDues(String period) {
    return jdbc.query("SELECT kind, account_code, due, paid, remaining FROM public.payroll_declaration_dues(?)", ROW, period);
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> payrollDeclarationPayments(String period) {
    return jdbc.query("SELECT p.id, p.payment_number, p.period, p.kind, p.amount, p.payment_date, p.bank_account_id, b.name AS bank_account_name,"
        + " p.reference, p.status, p.journal_entry_id, p.cancelled_at, p.cancel_reason, p.cancel_entry_id, p.created_by"
        + " FROM public.payroll_declaration_payments p LEFT JOIN public.bank_accounts b ON b.id = p.bank_account_id"
        + " WHERE p.period = ? ORDER BY p.payment_date, p.payment_number", ROW, period);
  }

  @Transactional
  public UUID recordPayrollDeclarationPayment(String period, String kind, java.math.BigDecimal amount, UUID bankAccountId, String date, String reference) {
    return jdbc.queryForObject("SELECT public.record_payroll_declaration_payment(?, ?, ?, ?, COALESCE(?::date, CURRENT_DATE), ?)",
        UUID.class, period, kind, amount, bankAccountId, date, reference);
  }

  @Transactional
  public UUID cancelPayrollDeclarationPayment(UUID paymentId, String reason, String date) {
    return jdbc.queryForObject("SELECT public.cancel_payroll_declaration_payment(?, ?, COALESCE(?::date, CURRENT_DATE))", UUID.class, paymentId, reason, date);
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> payrollLedgerReconciliation(java.time.LocalDate asOf) {
    return jdbc.query("SELECT area, label, subledger, ledger, difference, status, detail"
        + " FROM public.payroll_ledger_reconciliation(COALESCE(?::date, CURRENT_DATE))", ROW, asOf);
  }

  @Transactional(readOnly = true)
  public List<Map<String, Object>> payrollCloseIssues(String period) {
    return jdbc.query("SELECT code, issues, detail, control FROM public.payroll_close_issues(?)", ROW, period);
  }

  /** V213 — préparation des variables d'un cycle. */
  @Transactional(readOnly = true)
  public Object payrollPreparation(UUID runId) {
    return jsonResult("SELECT public.payroll_preparation(?)::text", runId);
  }

  /** V213 — contrôle (confirm = false, rien n'est écrit) ou enregistrement d'un lot de variables. */
  @Transactional
  public Object preparePayrollVariables(UUID runId, Object rows, boolean confirm) {
    return jsonResult("SELECT public.prepare_payroll_variables(?, ?::jsonb, ?)::text", runId, json(rows), confirm);
  }

  @Transactional
  public UUID postPayrollRun(UUID runId) {
    return jdbc.queryForObject("SELECT public.post_payroll_run(?)", UUID.class, runId);
  }

  /** Fonction SQL renvoyant du jsonb, restitué tel quel en JSON. */
  private Object jsonResult(String sql, Object... args) {
    String result = jdbc.queryForObject(sql, String.class, args);
    try {
      return JSON.readTree(result == null ? "null" : result);
    } catch (Exception e) {
      throw new IllegalStateException("Réponse RH illisible", e);
    }
  }

  /** V152 — temps, absences et congés. */
  @Transactional(readOnly = true)
  public Object timeTypes() {
    return jsonResult("SELECT public.list_hr_time_types()::text");
  }

  @Transactional
  public UUID saveTimeType(Map<String, Object> input) {
    return jdbc.queryForObject("SELECT public.save_hr_time_type(?::jsonb)", UUID.class, json(input));
  }

  @Transactional(readOnly = true)
  public Object timeRequests(String from, String to) {
    return jsonResult("SELECT public.list_hr_time_requests(?::date, ?::date)::text", from, to);
  }

  @Transactional
  public UUID submitTimeRequest(Map<String, Object> input) {
    Object quantity = input.get("quantity");
    return jdbc.queryForObject("SELECT public.submit_hr_time_request(?::uuid, ?::uuid, ?::date, ?::date, ?::numeric, ?)", UUID.class,
        input.get("employee_id"), input.get("type_id"), input.get("start_date"), input.get("end_date"),
        quantity == null || String.valueOf(quantity).isBlank() ? null : String.valueOf(quantity), input.get("reason"));
  }

  @Transactional
  public UUID decideTimeRequest(UUID id, boolean approve, String reason) {
    return jdbc.queryForObject("SELECT public.decide_hr_time_request(?, ?, ?)", UUID.class, id, approve, reason);
  }

  @Transactional
  public UUID cancelTimeRequest(UUID id, String reason) {
    return jdbc.queryForObject("SELECT public.cancel_hr_time_request(?, ?)", UUID.class, id, reason);
  }

  /** V153 : la lecture des soldes rattrape d'abord les acquisitions automatiques (écriture). */
  @Transactional
  public Object leaveBalances() {
    return jsonResult("SELECT public.list_hr_leave_balances()::text");
  }

  /** V154 — paiement des salaires : formats de fichier bancaire, lots, fichier, retours. */
  @Transactional(readOnly = true)
  public Object bankFileProfiles() {
    return jsonResult("SELECT COALESCE(jsonb_agg(to_jsonb(p) - 'tenant_id' ORDER BY p.label), '[]'::jsonb)::text"
        + " FROM public.payroll_bank_file_profiles p WHERE p.tenant_id = public.get_user_tenant_id(auth.uid())");
  }

  @Transactional
  public UUID saveBankFileProfile(Map<String, Object> input) {
    return jdbc.queryForObject("SELECT public.save_payroll_bank_file_profile(?::jsonb)", UUID.class, json(input));
  }

  @Transactional(readOnly = true)
  public Object paymentBatches(UUID runId) {
    return jsonResult("SELECT public.list_payroll_payment_batches(?)::text", runId);
  }

  /** V631 — trop-perçus de régularisations que les salaires de ce cycle peuvent reprendre. */
  @Transactional(readOnly = true)
  public List<Map<String, Object>> paymentProposal(UUID runId) {
    return jdbc.query("SELECT * FROM public.payroll_payment_proposal(?)", ROW, runId);
  }

  @Transactional
  public UUID createPaymentBatch(Map<String, Object> input) {
    Object recoveries = input.get("recoveries");
    return jdbc.queryForObject("SELECT public.create_payroll_payment_batch(?::uuid, ?::uuid, ?::uuid, ?::date, ?, ?::jsonb)", UUID.class,
        input.get("run_id"), input.get("bank_account_id"), input.get("profile_id"), input.get("payment_date"), input.get("reference"),
        recoveries == null ? null : json(recoveries));
  }

  @Transactional
  public UUID approvePaymentBatch(UUID id) {
    return jdbc.queryForObject("SELECT public.approve_payroll_payment_batch(?)", UUID.class, id);
  }

  @Transactional
  public UUID cancelPaymentBatch(UUID id, String reason) {
    return jdbc.queryForObject("SELECT public.cancel_payroll_payment_batch(?, ?)", UUID.class, id, reason);
  }

  @Transactional
  public Object paymentFile(UUID id) {
    return jsonResult("SELECT public.generate_payroll_payment_file(?)::text", id);
  }

  @Transactional
  public Object paymentResults(UUID id, Object results, String resultDate) {
    return jsonResult("SELECT public.record_payroll_payment_results(?, ?::jsonb, ?::date)::text", id, json(results), resultDate);
  }

  @Transactional(readOnly = true)
  public Object runPaymentStatus(UUID runId) {
    return jsonResult("SELECT public.payroll_run_payment_status(?)::text", runId);
  }

  /** V219 — registre d'avances sur salaire, séparé des avances sur frais. */
  @Transactional(readOnly = true)
  public Object payrollSalaryAdvances() {
    return jsonResult("SELECT public.payroll_salary_advance_list()::text");
  }

  @Transactional(readOnly = true)
  public Object payrollSalaryAdvanceSettings() {
    return jsonResult("SELECT public.get_payroll_salary_advance_settings()::text");
  }

  @Transactional
  public Object setPayrollSalaryAdvanceComponent(UUID componentId) {
    return jsonResult("SELECT public.set_payroll_salary_advance_component(?)::text", componentId);
  }

  @Transactional
  public UUID requestPayrollSalaryAdvance(Map<String, Object> input) {
    return jdbc.queryForObject("SELECT public.request_payroll_salary_advance(?::uuid,?::numeric,?)", UUID.class,
        input.get("employee_id"), input.get("amount"), input.get("purpose"));
  }

  @Transactional
  public String decidePayrollSalaryAdvance(UUID id, boolean approve, String reason) {
    return jdbc.queryForObject("SELECT public.decide_payroll_salary_advance(?,?,?)", String.class,id,approve,reason);
  }

  @Transactional
  public String cancelPayrollSalaryAdvance(UUID id, String reason) {
    return jdbc.queryForObject("SELECT public.cancel_payroll_salary_advance(?,?)", String.class,id,reason);
  }

  @Transactional
  public UUID payPayrollSalaryAdvance(UUID id, Map<String, Object> input) {
    return jdbc.queryForObject("SELECT public.payroll_salary_advance_pay(?,?::date,?,?::uuid,?)", UUID.class,id,
        input.get("payment_date"),input.getOrDefault("payment_method","bank_transfer"),
        input.get("treasury_account_id"),input.get("reference"));
  }

  @Transactional(readOnly = true)
  public Object exitSettings() {
    return jsonResult("SELECT public.get_hr_exit_settings()::text");
  }

  @Transactional
  public Object saveExitSettings(Map<String, Object> input) {
    return jsonResult("SELECT public.set_hr_exit_settings(?::jsonb)::text", JSON.writeValueAsString(input));
  }

  @Transactional
  public Object confirmExitSettings() {
    return jsonResult("SELECT public.confirm_hr_exit_settings()::text");
  }

  /** V820 : l'aperçu acquiert d'abord les congés des mois échus (écriture). */
  @Transactional
  public Object exitSettlementPreview(UUID runId, UUID employeeId) {
    return jsonResult("SELECT public.hr_exit_settlement_preview(?,?)::text", employeeId, runId);
  }

  @Transactional
  public UUID prepareExitSettlement(UUID runId, Map<String, Object> input) {
    return jdbc.queryForObject("SELECT public.prepare_hr_exit_settlement(?::uuid,?,?::numeric,?)", UUID.class,
        input.get("employee_id"), runId, input.get("severance_amount"), input.get("reason"));
  }

  @Transactional
  public UUID cancelExitSettlement(UUID id, String reason) {
    return jdbc.queryForObject("SELECT public.cancel_hr_exit_settlement(?,?)", UUID.class, id, reason);
  }

  @Transactional(readOnly = true)
  public Object exitSettlements(UUID runId) {
    return jsonResult("SELECT public.list_hr_exit_settlements(?::uuid)::text", runId);
  }

  @Transactional
  public Object setPayrollSalaryAdvanceLimit(Object maxPctOfBase) {
    return jsonResult("SELECT public.set_payroll_salary_advance_limit(?::numeric)::text", maxPctOfBase);
  }

  @Transactional
  public UUID reversePayrollSalaryAdvance(UUID id, Map<String, Object> input) {
    return jdbc.queryForObject("SELECT public.reverse_payroll_salary_advance(?,?,COALESCE(?::date,CURRENT_DATE))", UUID.class,
        id, input.get("reason"), input.get("reversal_date"));
  }

  @Transactional
  public UUID proposePayrollSalaryAdvanceRecovery(UUID advanceId, UUID runId, Map<String, Object> input) {
    return jdbc.queryForObject("SELECT public.propose_payroll_salary_advance_recovery(?,?,?::numeric,?)", UUID.class,
        advanceId,runId,input.get("amount"),input.get("reason"));
  }

  /** V153 — calendrier des jours fériés de la société. */
  @Transactional(readOnly = true)
  public Object publicHolidays(Integer year) {
    return jsonResult("SELECT public.list_hr_public_holidays(?)::text", year);
  }

  @Transactional
  public UUID savePublicHoliday(Map<String, Object> input) {
    return jdbc.queryForObject("SELECT public.save_hr_public_holiday(?::jsonb)", UUID.class, json(input));
  }

  @Transactional
  public UUID deletePublicHoliday(UUID id) {
    return jdbc.queryForObject("SELECT public.delete_hr_public_holiday(?)", UUID.class, id);
  }

  /** V153 — libre-service salarié (sa fiche, ses demandes, ses soldes ; demandes à approuver comme responsable). */
  @Transactional
  public Object mySelfService() {
    return jsonResult("SELECT public.my_hr_self_service()::text");
  }

  @Transactional
  public UUID submitMyTimeRequest(Map<String, Object> input) {
    Object quantity = input.get("quantity");
    return jdbc.queryForObject("SELECT public.submit_my_time_request(?::uuid, ?::date, ?::date, ?::numeric, ?)", UUID.class,
        input.get("type_id"), input.get("start_date"), input.get("end_date"),
        quantity == null || String.valueOf(quantity).isBlank() ? null : String.valueOf(quantity), input.get("reason"));
  }

  @Transactional
  public UUID cancelMyTimeRequest(UUID id, String reason) {
    return jdbc.queryForObject("SELECT public.cancel_my_time_request(?, ?)", UUID.class, id, reason);
  }

  @Transactional(readOnly = true)
  public Object selfServiceLinks() {
    return jsonResult("SELECT public.list_hr_self_service_links()::text");
  }

  @Transactional
  public UUID setSelfService(UUID employeeId, Object userId, Object approverId) {
    return jdbc.queryForObject("SELECT public.set_hr_employee_self_service(?, ?::uuid, ?::uuid)", UUID.class, employeeId,
        userId == null || String.valueOf(userId).isBlank() ? null : String.valueOf(userId),
        approverId == null || String.valueOf(approverId).isBlank() ? null : String.valueOf(approverId));
  }

  @Transactional
  public Integer accrueLeave(String period) {
    return jdbc.queryForObject("SELECT public.accrue_hr_leave(?)", Integer.class, period);
  }

  @Transactional
  public Long adjustLeave(Map<String, Object> input) {
    return jdbc.queryForObject("SELECT public.adjust_hr_leave_balance(?::uuid, ?::uuid, ?::numeric, ?::date, ?)", Long.class,
        input.get("employee_id"), input.get("type_id"), input.get("quantity") == null ? null : String.valueOf(input.get("quantity")),
        input.get("entry_date"), input.get("note"));
  }

  @Transactional
  public Integer transferTimeToPayroll(UUID runId) {
    return jdbc.queryForObject("SELECT public.transfer_hr_time_to_payroll(?)", Integer.class, runId);
  }

  /** V150 — bases de calcul nommées (salaire de base + rubriques). */
  @Transactional(readOnly = true)
  public Object payrollBases() {
    String result = jdbc.queryForObject("SELECT public.list_payroll_bases()::text", String.class);
    try {
      return JSON.readTree(result == null ? "[]" : result);
    } catch (Exception e) {
      throw new IllegalStateException("Bases de paie illisibles", e);
    }
  }

  @Transactional
  public UUID savePayrollBase(Map<String, Object> input) {
    return jdbc.queryForObject("SELECT public.save_payroll_base(?::jsonb)", UUID.class, json(input));
  }

  /** V150 — essai d'une formule de rubrique avec des valeurs données. */
  @Transactional(readOnly = true)
  public Object tryPayrollFormula(String formula, Object variables) {
    return jdbc.queryForObject("SELECT public.payroll_formula_try(?, ?::jsonb)", Object.class, formula,
        variables == null ? "{}" : json(variables));
  }

  /** V149 — versions datées des règles légales de paie (cotisations comprises). */
  @Transactional(readOnly = true)
  public Object payrollRuleVersions() {
    requirePermission("view_sensitive");
    String result = jdbc.queryForObject("SELECT public.list_payroll_rule_versions()::text", String.class);
    try {
      return JSON.readTree(result == null ? "[]" : result);
    } catch (Exception e) {
      throw new IllegalStateException("Règles de paie illisibles", e);
    }
  }

  @Transactional
  public UUID savePayrollRuleVersion(Map<String, Object> input) {
    return jdbc.queryForObject("SELECT public.save_payroll_rule_version_with_source(?::jsonb)", UUID.class, json(input));
  }

  @Transactional
  public Object validatePayrollRuleVersion(UUID versionId) {
    return jdbc.queryForObject("SELECT public.validate_payroll_rule_version(?)", Object.class, versionId);
  }

  @Transactional
  public UUID archivePayrollRuleVersion(UUID versionId, String reason) {
    return jdbc.queryForObject("SELECT public.archive_payroll_rule_version(?, ?)", UUID.class, versionId, reason);
  }

  @Transactional
  public UUID deletePayrollRuleVersion(UUID versionId) {
    return jdbc.queryForObject("SELECT public.delete_payroll_rule_version(?)", UUID.class, versionId);
  }

  @Transactional(readOnly = true)
  public Map<String, Object> payrollRunAudit(UUID runId, String eventType, int page, int pageSize) {
    requirePermission("view_sensitive");
    requirePermission("audit_payroll");
    int safePage = Math.max(1, page);
    int safeSize = Math.min(100, Math.max(1, pageSize));
    int offset = (safePage - 1) * safeSize;
    String filter = "all".equals(eventType) ? null : eventType;
    Integer total = jdbc.queryForObject(
        "SELECT count(*) FROM public.payroll_run_audit WHERE run_id = ? AND (?::text IS NULL OR event_type = ?)",
        Integer.class, runId, filter, filter);
    List<Map<String, Object>> rows = jdbc.query(
        "SELECT id, tenant_id, run_id, event_type, from_status, to_status, performed_by, created_at, details::text AS details"
            + " FROM public.payroll_run_audit WHERE run_id = ? AND (?::text IS NULL OR event_type = ?)"
            + " ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
        ROW, runId, filter, filter, safeSize, offset);
    return Map.of("rows", rows, "total", total == null ? 0 : total);
  }

  @Transactional(readOnly = true)
  public Map<String, String> payrollPostingAccounts() {
    requirePermission("view_payroll");
    List<Map<String, Object>> rows = jdbc.query(
        "SELECT p.role_code, g.code AS account_code FROM public.tenant_posting_accounts p"
            + " JOIN public.gl_accounts g ON g.id = p.gl_account_id"
            + " WHERE p.role_code LIKE 'PAYROLL_%' ORDER BY p.role_code", ROW);
    Map<String, String> result = new LinkedHashMap<>();
    rows.forEach(row -> result.put(String.valueOf(row.get("role_code")), String.valueOf(row.get("account_code"))));
    return result;
  }

  @Transactional(readOnly = true)
  public boolean hasPermission(String action) {
    Boolean permitted = jdbc.queryForObject("SELECT public.has_hr_perm(auth.uid(), ?)", Boolean.class, action);
    return Boolean.TRUE.equals(permitted);
  }

  private void requirePermission(String action) {
    if (!hasPermission(action)) throw new HrRefusal(org.springframework.http.HttpStatus.FORBIDDEN, "Droit RH insuffisant");
  }

  private static String json(Object value) {
    try {
      return value == null ? "[]" : JSON.writeValueAsString(value);
    } catch (Exception e) {
      throw new IllegalArgumentException("Paramètres RH invalides", e);
    }
  }

  private static Map<String, Object> mapRow(ResultSet rs, int rowNum) throws SQLException {
    ResultSetMetaData metadata = rs.getMetaData();
    Map<String, Object> values = new LinkedHashMap<>();
    for (int column = 1; column <= metadata.getColumnCount(); column++) {
      Object value = rs.getObject(column);
      String label = metadata.getColumnLabel(column);
      // jsonb renvoyé tel quel par une fonction (ex. barème d'une rubrique, V150) : le pilote rend un PGobject,
      // que l'on restitue en JSON (classe lue par son nom : le pilote n'est qu'en portée d'exécution).
      if (value != null && "org.postgresql.util.PGobject".equals(value.getClass().getName())
          && "jsonb".equals(metadata.getColumnTypeName(column))) {
        try {
          value = JSON.readTree(value.toString());
        } catch (Exception ignored) {
          value = value.toString();
        }
      }
      if (value instanceof String json && Set.of("income_tax_bands", "payroll_rules_snapshot", "definition_snapshot", "employee", "details", "before_values", "after_values", "bulk_action_options").contains(label)) {
        try {
          value = JSON.readTree(json);
        } catch (Exception ignored) {
          value = json;
        }
      }
      // SQL DATE is a calendar date, not a timestamp at UTC midnight.
      if (value instanceof java.sql.Date date) value = date.toLocalDate().toString();
      values.put(label, value);
    }
    return values;
  }

  @Transactional(readOnly = true)
  public Object employeeContracts(UUID employeeId) {
    return jsonResult("SELECT public.list_hr_employee_contracts(?)::text",employeeId);
  }
  @Transactional
  public UUID recordEmployeeContract(Map<String,Object> input) {
    return jdbc.queryForObject("SELECT public.record_hr_employee_contract(?::jsonb)",UUID.class,json(input));
  }
  @Transactional(readOnly = true)
  public Object contractSettings() { return jsonResult("SELECT public.get_hr_contract_settings()::text"); }
  @Transactional
  public Object saveContractSettings(Integer days) {
    return jsonResult("SELECT public.set_hr_contract_reminder_days(?)::text",days);
  }
}
