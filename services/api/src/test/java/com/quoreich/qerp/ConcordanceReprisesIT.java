package com.quoreich.qerp;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Lot GL-9 (V369, coordination Achats ↔ GL C-1) : le 401 repris au grand livre (V362) doit concorder avec les
 * factures fournisseurs reprises (V330) à la même date. Paramètre par société : avertissement (défaut), blocage ou rien.
 */
@SpringBootTest
class ConcordanceReprisesIT {
  private static final String DB = "qerp_it_gl_concordance_reprises";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String PREPARER = PostgresFixture.ALPHA_USER;
  private static final String VALIDATOR = "eeeeeeee-0000-0000-0000-000000000005";
  private static final String VIEWER = "cccccccc-0000-0000-0000-000000000003";
  /** Balance équilibrée : banque 1 000 au débit ; fournisseurs 600 et capitaux 400 au crédit. */
  private static final String BALANCE = "jsonb_build_array("
      + "jsonb_build_object('code','521','debit',1000,'credit',0),"
      + "jsonb_build_object('code','401','debit',0,'credit',600),"
      + "jsonb_build_object('code','131','debit',0,'credit',400))";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, PREPARER, "admin", A);
    PostgresFixture.applySyscohada(DB, A);
  }

  private void scenario(String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + PREPARER + "',true);"
        + "CREATE FUNCTION pg_temp.as_user(_u uuid) RETURNS void LANGUAGE sql AS $f$ SELECT set_config('request.jwt.claim.sub',_u::text,true) $f$;"
        + "CREATE FUNCTION pg_temp.dettes(_cutoff date, _rows jsonb) RETURNS void LANGUAGE sql AS $f$"
        + " SELECT public.import_ap_opening_balances(_cutoff, 'dettes.csv', _rows) $f$;"
        + "INSERT INTO auth.users(id) VALUES ('" + VALIDATOR + "'),('" + VIEWER + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + VALIDATOR + "','" + A + "','Valideur'),('" + VIEWER + "','" + A + "','Lecteur');"
        + "SELECT test_support.grant_role('" + VALIDATOR + "','admin','" + A + "');"
        + "SELECT test_support.grant_role('" + VIEWER + "','viewer','" + A + "');"
        + "INSERT INTO suppliers(tenant_id, name) VALUES ('" + A + "', 'Fournisseur Reprise C1');"
        + "SET LOCAL ROLE authenticated;"
        + "SELECT open_fiscal_year(create_fiscal_year('2042-01-01','2042-12-31'));"
        + "DO $test$ DECLARE run uuid; run2 uuid; r jsonb; BEGIN " + body + " END $test$; ROLLBACK;");
  }

  private static String dette(String number, int amount) {
    return "jsonb_build_object('supplier','Fournisseur Reprise C1','invoice_number','" + number
        + "','invoice_date','2041-11-15','due_date','2042-01-15','amount'," + amount + ")";
  }

  private static String expect(String statement, String sqlstate, String label) {
    return "BEGIN " + statement + "; RAISE EXCEPTION '" + label + "'; EXCEPTION WHEN SQLSTATE '" + sqlstate + "' THEN NULL; END;";
  }

  @Test void avertissementParDefaut() {
    scenario("PERFORM pg_temp.dettes('2041-12-31', jsonb_build_array(" + dette("FR-C1-1", 500) + "));"
        + "r:=prepare_gl_opening_import('2041-12-31','balance.csv'," + BALANCE + "); run:=(r->>'id')::uuid;"
        + "r:=gl_opening_ap_concordance('2041-12-31', run);"
        + "IF r->>'mode'<>'warn' OR (r->>'gl_total')::numeric<>600 OR (r->>'ap_total')::numeric<>500 OR (r->>'gap')::numeric<>100"
        + "   OR (r->>'concordant')::boolean OR r->'accounts'->0->>'code'<>'401' OR (r->'accounts'->0->>'invoices')::int<>1"
        + " THEN RAISE EXCEPTION 'concordance %', r; END IF;"
        // En avertissement, la reprise se valide et renvoie le résultat du contrôle.
        + "PERFORM pg_temp.as_user('" + VALIDATOR + "');"
        + "r:=validate_gl_opening_import(run);"
        + "IF r->>'status'<>'validated' OR (r->'ap_concordance'->>'concordant')::boolean THEN RAISE EXCEPTION 'warn %', r; END IF;"
        // Après validation, la lecture porte sur l'écriture comptabilisée.
        + "r:=gl_opening_ap_concordance('2041-12-31');"
        + "IF (r->>'gl_total')::numeric<>600 THEN RAISE EXCEPTION 'after %', r; END IF;");
  }

  @Test void blocageJusquaConcordance() {
    scenario("PERFORM set_gl_opening_settings('block');"
        + "PERFORM pg_temp.dettes('2041-12-31', jsonb_build_array(" + dette("FR-C1-1", 500) + "));"
        + "r:=prepare_gl_opening_import('2041-12-31','balance.csv'," + BALANCE + "); run:=(r->>'id')::uuid;"
        + "PERFORM pg_temp.as_user('" + VALIDATOR + "');"
        + expect("PERFORM validate_gl_opening_import(run)", "QG044", "block not enforced")
        // La facture manquante reprise, les deux reprises concordent : la validation passe.
        + "PERFORM pg_temp.as_user('" + PREPARER + "');"
        + "PERFORM pg_temp.dettes('2041-12-31', jsonb_build_array(" + dette("FR-C1-2", 100) + "));"
        + "PERFORM pg_temp.as_user('" + VALIDATOR + "');"
        + "r:=validate_gl_opening_import(run);"
        + "IF r->>'status'<>'validated' OR NOT (r->'ap_concordance'->>'concordant')::boolean THEN RAISE EXCEPTION 'block ok %', r; END IF;");
  }

  @Test void dateDifferenteSignaleeEtParametreProtege() {
    scenario("PERFORM pg_temp.dettes('2041-11-30', jsonb_build_array(" + dette("FR-C1-3", 600) + "));"
        + "r:=prepare_gl_opening_import('2041-12-31','balance.csv'," + BALANCE + "); run:=(r->>'id')::uuid;"
        + "r:=gl_opening_ap_concordance('2041-12-31', run);"
        + "IF (r->>'concordant')::boolean OR jsonb_array_length(r->'other_dates')<>1 OR r->'other_dates'->0->>'cutoff_date'<>'2041-11-30'"
        + " THEN RAISE EXCEPTION 'other date %', r; END IF;"
        + expect("PERFORM set_gl_opening_settings('maybe')", "QG044", "bad mode")
        + "PERFORM pg_temp.as_user('" + VIEWER + "');"
        + expect("PERFORM set_gl_opening_settings('off')", "42501", "viewer changed setting")
        + expect("PERFORM gl_opening_reference()", "42501", "viewer read reference")
        // Sans contrôle, la validation ne renvoie pas de concordance.
        + "PERFORM pg_temp.as_user('" + PREPARER + "');"
        + "PERFORM set_gl_opening_settings('off');"
        + "PERFORM pg_temp.as_user('" + VALIDATOR + "');"
        + "r:=validate_gl_opening_import(run);"
        + "IF r->>'status'<>'validated' OR r ? 'ap_concordance' THEN RAISE EXCEPTION 'off %', r; END IF;");
  }

  /** Lot daté du premier jour de l'exercice = même ouverture ; une reprise préparée restée en attente ne double pas le GL. */
  @Test void lendemainAdmisEtRepriseEnAttenteNonComptee() {
    scenario("PERFORM pg_temp.dettes('2042-01-01', jsonb_build_array(" + dette("FR-C1-4", 600) + "));"
        + "r:=prepare_gl_opening_import('2041-12-31','balance.csv'," + BALANCE + "); run:=(r->>'id')::uuid;"
        + "r:=prepare_gl_opening_import('2041-12-31','balance-bis.csv'," + BALANCE + "); run2:=(r->>'id')::uuid;"
        + "r:=gl_opening_reference(); IF r->>'status'<>'prepared' OR r->>'balance_date'<>'2041-12-31' THEN RAISE EXCEPTION 'reference %', r; END IF;"
        + "r:=gl_opening_ap_concordance('2041-12-31', run);"
        + "IF NOT (r->>'concordant')::boolean OR jsonb_array_length(r->'other_dates')<>0 THEN RAISE EXCEPTION 'next day %', r; END IF;"
        + "PERFORM pg_temp.as_user('" + VALIDATOR + "');"
        + "PERFORM validate_gl_opening_import(run);"
        + "r:=gl_opening_reference(); IF r->>'status'<>'validated' OR (r->>'import_id')::uuid<>run THEN RAISE EXCEPTION 'reference validated %', r; END IF;"
        + "r:=gl_opening_ap_concordance('2041-12-31', run2);"
        + "IF (r->>'gl_total')::numeric<>600 OR NOT (r->>'concordant')::boolean THEN RAISE EXCEPTION 'doubled %', r; END IF;"
        // Reprise validée puis contre-passée (même date) : la reprise préparée qui la remplace prend le relais.
        + expect("PERFORM reverse_gl_opening_import(run, ' ')", "QG044", "reversal without reason")
        + "r:=reverse_gl_opening_import(run, 'Reprise erronée');"
        + "IF r->>'status'<>'cancelled' OR NOT EXISTS (SELECT 1 FROM journal_entries WHERE id=(r->>'reversal_entry_id')::uuid"
        + "   AND entry_date='2041-12-31' AND source='reversal' AND status='posted')"
        + "   OR (SELECT status FROM journal_entries WHERE id=(SELECT entry_id FROM gl_opening_imports WHERE id=run))<>'reversed'"
        + " THEN RAISE EXCEPTION 'opening reversal %', r; END IF;"
        + expect("PERFORM reverse_gl_opening_import(run, 'deux fois')", "QG044", "reversed twice")
        + "r:=gl_opening_reference(); IF r->>'status'<>'prepared' OR (r->>'import_id')::uuid<>run2 THEN RAISE EXCEPTION 'reference after reversal %', r; END IF;"
        + "r:=gl_opening_ap_concordance('2041-12-31', run2);"
        + "IF (r->>'gl_total')::numeric<>600 OR NOT (r->>'concordant')::boolean THEN RAISE EXCEPTION 'after reversal %', r; END IF;"
        // La reprise de remplacement se valide malgré la contre-passation datée du même jour.
        + "r:=validate_gl_opening_import(run2);"
        + "IF r->>'status'<>'validated' OR NOT (r->'ap_concordance'->>'concordant')::boolean THEN RAISE EXCEPTION 'redo %', r; END IF;"
        + "r:=gl_opening_reference(); IF (r->>'import_id')::uuid<>run2 OR r->>'status'<>'validated' THEN RAISE EXCEPTION 'reference redo %', r; END IF;");
  }
}
