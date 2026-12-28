package com.quoreich.qerp;

import static com.quoreich.qerp.DowntimeArretsReelsIT.check;
import static com.quoreich.qerp.DowntimeArretsReelsIT.refused;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V434 : temps requis, couverture, disponibilité, Pareto et compteurs. Mars 2026, site à l'heure universelle, quart 08:00–19:00 avec une heure de pause : 600 min. */
@SpringBootTest
class DowntimeIndicateursIT {
  private static final String DB = "qerp_it_downtime_indicateurs";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, PostgresFixture.ALPHA_USER, "admin", A);
  }

  private static final String JOUR = quart("J", "08:00", "19:00", "[{\"start\":\"12:00\",\"end\":\"13:00\"}]");

  private static String quart(String code, String debut, String fin, String pauses) {
    return "PERFORM pg_temp.m('save_shift',jsonb_build_object('code','" + code + "','name','" + code + "','site_id',(SELECT e->>'site_id' FROM jsonb_array_elements(downtime_master('snapshot','{\"expected_tenant\":\"" + A
        + "\"}')->'lines') e LIMIT 1),'start_time','" + debut + "','end_time','" + fin + "','valid_from','2026-01-01','breaks','" + pauses + "'::jsonb));";
  }
  private static String rapport(String de, String a, String plus) {
    return "downtime_report('summary',jsonb_build_object('expected_tenant','" + A + "','from','" + de + "','to','" + a + "')||" + plus + ")";
  }
  private static String mesure(String jour, String plus) { return "r:=" + rapport(jour, jour, "jsonb_build_object('point_id',p)||" + plus) + ";"; }
  private static String regles(int version, int grace, boolean micro, boolean exclure) {
    return "PERFORM pg_temp.m('save_settings','{\"version\":" + version + ",\"minor_stop_minutes\":10,\"include_minor_stops\":" + micro + ",\"line_rule\":\"any_bottleneck\",\"reason_required\":false,"
        + "\"check_grace_minutes\":" + grace + ",\"exclude_scheduled\":" + exclure + "}');";
  }
  private static String motif(String m) { return "jsonb_build_object('reason_id'," + m + ")"; }
  private static void scenario(String body) { PostgresFixture.execute(PostgresFixture.urlOf(DB), DowntimeArretsReelsIT.script(body)); }

  @Test void availabilityNeedsProofOverTheWholeRequiredTime() {
    scenario(JOUR
        // Étalon E1 : 600 min requises, 45 min d'arrêt.
        + "PERFORM pg_temp.arret(p,'2026-03-02T08:00','2026-03-02T08:45'," + motif("m1") + ");" + mesure("2026-03-02", "'{}'")
        + check("r->'totals'->>'required'='600' AND r->'totals'->>'retained'='45' AND r->'totals'->>'coverage'='100.00' AND r->'totals'->>'availability'='92.50'", "E1", "r")
        // Étalon E2 : 20 min sans preuve ; elles restent au dénominateur et bloquent la disponibilité.
        + "PERFORM pg_temp.arret(p,'2026-03-03T08:20','2026-03-03T08:30'," + motif("m1") + ");" + mesure("2026-03-03", "'{}'")
        + check("r->'totals'->>'required'='600' AND r->'totals'->>'unknown'='20' AND r->'totals'->>'coverage'='96.66' AND r->'totals'->'availability'='null' AND r->'totals'->>'status'='unknown'", "E2", "r")
        + check("r->'totals'->>'minor'='10' AND r->'totals'->>'retained'='0'", "micro-arrêt", "r")
        // Aucune saisie n'est jamais lue comme une marche.
        + mesure("2026-03-04", "'{}'") + check("r->'totals'->>'unknown'='600' AND r->'totals'->>'coverage'='0.00' AND r->'totals'->'availability'='null'", "aucune saisie", "r")
        // Règles de la société : tolérance, puis micro-arrêts comptés.
        + regles(0, 30, false, true) + mesure("2026-03-03", "'{}'") + check("r->'totals'->>'availability'='100.00'", "tolérance", "r")
        + regles(1, 30, true, true) + mesure("2026-03-03", "'{}'") + check("r->'totals'->>'availability'='98.33' AND r->'totals'->>'minor'='0'", "micro-arrêts comptés", "r")
        // Étalon E3 : aucun temps requis, donc aucun pourcentage. Un arrêt hors quart reste au registre sans perte.
        + "PERFORM pg_temp.arret(p,'2026-03-05T20:00','2026-03-05T22:00'," + motif("m1") + ");"
        + "r:=" + rapport("2026-01-01", "2026-01-01", "'{}'") + ";" + check("r->'totals'->>'unknown'='1200'", "deux points", "r")
        + "r:=" + rapport("2025-12-01", "2025-12-31", "'{}'") + ";"
        + check("r->'totals'->>'status'='no_required' AND r->'totals'->'availability'='null' AND r->'totals'->'coverage'='null' AND r->'days'='[]' AND r->'counts'->'mean_minutes'='null'", "E3", "r")
        + mesure("2026-03-05", "'{}'") + check("r->'counts'->>'active'='1' AND r->'totals'->>'unscheduled'='0' AND r->'pareto'='[]'", "hors quart", "r")
        // Un ancien écran qui n'envoie pas les nouvelles règles ne les efface pas.
        + "PERFORM pg_temp.m('save_settings','{\"version\":2,\"minor_stop_minutes\":10,\"include_minor_stops\":false,\"line_rule\":\"any_bottleneck\",\"reason_required\":false}');"
        + mesure("2026-03-02", "'{}'") + check("r->'rules'->>'check_grace_minutes'='30' AND r->'rules'->>'exclude_scheduled'='true'", "règles gardées", "r"));
  }

  @Test void scheduledStopsReduceRequiredTimeOnlyIfTheCompanySaysSo() {
    String jour = "2026-03-02";
    scenario(JOUR + "s:=pg_temp.arret(p,'2026-03-02T08:00','2026-03-02T13:30');"
        + "s:=pg_temp.agir('qualify',s,jsonb_build_object('segments',jsonb_build_array(jsonb_build_object('until','2026-03-02T10:00','reason_id',m2),jsonb_build_object('until','2026-03-02T11:00','reason_id',m1),'{}'::jsonb)));"
        + mesure(jour, "'{}'")
        // 120 min planifiées ; 60 de panne ; 11:00–13:30 à qualifier, dont 60 min de pause : 90.
        + check("r->'totals'->>'scheduled'='120' AND r->'totals'->>'unscheduled'='150' AND r->'totals'->>'required'='480' AND r->'totals'->>'availability'='68.75'", "planifié retiré", "r")
        // Le Pareto se rapproche des mesures, reliquat « à qualifier » compris, et chaque barre de ses arrêts.
        + check("(SELECT sum((e->>'minutes')::int) FROM jsonb_array_elements(r->'pareto') e)=270 AND r->'pareto'->1->'reason_id'='null' AND r->'pareto'->1->>'minutes'='90' AND r->'pareto'->0->>'category'='Catégorie'", "pareto", "r")
        + "x:=downtime_report('contributions',jsonb_build_object('expected_tenant','" + A + "','from','" + jour + "','to','" + jour + "','reason','none','time_element','unscheduled'));"
        + check("x->>'total'='1' AND x->>'minutes'='90' AND x->'stops'->0->>'number'=s->>'number'", "contributions", "x")
        // Un arrêt en trois parts reste un seul arrêt.
        + check("r->'counts'->>'started'='1' AND r->'counts'->>'active'='1' AND r->'counts'->>'ended'='1' AND r->'counts'->>'to_qualify'='1' AND r->'counts'->>'mean_minutes'='330.0'", "compteurs", "r")
        + regles(0, 15, false, false) + mesure(jour, "'{}'")
        + check("r->'totals'->>'required'='600' AND r->'totals'->>'retained'='270' AND r->'totals'->>'availability'='55.00'", "planifié compté", "r")
        // L'annulation retire l'arrêt de tous les chiffres ; sans lui, plus aucune preuve.
        + "PERFORM pg_temp.agir('cancel',s,'{\"reason\":\"Erreur\"}');" + mesure(jour, "'{}'")
        + check("r->'counts'->>'active'='0' AND r->'totals'->>'unknown'='600' AND r->'pareto'='[]'", "annulé", "r"));
  }

  @Test void nightShiftsBelongToTheDayTheyStartAndTotalsAddMinutes() {
    scenario(JOUR + quart("N", "20:00", "06:00", "[{\"start\":\"23:30\",\"end\":\"00:30\"},{\"start\":\"02:00\",\"end\":\"03:00\"}]")
        // Deux jours de production touchés par un seul arrêt : fin du quart de nuit du 2, puis quart de jour du 3.
        + "s:=pg_temp.arret(p,'2026-03-02T20:00','2026-03-03T08:30'," + motif("m1") + ");"
        + "r:=" + rapport("2026-03-02", "2026-03-03", "jsonb_build_object('point_id',p)") + ";"
        + check("r->'days'->0->>'opening'='1080' AND r->'days'->0->>'unscheduled'='480' AND r->'days'->1->>'unscheduled'='30' AND r->'counts'->>'active'='1'", "jour du quart", "r")
        + "r:=" + rapport("2026-03-02", "2026-03-02", "jsonb_build_object('point_id',p,'shift_id',(SELECT (e->>'id')::uuid FROM jsonb_array_elements(downtime_master('snapshot','{\"expected_tenant\":\"" + A + "\"}')->'shifts') e WHERE e->>'code'='N'))") + ";"
        + check("r->'totals'->>'required'='480' AND r->'totals'->>'availability'='0.00' AND r->'counts'->>'started'='1' AND r->'counts'->>'ended'='0'", "quart de nuit seul", "r")
        // Consolidation : les minutes s'ajoutent, un seul point sans preuve bloque le total sans cacher les autres.
        + "PERFORM pg_temp.arret(p,'2026-03-09T08:00','2026-03-09T09:00'," + motif("m1") + ");PERFORM pg_temp.arret(p,'2026-03-09T20:00','2026-03-09T20:01'," + motif("m1") + ");"
        + "r:=" + rapport("2026-03-09", "2026-03-09", "'{}'") + ";"
        + check("r->'totals'->'availability'='null' AND r->'totals'->>'unknown'='1080' AND r->'points'->0->>'availability'='94.44' AND r->'points'->1->>'status'='unknown'", "un point sans preuve", "r")
        // Un arrêt de 3 h du matin appartient au jour du quart de nuit, pour les minutes comme pour les compteurs.
        + "PERFORM pg_temp.arret(p,'2026-03-13T03:00','2026-03-13T04:00'," + motif("m1") + ");" + mesure("2026-03-12", "'{}'")
        + check("r->'totals'->>'unscheduled'='60' AND r->'counts'->>'started'='1' AND r->'counts'->>'ended'='1' AND r->'points'->0->>'stops'='1'", "jour du quart de nuit", "r")
        + mesure("2026-03-13", "'{}'") + check("r->'totals'->>'unscheduled'='0' AND r->'counts'->>'active'='0' AND r->'points'->0->>'stops'='0'", "jour civil", "r")
        + "PERFORM pg_temp.arret(q,'2026-03-09T08:00','2026-03-09T11:00'," + motif("m1") + ");PERFORM pg_temp.arret(q,'2026-03-09T20:00','2026-03-09T20:01'," + motif("m1") + ");"
        + "r:=" + rapport("2026-03-09", "2026-03-09", "'{}'") + ";" + check("r->'totals'->>'availability'='88.89' AND r->'points'->1->>'availability'='83.33'", "somme des minutes", "r"));
  }

  /** Un arrêt commencé avant le quart le couvre encore des jours plus tard, même si un arrêt annulé a débuté entre-temps. */
  @Test void aLongStopCoversEveryLaterShift() {
    scenario(JOUR + "s:=pg_temp.arret(p,'2026-03-17T10:00','2026-03-17T10:30'," + motif("m1") + ");PERFORM pg_temp.agir('cancel',s,'{\"reason\":\"Erreur\"}');"
        + "PERFORM pg_temp.arret(p,'2026-03-16T07:00','2026-03-19T09:00'," + motif("m1") + ");"
        + mesure("2026-03-18", "'{}'") + check("r->'totals'->>'unscheduled'='600' AND r->'totals'->>'unknown'='0' AND r->'totals'->>'availability'='0.00' AND r->'counts'->>'active'='1'", "jour couvert", "r")
        + "r:=" + rapport("2026-03-16", "2026-03-19", "jsonb_build_object('point_id',p)") + ";"
        + check("r->'totals'->>'required'='2400' AND r->'totals'->>'unscheduled'='1860' AND r->'pareto'->0->>'minutes'='1860' AND jsonb_array_length(r->'pareto')=1", "quatre jours", "r"));
  }

  @Test void todayStopsAtTheCurrentMinuteAndAccessIsChecked() {
    scenario(quart("T", "00:00", "00:00", "[]")
        + "s:=pg_temp.arret(p,pg_temp.il_y_a(2880)," + "pg_temp.il_y_a(2870)," + motif("m1") + ");"
        + "PERFORM pg_temp.arret(q,pg_temp.il_y_a(1440),NULL," + motif("m1") + ");"
        + "r:=" + rapport("2020-01-01", "2020-01-02", "'{}'") + ";" + check("r->'counts'->>'open'='1' AND r->'counts'->>'active'='0'", "ouvert maintenant", "r")
        + "r:=downtime_report('summary',jsonb_build_object('expected_tenant','" + A + "','from',(now() AT TIME ZONE 'UTC')::date,'to',(now() AT TIME ZONE 'UTC')::date+30,'point_id',q));"
        // Le futur n'est ni requis ni inconnu ; l'arrêt ouvert compte jusqu'à maintenant.
        + check("(r->'totals'->>'required')::int=extract(epoch FROM date_trunc('minute',now())-date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')::int/60 AND r->'totals'->>'unknown'='0'"
            + " AND r->'totals'->'retained'=r->'totals'->'required'", "futur", "r")
        // Un arrêt repris cesse de coûter du temps à l'heure de reprise.
        + "s:=pg_temp.arret(p,pg_temp.il_y_a(180),NULL," + motif("m1") + ");PERFORM pg_temp.agir('resume',s,jsonb_build_object('ended',pg_temp.il_y_a(120)));"
        + "r:=downtime_report('summary',jsonb_build_object('expected_tenant','" + A + "','from',(now() AT TIME ZONE 'UTC')::date-3,'to',(now() AT TIME ZONE 'UTC')::date,'point_id',p));"
        + check("r->'totals'->>'retained'='60' AND r->'totals'->>'minor'='10'", "repris", "r")
        + refused(rapport("2026-03-02", "2026-03-01", "'{}'"), "22023", "Période invalide")
        + refused(rapport("2025-01-01", "2026-03-01", "'{}'"), "22023", "un an au plus")
        + refused(rapport("2026-03-01", "2026-03-01", "'{\"line_id\":\"x\"}'"), "22023", "Filtre invalide")
        + refused("downtime_report('delete','{\"expected_tenant\":\"" + A + "\"}')", "22023", "inconnue")
        + refused("downtime_report('summary','{\"expected_tenant\":\"" + B + "\"}')", "42501", "inaccessible")
        + "PERFORM set_config('request.jwt.claim.sub','eeeeeeee-0000-0000-0000-000000000433',true);"
        + refused(rapport("2026-03-01", "2026-03-01", "'{}'"), "42501", "Droit de lecture"));
  }

  @Test void clockChangesFollowTheSiteTimeZone() {
    scenario("RESET ROLE;UPDATE core_sites SET timezone='Europe/Paris' WHERE id=(SELECT site_id FROM downtime_lines WHERE id=l);SET LOCAL ROLE authenticated;"
        + quart("N", "22:00", "06:00", "[{\"start\":\"04:00\",\"end\":\"05:00\"}]")
        // Nuit du 28 au 29 mars 2026 : 2 h devient 3 h. Sept heures réelles, moins la pause ; l'arrêt dure 270 minutes et non 330.
        + "PERFORM pg_temp.arret(p,'2026-03-28T22:00','2026-03-29T03:30'," + motif("m1") + ");" + mesure("2026-03-28", "'{}'")
        + check("r->'totals'->>'required'='360' AND r->'totals'->>'retained'='270' AND r->'totals'->>'availability'='25.00'", "passage à l''heure de printemps", "r"));
  }

  /** Une année, douze points, deux quarts par jour et environ 4 400 arrêts : l'écran doit répondre bien avant la limite de temps du nuage (8 s). */
  @Test void aFullYearStaysFast() {
    scenario(quart("J", "06:00", "18:00", "[{\"start\":\"12:00\",\"end\":\"13:00\"}]") + quart("N", "18:00", "06:00", "[]") + "RESET ROLE;"
        + "INSERT INTO downtime_points(tenant_id,code,name,line_id,work_center_id,valid_from,active,updated_by) SELECT tenant_id,'AN'||n,'Point '||n,line_id,work_center_id,'2026-01-01',false,updated_by FROM downtime_points, generate_series(1,12) n WHERE id=p;"
        // Points posés sans la fonction : la reprise de V560 leur donne leur ligne.
        + "PERFORM qerp_module_internal.dt_rebuild_point_periods();"
        + "INSERT INTO downtime_stops(tenant_id,number,point_id,line_id,work_center_id,started_at,ended_at,status,request_key,created_by,updated_by)"
        + " SELECT '" + A + "','AN-'||x.code||'-'||d,x.id,x.line_id,x.work_center_id,h,h+interval '40 minutes','CLOSED',gen_random_uuid(),x.updated_by,x.updated_by"
        + " FROM downtime_points x, generate_series(0,364) d, LATERAL (SELECT date_trunc('day',now())-make_interval(days=>d)+interval '7 hours' AS h) y WHERE x.code LIKE 'AN%' AND h+interval '40 minutes'<now();"
        + "INSERT INTO downtime_stop_segments(tenant_id,stop_id,seq,from_at,until_at,reason_id,time_element) SELECT tenant_id,id,1,started_at,ended_at,m1,'unscheduled' FROM downtime_stops WHERE number LIKE 'AN-%';"
        + "SET LOCAL ROLE authenticated;x:=to_jsonb(clock_timestamp());"
        + "r:=" + "downtime_report('summary',jsonb_build_object('expected_tenant','" + A + "','from',current_date-364,'to',current_date));"
        + "s:=to_jsonb(extract(epoch FROM clock_timestamp()-(x#>>'{}')::timestamptz));RAISE NOTICE 'ANNEE % s',s;"
        + check("jsonb_array_length(r->'points')=14 AND (r->'totals'->>'unscheduled')::int>40*12*300", "année", "r->'totals'")
        + check("s::text::numeric<4", "durée", "s"));
  }
}
