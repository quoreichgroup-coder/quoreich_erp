package com.quoreich.qerp;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * WP32 (V420, audit 48 §22) : import d'écritures courantes depuis un fichier.
 * Préparation ligne par ligne et pièce par pièce, validation par une seconde personne, une écriture d'origine
 * « manual » par pièce, créée sous les droits du valideur : l'approbation des écritures manuelles (V361) s'applique.
 */
@SpringBootTest
class ImportEcrituresIT {
  private static final String DB = "qerp_it_gl_import_ecritures";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String PREPARER = PostgresFixture.ALPHA_USER;
  private static final String VALIDATOR = "eeeeeeee-0000-0000-0000-000000000005";
  private static final String VIEWER = "cccccccc-0000-0000-0000-000000000003";
  /** Deux pièces équilibrées : achat payé (601 / 521) et vente encaissée (521 / 701). */
  private static final String GOOD = "jsonb_build_array("
      + "jsonb_build_object('piece','IMP-1','date','15/03/2042','code','601','label','Fournitures','debit','100,00'),"
      + "jsonb_build_object('piece','IMP-1','date','15/03/2042','code','521','credit',100),"
      + "jsonb_build_object('piece','IMP-2','date','2042-04-02','code','521','label','Vente comptoir','debit',50),"
      + "jsonb_build_object('piece','IMP-2','date','2042-04-02','code','701','credit','50'))";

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
        + "SELECT open_fiscal_year(create_fiscal_year('2042-01-01','2042-12-31'));"
        + "DO $test$ DECLARE run uuid; run2 uuid; ax uuid; r jsonb; n integer; BEGIN " + body + " END $test$; ROLLBACK;");
  }

  private static String expect(String statement, String sqlstate, String label) {
    return "BEGIN " + statement + "; RAISE EXCEPTION '" + label + "'; EXCEPTION WHEN SQLSTATE '" + sqlstate + "' THEN NULL; END;";
  }

  @Test void preparedThenValidatedBySecondPerson() {
    scenario("r:=prepare_gl_entry_import('ecritures.xlsx'," + GOOD + "); run:=(r->>'id')::uuid;"
        + "IF r->>'status'<>'prepared' OR (r->>'error_count')::int<>0 OR (r->>'piece_count')::int<>2 OR (r->>'total_debit')::numeric<>150"
        + " THEN RAISE EXCEPTION 'prepared %', r; END IF;"
        + "IF EXISTS (SELECT 1 FROM journal_entries WHERE entry_number IN ('IMP-1','IMP-2')) THEN RAISE EXCEPTION 'posted at preparation'; END IF;"
        + expect("PERFORM validate_gl_entry_import(run)", "QG060", "preparer validated")
        + "PERFORM pg_temp.as_user('" + VALIDATOR + "');"
        + "r:=validate_gl_entry_import(run);"
        + "IF r->>'status'<>'validated' THEN RAISE EXCEPTION 'not validated %', r; END IF;"
        + "SELECT count(*) INTO n FROM journal_entries WHERE tenant_id='" + A + "' AND source='manual' AND status='posted' AND entry_number IN ('IMP-1','IMP-2');"
        + "IF n<>2 THEN RAISE EXCEPTION 'entries %', n; END IF;"
        + "IF (SELECT entry_date FROM journal_entries WHERE entry_number='IMP-2')<>'2042-04-02' THEN RAISE EXCEPTION 'date'; END IF;"
        + "IF EXISTS (SELECT 1 FROM gl_entry_import_rows WHERE import_id=run AND status='ok' AND entry_id IS NULL) THEN RAISE EXCEPTION 'rows not linked'; END IF;"
        + "IF (SELECT sum(l.debit-l.credit) FROM journal_lines l JOIN gl_accounts a ON a.id=l.account_id JOIN journal_entries e ON e.id=l.entry_id"
        + "     WHERE e.entry_number IN ('IMP-1','IMP-2') AND a.code='521')<>-50 THEN RAISE EXCEPTION 'bank movement'; END IF;"
        + expect("PERFORM validate_gl_entry_import(run)", "QG060", "validated twice"));
  }

  @Test void rowsAndPiecesAreChecked() {
    scenario("r:=prepare_gl_entry_import('erreurs.csv',jsonb_build_array("
        + "jsonb_build_object('piece','A','date','15/03/2042','code','999999','debit',10),"   // compte inconnu
        + "jsonb_build_object('piece','A','date','15/03/2042','code','521','credit',10),"     // pièce entraînée par l'erreur
        + "jsonb_build_object('date','15/03/2042','code','601','debit',5),"                   // pièce manquante
        + "jsonb_build_object('piece','B','date','15/03/2042','code','601','debit',30),"
        + "jsonb_build_object('piece','B','date','15/03/2042','code','521','credit',20),"     // déséquilibre
        + "jsonb_build_object('piece','C','date','15/03/2042','code','601','debit',7),"       // une seule ligne
        + "jsonb_build_object('piece','D','date','10/01/2043','code','601','debit',8),"
        + "jsonb_build_object('piece','D','date','10/01/2043','code','521','credit',8),"      // hors exercice
        + "jsonb_build_object('piece','E','date','pas une date','code','601','debit',1))); run:=(r->>'id')::uuid;"
        + "IF (r->>'error_count')::int<>9 OR (r->>'piece_count')::int<>0 THEN RAISE EXCEPTION 'errors %', r; END IF;"
        + "IF NOT EXISTS (SELECT 1 FROM gl_entry_import_rows WHERE import_id=run AND account_code='999999' AND message ILIKE '%inconnu%') THEN RAISE EXCEPTION 'unknown'; END IF;"
        + "IF NOT EXISTS (SELECT 1 FROM gl_entry_import_rows WHERE import_id=run AND piece='B' AND message ILIKE '%déséquilibr%') THEN RAISE EXCEPTION 'unbalanced'; END IF;"
        + "IF NOT EXISTS (SELECT 1 FROM gl_entry_import_rows WHERE import_id=run AND piece='C' AND message ILIKE '%deux lignes%') THEN RAISE EXCEPTION 'single line'; END IF;"
        + "IF NOT EXISTS (SELECT 1 FROM gl_entry_import_rows WHERE import_id=run AND piece='D' AND status='error') THEN RAISE EXCEPTION 'outside fiscal year'; END IF;"
        + "PERFORM pg_temp.as_user('" + VALIDATOR + "');"
        + expect("PERFORM validate_gl_entry_import(run)", "QG060", "errors validated")
        + "PERFORM cancel_gl_entry_import(run);"
        + "IF (SELECT status FROM gl_entry_imports WHERE id=run)<>'cancelled' THEN RAISE EXCEPTION 'not cancelled'; END IF;");
  }

  @Test void manualEntryApprovalStillApplies() {
    scenario("INSERT INTO gl_control_settings(tenant_id, manual_approval) VALUES ('" + A + "', true)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET manual_approval = true;"
        + "r:=prepare_gl_entry_import('ecritures.xlsx'," + GOOD + "); run:=(r->>'id')::uuid;"
        + "PERFORM pg_temp.as_user('" + VALIDATOR + "');"
        + "r:=validate_gl_entry_import(run);"
        + "SELECT count(*) INTO n FROM journal_entries WHERE entry_number IN ('IMP-1','IMP-2') AND status<>'posted' AND approval_status='submitted';"
        + "IF n<>2 THEN RAISE EXCEPTION 'approval bypassed (%)', n; END IF;");
  }

  @Test void sameFileTwiceIsRefused() {
    scenario("r:=prepare_gl_entry_import('a.xlsx'," + GOOD + "); run:=(r->>'id')::uuid;"
        + "r:=prepare_gl_entry_import('b.xlsx'," + GOOD + "); run2:=(r->>'id')::uuid;"
        + "PERFORM pg_temp.as_user('" + VALIDATOR + "');"
        + "PERFORM validate_gl_entry_import(run);"
        // Préparé avant la validation du premier : refusé à la validation, rien n'est passé deux fois.
        + expect("PERFORM validate_gl_entry_import(run2)", "QG060", "second import of the same file validated")
        + "SELECT count(*) INTO n FROM journal_entries WHERE entry_number IN ('IMP-1','IMP-2'); IF n<>2 THEN RAISE EXCEPTION 'double posting %', n; END IF;"
        // Préparé après : signalé pièce par pièce dès la préparation.
        + "PERFORM pg_temp.as_user('" + PREPARER + "');"
        + "r:=prepare_gl_entry_import('c.xlsx'," + GOOD + ");"
        + "IF (r->>'error_count')::int<>4 OR NOT EXISTS (SELECT 1 FROM gl_entry_import_rows WHERE import_id=(r->>'id')::uuid AND message ILIKE '%déjà présente%')"
        + " THEN RAISE EXCEPTION 'duplicate not flagged %', r; END IF;");
  }

  @Test void refusalOnlyPostingRevealsIsShownAtPreparation() {
    // Section analytique obligatoire sur les comptes 6 : le fichier n'en porte pas, la pièce IMP-1 est signalée.
    scenario("INSERT INTO analytic_axes(tenant_id,code,name) VALUES ('" + A + "','CC','Centre') RETURNING id INTO ax;"
        + "INSERT INTO analytic_rules(tenant_id,axis_id,account_prefix,requirement) VALUES ('" + A + "',ax,'6','required');"
        + "r:=prepare_gl_entry_import('e.xlsx'," + GOOD + "); run:=(r->>'id')::uuid;"
        + "IF NOT EXISTS (SELECT 1 FROM gl_entry_import_rows WHERE import_id=run AND piece='IMP-1' AND status='error')"
        + "  OR EXISTS (SELECT 1 FROM gl_entry_import_rows WHERE import_id=run AND piece='IMP-2' AND status='error')"
        + " THEN RAISE EXCEPTION 'dry run %', (SELECT jsonb_agg(to_jsonb(x)) FROM gl_entry_import_rows x WHERE import_id=run); END IF;"
        + "IF EXISTS (SELECT 1 FROM journal_entries WHERE entry_number IN ('IMP-1','IMP-2')) THEN RAISE EXCEPTION 'dry run left an entry'; END IF;");
  }

  @Test void onlyAuthorisedPeopleAndNoShortcut() {
    scenario("PERFORM pg_temp.as_user('" + VIEWER + "');"
        + expect("PERFORM prepare_gl_entry_import('e.xlsx'," + GOOD + ")", "42501", "viewer prepared")
        + "PERFORM pg_temp.as_user('" + PREPARER + "');"
        + expect("INSERT INTO gl_entry_imports(tenant_id,status) VALUES ('" + A + "','validated')", "42501", "direct insert")
        + "r:=prepare_gl_entry_import('e.xlsx'," + GOOD + "); run:=(r->>'id')::uuid;"
        + expect("PERFORM gl_entry_import_finish(run, '[]'::jsonb)", "QG060", "preparer finished own import")
        + "PERFORM pg_temp.as_user('" + VALIDATOR + "');"
        // Marquer l'import validé sans créer ses écritures est refusé.
        + expect("PERFORM gl_entry_import_finish(run, '[]'::jsonb)", "QG060", "finished without entries"));
  }
}
