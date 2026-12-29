package com.quoreich.qerp;

import static com.quoreich.qerp.DowntimeArretsReelsIT.check;
import static com.quoreich.qerp.DowntimeArretsReelsIT.refused;
import static com.quoreich.qerp.DowntimeQuartIT.APPROUVE;
import static com.quoreich.qerp.DowntimeQuartIT.CHEF;
import static com.quoreich.qerp.DowntimeQuartIT.PREUVES;
import static com.quoreich.qerp.DowntimeQuartIT.arret;
import static com.quoreich.qerp.DowntimeQuartIT.devenir;
import static com.quoreich.qerp.DowntimeQuartIT.quart;
import static com.quoreich.qerp.DowntimeQuartIT.regles;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V565 et V566 : rapport officiel bâti sur les quarts approuvés, versions, retrait, durées à vérifier. Quart J 08:00–18:00 du 2 mars 2026. */
@SpringBootTest
class DowntimeOfficielIT {
  private static final String DB = "qerp_it_downtime_officiel";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String S1 = "aaaa0433-0000-0000-0000-000000000001";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A);
  }

  /** pg_temp.o(action, plus) sur le 2 mars du site ; pg_temp.publier(plus) publie l'aperçu affiché, comme l'écran. */
  private static final String OUTILS = "CREATE FUNCTION pg_temp.o(_a text,_plus jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $f$ SELECT downtime_official(_a,jsonb_build_object('expected_tenant','" + A + "',"
      + "'site_id','" + S1 + "','from','2026-03-02','to','2026-03-02')||_plus) $f$;"
      + "CREATE FUNCTION pg_temp.publier(_plus jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE plpgsql AS $f$ DECLARE v jsonb:=pg_temp.o('preview',_plus-'reason'-'seen'-'version'); BEGIN"
      + " RETURN pg_temp.o('publish',jsonb_build_object('seen',v->'seen','version',coalesce(v->'current'->'version','0'))||_plus); END $f$;SET LOCAL ROLE authenticated;";

  private static void scenario(String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), DowntimeArretsReelsIT.script(
        quart("J", "08:00", "18:00", "") + "PERFORM set_config('t.ligne',l::text,true),set_config('t.quart',c::text,true);" + body)
        .replace("SET LOCAL ROLE authenticated;DO", DowntimeQuartIT.OUTILS.replace("SET LOCAL ROLE authenticated;", "") + OUTILS + "DO"));
  }
  /** Un geste de l'administrateur puis l'approbation du chef, sur le quart en cours de réglage (t.quart). */
  private static final String SOUMETTRE_APPROUVER = "PERFORM pg_temp.q('submit');" + devenir(CHEF) + "PERFORM pg_temp.q('approve');" + devenir(ADMIN);

  @Test void aReportIsPublishedOnlyFromApprovedShifts() {
    scenario("r:=pg_temp.o('preview');"
        + check("r->'blockers'->'missing'->>'total'='1' AND r->'blockers'->'missing'->'shifts'->0->>'status'='OPEN' AND r->'content'->>'shifts_total'='0'", "quart manquant", "r")
        + refused("pg_temp.publier()", "22023", "1 quart(s) de la période ne sont pas approuvés") + APPROUVE + "r:=pg_temp.o('preview');"
        + check("r->'blockers'='{}' AND r->'current'='null' AND r->'content'->'totals'->>'required'='1200' AND r->'content'->'totals'->>'retained'='60' AND r->'content'->'totals'->>'availability'='95.00'", "aperçu", "r")
        + refused("pg_temp.o('publish','{\"seen\":\"faux\",\"version\":0}')", "40001", "ont changé depuis") + "r:=pg_temp.publier();"
        + check("r->>'number' ~ '^RAR-\\d{4}-00001$' AND r->>'status'='PUBLISHED' AND r->>'version'='1' AND r->'content'->'causes'->0->>'minutes'='60' AND r->'content'->'causes'->0->>'stops'='1'"
            + " AND jsonb_array_length(r->'content'->'points')=2 AND r->'shifts'->0->>'changed'='false' AND r->'shifts'->0->>'approved_name'='Awa Chef'", "publié", "r")
        + refused("pg_temp.o('publish',jsonb_build_object('seen',pg_temp.o('preview')->'seen','version',0))", "40001", "entre-temps")
        + refused("pg_temp.publier()", "22023", "Motif de la nouvelle version") + refused("pg_temp.publier('{\"reason\":\"Encore\"}')", "22023", "Rien n''a changé")
        + refused("pg_temp.o('preview',jsonb_build_object('to',current_date))", "22023", "terminée") + refused("pg_temp.o('preview','{\"from\":\"2025-01-01\"}')", "22023", "un an au plus")
        + refused("pg_temp.o('preview',jsonb_build_object('line_id',gen_random_uuid()))", "22023", "pas sur ce site"));
  }

  @Test void aPublishedReportNeverChangesAndAReopenedShiftAsksForANewVersion() {
    scenario(APPROUVE + "s:=pg_temp.publier();"
        // Motif renommé, règle changée, point déplacé : rien de tout cela n'atteint le rapport.
        + "RESET ROLE;UPDATE downtime_reasons SET name='Autre nom' WHERE id=m1;UPDATE downtime_points SET name='Renommé' WHERE id=p;SET LOCAL ROLE authenticated;" + regles("0", ",'exclude_scheduled',false")
        + "r:=pg_temp.o('detail',jsonb_build_object('report_id',s->'id'));" + check("r->'content'=s->'content' AND r->'shifts'=s->'shifts'", "inchangé", "r")
        + "PERFORM pg_temp.q('reopen','{\"reason\":\"Heure fausse\"}');r:=pg_temp.o('list');"
        + check("r->>'to_revise'='1' AND r->'reports'->0->>'to_revise'='true' AND r->'reports'->0->'totals'->>'availability'='95.00'", "à réviser", "r")
        + "r:=pg_temp.o('list','{\"status\":\"TO_REVISE\"}');" + check("r->>'total'='1'", "filtre", "r")
        + refused("pg_temp.publier('{\"reason\":\"Correction\"}')", "22023", "ne sont pas approuvés")
        + "x:=pg_temp.a('snapshot')->'stops'->0;PERFORM pg_temp.a('correct',jsonb_build_object('stop_id',x->'id','version',x->'version','started','2026-03-02T10:00','ended','2026-03-02T12:00','reason','Lu au carnet'));"
        + SOUMETTRE_APPROUVER + "r:=pg_temp.publier('{\"reason\":\"Fin corrigée\"}');"
        + check("r->>'number'=s->>'number' AND r->>'version'='2' AND r->'content'->'totals'->>'availability'='90.00' AND r->>'reason'='Fin corrigée' AND jsonb_array_length(r->'versions')=2", "version 2", "r")
        + "r:=pg_temp.o('detail',jsonb_build_object('report_id',s->'id','shown_version',1));"
        + check("r->'content'=s->'content' AND r->'shifts'->0->>'revision'='1' AND r->'shifts'->0->'totals'->>'retained'='60'", "version 1 lisible", "r")
        + "r:=pg_temp.o('list');" + check("r->>'to_revise'='0' AND r->>'total'='1'", "à jour", "r"));
  }

  @Test void aNightStopIsCountedOnceAndEachShiftKeepsItsOwnRule() {
    // m2 = entretien planifié : 60 min le jour, exclues ; 60 min la nuit, comptées après changement de la règle.
    scenario(PREUVES + "PERFORM " + arret("p", "09:00", "10:00", "m2") + ",pg_temp.arret(p,'2026-03-02T17:30','2026-03-02T19:00',jsonb_build_object('reason_id',m1));" + SOUMETTRE_APPROUVER
        + quart("N", "18:00", "06:00", "") + "PERFORM set_config('t.quart',c::text,true);" + regles("0", ",'exclude_scheduled',false")
        + "PERFORM pg_temp.a('confirm_running',jsonb_build_object('point_id',q,'observed','2026-03-02T18:00','reason','Ronde')),pg_temp.arret(p,'2026-03-02T22:00','2026-03-02T23:00',jsonb_build_object('reason_id',m2));"
        + SOUMETTRE_APPROUVER + "r:=pg_temp.publier();"
        // Jour : 1200 - 60 = 1140 requises, 30 retenues. Nuit : 1440 requises, 60 + 60 retenues.
        + check("r->'content'->'totals'->>'required'='2580' AND r->'content'->'totals'->>'retained'='150' AND r->'content'->'totals'->>'availability'='94.19'", "chaque règle", "r->'content'->'totals'")
        + check("r->'content'->>'stops_total'='3' AND r->'content'->>'shifts_total'='2' AND jsonb_array_length(r->'content'->'rules')=2", "arrêts", "r->'content'")
        + check("(SELECT e->>'stops'='1' AND e->>'minutes'='90' FROM jsonb_array_elements(r->'content'->'causes') e WHERE e->>'reason_id'=m1::text)", "à cheval", "r->'content'->'causes'")
        + check("(SELECT sum((e->'totals'->>'required')::int)=2580 AND sum((e->'totals'->>'retained')::int)=150 FROM jsonb_array_elements(r->'shifts') e)", "somme des quarts", "r->'shifts'")
        + check("(SELECT sum((e->>'required')::int)=2580 FROM jsonb_array_elements(r->'content'->'points') e) AND (SELECT sum((e->>'retained')::int)=150 FROM jsonb_array_elements(r->'content'->'days') e)", "points et jours", "r->'content'"));
  }

  /** V567 : la mesure de ligne est figée avec le quart ; ni la règle ni le goulot changés ensuite ne la touchent. */
  @Test void theLineFigureIsFrozenWithTheShift() {
    String decocher = "PERFORM pg_temp.m('save_point',jsonb_build_object('id',p,'version',1,'code','P1','name','Concasseur','line_id',l,'work_center_id',(SELECT (e->>'work_center_id')::uuid"
        + " FROM jsonb_array_elements(downtime_master('snapshot','{\"expected_tenant\":\"" + A + "\"}')->'points') e WHERE e->>'id'=p::text),'equipment_code','DT-E1','bottleneck',false,'valid_from','2026-01-01','line_from','2026-03-01'));";
    scenario(PREUVES + "PERFORM " + arret("p", "10:00", "11:00", "m1") + "," + arret("q", "10:30", "11:30", "m1") + ";" + SOUMETTRE_APPROUVER + "r:=pg_temp.voir();"
        + check("r->'sheet'->'line'->>'retained'='90' AND r->'sheet'->'line'->>'required'='600' AND r->'sheet'->'totals'->>'retained'='120' AND r->'sheet'->'line'->'bottlenecks'='[\"P1\",\"P2\"]'", "relevé", "r->'sheet'")
        + regles("0", "").replace("any_bottleneck", "all_bottlenecks") + decocher + "s:=pg_temp.publier();"
        + check("s->'content'->'lines'->0->>'availability'='85.00' AND s->'content'->'line_totals'->>'retained'='90' AND s->'content'->'rules'->0->>'line_rule'='any_bottleneck' AND s->'content'->'lines'->0->'bottlenecks'='[\"P1\",\"P2\"]'", "publié", "s->'content'->'lines'")
        + "r:=pg_temp.o('list');" + check("r->'reports'->0->'line_totals'->>'availability'='85.00' AND r->>'to_revise'='0'", "liste", "r")
        // Changer un goulot entre la lecture et l'approbation oblige à relire.
        + "PERFORM pg_temp.q('reopen','{\"reason\":\"Contrôle\"}');PERFORM pg_temp.q('submit');r:=pg_temp.voir();"
        + "PERFORM pg_temp.m('save_settings',jsonb_build_object('version',1,'minor_stop_minutes',10,'include_minor_stops',false,'line_rule','any_bottleneck','reason_required',false));"
        + devenir(CHEF) + refused("pg_temp.q('approve',jsonb_build_object('seen',r->'sheet'->'seen'))", "40001", ""));
  }

  /** Un quart approuvé avant V567 n'a pas de ligne : le rapport se publie, ses points restent chiffrés, la ligne ne l'est pas. */
  @Test void aShiftApprovedBeforeLinesWereMeasuredBlocksNothing() {
    scenario(APPROUVE + "RESET ROLE;UPDATE downtime_shift_revisions SET snapshot=snapshot-'line' WHERE tenant_id='" + A + "';SET LOCAL ROLE authenticated;r:=pg_temp.publier();"
        + check("r->'content'->'totals'->>'availability'='95.00' AND r->'content'->'lines'->0->>'unmeasured'='1' AND r->'content'->'lines'->0->'availability'='null' AND r->'content'->'lines'->0->>'status'='unknown'"
            + " AND r->'content'->'line_totals'->'availability'='null'", "ligne non calculable", "r->'content'->'lines'"));
  }

  @Test void missingProofGivesNoOfficialFigure() {
    scenario(regles("0", ",'approval_requires_proof',false") + SOUMETTRE_APPROUVER + "r:=pg_temp.publier();"
        + check("r->'content'->'totals'->>'unknown'='1200' AND r->'content'->'totals'->>'availability' IS NULL AND r->'content'->'totals'->>'availability_low' IS NULL AND r->'content'->'totals'->>'status'='unknown'", "sans preuve", "r->'content'"));
  }

  @Test void aTrackedLineWithoutShiftIsNamedAndNeverLeftOut() {
    scenario(APPROUVE + "RESET ROLE;INSERT INTO downtime_lines(tenant_id,code,name,site_id,updated_by) VALUES ('" + A + "','L-SQ','Sans quart','" + S1 + "','" + ADMIN + "');"
        + "UPDATE downtime_points SET line_id=(SELECT id FROM downtime_lines WHERE code='L-SQ' AND tenant_id='" + A + "') WHERE id=q;"
        + "UPDATE downtime_point_periods SET line_id=(SELECT line_id FROM downtime_points WHERE id=q) WHERE point_id=q;UPDATE downtime_shifts SET line_id=l WHERE id=c;SET LOCAL ROLE authenticated;r:=pg_temp.o('preview');"
        + check("r->'blockers'->'no_shift'->0->>'code'='L-SQ'", "ligne nommée", "r->'blockers'") + refused("pg_temp.publier()", "22023", "L-SQ n''a aucun quart")
        + "r:=pg_temp.a('snapshot');" + check("r->'lines_without_shift'->0->>'code'='L-SQ' AND jsonb_array_length(r->'lines_without_shift')=1", "contrôle", "r->'lines_without_shift'")
        // Une autre portée, choisie à voix haute, se publie.
        + "r:=pg_temp.publier(jsonb_build_object('line_id',l));" + check("r->>'version'='1' AND r->>'line_code' IS NOT NULL", "ligne choisie", "r"));
  }

  @Test void aShiftReplacedInMasterDataIsNotCountedTwice() {
    scenario(APPROUVE + "RESET ROLE;UPDATE downtime_shifts SET active=false WHERE id=c;SET LOCAL ROLE authenticated;r:=pg_temp.o('preview');"
        + check("r->'blockers'='{}' AND r->'content'->>'shifts_total'='1'", "quart désactivé, approuvé : gardé", "r") + quart("K", "07:00", "17:00", "") + "r:=pg_temp.o('preview');"
        + check("r->'blockers'->'replaced'->0->>'shift_code'='J' AND r->'blockers'->'missing'->'shifts'->0->>'shift_code'='K'", "remplacé", "r->'blockers'"));
  }

  @Test void aLongStopIsCorrectedOrAcceptedByAnotherPersonBeforePublication() {
    String un = "x:=pg_temp.a('detail',jsonb_build_object('stop_id',s->'id'))->'stop';";
    String accepter = "pg_temp.a('accept_duration',jsonb_build_object('stop_id',x->'id','version',x->'version','reason','Moteur remplacé'))";
    scenario("PERFORM pg_temp.a('confirm_running',jsonb_build_object('point_id',q,'observed','2026-03-02T08:00','reason','Ronde'));s:=pg_temp.arret(p,'2026-03-02T07:00','2026-03-03T09:00',jsonb_build_object('reason_id',m1));"
        + check("(s->>'to_review')::boolean AND s->'review'='null'", "à vérifier", "s") + SOUMETTRE_APPROUVER + "r:=pg_temp.o('preview');"
        + check("r->'blockers'->'long_stops'->0->>'number'=s->>'number'", "bloque le rapport, pas le quart", "r->'blockers'") + refused("pg_temp.publier()", "22023", "est à vérifier")
        + "r:=pg_temp.a('snapshot','{\"to_review\":true}');" + check("r->>'total'='1' AND r->>'to_review'='1'", "registre", "r")
        + un + refused(accepter, "22023", "Une autre personne") + devenir(CHEF) + refused("pg_temp.a('accept_duration',jsonb_build_object('stop_id',x->'id','version',x->'version'))", "22023", "Motif")
        + "x:=" + accepter + "->'stop';" + check("NOT (x->>'to_review')::boolean AND x->'review'->>'actor'='Awa Chef'", "acceptée", "x") + refused(accepter, "22023", "pas à vérifier")
        + "r:=pg_temp.publier();" + check("r->'content'->'long_stops'->0->>'reason'='Moteur remplacé' AND r->'content'->'totals'->>'retained'='600'", "citée", "r->'content'")
        // Corriger les heures rend la durée de nouveau à vérifier : l'acceptation portait sur les anciennes.
        + "PERFORM pg_temp.q('reopen','{\"reason\":\"Fin fausse\"}');x:=pg_temp.a('correct',jsonb_build_object('stop_id',x->'id','version',x->'version','started','2026-03-02T07:00','ended','2026-03-03T10:00','reason','Carnet'))->'stop';"
        + check("(x->>'to_review')::boolean", "à revoir", "x") + regles("0", ",'long_stop_hours',''") + "r:=pg_temp.a('snapshot');" + check("r->>'to_review'='0'", "contrôle éteint", "r->'to_review'")
        + regles("1", "") + "r:=downtime_master('snapshot','{\"expected_tenant\":\"" + A + "\"}')->'settings';" + check("r->'long_stop_hours'='null'", "un ancien écran ne rallume rien", "r"));
  }

  /** Un an, dix lignes, trois quarts, trois arrêts par quart : l'aperçu ne doit pas redevenir quadratique (2 s sur le poste, plafond large pour la CI). */
  @Test void aYearOfTenLinesStaysFast() {
    scenario(quart("S", "18:00", "00:00", "") + quart("N", "00:00", "08:00", "") + APPROUVE + "RESET ROLE;"
        + "INSERT INTO downtime_lines(tenant_id,code,name,site_id,updated_by) SELECT '" + A + "','LX'||g,'Ligne '||g,'" + S1 + "','" + ADMIN + "' FROM generate_series(1,9) g;"
        + "INSERT INTO downtime_points(tenant_id,code,name,line_id,work_center_id,valid_from,active,updated_by) SELECT y.tenant_id,y.code||'-'||g,'Point',y.id,x.work_center_id,'2025-01-01',false,x.updated_by"
        + " FROM downtime_lines y,generate_series(1,3) g,downtime_points x WHERE x.id=p AND y.code LIKE 'LX%';UPDATE downtime_shifts SET valid_from='2025-01-01' WHERE tenant_id='" + A + "';PERFORM qerp_module_internal.dt_rebuild_point_periods();"
        + "INSERT INTO downtime_shift_records(tenant_id,line_id,day,shift_id,status,submitted_by,submitted_at,approved_by,approved_at,revision,updated_by) SELECT y.tenant_id,y.id,d::date,h.id,'APPROVED','" + ADMIN + "',now(),'" + ADMIN + "',now(),1,'" + ADMIN + "'"
        + " FROM downtime_lines y,downtime_shifts h,generate_series('2025-03-01'::date,'2026-02-28','1 day') d WHERE y.tenant_id='" + A + "' AND h.tenant_id='" + A + "';"
        + "INSERT INTO downtime_shift_revisions(tenant_id,record_id,revision,approved_by,snapshot) SELECT z.tenant_id,z.id,1,'" + ADMIN + "',f.snapshot||jsonb_build_object('stops','[]'::jsonb,'causes',jsonb_build_array((f.snapshot->'causes'->0)||jsonb_build_object('stop_ids',jsonb_build_array(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()))))"
        + " FROM downtime_shift_records z,downtime_shift_revisions f WHERE z.tenant_id='" + A + "' AND f.tenant_id=z.tenant_id AND z.day<'2026-03-01';"
        + "INSERT INTO downtime_stops(tenant_id,number,point_id,line_id,work_center_id,started_at,ended_at,status,request_key,created_by,updated_by) SELECT x.tenant_id,'LG-'||n,x.id,x.line_id,x.work_center_id,h,h+interval '30 hours','CLOSED',gen_random_uuid(),x.updated_by,x.updated_by"
        + " FROM downtime_points x,generate_series(1,4000) n,LATERAL (SELECT '2010-01-01'::timestamptz+make_interval(hours=>n*31) AS h) z WHERE x.code='LX1-1';"
        + "SET LOCAL ROLE authenticated;x:=to_jsonb(clock_timestamp());r:=pg_temp.a('snapshot','{\"todo\":true}');s:=to_jsonb(extract(epoch FROM clock_timestamp()-(x#>>'{}')::timestamptz));RAISE NOTICE 'ANNEE registre % s',s;"
        + check("r->>'to_review'='4000' AND jsonb_array_length(r->'stops')=500", "registre", "r->'to_review'") + check("s::text::numeric<2", "durée du registre", "s")
        + "x:=to_jsonb(clock_timestamp());r:=pg_temp.o('preview','{\"from\":\"2025-03-01\",\"to\":\"2026-02-28\"}');s:=to_jsonb(extract(epoch FROM clock_timestamp()-(x#>>'{}')::timestamptz));RAISE NOTICE 'ANNEE % s, % quarts',s,r->'content'->'shifts_total';"
        + check("r->'content'->>'shifts_total'='10950' AND r->'blockers'='{}'", "10 950 quarts", "r->'blockers'") + check("s::text::numeric<8", "durée", "s"));
  }

  @Test void publishingAndWithdrawingNeedTheirRight() {
    scenario(APPROUVE + regles("0", ",'publication_second_person',true") + devenir(CHEF) + "r:=pg_temp.o('preview');" + check("r->'blockers'->>'same_person'='true'", "même personne", "r->'blockers'")
        + refused("pg_temp.publier()", "22023", "Une autre personne") + devenir(ADMIN) + "s:=pg_temp.publier();"
        + "RESET ROLE;PERFORM test_support.grant_role('" + DowntimeArretsReelsIT.VIEWER + "','downtime_shift_lead','" + A + "');SET LOCAL ROLE authenticated;" + devenir(DowntimeArretsReelsIT.VIEWER)
        + "r:=pg_temp.o('detail',jsonb_build_object('report_id',s->'id'));" + check("r->>'number'=s->>'number'", "lecture", "r")
        + refused("pg_temp.o('publish')", "42501", "publication") + refused("pg_temp.o('withdraw',jsonb_build_object('report_id',s->'id','version',1,'reason','x'))", "42501", "publication") + devenir(ADMIN)
        + refused("pg_temp.o('withdraw',jsonb_build_object('report_id',s->'id','version',1))", "22023", "Motif du retrait") + refused("pg_temp.o('withdraw',jsonb_build_object('report_id',s->'id','version',4,'reason','x'))", "40001", "nouvelle version")
        + "r:=pg_temp.o('withdraw',jsonb_build_object('report_id',s->'id','version',1,'reason','Mauvais site'));"
        + check("r->>'status'='WITHDRAWN' AND r->>'withdraw_reason'='Mauvais site' AND r->'content'=s->'content'", "retiré, lisible", "r") + refused("pg_temp.o('withdraw',jsonb_build_object('report_id',s->'id','version',1,'reason','x'))", "22023", "déjà retiré")
        + "r:=pg_temp.publier();" + check("r->>'number' ~ '-00002$' AND r->>'version'='1'", "nouveau numéro", "r")
        + refused("downtime_official('list','{\"expected_tenant\":\"" + PostgresFixture.BETA_TENANT + "\"}')", "42501", "Société"));
  }
}
