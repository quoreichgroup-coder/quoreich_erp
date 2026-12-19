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
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * V231–V269 — périmètre EAM P0 : objets et cycle de vie, gammes, préventif et conditionnel, planification, arrêts,
 * approvisionnement, coûts, clôture financière, fiabilité et indicateurs.
 */
class MaintenanceEamCompletIT {
  private static final String DB = "qerp_it_maintenance_eam";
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
        + " VALUES ('" + tenant + "','" + item + "','" + warehouse + "','adjustment',5,100,CURRENT_DATE-1,'" + planner + "')");
  }

  @Test
  @DisplayName("objets : classe et caractéristiques, montage sans chevauchement, mise en service, déclassement, import, QR")
  void objetsEtCycleDeVie() throws Exception {
    JsonNode power = rpc(planner, "save_characteristic", request().put("code", "PUISS").put("label", "Puissance")
        .put("data_type", "number").put("unit", "kW")).path("characteristic");
    ObjectNode cls = request().put("code", "POMPE").put("name", "Pompes");
    cls.putArray("characteristics").add(JSON.createObjectNode().put("characteristic_id", power.path("id").asString())
        .put("required", true).put("default_value", "7,5"));
    JsonNode pumpClass = rpc(planner, "save_class", cls).path("class");

    JsonNode detail = rpc(planner, "read_equipment_detail", JSON.createObjectNode().put("id", equipment));
    ObjectNode classify = request().put("equipment_id", equipment).put("expected_version", detail.path("object").path("version").asInt())
        .put("class_id", pumpClass.path("id").asString());
    rpc(planner, "save_object", classify);
    detail = rpc(planner, "read_equipment_detail", JSON.createObjectNode().put("id", equipment));
    assertThat(detail.path("characteristics").get(0).path("value").decimalValue()).isEqualByComparingTo("7.5");

    // Une valeur requise ne peut pas être vidée.
    ObjectNode empty = request().put("equipment_id", equipment).put("expected_version", detail.path("object").path("version").asInt());
    empty.putObject("characteristics").putNull("PUISS");
    assertRefusal("QG050", () -> rpc(planner, "save_object", empty));

    JsonNode location = rpc(planner, "save_location", request().put("code", "ATL").put("name", "Atelier")).path("location");
    detail = rpc(planner, "read_equipment_detail", JSON.createObjectNode().put("id", equipment));
    JsonNode installed = rpc(planner, "install", request().put("equipment_id", equipment)
        .put("expected_version", detail.path("object").path("version").asInt()).put("functional_location_id", location.path("id").asString()));
    assertThat(installed.path("installations").size()).isEqualTo(1);
    detail = rpc(planner, "read_equipment_detail", JSON.createObjectNode().put("id", equipment));
    int version = detail.path("object").path("version").asInt();
    assertRefusal("QG050", () -> rpc(planner, "install", request().put("equipment_id", equipment).put("expected_version", version)
        .put("functional_location_id", location.path("id").asString())));

    // Déclassement refusé tant qu'il est monté, puis accepté après démontage.
    assertRefusal("QG050", () -> rpc(planner, "decommission", request().put("equipment_id", equipment).put("expected_version", version)
        .put("reason", "Fin de vie")));
    rpc(planner, "dismantle", request().put("equipment_id", equipment).put("expected_version", version).put("reason", "Révision en atelier"));
    detail = rpc(planner, "read_equipment_detail", JSON.createObjectNode().put("id", equipment));
    rpc(planner, "decommission", request().put("equipment_id", equipment)
        .put("expected_version", detail.path("object").path("version").asInt()).put("reason", "Fin de vie"));
    assertThat(observe("SELECT technical_status FROM eam_technical_objects WHERE equipment_id='" + equipment + "'")).isEqualTo("decommissioned");
    assertRefusal("QG050", () -> rpc(planner, "notify", request().put("equipment_id", equipment).put("title", "Sur un déclassé")));

    // Import tout ou rien : une ligne en erreur et rien n'est écrit.
    ObjectNode bad = request();
    bad.putArray("locations").add(JSON.createObjectNode().put("code", "ZONE1").put("name", "Zone 1"))
        .add(JSON.createObjectNode().put("code", "ZONE2").put("name", "Zone 2").put("parent_code", "INCONNUE"));
    assertRefusal("QG050", () -> rpc(planner, "import_master_data", bad));
    assertThat(observe("SELECT count(*) FROM eam_functional_locations WHERE tenant_id='" + tenant + "' AND code='ZONE1'")).isEqualTo("0");

    // Lecture par code (étiquette QR) : même fiche que par identifiant.
    String code = observe("SELECT code FROM inventory_equipment WHERE id='" + equipment + "'");
    assertThat(rpc(planner, "read_equipment_detail", JSON.createObjectNode().put("code", code)).path("equipment").path("id").asString())
        .isEqualTo(equipment);
  }

  @Test
  @DisplayName("gammes : versions libérées, nouvelle révision, application à l'ordre avec contrôles et pièces")
  void gammesEtChecklist() throws Exception {
    JsonNode center = rpc(planner, "save_work_center", request().put("code", "MECA").put("name", "Mécanique").put("hourly_rate", 5000))
        .path("work_center");
    JsonNode list = rpc(planner, "save_task_list", taskList("G-VID", center.path("id").asString())).path("task_list");
    assertThat(list.path("status").asString()).isEqualTo("draft");
    JsonNode released = rpc(planner, "release_task_list", versioned(list)).path("task_list");
    JsonNode revision = rpc(planner, "new_task_list_revision", versioned(released)).path("task_list");
    assertThat(revision.path("revision").asInt()).isEqualTo(2);
    assertThat(revision.path("status").asString()).isEqualTo("draft");

    JsonNode order = newOrder("Vidange");
    // Une version brouillon ne s'applique pas.
    assertRefusal("QG050", () -> rpc(planner, "apply_task_list", versioned(order).put("task_list_id", revision.path("id").asString())
        .put("warehouse_id", warehouse)));
    JsonNode applied = rpc(planner, "apply_task_list", versioned(order).put("task_list_id", released.path("id").asString())
        .put("warehouse_id", warehouse)).path("order");
    assertThat(applied.path("operations").get(0).path("checks").size()).isEqualTo(1);
    assertThat(applied.path("materials").size()).isEqualTo(1);
  }

  @Test
  @DisplayName("préventif et conditionnel : compteur, appel unique, alerte qualifiable, checklist exigée, simulation")
  void preventifEtConditionnel() throws Exception {
    JsonNode counter = rpc(planner, "save_measuring_point", request().put("equipment_id", equipment).put("code", "H")
        .put("label", "Heures moteur").put("kind", "counter").put("unit", "h").put("annual_estimate", 2000)).path("point");
    JsonNode temperature = rpc(planner, "save_measuring_point", request().put("equipment_id", equipment).put("code", "T")
        .put("label", "Température").put("kind", "measurement").put("unit", "°C").put("upper_limit", 80)).path("point");
    rpc(planner, "record_measurement", request().put("point_id", counter.path("id").asString()).put("value", 100));
    ObjectNode plan = request().put("code", "PL-H").put("name", "Vidange 250 h").put("equipment_id", equipment).put("kind", "counter")
        .put("point_id", counter.path("id").asString()).put("start_counter", 0);
    plan.putArray("cycles").add(JSON.createObjectNode().put("interval_value", 250).put("unit", "counter"));
    rpc(planner, "save_plan", plan);

    // Un compteur ne recule pas, sauf changement de compteur déclaré.
    assertRefusal("QG050", () -> rpc(planner, "record_measurement", request().put("point_id", counter.path("id").asString()).put("value", 50)));
    JsonNode reached = rpc(planner, "record_measurement", request().put("point_id", counter.path("id").asString()).put("value", 260));
    assertThat(reached.path("calls").size()).isEqualTo(1);
    JsonNode again = rpc(planner, "record_measurement", request().put("point_id", counter.path("id").asString()).put("value", 270));
    assertThat(again.path("calls").size()).isZero();
    assertThat(observe("SELECT count(*) FROM eam_work_orders WHERE tenant_id='" + tenant + "' AND order_type='preventive'")).isEqualTo("1");
    JsonNode replaced = rpc(planner, "record_measurement", request().put("point_id", counter.path("id").asString()).put("value", 5)
        .put("counter_replaced", true)).path("measurement");
    assertThat(replaced.path("total_value").decimalValue()).isEqualByComparingTo("275");

    // Seuil : une alerte à qualifier, jamais une panne d'office ; conversion en avis.
    JsonNode alert = rpc(planner, "record_measurement", request().put("point_id", temperature.path("id").asString()).put("value", 95))
        .path("alert");
    assertThat(alert.path("status").asString()).isEqualTo("open");
    assertThat(observe("SELECT count(*) FROM eam_notifications WHERE tenant_id='" + tenant + "'")).isEqualTo("0");
    JsonNode converted = rpc(planner, "handle_alert", versioned(alert).put("decision", "convert").put("comment", "Contrôler le roulement"));
    assertThat(converted.path("notification").path("number").asString()).startsWith("AVM-");
    assertRefusal("QG050", () -> rpc(planner, "cancel_measurement", request().put("id", alert.path("measurement_id").asString())
        .put("reason", "Erreur")));

    // Plan calendaire démarré dans le passé : seule la dernière échéance dépassée est rattrapée ; relancer ne crée rien.
    ObjectNode calendar = request().put("code", "PL-M").put("name", "Inspection").put("equipment_id", equipment).put("kind", "time")
        .put("start_date", LocalDate.now().minusMonths(6).toString());
    calendar.putArray("cycles").add(JSON.createObjectNode().put("interval_value", 1).put("unit", "month"));
    rpc(planner, "save_plan", calendar);
    JsonNode first = rpc(planner, "run_scheduling", request());
    assertThat(first.path("calls").size()).isBetween(1, 2);
    assertThat(rpc(planner, "run_scheduling", request()).path("calls").size()).isZero();
    assertThat(rpc(planner, "read_simulation", JSON.createObjectNode().put("days", 120)).path("dues").size()).isGreaterThan(0);

    // Un plan actif empêche le déclassement.
    JsonNode detail = rpc(planner, "read_equipment_detail", JSON.createObjectNode().put("id", equipment));
    assertRefusal("QG050", () -> rpc(planner, "decommission", request().put("equipment_id", equipment)
        .put("expected_version", detail.path("object").path("version").asInt()).put("reason", "Fin de vie")));
  }

  @Test
  @DisplayName("planification : capacité, conflits, report motivé, arrêt, référence figée, demande d'achat sans doublon")
  void planificationEtApprovisionnement() throws Exception {
    JsonNode cal = rpc(planner, "save_calendar", request().put("code", "STD").put("name", "Standard")).path("calendar");
    JsonNode center = rpc(planner, "save_work_center", request().put("code", "ELEC").put("name", "Électricité").put("hours_per_day", 8)
        .put("calendar_id", cal.path("id").asString())).path("work_center");
    JsonNode reason = rpc(planner, "save_reference", request().put("kind", "postponement_reason").put("code", "PIECE")
        .put("label", "Pièce manquante").put("comment_required", true)).path("reference");
    LocalDate monday = LocalDate.now().plusWeeks(2).with(java.time.DayOfWeek.MONDAY);

    JsonNode order = newOrder("Rebobinage");
    ObjectNode prep = versioned(order).put("title", "Rebobinage").put("priority", "high");
    prep.putArray("operations").add(JSON.createObjectNode().put("description", "Rebobiner").put("planned_hours", 10));
    prep.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", warehouse).put("planned_quantity", 8));
    order = rpc(planner, "save_order", prep).path("order");
    ObjectNode schedule = versioned(order).put("planned_start", monday.toString()).put("planned_end", monday.plusDays(1).toString());
    schedule.putArray("operations").add(JSON.createObjectNode().put("id", order.path("operations").get(0).path("id").asString())
        .put("work_center_id", center.path("id").asString()).put("scheduled_on", monday.toString()));
    order = rpc(planner, "schedule_order", schedule).path("order");

    JsonNode planning = rpc(planner, "read_planning", JSON.createObjectNode().put("from", monday.toString())
        .put("to", monday.plusDays(6).toString()));
    assertThat(planning.path("conflicts").toString()).contains("\"overload\"").contains("\"material_shortage\"");

    JsonNode current = order;
    assertRefusal("QG050", () -> rpc(planner, "schedule_order", versioned(current).put("planned_start", monday.plusDays(7).toString())));
    assertRefusal("QG050", () -> rpc(planner, "schedule_order", versioned(current).put("planned_start", monday.plusDays(7).toString())
        .put("reason_id", reason.path("id").asString())));
    order = rpc(planner, "schedule_order", versioned(current).put("planned_start", monday.plusDays(7).toString())
        .put("reason_id", reason.path("id").asString()).put("comment", "Fil de cuivre attendu")).path("order");
    assertThat(order.path("planned_end").asString()).isEqualTo(monday.plusDays(8).toString());
    assertThat(order.path("extra").path("reschedules").size()).isEqualTo(2);

    // Référence figée : aucune écriture directe possible.
    rpc(planner, "create_baseline", request().put("name", "S+3").put("period_from", monday.toString())
        .put("period_to", monday.plusDays(30).toString()));
    assertRefusal("42501", () -> asUser(planner, "UPDATE eam_baseline_items SET planned_start=CURRENT_DATE"));

    // Arrêt : l'ordre doit tenir dans la fenêtre.
    JsonNode shutdown = rpc(planner, "save_shutdown", request().put("code", "ARR-1").put("name", "Arrêt annuel")
        .put("start_date", monday.plusDays(7).toString()).put("end_date", monday.plusDays(10).toString())).path("shutdown");
    ArrayNode orders = JSON.createArrayNode().add(JSON.createObjectNode().put("id", order.path("id").asString())
        .put("expected_version", order.path("version").asInt()));
    ObjectNode group = request().put("shutdown_id", shutdown.path("id").asString());
    group.set("orders", orders);
    assertThat(rpc(planner, "group_shutdown", group).path("grouped").asInt()).isEqualTo(1);

    // Réservation visible du Stock une fois l'ordre libéré ; demande d'achat du manque, sans doublon.
    order = rpc(planner, "read_order", JSON.createObjectNode().put("id", order.path("id").asString())).path("order");
    order = rpc(approver, "release_order", versioned(order)).path("order");
    assertThat(observe("SELECT trim_scale(remaining) FROM stock_planning_reservations() WHERE item_id='" + item + "'")).isEqualTo("8");
    JsonNode request = rpc(planner, "request_purchase", versioned(order));
    assertThat(request.path("requisition").path("status").asString()).isEqualTo("draft");
    assertThat(observe("SELECT trim_scale(sum(quantity)) FROM eam_order_requisitions WHERE work_order_id='" + order.path("id").asString() + "'"))
        .isEqualTo("3");
    JsonNode after = request.path("order");
    assertRefusal("QG050", () -> rpc(planner, "request_purchase", versioned(after)));
  }

  @Test
  @DisplayName("coûts, clôture financière distincte, qualification de panne, MTTR, Pareto, indicateurs « non disponibles »")
  void coutsFiabiliteIndicateurs() throws Exception {
    JsonNode empty = rpc(planner, "read_kpis", JSON.createObjectNode());
    assertThat(empty.path("mttr_hours").isNull()).isTrue();
    assertThat(empty.path("availability_pct").isNull()).isTrue();
    assertThat(empty.path("preventive_compliance_pct").isNull()).isTrue();

    JsonNode center = rpc(planner, "save_work_center", request().put("code", "MEC").put("name", "Méca").put("hourly_rate", 5000))
        .path("work_center");
    JsonNode damage = rpc(planner, "save_reference", request().put("kind", "damage").put("code", "FUITE").put("label", "Fuite"))
        .path("reference");
    JsonNode notification = rpc(planner, "notify", request().put("equipment_id", equipment).put("title", "Panne")).path("notification");
    notification = rpc(planner, "qualify_failure", versioned(notification).put("damage_id", damage.path("id").asString())
        .put("breakdown", true).put("breakdown_start", java.time.OffsetDateTime.now().minusHours(10).toString())
        .put("breakdown_end", java.time.OffsetDateTime.now().minusHours(4).toString())).path("notification");
    JsonNode order = rpc(planner, "create_order", request().put("notification_id", notification.path("id").asString())
        .put("expected_version", notification.path("version").asInt())).path("order");
    ObjectNode prep = versioned(order).put("title", "Panne").put("priority", "high");
    prep.putArray("operations").add(JSON.createObjectNode().put("description", "Réparer").put("planned_hours", 3)
        .put("work_center_id", center.path("id").asString()));
    order = rpc(planner, "save_order", prep).path("order");
    order = rpc(approver, "release_order", versioned(order)).path("order");
    order = rpc(planner, "confirm", versioned(order).put("operation_id", order.path("operations").get(0).path("id").asString())
        .put("hours", 4).put("final", true)).path("order");
    JsonNode technical = order;
    // La clôture financière suit la clôture technique, jamais l'inverse.
    assertRefusal("QG050", () -> rpc(planner, "financial_close", versioned(technical)));
    order = rpc(planner, "close_technical", versioned(order).put("closing_notes", "Joint remplacé").put("equipment_condition", "serviceable"))
        .path("order");
    assertThat(order.path("extra").path("costs").path("variance").decimalValue()).isEqualByComparingTo("5000");
    order = rpc(planner, "financial_close", versioned(order)).path("order");
    assertThat(order.path("financial_costs").path("actual_total").decimalValue()).isEqualByComparingTo("20000");
    assertThat(order.path("labour_entry_id").isNull()).isTrue(); // comptabilisation désactivée par défaut
    JsonNode closed = order;
    assertRefusal("QG050", () -> rpc(planner, "set_order_analytics", versioned(closed)));

    JsonNode kpis = rpc(planner, "read_kpis", JSON.createObjectNode());
    assertThat(kpis.path("mttr_hours").decimalValue()).isEqualByComparingTo("6");
    assertThat(kpis.path("failures").asInt()).isEqualTo(1);
    JsonNode pareto = rpc(planner, "read_reliability", JSON.createObjectNode()).path("pareto").path("damage");
    assertThat(pareto.get(0).path("code").asString()).isEqualTo("FUITE");
  }

  @Test
  @DisplayName("V350 : pièces consommées au compte choisi dans le paramétrage, avec la section analytique de l'ordre")
  void piecesConsommeesCompteEtAnalytique() throws Exception {
    String axis = uuid(), section = uuid(), upkeep = uuid();
    execute("INSERT INTO analytic_axes(id,tenant_id,code,name) VALUES ('" + axis + "','" + tenant + "','EQUIPEMENT','Équipement');"
        + "INSERT INTO analytic_values(id,tenant_id,axis_id,code,name) VALUES ('" + section + "','" + tenant + "','" + axis
        + "','P1','Pompe P1');"
        + "INSERT INTO gl_accounts(id,tenant_id,code,name,account_type) VALUES ('" + upkeep + "','" + tenant
        + "','6241','Entretien et réparations','expense')");
    JsonNode notification = rpc(planner, "notify", request().put("equipment_id", equipment).put("title", "Fuite")).path("notification");
    JsonNode order = rpc(planner, "create_order", request().put("notification_id", notification.path("id").asString())
        .put("expected_version", notification.path("version").asInt())).path("order");
    ObjectNode prep = versioned(order).put("title", "Fuite").put("priority", "high");
    prep.putArray("operations").add(JSON.createObjectNode().put("description", "Remplacer").put("planned_hours", 1));
    prep.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", warehouse).put("planned_quantity", 3));
    order = rpc(planner, "save_order", prep).path("order");
    order = rpc(approver, "release_order", versioned(order)).path("order");
    order = rpc(planner, "set_order_analytics", versioned(order).put("analytic_value_id", section)).path("order");
    String material = order.path("materials").get(0).path("id").asString();

    // Sans compte choisi : variation de stock, comme avant V350, mais la charge porte la section de l'ordre.
    ObjectNode first = versioned(order);
    first.putArray("lines").add(JSON.createObjectNode().put("material_id", material).put("quantity", 1));
    order = rpc(planner, "issue_parts", first).path("order");
    assertThat(chargeLine(order, "maintenance_issue", 1)).isEqualTo("6031:100.00:0.00:" + section);

    // Compte choisi dans le paramétrage de la maintenance : la sortie et le retour l'utilisent.
    JsonNode settings = rpc(planner, "read_setup", scope()).path("settings");
    assertThat(settings.path("parts_consumption_account_id").isNull()).isTrue();
    settings = rpc(planner, "save_settings", request().put("parts_consumption_account_id", upkeep)
        .put("expected_version", settings.path("version").asInt())).path("settings");
    assertThat(settings.path("parts_consumption_account_id").asString()).isEqualTo(upkeep);
    ObjectNode second = versioned(order);
    second.putArray("lines").add(JSON.createObjectNode().put("material_id", material).put("quantity", 2));
    order = rpc(planner, "issue_parts", second).path("order");
    assertThat(chargeLine(order, "maintenance_issue", 2)).isEqualTo("6241:200.00:0.00:" + section);
    ObjectNode back = versioned(order);
    back.putArray("lines").add(JSON.createObjectNode().put("material_id", material).put("quantity", 1));
    order = rpc(planner, "return_parts", back).path("order");
    assertThat(chargeLine(order, "maintenance_return", 1)).isEqualTo("6241:0.00:100.00:" + section);

    // Un compte de regroupement ou inactif est refusé ; le droit Paramètres est exigé.
    String header = uuid();
    execute("INSERT INTO gl_accounts(id,tenant_id,code,name,account_type,is_header) VALUES ('" + header + "','" + tenant
        + "','624','Entretien','expense',true)");
    JsonNode current = settings;
    assertRefusal("QG050", () -> rpc(planner, "save_settings", request().put("parts_consumption_account_id", header)
        .put("expected_version", current.path("version").asInt())));
  }

  @Test
  @DisplayName("V351 : un compte de maintenance remplacé dans le plan est suivi par le paramétrage")
  void compteRemplaceSuiviParLeParametrage() throws Exception {
    String labour = uuid(), absorption = uuid(), parts = uuid();
    execute("INSERT INTO gl_accounts(id,tenant_id,code,name,account_type) VALUES ('" + labour + "','" + tenant
        + "','6242','Main-d''œuvre de maintenance','expense'),('" + absorption + "','" + tenant
        + "','7812','Transfert de charges de maintenance','revenue'),('" + parts + "','" + tenant
        + "','6243','Pièces de maintenance','expense')");
    JsonNode settings = rpc(planner, "read_setup", scope()).path("settings");
    settings = rpc(planner, "save_settings", request().put("post_labour_cost", true).put("labour_expense_account_id", labour)
        .put("labour_absorption_account_id", absorption).put("parts_consumption_account_id", parts)
        .put("expected_version", settings.path("version").asInt())).path("settings");
    int version = settings.path("version").asInt();

    String newLabour = replaceAccount(labour, "6244", "Main-d''œuvre d''entretien");
    String newParts = replaceAccount(parts, "6245", "Pièces d''entretien");

    settings = rpc(planner, "read_setup", scope()).path("settings");
    assertThat(settings.path("labour_expense_account_id").asString()).isEqualTo(newLabour);
    assertThat(settings.path("parts_consumption_account_id").asString()).isEqualTo(newParts);
    assertThat(settings.path("labour_absorption_account_id").asString()).isEqualTo(absorption);
    assertThat(settings.path("version").asInt()).isEqualTo(version + 2);
    assertThat(observe("SELECT count(*) FROM eam_events WHERE tenant_id='" + tenant + "' AND action='account_replaced'"))
        .isEqualTo("2");
  }

  private String replaceAccount(String account, String code, String name) throws Exception {
    try (Connection c = connection(planner);
         var s = c.prepareStatement("SELECT replace_gl_account(?::uuid, ?, ?, 'expense')::text")) {
      s.setString(1, account);
      s.setString(2, code);
      s.setString(3, name.replace("''", "'"));
      try (var r = s.executeQuery()) {
        assertThat(r.next()).isTrue();
        String id = r.getString(1);
        c.commit();
        return id;
      }
    }
  }

  /** Compte, débit, crédit et section de la ligne de charge (hors stock) du dernier mouvement de ce type et de cette quantité. */
  private String chargeLine(JsonNode order, String type, int quantity) {
    return observe("SELECT a.code||':'||l.debit||':'||l.credit||':'||coalesce(la.value_id::text,'-') FROM stock_movements m"
        + " JOIN journal_lines l ON l.entry_id=m.journal_entry_id JOIN gl_accounts a ON a.id=l.account_id"
        + " LEFT JOIN journal_line_analytics la ON la.line_id=l.id"
        + " WHERE m.reference_type='eam_work_order' AND m.reference_id='" + order.path("id").asString() + "' AND m.movement_type='"
        + type + "' AND abs(m.quantity)=" + quantity + " AND a.code NOT LIKE '3%' ORDER BY m.created_at DESC LIMIT 1");
  }

  @Test
  @DisplayName("isolation et droits des nouvelles actions")
  void isolationEtDroits() throws Exception {
    String other = uuid(), outsider = uuid(), reader = uuid();
    company(other);
    profile(outsider, other, "Autre société", "admin");
    profile(reader, tenant, "Lecteur", "viewer");
    rpc(planner, "save_measuring_point", request().put("equipment_id", equipment).put("code", "T").put("label", "T")
        .put("kind", "measurement").put("unit", "°C"));
    assertRefusal("42501", () -> rpc(outsider, "save_measuring_point", JSON.createObjectNode().put("expected_tenant_id", other)
        .put("request_id", uuid()).put("equipment_id", equipment).put("code", "X").put("label", "X").put("kind", "measurement").put("unit", "u")));
    assertRefusal("42501", () -> rpc(outsider, "read_equipment_detail", JSON.createObjectNode().put("id", equipment)));
    assertRefusal("42501", () -> rpc(reader, "save_plan", request().put("code", "X").put("name", "X").put("equipment_id", equipment)
        .put("kind", "time")));
    assertRefusal("42501", () -> rpc(reader, "read_costs", JSON.createObjectNode()));
    assertRefusal("42501", () -> asUser(planner, "INSERT INTO eam_measurements(tenant_id,point_id,reading_at,value,created_by,created_by_name)"
        + " SELECT tenant_id,id,now(),1,'" + planner + "','x' FROM eam_measuring_points"));
    assertThat(observeAs(outsider, "SELECT count(*) FROM eam_measuring_points")).isEqualTo("0");
  }

  // ─── Outils ───

  @Test
  @DisplayName("V270 : disponibilité selon le modèle de temps paramétré, approbation paramétrable du planning figé")
  void modeleDeTempsEtApprobationDuPlanning() throws Exception {
    LocalDate monday = LocalDate.now().minusWeeks(1).with(java.time.DayOfWeek.MONDAY);
    JsonNode notification = rpc(planner, "notify", request().put("equipment_id", equipment).put("title", "Arrêt moteur")).path("notification");
    rpc(planner, "qualify_failure", versioned(notification).put("breakdown", true)
        .put("breakdown_start", monday + "T08:00:00Z").put("breakdown_end", monday + "T14:00:00Z"));
    ObjectNode week = JSON.createObjectNode().put("from", monday.toString()).put("to", monday.plusDays(6).toString());

    // Par défaut : temps continu, 168 h sur la semaine, 6 h de panne.
    JsonNode row = equipmentRow(rpc(planner, "read_reliability", week));
    assertThat(row.path("operating_hours").decimalValue()).isEqualByComparingTo("168");
    assertThat(row.path("availability_pct").decimalValue()).isEqualByComparingTo("96.43");

    // Calendrier de la société : lundi à vendredi, 8 h par jour ouvré → 40 h.
    ArrayNode days = JSON.createArrayNode().add(1).add(2).add(3).add(4).add(5);
    ObjectNode cal = request().put("code", "PROD").put("name", "Production");
    cal.set("working_days", days);
    String calendar = rpc(planner, "save_calendar", cal).path("calendar").path("id").asString();
    int version = rpc(planner, "read_setup", scope()).path("settings").path("version").asInt();
    assertRefusal("QG050", () -> rpc(planner, "save_settings", request().put("expected_version", version)
        .put("availability_basis", "calendar").put("availability_hours_per_day", 25)));
    JsonNode settings = rpc(planner, "save_settings", request().put("expected_version", version).put("availability_basis", "calendar")
        .put("availability_calendar_id", calendar).put("availability_hours_per_day", 8).put("baseline_approval", true)).path("settings");
    assertThat(settings.path("availability_basis").asString()).isEqualTo("calendar");
    JsonNode reliability = rpc(planner, "read_reliability", week);
    assertThat(reliability.path("time_model").path("calendar_code").asString()).isEqualTo("PROD");
    row = equipmentRow(reliability);
    assertThat(row.path("operating_hours").decimalValue()).isEqualByComparingTo("40");
    assertThat(row.path("availability_pct").decimalValue()).isEqualByComparingTo("85");
    assertThat(row.path("time_model").asString()).isEqualTo("company");

    // Équipement à 4 h par jour : 20 h d'ouverture, panne plafonnée à 4 h le lundi.
    int objectVersion = rpc(planner, "read_equipment_detail", scope().put("id", equipment)).path("object").path("version").asInt();
    assertRefusal("QG050", () -> rpc(planner, "set_object_time_model", request().put("equipment_id", equipment)
        .put("expected_version", objectVersion).put("operating_calendar_id", uuid())));
    rpc(planner, "set_object_time_model", request().put("equipment_id", equipment).put("expected_version", objectVersion)
        .put("operating_hours_per_day", 4));
    row = equipmentRow(rpc(planner, "read_reliability", week));
    assertThat(row.path("operating_hours").decimalValue()).isEqualByComparingTo("20");
    assertThat(row.path("operating_downtime_hours").decimalValue()).isEqualByComparingTo("4");
    assertThat(row.path("availability_pct").decimalValue()).isEqualByComparingTo("80");
    assertThat(row.path("time_model").asString()).isEqualTo("equipment");

    // Planning figé en attente : ni l'auteur, ni un refus sans motif ; l'approbateur décide.
    JsonNode order = newOrder("Graissage");
    rpc(planner, "schedule_order", versioned(order).put("planned_start", LocalDate.now().plusDays(3).toString()));
    String baseline = rpc(planner, "create_baseline", request().put("name", "Semaine").put("period_from", LocalDate.now().toString())
        .put("period_to", LocalDate.now().plusDays(10).toString())).path("baseline").path("id").asString();
    assertThat(observe("SELECT status FROM eam_baselines WHERE id='" + baseline + "'")).isEqualTo("pending");
    assertRefusal("QG050", () -> rpc(planner, "decide_baseline", request().put("id", baseline).put("approve", true)));
    assertRefusal("QG050", () -> rpc(approver, "decide_baseline", request().put("id", baseline).put("approve", false)));
    JsonNode decided = rpc(approver, "decide_baseline", request().put("id", baseline).put("approve", true)).path("baseline");
    assertThat(decided.path("status").asString()).isEqualTo("approved");
    assertThat(decided.path("decided_by_name").asString()).isEqualTo("Approbateur");
    assertRefusal("QG050", () -> rpc(approver, "decide_baseline", request().put("id", baseline).put("approve", true)));
  }

  private JsonNode equipmentRow(JsonNode reliability) {
    for (JsonNode r : reliability.path("equipment")) if (r.path("equipment_id").asString().equals(equipment)) return r;
    throw new AssertionError("équipement absent de la fiabilité");
  }

  private ObjectNode taskList(String code, String center) {
    ObjectNode list = request().put("code", code).put("name", "Vidange").put("kind", "generic");
    ObjectNode op = JSON.createObjectNode().put("description", "Vidanger").put("planned_hours", 1).put("work_center_id", center);
    op.putArray("checks").add(JSON.createObjectNode().put("label", "Niveau").put("kind", "value").put("unit", "mm")
        .put("min_value", 10).put("max_value", 20));
    list.putArray("operations").add(op);
    list.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("quantity", 1));
    return list;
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

  @Test
  @DisplayName("revue : demande d'achat refusée sans module Achats ; pièces jointes de maintenance réservées au droit maintenance")
  void achatsEtPiecesJointesReserves() throws Exception {
    JsonNode order = newOrder("Joint");
    ObjectNode prep = versioned(order).put("title", "Joint").put("priority", "high");
    prep.putArray("operations").add(JSON.createObjectNode().put("description", "Changer le joint").put("planned_hours", 1));
    prep.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", warehouse).put("planned_quantity", 8));
    order = rpc(planner, "save_order", prep).path("order");
    order = rpc(approver, "release_order", versioned(order)).path("order");
    execute("UPDATE tenant_modules SET status='inactive' WHERE tenant_id='" + tenant + "' AND module_name='Procurement'");
    JsonNode released = order;
    assertRefusal("42501", () -> rpc(planner, "request_purchase", versioned(released)));
    assertThat(observe("SELECT count(*) FROM eam_order_requisitions WHERE work_order_id='" + order.path("id").asString() + "'"))
        .isEqualTo("0");

    String id = order.path("id").asString(), accountant = uuid();
    profile(accountant, tenant, "Comptable", "accountant");
    String path = tenant + "/eam_work_order/" + id + "/rapport.pdf";
    observeAs(planner, "SELECT register_attachment('eam_work_order','" + id + "','" + path + "','rapport.pdf','application/pdf',10)::text");
    assertThat(observeAs(planner, "SELECT count(*) FROM document_attachments WHERE doc_id='" + id + "'")).isEqualTo("1");
    // Le comptable a documents.attach mais aucun droit maintenance : ni lecture, ni ajout.
    assertThat(observeAs(accountant, "SELECT count(*) FROM document_attachments WHERE doc_id='" + id + "'")).isEqualTo("0");
    assertRefusal("42501", () -> observeAs(accountant, "SELECT register_attachment('eam_work_order','" + id + "','" + tenant
        + "/eam_work_order/" + id + "/autre.pdf','autre.pdf','application/pdf',10)::text"));
  }

  private static void asUser(String user, String sql) throws SQLException {
    try (Connection c = connection(user); var s = c.createStatement()) { s.execute(sql); c.commit(); }
  }

  private static String observeAs(String user, String sql) throws SQLException {
    try (Connection c = connection(user); var s = c.createStatement(); var r = s.executeQuery(sql)) {
      r.next();
      String value = r.getString(1);
      c.commit();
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
    execute("INSERT INTO tenants(id,name) VALUES ('" + id + "','Maintenance EAM " + id.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, id);
  }

  private static void execute(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String observe(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static String uuid() { return UUID.randomUUID().toString(); }
}
