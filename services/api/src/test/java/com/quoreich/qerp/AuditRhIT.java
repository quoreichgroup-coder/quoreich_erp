package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.YearMonth;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * V820, audit de consolidation : paie, conformité et risques. Un test par défaut corrigé.
 * Taux à zéro et barèmes inventés : aucune valeur légale n'est affirmée. Chaque test a sa période et ses salariés.
 */
@SpringBootTest
class AuditRhIT {
  private static final String DB = "qerp_it_audit_rh";
  private static final String T = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String APPROVER = "aaaaaaaa-0810-0000-0000-000000000001";
  private static final String VIEWER = "aaaaaaaa-0810-0000-0000-000000000002";
  private static boolean ready;

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DB, registry);
  }

  @BeforeEach
  void setup() throws Exception {
    if (!ready) {
      PostgresFixture.loadReferenceDatasetOnce(DB);
      PostgresFixture.completeCompanyFixture(DB, T);
      PostgresFixture.applySyscohada(DB, T);
      owner("INSERT INTO auth.users(id) VALUES ('" + APPROVER + "'),('" + VIEWER + "') ON CONFLICT DO NOTHING;"
          + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + APPROVER + "','" + T + "','Approbateur paie'),('" + VIEWER + "','" + T + "','Lecteur')"
          + " ON CONFLICT (id) DO UPDATE SET tenant_id=EXCLUDED.tenant_id;");
      PostgresFixture.grantRoles(DB, ADMIN, "admin", T, APPROVER, "hr_approver", T, VIEWER, "viewer", T);
      owner("INSERT INTO hr_movement_references(tenant_id,kind,code,label) VALUES ('" + T + "','contract_type','cdi','CDI'),('" + T + "','movement_type','salary_change','Salaire'),('"
          + T + "','reason_code','audit','Audit') ON CONFLICT (tenant_id,kind,code) DO NOTHING;"
          + "INSERT INTO hr_movement_references(tenant_id,kind,code,label,bulk_action_field,bulk_action_options) VALUES ('" + T
          + "','movement_type','departure','Départ','status','[{\"value\":\"terminated\",\"label\":\"Sorti\"}]') ON CONFLICT (tenant_id,kind,code)"
          + " DO UPDATE SET bulk_action_field=EXCLUDED.bulk_action_field,bulk_action_options=EXCLUDED.bulk_action_options;"
          + "DELETE FROM hr_payroll_settings WHERE tenant_id='" + T + "';"
          + "INSERT INTO hr_payroll_settings(tenant_id,country_code,currency_code,employee_contribution_pct,employer_contribution_pct,income_tax_bands,rules_effective_from,rules_reference,proration_method)"
          + " VALUES ('" + T + "','BF','XOF',0,0,'[{\"up_to\":null,\"rate_pct\":0}]','2020-01-01','TEST ONLY: zero rates, no legal effect','thirty_days');");
      as(ADMIN, "SELECT confirm_payroll_rules()::text");
      ready = true;
    }
    owner("UPDATE employees SET status='inactive' WHERE tenant_id='" + T + "'");
  }

  @Test
  @DisplayName("régularisation : les variables déjà comptabilisées ne sont ni reprises ni annulées")
  void regularisationNeGardeQueLEcartReel() throws Exception {
    String awa = employee("Awa", 300000), issa = employee("Issa", 300000), prime = component("audit_prime");
    String run = run("2026-08");
    String variable = as(ADMIN, "SELECT create_payroll_run_variable('" + run + "','" + awa + "','" + prime + "',50000,'audit:prime','Prime du mois')::text");
    as(APPROVER, "SELECT decide_payroll_run_variable('" + variable + "',true,NULL)::text");
    post(run);
    assertThat(gross(run, awa)).isEqualTo("350000.00");

    String empty = as(ADMIN, "SELECT create_payroll_regularization('" + run + "','2026-08-31','Contrôle sans écart')::text");
    assertThat(as(ADMIN, "SELECT generate_payroll_lines('" + empty + "')::text")).isEqualTo("0");
    raise(issa, "2026-08-01", 320000);
    assertThat(as(ADMIN, "SELECT generate_payroll_lines('" + empty + "')::text")).isEqualTo("1");
    assertThat(gross(empty, awa)).isNull();
    assertThat(gross(empty, issa)).isEqualTo("20000.00");
  }

  @Test
  @DisplayName("contrepassation : les temps transmis redeviennent à reprendre dans le cycle refait")
  void contrepassationLibereLesTemps() throws Exception {
    String awa = employee("Temps", 300000), pay = component("audit_hs", "quantity_rate", 5000);
    String type = as(ADMIN, "SELECT save_hr_time_type('{\"code\":\"audit_hs\",\"label\":\"Heures sup\",\"kind\":\"overtime\",\"unit\":\"hour\",\"component_id\":\"" + pay + "\"}'::jsonb)::text");
    String request = as(ADMIN, "SELECT submit_hr_time_request('" + awa + "','" + type + "','2026-07-14','2026-07-14',10,'Inventaire')::text");
    as(APPROVER, "SELECT decide_hr_time_request('" + request + "',true)::text");
    String run = run("2026-07");
    assertThat(as(ADMIN, "SELECT transfer_hr_time_to_payroll('" + run + "')::text")).isEqualTo("1");
    post(run);
    String paid = gross(run, awa);
    assertThat(paid).isEqualTo("350000.00");
    as(ADMIN, "SELECT reverse_payroll_run('" + run + "','Erreur de cycle','2026-07-31')::text");
    assertThat(text("SELECT (payroll_run_id IS NULL AND variable_id IS NULL)::text FROM hr_time_requests WHERE id='" + request + "'")).isEqualTo("true");
    String again = run("2026-07");
    assertThat(as(ADMIN, "SELECT transfer_hr_time_to_payroll('" + again + "')::text")).isEqualTo("1");
    post(again);
    assertThat(gross(again, awa)).isEqualTo(paid);
  }

  @Test
  @DisplayName("contrepassation : refusée tant qu'une régularisation approuvée de la période attend")
  void regularisationApprouveeBloqueLaContrepassation() throws Exception {
    String awa = employee("Regul", 300000);
    String run = run("2026-05");
    post(run);
    raise(awa, "2026-05-01", 320000);
    String regularization = as(ADMIN, "SELECT create_payroll_regularization('" + run + "','2026-05-31','Rappel')::text");
    approve(regularization);
    String reverse = "SELECT reverse_payroll_run('" + run + "','Erreur','2026-05-31')::text";
    assertThatThrownBy(() -> as(ADMIN, reverse)).hasMessageContaining("régularisation approuvée");
    as(ADMIN, "SELECT post_payroll_run('" + regularization + "')::text");
    as(ADMIN, "SELECT reverse_payroll_run('" + regularization + "','Erreur','2026-05-31')::text");
    as(ADMIN, reverse);
    assertThat(text("SELECT status FROM payroll_runs WHERE id='" + run + "'")).isEqualTo("reversed");
  }

  @Test
  @DisplayName("solde de tout compte : congés du mois de sortie compris, annulé avec son cycle")
  void soldeDeToutCompte() throws Exception {
    String awa = employee("Sortie", 300000), pay = component("audit_icp");
    String type = as(ADMIN, "SELECT save_hr_time_type('{\"code\":\"audit_cp\",\"label\":\"Congés\",\"kind\":\"leave\",\"unit\":\"day\",\"tracks_balance\":true,"
        + "\"accrual_per_month\":3.1,\"accrual_from\":\"2026-10-01\",\"accrual_prorata\":true}'::jsonb)::text");
    as(ADMIN, "SELECT set_hr_exit_settings('{\"leave_component_id\":\"" + pay + "\",\"leave_daily_divisor\":30,\"leave_type_ids\":[\"" + type + "\"],"
        + "\"rules_reference\":\"TEST ONLY\",\"rules_effective_from\":\"2020-01-01\"}'::jsonb)::text");
    as(APPROVER, "SELECT confirm_hr_exit_settings()::text");
    leave(awa, "2026-10-15");
    String run = run("2026-10");
    // 3,1 jours × 15 / 31 jours de présence.
    assertThat(as(ADMIN, "SELECT trim_scale((hr_exit_settlement_preview('" + awa + "','" + run + "')->>'leave_days')::numeric)::text")).isEqualTo("1.5");
    String settlement = as(ADMIN, "SELECT prepare_hr_exit_settlement('" + awa + "','" + run + "',NULL,'Solde')::text");
    as(APPROVER, "SELECT decide_payroll_run_variable('" + text("SELECT leave_variable_id::text FROM hr_exit_settlements WHERE id='" + settlement + "'") + "',true,NULL)::text");
    post(run);
    String balance = "SELECT trim_scale(sum(quantity))::text FROM hr_leave_ledger WHERE employee_id='" + awa + "' AND type_id='" + type + "'";
    assertThat(text(balance)).isEqualTo("0");
    as(ADMIN, "SELECT reverse_payroll_run('" + run + "','Erreur de cycle','2026-10-31')::text");
    assertThat(text(balance)).isEqualTo("1.5");
    assertThat(text("SELECT status FROM hr_exit_settlements WHERE id='" + settlement + "'")).isEqualTo("cancelled");
    String again = run("2026-10");
    assertThat(as(ADMIN, "SELECT prepare_hr_exit_settlement('" + awa + "','" + again + "',NULL,'Solde refait')::text")).isNotEqualTo(settlement);

    // Mois pas encore échu : l'acquisition n'est pas inscrite, elle est comptée quand même.
    String issa = employee("Futur", 300000);
    YearMonth next = YearMonth.now().plusMonths(1);
    String future = run(next.toString());
    assertThat(text("SELECT count(*)::text FROM hr_leave_ledger WHERE employee_id='" + issa + "' AND period='" + next + "'")).isEqualTo("0");
    leave(issa, next.atDay(15).toString());
    String expected = text("SELECT round(3.1*15/" + next.lengthOfMonth() + ",3)::text");
    String before = text("SELECT COALESCE(sum(quantity),0)::text FROM hr_leave_ledger WHERE employee_id='" + issa + "' AND type_id='" + type + "'");
    String days = as(ADMIN, "SELECT hr_exit_settlement_preview('" + issa + "','" + future + "')->>'leave_days'");
    String acquired = text("SELECT COALESCE(sum(quantity),0)::text FROM hr_leave_ledger WHERE employee_id='" + issa + "' AND type_id='" + type + "'");
    assertThat(before).isEqualTo("0");
    assertThat(new java.math.BigDecimal(days)).isEqualByComparingTo(new java.math.BigDecimal(acquired).add(new java.math.BigDecimal(expected)));
  }

  @Test
  @DisplayName("prorata 30 jours : un changement le 31 ne paie pas un 31e jour")
  void prorataTrenteJours() throws Exception {
    String changed = employee("Change31", 300000), hired = employee("Embauche31", 300000, "2026-12-31"), half = employee("Embauche16", 300000, "2026-12-16");
    raise(changed, "2026-12-31", 330000);
    String run = run("2026-12");
    as(ADMIN, "SELECT generate_payroll_lines('" + run + "')::text");
    assertThat(gross(run, changed)).isEqualTo("300000.00");
    assertThat(gross(run, hired)).as("présent le 31 seulement : un trentième").isEqualTo("10000.00");
    assertThat(gross(run, half)).as("cas normal inchangé").isEqualTo("150000.00");
  }

  @Test
  @DisplayName("avance : plafond sur le salaire du jour, refusée après la sortie")
  void avancesSelonLaSituationDuJour() throws Exception {
    String awa = employee("Baisse", 300000), issa = employee("Parti", 300000);
    raise(awa, "2026-06-01", 100000);
    leave(issa, "2026-06-15");
    as(ADMIN, "SELECT set_payroll_salary_advance_limit(50)::text");
    assertThatThrownBy(() -> as(ADMIN, "SELECT request_payroll_salary_advance('" + awa + "',60000,'Avance')::text")).hasMessageContaining("Plafond");
    assertThat(as(ADMIN, "SELECT request_payroll_salary_advance('" + awa + "',50000,'Avance')::text")).isNotNull();
    assertThatThrownBy(() -> as(ADMIN, "SELECT request_payroll_salary_advance('" + issa + "',10000,'Avance')::text")).hasMessageContaining("Salarié actif introuvable");
  }

  @Test
  @DisplayName("registre de paie : message de période lisible")
  void messageDuRegistre() {
    assertThatThrownBy(() -> as(ADMIN, "SELECT list_payroll_register('2026-12','2026-01')::text")).hasMessageContaining("Période de rapport invalide");
  }

  @Test
  @DisplayName("conformité : un test ancien n'écrase pas l'état, une preuve ne se supprime pas")
  void preuvesDeConformite() throws Exception {
    String framework = UUID.randomUUID().toString(), control = UUID.randomUUID().toString(), free = UUID.randomUUID().toString();
    owner("INSERT INTO compliance_frameworks(id,tenant_id,name) VALUES ('" + framework + "','" + T + "','Référentiel audit');"
        + "INSERT INTO compliance_controls(id,tenant_id,framework_id,control_code,title) VALUES ('" + control + "','" + T + "','" + framework + "','AUD-1','Contrôle testé'),('"
        + free + "','" + T + "','" + framework + "','AUD-2','Contrôle libre');");
    as(ADMIN, "SELECT compliance_record_test('" + control + "','2026-12-20','pass')::text");
    as(ADMIN, "SELECT compliance_record_test('" + control + "','2026-11-20','fail',_notes=>'Saisie tardive')::text");
    assertThat(text("SELECT status||'|'||last_tested_at::date FROM compliance_controls WHERE id='" + control + "'")).isEqualTo("effective|2026-12-20");
    assertThat(text("SELECT count(*)::text FROM compliance_test_logs WHERE control_id='" + control + "'")).isEqualTo("2");
    assertThatThrownBy(() -> as(ADMIN, "DELETE FROM compliance_controls WHERE id='" + control + "' RETURNING id::text")).hasMessageContaining("désactiver");
    assertThatThrownBy(() -> as(ADMIN, "DELETE FROM compliance_frameworks WHERE id='" + framework + "' RETURNING id::text")).hasMessageContaining("désactiver");
    assertThat(as(ADMIN, "DELETE FROM compliance_controls WHERE id='" + free + "' RETURNING id::text")).isEqualTo(free);
  }

  @Test
  @DisplayName("risques : résiduel complet, échelle réduite sans blocage, évaluation conservée")
  void risques() throws Exception {
    String risk = UUID.randomUUID().toString(), free = UUID.randomUUID().toString();
    owner("INSERT INTO risk_register(id,tenant_id,risk_code,title,category,created_by) VALUES ('" + risk + "','" + T + "','AUD-R1','Risque évalué','Opérationnel','" + ADMIN + "'),('"
        + free + "','" + T + "','AUD-R2','Risque libre','Opérationnel','" + ADMIN + "');");
    assertThatThrownBy(() -> as(ADMIN, "SELECT risk_assess('" + risk + "',5,5,2,NULL)::text")).hasMessageContaining("résiduel");
    as(ADMIN, "SELECT risk_assess('" + risk + "',5,5,2,2)::text");
    owner("INSERT INTO risk_settings(tenant_id,scale_max,medium_from,high_from,critical_from,appetite_score) VALUES ('" + T + "',4,3,6,10,6)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET scale_max=4,medium_from=3,high_from=6,critical_from=10,appetite_score=6");
    assertThat(as(ADMIN, "UPDATE risk_register SET title='Risque renommé' WHERE id='" + risk + "' RETURNING title")).isEqualTo("Risque renommé");
    assertThatThrownBy(() -> as(ADMIN, "SELECT risk_assess('" + risk + "',5,5,2,2)::text")).hasMessageContaining("échelle");
    assertThatThrownBy(() -> as(ADMIN, "DELETE FROM risk_register WHERE id='" + risk + "' RETURNING id::text")).hasMessageContaining("clôturer");
    assertThat(as(ADMIN, "DELETE FROM risk_register WHERE id='" + free + "' RETURNING id::text")).isEqualTo(free);
  }

  @Test
  @DisplayName("journaux des rôles : écrits par les fonctions, lus par droit")
  void journauxDesRoles() throws Exception {
    as(ADMIN, "SELECT assign_hr_role('" + VIEWER + "','payroll_officer','assign','Audit')::text");
    as(ADMIN, "SELECT assign_hr_role('" + VIEWER + "','payroll_officer','revoke','Audit')::text");
    String count = "SELECT count(*)::text FROM hr_role_audit WHERE target_user_id='" + VIEWER + "'";
    assertThat(as(ADMIN, count)).isEqualTo("2");
    assertThat(as(VIEWER, count)).isEqualTo("0");
    for (String insert : new String[] {
        "INSERT INTO hr_role_audit(tenant_id,performed_by,target_user_id,role,action) VALUES ('" + T + "',auth.uid(),auth.uid(),'hr_admin','assign') RETURNING id::text",
        "INSERT INTO risk_role_audit(tenant_id,actor_user_id,target_user_id,role,action) VALUES ('" + T + "',auth.uid(),auth.uid(),'risk_admin','assign') RETURNING id::text"}) {
      assertThatThrownBy(() -> as(ADMIN, insert)).hasMessageContaining("permission denied");
    }
  }

  // ── Aides ────────────────────────────────────────────────────────────────

  private static String employee(String name, long base) {
    return employee(name, base, "2020-01-01");
  }

  private static String employee(String name, long base, String hired) {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO employees(id,tenant_id,matricule,first_name,last_name,contract_type,hire_date,base_salary,currency,status,payment_method) VALUES ('" + id + "','" + T
        + "','AUD-" + id.substring(0, 8) + "','" + name + "','Audit','cdi','" + hired + "'," + base + ",'XOF','active','cash')");
    return id;
  }

  private static void raise(String employee, String from, long base) {
    owner("INSERT INTO employee_movements(tenant_id,employee_id,movement_type,effective_date,reason_code,reason,before_values,after_values,status,created_by,decided_by,decided_at) VALUES ('"
        + T + "','" + employee + "','salary_change','" + from + "','audit','Audit','{}','{\"base_salary\":" + base + "}','approved','" + ADMIN + "','" + APPROVER + "',now())");
  }

  private static void leave(String employee, String lastDay) throws SQLException {
    String from = java.time.LocalDate.parse(lastDay).plusDays(1).toString();
    String movement = as(ADMIN, "SELECT create_employee_movement('" + employee + "','departure','" + from + "','audit','Départ','{\"status\":\"terminated\",\"end_date\":\"" + lastDay + "\"}'::jsonb)::text");
    as(APPROVER, "SELECT approve_employee_movement('" + movement + "','Accord')::text");
  }

  private static String component(String code) throws SQLException {
    return component(code, "fixed", 1);
  }

  private static String component(String code, String method, int amount) throws SQLException {
    return as(ADMIN, "SELECT save_hr_payroll_component('{\"code\":\"" + code + "\",\"label\":\"" + code + "\",\"kind\":\"earning\",\"calculation_method\":\"" + method + "\",\"amount\":" + amount + ","
        + "\"effective_from\":\"2020-01-01\",\"gl_account_code\":\"661\",\"prorated\":false}'::jsonb)::text");
  }

  private static String run(String period) throws SQLException {
    return as(ADMIN, "SELECT create_payroll_run('" + period + "','" + YearMonth.parse(period).atEndOfMonth() + "')::text");
  }

  private static void approve(String run) throws SQLException {
    as(ADMIN, "SELECT generate_payroll_lines('" + run + "')::text");
    as(APPROVER, "SELECT precheck_payroll_run('" + run + "')::text");
    as(APPROVER, "SELECT approve_payroll_run('" + run + "')::text");
  }

  private static void post(String run) throws SQLException {
    approve(run);
    as(ADMIN, "SELECT post_payroll_run('" + run + "')::text");
  }

  private static String gross(String run, String employee) {
    return text("SELECT gross::text FROM payroll_lines WHERE run_id='" + run + "' AND employee_id='" + employee + "'");
  }

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), sql);
  }

  private static String text(String sql) {
    return PostgresFixture.textAsAdmin(DB, sql);
  }

  private static String as(String actor, String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement p = c.prepareStatement("SELECT set_config('request.jwt.claims',?,true)")) {
        p.setString(1, "{\"sub\":\"" + actor + "\",\"role\":\"authenticated\"}");
        p.execute();
      }
      try (Statement s = c.createStatement(); ResultSet r = s.executeQuery(sql)) {
        String value = r.next() ? r.getString(1) : null;
        c.commit();
        return value;
      } catch (SQLException e) {
        c.rollback();
        throw e;
      }
    }
  }
}
