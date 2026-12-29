package com.quoreich.qerp;

import static com.quoreich.qerp.DowntimeArretsReelsIT.check;
import static com.quoreich.qerp.DowntimeQuartIT.quart;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V569 : Performance, Qualité et TRS. Point p (poste DT-W1, seul goulot) et q (DT-W2), quart de 480 min, mars 2026. */
@SpringBootTest
class DowntimeTrsIT {
  private static final String DB = "qerp_it_downtime_trs";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String VIEWER = DowntimeArretsReelsIT.VIEWER;
  private static final String J = quart("J", "08:00", "16:00", "");

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, PostgresFixture.ALPHA_USER, "admin", A);
  }

  /** Ordres et confirmations posés tels que Production les garde (V557). La saisie réelle est jouée par le parcours 165. */
  private static final String OUTILS = "RESET ROLE;"
      + "EXECUTE $o$CREATE FUNCTION pg_temp.ordre(_n text,_poste text,_qte numeric,_reglage numeric,_marche numeric) RETURNS void LANGUAGE sql SECURITY DEFINER SET session_replication_role=replica AS $f$"
      + " WITH o AS (INSERT INTO public.production_orders(tenant_id,number,status,version_id,version_snapshot,site_id,item_id,unit_id,quantity,start_date,issue_warehouse_id,receipt_warehouse_id,created_by)"
      + " SELECT '" + A + "',_n,'released',gen_random_uuid(),'{}',(SELECT id FROM public.core_sites WHERE tenant_id='" + A + "' AND code='S1'),gen_random_uuid(),gen_random_uuid(),_qte,'2026-03-01',gen_random_uuid(),gen_random_uuid(),gen_random_uuid() RETURNING id)"
      + " INSERT INTO public.production_order_operations(tenant_id,order_id,position,name,work_center_id,planned_minutes,setup_minutes)"
      + " SELECT '" + A + "',o.id,10,'Concasser',(SELECT id FROM public.eam_work_centers WHERE tenant_id='" + A + "' AND code=_poste),coalesce(_reglage,0)+_marche,_reglage FROM o $f$;$o$;"
      + "EXECUTE $o$CREATE FUNCTION pg_temp.conf(_n text,_de text,_a text,_bonnes numeric,_rebuts numeric,_jour text DEFAULT NULL) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET session_replication_role=replica AS $f$"
      + " INSERT INTO public.production_order_confirmations(tenant_id,order_id,operation_id,confirmation_date,yield_quantity,scrap_quantity,minutes,activity_value,created_by,started_at,ended_at)"
      + " SELECT o.tenant_id,o.id,x.id,coalesce(_jour,left(_a,10))::date,_bonnes,_rebuts,60,0,gen_random_uuid(),_de::timestamp AT TIME ZONE z.timezone,_a::timestamp AT TIME ZONE z.timezone"
      + " FROM public.production_orders o JOIN public.production_order_operations x ON x.order_id=o.id JOIN public.core_sites z ON z.id=o.site_id WHERE o.tenant_id='" + A + "' AND o.number=_n RETURNING id $f$;$o$;"
      + "UPDATE downtime_point_periods SET bottleneck=false WHERE point_id=q; UPDATE downtime_points SET bottleneck=false WHERE id=q; SET LOCAL ROLE authenticated;";

  private static String reglage(String plus) {
    return "PERFORM pg_temp.m('save_settings',jsonb_build_object('version',(SELECT coalesce((downtime_master('snapshot','{\"expected_tenant\":\"" + A + "\"}')->'settings'->>'version')::int,0)),"
        + "'minor_stop_minutes',10,'include_minor_stops',false,'line_rule','any_bottleneck','reason_required',false" + plus + "));";
  }
  private static void scenario(String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), DowntimeArretsReelsIT.script(OUTILS + reglage(",'oee_enabled',true") + body));
  }
  private static String trs(String de, String a, String plus) {
    return "r:=downtime_report('summary',jsonb_build_object('expected_tenant','" + A + "','from','" + de + "','to','" + a + "','with_oee',true" + plus + "));";
  }
  private static String marche(String point, String heure) {
    return "PERFORM pg_temp.a('confirm_running',jsonb_build_object('point_id'," + point + ",'observed','" + heure + "','reason','Ronde'));";
  }
  private static String arret(String de, String a, String motif) { return "PERFORM pg_temp.arret(p,'" + de + "','" + a + "',jsonb_build_object('reason_id'," + motif + "));"; }
  private static String conf(String ordre, String de, String a, int bonnes, int rebuts) { return "PERFORM pg_temp.conf('" + ordre + "','" + de + "','" + a + "'," + bonnes + "," + rebuts + ");"; }
  private static String ordre(String numero, int quantite, String reglage, int marche) { return "PERFORM pg_temp.ordre('" + numero + "','DT-W1'," + quantite + "," + reglage + "," + marche + ");"; }
  /** @ = total des lignes, # = le point p. */
  private static String taux(String condition, String label) {
    return check(condition.replace("@", "r->'oee'->'totals'->>").replace("#", "(SELECT e FROM jsonb_array_elements(r->'oee'->'points') e WHERE e->>'id'=p::text)->>"), label, "r->'oee'");
  }
  private static String controle(String condition, String label) { return check("(SELECT count(*) FROM jsonb_array_elements(r->'oee'->'issues') i WHERE " + condition + ")=1", label, "r->'oee'"); }

  /** L'exemple de la conception : 480 min, une heure d'arrêt, 700 pièces à 0,5 min dont 35 rebuts. */
  @Test void theRatesFollowTheReferenceExample() {
    scenario(J + marche("p", "2026-03-02T08:00") + arret("2026-03-02T10:00", "2026-03-02T11:00", "m1") + ordre("OF-1", 1000, "30", 500) + conf("OF-1", "2026-03-02T08:00", "2026-03-02T16:00", 665, 35)
        + trs("2026-03-02", "2026-03-02", "")
        + check("r->'line_totals'->>'availability'='87.50'", "disponibilité", "r->'line_totals'")
        + taux("@'status'='ok' AND @'performance'='83.33' AND @'quality'='95.00' AND @'oee'='69.27' AND @'planned'='350.00' AND @'good'='332.50' AND @'net'='420'", "exemple")
        + taux("#'oee'='69.27' AND r->'oee'->'lines'->0->>'oee'='69.27' AND r->'oee'->'days'->0->>'oee'='69.27' AND r->'oee'->>'basis'='lines' AND NOT r ? 'oee_cells'", "mêmes taux partout")
        // Le TRS est le produit des trois taux.
        + check("abs((r->'oee'->'totals'->>'oee')::numeric-87.5*(r->'oee'->'totals'->>'performance')::numeric*(r->'oee'->'totals'->>'quality')::numeric/10000)<0.02", "produit", "r->'oee'")
        // Un second article, plus lent : on additionne des minutes prévues, pas des pourcentages.
        + ordre("OF-2", 10, "0", 20) + conf("OF-2", "2026-03-02T15:00", "2026-03-02T16:00", 15, 5)
        + trs("2026-03-02", "2026-03-02", "") + taux("@'planned'='390.00' AND @'good'='362.50' AND @'performance'='92.86' AND @'quality'='92.95' AND @'oee'='75.52'", "deux articles")
        + trs("2026-03-02", "2026-03-02", ",'point_id',p") + taux("r->'oee'->>'basis'='point' AND @'oee'='75.52'", "un point choisi")
        // Contre-passée, une confirmation ne compte plus.
        + "RESET ROLE; UPDATE production_order_confirmations c SET reversed=true FROM production_orders o WHERE o.id=c.order_id AND o.number='OF-2'; SET LOCAL ROLE authenticated;"
        + trs("2026-03-02", "2026-03-02", "") + taux("@'oee'='69.27'", "annulation"));
  }

  @Test void aMissingSourceGivesAReasonAndNeverZero() {
    scenario(J + ordre("OF-1", 1000, "0", 500) + ordre("OF-SANS", 1000, "NULL", 0)
        + trs("2026-03-02", "2026-03-02", "") + taux("@'status'='unproven' AND r->'oee'->'totals'->'oee'='null'", "sans preuve")
        + marche("p", "2026-03-02T08:00") + trs("2026-03-02", "2026-03-02", "") + taux("@'status'='no_confirmation' AND r->'oee'->'totals'->'performance'='null' AND @'computable'='0' AND @'parts'='1'", "aucune confirmation")
        // Une confirmation sans pièce ne prouve pas une production.
        + conf("OF-1", "2026-03-02T08:00", "2026-03-02T09:00", 0, 0) + trs("2026-03-02", "2026-03-02", "") + taux("@'status'='no_confirmation'", "sans pièce")
        + conf("OF-1", "2026-03-02T08:00", "2026-03-02T16:00", 600, 0) + trs("2026-03-02", "2026-03-02", "") + taux("@'status'='ok' AND @'oee'='62.50'", "calculable")
        + "PERFORM pg_temp.conf('OF-1',NULL,NULL,5,0,'2026-03-02');" + trs("2026-03-01", "2026-03-03", "")
        + taux("#'without_times'='1'", "sans heures")
        + trs("2026-03-02", "2026-03-02", "") + taux("@'status'='without_times' AND @'without_times'='1' AND r->'oee'->'totals'->'oee'='null'", "sans heures, statut") + controle("i->>'kind'='without_times' AND i->>'count'='1' AND i->>'point_code'='P1'", "sans heures, contrôle")
        + marche("p", "2026-03-04T08:00") + conf("OF-SANS", "2026-03-04T08:00", "2026-03-04T09:00", 10, 0)
        + trs("2026-03-04", "2026-03-04", "") + taux("@'status'='no_rate' AND @'no_rate'='1'", "sans cadence") + controle("i->>'kind'='no_rate' AND i->>'order_number'='OF-SANS'", "sans cadence, contrôle")
        // Plus vite que prévu : le taux reste tel quel, et le contrôle le signale.
        + marche("p", "2026-03-05T08:00") + conf("OF-1", "2026-03-05T08:00", "2026-03-05T16:00", 1200, 0)
        + trs("2026-03-05", "2026-03-05", "") + taux("@'performance'='125.00' AND @'oee'='125.00'", "au-delà de cent") + controle("i->>'kind'='over_100'", "au-delà de cent, contrôle")
        // Arrêté tout le quart et pourtant des pièces : pas de division par zéro.
        + arret("2026-03-06T08:00", "2026-03-06T16:00", "m1") + conf("OF-1", "2026-03-06T08:00", "2026-03-06T09:00", 10, 0) + trs("2026-03-06", "2026-03-06", "") + taux("@'status'='no_net_time'", "aucun temps net")
        + arret("2026-03-09T08:00", "2026-03-09T16:00", "m2") + trs("2026-03-09", "2026-03-09", "") + taux("@'status'='no_required'", "aucun temps requis"));
  }

  /** Une confirmation à cheval est partagée au prorata ; rien n'est perdu ni compté deux fois. */
  @Test void aConfirmationAcrossShiftsIsSharedByDuration() {
    scenario(quart("M", "06:00", "14:00", ",'breaks','[{\"start\":\"13:30\",\"end\":\"14:00\"}]'::jsonb") + quart("N", "20:00", "04:00", "")
        + ordre("OF-1", 1000, "0", 500) + marche("p", "2026-03-02T06:00") + marche("p", "2026-03-02T20:00") + marche("p", "2026-03-03T06:00") + marche("p", "2026-03-03T20:00")
        // 12:00 à 22:00 : 2 h le matin (pause comprise), 6 h hors quart, 2 h la nuit.
        + conf("OF-1", "2026-03-02T12:00", "2026-03-02T22:00", 90, 10)
        // Minuit passé : le jour du quart reste le 2.
        + conf("OF-1", "2026-03-03T01:00", "2026-03-03T03:00", 40, 0)
        + trs("2026-03-02", "2026-03-02", "") + taux("@'planned'='40.00' AND @'good'='38.00'", "deux quarts") + controle("i->>'kind'='off_shift' AND (i->>'minutes')::int=360 AND i->>'started'='2026-03-02T12:00'", "hors quart")
        + trs("2026-03-02", "2026-03-02", ",'shift_id',(SELECT (e->>'id')::uuid FROM jsonb_array_elements(downtime_master('snapshot','{\"expected_tenant\":\"" + A + "\"}')->'shifts') e WHERE e->>'code'='M')") + taux("@'planned'='10.00'", "matin")
        + trs("2026-03-02", "2026-03-02", ",'shift_id',(SELECT (e->>'id')::uuid FROM jsonb_array_elements(downtime_master('snapshot','{\"expected_tenant\":\"" + A + "\"}')->'shifts') e WHERE e->>'code'='N')") + taux("@'planned'='30.00'", "nuit")
        + trs("2026-03-03", "2026-03-03", "") + taux("@'planned'='0.00' AND @'status'='no_confirmation'", "lendemain")
        // Les jours s'additionnent ; le jour sans confirmation le dit.
        + trs("2026-03-02", "2026-03-03", "") + taux("@'planned'='40.00' AND r->'oee'->'days'->0->>'planned'='40.00' AND r->'oee'->'days'->1->>'status'='no_confirmation'", "période")
        // Quarts (40) + part hors quart (360 min sur 600, soit 30) = tout ce qui a été confirmé (70).
        + check("(r->'oee'->'totals'->>'planned')::numeric+(SELECT sum((i->>'minutes')::numeric) FROM jsonb_array_elements(r->'oee'->'issues') i WHERE i->>'kind'='off_shift')*50/600=70", "somme des quarts et du hors quart", "r->'oee'"));
  }

  /** Nuit du passage à l'heure d'été à Paris : le quart 22:00–06:00 dure 7 h, et la confirmation aussi. */
  @Test void theClockChangeKeepsRealDurations() {
    scenario("RESET ROLE; UPDATE core_sites SET timezone='Europe/Paris' WHERE code='S1' AND tenant_id='" + A + "'; SET LOCAL ROLE authenticated;" + quart("N", "22:00", "06:00", "")
        + marche("p", "2026-03-28T22:00") + ordre("OF-1", 1000, "0", 500) + conf("OF-1", "2026-03-28T22:00", "2026-03-29T06:00", 420, 0)
        + trs("2026-03-28", "2026-03-28", "") + taux("@'required'='420' AND @'planned'='210.00' AND @'oee'='50.00' AND r->'oee'->'issues_total'='0'", "passage en heure avancée"));
  }

  @Test void aLineIsReadThroughItsOnlyBottleneckAndASharedWorkCentreIsRefused() {
    scenario(J + ordre("OF-1", 1000, "0", 500) + marche("p", "2026-03-02T08:00") + marche("q", "2026-03-02T08:00") + conf("OF-1", "2026-03-02T08:00", "2026-03-02T16:00", 480, 0)
        // q n'a rien confirmé : la ligne ne dépend que de son goulot.
        + trs("2026-03-02", "2026-03-02", "") + taux("@'oee'='50.00' AND (SELECT e->>'status' FROM jsonb_array_elements(r->'oee'->'points') e WHERE e->>'id'=q::text)='no_confirmation'", "un goulot")
        + "RESET ROLE; UPDATE downtime_point_periods SET bottleneck=true WHERE point_id=q; SET LOCAL ROLE authenticated;"
        + trs("2026-03-02", "2026-03-02", "") + taux("@'status'='several_bottlenecks' AND #'oee'='50.00' AND r->'oee'->'days'->0->>'status'='several_bottlenecks'", "deux goulots")
        + "RESET ROLE; UPDATE downtime_point_periods SET bottleneck=false; SET LOCAL ROLE authenticated;" + trs("2026-03-02", "2026-03-02", "") + taux("@'status'='no_bottleneck'", "aucun goulot")
        + "RESET ROLE; UPDATE downtime_point_periods SET bottleneck=(point_id=p); UPDATE downtime_points SET work_center_id=(SELECT work_center_id FROM downtime_points WHERE id=p) WHERE id=q; SET LOCAL ROLE authenticated;"
        + trs("2026-03-02", "2026-03-02", "") + taux("@'status'='shared' AND #'status'='shared'", "poste partagé") + controle("i->>'kind'='shared' AND i->>'point_code'='P2'", "poste partagé, contrôle"));
  }

  /** Réglage arrêté, Production inactive, écran qui ne demande rien : aucun TRS, et le reste ne bouge pas. */
  @Test void nothingChangesUntilTheCompanyAsksForIt() {
    String lire = "r:=downtime_report('summary',jsonb_build_object('expected_tenant','" + A + "','from','2026-03-02','to','2026-03-02'));";
    scenario(J + marche("p", "2026-03-02T08:00") + ordre("OF-1", 1000, "0", 500) + conf("OF-1", "2026-03-02T08:00", "2026-03-02T16:00", 480, 0)
        + lire + check("NOT r ? 'oee' AND NOT r ? 'oee_cells'", "non demandé", "r") + "x:=r-'as_of';"
        + trs("2026-03-02", "2026-03-02", "") + check("r-'oee'-'as_of'=x", "les autres chiffres sont les mêmes", "r")
        // Le lecteur voit les taux ; l'ordre demande un droit de lecture Production.
        + conf("OF-1", "2026-03-02T18:00", "2026-03-02T19:00", 5, 0)
        + trs("2026-03-02", "2026-03-02", "") + controle("i->>'kind'='off_shift' AND i->>'order_number'='OF-1'", "ordre visible")
        + "RESET ROLE; DELETE FROM erp_role_permissions x USING erp_roles o WHERE o.id=x.role_id AND o.tenant_id='" + A + "' AND o.code='viewer' AND x.permission_code='production.read';"
        + "INSERT INTO erp_role_permissions(role_id,permission_code) SELECT id,'downtime.read' FROM erp_roles WHERE tenant_id='" + A + "' AND code='viewer' ON CONFLICT DO NOTHING;"
        + "SET LOCAL ROLE authenticated; PERFORM set_config('request.jwt.claim.sub','" + VIEWER + "',true);"
        + trs("2026-03-02", "2026-03-02", "") + taux("@'oee'='50.00'", "lecteur") + controle("i->>'kind'='off_shift' AND NOT i ? 'order_number'", "ordre masqué")
        + "PERFORM set_config('request.jwt.claim.sub','" + PostgresFixture.ALPHA_USER + "',true);"
        + "RESET ROLE; UPDATE tenant_modules SET status='inactive' WHERE module_name='Production' AND tenant_id='" + A + "'; SET LOCAL ROLE authenticated;"
        + trs("2026-03-02", "2026-03-02", "") + check("NOT r ? 'oee' AND r->'line_totals'->>'availability'='100.00'", "Production inactive", "r")
        + "RESET ROLE; UPDATE tenant_modules SET status='active' WHERE module_name='Production' AND tenant_id='" + A + "'; SET LOCAL ROLE authenticated;"
        // Un ancien écran qui ne connaît pas le réglage ne l'éteint pas.
        + reglage("") + trs("2026-03-02", "2026-03-02", "") + check("r ? 'oee'", "réglage gardé", "r")
        + reglage(",'oee_enabled',false") + trs("2026-03-02", "2026-03-02", "") + check("NOT r ? 'oee'", "réglage arrêté", "r")
        + check("(SELECT count(*) FROM pg_catalog.pg_proc f WHERE f.proname LIKE 'dt\\_oee%' AND has_function_privilege('authenticated',f.oid,'EXECUTE'))=0", "fonctions fermées", "r"));
  }

  /** Le relevé d'un quart et son empreinte ne lisent pas la Production : confirmer après coup ne change rien au quart. */
  @Test void theShiftRecordIgnoresProduction() {
    String fiche = "downtime_shift('detail',jsonb_build_object('expected_tenant','" + A + "','line_id',l,'day','2026-03-02','shift_id',f))";
    scenario(J + "SELECT (e->>'id')::uuid INTO f FROM jsonb_array_elements(downtime_master('snapshot','{\"expected_tenant\":\"" + A + "\"}')->'shifts') e WHERE e->>'code'='J';"
        + marche("p", "2026-03-02T08:00") + marche("q", "2026-03-02T08:00") + "x:=" + fiche + ";" + ordre("OF-1", 1000, "0", 500) + conf("OF-1", "2026-03-02T08:00", "2026-03-02T16:00", 480, 0) + "s:=" + fiche + ";"
        + check("x-'as_of'=s-'as_of' AND position('oee' IN s::text)=0", "relevé inchangé", "s"));
  }

  /** Un an, dix lignes, trois quarts, une confirmation par quart et par ligne. */
  @Test void aYearOfTenLinesStaysFast() {
    scenario(quart("Q1", "06:00", "14:00", "") + quart("Q2", "14:00", "22:00", "") + quart("Q3", "22:00", "06:00", "") + "RESET ROLE; PERFORM set_config('session_replication_role','replica',true);"
        + "INSERT INTO eam_work_centers(tenant_id,code,name) SELECT '" + A + "','AN'||n,'Poste '||n FROM generate_series(1,10) n;"
        + "INSERT INTO downtime_lines(id,tenant_id,code,name,site_id,updated_by) SELECT gen_random_uuid(),tenant_id,'AN'||n,'Ligne '||n,site_id,updated_by FROM downtime_lines, generate_series(1,10) n WHERE id=l;"
        + "INSERT INTO downtime_points(tenant_id,code,name,line_id,work_center_id,valid_from,active,bottleneck,updated_by) SELECT p0.tenant_id,x.code||'-P','Point',x.id,w.id,current_date-400,true,true,p0.updated_by"
        + " FROM downtime_lines x JOIN eam_work_centers w ON w.tenant_id=x.tenant_id AND w.code=x.code, downtime_points p0 WHERE p0.id=p AND x.code LIKE 'AN%';"
        + "PERFORM qerp_module_internal.dt_rebuild_point_periods();"
        + "INSERT INTO downtime_point_checks(tenant_id,point_id,confirmed_at,actor_id) SELECT x.tenant_id,x.id,date_trunc('day',now())-make_interval(days=>d)+make_interval(hours=>h),x.updated_by"
        + " FROM downtime_points x, generate_series(1,366) d, unnest(ARRAY[6,14,22]) h WHERE x.code LIKE 'AN%';"
        + "PERFORM pg_temp.ordre('AN-'||n,'AN'||n,1000,0,500) FROM generate_series(1,10) n;"
        + "INSERT INTO production_order_confirmations(tenant_id,order_id,operation_id,confirmation_date,yield_quantity,scrap_quantity,minutes,activity_value,created_by,started_at,ended_at)"
        + " SELECT o.tenant_id,o.id,x.id,(s0 AT TIME ZONE 'UTC')::date,700,20,480,0,o.created_by,s0,s0+interval '8 hours' FROM production_orders o JOIN production_order_operations x ON x.order_id=o.id, generate_series(1,366) d, unnest(ARRAY[6,14,22]) h,"
        + " LATERAL (SELECT date_trunc('day',now())-make_interval(days=>d)+make_interval(hours=>h) AS s0) v WHERE o.number LIKE 'AN-%';"
        + "PERFORM set_config('session_replication_role','origin',true); SET LOCAL ROLE authenticated; x:=to_jsonb(clock_timestamp());"
        + "r:=downtime_report('summary',jsonb_build_object('expected_tenant','" + A + "','from',current_date-365,'to',current_date-1,'with_oee',true));"
        + "s:=to_jsonb(extract(epoch FROM clock_timestamp()-(x#>>'{}')::timestamptz));RAISE NOTICE 'ANNEE trs % s',s;"
        + check("(SELECT count(*) FROM jsonb_array_elements(r->'oee'->'points') e WHERE e->>'oee'='72.92')=10 AND jsonb_array_length(r->'oee'->'days')>=300", "année", "r->'oee'->'points'")
        + check("s::text::numeric<6", "durée", "s")
        // Une société qui débute : aucune confirmation n'a d'heures. Même compte que la lecture de Production, et aussi vite.
        + "RESET ROLE; UPDATE production_order_confirmations SET started_at=NULL,ended_at=NULL; SET LOCAL ROLE authenticated; x:=to_jsonb(clock_timestamp());"
        + "r:=downtime_report('summary',jsonb_build_object('expected_tenant','" + A + "','from',current_date-31,'to',current_date-1,'with_oee',true));"
        + "s:=to_jsonb(extract(epoch FROM clock_timestamp()-(x#>>'{}')::timestamptz));RAISE NOTICE 'ANNEE trs sans heures % s',s; RESET ROLE;"
        + check("(SELECT bool_and((e->>'without_times')::bigint=qerp_module_internal.pp_confirmations_without_times('" + A + "',w.work_center_id,(current_date-31)::timestamptz,current_date::timestamptz)) AND count(*)=10"
            + " FROM jsonb_array_elements(r->'oee'->'points') e JOIN downtime_points w ON w.id=(e->>'id')::uuid WHERE w.code LIKE 'AN%')", "sans heures, même compte", "r->'oee'->'points'")
        + check("s::text::numeric<6", "durée sans heures", "s"));
  }
}
