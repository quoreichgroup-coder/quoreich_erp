package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** MVP-13: salary advances are distinct from expense advances and use a linked payroll recovery. */
@SpringBootTest
class PayrollSalaryAdvanceIT {
  private static final String DB = "qerp_it_payroll_salary_advances";
  private static final String T = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String APPROVER = "aaaaaaaa-0219-0000-0000-000000000002";
  private static final String EMPLOYEE = "aaaaaaaa-0219-0000-0000-000000000001";
  private static final String COMPONENT = "dddddddd-0219-0000-0000-000000000001";
  private static final String CASH = "cccccccc-0219-0000-0000-000000000001";

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DB, registry);
  }

  @BeforeEach
  void setup() throws Exception {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.applySyscohada(DB, T);
    PostgresFixture.completeCompanyFixture(DB, T);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", T);
    owner("INSERT INTO auth.users(id) VALUES ('" + APPROVER + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + APPROVER + "','" + T + "','Distinct approver') ON CONFLICT DO NOTHING;"
        + "INSERT INTO hr_movement_references(tenant_id,kind,code,label) VALUES ('" + T
        + "','contract_type','cdi','CDI') ON CONFLICT (tenant_id,kind,code) DO UPDATE SET label=EXCLUDED.label;"
        + "INSERT INTO employees(id,tenant_id,matricule,first_name,last_name,contract_type,hire_date,base_salary,currency,status) VALUES ('"
        + EMPLOYEE + "','" + T + "','ADV-" + EMPLOYEE.substring(0, 8)
        + "','Awa','Test','CDI','2020-01-01',200000,'XOF','active') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO hr_payroll_components(id,tenant_id,code,label,kind,calculation_method,amount,effective_from,gl_account_code,active) VALUES ('"
        + COMPONENT + "','" + T + "','advance_deduction','Récupération avance','deduction','fixed',0,'2020-01-01','4211',true) ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO tenant_posting_accounts(tenant_id,role_code,gl_account_id) SELECT '" + T + "','PAYROLL_ADVANCE_RECEIVABLE',id FROM gl_accounts WHERE tenant_id='" + T + "' AND code='4211' ON CONFLICT (tenant_id,role_code) DO UPDATE SET gl_account_id=EXCLUDED.gl_account_id;"
        + "INSERT INTO bank_accounts(id,tenant_id,name,bank_name,account_type,gl_account_id,opening_balance) SELECT '" + CASH + "','" + T + "','Caisse recette','Caisse','cash',id,1000000 FROM gl_accounts WHERE tenant_id='" + T + "' AND code='571' ON CONFLICT (id) DO NOTHING;");
    PostgresFixture.grantRoles(DB, APPROVER, "hr_approver", T);
  }

  @Test
  void requestIsNumberedAndMustBeApprovedBeforePayment() throws Exception {
    String id = user("SELECT public.request_payroll_salary_advance('" + EMPLOYEE
        + "',100000,'Besoin ponctuel')::text");
    assertThat(ownerText("SELECT status || '|' || (request_number LIKE 'AVP-%')::text FROM payroll_salary_advances WHERE id='" + id + "'"))
        .isEqualTo("pending|true");
    assertThat(user("SELECT ((x->>'recovered_amount')::numeric(18,0))::text || '|' || ((x->>'remaining_amount')::numeric(18,0))::text "
        + "FROM jsonb_array_elements(public.payroll_salary_advance_list()) x WHERE x->>'id'='" + id + "'"))
        .isEqualTo("0|100000");
    assertThatThrownBy(() -> user("SELECT public.payroll_salary_advance_pay('" + id
        + "',CURRENT_DATE,'cash',NULL,NULL)::text"))
        .hasMessageContaining("approuv");
  }

  @Test
  void approvalIsSeparateAndRejectsTheRequester() throws Exception {
    String id = user("SELECT public.request_payroll_salary_advance('" + EMPLOYEE
        + "',50000,'Frais urgents')::text");
    assertThatThrownBy(() -> user("SELECT public.decide_payroll_salary_advance('" + id + "',true,NULL)"))
        .hasMessageContaining("autre personne");
    assertThat(userAs(APPROVER,"SELECT public.decide_payroll_salary_advance('"+id+"',true,NULL)")).isEqualTo("approved");
    assertThat(ownerText("SELECT status FROM payroll_salary_advances WHERE id='"+id+"'")).isEqualTo("approved");
  }

  @Test
  void advanceRegisterIsTenantScopedAndNotTheExpenseAdvanceRegister() throws Exception {
    String id = user("SELECT public.request_payroll_salary_advance('" + EMPLOYEE
        + "',25000,'Urgence')::text");
    assertThat(user("SELECT count(*)::text FROM payroll_salary_advances WHERE id='" + id + "'"))
        .isEqualTo("1");
    assertThat(ownerText("SELECT count(*)::text FROM expense_advances WHERE employee_id='" + EMPLOYEE + "'"))
        .isEqualTo("0");
  }

  @Test
  void paymentAndPayrollRecoveryStayLinkedAndCannotExceedTheBalance() throws Exception {
    user("SELECT public.set_payroll_salary_advance_component('"+COMPONENT+"')::text");
    String id=user("SELECT public.request_payroll_salary_advance('"+EMPLOYEE+"',100000,'Depannage')::text");
    userAs(APPROVER,"SELECT public.decide_payroll_salary_advance('"+id+"',true,NULL)");
    user("SELECT public.payroll_salary_advance_pay('"+id+"',CURRENT_DATE,'cash','"+CASH+"',NULL)::text");
    assertThat(ownerText("SELECT je.journal_code||'|'||sum(l.debit)::numeric(18,0)::text||'|'||sum(l.credit)::numeric(18,0)::text FROM payroll_salary_advances a JOIN journal_entries je ON je.id=a.journal_entry_id JOIN journal_lines l ON l.entry_id=je.id WHERE a.id='"+id+"' GROUP BY je.journal_code")).isEqualTo("BQ|100000|100000");
    assertThat(ownerText("SELECT source||'|'||amount::numeric(18,0)::text FROM bank_transactions WHERE journal_entry_id=(SELECT journal_entry_id FROM payroll_salary_advances WHERE id='"+id+"')")).isEqualTo("advance|-100000");
    // V459 : la liste rend la pièce du versement.
    assertThat(user("SELECT x->>'entry_piece' FROM jsonb_array_elements(public.payroll_salary_advance_list()) x WHERE x->>'id'='"+id+"'"))
        .isEqualTo(ownerText("SELECT je.piece_number FROM payroll_salary_advances a JOIN journal_entries je ON je.id=a.journal_entry_id WHERE a.id='"+id+"'"));
    assertThat(ownerText("SELECT l.employee_id::text FROM payroll_salary_advances a JOIN journal_lines l ON l.entry_id=a.journal_entry_id JOIN gl_accounts g ON g.id=l.account_id WHERE a.id='"+id+"' AND g.code='4211'"))
        .as("V636 : le compte d'avances porte le salarié").isEqualTo(EMPLOYEE);
    String run=user("SELECT public.create_payroll_run(to_char(CURRENT_DATE,'YYYY-MM'),CURRENT_DATE)::text");
    String variable=user("SELECT public.propose_payroll_salary_advance_recovery('"+id+"','"+run+"',40000,'Premiere retenue')::text");
    assertThat(user("SELECT public.propose_payroll_salary_advance_recovery('"+id+"','"+run+"',40000,'Rejeu')::text")).isEqualTo(variable);
    assertThat(ownerText("SELECT v.status||'|'||v.amount::numeric(18,0)::text||'|'||(a.amount-40000)::numeric(18,0)::text FROM payroll_salary_advance_recoveries r JOIN payroll_run_variables v ON v.id=r.variable_id JOIN payroll_salary_advances a ON a.id=r.advance_id WHERE r.advance_id='"+id+"'")).isEqualTo("pending|40000|60000");
    userAs(APPROVER,"SELECT public.decide_payroll_run_variable('"+variable+"',true,NULL)::text");
    assertThat(ownerText("SELECT status FROM payroll_run_variables WHERE id='"+variable+"'")).isEqualTo("approved");
    assertThatThrownBy(()->user("SELECT public.propose_payroll_salary_advance_recovery('"+id+"','"+run+"',70000,'Trop')::text"))
        .hasMessageContaining("solde disponible");
    assertThatThrownBy(()->owner("UPDATE tenant_posting_accounts SET gl_account_id=(SELECT id FROM gl_accounts WHERE tenant_id='"+T+"' AND code='661') WHERE tenant_id='"+T+"' AND role_code='PAYROLL_ADVANCE_RECEIVABLE'"))
        .as("la créance comptable reste stable tant qu'une avance est due").isInstanceOf(Exception.class);
    assertThatThrownBy(()->owner("UPDATE hr_payroll_components SET gl_account_code='661' WHERE id='"+COMPONENT+"'"))
        .as("la rubrique de récupération garde la même imputation").isInstanceOf(Exception.class);
    assertThat(ownerText("SELECT gl_account_code FROM hr_payroll_components WHERE id='"+COMPONENT+"'")).isEqualTo("4211");
    // V636 : la retenue passée en paie porte le même salarié sur le compte d'avances ; les autres retenues restent groupées.
    owner("SET session_replication_role = replica;"
        + "UPDATE payroll_runs SET payroll_rules_snapshot='{\"engine\":\"v149\"}' WHERE id='"+run+"';"
        + "INSERT INTO payroll_component_lines(tenant_id,run_id,employee_id,code_snapshot,label_snapshot,kind,calculation_method,amount,source_type,definition_snapshot)"
        + " SELECT '"+T+"','"+run+"','"+EMPLOYEE+"',x.c,x.c,'deduction','fixed',x.a,'payroll_variable',jsonb_build_object('gl_account_code',x.g) FROM (VALUES ('Avance',40000,'4211'),('Mutuelle',5000,'431')) x(c,a,g);"
        + "SET session_replication_role = origin");
    assertThat(ownerText("WITH c AS MATERIALIZED (SELECT set_config('request.jwt.claims','{\"sub\":\""+ADMIN+"\",\"role\":\"authenticated\"}',false) AS x)"
        + " SELECT string_agg(g.code||':'||r.credit::int||':'||coalesce(r.employee_id::text,'-'),' ' ORDER BY g.code) FROM c, LATERAL qerp_module_internal.payroll_posting_rows(CASE WHEN c.x<>'' THEN '"+run+"'::uuid END) r"
        + " JOIN gl_accounts g ON g.id=r.account_id")).isEqualTo("4211:40000:"+EMPLOYEE+" 431:5000:-");
  }

  @Test
  void capLimitsTheOutstandingAtRequestAndAtPayment() throws Exception {
    String employee = employee("aaaaaaaa-0262-0000-0000-000000000001", 100000);
    try {
      user("SELECT public.set_payroll_salary_advance_limit(30)::text");
      assertThat(user("SELECT public.get_payroll_salary_advance_settings()->>'max_pct_of_base'")).isEqualTo("30.00");
      String first = user("SELECT public.request_payroll_salary_advance('" + employee + "',20000,'Loyer')::text");
      assertThatThrownBy(() -> user("SELECT public.request_payroll_salary_advance('" + employee + "',15000,'Encore')::text"))
          .as("les demandes en attente comptent dans l'encours").hasMessageContaining("Plafond des avances");
      user("SELECT public.request_payroll_salary_advance('" + employee + "',10000,'Complément')::text");
      userAs(APPROVER, "SELECT public.decide_payroll_salary_advance('" + first + "',true,NULL)");
      user("SELECT public.set_payroll_salary_advance_limit(10)::text");
      assertThatThrownBy(() -> user("SELECT public.payroll_salary_advance_pay('" + first + "',CURRENT_DATE,'cash','" + CASH + "',NULL)::text"))
          .as("le plafond est revérifié au paiement").hasMessageContaining("Plafond des avances");
      user("SELECT public.set_payroll_salary_advance_limit(NULL)::text");
      user("SELECT public.payroll_salary_advance_pay('" + first + "',CURRENT_DATE,'cash','" + CASH + "',NULL)::text");
      assertThatThrownBy(() -> user("SELECT public.set_payroll_salary_advance_limit(150)::text")).hasMessageContaining("entre 0 et 100");
      assertThatThrownBy(() -> userAs(APPROVER, "SELECT public.set_payroll_salary_advance_limit(50)::text")).hasMessageContaining("Droit");
    } finally {
      owner("DELETE FROM payroll_salary_advance_limits WHERE tenant_id='" + T + "'");
    }
  }

  @Test
  void aPaymentMadeByMistakeIsReversedOnlyBeforeAnyPayrollDeduction() throws Exception {
    String employee = employee("aaaaaaaa-0262-0000-0000-000000000002", 300000);
    user("SELECT public.set_payroll_salary_advance_component('" + COMPONENT + "')::text");
    String id = user("SELECT public.request_payroll_salary_advance('" + employee + "',30000,'Erreur de saisie')::text");
    userAs(APPROVER, "SELECT public.decide_payroll_salary_advance('" + id + "',true,NULL)");
    String payment = user("SELECT public.payroll_salary_advance_pay('" + id + "',CURRENT_DATE,'cash','" + CASH + "',NULL)::text");
    String run = user("SELECT COALESCE((SELECT id FROM payroll_runs WHERE tenant_id='" + T + "' AND status='draft' ORDER BY created_at LIMIT 1),"
        + " public.create_payroll_run(to_char(CURRENT_DATE,'YYYY-MM'),CURRENT_DATE))::text");
    String variable = user("SELECT public.propose_payroll_salary_advance_recovery('" + id + "','" + run + "',10000,'Retenue')::text");
    assertThatThrownBy(() -> user("SELECT public.reverse_payroll_salary_advance('" + id + "','Doublon',CURRENT_DATE)::text"))
        .hasMessageContaining("retenue de paie");
    userAs(APPROVER, "SELECT public.decide_payroll_run_variable('" + variable + "',false,'Avance annulée')::text");
    assertThatThrownBy(() -> user("SELECT public.reverse_payroll_salary_advance('" + id + "','  ',CURRENT_DATE)::text"))
        .hasMessageContaining("Motif");

    // V631 (H3) : mêmes gardes que l'annulation d'un salaire payé.
    assertThatThrownBy(() -> user("SELECT public.reverse_payroll_salary_advance('" + id + "','Paiement en double',CURRENT_DATE)::text"))
        .as("jamais par la personne qui a versé l'avance").hasMessageContaining("Séparation des tâches");
    owner("UPDATE bank_transactions SET is_reconciled=true WHERE journal_entry_id='" + payment + "'");
    assertThatThrownBy(() -> userAs(APPROVER, "SELECT public.reverse_payroll_salary_advance('" + id + "','Paiement en double',CURRENT_DATE)::text"))
        .as("un mouvement rapproché a été exécuté par la banque").hasMessageContaining("rapproché");
    owner("UPDATE bank_transactions SET is_reconciled=false WHERE journal_entry_id='" + payment + "'");
    String reversal = userAs(APPROVER, "SELECT public.reverse_payroll_salary_advance('" + id + "','Paiement en double',CURRENT_DATE)::text");
    assertThat(ownerText("SELECT status||'|'||reversal_entry_id::text||'|'||reversal_reason FROM payroll_salary_advances WHERE id='" + id + "'"))
        .isEqualTo("reversed|" + reversal + "|Paiement en double");
    assertThat(ownerText("SELECT status FROM journal_entries WHERE id='" + payment + "'")).isEqualTo("reversed");
    assertThat(ownerText("SELECT sum(amount)::numeric(18,0)::text FROM bank_transactions WHERE journal_entry_id IN ('" + payment + "','" + reversal + "')"))
        .isEqualTo("0");
    assertThat(user("SELECT (x->>'remaining_amount')::numeric(18,0)::text FROM jsonb_array_elements(public.payroll_salary_advance_list()) x WHERE x->>'id'='" + id + "'"))
        .isEqualTo("0");
    assertThatThrownBy(() -> user("SELECT public.reverse_payroll_salary_advance('" + id + "','Encore',CURRENT_DATE)::text"))
        .hasMessageContaining("Seule une avance payée");
    assertThatThrownBy(() -> user("SELECT public.propose_payroll_salary_advance_recovery('" + id + "','" + run + "',1000,'Après annulation')::text"))
        .hasMessageContaining("avance payée");
  }

  /** V631 (E3) : le bénéficiaire n'approuve ni ne se verse son avance, sauf si la société lève la règle. */
  @Test
  void theBeneficiaryNeitherApprovesNorPaysTheirOwnAdvance() throws Exception {
    String employee = employee("aaaaaaaa-0631-0000-0000-000000000003", 300000);
    try {
      owner("UPDATE employees SET user_id='" + APPROVER + "' WHERE id='" + employee + "'");
      String id = user("SELECT public.request_payroll_salary_advance('" + employee + "',30000,'Scolarité')::text");
      assertThatThrownBy(() -> userAs(APPROVER, "SELECT public.decide_payroll_salary_advance('" + id + "',true,NULL)"))
          .hasMessageContaining("bénéficiaire");
      owner("INSERT INTO payroll_ledger_settings(tenant_id,beneficiary_separation) VALUES ('" + T + "',false)"
          + " ON CONFLICT (tenant_id) DO UPDATE SET beneficiary_separation=false");
      assertThat(userAs(APPROVER, "SELECT public.decide_payroll_salary_advance('" + id + "',true,NULL)")).isEqualTo("approved");
      owner("UPDATE payroll_ledger_settings SET beneficiary_separation=true WHERE tenant_id='" + T + "';"
          + "UPDATE employees SET user_id='" + ADMIN + "' WHERE id='" + employee + "'");
      assertThatThrownBy(() -> user("SELECT public.payroll_salary_advance_pay('" + id + "',CURRENT_DATE,'cash','" + CASH + "',NULL)::text"))
          .hasMessageContaining("bénéficiaire");
      owner("UPDATE employees SET user_id=NULL WHERE id='" + employee + "'");
      assertThat(user("SELECT public.payroll_salary_advance_pay('" + id + "',CURRENT_DATE,'cash','" + CASH + "',NULL)::text")).isNotNull();
    } finally {
      owner("UPDATE employees SET user_id=NULL WHERE id='" + employee + "'; UPDATE payroll_ledger_settings SET beneficiary_separation=true WHERE tenant_id='" + T + "'");
    }
  }

  private static String employee(String id, int baseSalary) {
    owner("INSERT INTO employees(id,tenant_id,matricule,first_name,last_name,contract_type,hire_date,base_salary,currency,status) VALUES ('"
        + id + "','" + T + "','ADV-" + id.substring(0, 8) + id.substring(id.length() - 4) + "','Plafond','Test','CDI','2020-01-01'," + baseSalary
        + ",'XOF','active') ON CONFLICT (id) DO NOTHING");
    return id;
  }

  /** Redefining journal_for_source must keep every bank source: V219 had dropped supplier advances and salary payments. */
  @Test
  void bankSourcesKeepTheirBankJournal() throws Exception {
    assertThat(ownerText("SELECT string_agg(s || '=' || public.journal_for_source(s), ',' ORDER BY s) FROM unnest(ARRAY["
        + "'ap_advance','ap_payment','ar_advance','ar_receipt','ar_refund','expense_advance','expense_payment',"
        + "'payroll_advance','payroll_payment','treasury']) s"))
        .isEqualTo("ap_advance=BQ,ap_payment=BQ,ar_advance=BQ,ar_receipt=BQ,ar_refund=BQ,expense_advance=BQ,"
            + "expense_payment=BQ,payroll_advance=BQ,payroll_payment=BQ,treasury=BQ");
  }

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), sql);
  }

  private static String ownerText(String sql) {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER,
        PostgresFixture.ADMIN_PASSWORD); Statement s = c.createStatement(); var rs = s.executeQuery(sql)) {
      return rs.next() ? rs.getString(1) : null;
    } catch (SQLException e) {
      throw new IllegalStateException(e);
    }
  }

  private static String user(String sql) throws SQLException {
    return userAs(ADMIN,sql);
  }

  private static String userAs(String actor,String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER,
        PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (var p = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        p.setString(1, "{\"sub\":\"" + actor + "\",\"role\":\"authenticated\"}");
        p.execute();
      }
      try (Statement s = c.createStatement(); var rs = s.executeQuery(sql)) {
        String value = rs.next() ? rs.getString(1) : null;
        c.commit();
        return value;
      } catch (SQLException e) {
        c.rollback();
        throw e;
      }
    }
  }
}
