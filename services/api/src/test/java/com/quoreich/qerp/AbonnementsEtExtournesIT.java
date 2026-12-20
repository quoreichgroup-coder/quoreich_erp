package com.quoreich.qerp;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Lot GL-6 (V365, audit 48, G-07) : écritures d'abonnement et extourne automatique (Sage 300 Recurring Entries /
 * Auto Reverse, SAP FBD1 / F.81). Génération par create_journal_entry (droits et approbation V361 inchangés),
 * simulation sans écriture, idempotence par exécution, tout ou rien.
 */
@SpringBootTest
class AbonnementsEtExtournesIT {
  private static final String DB = "qerp_it_gl_abonnements";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String AUTHOR = PostgresFixture.ALPHA_USER;
  private static final String APPROVER = "dddddddd-0000-0000-0000-000000000004";
  private static final String VIEWER = "cccccccc-0000-0000-0000-000000000003";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, AUTHOR, "admin", A);
    PostgresFixture.applySyscohada(DB, A);
  }

  private void scenario(String setting, String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + AUTHOR + "',true);"
        + "CREATE FUNCTION pg_temp.acc(_code text) RETURNS uuid LANGUAGE sql AS $f$ SELECT id FROM gl_accounts WHERE tenant_id='" + A
        + "' AND code=_code $f$;"
        + "CREATE FUNCTION pg_temp.lines(_amount numeric) RETURNS jsonb LANGUAGE sql AS $f$ SELECT jsonb_build_array("
        + "jsonb_build_object('account_id',pg_temp.acc('601'),'description','Loyer','debit',_amount,'credit',0),"
        + "jsonb_build_object('account_id',pg_temp.acc('521'),'description','Banque','debit',0,'credit',_amount)) $f$;"
        + "CREATE FUNCTION pg_temp.as_user(_u uuid) RETURNS void LANGUAGE sql AS $f$ SELECT set_config('request.jwt.claim.sub',_u::text,true) $f$;"
        + "INSERT INTO auth.users(id) VALUES ('" + APPROVER + "'),('" + VIEWER + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + APPROVER + "','" + A + "','Approbateur'),('" + VIEWER + "','" + A + "','Lecteur');"
        + "SELECT test_support.grant_role('" + APPROVER + "','accountant','" + A + "');"
        + "SELECT test_support.grant_role('" + VIEWER + "','viewer','" + A + "');"
        + (setting == null ? "" : "INSERT INTO gl_control_settings(tenant_id,manual_approval) VALUES ('" + A + "'," + setting + ");")
        + "SET LOCAL ROLE authenticated;"
        + "DO $test$ DECLARE t uuid; n integer; d date; s text; BEGIN " + body + " END $test$; ROLLBACK;");
  }

  private static String expect(String statement, String sqlstate, String label) {
    return "BEGIN " + statement + "; RAISE EXCEPTION '" + label + "'; EXCEPTION WHEN SQLSTATE '" + sqlstate + "' THEN NULL; END;";
  }

  private static final String MONTHLY = "INSERT INTO gl_recurring_entries(tenant_id,code,description,frequency,day_of_month,start_date,auto_reverse,lines)"
      + " VALUES ('" + A + "','LOYER','Loyer du siège','monthly',31,'2043-01-15',true,pg_temp.lines(1000)) RETURNING id INTO t;";

  @Test void monthlyWithReversalIsSimulatedThenGeneratedOnce() {
    scenario(null, MONTHLY
        + "SELECT next_run_date INTO d FROM gl_recurring_entries WHERE id=t; IF d<>'2043-01-31' THEN RAISE EXCEPTION 'first run %', d; END IF;"
        // Simulation : trois générations prévues, rien n'est écrit.
        + "SELECT count(*) INTO n FROM run_gl_recurring_entries('2043-03-31', true) WHERE action='generate';"
        + "IF n<>3 THEN RAISE EXCEPTION 'simulated %', n; END IF;"
        + "IF EXISTS (SELECT 1 FROM gl_recurring_runs) OR EXISTS (SELECT 1 FROM journal_entries WHERE entry_number LIKE 'ABO-%') THEN RAISE EXCEPTION 'simulation wrote'; END IF;"
        // Exécution : 31/01, 28/02, 31/03 générées ; extournes des 01/02 et 01/03 passées ; celle du 01/04 attend.
        + "PERFORM run_gl_recurring_entries('2043-03-31', false);"
        + "SELECT string_agg(e.entry_date::text, ',' ORDER BY e.entry_date) INTO s FROM journal_entries e WHERE e.entry_number LIKE 'ABO-LOYER-%' AND e.source='manual';"
        + "IF s<>'2043-01-31,2043-02-28,2043-03-31' THEN RAISE EXCEPTION 'dates %', s; END IF;"
        + "SELECT count(*) INTO n FROM gl_recurring_runs WHERE template_id=t AND reversal_entry_id IS NOT NULL; IF n<>2 THEN RAISE EXCEPTION 'reversed %', n; END IF;"
        + "SELECT string_agg(e.entry_date::text, ',' ORDER BY e.entry_date) INTO s FROM gl_recurring_runs r JOIN journal_entries e ON e.id=r.reversal_entry_id WHERE r.template_id=t;"
        + "IF s<>'2043-02-01,2043-03-01' THEN RAISE EXCEPTION 'reversal dates %', s; END IF;"
        + "SELECT next_run_date INTO d FROM gl_recurring_entries WHERE id=t; IF d<>'2043-04-30' THEN RAISE EXCEPTION 'next %', d; END IF;"
        // Rejouer ne crée rien ; avancer d'un jour passe la dernière extourne seulement.
        + "SELECT count(*) INTO n FROM run_gl_recurring_entries('2043-03-31', false); IF n<>0 THEN RAISE EXCEPTION 'replay %', n; END IF;"
        + "SELECT count(*) INTO n FROM run_gl_recurring_entries('2043-04-01', false) WHERE action='reverse'; IF n<>1 THEN RAISE EXCEPTION 'april %', n; END IF;"
        + "SELECT count(*) INTO n FROM journal_entries WHERE entry_number LIKE 'ABO-LOYER-%' AND source='manual'; IF n<>3 THEN RAISE EXCEPTION 'total %', n; END IF;");
  }

  @Test void oneOffAccrualIsReversedNextMonthAndEnds() {
    scenario(null, "INSERT INTO gl_recurring_entries(tenant_id,code,description,frequency,day_of_month,start_date,auto_reverse,lines)"
        + " VALUES ('" + A + "','FNP-0143','Facture non parvenue','once',31,'2043-01-01',true,pg_temp.lines(250)) RETURNING id INTO t;"
        + "PERFORM run_gl_recurring_entries('2043-12-31', false);"
        + "SELECT count(*) INTO n FROM gl_recurring_runs WHERE template_id=t AND reversal_entry_id IS NOT NULL; IF n<>1 THEN RAISE EXCEPTION 'runs %', n; END IF;"
        + "IF (SELECT next_run_date FROM gl_recurring_entries WHERE id=t) IS NOT NULL THEN RAISE EXCEPTION 'once not ended'; END IF;");
  }

  @Test void invalidTemplatesAreRefused() {
    scenario(null, expect("INSERT INTO gl_recurring_entries(tenant_id,code,description,frequency,day_of_month,start_date,lines) VALUES ('" + A
            + "','X','Déséquilibrée','monthly',1,'2043-01-01',jsonb_set(pg_temp.lines(100),'{1,credit}','90'))", "QG047", "unbalanced")
        + expect("INSERT INTO gl_recurring_entries(tenant_id,code,description,frequency,day_of_month,start_date,lines) VALUES ('" + A
            + "','Y','Une ligne','monthly',1,'2043-01-01',jsonb_build_array(pg_temp.lines(100)->0))", "QG047", "one line")
        + expect("INSERT INTO gl_recurring_entries(tenant_id,code,description,frequency,day_of_month,start_date,lines) VALUES ('" + A
            + "','Z','Compte inconnu','monthly',1,'2043-01-01',jsonb_set(pg_temp.lines(100),'{0,account_id}',to_jsonb(gen_random_uuid()::text)))", "QG047", "unknown account")
        + expect("INSERT INTO gl_recurring_runs(tenant_id,template_id,run_date,entry_id) VALUES ('" + A + "',gen_random_uuid(),'2043-01-01',gen_random_uuid())",
            "42501", "direct run insert"));
  }

  @Test void approvalIsRespectedAndReversalWaits() {
    scenario("true", MONTHLY
        + "PERFORM run_gl_recurring_entries('2043-02-15', false);"
        + "SELECT count(*) INTO n FROM journal_entries WHERE entry_number LIKE 'ABO-LOYER-%' AND approval_status='submitted'; IF n<>1 THEN RAISE EXCEPTION 'submitted %', n; END IF;"
        + "SELECT count(*) INTO n FROM run_gl_recurring_entries('2043-02-15', true) WHERE action='waiting'; IF n<>1 THEN RAISE EXCEPTION 'waiting %', n; END IF;"
        + "PERFORM pg_temp.as_user('" + APPROVER + "');"
        + "PERFORM decide_journal_entry((SELECT id FROM journal_entries WHERE entry_number LIKE 'ABO-LOYER-%'), true, 'vu');"
        + "PERFORM pg_temp.as_user('" + AUTHOR + "');"
        + "SELECT count(*) INTO n FROM run_gl_recurring_entries('2043-02-15', false) WHERE action='reverse'; IF n<>1 THEN RAISE EXCEPTION 'reversed after approval %', n; END IF;");
  }

  @Test void viewerReadsButCannotWriteOrRun() {
    scenario(null, MONTHLY
        + "PERFORM pg_temp.as_user('" + VIEWER + "');"
        + "IF NOT EXISTS (SELECT 1 FROM gl_recurring_entries WHERE id=t) THEN RAISE EXCEPTION 'viewer cannot read'; END IF;"
        + expect("PERFORM run_gl_recurring_entries('2043-03-31', false)", "42501", "viewer ran")
        + expect("UPDATE gl_recurring_entries SET active=false WHERE id=t; GET DIAGNOSTICS n = ROW_COUNT; IF n=0 THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF", "42501", "viewer updated"));
  }
}
