package com.quoreich.qerp;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Lot GL-6 (V366, audit 48, G-10) : journaux paramétrables par société. Journaux propres à la société en plus des
 * journaux de référence, règle origine → journal par société ; sans règle, le comportement historique est inchangé.
 */
@SpringBootTest
class JournauxParametrablesIT {
  private static final String DB = "qerp_it_gl_journaux_parametrables";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String VIEWER = "cccccccc-0000-0000-0000-000000000003";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A);
    PostgresFixture.applySyscohada(DB, A);
  }

  private void scenario(String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + ADMIN + "',true);"
        + "INSERT INTO auth.users(id) VALUES ('" + VIEWER + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + VIEWER + "','" + A + "','Lecteur');"
        + "SELECT test_support.grant_role('" + VIEWER + "','viewer','" + A + "');"
        + "CREATE FUNCTION pg_temp.as_user(_u uuid) RETURNS void LANGUAGE sql AS $f$ SELECT set_config('request.jwt.claim.sub',_u::text,true) $f$;"
        + "CREATE FUNCTION pg_temp.entry(_date date) RETURNS uuid LANGUAGE plpgsql AS $f$ DECLARE r jsonb; BEGIN"
        + " r := create_journal_entry(jsonb_build_object('entry_number','OD-'||gen_random_uuid(),'entry_date',_date),"
        + "  jsonb_build_array(jsonb_build_object('account_id',(SELECT id FROM gl_accounts WHERE tenant_id='" + A + "' AND code='601'),'debit',10,'credit',0),"
        + "                    jsonb_build_object('account_id',(SELECT id FROM gl_accounts WHERE tenant_id='" + A + "' AND code='521'),'debit',0,'credit',10)), true);"
        + " RETURN (r->>'id')::uuid; END $f$;"
        + "SET LOCAL ROLE authenticated;"
        + "DO $test$ DECLARE e uuid; n integer; s text; BEGIN " + body + " END $test$; ROLLBACK;");
  }

  private static String expect(String statement, String sqlstate, String label) {
    return "BEGIN " + statement + "; RAISE EXCEPTION '" + label + "'; EXCEPTION WHEN SQLSTATE '" + sqlstate + "' THEN NULL; END;";
  }

  @Test void ruleRoutesSourceToCompanyJournalWithItsOwnNumbering() {
    scenario("e := pg_temp.entry('2043-01-10');"
        + "IF (SELECT journal_code FROM journal_entries WHERE id=e) <> 'OD' THEN RAISE EXCEPTION 'default changed'; END IF;"
        + "INSERT INTO tenant_journals(tenant_id,code,label,kind) VALUES ('" + A + "','ODM','Opérations diverses manuelles','misc');"
        + "INSERT INTO gl_journal_source_rules(tenant_id,source,journal_code) VALUES ('" + A + "','manual','ODM');"
        + "e := pg_temp.entry('2043-01-11');"
        + "SELECT journal_code||' '||piece_number INTO s FROM journal_entries WHERE id=e;"
        + "IF s <> 'ODM ODM-2043-000001' THEN RAISE EXCEPTION 'routed %', s; END IF;"
        + "SELECT journal_label||' '||batch_number INTO s FROM journal_batch_summary WHERE journal_code='ODM';"
        + "IF s <> 'Opérations diverses manuelles LOT-ODM-2043-01' THEN RAISE EXCEPTION 'summary %', s; END IF;"
        + "IF NOT EXISTS (SELECT 1 FROM company_journals WHERE code='ODM' AND NOT is_reference)"
        + " OR NOT EXISTS (SELECT 1 FROM company_journals WHERE code='VT' AND is_reference) THEN RAISE EXCEPTION 'company_journals'; END IF;"
        // Retirer la règle rend l'origine à son journal de référence.
        + "IF (SELECT default_journal||'>'||rule_journal FROM gl_journal_source_map WHERE source='manual') <> 'OD>ODM'"
        + " OR (SELECT default_journal FROM gl_journal_source_map WHERE source='ar_invoice') <> 'VT' THEN RAISE EXCEPTION 'source map'; END IF;"
        + "DELETE FROM gl_journal_source_rules WHERE tenant_id='" + A + "' AND source='manual';"
        + "e := pg_temp.entry('2043-01-12');"
        + "IF (SELECT journal_code FROM journal_entries WHERE id=e) <> 'OD' THEN RAISE EXCEPTION 'rule not removed'; END IF;");
  }

  @Test void invalidJournalsAndRulesAreRefused() {
    scenario("INSERT INTO tenant_journals(tenant_id,code,label,kind) VALUES ('" + A + "','CA','Caisse','cash');"
        + expect("INSERT INTO tenant_journals(tenant_id,code,label,kind) VALUES ('" + A + "','BQ','Banque bis','bank')", "QG048", "reference code reused")
        + expect("INSERT INTO gl_journal_source_rules(tenant_id,source,journal_code) VALUES ('" + A + "','treasury','ZZ')", "QG048", "unknown journal")
        + expect("INSERT INTO gl_journal_source_rules(tenant_id,source,journal_code) VALUES ('" + A + "','inconnue','CA')", "QG048", "unknown source")
        + "INSERT INTO gl_journal_source_rules(tenant_id,source,journal_code) VALUES ('" + A + "','treasury','CA');"
        + expect("UPDATE tenant_journals SET active=false WHERE code='CA'", "QG048", "deactivated while routed")
        + "DELETE FROM gl_journal_source_rules WHERE source='treasury';"
        + "UPDATE tenant_journals SET active=false WHERE code='CA';"
        + expect("INSERT INTO gl_journal_source_rules(tenant_id,source,journal_code) VALUES ('" + A + "','treasury','CA')", "QG048", "inactive journal")
        + "DELETE FROM tenant_journals WHERE code='CA';"
        + "IF EXISTS (SELECT 1 FROM tenant_journals WHERE code='CA') THEN RAISE EXCEPTION 'unused journal not deleted'; END IF;");
  }

  @Test void usedCompanyJournalCannotBeDeleted() {
    scenario("INSERT INTO tenant_journals(tenant_id,code,label,kind) VALUES ('" + A + "','ODM','OD manuelles','misc');"
        + "INSERT INTO gl_journal_source_rules(tenant_id,source,journal_code) VALUES ('" + A + "','manual','ODM');"
        + "PERFORM pg_temp.entry('2043-03-10');"
        + "DELETE FROM gl_journal_source_rules WHERE source='manual';"
        + expect("DELETE FROM tenant_journals WHERE code='ODM'", "QG048", "used journal deleted"));
  }

  @Test void viewerReadsButCannotConfigure() {
    scenario("PERFORM pg_temp.as_user('" + VIEWER + "');"
        + "IF NOT EXISTS (SELECT 1 FROM company_journals WHERE code='OD') THEN RAISE EXCEPTION 'viewer cannot read'; END IF;"
        + expect("INSERT INTO tenant_journals(tenant_id,code,label,kind) VALUES ('" + A + "','CA','Caisse','cash')", "42501", "viewer journal")
        + expect("INSERT INTO gl_journal_source_rules(tenant_id,source,journal_code) VALUES ('" + A + "','manual','OD')", "42501", "viewer rule"));
  }
}
