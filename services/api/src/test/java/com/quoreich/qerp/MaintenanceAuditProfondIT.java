package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * V400–V403 — corrections de l'audit approfondi de la maintenance du 20/12/2026 (QERP-audits,
 * AUDIT_MAINTENANCE_PROFOND_2026-12-20.md). Un test par constat corrigé ; chacun échouait avant sa migration.
 */
class MaintenanceAuditProfondIT {
  private static final String DB = "qerp_it_maintenance_audit";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), planner = uuid(), approver = uuid();
  private String equipment, item, warehouse;

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() throws Exception {
    company(tenant);
    PostgresFixture.applySyscohada(DB, tenant);
    profile(planner, tenant, "Planificateur", "admin");
    profile(approver, tenant, "Approbateur", "admin");
    equipment = equipment(planner, tenant, "Pompe P1");
    rpc(planner, "save_object", request().put("equipment_id", equipment).put("expected_version", 0).put("criticality", "high"));
    item = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name,average_cost) VALUES ('" + item + "','" + tenant + "','FILTRE','Filtre',100)");
    warehouse = uuid();
    execute("INSERT INTO warehouses(id,tenant_id,code,name,purpose) VALUES ('" + warehouse + "','" + tenant + "','MAG','Magasin','stock')");
    execute("INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,movement_type,quantity,unit_cost,movement_date,created_by)"
        + " VALUES ('" + tenant + "','" + item + "','" + warehouse + "','adjustment',50,100,CURRENT_DATE-1,'" + planner + "')");
  }

  // ── Tranche A (V400) : cycle de l'ordre ─────────────────────────────────────────────────────────────────────

  @Test
  @DisplayName("M-01 : pièce et opération ajoutées à un ordre libéré, avec motif ; le prévu d'origine reste la référence")
  void ajoutApresLiberation() throws Exception {
    JsonNode order = releasedOrder("Fuite", 2, null);
    String other = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name,average_cost) VALUES ('" + other + "','" + tenant + "','JOINT','Joint',40);"
        + "INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,movement_type,quantity,unit_cost,movement_date,created_by)"
        + " VALUES ('" + tenant + "','" + other + "','" + warehouse + "','adjustment',10,40,CURRENT_DATE-1,'" + planner + "')");

    ObjectNode noReason = versioned(order);
    noReason.putArray("materials").add(JSON.createObjectNode().put("item_id", other).put("warehouse_id", warehouse).put("planned_quantity", 1));
    assertRefusal("QG050", () -> rpc(planner, "add_order_lines", noReason));

    ObjectNode add = versioned(order).put("reason", "Joint usé découvert au démontage");
    add.putArray("materials").add(JSON.createObjectNode().put("item_id", other).put("warehouse_id", warehouse).put("planned_quantity", 2))
        .add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", warehouse).put("planned_quantity", 1));
    add.putArray("operations").add(JSON.createObjectNode().put("description", "Changer le joint").put("planned_hours", 0.5));
    order = rpc(planner, "add_order_lines", add).path("order");
    assertThat(order.path("operations").size()).isEqualTo(2);
    assertThat(order.path("operations").get(1).path("added_after_release").asBoolean()).isTrue();
    String joint = null;
    for (JsonNode m : order.path("materials")) if (m.path("item_id").asString().equals(other)) joint = m.path("id").asString();
    assertThat(joint).isNotNull();
    assertThat(observe("SELECT trim_scale(added_quantity) FROM eam_work_order_materials WHERE work_order_id='" + order.path("id").asString()
        + "' AND item_id='" + item + "'")).isEqualTo("1");

    // La pièce ajoutée se sort comme une pièce prévue et entre dans la réservation du Stock.
    assertThat(observe("SELECT trim_scale(remaining) FROM stock_planning_reservations() WHERE item_id='" + other + "'")).isEqualTo("2");
    ObjectNode issue = versioned(order);
    issue.putArray("lines").add(JSON.createObjectNode().put("material_id", joint).put("quantity", 2));
    order = rpc(planner, "issue_parts", issue).path("order");
    // Prévu = ordre libéré : 2 filtres à 100 ; les ajouts sont du réel non prévu (écart visible).
    assertThat(order.path("extra").path("costs").path("planned").path("parts").decimalValue()).isEqualByComparingTo("200");
    assertThat(observe("SELECT count(*) FROM eam_events WHERE object_id='" + order.path("id").asString() + "' AND action='add_lines'"))
        .isEqualTo("1");

    // Un brouillon se modifie par save_order, pas par l'ajout.
    JsonNode draft = newOrder("Brouillon");
    ObjectNode onDraft = versioned(draft).put("reason", "x");
    onDraft.putArray("operations").add(JSON.createObjectNode().put("description", "Op").put("planned_hours", 1));
    assertRefusal("QG050", () -> rpc(planner, "add_order_lines", onDraft));
  }

  @Test
  @DisplayName("M-01 : ordre correctif créé directement sur un équipement, sans avis")
  void ordreDirect() throws Exception {
    assertRefusal("22023", () -> rpc(planner, "create_direct_order", request().put("equipment_id", equipment)));
    JsonNode order = rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", "Graissage urgent")
        .put("priority", "urgent")).path("order");
    assertThat(order.path("number").asString()).startsWith("OTM-");
    assertThat(order.path("status").asString()).isEqualTo("draft");
    assertThat(order.path("notification_id").isNull()).isTrue();
    assertThat(order.path("order_type").asString()).isEqualTo("corrective");
    assertThat(observe("SELECT priority FROM eam_work_orders WHERE id='" + order.path("id").asString() + "'")).isEqualTo("urgent");
  }

  @Test
  @DisplayName("M-02 : temps sans opération imputé à l'opération unique, refusé s'il y en a plusieurs ; historique valorisé")
  void confirmationSansOperation() throws Exception {
    JsonNode center = rpc(planner, "save_work_center", request().put("code", "MEC").put("name", "Méca").put("hourly_rate", 5000))
        .path("work_center");
    JsonNode single = releasedOrder("Une opération", 0, center.path("id").asString());
    single = rpc(planner, "confirm", versioned(single).put("hours", 2)).path("order");
    assertThat(observe("SELECT count(*) FROM eam_confirmations WHERE work_order_id='" + single.path("id").asString()
        + "' AND operation_id IS NOT NULL")).isEqualTo("1");
    assertThat(single.path("extra").path("costs").path("actual").path("labour").decimalValue()).isEqualByComparingTo("10000");

    JsonNode twice = newOrder("Deux opérations");
    ObjectNode prep = versioned(twice).put("title", "Deux opérations").put("priority", "high");
    prep.putArray("operations").add(JSON.createObjectNode().put("description", "A").put("planned_hours", 1).put("work_center_id",
        center.path("id").asString())).add(JSON.createObjectNode().put("description", "B").put("planned_hours", 1));
    twice = rpc(planner, "save_order", prep).path("order");
    twice = rpc(approver, "release_order", versioned(twice)).path("order");
    JsonNode released = twice;
    assertRefusal("QG050", () -> rpc(planner, "confirm", versioned(released).put("hours", 1)));

    // Ligne historique sans opération (avant V400) sur un ordre à opération unique : valorisée au taux de cette opération.
    JsonNode legacy = releasedOrder("Historique", 0, center.path("id").asString());
    execute("INSERT INTO eam_confirmations(tenant_id,work_order_id,work_date,hours,technician_name,created_by,created_by_name) VALUES ('"
        + tenant + "','" + legacy.path("id").asString() + "',CURRENT_DATE,3,'Ancien','" + planner + "','Ancien')");
    legacy = rpc(planner, "read_order", JSON.createObjectNode().put("id", legacy.path("id").asString())).path("order");
    assertThat(legacy.path("extra").path("costs").path("actual").path("labour").decimalValue()).isEqualByComparingTo("15000");
    assertThat(legacy.path("extra").path("costs").path("actual").path("labour_complete").asBoolean()).isTrue();
  }

  @Test
  @DisplayName("M-17 : un ordre généré par un plan n'a pas d'auteur au sens de la séparation des tâches")
  void ordreGenereLiberable() throws Exception {
    JsonNode center = rpc(planner, "save_work_center", request().put("code", "INS").put("name", "Inspection")).path("work_center");
    ObjectNode list = request().put("code", "G-INS").put("name", "Inspection").put("kind", "generic");
    list.putArray("operations").add(JSON.createObjectNode().put("description", "Inspecter").put("planned_hours", 1)
        .put("work_center_id", center.path("id").asString()));
    JsonNode tl = rpc(planner, "save_task_list", list).path("task_list");
    rpc(planner, "release_task_list", versioned(tl));
    ObjectNode plan = request().put("code", "PL-INS").put("name", "Inspection").put("equipment_id", equipment).put("kind", "time")
        .put("start_date", LocalDate.now().minusMonths(3).toString());
    plan.putArray("cycles").add(JSON.createObjectNode().put("interval_value", 1).put("unit", "month").put("task_list_code", "G-INS"));
    rpc(planner, "save_plan", plan);
    JsonNode calls = rpc(planner, "run_scheduling", request()).path("calls");
    assertThat(calls.size()).isGreaterThan(0);
    JsonNode order = rpc(planner, "read_order", JSON.createObjectNode().put("id", calls.get(0).path("order_id").asString())).path("order");
    // Avant V400 : « l'auteur de l'ordre ne peut pas le libérer », alors qu'il n'a fait que lancer le calcul.
    order = rpc(planner, "release_order", versioned(order)).path("order");
    assertThat(order.path("status").asString()).isEqualTo("released");
  }

  @Test
  @DisplayName("M-18 : sortie au-delà du prévu bornée par la tolérance de la société (vide = sans limite)")
  void toleranceDeSortie() throws Exception {
    JsonNode order = releasedOrder("Vidange", 10, null);
    String material = order.path("materials").get(0).path("id").asString();
    JsonNode settings = rpc(planner, "read_setup", scope()).path("settings");
    assertThat(settings.path("over_issue_tolerance_pct").isNull()).isTrue();
    rpc(planner, "save_settings", request().put("over_issue_tolerance_pct", 10).put("expected_version", settings.path("version").asInt()));
    JsonNode current = order;
    ObjectNode tooMuch = versioned(current);
    tooMuch.putArray("lines").add(JSON.createObjectNode().put("material_id", material).put("quantity", 12));
    assertRefusal("QG050", () -> rpc(planner, "issue_parts", tooMuch));
    ObjectNode within = versioned(current);
    within.putArray("lines").add(JSON.createObjectNode().put("material_id", material).put("quantity", 11));
    order = rpc(planner, "issue_parts", within).path("order");
    assertThat(order.path("materials").get(0).path("issued_quantity").decimalValue()).isEqualByComparingTo("11");
  }

  @Test
  @DisplayName("M-07 : section analytique exigée avant la première sortie quand la société l'a choisi")
  void sectionAvantSortie() throws Exception {
    JsonNode order = releasedOrder("Graissage", 5, null);
    String material = order.path("materials").get(0).path("id").asString();
    JsonNode settings = rpc(planner, "read_setup", scope()).path("settings");
    assertThat(settings.path("analytics_required_before_issue").asBoolean()).isFalse();
    rpc(planner, "save_settings", request().put("analytics_required_before_issue", true)
        .put("expected_version", settings.path("version").asInt()));
    ObjectNode issue = versioned(order);
    issue.putArray("lines").add(JSON.createObjectNode().put("material_id", material).put("quantity", 1));
    assertRefusal("QG050", () -> rpc(planner, "issue_parts", issue));
    settings = rpc(planner, "read_setup", scope()).path("settings");
    rpc(planner, "save_settings", request().put("analytics_required_before_issue", false)
        .put("expected_version", settings.path("version").asInt()));
    ObjectNode again = versioned(order);
    again.putArray("lines").add(JSON.createObjectNode().put("material_id", material).put("quantity", 1));
    assertThat(rpc(planner, "issue_parts", again).path("order").path("materials").get(0).path("issued_quantity").decimalValue())
        .isEqualByComparingTo("1");
  }

  // ── Tranche B (V401) : préventif et ordonnanceur ──────────────────────────────────────────────────────────

  @Test
  @DisplayName("M-03 : un plan en échec n'empêche ni les autres plans ni le relevé du compteur ; dépôt exigé à l'enregistrement")
  void planEnEchecIsole() throws Exception {
    String shop = uuid();
    execute("INSERT INTO warehouses(id,tenant_id,code,name,purpose) VALUES ('" + shop + "','" + tenant + "','ATL','Atelier','stock')");
    releasedTaskList("G-PIECE", true);
    releasedTaskList("G-VISU", false);
    JsonNode counter = rpc(planner, "save_measuring_point", request().put("equipment_id", equipment).put("code", "H")
        .put("label", "Heures").put("kind", "counter").put("unit", "h").put("annual_estimate", 2000)).path("point");
    rpc(planner, "record_measurement", request().put("point_id", counter.path("id").asString()).put("value", 10));

    // Gamme avec pièces et aucun dépôt : refusé dès l'enregistrement du plan.
    ObjectNode noShop = counterPlan("PL-SANS", counter.path("id").asString(), "G-PIECE");
    assertRefusal("QG050", () -> rpc(planner, "save_plan", noShop));

    // Plan valide dont le dépôt devient inactif ensuite : son appel échoue, sans rien bloquer d'autre.
    rpc(planner, "save_plan", counterPlan("PL-A", counter.path("id").asString(), "G-PIECE").put("warehouse_id", shop));
    ObjectNode time = request().put("code", "PL-B").put("name", "Visite").put("equipment_id", equipment).put("kind", "time")
        .put("start_date", LocalDate.now().minusMonths(3).toString());
    time.putArray("cycles").add(JSON.createObjectNode().put("interval_value", 1).put("unit", "month").put("task_list_code", "G-VISU"));
    rpc(planner, "save_plan", time);
    execute("UPDATE warehouses SET status='inactive' WHERE id='" + shop + "'");

    JsonNode reading = rpc(planner, "record_measurement", request().put("point_id", counter.path("id").asString()).put("value", 150));
    assertThat(reading.path("calls").size()).isZero();
    assertThat(observe("SELECT last_call_error IS NOT NULL FROM eam_maintenance_plans WHERE tenant_id='" + tenant + "' AND code='PL-A'"))
        .isEqualTo("t");
    JsonNode run = rpc(planner, "run_scheduling", request());
    assertThat(run.path("calls").size()).isGreaterThan(0);
    assertThat(run.path("failures").toString()).contains("PL-A").contains("Dépôt");
  }

  @Test
  @DisplayName("M-04 / M-22 : calcul préventif automatique par société (désactivable), purge des requêtes anciennes")
  void ordonnanceurAutomatique() throws Exception {
    releasedTaskList("G-AUTO", false);
    ObjectNode plan = request().put("code", "PL-AUTO").put("name", "Visite").put("equipment_id", equipment).put("kind", "time")
        .put("start_date", LocalDate.now().minusMonths(3).toString());
    plan.putArray("cycles").add(JSON.createObjectNode().put("interval_value", 1).put("unit", "month").put("task_list_code", "G-AUTO"));
    rpc(planner, "save_plan", plan);
    execute("INSERT INTO qerp_module_internal.eam_requests(tenant_id,request_id,actor_id,request_hash,response,created_at) VALUES ('"
        + tenant + "','" + uuid() + "','" + planner + "','\\x00','{}',now()-interval '200 days')");

    JsonNode settings = rpc(planner, "read_setup", scope()).path("settings");
    assertThat(settings.path("auto_scheduling").asBoolean()).isTrue();
    rpc(planner, "save_settings", request().put("auto_scheduling", false).put("expected_version", settings.path("version").asInt()));
    observe("SELECT count(*) FROM qerp_jobs.eam_scheduling_tick()");
    assertThat(observe("SELECT count(*) FROM eam_work_orders WHERE tenant_id='" + tenant + "' AND plan_id IS NOT NULL")).isEqualTo("0");

    settings = rpc(planner, "read_setup", scope()).path("settings");
    rpc(planner, "save_settings", request().put("auto_scheduling", true).put("expected_version", settings.path("version").asInt()));
    assertThat(observe("SELECT calls FROM qerp_jobs.eam_scheduling_tick() WHERE tenant_id='" + tenant + "'")).isNotEqualTo("0");
    assertThat(observe("SELECT count(*) FROM eam_work_orders WHERE tenant_id='" + tenant + "' AND plan_id IS NOT NULL")).isNotEqualTo("0");
    assertThat(observe("SELECT count(*) FROM qerp_module_internal.eam_requests WHERE tenant_id='" + tenant
        + "' AND created_at<now()-interval '100 days'")).isEqualTo("0");
    // Relancer ne crée aucun doublon.
    assertThat(observe("SELECT calls FROM qerp_jobs.eam_scheduling_tick() WHERE tenant_id='" + tenant + "'")).isEqualTo("0");
  }

  @Test
  @DisplayName("M-19 / M-05 : appels au compteur comptés dans le respect du préventif ; disponibilité sans panne au choix de la société")
  void indicateursPreventifEtDisponibilite() throws Exception {
    releasedTaskList("G-CPT", false);
    JsonNode counter = rpc(planner, "save_measuring_point", request().put("equipment_id", equipment).put("code", "K")
        .put("label", "Km").put("kind", "counter").put("unit", "km").put("annual_estimate", 2000)).path("point");
    rpc(planner, "record_measurement", request().put("point_id", counter.path("id").asString()).put("value", 10));
    rpc(planner, "save_plan", counterPlan("PL-K", counter.path("id").asString(), "G-CPT"));
    assertThat(rpc(planner, "record_measurement", request().put("point_id", counter.path("id").asString()).put("value", 150))
        .path("calls").size()).isEqualTo(1);
    execute("UPDATE eam_plan_calls SET called_at=now()-interval '5 days' WHERE tenant_id='" + tenant + "'");
    // Période explicite : sans elle, les indicateurs lisent le mois en cours, où l'appel n'est pas en début de mois.
    ObjectNode period = JSON.createObjectNode().put("from", LocalDate.now().minusDays(30).toString()).put("to", LocalDate.now().toString());
    JsonNode kpis = rpc(planner, "read_kpis", period);
    assertThat(kpis.path("preventive_due").asInt()).isEqualTo(1);
    assertThat(kpis.path("availability_pct").isNull()).isTrue();

    JsonNode settings = rpc(planner, "read_setup", scope()).path("settings");
    rpc(planner, "save_settings", request().put("availability_includes_failure_free", true).put("expected_version", settings.path("version").asInt()));
    kpis = rpc(planner, "read_kpis", period);
    assertThat(kpis.path("availability_pct").decimalValue()).isEqualByComparingTo("100");
    assertThat(kpis.path("availability_equipment_count").asInt()).isEqualTo(1);
  }

  // ── Tranche C (V402) : intégration Achats, temps réel, rôles ─────────────────────────────────────────────────

  @Test
  @DisplayName("M-08 / M-10 : la demande d'achat porte la section de l'ordre ; « demandé » est net des quantités reçues")
  void demandeAchatSectionEtRecu() throws Exception {
    String axis = uuid(), section = uuid();
    execute("INSERT INTO analytic_axes(id,tenant_id,code,name) VALUES ('" + axis + "','" + tenant + "','EQUIPEMENT','Équipement');"
        + "INSERT INTO analytic_values(id,tenant_id,axis_id,code,name) VALUES ('" + section + "','" + tenant + "','" + axis + "','P1','Pompe P1')");
    JsonNode order = releasedOrder("Révision", 60, null);
    order = rpc(planner, "set_order_analytics", versioned(order).put("analytic_value_id", section)).path("order");
    JsonNode request = rpc(planner, "request_purchase", versioned(order));
    String pr = request.path("requisition").path("id").asString();
    assertThat(observe("SELECT count(*) FROM requisition_line_analytics a JOIN requisition_lines l ON l.id=a.line_id"
        + " WHERE l.requisition_id='" + pr + "' AND a.value_id='" + section + "'")).isEqualTo("1");
    String line = observe("SELECT requisition_line_id FROM eam_order_requisitions WHERE requisition_id='" + pr + "'");
    assertThat(observe("SELECT trim_scale(quantity) FROM eam_order_requisitions WHERE requisition_id='" + pr + "'")).isEqualTo("10");

    // 10 reçus sur la commande issue de la demande : ils sont dans le stock, plus dans « demandé ».
    String po = uuid(), pl = uuid(), gr = uuid();
    execute("SET session_replication_role = replica;"
        // Déclencheurs coupés : le numéro (V370, plus de valeur par défaut) est donné à la main.
        + "INSERT INTO purchase_orders(id,tenant_id,po_number,supplier_id,status,supply_type,created_by) VALUES ('" + po + "','" + tenant + "','BC-AUDIT','" + uuid()
        + "','received','local','" + planner + "');"
        + "INSERT INTO po_lines(id,po_id,item_id,description,quantity,unit_cost,requisition_line_id) VALUES ('" + pl + "','" + po + "','"
        + item + "','Filtre',10,100,'" + line + "');"
        + "INSERT INTO goods_receipts(id,tenant_id,gr_number,po_id,received_by,status,receipt_date) VALUES ('" + gr + "','" + tenant + "','GR-AUDIT','" + po + "','" + planner
        + "','completed',CURRENT_DATE);"
        + "INSERT INTO gr_lines(gr_id,po_line_id,item_id,quantity_received) VALUES ('" + gr + "','" + pl + "','" + item + "',10);"
        + "SET session_replication_role = origin");
    String orderId = order.path("id").asString();
    assertThat(observe("SELECT trim_scale((x->>'requested')::numeric) FROM jsonb_array_elements("
        + "qerp_module_internal.eam_availability('" + tenant + "','" + orderId + "')) x")).isEqualTo("0");
  }

  @Test
  @DisplayName("M-20 : avis, ordres et alertes signalés en temps réel")
  void tempsReel() {
    assertThat(observe("SELECT count(*) FROM pg_trigger WHERE tgname='trg_zz_realtime_notify' AND tgrelid IN"
        + " ('public.eam_notifications'::regclass,'public.eam_work_orders'::regclass,'public.eam_alerts'::regclass)")).isEqualTo("3");
  }

  @Test
  @DisplayName("M-24 : rôles système technicien, planificateur et responsable de maintenance")
  void rolesSysteme() throws Exception {
    assertThat(observe("SELECT string_agg(code,',' ORDER BY code) FROM erp_roles WHERE tenant_id='" + tenant
        + "' AND code LIKE 'maintenance_%'")).isEqualTo("maintenance_manager,maintenance_planner,maintenance_technician");
    String technician = uuid();
    profile(technician, tenant, "Technicien", "maintenance_technician");
    rpc(technician, "notify", request().put("equipment_id", equipment).put("title", "Bruit anormal"));
    JsonNode draft = newOrder("Contrôle");
    assertRefusal("42501", () -> rpc(technician, "release_order", versioned(draft)));
    assertThat(observe("SELECT count(*) FROM erp_system_role_permissions WHERE role_code='maintenance_manager'"
        + " AND permission_code IN ('maintenance.financial_close','maintenance.close','maintenance.release')")).isEqualTo("3");
    assertThat(observe("SELECT count(*) FROM erp_system_role_permissions WHERE role_code LIKE 'maintenance_%'"
        + " AND permission_code='maintenance.settings'")).isEqualTo("0");
  }

  // ── Décisions du gel (V404) ──────────────────────────────────────────────────────────────────────────────

  @Test
  @DisplayName("D-B : la section par défaut de l'équipement est reprise sur les nouveaux ordres, jamais effacée par omission")
  void sectionParDefautEquipement() throws Exception {
    String axis = uuid(), section = uuid();
    execute("INSERT INTO analytic_axes(id,tenant_id,code,name) VALUES ('" + axis + "','" + tenant + "','EQUIPEMENT','Équipement');"
        + "INSERT INTO analytic_values(id,tenant_id,axis_id,code,name) VALUES ('" + section + "','" + tenant + "','" + axis + "','P1','Pompe P1')");
    int version = Integer.parseInt(observe("SELECT version FROM eam_technical_objects WHERE equipment_id='" + equipment + "'"));
    rpc(planner, "save_object", request().put("equipment_id", equipment).put("expected_version", version).put("analytic_value_id", section));
    // Un enregistrement sans la clé (import, ancien écran) garde la section.
    rpc(planner, "save_object", request().put("equipment_id", equipment).put("expected_version", version + 1).put("criticality", "low"));
    assertThat(observe("SELECT analytic_value_id FROM eam_technical_objects WHERE equipment_id='" + equipment + "'")).isEqualTo(section);
    // La fiche relue par l'écran porte la section : le formulaire la renvoie telle quelle au lieu de l'effacer.
    assertThat(rpc(planner, "read_equipment_detail", scope().put("id", equipment)).path("object").path("analytic_value_id").asString())
        .isEqualTo(section);

    assertThat(newOrder("Fuite").path("id").asString()).satisfies(id ->
        assertThat(observe("SELECT analytic_value_id FROM eam_work_orders WHERE id='" + id + "'")).isEqualTo(section));
    String direct = rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", "Graissage"))
        .path("order").path("id").asString();
    assertThat(observe("SELECT analytic_value_id FROM eam_work_orders WHERE id='" + direct + "'")).isEqualTo(section);

    // Section devenue inactive : l'ordre naît sans section (aucun refus, le préventif continue).
    execute("UPDATE analytic_values SET is_active=false WHERE id='" + section + "'");
    String later = newOrder("Bruit").path("id").asString();
    assertThat(observe("SELECT coalesce(analytic_value_id::text,'aucune') FROM eam_work_orders WHERE id='" + later + "'")).isEqualTo("aucune");
  }

  @Test
  @DisplayName("D-D : sans droit maintenance, les tables eam_* sont illisibles ; la réservation de stock reste visible")
  void coutsReservesAuxDroits() throws Exception {
    releasedOrder("Vidange", 3, null);
    String reader = uuid(), technician = uuid();
    // Magasinier : droits Stocks, aucun droit maintenance.
    profile(reader, tenant, "Magasinier", "inventory_manager");
    assertThat(observe("SELECT count(*) FROM erp_system_role_permissions WHERE role_code='inventory_manager'"
        + " AND permission_code LIKE 'maintenance.%'")).isEqualTo("0");
    profile(technician, tenant, "Technicien", "maintenance_technician");
    assertThat(readAs(reader, "SELECT count(*) FROM eam_work_orders")).isEqualTo("0");
    assertThat(readAs(reader, "SELECT count(*) FROM eam_confirmations")).isEqualTo("0");
    assertThat(readAs(reader, "SELECT count(*) FROM eam_work_centers")).isEqualTo("0");
    assertThat(readAs(technician, "SELECT count(*) FROM eam_work_orders")).isEqualTo("1");
    assertThat(readAs(reader, "SELECT trim_scale(sum(remaining)) FROM stock_planning_reservations() WHERE item_id='" + item + "'"))
        .isEqualTo("3");
    // Toute table eam_* (y compris une table future) porte la politique.
    assertThat(observe("SELECT count(*) FROM pg_tables t WHERE t.schemaname='public' AND t.tablename LIKE 'eam\\_%' AND NOT EXISTS ("
        + "SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=t.tablename AND p.policyname='eam_access_read')"))
        .isEqualTo("0");
  }

  @Test
  @DisplayName("D-A : main-d'œuvre comptabilisée au mois des travaux, au taux figé, contre-passée, jamais deux fois")
  void mainOeuvreAuMoisDesTravaux() throws Exception {
    String labour = uuid(), absorption = uuid();
    execute("INSERT INTO gl_accounts(id,tenant_id,code,name,account_type) VALUES ('" + labour + "','" + tenant
        + "','6242','Main-d''œuvre de maintenance','expense'),('" + absorption + "','" + tenant
        + "','7812','Transfert de charges de maintenance','revenue')");
    JsonNode settings = rpc(planner, "read_setup", scope()).path("settings");
    assertThat(settings.path("labour_posting_timing").asString()).isEqualTo("confirmation");
    rpc(planner, "save_settings", request().put("post_labour_cost", true).put("labour_expense_account_id", labour)
        .put("labour_absorption_account_id", absorption).put("expected_version", settings.path("version").asInt()));
    String center = rpc(planner, "save_work_center", request().put("code", "MEC").put("name", "Méca").put("hourly_rate", 5000))
        .path("work_center").path("id").asString();
    JsonNode order = releasedOrder("Fuite", 0, center);
    String orderId = order.path("id").asString();
    String technician = uuid();
    profile(technician, tenant, "Technicien", "maintenance_technician");
    String day = LocalDate.now().minusDays(1).toString();

    // Saisie par le technicien : écriture datée du jour des travaux, au taux du poste.
    order = rpc(technician, "confirm", versioned(order).put("hours", 2).put("work_date", day)).path("order");
    assertThat(labourEntries(orderId)).isEqualTo(day + ":10000.00:1");
    // Le taux est figé : un changement du poste ne revalorise pas le temps saisi.
    execute("UPDATE eam_work_centers SET hourly_rate=9000 WHERE id='" + center + "'");
    String first = observe("SELECT id FROM eam_confirmations WHERE work_order_id='" + orderId + "'");
    order = rpc(technician, "reverse_confirmation", versioned(order).put("confirmation_id", first).put("reason", "Erreur d'ordre")).path("order");
    assertThat(observe("SELECT sum(l.debit)-sum(l.credit) FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id"
        + " WHERE e.source='maintenance_labour' AND l.account_id='" + labour + "' AND e.tenant_id='" + tenant + "'")).isEqualTo("0.00");
    order = rpc(technician, "confirm", versioned(order).put("hours", 1).put("work_date", day).put("final", true)).path("order");

    // Période close : la saisie est refusée, rien n'est décalé en silence.
    String closed = LocalDate.now().minusMonths(2).withDayOfMonth(10).toString();
    execute("INSERT INTO period_locks(tenant_id,period,module,status) VALUES ('" + tenant + "','" + closed.substring(0, 7) + "','GL','closed')");
    JsonNode current = order;
    assertRefusal("QG003", () -> rpc(technician, "confirm", versioned(current).put("hours", 1).put("work_date", closed)));

    // Temps d'un mois clos depuis : la contre-passation reste possible, datée du jour.
    String old = LocalDate.now().minusMonths(3).withDayOfMonth(5).toString();
    order = rpc(technician, "confirm", versioned(order).put("hours", 1).put("work_date", old)).path("order");
    execute("INSERT INTO period_locks(tenant_id,period,module,status) VALUES ('" + tenant + "','" + old.substring(0, 7) + "','GL','closed')");
    String oldTime = observe("SELECT id FROM eam_confirmations WHERE work_order_id='" + orderId + "' AND work_date='" + old + "'");
    order = rpc(technician, "reverse_confirmation", versioned(order).put("confirmation_id", oldTime).put("reason", "Mauvaise date")).path("order");
    assertThat(observe("SELECT e.entry_date FROM eam_confirmations c JOIN journal_entries e ON e.id=c.labour_entry_id"
        + " WHERE c.reversal_of='" + oldTime + "'")).isEqualTo(LocalDate.now().toString());

    // Clôtures : aucune nouvelle écriture, la charge nette est celle du dernier temps (1 h à 9000 : nouveau taux à la saisie).
    order = rpc(planner, "close_technical", versioned(order).put("closing_notes", "Fait").put("equipment_condition", "serviceable")).path("order");
    order = rpc(planner, "financial_close", versioned(order)).path("order");
    assertThat(order.path("labour_entry_id").isNull()).isTrue();
    assertThat(observe("SELECT count(*) FROM journal_entries WHERE source='maintenance_labour' AND tenant_id='" + tenant + "'")).isEqualTo("5");
    assertThat(observe("SELECT sum(l.debit)-sum(l.credit) FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id"
        + " WHERE e.source='maintenance_labour' AND l.account_id='" + labour + "' AND e.tenant_id='" + tenant + "'")).isEqualTo("9000.00");
    assertThat(order.path("financial_costs").path("actual").path("labour").decimalValue()).isEqualByComparingTo("9000");

    // Réglage « à la clôture financière » : comportement antérieur, une seule écriture à la clôture.
    settings = rpc(planner, "read_setup", scope()).path("settings");
    rpc(planner, "save_settings", request().put("labour_posting_timing", "financial_close").put("expected_version", settings.path("version").asInt()));
    JsonNode late = releasedOrder("Bruit", 0, center);
    late = rpc(technician, "confirm", versioned(late).put("hours", 1).put("final", true)).path("order");
    assertThat(labourEntries(late.path("id").asString())).isEqualTo("-:0:0");
    late = rpc(planner, "close_technical", versioned(late).put("closing_notes", "Fait").put("equipment_condition", "serviceable")).path("order");
    late = rpc(planner, "financial_close", versioned(late)).path("order");
    assertThat(late.path("labour_entry_id").isNull()).isFalse();
  }

  // ── V435 : clôture par opération (EAM-REMEDIATION-001, R04) ───────────────────────────────────────────────

  @Test
  @DisplayName("R04 : la clôture attend la confirmation finale de chaque opération, ajout et contre-passation compris")
  void clotureParOperation() throws Exception {
    JsonNode order = newOrder("Révision");
    ObjectNode prep = versioned(order).put("title", "Révision").put("priority", "high");
    prep.putArray("operations")
        .add(JSON.createObjectNode().put("description", "Démonter").put("planned_hours", 2).put("instructions", "Consigner d'abord"))
        .add(JSON.createObjectNode().put("description", "Remonter").put("planned_hours", 3));
    order = rpc(approver, "release_order", versioned(rpc(planner, "save_order", prep).path("order"))).path("order");
    String orderId = order.path("id").asString();
    ObjectNode added = versioned(order).put("reason", "Fuite découverte");
    added.putArray("operations").add(JSON.createObjectNode().put("description", "Étancher").put("planned_hours", 1).put("instructions", "Joint neuf"));
    order = rpc(planner, "add_order_lines", added).path("order");
    assertThat(order.path("operations").path(2).path("instructions").asString()).isEqualTo("Joint neuf");
    String first = order.path("operations").path(0).path("id").asString();
    String second = order.path("operations").path(1).path("id").asString();
    String third = order.path("operations").path(2).path("id").asString();
    // Un contrôle sur la deuxième opération seulement.
    execute("INSERT INTO eam_work_order_checks(tenant_id,operation_id,seq,label,kind) VALUES ('" + tenant + "','" + second + "',10,'Serrage','pass_fail')");

    // La finale de la première opération ne dépend pas du contrôle de la deuxième, et ne suffit pas à clôturer.
    order = rpc(planner, "confirm", versioned(order).put("operation_id", first).put("hours", 2).put("final", true)).path("order");
    assertCloseRefused(order, "2, 3");
    JsonNode afterFirst = order;
    assertRefusal("QG050", () -> rpc(planner, "confirm", versioned(afterFirst).put("operation_id", first).put("hours", 1).put("final", true)));
    assertRefusal("QG050", () -> rpc(planner, "confirm", versioned(afterFirst).put("operation_id", second).put("hours", 1).put("final", true)));
    // Un temps oublié reste saisissable sur une opération terminée.
    order = rpc(planner, "confirm", versioned(order).put("operation_id", first).put("hours", 0.5)).path("order");

    ObjectNode checks = versioned(order);
    checks.putArray("results").add(JSON.createObjectNode().put("result", "pass")
        .put("check_id", observe("SELECT id FROM eam_work_order_checks WHERE operation_id='" + second + "'")));
    order = rpc(planner, "record_checks", checks).path("order");
    order = rpc(planner, "confirm", versioned(order).put("operation_id", second).put("hours", 3).put("final", true)).path("order");
    assertCloseRefused(order, "3");

    // Sans temps supplémentaire : zéro heure seulement si l'opération se termine, avec sa raison.
    JsonNode beforeThird = order;
    assertRefusal("QG050", () -> rpc(planner, "confirm", versioned(beforeThird).put("operation_id", third).put("hours", 0)));
    assertRefusal("QG050", () -> rpc(planner, "confirm", versioned(beforeThird).put("operation_id", third).put("hours", 0).put("final", true)));
    order = rpc(planner, "confirm", versioned(order).put("operation_id", third).put("hours", 0).put("final", true).put("notes", "Fait avec la dépose"))
        .path("order");

    // Une finale contre-passée rouvre son opération ; la contre-passation d'un temps nul passe aussi.
    String zero = observe("SELECT id FROM eam_confirmations WHERE operation_id='" + third + "'");
    order = rpc(planner, "reverse_confirmation", versioned(order).put("confirmation_id", zero).put("reason", "Fuite revenue")).path("order");
    assertCloseRefused(order, "3");
    order = rpc(planner, "confirm", versioned(order).put("operation_id", third).put("hours", 1).put("final", true)).path("order");
    order = rpc(planner, "close_technical", versioned(order).put("closing_notes", "Fait").put("equipment_condition", "serviceable")).path("order");
    assertThat(order.path("status").asString()).isEqualTo("technically_closed");
    assertThat(observe("SELECT sum(hours) FROM eam_confirmations WHERE work_order_id='" + orderId + "'")).isEqualTo("6.50");
  }

  private void assertCloseRefused(JsonNode order, String remaining) {
    assertThatThrownBy(() -> rpc(planner, "close_technical", versioned(order).put("closing_notes", "Fait").put("equipment_condition", "serviceable")))
        .isInstanceOfSatisfying(SQLException.class, error -> assertThat(error.getSQLState()).isEqualTo("QG050"))
        .hasMessageContaining("opérations restantes : " + remaining);
  }

  /** Date, total débité au compte de charge et nombre d'écritures de main-d'œuvre rattachées aux temps d'un ordre. */
  private String labourEntries(String orderId) {
    return observe("SELECT coalesce(max(e.entry_date)::text,'-')||':'||coalesce(sum(l.debit),0)||':'||count(DISTINCT e.id)"
        + " FROM eam_confirmations c JOIN journal_entries e ON e.id=c.labour_entry_id"
        + " JOIN journal_lines l ON l.entry_id=e.id AND l.debit>0 WHERE c.work_order_id='" + orderId + "'");
  }

  // ── Tranche D (V403) : listes bornées et filtrées ──────────────────────────────────────────────────────────

  @Test
  @DisplayName("M-12 : listes d'ordres et d'avis filtrées et bornées, avec le total")
  void listesBornees() throws Exception {
    newOrder("Graissage");
    newOrder("Vidange");
    releasedOrder("Alignement", 1, null);
    JsonNode all = rpc(planner, "read_orders", JSON.createObjectNode());
    assertThat(all.path("total").asInt()).isEqualTo(3);
    assertThat(all.path("orders").size()).isEqualTo(3);
    assertThat(all.path("orders").get(0).has("parts_value")).isTrue();
    JsonNode page = rpc(planner, "read_orders", JSON.createObjectNode().put("limit", 2));
    assertThat(page.path("orders").size()).isEqualTo(2);
    assertThat(page.path("total").asInt()).isEqualTo(3);
    ObjectNode drafts = JSON.createObjectNode();
    drafts.putArray("status").add("draft");
    assertThat(rpc(planner, "read_orders", drafts).path("total").asInt()).isEqualTo(2);
    assertThat(rpc(planner, "read_orders", JSON.createObjectNode().put("search", "vidan")).path("total").asInt()).isEqualTo(1);
    assertRefusal("22023", () -> rpc(planner, "read_orders", JSON.createObjectNode().put("limit", 5000)));
    assertRefusal("22023", () -> rpc(planner, "read_orders", JSON.createObjectNode().put("status", "inconnu")));

    rpc(planner, "notify", request().put("equipment_id", equipment).put("title", "Fuite d'huile"));
    rpc(planner, "notify", request().put("equipment_id", equipment).put("title", "Bruit"));
    JsonNode notes = rpc(planner, "read_notifications", JSON.createObjectNode().put("search", "huile"));
    assertThat(notes.path("total").asInt()).isEqualTo(1);
    assertThat(notes.path("notifications").get(0).path("title").asString()).isEqualTo("Fuite d'huile");
  }

  private void releasedTaskList(String code, boolean withParts) throws Exception {
    ObjectNode list = request().put("code", code).put("name", code).put("kind", "generic");
    list.putArray("operations").add(JSON.createObjectNode().put("description", "Contrôler").put("planned_hours", 1));
    if (withParts) list.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("quantity", 1));
    JsonNode tl = rpc(planner, "save_task_list", list).path("task_list");
    rpc(planner, "release_task_list", versioned(tl));
  }

  private ObjectNode counterPlan(String code, String point, String taskList) {
    ObjectNode plan = request().put("code", code).put("name", code).put("equipment_id", equipment).put("kind", "counter")
        .put("point_id", point).put("start_counter", 0);
    plan.putArray("cycles").add(JSON.createObjectNode().put("interval_value", 100).put("unit", "counter").put("task_list_code", taskList));
    return plan;
  }

  // ── Aides ───────────────────────────────────────────────────────────────────────────────────────────────────

  /** Ordre libéré : une opération (poste facultatif) et, si quantity > 0, le filtre au magasin. */
  private JsonNode releasedOrder(String title, int quantity, String center) throws Exception {
    JsonNode order = newOrder(title);
    ObjectNode prep = versioned(order).put("title", title).put("priority", "high");
    ObjectNode op = JSON.createObjectNode().put("description", "Intervenir").put("planned_hours", 1);
    if (center != null) op.put("work_center_id", center);
    prep.putArray("operations").add(op);
    if (quantity > 0) {
      prep.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", warehouse).put("planned_quantity", quantity));
    }
    order = rpc(planner, "save_order", prep).path("order");
    return rpc(approver, "release_order", versioned(order)).path("order");
  }

  private JsonNode newOrder(String title) throws Exception {
    JsonNode notification = rpc(planner, "notify", request().put("equipment_id", equipment).put("title", title)).path("notification");
    return rpc(planner, "create_order", request().put("notification_id", notification.path("id").asString())
        .put("expected_version", notification.path("version").asInt())).path("order");
  }

  private String equipment(String actor, String company, String name) throws Exception {
    try (Connection c = connection(actor); var s = c.prepareStatement("SELECT public.inventory_equipment('save',?::jsonb)::text")) {
      s.setString(1, JSON.createObjectNode().put("expected_tenant_id", company).put("request_id", uuid())
          .put("name", name).put("origin", "administrative").toString());
      try (var r = s.executeQuery()) {
        r.next();
        String id = JSON.readTree(r.getString(1)).path("equipment").path("id").asString();
        c.commit();
        return id;
      }
    }
  }

  private ObjectNode scope() { return JSON.createObjectNode().put("expected_tenant_id", tenant); }
  private ObjectNode request() { return scope().put("request_id", uuid()); }
  private ObjectNode versioned(JsonNode row) {
    return request().put("id", row.path("id").asString()).put("expected_version", row.path("version").asInt());
  }

  private JsonNode rpc(String uid, String action, ObjectNode data) throws Exception {
    try (Connection c = connection(uid); var s = c.prepareStatement("SELECT public.maintenance(?,?::jsonb)::text")) {
      s.setString(1, action);
      s.setString(2, data.toString());
      try (var r = s.executeQuery()) {
        assertThat(r.next()).isTrue();
        JsonNode response = JSON.readTree(r.getString(1));
        c.commit();
        return response;
      }
    }
  }

  private static String readAs(String user, String sql) throws SQLException {
    try (Connection c = connection(user); var s = c.createStatement(); var r = s.executeQuery(sql)) {
      r.next();
      String value = r.getString(1);
      c.rollback();
      return value;
    }
  }

  private static Connection connection(String user) throws SQLException {
    Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD);
    c.setAutoCommit(false);
    try (var s = c.prepareStatement("SELECT set_config('request.jwt.claims',?,true)")) {
      s.setString(1, JSON.createObjectNode().put("sub", user).put("role", "authenticated").toString());
      s.execute();
      return c;
    } catch (SQLException e) {
      c.close();
      throw e;
    }
  }

  private static void assertRefusal(String state, org.assertj.core.api.ThrowableAssert.ThrowingCallable action) {
    assertThatThrownBy(action).isInstanceOfSatisfying(SQLException.class, error -> assertThat(error.getSQLState()).isEqualTo(state));
  }

  private static void profile(String actor, String company, String name, String role) {
    execute("INSERT INTO auth.users(id) VALUES ('" + actor + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + actor + "','" + company + "','" + name + "')");
    PostgresFixture.grantRoles(DB, actor, role, company);
  }

  private static void company(String id) {
    execute("INSERT INTO tenants(id,name) VALUES ('" + id + "','Maintenance audit " + id.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, id);
  }

  private static void execute(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String observe(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static String uuid() { return UUID.randomUUID().toString(); }
}
