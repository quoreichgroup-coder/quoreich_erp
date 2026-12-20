package com.quoreich.qerp;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * V393 (coordination Achats / GL C-1, décision du propriétaire du 20/12/2026, « as SAP ») : une fois les soldes du
 * grand livre repris (reprise préparée ou validée), la reprise des dettes fournisseurs se fait à la même date (ou au
 * lendemain, premier jour de l'exercice, comme V369) — la date clé de migration unique de SAP. Paramètre
 * ap_general_settings.opening_date_from_gl, actif par défaut, désactivable par ap.settings.
 */
@SpringBootTest
class RepriseDateGrandLivreIT {
  private static final String DB = "qerp_it_ap_opening_gl_date";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String BALANCE = "jsonb_build_array("
      + "jsonb_build_object('code','521','debit',1000,'credit',0),"
      + "jsonb_build_object('code','401','debit',0,'credit',600),"
      + "jsonb_build_object('code','131','debit',0,'credit',400))";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A);
    PostgresFixture.applySyscohada(DB, A);
  }

  private void scenario(String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + ADMIN + "',true);"
        + "CREATE FUNCTION pg_temp.dettes(_cutoff date, _n text) RETURNS void LANGUAGE sql AS $f$"
        + " SELECT public.import_ap_opening_balances(_cutoff, 'dettes.csv', jsonb_build_array(jsonb_build_object("
        + "'supplier','Fournisseur Date GL','invoice_number',_n,'invoice_date','2041-11-15','due_date','2042-01-15','amount',100))) $f$;"
        + "INSERT INTO suppliers(tenant_id, name) VALUES ('" + A + "', 'Fournisseur Date GL');"
        + "SET LOCAL ROLE authenticated;"
        + "SELECT open_fiscal_year(create_fiscal_year('2042-01-01','2042-12-31'));"
        + "DO $test$ DECLARE r jsonb; BEGIN " + body + " END $test$; ROLLBACK;");
  }

  private static String expect(String statement, String sqlstate, String label) {
    return "BEGIN " + statement + "; RAISE EXCEPTION '" + label + "'; EXCEPTION WHEN SQLSTATE '" + sqlstate + "' THEN NULL; END;";
  }

  @Test void dateDeLaRepriseDuGrandLivreImposee() {
    scenario(
        // Sans reprise du grand livre, toute date reste admise (comportement V330).
        "PERFORM pg_temp.dettes('2041-11-30', 'FR-D-1');"
        + "r:=prepare_gl_opening_import('2041-12-31','balance.csv'," + BALANCE + ");"
        // Reprise GL préparée : une autre date est refusée…
        + expect("PERFORM pg_temp.dettes('2041-11-30', 'FR-D-2')", "QG041", "other date accepted")
        + expect("PERFORM pg_temp.dettes('2042-01-15', 'FR-D-3')", "QG041", "later date accepted")
        // … la même date et le lendemain (premier jour de l'exercice) passent.
        + "PERFORM pg_temp.dettes('2041-12-31', 'FR-D-4');"
        + "PERFORM pg_temp.dettes('2042-01-01', 'FR-D-5');"
        + "IF (SELECT count(*) FROM ap_opening_batches WHERE status='imported')<>3 THEN RAISE EXCEPTION 'batches'; END IF;");
  }

  @Test void controleDesactivable() {
    scenario("PERFORM prepare_gl_opening_import('2041-12-31','balance.csv'," + BALANCE + ");"
        + "INSERT INTO ap_general_settings(tenant_id, opening_date_from_gl) VALUES ('" + A + "', false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET opening_date_from_gl = false;"
        + "PERFORM pg_temp.dettes('2041-11-30', 'FR-D-6');"
        + "IF (SELECT count(*) FROM ap_opening_batches WHERE status='imported')<>1 THEN RAISE EXCEPTION 'off'; END IF;");
  }
}
