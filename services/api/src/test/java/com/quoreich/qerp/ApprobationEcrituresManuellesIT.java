package com.quoreich.qerp;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Lot GL-2 (V361, audit 48, G-02) : approbation des écritures manuelles et séparation des tâches.
 * Désactivée par défaut (décision D1) ; activée par société, avec un seuil facultatif.
 * Quand elle s'applique, l'auteur soumet, une autre personne titulaire de accounting.approve_entry approuve
 * (l'écriture est alors comptabilisée) ou rejette avec un motif. Aucun chemin direct ne contourne la règle.
 */
@SpringBootTest
class ApprobationEcrituresManuellesIT {
  private static final String DB = "qerp_it_gl_approbation";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String AUTHOR = PostgresFixture.ALPHA_USER;
  private static final String APPROVER = "dddddddd-0000-0000-0000-000000000004";
  private static final String VIEWER = "cccccccc-0000-0000-0000-000000000003";
  private static final String HEADER =
      "jsonb_build_object('entry_number','OD-APP','entry_date','2041-02-01','description','Saisie à approuver')";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, AUTHOR, "admin", A);
    PostgresFixture.applySyscohada(DB, A);
  }

  /** Corps exécuté en tant que propriétaire au début (préparation), puis bascule explicite vers authenticated. */
  private void scenario(String setting, String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + AUTHOR + "',true);"
        + "CREATE FUNCTION pg_temp.acc(_code text) RETURNS uuid LANGUAGE sql AS $f$ SELECT id FROM gl_accounts WHERE tenant_id='" + A
        + "' AND code=_code $f$;"
        + "CREATE FUNCTION pg_temp.lines(_amount numeric) RETURNS jsonb LANGUAGE sql AS $f$ SELECT jsonb_build_array("
        + "jsonb_build_object('account_id',pg_temp.acc('601'),'description','Achat','debit',_amount,'credit',0),"
        + "jsonb_build_object('account_id',pg_temp.acc('521'),'description','Banque','debit',0,'credit',_amount)) $f$;"
        + "CREATE FUNCTION pg_temp.as_user(_u uuid) RETURNS void LANGUAGE sql AS $f$ SELECT set_config('request.jwt.claim.sub',_u::text,true) $f$;"
        + "INSERT INTO auth.users(id) VALUES ('" + APPROVER + "'),('" + VIEWER + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + APPROVER + "','" + A + "','Approbateur'),('" + VIEWER + "','" + A + "','Lecteur');"
        + "SELECT test_support.grant_role('" + APPROVER + "','accountant','" + A + "');"
        + "SELECT test_support.grant_role('" + VIEWER + "','viewer','" + A + "');"
        + (setting == null ? "" : "INSERT INTO gl_control_settings(tenant_id,manual_approval,manual_approval_threshold) VALUES ('" + A + "'," + setting + ");")
        + "SET LOCAL ROLE authenticated;"
        + "DO $test$ DECLARE e uuid; r jsonb; BEGIN " + body + " END $test$; ROLLBACK;");
  }

  private static String expect(String statement, String sqlstate, String label) {
    return "BEGIN " + statement + "; RAISE EXCEPTION '" + label + "'; EXCEPTION WHEN SQLSTATE '" + sqlstate + "' THEN NULL; END;";
  }

  private static String status(String expected, String approval) {
    return "IF (SELECT status FROM journal_entries WHERE id=e) <> '" + expected + "' THEN RAISE EXCEPTION 'status %', (SELECT status FROM journal_entries WHERE id=e); END IF;"
        + "IF (SELECT approval_status FROM journal_entries WHERE id=e) IS DISTINCT FROM " + approval
        + " THEN RAISE EXCEPTION 'approval %', (SELECT approval_status FROM journal_entries WHERE id=e); END IF;";
  }

  @Test void disabledByDefaultPostsDirectly() {
    scenario(null, "r:=create_journal_entry(" + HEADER + ",pg_temp.lines(5000),true,NULL); e:=(r->>'id')::uuid;" + status("posted", "NULL"));
  }

  @Test void requiredEntryIsSubmittedThenApprovedByAnotherPerson() {
    scenario("true,NULL",
        "r:=create_journal_entry(" + HEADER + ",pg_temp.lines(250),true,NULL); e:=(r->>'id')::uuid;"
        + status("draft", "'submitted'")
        // L'auteur ne s'approuve pas, même administrateur.
        + expect("PERFORM decide_journal_entry(e,true,NULL)", "QG043", "self approval")
        // Un lecteur n'a pas le droit.
        + "PERFORM pg_temp.as_user('" + VIEWER + "');"
        + expect("PERFORM decide_journal_entry(e,true,NULL)", "42501", "viewer approval")
        + "PERFORM pg_temp.as_user('" + APPROVER + "');"
        + "PERFORM decide_journal_entry(e,true,'Pièce vue');"
        + status("posted", "'approved'")
        + "IF (SELECT decided_by FROM journal_entries WHERE id=e) <> '" + APPROVER + "' THEN RAISE EXCEPTION 'approver not stamped'; END IF;"
        + "IF (SELECT submitted_by FROM journal_entries WHERE id=e) <> '" + AUTHOR + "' THEN RAISE EXCEPTION 'submitter not stamped'; END IF;");
  }

  @Test void noDirectPathAroundApproval() {
    scenario("true,NULL",
        "r:=create_journal_entry(" + HEADER + ",pg_temp.lines(100),false,NULL); e:=(r->>'id')::uuid;"
        + status("draft", "NULL")
        + expect("UPDATE journal_entries SET status='posted' WHERE id=e", "QG043", "direct posting")
        + expect("UPDATE journal_entries SET approval_status='approved' WHERE id=e", "QG043", "approval forged")
        + "PERFORM submit_journal_entry(e);"
        + status("draft", "'submitted'")
        // Soumise : ni en-tête, ni lignes, ni suppression.
        + expect("UPDATE journal_entries SET description='modifiée' WHERE id=e", "QG043", "submitted header edited")
        + expect("INSERT INTO journal_lines(entry_id,account_id,debit,credit) VALUES (e,pg_temp.acc('601'),1,0)", "QG043", "submitted line added")
        + expect("DELETE FROM journal_entries WHERE id=e", "QG043", "submitted entry deleted"));
  }

  @Test void rejectNeedsReasonThenDraftIsEditableAndResubmitted() {
    scenario("true,NULL",
        "r:=create_journal_entry(" + HEADER + ",pg_temp.lines(100),true,NULL); e:=(r->>'id')::uuid;"
        + "PERFORM pg_temp.as_user('" + APPROVER + "');"
        + expect("PERFORM decide_journal_entry(e,false,'  ')", "22023", "reject without reason")
        + "PERFORM decide_journal_entry(e,false,'Mauvais compte');"
        + status("draft", "'rejected'")
        + "PERFORM pg_temp.as_user('" + AUTHOR + "');"
        + "UPDATE journal_lines SET account_id=pg_temp.acc('6031') WHERE entry_id=e AND debit>0;"
        + "PERFORM submit_journal_entry(e);"
        + status("draft", "'submitted'")
        + "PERFORM pg_temp.as_user('" + APPROVER + "');"
        + "PERFORM decide_journal_entry(e,true,NULL);"
        + status("posted", "'approved'"));
  }

  @Test void thresholdLetsSmallEntriesThrough() {
    scenario("true,1000",
        "r:=create_journal_entry(" + HEADER + ",pg_temp.lines(999),true,NULL); e:=(r->>'id')::uuid;" + status("posted", "NULL")
        + "r:=create_journal_entry(jsonb_set(" + HEADER + ",'{entry_number}','\"OD-APP-2\"'),pg_temp.lines(1000),true,NULL); e:=(r->>'id')::uuid;"
        + status("draft", "'submitted'"));
  }

  @Test void subledgerEntriesAreNotConcerned() {
    // Seules les écritures manuelles passent par l'approbation : les modules ont leurs propres circuits.
    scenario("true,NULL",
        "RESET ROLE;"
        + "INSERT INTO journal_entries(tenant_id,entry_number,entry_date,source,status,created_by) VALUES ('" + A
        + "','JE-AR','2041-02-02','ar_invoice','draft','" + AUTHOR + "') RETURNING id INTO e;"
        + "INSERT INTO journal_lines(entry_id,account_id,debit,credit) VALUES (e,pg_temp.acc('411'),10,0),(e,pg_temp.acc('701'),0,10);"
        + "UPDATE journal_entries SET status='posted' WHERE id=e;" + status("posted", "NULL"));
  }
}
