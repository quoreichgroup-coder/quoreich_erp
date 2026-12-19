package com.quoreich.qerp;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.*;
import java.time.YearMonth;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * MVP-15 (V326): exit settlement. Company rules (divisor, leave method, seniority bands, base months, entitled exit
 * reasons, source text, effective date) validated by a second person; untaken leave and severance computed from them,
 * a typed severance is an override; variables approved by a second person; leave ledger debited at posting and
 * credited back at reversal.
 * Synthetic data and rates: no statutory value is asserted.
 */
@SpringBootTest
class PayrollExitPayoutIT {
  static final String DB="qerp_it_payroll_exit_payout";
  static final String T=PostgresFixture.ALPHA_TENANT;
  static final String ADMIN=PostgresFixture.ALPHA_USER;
  static final String APPROVER="aaaaaaaa-0320-0000-0000-000000000005";
  @DynamicPropertySource static void properties(DynamicPropertyRegistry r){PostgresFixture.configureContext(DB,r);}

  @Test void untakenLeaveAndSeveranceThroughFinalPayroll() throws Exception {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.completeCompanyFixture(DB,T);
    PostgresFixture.applySyscohada(DB,T);
    PostgresFixture.grantRoles(DB,ADMIN,"admin",T);
    owner("INSERT INTO auth.users(id) VALUES ('"+APPROVER+"') ON CONFLICT DO NOTHING;"
      +"INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"+APPROVER+"','"+T+"','Approver payout') ON CONFLICT DO NOTHING;");
    PostgresFixture.grantRoles(DB,APPROVER,"hr_approver",T);
    owner("INSERT INTO hr_movement_references(tenant_id,kind,code,label) VALUES "
      +"('"+T+"','contract_type','cdi','CDI'),('"+T+"','movement_type','departure','Depart'),('"+T+"','reason_code','termination','Fin emploi') ON CONFLICT (tenant_id,kind,code) DO NOTHING;"
      +"UPDATE employees SET status='inactive' WHERE tenant_id='"+T+"';"
      +"DELETE FROM hr_payroll_settings WHERE tenant_id='"+T+"';"
      +"INSERT INTO hr_payroll_settings(tenant_id,country_code,currency_code,employee_contribution_pct,employer_contribution_pct,income_tax_bands,rules_effective_from,rules_reference,proration_method)"
      +"VALUES ('"+T+"','BF','XOF',0,0,'[{\"up_to\":null,\"rate_pct\":0}]','2020-01-01','TEST ONLY: zero rates, no legal effect','calendar_days');");
    owner("UPDATE hr_movement_references SET bulk_action_field='status',bulk_action_options='[{\"value\":\"terminated\",\"label\":\"Sorti\"}]' WHERE tenant_id='"+T+"' AND kind='movement_type' AND code='departure'");
    as(ADMIN,"SELECT confirm_payroll_rules()::text");

    YearMonth month=YearMonth.now().minusMonths(1);
    String start=month.atDay(1).toString(), end=month.atEndOfMonth().toString();
    String employee=UUID.randomUUID().toString(), stayer=UUID.randomUUID().toString();
    long base=month.lengthOfMonth()*10000L;
    owner("INSERT INTO employees(id,tenant_id,matricule,first_name,last_name,contract_type,hire_date,base_salary,currency,status,payment_method) VALUES "
      +"('"+employee+"','"+T+"','STC-"+employee.substring(0,8)+"','Awa','Solde','cdi','2020-01-01',"+base+",'XOF','active','cash'),"
      +"('"+stayer+"','"+T+"','STC-"+stayer.substring(0,8)+"','Issa','Reste','cdi','2020-01-01',"+base+",'XOF','active','cash');");

    String leave=as(ADMIN,"SELECT save_hr_time_type('{\"code\":\"stc_leave\",\"label\":\"Conges payes\",\"kind\":\"leave\",\"unit\":\"day\",\"count_method\":\"calendar\",\"tracks_balance\":true,\"include_public_holidays\":true}'::jsonb)::text");
    as(ADMIN,"SELECT adjust_hr_leave_balance('"+employee+"','"+leave+"',5,'"+start+"','Ouverture de test')::text");
    String request=as(ADMIN,"SELECT submit_hr_time_request('"+employee+"','"+leave+"','"+start+"','"+month.atDay(2)+"',2,'Conge pris avant depart')::text");
    as(APPROVER,"SELECT decide_hr_time_request('"+request+"',true)::text");

    String leaveComp=component("stc_leave_pay"), severanceComp=component("stc_severance");
    String run=as(ADMIN,"SELECT create_payroll_run('"+month+"','"+end+"')::text");

    // Nothing is paid before the company chooses its own rule.
    assertThat(as(ADMIN,"SELECT hr_exit_settlement_preview('"+employee+"','"+run+"')->'issues'->>0")).contains("no_exit_date");
    assertThat(as(ADMIN,"SELECT hr_exit_settlement_preview('"+employee+"','"+run+"')::text")).contains("exit_rules_missing");
    assertThatThrownBy(()->as(ADMIN,"SELECT set_hr_exit_settings('{\"leave_component_id\":\""+leaveComp+"\",\"leave_type_ids\":[\""+leave+"\"]}'::jsonb)::text"))
      .hasMessageContaining("nombre de jours");
    assertThatThrownBy(()->as(ADMIN,"SELECT set_hr_exit_settings('{\"leave_component_id\":\""+leaveComp+"\",\"leave_daily_divisor\":30}'::jsonb)::text"))
      .hasMessageContaining("type de congé");
    assertThatThrownBy(()->as(APPROVER,"SELECT set_hr_exit_settings('{}'::jsonb)::text")).isInstanceOf(SQLException.class);
    String rules="\"leave_component_id\":\""+leaveComp+"\",\"leave_daily_divisor\":30,\"leave_type_ids\":[\""+leave+"\"],"
      +"\"leave_method\":\"best_of_tenth\",\"leave_tenth_months\":12,\"severance_component_id\":\""+severanceComp+"\",\"severance_base_months\":12,"
      +"\"severance_reason_codes\":[\"termination\"]";
    String bands="\"severance_bands\":[{\"from_years\":0,\"to_years\":5,\"rate_pct\":25},{\"from_years\":5,\"to_years\":null,\"rate_pct\":30}]";
    assertThatThrownBy(()->as(ADMIN,"SELECT set_hr_exit_settings('{"+rules+","+bands+"}'::jsonb)::text")).hasMessageContaining("texte de référence");
    String source="\"rules_reference\":\"TEST ONLY: synthetic bands, no legal effect\",\"rules_effective_from\":\"2020-01-01\"";
    assertThatThrownBy(()->as(ADMIN,"SELECT set_hr_exit_settings('{"+rules+","+source+",\"severance_bands\":[{\"from_years\":1,\"rate_pct\":25}]}'::jsonb)::text"))
      .hasMessageContaining("tranche 1");
    assertThatThrownBy(()->as(ADMIN,"SELECT set_hr_exit_settings('{"+rules+","+source+",\"severance_reason_codes\":[\"unknown\"],"+bands+"}'::jsonb)::text"))
      .hasMessageContaining("Motifs de sortie");
    as(ADMIN,"SELECT set_hr_exit_settings('{"+rules+","+source+","+bands+"}'::jsonb)::text");
    assertThat(as(ADMIN,"SELECT get_hr_exit_settings()->>'leave_daily_divisor'")).isEqualTo("30.00");
    // Second-person validation: never the author, any change clears it.
    assertThat(as(ADMIN,"SELECT hr_exit_settlement_preview('"+employee+"','"+run+"')::text")).contains("exit_rules_not_validated");
    assertThatThrownBy(()->as(ADMIN,"SELECT confirm_hr_exit_settings()::text")).hasMessageContaining("autre personne");
    as(APPROVER,"SELECT confirm_hr_exit_settings()::text");
    assertThat(as(ADMIN,"SELECT get_hr_exit_settings()->>'validated_by'")).isEqualTo(APPROVER);

    // No approved departure: preparation refused.
    assertThatThrownBy(()->as(ADMIN,"SELECT prepare_hr_exit_settlement('"+stayer+"','"+run+"',1000,'Sans depart')::text"))
      .hasMessageContaining("fin d'emploi");

    String movement=as(ADMIN,"SELECT create_employee_movement('"+employee+"','departure','"+month.atDay(16)+"','termination','Depart de recette',"
      +"'{\"status\":\"terminated\",\"end_date\":\""+month.atDay(15)+"\"}'::jsonb)::text");
    as(APPROVER,"SELECT approve_employee_movement('"+movement+"','Depart approuve')::text");

    BigDecimal rate=BigDecimal.valueOf(base).divide(BigDecimal.valueOf(30),2,RoundingMode.HALF_UP);
    BigDecimal leaveAmount=rate.multiply(BigDecimal.valueOf(3)).setScale(2,RoundingMode.HALF_UP);
    assertThat(as(ADMIN,"SELECT trim_scale((p->>'leave_days')::numeric)::text||'|'||(p->>'daily_rate')||'|'||(p->>'leave_amount')||'|'||(p->>'exit_date') FROM hr_exit_settlement_preview('"+employee+"','"+run+"') p"))
      .isEqualTo("3|"+rate+"|"+leaveAmount+"|"+month.atDay(15));
    // No posted payroll in the reference period: tenth not computable, base salary used for severance.
    String preview="SELECT hr_exit_settlement_preview('"+employee+"','"+run+"')";
    assertThat(as(ADMIN,preview+"::text")).contains("tenth_unavailable").contains("severance_base_fallback");
    assertThat(as(ADMIN,"SELECT (p->>'exit_reason_code')||'|'||jsonb_array_length(p->'severance_detail') FROM "+preview.substring(7)+" p"))
      .isEqualTo("termination|2");
    assertThat(new BigDecimal(as(ADMIN,"SELECT p->>'severance_base' FROM "+preview.substring(7)+" p"))).isEqualByComparingTo(BigDecimal.valueOf(base));
    // Severance = base × Σ(years in band × rate): 5 years at 25 % + the rest at 30 %.
    BigDecimal years=new BigDecimal(as(ADMIN,"SELECT p->>'severance_years' FROM "+preview.substring(7)+" p"));
    BigDecimal computed=BigDecimal.valueOf(base).multiply(BigDecimal.valueOf(5).multiply(new BigDecimal("0.25"))
      .add(years.subtract(BigDecimal.valueOf(5)).multiply(new BigDecimal("0.30")))).setScale(2,RoundingMode.HALF_UP);
    assertThat(new BigDecimal(as(ADMIN,"SELECT p->>'severance_amount' FROM "+preview.substring(7)+" p"))).isEqualByComparingTo(computed);

    // PMV-01 (V335): minimum seniority and year counting are company settings; each change needs a new validation.
    String rulesAndSource="{"+rules+","+source+","+bands;
    assertThatThrownBy(()->as(ADMIN,"SELECT set_hr_exit_settings('"+rulesAndSource+",\"severance_year_counting\":\"weeks\"}'::jsonb)::text"))
      .hasMessageContaining("Décompte");
    assertThatThrownBy(()->as(ADMIN,"SELECT set_hr_exit_settings('"+rulesAndSource+",\"severance_min_years\":0}'::jsonb)::text"))
      .hasMessageContaining("Ancienneté minimale");
    assertThatThrownBy(()->as(ADMIN,"SELECT set_hr_exit_settings('{"+rules+","+source+",\"severance_min_years\":1}'::jsonb)::text"))
      .hasMessageContaining("barème");
    java.time.Period seniority=java.time.Period.between(java.time.LocalDate.parse("2020-01-01"),month.atDay(15).plusDays(1));
    as(ADMIN,"SELECT set_hr_exit_settings('"+rulesAndSource+",\"severance_year_counting\":\"completed_years\",\"severance_min_years\":1}'::jsonb)::text");
    assertThat(as(ADMIN,preview+"::text")).contains("exit_rules_not_validated");
    as(APPROVER,"SELECT confirm_hr_exit_settings()::text");
    assertThat(as(ADMIN,"SELECT (s->>'severance_year_counting')||'|'||(s->>'severance_min_years') FROM get_hr_exit_settings() s")).isEqualTo("completed_years|1.00");
    BigDecimal whole=BigDecimal.valueOf(seniority.getYears());
    assertThat(new BigDecimal(as(ADMIN,"SELECT p->>'severance_years' FROM "+preview.substring(7)+" p"))).isEqualByComparingTo(whole);
    assertThat(new BigDecimal(as(ADMIN,"SELECT p->>'severance_seniority' FROM "+preview.substring(7)+" p"))).isEqualByComparingTo(years);
    assertThat(new BigDecimal(as(ADMIN,"SELECT p->>'severance_amount' FROM "+preview.substring(7)+" p"))).isEqualByComparingTo(
      BigDecimal.valueOf(base).multiply(BigDecimal.valueOf(5).multiply(new BigDecimal("0.25"))
        .add(whole.subtract(BigDecimal.valueOf(5)).multiply(new BigDecimal("0.30")))).setScale(2,RoundingMode.HALF_UP));
    as(ADMIN,"SELECT set_hr_exit_settings('"+rulesAndSource+",\"severance_year_counting\":\"completed_months\"}'::jsonb)::text");
    as(APPROVER,"SELECT confirm_hr_exit_settings()::text");
    assertThat(new BigDecimal(as(ADMIN,"SELECT p->>'severance_years' FROM "+preview.substring(7)+" p"))).isEqualByComparingTo(
      BigDecimal.valueOf(seniority.getYears()*12L+seniority.getMonths()).divide(BigDecimal.valueOf(12),4,RoundingMode.HALF_UP));
    // Below the minimum: nothing is due, and the preview says why.
    as(ADMIN,"SELECT set_hr_exit_settings('"+rulesAndSource+",\"severance_min_years\":50}'::jsonb)::text");
    as(APPROVER,"SELECT confirm_hr_exit_settings()::text");
    assertThat(as(ADMIN,preview+"::text")).contains("severance_below_min_seniority");
    assertThat(as(ADMIN,"SELECT (p->>'severance_due')||'|'||(p->>'severance_amount')||'|'||jsonb_array_length(p->'severance_detail') FROM "+preview.substring(7)+" p"))
      .isEqualTo("false|0|0");
    // Back to the V326 behaviour (prorata, no minimum) for the rest of the journey.
    as(ADMIN,"SELECT set_hr_exit_settings('"+rulesAndSource+"}'::jsonb)::text");
    as(APPROVER,"SELECT confirm_hr_exit_settings()::text");
    assertThat(new BigDecimal(as(ADMIN,"SELECT p->>'severance_amount' FROM "+preview.substring(7)+" p"))).isEqualByComparingTo(computed);

    assertThatThrownBy(()->as(ADMIN,"SELECT prepare_hr_exit_settlement('"+employee+"','"+run+"',50000,'')::text")).hasMessageContaining("Motif");
    String first=as(ADMIN,"SELECT prepare_hr_exit_settlement('"+employee+"','"+run+"',50000,'Indemnite convenue (test)')::text");
    assertThat(ownerText("SELECT severance_overridden::text||'|'||severance_computed::text FROM hr_exit_settlements WHERE id='"+first+"'"))
      .isEqualTo("true|"+computed.toPlainString());
    assertThatThrownBy(()->as(ADMIN,"SELECT prepare_hr_exit_settlement('"+employee+"','"+run+"',50000,'Deuxieme')::text")).hasMessageContaining("déjà préparé");
    as(ADMIN,"SELECT cancel_hr_exit_settlement('"+first+"','Erreur de saisie')::text");
    assertThat(ownerText("SELECT string_agg(v.status,',' ORDER BY v.status) FROM payroll_run_variables v JOIN hr_exit_settlements x ON v.id IN (x.leave_variable_id,x.severance_variable_id) WHERE x.id='"+first+"'"))
      .isEqualTo("rejected,rejected");
    String settlement=as(ADMIN,"SELECT prepare_hr_exit_settlement('"+employee+"','"+run+"',NULL,'Solde selon les regles de la societe')::text");
    assertThat(ownerText("SELECT severance_overridden::text||'|'||severance_amount::text||'|'||rules_validated_by::text FROM hr_exit_settlements WHERE id='"+settlement+"'"))
      .isEqualTo("false|"+computed.toPlainString()+"|"+APPROVER);
    assertThat(settlement).isNotEqualTo(first);

    // Same rule as every variable: the preparer cannot approve, another person must.
    String leaveVar=ownerText("SELECT leave_variable_id::text FROM hr_exit_settlements WHERE id='"+settlement+"'");
    String sevVar=ownerText("SELECT severance_variable_id::text FROM hr_exit_settlements WHERE id='"+settlement+"'");
    assertThatThrownBy(()->as(ADMIN,"SELECT decide_payroll_run_variable('"+leaveVar+"',true,NULL)::text")).isInstanceOf(SQLException.class);
    as(APPROVER,"SELECT decide_payroll_run_variable('"+leaveVar+"',true,NULL)::text");
    as(APPROVER,"SELECT decide_payroll_run_variable('"+sevVar+"',true,NULL)::text");
    as(ADMIN,"SELECT generate_payroll_lines('"+run+"')::text");
    BigDecimal gross=BigDecimal.valueOf(150000).add(leaveAmount).add(computed).setScale(2,RoundingMode.HALF_UP);
    assertThat(ownerText("SELECT gross::text FROM payroll_lines WHERE run_id='"+run+"' AND employee_id='"+employee+"'")).isEqualTo(gross.toPlainString());
    assertThat(as(ADMIN,"SELECT x->>'leave_variable_status' FROM jsonb_array_elements(list_hr_exit_settlements('"+run+"')) x WHERE x->>'id'='"+settlement+"'")).isEqualTo("approved");

    as(APPROVER,"SELECT precheck_payroll_run('"+run+"')::text");
    as(APPROVER,"SELECT approve_payroll_run('"+run+"')");
    as(ADMIN,"SELECT post_payroll_run('"+run+"')::text");
    String balance="SELECT sum(quantity)::numeric(18,0)::text FROM hr_leave_ledger WHERE employee_id='"+employee+"' AND type_id='"+leave+"'";
    assertThat(ownerText(balance)).isEqualTo("0");
    assertThat(ownerText("SELECT quantity::numeric(18,0)::text FROM hr_leave_ledger WHERE exit_settlement_id='"+settlement+"' AND source='exit_payout'")).isEqualTo("-3");
    assertThatThrownBy(()->as(ADMIN,"SELECT cancel_hr_exit_settlement('"+settlement+"','Trop tard')::text")).hasMessageContaining("régularisation");

    as(ADMIN,"SELECT reverse_payroll_run('"+run+"','Contrepassation de test','"+end+"')::text");
    assertThat(ownerText(balance)).isEqualTo("3");
  }

  private static String component(String code) throws SQLException {
    return as(ADMIN,"SELECT save_hr_payroll_component('{\"code\":\""+code+"\",\"label\":\""+code+" test\",\"kind\":\"earning\",\"calculation_method\":\"fixed\",\"amount\":1,\"effective_from\":\"2020-01-01\",\"gl_account_code\":\"661\",\"prorated\":false}'::jsonb)::text");
  }
  private static void owner(String sql){PostgresFixture.execute(PostgresFixture.urlOf(DB),sql);}
  private static String ownerText(String sql) throws SQLException {
    try(Connection c=DriverManager.getConnection(PostgresFixture.urlOf(DB),PostgresFixture.ADMIN_USER,PostgresFixture.ADMIN_PASSWORD);
        Statement s=c.createStatement();ResultSet r=s.executeQuery(sql)){return r.next()?r.getString(1):null;}
  }
  private static String as(String actor,String sql) throws SQLException {
    try(Connection c=DriverManager.getConnection(PostgresFixture.urlOf(DB),PostgresFixture.API_USER,PostgresFixture.API_PASSWORD)){
      c.setAutoCommit(false);
      try(PreparedStatement p=c.prepareStatement("SELECT set_config('request.jwt.claims',?,true)")){
        p.setString(1,"{\"sub\":\""+actor+"\",\"role\":\"authenticated\"}");p.execute();
      }
      try(Statement s=c.createStatement();ResultSet r=s.executeQuery(sql)){String value=r.next()?r.getString(1):null;c.commit();return value;}
      catch(SQLException e){c.rollback();throw e;}
    }
  }
}
