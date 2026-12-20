package com.quoreich.qerp;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Lot GL-4 (V363, audit 48, G-05, test T15 du cahier) : lettrage manuel, partiel et délettrage tracé sur les comptes
 * « lettrables ». Lettrage complet = code en majuscules, partiel = code en minuscules (convention Sage) ;
 * l'historique garde chaque groupe, de sorte que la situation d'un compte à une date passée reste exacte.
 */
@SpringBootTest
class LettrageManuelIT {
  private static final String DB = "qerp_it_gl_lettrage";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String VIEWER = "cccccccc-0000-0000-0000-000000000003";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A);
    PostgresFixture.applySyscohada(DB, A);
  }

  /**
   * Trois écritures sur le 401 (lettrable par défaut, rôle AP_PAYABLE) :
   * facture 1 000 au crédit le 10/01, règlement 600 au débit le 20/01, règlement 400 au débit le 05/02.
   * Les variables f, r1, r2 désignent les lignes 401 ; acc le compte 401.
   */
  private void scenario(String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + ADMIN + "',true);"
        + "INSERT INTO auth.users(id) VALUES ('" + VIEWER + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + VIEWER + "','" + A + "','Lecteur');"
        + "SELECT test_support.grant_role('" + VIEWER + "','viewer','" + A + "');"
        + "CREATE FUNCTION pg_temp.as_user(_u uuid) RETURNS void LANGUAGE sql AS $f$ SELECT set_config('request.jwt.claim.sub',_u::text,true) $f$;"
        + "CREATE FUNCTION pg_temp.je(_date date, _debit text, _credit text, _amount numeric) RETURNS uuid LANGUAGE plpgsql AS $f$"
        + " DECLARE e uuid; r uuid; BEGIN"
        + "  e := (public.create_journal_entry(jsonb_build_object('entry_number','OD-'||gen_random_uuid(),'entry_date',_date),"
        + "   jsonb_build_array(jsonb_build_object('account_id',(SELECT id FROM gl_accounts WHERE tenant_id='" + A + "' AND code=_debit),'debit',_amount,'credit',0),"
        + "                     jsonb_build_object('account_id',(SELECT id FROM gl_accounts WHERE tenant_id='" + A + "' AND code=_credit),'debit',0,'credit',_amount)),true)->>'id')::uuid;"
        + "  SELECT l.id INTO r FROM journal_lines l JOIN gl_accounts a ON a.id=l.account_id WHERE l.entry_id=e AND a.code='401';"
        + "  RETURN r; END $f$;"
        + "SET LOCAL ROLE authenticated;"
        + "DO $test$ DECLARE acc uuid := (SELECT id FROM gl_accounts WHERE tenant_id='" + A + "' AND code='401');"
        + " f uuid; r1 uuid; r2 uuid; r jsonb; p jsonb; n integer; BEGIN "
        + " f := pg_temp.je('2041-01-10','601','401',1000); r1 := pg_temp.je('2041-01-20','401','521',600); r2 := pg_temp.je('2041-02-05','401','521',400);"
        + body + " END $test$; ROLLBACK;");
  }

  private static String expect(String statement, String sqlstate, String label) {
    return "BEGIN " + statement + "; RAISE EXCEPTION '" + label + "'; EXCEPTION WHEN SQLSTATE '" + sqlstate + "' THEN NULL; END;";
  }

  @Test void partialThenFullLetteringKeepsTheSituationAtEachDate() {
    scenario("p := letter_gl_lines(ARRAY[f, r1], 'premier règlement');"
        + "IF p->>'kind'<>'partial' OR (p->>'residual')::numeric<>-400 OR p->>'code'<>lower(p->>'code') OR (p->>'lettered_on')::date<>'2041-01-20'"
        + " THEN RAISE EXCEPTION 'partial %', p; END IF;"
        + "IF (SELECT lettering_code FROM journal_lines WHERE id=f)<>p->>'code' THEN RAISE EXCEPTION 'code not on line'; END IF;"
        // Le partiel garde les lignes ouvertes, avec le résidu du groupe.
        + "IF (SELECT count(*) FROM gl_open_items(acc,'2041-01-31'))<>2"
        + " OR (SELECT DISTINCT group_residual FROM gl_open_items(acc,'2041-01-31'))<>-400 THEN RAISE EXCEPTION 'open items after partial'; END IF;"
        // Le second règlement complète le groupe : lettrage complet, le partiel est absorbé.
        + "r := letter_gl_lines(ARRAY[f, r1, r2], NULL);"
        + "IF r->>'kind'<>'full' OR (r->>'residual')::numeric<>0 OR r->>'code'<>upper(r->>'code') OR (r->>'lettered_on')::date<>'2041-02-05'"
        + " THEN RAISE EXCEPTION 'full %', r; END IF;"
        + "IF (SELECT ended_on FROM gl_letterings WHERE id=(p->>'id')::uuid) IS NULL THEN RAISE EXCEPTION 'partial not closed'; END IF;"
        + "SELECT count(*) INTO n FROM gl_open_items(acc,'2041-02-28'); IF n<>0 THEN RAISE EXCEPTION 'still open %', n; END IF;"
        // Situation à date passée : au 31/01 seul le partiel existait, au 15/01 rien n'était lettré.
        + "IF (SELECT string_agg(lettering_kind, ',') FROM gl_open_items(acc,'2041-01-31'))<>'partial,partial' THEN RAISE EXCEPTION 'history 31/01'; END IF;"
        + "IF (SELECT count(*) FROM gl_open_items(acc,'2041-01-15') WHERE lettering_code IS NULL)<>1 THEN RAISE EXCEPTION 'history 15/01'; END IF;");
  }

  @Test void unletteringNeedsAReasonAndIsTraced() {
    scenario("r := letter_gl_lines(ARRAY[f, r1, r2], NULL);"
        + expect("PERFORM unletter_gl((r->>'id')::uuid, '  ')", "22023", "no reason")
        + "PERFORM unletter_gl((r->>'id')::uuid, 'erreur de rapprochement');"
        + "IF EXISTS (SELECT 1 FROM journal_lines WHERE id IN (f,r1,r2) AND lettering_code IS NOT NULL) THEN RAISE EXCEPTION 'codes kept'; END IF;"
        + "IF (SELECT cancel_reason FROM gl_letterings WHERE id=(r->>'id')::uuid)<>'erreur de rapprochement' THEN RAISE EXCEPTION 'not traced'; END IF;"
        + "IF (SELECT count(*) FROM gl_lettering_lines WHERE lettering_id=(r->>'id')::uuid)<>3 THEN RAISE EXCEPTION 'history lost'; END IF;"
        + expect("PERFORM unletter_gl((r->>'id')::uuid, 'encore')", "QG045", "unlettered twice")
        // Les lignes redeviennent lettrables.
        + "PERFORM letter_gl_lines(ARRAY[f, r1, r2], NULL);");
  }

  @Test void controlsOnLinesAndAccounts() {
    scenario(expect("PERFORM letter_gl_lines(ARRAY[f], NULL)", "QG045", "single line")
        + expect("PERFORM letter_gl_lines(ARRAY[r1, r2], NULL)", "QG045", "same side only")
        // Le 521 n'est pas lettrable par défaut.
        + "PERFORM letter_gl_lines(ARRAY[f, r1], NULL);"
        + expect("PERFORM letter_gl_lines(ARRAY[f, r2], NULL)", "QG045", "line of a partial group outside the group")
        + expect("PERFORM letter_gl_lines(ARRAY[(SELECT id FROM journal_lines WHERE entry_id=(SELECT entry_id FROM journal_lines WHERE id=r1) AND id<>r1),"
            + "(SELECT id FROM journal_lines WHERE entry_id=(SELECT entry_id FROM journal_lines WHERE id=r2) AND id<>r2)], NULL)", "QG045", "not reconcilable")
        + expect("UPDATE journal_lines SET lettering_code='ZZ' WHERE id=r2", "QG040", "direct code write"));
  }

  @Test void proposalsPairEqualAmountsOldestFirst() {
    scenario("PERFORM pg_temp.je('2041-03-01','601','401',250); PERFORM pg_temp.je('2041-03-10','401','521',250);"
        + "SELECT count(*) INTO n FROM gl_lettering_proposals(acc); IF n<>1 THEN RAISE EXCEPTION 'proposals %', n; END IF;"
        + "IF (SELECT amount FROM gl_lettering_proposals(acc))<>250 THEN RAISE EXCEPTION 'amount'; END IF;"
        + "PERFORM letter_gl_lines(ARRAY[(SELECT debit_line_id FROM gl_lettering_proposals(acc)),(SELECT credit_line_id FROM gl_lettering_proposals(acc))], NULL);"
        + "SELECT count(*) INTO n FROM gl_lettering_proposals(acc); IF n<>0 THEN RAISE EXCEPTION 'proposal kept'; END IF;");
  }

  @Test void viewerCannotLetter() {
    scenario("PERFORM pg_temp.as_user('" + VIEWER + "');"
        + expect("PERFORM letter_gl_lines(ARRAY[f, r1], NULL)", "42501", "viewer lettered")
        + expect("INSERT INTO gl_letterings(tenant_id,account_id,code,kind,lettered_on) VALUES ('" + A + "',acc,'ZZ','full','2041-01-01')", "42501", "direct insert"));
  }
}
