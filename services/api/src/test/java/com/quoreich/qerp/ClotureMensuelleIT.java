package com.quoreich.qerp;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Lot GL-5 (V364, audit 48, G-09) : cockpit de clôture mensuelle. Les contrôles sont calculés par la base, jamais
 * cochés à la main ; une anomalie critique bloque la clôture du grand livre ; une exception non critique doit être
 * justifiée ; la clôture garde sa preuve (photographie des contrôles et justification).
 */
@SpringBootTest
class ClotureMensuelleIT {
  private static final String DB = "qerp_it_gl_cloture_mensuelle";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String VIEWER = "cccccccc-0000-0000-0000-000000000003";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A);
    PostgresFixture.applySyscohada(DB, A);
  }

  /** Exercice 2043 ouvert ; pg_temp.subledgers(p) clôture tous les modules auxiliaires de la période p. */
  private void scenario(String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + ADMIN + "',true);"
        + "INSERT INTO auth.users(id) VALUES ('" + VIEWER + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + VIEWER + "','" + A + "','Lecteur');"
        + "SELECT test_support.grant_role('" + VIEWER + "','viewer','" + A + "');"
        + "CREATE FUNCTION pg_temp.as_user(_u uuid) RETURNS void LANGUAGE sql AS $f$ SELECT set_config('request.jwt.claim.sub',_u::text,true) $f$;"
        + "CREATE FUNCTION pg_temp.subledgers(_p text) RETURNS void LANGUAGE plpgsql AS $f$ DECLARE m record; BEGIN"
        + " FOR m IN SELECT code FROM fiscal_modules WHERE NOT is_ledger ORDER BY sort_order LOOP PERFORM set_period_status(_p, m.code, 'closed'); END LOOP; END $f$;"
        + "CREATE FUNCTION pg_temp.post(_date date, _post boolean) RETURNS uuid LANGUAGE sql AS $f$"
        + " SELECT (create_journal_entry(jsonb_build_object('entry_number','OD-'||gen_random_uuid(),'entry_date',_date),"
        + "  jsonb_build_array(jsonb_build_object('account_id',(SELECT id FROM gl_accounts WHERE tenant_id='" + A + "' AND code='601'),'debit',1000,'credit',0),"
        + "                    jsonb_build_object('account_id',(SELECT id FROM gl_accounts WHERE tenant_id='" + A + "' AND code='521'),'debit',0,'credit',1000)),_post)->>'id')::uuid $f$;"
        + "SET LOCAL ROLE authenticated;"
        + "SELECT open_fiscal_year(create_fiscal_year('2043-01-01'));"
        + "DO $test$ DECLARE r jsonb; n integer; s text; BEGIN " + body + " END $test$; ROLLBACK;");
  }

  private static String expect(String statement, String sqlstate, String label) {
    return "BEGIN " + statement + "; RAISE EXCEPTION '" + label + "'; EXCEPTION WHEN SQLSTATE '" + sqlstate + "' THEN NULL; END;";
  }

  @Test void cleanPeriodClosesWithEvidence() {
    scenario("SELECT string_agg(code||'='||status, ', ') INTO s FROM gl_close_checklist('2043-02') WHERE status IN ('fail','warning') AND code<>'SUBLEDGERS';"
        + "IF s IS NOT NULL THEN RAISE EXCEPTION 'not clean: %', s; END IF;"
        + "SELECT status INTO s FROM gl_close_checklist('2043-02') WHERE code='SUBLEDGERS';"
        + "IF s<>'fail' THEN RAISE EXCEPTION 'subledgers open but %', s; END IF;"
        + "PERFORM pg_temp.subledgers('2043-02');"
        + "SELECT string_agg(code||'='||status, ', ') INTO s FROM gl_close_checklist('2043-02') WHERE status IN ('fail','warning');"
        + "IF s IS NOT NULL THEN RAISE EXCEPTION 'still not clean: %', s; END IF;"
        + "PERFORM set_period_status('2043-02','GL','closed');"
        + "IF NOT EXISTS (SELECT 1 FROM gl_close_evidence WHERE period='2043-02' AND kind='closing' AND jsonb_array_length(checklist)>=5)"
        + " THEN RAISE EXCEPTION 'no evidence'; END IF;");
  }

  @Test void exceptionsMustBeJustifiedOncePerClosing() {
    // Écriture saisie et comptabilisée par la même personne : avertissement « séparation des tâches ».
    scenario("PERFORM pg_temp.post('2043-01-15', true); PERFORM pg_temp.subledgers('2043-01');"
        + "SELECT status INTO s FROM gl_close_checklist('2043-01') WHERE code='ANOMALIES';"
        + "IF s<>'warning' THEN RAISE EXCEPTION 'anomalies %', s; END IF;"
        + expect("PERFORM set_period_status('2043-01','GL','closed')", "QG046", "closed without justification")
        + expect("PERFORM justify_gl_close_warnings('2043-01','  ')", "22023", "blank justification")
        + "PERFORM justify_gl_close_warnings('2043-01','Société à comptable unique : séparation des tâches acceptée');"
        + "PERFORM set_period_status('2043-01','GL','closed');"
        + "IF (SELECT justification FROM gl_close_evidence WHERE period='2043-01' AND kind='closing') NOT ILIKE '%comptable unique%'"
        + " THEN RAISE EXCEPTION 'justification not kept'; END IF;"
        // Réouverture puis nouvelle clôture : la justification précédente est consommée.
        + "PERFORM set_period_status('2043-01','GL','open','correction');"
        + expect("PERFORM set_period_status('2043-01','GL','closed')", "QG046", "old justification reused"));
  }

  @Test void justificationOnlyCoversTheExceptionsItSaw() {
    // Justifiée sans exception, puis une anomalie apparaît : la clôture redemande une justification (V539).
    scenario("PERFORM pg_temp.subledgers('2043-06');"
        + "PERFORM justify_gl_close_warnings('2043-06','Rien à signaler');"
        + "PERFORM pg_temp.post('2043-06-15', true);"
        + expect("PERFORM set_period_status('2043-06','GL','closed')", "QG046", "justification covered an unseen exception")
        + "PERFORM justify_gl_close_warnings('2043-06','Société à comptable unique');"
        + "PERFORM set_period_status('2043-06','GL','closed');");
  }

  @Test void draftsAreReportedAsBlocking() {
    scenario("PERFORM pg_temp.post('2043-03-10', false); PERFORM pg_temp.subledgers('2043-03');"
        + "SELECT status INTO s FROM gl_close_checklist('2043-03') WHERE code='DRAFTS' AND blocking;"
        + "IF s IS DISTINCT FROM 'fail' THEN RAISE EXCEPTION 'drafts %', s; END IF;"
        + "BEGIN PERFORM set_period_status('2043-03','GL','closed'); RAISE EXCEPTION 'closed with draft'; EXCEPTION WHEN OTHERS THEN"
        + " IF SQLERRM = 'closed with draft' THEN RAISE; END IF; END;");
  }

  @Test void settingOffClosesWithoutJustificationButKeepsEvidence() {
    scenario("INSERT INTO gl_control_settings(tenant_id, close_checklist_blocking) VALUES ('" + A + "', false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET close_checklist_blocking = false;"
        + "PERFORM pg_temp.post('2043-04-15', true); PERFORM pg_temp.subledgers('2043-04');"
        + "PERFORM set_period_status('2043-04','GL','closed');"
        + "IF NOT EXISTS (SELECT 1 FROM gl_close_evidence WHERE period='2043-04' AND kind='closing') THEN RAISE EXCEPTION 'no evidence'; END IF;");
  }

  @Test void viewerCannotJustifyNorWriteEvidence() {
    scenario("PERFORM pg_temp.as_user('" + VIEWER + "');"
        + "IF NOT EXISTS (SELECT 1 FROM gl_close_checklist('2043-05')) THEN RAISE EXCEPTION 'viewer cannot read checklist'; END IF;"
        + expect("PERFORM justify_gl_close_warnings('2043-05','x')", "42501", "viewer justified")
        + expect("INSERT INTO gl_close_evidence(tenant_id,period,kind,checklist) VALUES ('" + A + "','2043-05','closing','[]')", "42501", "direct insert"));
  }
}
