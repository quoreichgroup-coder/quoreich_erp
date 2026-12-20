package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Lot GL-1 (V360, audit 48) :
 * <ul>
 *   <li>G-01 — toute origine d'écriture produite par un module est rattachée au passage au grand livre ;
 *       sinon le réglage « à la demande » du module est ignoré sans bruit ;</li>
 *   <li>G-03 — une écriture manuelle se crée en une transaction (rien ne reste en cas de refus) et une relance
 *       avec la même clé de requête ne crée pas de seconde écriture.</li>
 * </ul>
 */
@SpringBootTest
class OriginesEtSaisieGrandLivreIT {
  private static final String DB = "qerp_it_gl_origines_saisie";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String USER = PostgresFixture.ALPHA_USER;

  /**
   * Origines propres au grand livre : elles naissent dans le GL et passent toujours à la validation.
   * Une origine nouvelle doit être ajoutée ici (décision GL) ou dans gl_transfer_sources (module source).
   */
  private static final Set<String> GL_NATIVE = Set.of("manual", "reversal", "reclassification", "year_end_result", "fx_revaluation", "opening_balance",
      // V368 : liquidation de la TVA au gel d'une déclaration, propre au grand livre (gl_known_source).
      "vat_settlement");

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, USER, "admin", A);
    PostgresFixture.applySyscohada(DB, A);
  }

  private void scenario(String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + USER + "',true);"
        + "CREATE FUNCTION pg_temp.acc(_code text) RETURNS uuid LANGUAGE sql AS $f$ SELECT id FROM gl_accounts WHERE tenant_id='" + A
        + "' AND code=_code $f$;"
        + "CREATE FUNCTION pg_temp.lines(_debit numeric, _credit numeric) RETURNS jsonb LANGUAGE sql AS $f$ SELECT jsonb_build_array("
        + "jsonb_build_object('account_id',pg_temp.acc('601'),'description','Achat','debit',_debit,'credit',0),"
        + "jsonb_build_object('account_id',pg_temp.acc('521'),'description','Banque','debit',0,'credit',_credit)) $f$;"
        + "CREATE FUNCTION pg_temp.raw_entry(_source text, _d date) RETURNS uuid LANGUAGE plpgsql AS $f$ DECLARE e uuid; BEGIN "
        + "INSERT INTO journal_entries(tenant_id,entry_number,entry_date,source,status,created_by) VALUES ('" + A
        + "','TEST-'||gen_random_uuid(),_d,_source,'draft','" + USER + "') RETURNING id INTO e;"
        + "INSERT INTO journal_lines(entry_id,account_id,debit,credit) VALUES (e,pg_temp.acc('601'),100,0),(e,pg_temp.acc('521'),0,100);"
        + "UPDATE journal_entries SET status='posted' WHERE id=e; RETURN e; END $f$;"
        + "DO $test$ DECLARE e uuid; r jsonb; r2 jsonb; n integer; BEGIN " + body + " END $test$; ROLLBACK;");
  }

  // ─── G-01 ───────────────────────────────────────────────────────────────────────────────────────

  @Test void payrollAdvanceFollowsPayrollTransferSetting() {
    scenario("INSERT INTO gl_transfer_settings(tenant_id,module_code,timing) VALUES ('" + A + "','PAYROLL','on_request');"
        + "e:=pg_temp.raw_entry('payroll_advance','2041-01-10');"
        + "IF (SELECT status FROM journal_entries WHERE id=e)<>'pending' THEN RAISE EXCEPTION 'payroll_advance posted immediately'; END IF;");
  }

  @Test void maintenanceLabourFollowsMaintenanceTransferSetting() {
    scenario("INSERT INTO gl_transfer_settings(tenant_id,module_code,timing) VALUES ('" + A + "','MAINTENANCE','on_request');"
        + "e:=pg_temp.raw_entry('maintenance_labour','2041-01-11');"
        + "IF (SELECT status FROM journal_entries WHERE id=e)<>'pending' THEN RAISE EXCEPTION 'maintenance_labour posted immediately'; END IF;");
  }

  /**
   * Garde de schéma : chaque origine littérale écrite par une fonction (3e argument de post_two_line_entry[_as],
   * ou colonne source d'un INSERT INTO journal_entries) est soit rattachée à un module, soit propre au GL.
   * Les origines calculées (variables) échappent à ce balayage : elles sont couvertes par les tests de leur module.
   */
  @Test void everyLiteralPostingSourceIsClassified() {
    String bodies = PostgresFixture.textAsAdmin(DB, "SELECT string_agg(p.prosrc, chr(1)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace"
        + " WHERE n.nspname IN ('public','qerp_module_internal') AND p.prosrc ~* '(post_two_line_entry|journal_entries)'");
    Set<String> classified = new TreeSet<>(List.of(PostgresFixture.textAsAdmin(DB, "SELECT string_agg(source, ',') FROM gl_transfer_sources").split(",")));
    classified.addAll(GL_NATIVE);
    Set<String> found = literalSources(bodies);
    assertThat(found).as("le balayage doit trouver les origines connues").contains("ar_invoice", "payroll_advance", "maintenance_labour", "treasury");
    Set<String> missing = new TreeSet<>(found);
    missing.removeAll(classified);
    assertThat(missing).as("origines d'écriture non rattachées au passage au grand livre").isEmpty();
  }

  static Set<String> literalSources(String bodies) {
    Set<String> out = new TreeSet<>();
    Matcher two = Pattern.compile("post_two_line_entry(?:_as)?\\s*\\(\\s*[^,()]+,\\s*[^,()]+,\\s*'([a-z_]+)'").matcher(bodies);
    while (two.find()) out.add(two.group(1));
    Matcher ins = Pattern.compile("INSERT\\s+INTO\\s+(?:public\\.)?journal_entries\\s*\\(([^)]*)\\)\\s*VALUES\\s*\\(", Pattern.CASE_INSENSITIVE).matcher(bodies);
    while (ins.find()) {
      List<String> cols = new ArrayList<>();
      for (String c : ins.group(1).split(",")) cols.add(c.trim().toLowerCase());
      int idx = cols.indexOf("source");
      if (idx < 0) continue;
      List<String> vals = topLevelValues(bodies, ins.end());
      if (idx < vals.size() && vals.get(idx).matches("'[a-z_]+'")) out.add(vals.get(idx).replace("'", ""));
    }
    return out;
  }

  /** Valeurs d'un VALUES ( … ) au premier niveau : ni les virgules entre parenthèses ni celles des chaînes ne séparent. */
  static List<String> topLevelValues(String s, int start) {
    List<String> vals = new ArrayList<>();
    StringBuilder cur = new StringBuilder();
    int depth = 0;
    boolean quoted = false;
    for (int i = start; i < s.length(); i++) {
      char ch = s.charAt(i);
      if (ch == '\'') quoted = !quoted;
      if (!quoted) {
        if (ch == '(') depth++;
        if (ch == ')') { if (depth == 0) break; depth--; }
        if (ch == ',' && depth == 0) { vals.add(cur.toString().trim()); cur.setLength(0); continue; }
      }
      cur.append(ch);
    }
    vals.add(cur.toString().trim());
    return vals;
  }

  // ─── G-03 ───────────────────────────────────────────────────────────────────────────────────────

  private static final String HEADER = "jsonb_build_object('entry_number','OD-TEST','entry_date','2041-02-01','description','Saisie test')";

  @Test void manualEntryIsPostedInOneCallAndReplayDoesNotDuplicate() {
    scenario("SET LOCAL ROLE authenticated;"
        + "r:=create_journal_entry(" + HEADER + ",pg_temp.lines(250,250),true,'00000000-0000-0000-0000-0000000000a1');"
        + "IF r->>'status'<>'posted' OR (r->>'replayed')::boolean THEN RAISE EXCEPTION 'first call %', r; END IF;"
        + "IF (SELECT count(*) FROM journal_lines WHERE entry_id=(r->>'id')::uuid)<>2 THEN RAISE EXCEPTION 'lines'; END IF;"
        + "IF (SELECT source FROM journal_entries WHERE id=(r->>'id')::uuid)<>'manual' THEN RAISE EXCEPTION 'source'; END IF;"
        + "r2:=create_journal_entry(" + HEADER + ",pg_temp.lines(250,250),true,'00000000-0000-0000-0000-0000000000a1');"
        + "IF r2->>'id'<>r->>'id' OR NOT (r2->>'replayed')::boolean THEN RAISE EXCEPTION 'replay %', r2; END IF;"
        + "SELECT count(*) INTO n FROM journal_entries WHERE client_request_id='00000000-0000-0000-0000-0000000000a1';"
        + "IF n<>1 THEN RAISE EXCEPTION 'duplicate entries: %', n; END IF;");
  }

  @Test void refusedPostingLeavesNothing() {
    scenario("SET LOCAL ROLE authenticated;"
        + "BEGIN PERFORM create_journal_entry(" + HEADER + ",pg_temp.lines(250,200),true,'00000000-0000-0000-0000-0000000000a2');"
        + "RAISE EXCEPTION 'unbalanced accepted'; EXCEPTION WHEN OTHERS THEN IF SQLERRM='unbalanced accepted' THEN RAISE; END IF; END;"
        + "RESET ROLE;"
        + "IF EXISTS (SELECT 1 FROM journal_entries WHERE client_request_id='00000000-0000-0000-0000-0000000000a2' OR entry_number='OD-TEST')"
        + " THEN RAISE EXCEPTION 'partial entry left behind'; END IF;");
  }

  @Test void draftKeepsItsLinesAndSingleLineIsRefused() {
    scenario("SET LOCAL ROLE authenticated;"
        + "r:=create_journal_entry(" + HEADER + ",pg_temp.lines(10,5),false,NULL);"
        + "IF r->>'status'<>'draft' THEN RAISE EXCEPTION 'draft %', r; END IF;"
        + "BEGIN PERFORM create_journal_entry(" + HEADER + ",jsonb_build_array(pg_temp.lines(10,10)->0),false,NULL);"
        + "RAISE EXCEPTION 'single line accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;");
  }

  @Test void viewerCannotCreateManualEntry() {
    scenario("INSERT INTO auth.users(id) VALUES ('cccccccc-0000-0000-0000-000000000003');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('cccccccc-0000-0000-0000-000000000003','" + A + "','Lecteur');"
        + "PERFORM test_support.grant_role('cccccccc-0000-0000-0000-000000000003','viewer','" + A + "');"
        + "PERFORM set_config('request.jwt.claim.sub','cccccccc-0000-0000-0000-000000000003',true);"
        + "SET LOCAL ROLE authenticated;"
        + "BEGIN PERFORM create_journal_entry(" + HEADER + ",pg_temp.lines(5,5),true,NULL); RAISE EXCEPTION 'viewer wrote';"
        + "EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;"
        + "RESET ROLE;"
        + "IF EXISTS (SELECT 1 FROM journal_entries WHERE entry_number='OD-TEST') THEN RAISE EXCEPTION 'viewer left an entry'; END IF;");
  }

  @Test void requestIdIsFrozen() {
    scenario("SET LOCAL ROLE authenticated;"
        + "r:=create_journal_entry(" + HEADER + ",pg_temp.lines(10,10),false,'00000000-0000-0000-0000-0000000000a3');"
        + "BEGIN UPDATE journal_entries SET client_request_id=gen_random_uuid() WHERE id=(r->>'id')::uuid;"
        + "RAISE EXCEPTION 'request id changed'; EXCEPTION WHEN SQLSTATE 'QG042' THEN NULL; END;");
  }
}
