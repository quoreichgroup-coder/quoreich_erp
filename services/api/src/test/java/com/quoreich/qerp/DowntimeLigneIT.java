package com.quoreich.qerp;

import static com.quoreich.qerp.DowntimeArretsReelsIT.check;
import static com.quoreich.qerp.DowntimeArretsReelsIT.refused;
import static com.quoreich.qerp.DowntimeQuartIT.quart;
import static com.quoreich.qerp.DowntimeQuartIT.regles;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V567 : disponibilité de la ligne par ses goulots. Deux goulots p et q, quart J 08:00–18:00 (600 min), mars 2026. */
@SpringBootTest
class DowntimeLigneIT {
  private static final String DB = "qerp_it_downtime_ligne";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String S1 = "aaaa0433-0000-0000-0000-000000000001";
  private static final String J = quart("J", "08:00", "18:00", "");

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, PostgresFixture.ALPHA_USER, "admin", A);
  }

  private static void scenario(String body) { PostgresFixture.execute(PostgresFixture.urlOf(DB), DowntimeArretsReelsIT.script(body)); }
  private static String rapport(String de, String a, String plus) {
    return "r:=downtime_report('summary',jsonb_build_object('expected_tenant','" + A + "','from','" + de + "','to','" + a + "'" + plus + "));";
  }
  private static String constat(String point, String heure) {
    return "PERFORM pg_temp.a('confirm_running',jsonb_build_object('point_id'," + point + ",'observed','" + heure + "','reason','Ronde'));";
  }
  private static String arret(String point, String de, String a, String motif) { return "PERFORM pg_temp.arret(" + point + ",'" + de + "','" + a + "',jsonb_build_object('reason_id'," + motif + "));"; }
  private static String goulot(String point, int version, boolean oui, String depuis) {
    String fiche = point.equals("p") ? "'P1','name','Concasseur','equipment_code','DT-E1'" : "'P2','name','Broyeur'";
    return "pg_temp.m('save_point',jsonb_build_object('id'," + point + ",'version'," + version + ",'code'," + fiche + ",'line_id',l,'work_center_id',(SELECT (e->>'work_center_id')::uuid FROM jsonb_array_elements(downtime_master('snapshot','{\"expected_tenant\":\""
        + A + "\"}')->'points') e WHERE e->>'id'=" + point + "::text),'bottleneck'," + oui + ",'valid_from','2026-01-01','line_from','" + depuis + "'))";
  }
  private static String ligne(String condition, String label) { return check(condition.replace("@", "r->'lines'->0->"), label, "r->'lines'"); }

  /** Chaque case du tableau de la conception, sous les deux règles de société. */
  @Test void oneStoppedBottleneckOrAllOfThemStopTheLine() {
    scenario(J
        // Le 2 : arrêts superposés. Le 3 : p arrêté pendant que q est sans preuve jusqu'à 09:00.
        + constat("p", "2026-03-02T08:00") + constat("q", "2026-03-02T08:00") + arret("p", "2026-03-02T10:00", "2026-03-02T11:00", "m1") + arret("q", "2026-03-02T10:30", "2026-03-02T11:30", "m1")
        + constat("p", "2026-03-03T08:00") + arret("p", "2026-03-03T08:10", "2026-03-03T08:30", "m1") + constat("q", "2026-03-03T09:00")
        + rapport("2026-03-02", "2026-03-02", "")
        + ligne("@>'required'='600' AND @>'retained'='90' AND @>'availability'='85.00' AND @'bottlenecks'='[\"P1\",\"P2\"]' AND r->'line_totals'->>'retained'='90' AND r->'totals'->>'retained'='120'", "réunion")
        + rapport("2026-03-03", "2026-03-03", "")
        + ligne("@>'retained'='20' AND @>'unknown'='40' AND @'availability'='null' AND @>'availability_low'='90.00' AND @>'availability_high'='96.67' AND @>'status'='unknown'", "sans preuve")
        + "PERFORM pg_temp.m('save_settings',jsonb_build_object('version',0,'minor_stop_minutes',10,'include_minor_stops',false,'line_rule','all_bottlenecks','reason_required',false));"
        + rapport("2026-03-02", "2026-03-02", "") + ligne("@>'retained'='30' AND @>'availability'='95.00' AND r->'rules'->>'line_rule'='all_bottlenecks' AND r->'totals'->>'retained'='120'", "croisement")
        // Un goulot en marche suffit à prouver la ligne ; arrêté avec un autre sans preuve, il ne prouve rien.
        + rapport("2026-03-03", "2026-03-03", "") + ligne("@>'retained'='0' AND @>'unknown'='20'", "marche prouvée")
        // La somme des jours est le total de la période ; un point seul ne dit rien de sa ligne.
        + rapport("2026-03-02", "2026-03-03", "") + ligne("@>'required'='1200' AND @>'retained'='30' AND @>'unknown'='20'", "période")
        + rapport("2026-03-02", "2026-03-03", ",'point_id',p") + check("r->'lines'='[]' AND r->'line_totals'='null' AND r->'totals'->>'retained'='80'", "point choisi", "r"));
  }

  /** Planifié, non planifié et micro-arrêt superposés : une minute n'entre que dans une case. */
  @Test void aMinuteOfLineEntersOneCategoryOnly() {
    scenario(J + constat("p", "2026-03-04T08:00") + constat("q", "2026-03-04T08:00")
        + arret("p", "2026-03-04T10:00", "2026-03-04T12:00", "m2") + arret("q", "2026-03-04T11:00", "2026-03-04T12:30", "m1")
        + arret("q", "2026-03-04T14:00", "2026-03-04T14:10", "m1") + arret("p", "2026-03-04T14:05", "2026-03-04T14:30", "m2")
        + rapport("2026-03-04", "2026-03-04", "")
        + ligne("@>'unscheduled'='90' AND @>'minor'='10' AND @>'scheduled'='80' AND @>'flow'='0' AND @>'required'='520' AND @>'availability'='82.69'", "un goulot suffit")
        + regles("0", ",'exclude_scheduled',false") + rapport("2026-03-04", "2026-03-04", "") + ligne("@>'required'='600' AND @>'retained'='170' AND @>'availability'='71.67'", "planifié compté")
        + regles("1", "").replace("any_bottleneck", "all_bottlenecks") + rapport("2026-03-04", "2026-03-04", "")
        + ligne("@>'unscheduled'='60' AND @>'minor'='5' AND @>'scheduled'='0' AND @>'required'='600' AND @>'retained'='60'", "tous les goulots"));
  }

  @Test void nightShiftsAndBreaksFollowTheSameHoursAsPoints() {
    scenario(quart("N", "20:00", "06:00", ",'breaks','[{\"start\":\"23:30\",\"end\":\"00:30\"}]'::jsonb") + constat("q", "2026-03-02T20:00")
        + arret("p", "2026-03-02T19:00", "2026-03-03T01:00", "m1") + arret("q", "2026-03-03T00:00", "2026-03-03T02:00", "m1")
        // p : 20:00–01:00 moins la pause = 240 ; q prolonge de 01:00 à 02:00 = 60.
        + rapport("2026-03-02", "2026-03-02", "") + ligne("@>'required'='540' AND @>'unscheduled'='300' AND @>'availability'='44.44'", "nuit")
        + rapport("2026-03-03", "2026-03-03", "") + ligne("@>'unscheduled'='0' AND @>'unknown'='540'", "jour du quart"));
  }

  /** Changer la case ne réécrit pas le passé, et une ligne sans goulot n'est jamais à 100 %. */
  @Test void theBottleneckIsDatedAndALineWithoutOneIsNotMeasured() {
    String preuves = "";
    for (String jour : new String[] {"02", "04", "06"}) preuves += constat("p", "2026-03-" + jour + "T08:00") + arret("q", "2026-03-" + jour + "T10:00", "2026-03-" + jour + "T11:00", "m1") + constat("q", "2026-03-" + jour + "T08:00");
    scenario(J + preuves + rapport("2026-03-04", "2026-03-04", "") + ligne("@>'retained'='60'", "avant")
        + refused(goulot("q", 1, false, "2999-01-01"), "22023", "dans le futur")
        // Un arrêt déjà enregistré n'empêche pas de dater le goulot : l'arrêt ne porte que la ligne.
        + "PERFORM " + goulot("q", 1, false, "2026-03-04") + ";"
        + refused(goulot("q", 2, true, "2026-03-03"), "22023", "de goulot")
        + rapport("2026-03-02", "2026-03-02", "") + ligne("@>'retained'='60' AND @'bottlenecks'='[\"P1\",\"P2\"]'", "passé intact")
        + rapport("2026-03-04", "2026-03-04", "") + ligne("@>'retained'='0' AND @>'availability'='100.00' AND @'bottlenecks'='[\"P1\"]'", "un seul goulot")
        + rapport("2026-03-04", "2026-03-04", ",'point_id',q") + check("jsonb_array_length(r->'points')=1 AND r->'totals'->>'retained'='60'", "point toujours suivi", "r")
        + check("pg_temp.a('snapshot')->'lines_without_bottleneck'='[]'", "contrôle vide", "r")
        + "PERFORM " + goulot("p", 1, false, "2026-03-06") + ";"
        + rapport("2026-03-06", "2026-03-06", "") + ligne("@'bottlenecks'='[]' AND @>'undesignated'='600' AND @>'unknown'='600' AND @'availability'='null' AND @'availability_high'='null'", "aucun goulot")
        + check("r->'totals'->>'unknown'='0' AND r->'totals'->>'availability'='95.00'", "les points restent mesurés", "r")
        + rapport("2026-03-02", "2026-03-06", "") + ligne("@>'undesignated'='600' AND @'availability'='null' AND @'bottlenecks'='[\"P1\",\"P2\"]'", "période partielle")
        + check("pg_temp.a('snapshot')->'lines_without_bottleneck'->0->>'code'='L1'", "contrôle", "pg_temp.a('snapshot')"));
  }

  @Test void severalLinesAddTheirMinutes() {
    scenario(J + "f:=pg_temp.m('save_line','{\"code\":\"L2\",\"name\":\"Ligne 2\",\"site_id\":\"" + S1 + "\"}');"
        + "PERFORM pg_temp.m('save_point',jsonb_build_object('id',q,'version',1,'code','P2','name','Broyeur','line_id',f,'work_center_id',(SELECT (e->>'work_center_id')::uuid FROM jsonb_array_elements(downtime_master('snapshot','{\"expected_tenant\":\"" + A
        + "\"}')->'points') e WHERE e->>'id'=q::text),'bottleneck',true,'valid_from','2026-01-01','line_from','2026-03-02'));"
        + constat("p", "2026-03-02T08:00") + constat("q", "2026-03-02T08:00") + arret("p", "2026-03-02T10:00", "2026-03-02T11:00", "m1") + arret("q", "2026-03-02T10:00", "2026-03-02T12:00", "m1")
        + rapport("2026-03-02", "2026-03-02", "")
        + check("jsonb_array_length(r->'lines')=2 AND r->'lines'->0->>'retained'='60' AND r->'lines'->1->>'retained'='120' AND r->'line_totals'->>'required'='1200' AND r->'line_totals'->>'availability'='85.00'", "deux lignes", "r")
        + rapport("2026-03-02", "2026-03-02", ",'line_id',f") + check("jsonb_array_length(r->'lines')=1 AND r->'line_totals'->>'retained'='120'", "une ligne", "r"));
  }

  /** Un an, dix lignes, trois quarts, deux goulots par ligne et un arrêt par jour et par point. */
  @Test void aYearOfTenLinesStaysFast() {
    scenario(quart("Q1", "06:00", "14:00", "") + quart("Q2", "14:00", "22:00", "") + quart("Q3", "22:00", "06:00", "") + "RESET ROLE;"
        + "INSERT INTO downtime_lines(id,tenant_id,code,name,site_id,updated_by) SELECT gen_random_uuid(),tenant_id,'AN'||n,'Ligne '||n,site_id,updated_by FROM downtime_lines, generate_series(1,10) n WHERE id=l;"
        + "INSERT INTO downtime_points(tenant_id,code,name,line_id,work_center_id,valid_from,active,bottleneck,updated_by) SELECT p0.tenant_id,x.code||'-'||n,'Point',x.id,p0.work_center_id,current_date-400,false,true,p0.updated_by"
        + " FROM downtime_lines x, downtime_points p0, generate_series(1,2) n WHERE p0.id=p AND x.code LIKE 'AN%';"
        + "PERFORM qerp_module_internal.dt_rebuild_point_periods();"
        + "INSERT INTO downtime_stops(tenant_id,number,point_id,line_id,work_center_id,started_at,ended_at,status,request_key,created_by,updated_by)"
        + " SELECT x.tenant_id,'AN-'||x.code||'-'||d,x.id,x.line_id,x.work_center_id,h,h+interval '40 minutes','CLOSED',gen_random_uuid(),x.updated_by,x.updated_by"
        + " FROM downtime_points x, generate_series(1,365) d, LATERAL (SELECT date_trunc('day',now())-make_interval(days=>d)+interval '7 hours' AS h) y WHERE x.code LIKE 'AN%';"
        + "INSERT INTO downtime_stop_segments(tenant_id,stop_id,seq,from_at,until_at,reason_id,time_element) SELECT tenant_id,id,1,started_at,ended_at,m1,'unscheduled' FROM downtime_stops WHERE number LIKE 'AN-%';"
        + "SET LOCAL ROLE authenticated;x:=to_jsonb(clock_timestamp());"
        + "r:=downtime_report('summary',jsonb_build_object('expected_tenant','" + A + "','from',current_date-365,'to',current_date-1));"
        + "s:=to_jsonb(extract(epoch FROM clock_timestamp()-(x#>>'{}')::timestamptz));RAISE NOTICE 'ANNEE lignes % s',s;"
        // Les deux goulots s'arrêtent ensemble : 40 minutes de ligne par jour, pas 80.
        + check("jsonb_array_length(r->'lines')=11 AND (r->'lines'->1->>'unscheduled')::int BETWEEN 40*300 AND 40*365", "année", "r->'lines'")
        + check("s::text::numeric<6", "durée", "s"));
  }
}
