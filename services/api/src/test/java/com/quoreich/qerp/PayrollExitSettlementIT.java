package com.quoreich.qerp;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import java.sql.*;
import java.time.YearMonth;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** Synthetic exit witness, not a statutory calculation or a business acceptance. */
@SpringBootTest
class PayrollExitSettlementIT {
  static final String DB="qerp_it_payroll_exit_settlement";
  static final String T=PostgresFixture.ALPHA_TENANT;
  static final String ADMIN=PostgresFixture.ALPHA_USER;
  static final String APPROVER="aaaaaaaa-0220-0000-0000-000000000005";
  @DynamicPropertySource static void properties(DynamicPropertyRegistry r){PostgresFixture.configureContext(DB,r);}

  @Test void approvedDepartureThroughFinalPayrollAndCashSettlement() throws Exception {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.completeCompanyFixture(DB,T);
    PostgresFixture.applySyscohada(DB,T);
    PostgresFixture.grantRoles(DB,ADMIN,"admin",T);
    owner("INSERT INTO auth.users(id) VALUES ('"+APPROVER+"') ON CONFLICT DO NOTHING;"
      +"INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"+APPROVER+"','"+T+"','Approver exit') ON CONFLICT DO NOTHING;");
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
    String start=month.atDay(1).toString(), end=month.atEndOfMonth().toString(), departure=month.atDay(16).toString();
    String employee=UUID.randomUUID().toString(),cash=UUID.randomUUID().toString();
    owner("INSERT INTO employees(id,tenant_id,matricule,first_name,last_name,contract_type,hire_date,base_salary,currency,status,payment_method)"
      +"VALUES ('"+employee+"','"+T+"','EXIT-"+employee.substring(0,8)+"','Awa','Exit','cdi','2020-01-01',"+month.lengthOfMonth()*10000+",'XOF','active','cash');"
      +"INSERT INTO bank_accounts(id,tenant_id,name,bank_name,account_type,gl_account_id,currency,is_active,opening_balance) SELECT '"+cash+"','"+T+"','Caisse sortie test','Caisse','cash',id,'XOF',true,1000000 FROM gl_accounts WHERE tenant_id='"+T+"' AND code='571';");
    // Existing leave workflow: two days taken before departure, no payout of unused leave is invented.
    String leave=as(ADMIN,"SELECT save_hr_time_type('{\"code\":\"exit_leave\",\"label\":\"Conge temoin\",\"kind\":\"leave\",\"unit\":\"day\",\"count_method\":\"calendar\",\"tracks_balance\":true,\"include_public_holidays\":true}'::jsonb)::text");
    as(ADMIN,"SELECT adjust_hr_leave_balance('"+employee+"','"+leave+"',2,'"+start+"','Ouverture de test')::text");
    String request=as(ADMIN,"SELECT submit_hr_time_request('"+employee+"','"+leave+"','"+start+"','"+month.atDay(2)+"',2,'Conge pris avant depart')::text");
    as(APPROVER,"SELECT decide_hr_time_request('"+request+"',true)::text");
    assertThat(ownerText("SELECT sum(quantity)::numeric(18,0)::text FROM hr_leave_ledger WHERE employee_id='"+employee+"' AND type_id='"+leave+"'")).isEqualTo("0");
    String movement=as(ADMIN,"SELECT create_employee_movement('"+employee+"','departure','"+departure+"','termination','Depart de recette',"
      +"'{\"status\":\"terminated\",\"end_date\":\""+month.atDay(15)+"\"}'::jsonb)::text");
    assertThatThrownBy(()->as(ADMIN,"SELECT approve_employee_movement('"+movement+"',NULL)::text")).isInstanceOf(SQLException.class);
    as(APPROVER,"SELECT approve_employee_movement('"+movement+"','Depart approuve')::text");
    assertThat(as(ADMIN,"SELECT status FROM list_hr_employees() WHERE id='"+employee+"'")).isEqualTo("terminated");

    String earning=component("exit_bonus","earning","661"), deduction=component("exit_deduction","deduction","4211");
    String run=as(ADMIN,"SELECT create_payroll_run('"+month+"','"+end+"')::text");
    String bonus=as(ADMIN,"SELECT create_payroll_run_variable('"+run+"','"+employee+"','"+earning+"',20000,'exit:"+movement+":bonus','Prime conventionnelle fictive')::text");
    String held=as(ADMIN,"SELECT create_payroll_run_variable('"+run+"','"+employee+"','"+deduction+"',3000,'exit:"+movement+":deduction','Retenue fictive approuvee')::text");
    assertThatThrownBy(()->as(ADMIN,"SELECT generate_payroll_lines('"+run+"')::text")).isInstanceOf(SQLException.class);
    as(APPROVER,"SELECT decide_payroll_run_variable('"+bonus+"',true,NULL)::text");
    as(APPROVER,"SELECT decide_payroll_run_variable('"+held+"',true,NULL)::text");
    assertThat(as(ADMIN,"SELECT generate_payroll_lines('"+run+"')::text")).isEqualTo("1");
    assertThat(ownerText("SELECT gross||'|'||deductions||'|'||taxes||'|'||net FROM payroll_lines WHERE run_id='"+run+"' AND employee_id='"+employee+"'"))
      .isEqualTo("170000.00|3000.00|0.00|167000.00");
    assertThatThrownBy(()->as(ADMIN,"SELECT approve_payroll_run('"+run+"')")).isInstanceOf(SQLException.class);
    as(APPROVER,"SELECT precheck_payroll_run('"+run+"')::text");
    as(APPROVER,"SELECT approve_payroll_run('"+run+"')");
    String payrollEntry=as(ADMIN,"SELECT post_payroll_run('"+run+"')::text");
    assertThat(ownerText("SELECT (sum(debit)=sum(credit))::text FROM journal_lines WHERE entry_id='"+payrollEntry+"'")).isEqualTo("true");
    assertThat(as(ADMIN,"SELECT balance::numeric(18,0)::text FROM payroll_employee_payable_balances('"+end+"') WHERE employee_id='"+employee+"'")).isEqualTo("167000");

    String batch=as(ADMIN,"SELECT create_payroll_payment_batch('"+run+"','"+cash+"',NULL,'"+end+"',NULL)::text");
    assertThatThrownBy(()->as(ADMIN,"SELECT approve_payroll_payment_batch('"+batch+"')::text")).isInstanceOf(SQLException.class);
    as(APPROVER,"SELECT approve_payroll_payment_batch('"+batch+"')::text");
    String paid=as(ADMIN,"SELECT record_payroll_payment_results('"+batch+"',jsonb_build_array(jsonb_build_object('matricule','EXIT-"+employee.substring(0,8)+"','status','paid')),'"+end+"')->>'journal_entry_id'");
    assertThat(paid).isNotBlank();
    assertThat(ownerText("SELECT (sum(debit)=sum(credit))::text FROM journal_lines WHERE entry_id='"+paid+"'")).isEqualTo("true");
    assertThat(as(ADMIN,"SELECT balance::numeric(18,0)::text FROM payroll_employee_payable_balances('"+end+"') WHERE employee_id='"+employee+"'")).isEqualTo("0");
    assertThatThrownBy(()->as(ADMIN,"SELECT create_payroll_payment_batch('"+run+"','"+cash+"',NULL,'"+end+"',NULL)::text")).isInstanceOf(SQLException.class);
    assertThatThrownBy(()->owner("UPDATE payroll_lines SET net=1 WHERE run_id='"+run+"'")).isInstanceOf(Exception.class);
  }
  private static String component(String code,String kind,String account) throws SQLException {
    return as(ADMIN,"SELECT save_hr_payroll_component('{\"code\":\""+code+"\",\"label\":\""+code+" test\",\"kind\":\""+kind+"\",\"calculation_method\":\"fixed\",\"amount\":"+(kind.equals("earning")?20000:3000)+",\"effective_from\":\"2020-01-01\",\"gl_account_code\":\""+account+"\",\"prorated\":false}'::jsonb)::text");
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
