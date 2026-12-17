package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import java.sql.*;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** V213: SQL source of truth shared by Java and Supabase. No regulatory rates. */
@SpringBootTest
class PayrollPreparationIT {
  private static final String DB = "qerp_it_payroll_preparation";
  private String T, U;
  private static final ObjectMapper JSON = new ObjectMapper();
  private String run, employee, component, quantity;
  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }
  @BeforeEach void setup() throws Exception {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    T = id(); U = id(); owner("INSERT INTO tenants(id,name) VALUES ('"+T+"','Préparation test'); INSERT INTO auth.users(id) VALUES ('"+U+"'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"+U+"','"+T+"','Préparateur')"); PostgresFixture.grantRoles(DB, U, "admin", T); PostgresFixture.completeCompanyFixture(DB, T);
    owner("INSERT INTO hr_movement_references(tenant_id,kind,code,label) VALUES ('"+T+"','contract_type','cdi','CDI'),('"+T+"','department','finance','Finance'),('"+T+"','movement_type','departure','Départ'),('"+T+"','movement_type','salary_change','Salaire'),('"+T+"','reason_code','termination','Fin de contrat'),('"+T+"','reason_code','promotion','Promotion') ON CONFLICT DO NOTHING");
    employee = employee("2038-05-01");
    run = id();
    owner("INSERT INTO payroll_runs(id,tenant_id,period,pay_date,status,created_by) VALUES ('"+run+"','"+T+"','2038-05','2038-05-28','draft','"+U+"')");
    component = component("fixed", "2030-01-01", null);
    quantity = component("quantity_rate", "2030-01-01", null);
  }
  @Test void eligibilityUsesPresenceRatherThanCurrentStatusAndWorksForRegularization() throws Exception {
    String future = employee("2038-06-01"), departed = employee("2030-01-01");
    owner("INSERT INTO employee_movements(tenant_id,employee_id,movement_type,effective_date,reason_code,reason,before_values,after_values,status,created_by,decided_by,decided_at) VALUES ('"+T+"','"+departed+"','departure','2038-05-11','termination','Test','{\"status\":\"active\"}','{\"status\":\"inactive\",\"end_date\":\"2038-05-10\"}','approved','"+U+"','"+U+"',now())");
    owner("UPDATE employees SET status='inactive',end_date='2038-05-10' WHERE id='"+departed+"'");
    JsonNode p = call("SELECT payroll_preparation('"+run+"')");
    assertThat(p.path("employees").toString()).contains(departed, employee).doesNotContain(future);
    owner("UPDATE payroll_runs SET run_kind='regularization',regularizes_run_id='"+run+"' WHERE id='"+run+"'");
    assertThat(call("SELECT payroll_preparation('"+run+"')").path("employees").toString()).contains(departed).doesNotContain(future);
    assertThatThrownBy(() -> batch("[{\"employee_id\":\""+future+"\",\"component_id\":\""+component+"\",\"amount\":1,\"reason\":\"Test\"}]", true)).hasMessageContaining("Lot invalide");
  }
  @Test void previewDoesNotWriteAndApplyReusesExistingApprovalWorkflow() throws Exception {
    String row = rows(employee, component, "amount", "25.5", "source-A");
    JsonNode preview = batch(row, false);
    assertThat(preview.path("valid").asInt()).isEqualTo(1);
    assertThat(count()).isEqualTo("0");
    JsonNode applied = batch(row, true);
    assertThat(applied.path("created").asInt()).isEqualTo(1);
    String variable = applied.path("rows").get(0).path("variable_id").asString();
    assertThat(observe("SELECT status||'|'||value_kind FROM payroll_run_variables WHERE id='"+variable+"'")).isEqualTo("pending|amount");
    assertThatThrownBy(() -> as(U, "SELECT decide_payroll_run_variable('"+variable+"',true,null)")).hasMessageContaining("propre variable");
    String approver = id(); owner("INSERT INTO auth.users(id) VALUES ('"+approver+"'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"+approver+"','"+T+"','Approbateur')");
    PostgresFixture.grantRoles(DB, approver, "hr_approver", T);
    as(approver, "SELECT decide_payroll_run_variable('"+variable+"',true,null)");
    assertThat(observe("SELECT status FROM payroll_run_variables WHERE id='"+variable+"'")).isEqualTo("approved");
  }
  @Test void identicalReimportReturnsSameIdAndChangedSourceIsConflictWithoutOverwrite() throws Exception {
    String row = rows(employee, component, "amount", "25", "source-B");
    JsonNode first = batch(row,true), second = batch(row,true);
    assertThat(second.path("created").asInt()).isZero(); assertThat(second.path("existing").asInt()).isEqualTo(1);
    assertThat(second.path("rows").get(0).path("variable_id")).isEqualTo(first.path("rows").get(0).path("variable_id"));
    JsonNode conflict = batch(row.replace("\"25\"", "\"26\""), false);
    assertThat(conflict.path("invalid").asInt()).isEqualTo(1); assertThat(conflict.path("rows").get(0).path("errors").toString()).contains("conflit");
    assertThatThrownBy(() -> batch(row.replace("\"25\"", "\"26\""), true)).hasMessageContaining("Lot invalide");
    assertThat(count()).isEqualTo("1"); assertThat(observe("SELECT amount::text FROM payroll_run_variables WHERE run_id='"+run+"'")).isEqualTo("25.00");
  }
  @Test void quantityIsExplicitAndMonetaryValueCannotBeSilentlyConvertedToQuantity() throws Exception {
    assertThat(batch(rows(employee,quantity,"amount","12.5","Q1"),false).path("invalid").asInt()).isEqualTo(1);
    JsonNode applied = batch(rows(employee,quantity,"quantity","12,5","Q1"),true);
    assertThat(applied.path("rows").get(0).path("value_kind").asString()).isEqualTo("quantity");
    assertThat(observe("SELECT amount::text||'|'||value_kind FROM payroll_run_variables WHERE run_id='"+run+"'")).isEqualTo("12.50|quantity");
  }
  @Test void invalidRowsRollbackWholeConfirmationAndDuplicateReferencesAreReportedPerLine() throws Exception {
    String a = rows(employee,component,"amount","25","DUP");
    String b = rows(employee,component,"amount","0","BAD");
    String mixed = a.substring(0,a.length()-1)+","+b.substring(1);
    assertThat(batch(mixed,false).path("invalid").asInt()).isEqualTo(1);
    assertThatThrownBy(() -> batch(mixed,true)).hasMessageContaining("Lot invalide"); assertThat(count()).isEqualTo("0");
    assertThat(batch(a.substring(0,a.length()-1)+","+a.substring(1),false).path("invalid").asInt()).isEqualTo(2);
  }
  @Test void componentDatesMustOverlapActualPresenceAndIndividualCreationCannotBypassEligibility() throws Exception {
    String expired = component("fixed","2030-01-01","2038-04-30"), late = component("fixed","2038-05-20",null);
    String early = employee("2030-01-01"); owner("UPDATE employees SET end_date='2038-05-10' WHERE id='"+early+"'");
    assertThat(batch(rows(employee,expired,"amount","25","E"),false).path("invalid").asInt()).isEqualTo(1);
    assertThat(batch(rows(early,late,"amount","25","L"),false).path("invalid").asInt()).isEqualTo(1);
    String future = employee("2038-06-01");
    assertThatThrownBy(() -> as(U,"SELECT create_payroll_run_variable('"+run+"','"+future+"','"+component+"',25,'X','Test')")).hasMessageContaining("Variable de paie invalide");
    as(U,"SELECT create_payroll_run_variable('"+run+"','"+employee+"','"+component+"',25,'','Test')");
    assertThat(observe("SELECT source_key FROM payroll_run_variables WHERE run_id='"+run+"'")).startsWith("manual:");
  }
  @Test void tenantIsolationAndSensitivePermissionApplyToBothRpcs() throws Exception {
    assertThatThrownBy(() -> as(PostgresFixture.BETA_USER,"SELECT payroll_preparation('"+run+"')")).isInstanceOf(SQLException.class);
    String clerk=id(); owner("INSERT INTO auth.users(id) VALUES ('"+clerk+"'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"+clerk+"','"+T+"','Consultation')");
    PostgresFixture.grantRoles(DB, clerk, "hr_clerk", T);
    assertThatThrownBy(() -> as(clerk,"SELECT payroll_preparation('"+run+"')")).isInstanceOfSatisfying(SQLException.class,e -> assertThat(e.getSQLState()).isEqualTo("42501"));
    assertThatThrownBy(() -> as(clerk,"SELECT prepare_payroll_variables('"+run+"','[]',true)")).isInstanceOfSatisfying(SQLException.class,e -> assertThat(e.getSQLState()).isEqualTo("42501"));
  }
  @Test void generatedSourcesAreStableAndResolvedFromTenantMatriculeAndComponentCode() throws Exception {
    String row="[{\"matricule\":\"P-"+employee+"\",\"component_code\":\"C-"+component+"\",\"amount\":25,\"reason\":\"Test\"}]";
    JsonNode p=batch(row,false); assertThat(p.path("valid").asInt()).isEqualTo(1);
    assertThat(p.path("rows").get(0).path("source_key").asString()).isEqualTo("prep:"+employee+":"+component);
    batch(row,true); assertThat(batch(row,true).path("existing").asInt()).isEqualTo(1);
    assertThat(call("SELECT payroll_preparation('"+run+"')").path("anomalies").toString()).contains("pending_variables");
  }
  @Test void futureApprovedSalaryRestoresHistoricalStateAndIgnoresPendingAndRejectedMovements() throws Exception {
    owner("UPDATE employees SET base_salary=2000 WHERE id='"+employee+"'");
    owner("INSERT INTO employee_movements(tenant_id,employee_id,movement_type,effective_date,reason_code,reason,before_values,after_values,status,created_by,decided_by,decided_at) VALUES ('"+T+"','"+employee+"','salary_change','2038-06-01','promotion','Test','{\"base_salary\":1000}','{\"base_salary\":2000}','approved','"+U+"','"+U+"',now()),('"+T+"','"+employee+"','salary_change','2038-05-20','promotion','Test','{\"base_salary\":777}','{\"base_salary\":888}','rejected','"+U+"','"+U+"',now())");
    owner("INSERT INTO employee_movements(tenant_id,employee_id,movement_type,effective_date,reason_code,reason,before_values,after_values,status,created_by) VALUES ('"+T+"','"+employee+"','salary_change','2038-05-15','promotion','Test','{\"base_salary\":111}','{\"base_salary\":222}','pending','"+U+"')");
    owner("INSERT INTO hr_payroll_settings(tenant_id,country_code,currency_code,employee_contribution_pct,employer_contribution_pct,income_tax_bands,rules_effective_from,rules_reference) VALUES ('"+T+"','BF','XOF',0,0,'[{\"up_to\":null,\"rate_pct\":0}]','2030-01-01','Test non reglementaire, taux nuls')");
    as(U,"SELECT confirm_payroll_rules()");
    assertThat(as(U,"SELECT generate_payroll_lines('"+run+"')")).isEqualTo("1");
    assertThat(observe("SELECT gross::text FROM payroll_lines WHERE run_id='"+run+"' AND employee_id='"+employee+"'")).isEqualTo("1000.00");
  }
  @Test void emptyOppositeValueColumnInExcelTemplateDoesNotChangeNature() throws Exception {
    String row=rows(employee,component,"amount","25","TEMPLATE").replace("\"reason\":", "\"quantity\":\"\",\"reason\":");
    assertThat(batch(row,false).path("valid").asInt()).isEqualTo(1);
    String quantityRow=rows(employee,quantity,"quantity","12.5","HOURS").replace("\"reason\":", "\"amount\":\"\",\"reason\":");
    assertThat(batch(quantityRow,false).path("valid").asInt()).isEqualTo(1);
  }
  @Test void confirmationRevalidatesAStaleSimulationWithoutPartialWrites() throws Exception {
    String row=rows(employee,component,"amount","25","CHANGED");
    assertThat(batch(row,false).path("valid").asInt()).isEqualTo(1);
    as(U,"SELECT create_payroll_run_variable('"+run+"','"+employee+"','"+component+"',26,'CHANGED','Another preparation')");
    assertThatThrownBy(() -> batch(row,true)).hasMessageContaining("Lot invalide");
    assertThat(count()).isEqualTo("1");
    assertThat(observe("SELECT amount::text FROM payroll_run_variables WHERE run_id='"+run+"'")).isEqualTo("26.00");
  }
  private String rows(String e,String c,String kind,String value,String source) { return "[{\"employee_id\":\""+e+"\",\"component_id\":\""+c+"\",\""+kind+"\":\""+value+"\",\"source_key\":\""+source+"\",\"reason\":\"Test\"}]"; }
  private JsonNode batch(String rows,boolean confirm) throws Exception { return call("SELECT prepare_payroll_variables('"+run+"','"+rows.replace("'","''")+"'::jsonb,"+confirm+")"); }
  private JsonNode call(String sql) throws Exception { return JSON.readTree(as(U,sql)); }
  private String count() { return observe("SELECT count(*) FROM payroll_run_variables WHERE run_id='"+run+"'"); }
  private String employee(String hire) { String e=id(); owner("INSERT INTO employees(id,tenant_id,matricule,first_name,last_name,contract_type,department,hire_date,base_salary,currency,status) VALUES ('"+e+"','"+T+"','P-"+e+"','Awa','Test','CDI','Finance','"+hire+"',1000,'XOF','active')"); return e; }
  private String component(String method,String from,String to) { String c=id(); owner("INSERT INTO hr_payroll_components(id,tenant_id,code,label,kind,calculation_method,amount,effective_from,effective_to) VALUES ('"+c+"','"+T+"','C-"+c+"','Test','earning','"+method+"',100,'"+from+"',"+(to==null?"null":"'"+to+"'")+")"); return c; }
  private static String id() { return UUID.randomUUID().toString(); }
  private static void owner(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB),sql); }
  private static String observe(String sql) { try(var c=DriverManager.getConnection(PostgresFixture.urlOf(DB),PostgresFixture.ADMIN_USER,PostgresFixture.ADMIN_PASSWORD);var s=c.createStatement();var r=s.executeQuery(sql)) { return r.next()?r.getString(1):null; } catch(SQLException e) { throw new IllegalStateException(e); } }
  private static String as(String user,String sql) throws SQLException { try(var c=DriverManager.getConnection(PostgresFixture.urlOf(DB),PostgresFixture.API_USER,PostgresFixture.API_PASSWORD)) { c.setAutoCommit(false); try(var p=c.prepareStatement("SELECT set_config('request.jwt.claims',?,true)")) { p.setString(1,"{\"sub\":\""+user+"\",\"role\":\"authenticated\"}");p.execute(); } try(var s=c.createStatement();var r=s.executeQuery(sql)) {String value=r.next()?r.getString(1):null;c.commit();return value;} catch(SQLException e){c.rollback();throw e;} } }
}
