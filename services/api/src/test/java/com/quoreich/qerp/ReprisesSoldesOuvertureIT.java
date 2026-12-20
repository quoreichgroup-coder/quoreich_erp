package com.quoreich.qerp;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Lot GL-3 (V362, audit 48, G-06) : reprise des soldes d'ouverture du grand livre.
 * Un fichier de balance (compte, débit, crédit) est préparé ligne par ligne, puis validé par une seconde personne :
 * une seule écriture d'origine « opening_balance », datée la veille du premier exercice, sur des comptes de bilan.
 * Elle ne compte donc dans aucun flux de période (compte de résultat, tableau des flux), seulement dans les soldes.
 */
@SpringBootTest
class ReprisesSoldesOuvertureIT {
  private static final String DB = "qerp_it_gl_ouverture";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String PREPARER = PostgresFixture.ALPHA_USER;
  private static final String VALIDATOR = "eeeeeeee-0000-0000-0000-000000000005";
  private static final String VIEWER = "cccccccc-0000-0000-0000-000000000003";
  /** Balance équilibrée : banque 1 000 au débit ; fournisseurs 600 et capitaux 400 au crédit. */
  private static final String GOOD = "jsonb_build_array("
      + "jsonb_build_object('code','521','label','Banque','debit',1000,'credit',0),"
      + "jsonb_build_object('code','401','label','Fournisseurs','debit',0,'credit','600'),"
      + "jsonb_build_object('code','131','label','Capitaux','debit','','credit','400,00'))";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, PREPARER, "admin", A);
    PostgresFixture.applySyscohada(DB, A);
  }

  private void scenario(String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + PREPARER + "',true);"
        + "CREATE FUNCTION pg_temp.as_user(_u uuid) RETURNS void LANGUAGE sql AS $f$ SELECT set_config('request.jwt.claim.sub',_u::text,true) $f$;"
        + "INSERT INTO auth.users(id) VALUES ('" + VALIDATOR + "'),('" + VIEWER + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + VALIDATOR + "','" + A + "','Valideur'),('" + VIEWER + "','" + A + "','Lecteur');"
        + "SELECT test_support.grant_role('" + VALIDATOR + "','admin','" + A + "');"
        + "SELECT test_support.grant_role('" + VIEWER + "','viewer','" + A + "');"
        + "SET LOCAL ROLE authenticated;"
        // Premier exercice de la société dans QERP : 2042. Les soldes repris sont ceux du 31/12/2041.
        + "SELECT open_fiscal_year(create_fiscal_year('2042-01-01','2042-12-31'));"
        + "DO $test$ DECLARE run uuid; r jsonb; e uuid; n integer; BEGIN " + body + " END $test$; ROLLBACK;");
  }

  private static String expect(String statement, String sqlstate, String label) {
    return "BEGIN " + statement + "; RAISE EXCEPTION '" + label + "'; EXCEPTION WHEN SQLSTATE '" + sqlstate + "' THEN NULL; END;";
  }

  @Test void preparedThenValidatedBySecondPerson() {
    scenario("r:=prepare_gl_opening_import('2041-12-31','balance.xlsx'," + GOOD + "); run:=(r->>'id')::uuid;"
        + "IF r->>'status'<>'prepared' OR (r->>'error_count')::int<>0 OR (r->>'total_debit')::numeric<>1000 OR (r->>'total_credit')::numeric<>1000"
        + " THEN RAISE EXCEPTION 'prepared %', r; END IF;"
        + expect("PERFORM validate_gl_opening_import(run)", "QG044", "preparer validated")
        + "PERFORM pg_temp.as_user('" + VALIDATOR + "');"
        + "r:=validate_gl_opening_import(run); e:=(r->>'entry_id')::uuid;"
        + "IF r->>'status'<>'validated' THEN RAISE EXCEPTION 'not validated %', r; END IF;"
        + "IF NOT EXISTS (SELECT 1 FROM journal_entries WHERE id=e AND source='opening_balance' AND status='posted' AND entry_date='2041-12-31')"
        + " THEN RAISE EXCEPTION 'opening entry missing'; END IF;"
        + "SELECT count(*) INTO n FROM journal_lines WHERE entry_id=e; IF n<>3 THEN RAISE EXCEPTION 'lines %', n; END IF;"
        + "IF (SELECT sum(l.debit-l.credit) FROM journal_lines l JOIN gl_accounts a ON a.id=l.account_id WHERE l.entry_id=e AND a.code='521')<>1000"
        + " THEN RAISE EXCEPTION 'bank balance'; END IF;"
        // Une seconde reprise ne s'ajoute pas à la première.
        + expect("PERFORM prepare_gl_opening_import('2041-12-31','bis.xlsx'," + GOOD + ")", "QG044", "second opening"));
  }

  @Test void rowsAreCheckedOneByOne() {
    scenario("r:=prepare_gl_opening_import('2041-12-31','erreurs.csv',jsonb_build_array("
        + "jsonb_build_object('code','521','debit',1000),"
        + "jsonb_build_object('code','999999','debit',0,'credit',10),"
        + "jsonb_build_object('code','601','debit',50,'credit',0),"
        + "jsonb_build_object('code','401','debit',5,'credit',5),"
        + "jsonb_build_object('code','131','credit',900))); run:=(r->>'id')::uuid;"
        + "IF (r->>'error_count')::int<>3 THEN RAISE EXCEPTION 'errors %', r; END IF;"
        + "IF NOT EXISTS (SELECT 1 FROM gl_opening_import_rows WHERE import_id=run AND account_code='999999' AND status='error' AND message ILIKE '%inconnu%')"
        + " THEN RAISE EXCEPTION 'unknown account not flagged'; END IF;"
        + "IF NOT EXISTS (SELECT 1 FROM gl_opening_import_rows WHERE import_id=run AND account_code='601' AND status='error' AND message ILIKE '%bilan%')"
        + " THEN RAISE EXCEPTION 'income statement account not flagged'; END IF;"
        + "PERFORM pg_temp.as_user('" + VALIDATOR + "');"
        + expect("PERFORM validate_gl_opening_import(run)", "QG044", "errors validated")
        + "PERFORM pg_temp.as_user('" + PREPARER + "');"
        + "PERFORM cancel_gl_opening_import(run);"
        + "IF (SELECT status FROM gl_opening_imports WHERE id=run)<>'cancelled' THEN RAISE EXCEPTION 'not cancelled'; END IF;");
  }

  @Test void unbalancedFileIsNotValidated() {
    scenario("r:=prepare_gl_opening_import('2041-12-31','desequilibre.csv',jsonb_build_array("
        + "jsonb_build_object('code','521','debit',1000),jsonb_build_object('code','401','credit',999))); run:=(r->>'id')::uuid;"
        + "IF (r->>'error_count')::int<>0 OR r->>'blocking' NOT ILIKE '%équilibr%' THEN RAISE EXCEPTION 'unbalanced not reported %', r; END IF;"
        + "PERFORM pg_temp.as_user('" + VALIDATOR + "');"
        + expect("PERFORM validate_gl_opening_import(run)", "QG044", "unbalanced validated"));
  }

  @Test void balanceDateMustCloseThePeriodBeforeAFiscalYear() {
    scenario(expect("PERFORM prepare_gl_opening_import('2042-03-31','balance.xlsx'," + GOOD + ")", "QG044", "mid-year date accepted"));
  }

  @Test void onlyAuthorisedPeopleAndNoDirectWrites() {
    scenario("PERFORM pg_temp.as_user('" + VIEWER + "');"
        + expect("PERFORM prepare_gl_opening_import('2041-12-31','balance.xlsx'," + GOOD + ")", "42501", "viewer prepared")
        + "PERFORM pg_temp.as_user('" + PREPARER + "');"
        + expect("INSERT INTO gl_opening_imports(tenant_id,balance_date,status) VALUES ('" + A + "','2041-12-31','validated')", "42501", "direct insert"));
  }
}
