package com.quoreich.qerp;

import static com.quoreich.qerp.DowntimeArretsReelsIT.check;
import static com.quoreich.qerp.DowntimeQuartIT.quart;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V601 : alertes des arrêts dans la cloche. Une par cause, visibles des seules personnes du module, fermées quand la cause disparaît. */
@SpringBootTest
class DowntimeAlertesIT {
  private static final String DB = "qerp_it_downtime_alertes";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String SANS_DROIT = "eeeeeeee-0000-0000-0000-000000000601";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A);
  }

  /** pg_temp.passage() est le passage de l'ordonnanceur ; pg_temp.vues() compte les alertes ouvertes que la personne connectée voit. */
  private static final String OUTILS = "INSERT INTO auth.users(id) VALUES ('" + SANS_DROIT + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + SANS_DROIT + "','" + A + "','Sans droit');"
      + "INSERT INTO auth.users(id) VALUES ('" + DowntimeQuartIT.CHEF + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + DowntimeQuartIT.CHEF + "','" + A + "','Awa Chef'); SELECT test_support.grant_role('" + DowntimeQuartIT.CHEF + "','downtime_manager','" + A + "');"
      + "CREATE FUNCTION pg_temp.passage() RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $f$ SELECT to_jsonb(k) FROM qerp_jobs.downtime_alert_tick() k WHERE k.tenant_id='" + A + "' $f$;"
      + "CREATE FUNCTION pg_temp.vieillir() RETURNS void LANGUAGE sql SECURITY DEFINER SET session_replication_role=replica AS $f$ UPDATE public.downtime_shift_records SET submitted_at=submitted_at-interval '5 hours' $f$;"
      + "CREATE FUNCTION pg_temp.vues(_type text DEFAULT NULL) RETURNS bigint LANGUAGE sql AS $f$ SELECT count(*) FROM erp_alerts WHERE module='Downtime' AND NOT is_resolved AND (_type IS NULL OR alert_type=_type) $f$;"
      + "SET LOCAL ROLE authenticated;";

  private static void scenario(String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), DowntimeArretsReelsIT.script(body).replace("SET LOCAL ROLE authenticated;DO", OUTILS + "DO"));
  }
  private static String passage(int ouvertes, int fermees, String libelle) {
    return "r:=pg_temp.passage();" + check("r->>'opened'='" + ouvertes + "' AND r->>'closed'='" + fermees + "'", libelle, "r");
  }
  private static String regle(String version, String cles) {
    return "PERFORM pg_temp.m('save_settings',jsonb_build_object('version'," + version + ",'minor_stop_minutes',10,'include_minor_stops',false,'exclude_scheduled',false,'line_rule','any_bottleneck','reason_required',false" + cles + "));";
  }

  @Test void aStopLeftOpenRaisesOneAlertThatClosesWithTheStop() {
    scenario("s:=pg_temp.arret(p,pg_temp.il_y_a(600));PERFORM pg_temp.arret(q,pg_temp.il_y_a(60));"
        + passage(1, 0, "un seul arrêt a plus de huit heures") + passage(0, 0, "pas de doublon")
        + "SELECT to_jsonb(a) INTO r FROM erp_alerts a WHERE module='Downtime';"
        + check("r->>'link'='/downtime/transactions?stop='||(s->>'id') AND r->'params'->>'number'=s->>'number' AND r->'params'->>'point'='P1' AND r->>'title' LIKE '%'||(s->>'number')", "contenu", "r")
        + "PERFORM set_config('request.jwt.claim.sub','" + SANS_DROIT + "',true);" + check("pg_temp.vues()=0", "sans droit sur le module, rien", "r")
        + "PERFORM set_config('request.jwt.claim.sub','" + PostgresFixture.BETA_USER + "',true);" + check("pg_temp.vues()=0", "autre société", "r")
        + "PERFORM set_config('request.jwt.claim.sub','" + ADMIN + "',true);" + check("pg_temp.vues()=1", "visible", "r")
        + "PERFORM pg_temp.agir('resume',s,jsonb_build_object('ended',pg_temp.il_y_a(5)));" + passage(0, 1, "fermée avec l'arrêt".replace("'", "''")));
  }

  @Test void anAlertResolvedByHandStaysResolvedAndDelaysAreSettings() {
    scenario("PERFORM pg_temp.arret(p,pg_temp.il_y_a(600));" + passage(1, 0, "ouverte")
        + "PERFORM resolve_erp_alert((SELECT id FROM erp_alerts WHERE module='Downtime'));" + passage(0, 0, "résolue à la main, elle le reste")
        + "PERFORM pg_temp.arret(q,pg_temp.il_y_a(540));" + passage(1, 0, "second arrêt")
        + regle("0", ",'alert_open_stop_hours',NULL::text") + check("downtime_master('snapshot','{\"expected_tenant\":\"" + A + "\"}')->'settings'->'alert_open_stop_hours'='null'", "délai vide relu", "r")
        + passage(0, 1, "délai vide : alerte éteinte")
        // Un écran ancien n'envoie pas le délai : il reste vide.
        + regle("1", "") + passage(0, 0, "délai conservé")
        + regle("2", ",'alert_open_stop_hours',9") + passage(0, 0, "neuf heures juste atteintes ou non").replace("'0' AND r->>'closed'='0'", "ANY(ARRAY['0','1']) AND r->>'closed'='0'")
        + regle("3", ",'alert_open_stop_hours',2") + check("(pg_temp.passage() IS NOT NULL) AND pg_temp.vues('downtime_stop_open')=1", "fermée par le système, elle revient ; résolue à la main, non", "r"));
  }

  @Test void aPlannedStopNeverRaisesAnAlert() {
    scenario("PERFORM pg_temp.arret(p,pg_temp.il_y_a(600),NULL,jsonb_build_object('reason_id',(SELECT pg_temp.m('save_reason',jsonb_build_object('code','PREVU','name','Entretien prévu','parent_id',c,'time_element','scheduled')))));" + passage(0, 0, "arrêt planifié"));
  }

  @Test void aSubmittedShiftWaitsForTheNextTeamAndForApproval() {
    String geste = "',jsonb_build_object('expected_tenant','" + A + "','line_id',l,'shift_id',c,'day','2026-03-02','version',coalesce(x->'record'->'version','0'),'seen',x->'sheet'->'seen','notes','Rien','reason','A revoir'));";
    String lire = "x:=downtime_shift('detail',jsonb_build_object('expected_tenant','" + A + "','line_id',l,'shift_id',c,'day','2026-03-02'));";
    scenario(quart("J", "08:00", "18:00", "") + lire + "PERFORM downtime_shift('submit" + geste + passage(0, 0, "tout juste soumis")
        + "PERFORM pg_temp.vieillir();" + passage(2, 0, "à recevoir et à approuver")
        + check("(SELECT link FROM erp_alerts WHERE alert_type='downtime_shift_to_approve')='/downtime/shifts?record=2026-03-02_'||l||'_'||c", "lien", "r")
        + DowntimeQuartIT.devenir(DowntimeQuartIT.CHEF) + lire + "PERFORM downtime_shift('acknowledge" + geste + DowntimeQuartIT.devenir(ADMIN) + passage(0, 1, "reçu") + check("pg_temp.vues('downtime_shift_to_approve')=1", "reste à approuver", "r")
        + regle("0", ",'approval_second_person',false,'approval_requires_proof',false,'alert_shift_hours',NULL::text") + passage(0, 1, "délai vide : éteinte")
        + regle("1", ",'alert_shift_hours',4") + passage(1, 0, "rallumée")
        + lire + "PERFORM downtime_shift('approve" + geste + passage(0, 1, "approuvé"));
  }

  @Test void onlyTheServerRunsTheCheck() {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "DO $$ BEGIN IF has_function_privilege('authenticated','qerp_jobs.downtime_alert_tick()','EXECUTE') OR has_function_privilege('anon','qerp_jobs.downtime_alert_tick()','EXECUTE')"
        + " OR has_function_privilege('authenticated','qerp_module_internal.dt_alerts(uuid)','EXECUTE') OR NOT has_function_privilege('qerp_api','qerp_jobs.downtime_alert_tick()','EXECUTE') THEN RAISE EXCEPTION 'droits'; END IF; END $$;");
  }

  @org.springframework.beans.factory.annotation.Autowired org.springframework.jdbc.core.JdbcTemplate jdbc;
  @org.springframework.beans.factory.annotation.Autowired org.springframework.transaction.support.TransactionTemplate tx;

  /** L'ordonnanceur passe sous le compte de l'API, sans utilisateur, et sa transaction est validée. */
  @Test void theSchedulerRunsUnderTheApiAccount() {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "INSERT INTO tenant_modules(tenant_id,module_name,status) VALUES ('" + A + "','Downtime','active') ON CONFLICT (tenant_id,module_name) DO UPDATE SET status='active';"
        + "INSERT INTO erp_alerts(tenant_id,module,alert_type,severity,title,message,source_key) VALUES ('" + A + "','Downtime','downtime_stop_open','warning','Ancienne','Cause disparue','downtime-stop:disparu') ON CONFLICT DO NOTHING;");
    new com.quoreich.qerp.modules.downtime.DowntimeAlertScheduler(jdbc, tx).tick();
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM erp_alerts WHERE source_key='downtime-stop:disparu' AND is_resolved AND resolved_by='system') THEN RAISE EXCEPTION 'passage non validé'; END IF; END $$;"
        + "DELETE FROM erp_alerts WHERE source_key='downtime-stop:disparu';");
  }
}
