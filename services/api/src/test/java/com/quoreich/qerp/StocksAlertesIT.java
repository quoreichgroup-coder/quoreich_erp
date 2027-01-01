package com.quoreich.qerp;

import static com.quoreich.qerp.DowntimeArretsReelsIT.check;
import static com.quoreich.qerp.DowntimeArretsReelsIT.refused;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V760 et V763 : quantités protégées, stock vraiment utilisable, seuil unique, pièces critiques en alerte. */
@SpringBootTest
class StocksAlertesIT {
  private static final String DB = "qerp_it_stocks_alertes";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String MAGASINIER = "aaaaaaaa-0000-0000-0000-000000000743";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A);
  }

  /** i : article, w : dépôt avec 30 pièces à 1000, v : parc d'équipements. */
  private static void scenario(String suivi, String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + ADMIN + "',true);"
        + "INSERT INTO tenant_modules(tenant_id,module_name,status) SELECT '" + A + "',m,'active' FROM unnest(ARRAY['Inventory','Maintenance','Procurement']) m ON CONFLICT (tenant_id,module_name) DO UPDATE SET status='active';"
        + "INSERT INTO inventory_settings(tenant_id,auto_je_on_movement) VALUES ('" + A + "',false) ON CONFLICT (tenant_id) DO UPDATE SET auto_je_on_movement=false;"
        + "INSERT INTO auth.users(id) VALUES ('" + MAGASINIER + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + MAGASINIER + "','" + A + "','Magasinier');"
        + "SELECT test_support.grant_role('" + MAGASINIER + "','inventory_clerk','" + A + "');"
        + "CREATE FUNCTION pg_temp.bouge(_i uuid,_w uuid,_q numeric,_jour date DEFAULT current_date) RETURNS uuid LANGUAGE sql AS $f$ SELECT create_stock_adjustment(_i,_w,_q,1000,_jour,'Essai') $f$;"
        + "DO $test$ DECLARE r jsonb; x jsonb; i uuid:=gen_random_uuid(); w uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); BEGIN "
        + "INSERT INTO warehouses(id,tenant_id,code,name) VALUES (w,'" + A + "','DEP-743','Magasin'); INSERT INTO warehouses(id,tenant_id,code,name,purpose) VALUES (v,'" + A + "','PARC-743','Parc','equipment_custody');"
        + "INSERT INTO items(id,tenant_id,code,name,tracking_mode) VALUES (i,'" + A + "','RLT-743','Roulement','" + suivi + "');"
        + "SET LOCAL ROLE authenticated; PERFORM pg_temp.bouge(i,w,30);" + body + " END $test$; ROLLBACK;");
  }
  private static String proprietaire(String sql) { return "RESET ROLE;" + sql + "SET LOCAL ROLE authenticated;"; }
  private static String maintenance(String action, String data) {
    return "maintenance('" + action + "',jsonb_build_object('expected_tenant_id','" + A + "'" + (action.startsWith("read") ? "" : ",'request_id',gen_random_uuid()") + ")||" + data + ")";
  }
  private static final String CRITIQUE = "PERFORM " + maintenance("mark_critical_part", "jsonb_build_object('item_id',i,'critical',true,'reason','Arrête le concasseur')") + ";";
  private static final String ALERTES = "(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.source_key),'[]') FROM erp_alerts a WHERE a.tenant_id='" + A + "' AND a.source_key LIKE 'stock-%' AND NOT a.is_resolved)";
  private static final String REGLE = "INSERT INTO item_replenishment_rules(tenant_id,item_id,method,reorder_point,safety_stock,order_qty) VALUES ('" + A + "',i,'reorder_point',12,4,20);";

  private static String fermee(String sql, String quoi) {
    return "BEGIN " + sql + " RAISE EXCEPTION 'accepté : " + quoi + "' USING ERRCODE='P0099'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;";
  }

  @Test @DisplayName("aucune quantité par dépôt ne s'écrit à la main ; un dépôt en stock ne se désactive pas")
  void quantitesProtegees() {
    scenario("none", fermee("UPDATE item_locations SET quantity_on_hand=1;", "quantité du dépôt") + fermee("DELETE FROM item_locations;", "suppression")
        + "BEGIN UPDATE warehouses SET status='inactive' WHERE id=w; RAISE EXCEPTION 'dépôt désactivé' USING ERRCODE='P0099'; EXCEPTION WHEN SQLSTATE 'P0099' THEN RAISE; WHEN OTHERS THEN NULL; END;"
        + "r:=to_jsonb((SELECT status FROM warehouses WHERE id=w));" + check("r='\"active\"'", "dépôt actif", "r")
        + proprietaire("DELETE FROM user_role_assignments WHERE user_id='" + MAGASINIER + "'; PERFORM set_config('request.jwt.claim.sub','" + MAGASINIER + "',true);")
        + "r:=to_jsonb((SELECT count(*) FROM stock_movements));" + check("r='0'", "sans rôle, aucun mouvement lisible", "r")
        + "r:=to_jsonb((SELECT count(*) FROM stock_serials)+(SELECT count(*) FROM item_bin_stock)+(SELECT count(*) FROM item_stock_types));" + check("r='0'", "ni par les numéros, emplacements ou types", "r"));
  }

  @Test @DisplayName("lot : dates corrigées seulement par la fonction, avec motif, droit et trace")
  void lotCorrige() {
    String lot = "(SELECT id FROM stock_batches WHERE item_id=i)";
    scenario("batch", fermee("UPDATE stock_batches SET expiry_date='2099-01-01';", "péremption directe")
        + refused("correct_stock_batch(" + lot + ",NULL,'2099-01-01',' ')", "QG053", "donnez le motif")
        + "PERFORM correct_stock_batch(" + lot + ",NULL,'2099-01-01','Étiquette relue');"
        + "r:=(SELECT to_jsonb(c) FROM stock_batch_corrections c);" + check("r->>'reason'='Étiquette relue' AND r->>'new_expiry_date'='2099-01-01' AND r->>'created_by_name' IS NOT NULL", "trace", "r")
        + "PERFORM set_config('request.jwt.claim.sub','" + MAGASINIER + "',true);" + fermee("PERFORM correct_stock_batch(" + lot + ",NULL,'2098-01-01','x');", "magasinier"));
  }

  @Test @DisplayName("le stock bloqué ou périmé n'est pas disponible ; le seuil vient de la règle de réapprovisionnement")
  void stockUtilisable() {
    String projection = "r:=(SELECT to_jsonb(p) FROM stock_projection_view p WHERE p.item_id=i);", bas = "x:=(SELECT to_jsonb(l) FROM low_stock_alerts_view l WHERE l.item_id=i);";
    scenario("none", REGLE + projection + check("(r->>'available_on_hand')::numeric=30", "tout est libre", "r") + bas + check("x IS NULL", "au-dessus du seuil", "x")
        + proprietaire("INSERT INTO item_stock_types(tenant_id,item_id,warehouse_id,blocked_qty) VALUES ('" + A + "',i,w,25);")
        + projection + check("(r->>'available_on_hand')::numeric=5", "25 bloqués", "r") + bas + check("(x->>'free_quantity')::numeric=5 AND (x->>'threshold')::numeric=12", "sous le seuil", "x")
        // La fiche ne contredit plus la règle.
        + proprietaire("UPDATE items SET reorder_level=99,safety_stock=50 WHERE id=i;") + "r:=(SELECT to_jsonb(t) FROM items t WHERE id=i);"
        + check("(r->>'reorder_level')::numeric=12 AND (r->>'safety_stock')::numeric=4", "seuil de la règle", "r")
        + "PERFORM pg_temp.bouge(i,w,0.5);");
    scenario("batch", proprietaire("UPDATE stock_batches SET production_date=current_date-9,expiry_date=current_date-1 WHERE item_id=i;") + projection
        + check("(r->>'available_on_hand')::numeric=0", "lot périmé", "r"));
  }

  @Test @DisplayName("cloche : pièce critique sous son seuil ou sans seuil, une seule fois, fermée quand le stock revient")
  void piecesCritiques() {
    scenario("none", CRITIQUE + proprietaire("PERFORM qerp_jobs.inventory_alert_tick();") + "r:=" + ALERTES + ";"
        + check("jsonb_array_length(r)=1 AND r->0->>'alert_type'='stock_critical_no_threshold' AND r->0->'params'->>'code'='RLT-743'", "sans seuil", "r")
        + REGLE + "PERFORM pg_temp.bouge(i,w,-25);" + proprietaire("PERFORM qerp_jobs.inventory_alert_tick();PERFORM qerp_jobs.inventory_alert_tick();") + "r:=" + ALERTES + ";"
        + check("r @> '[{\"alert_type\":\"stock_critical_part\"}]' AND NOT r @> '[{\"alert_type\":\"stock_critical_no_threshold\"}]'", "sous le seuil", "r")
        + "x:=" + maintenance("read_critical_parts", "'{}'") + "->'parts'->0;" + check("x->>'status'='low' AND (x->>'available')::numeric=5", "même chiffre en Maintenance", "x")
        // Le stock tombe à zéro : la même alerte devient critique et redevient non lue.
        + "PERFORM mark_all_erp_alerts_read();PERFORM pg_temp.bouge(i,w,-5);" + proprietaire("PERFORM qerp_jobs.inventory_alert_tick();") + "r:=" + ALERTES + ";"
        + check("r->0->>'severity'='critical' AND r->0->'params'->>'free'='0' AND r->0->'read_at'='null'", "aggravée", "r")
        + "PERFORM pg_temp.bouge(i,w,45);" + proprietaire("PERFORM qerp_jobs.inventory_alert_tick();") + "r:=" + ALERTES + ";" + check("r='[]'", "fermées", "r")
        // Éteint par la société.
        + "PERFORM pg_temp.bouge(i,w,-44);" + proprietaire("UPDATE inventory_settings SET critical_part_alerts_enabled=false,low_stock_alerts_enabled=false WHERE tenant_id='" + A + "';PERFORM qerp_jobs.inventory_alert_tick();")
        + "r:=" + ALERTES + ";" + check("r='[]'", "éteint", "r"));
  }

  @Test @DisplayName("ajustement futur refusé puis accepté par réglage ; une unité inscrite au parc ne se consomme pas")
  void mouvementsControles() {
    scenario("none", "BEGIN PERFORM pg_temp.bouge(i,w,1,current_date+3); RAISE EXCEPTION 'futur accepté' USING ERRCODE='P0099'; EXCEPTION WHEN SQLSTATE 'P0099' THEN RAISE; WHEN OTHERS THEN NULL; END;"
        + "UPDATE inventory_settings SET future_adjustments=true WHERE tenant_id='" + A + "'; PERFORM pg_temp.bouge(i,w,1,current_date+3);"
        + proprietaire("INSERT INTO inventory_equipment(id,tenant_id,code,name,origin,item_id,item_code,item_name,warehouse_id,warehouse_label,park_id,park_label,base_quantity,base_unit,condition,version,created_at,updated_at)"
            + " VALUES (gen_random_uuid(),'" + A + "','EQ-743','Pompe','stock',i,'RLT-743','Roulement',w,'Magasin',v,'Parc',20,'u','serviceable',1,now(),now());")
        + "PERFORM pg_temp.bouge(i,w,-5);"
        + "BEGIN PERFORM pg_temp.bouge(i,w,-20); RAISE EXCEPTION 'unité consommée' USING ERRCODE='P0099'; EXCEPTION WHEN SQLSTATE 'P0099' THEN RAISE; WHEN OTHERS THEN"
        + " IF position('quipement' IN SQLERRM)=0 THEN RAISE; END IF; END;"
        + "UPDATE inventory_settings SET equipment_stock_control='off' WHERE tenant_id='" + A + "'; PERFORM pg_temp.bouge(i,w,-20);");
  }

  @Test @DisplayName("l'ancien comptage est fermé ; campagnes et classes ABC se lisent dans leur société seulement")
  void comptagesEtClasses() {
    scenario("none", fermee("INSERT INTO inventory_counts(tenant_id,count_number,created_by) VALUES ('" + A + "','C-1','" + ADMIN + "');", "ancien comptage")
        + "PERFORM inventory_campaign('open',w);r:=(SELECT jsonb_agg(to_jsonb(c)) FROM inventory_variance_view c WHERE c.warehouse_id=w);"
        + check("jsonb_array_length(r)=1 AND r->0->>'status'='counting' AND r->0->'total_value_diff'='null'", "campagne ouverte, écart caché", "r")
        + "r:=item_abc_classes(i);" + check("(r->>'configured')::boolean IS FALSE AND r->'classes'='[]'", "classe non calculée", "r")
        + proprietaire("UPDATE profiles SET tenant_id='" + B + "' WHERE id='" + MAGASINIER + "'; PERFORM set_config('request.jwt.claim.sub','" + MAGASINIER + "',true);")
        + "r:=to_jsonb((SELECT count(*) FROM inventory_variance_view));" + check("r='0'", "autre société", "r")
        + "r:=to_jsonb((SELECT count(*) FROM stock_levels()));" + check("r='0'", "niveaux d''une autre société", "r"));
  }
}
