package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * V436 : préventif (mandat EAM-REMEDIATION-001, constats PM01 à PM07, cas REM-T11 à REM-T18). Données synthétiques.
 * Les cycles sont en jours pour que les tests ne dépendent pas de la longueur des mois.
 */
class MaintenancePreventifIT {
  private static final String DB = "qerp_it_maintenance_preventif";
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

  @Test
  @DisplayName("REM-T11 / T17 : plan complet → un seul ordre préparé (opérations, contrôle, pièce), même avec deux lancements simultanés")
  void planComplet() throws Exception {
    taskList("G-COMPLET", 2, true, true);
    JsonNode plan = plan("PL-C", 30, "G-COMPLET", LocalDate.now().minusDays(20), "fixed", warehouse);

    CompletableFuture<Integer> one = CompletableFuture.supplyAsync(() -> launch(null)), two = CompletableFuture.supplyAsync(() -> launch(null));
    assertThat(one.join() + two.join()).isEqualTo(1);
    assertThat(launch(null)).isZero();

    JsonNode order = order(plan, 0);
    assertThat(order.path("status").asString()).isEqualTo("draft");
    assertThat(order.path("operations").size()).isEqualTo(2);
    assertThat(order.path("operations").get(0).path("checks").size()).isEqualTo(1);
    assertThat(order.path("materials").size()).isEqualTo(1);
    assertThat(calls(plan, "due_date::text")).isEqualTo(LocalDate.now().plusDays(10).toString());
    assertThat(rpc(approver, "release_order", versioned(order)).path("order").path("status").asString()).isEqualTo("released");
  }

  @Test
  @DisplayName("REM-T12 : dépôt devenu inactif → échec isolé, aucun appel partiel ; cause corrigée, relance du seul plan : un ordre")
  void echecIsolePuisRelance() throws Exception {
    taskList("G-PIECE", 1, false, true);
    taskList("G-SIMPLE", 1, false, false);
    JsonNode a = plan("PL-A", 30, "G-SIMPLE", LocalDate.now().minusDays(20), "fixed", null);
    JsonNode b = plan("PL-B", 30, "G-PIECE", LocalDate.now().minusDays(20), "fixed", warehouse);
    // V740 refuse de désactiver un dépôt qui a du stock ; une société peut en avoir un d'avant.
    execute("ALTER TABLE warehouses DISABLE TRIGGER trg_guard_warehouse_deactivation; UPDATE warehouses SET status='inactive' WHERE id='" + warehouse
        + "'; ALTER TABLE warehouses ENABLE TRIGGER trg_guard_warehouse_deactivation");
    assertThat(launch(null)).isEqualTo(1);
    assertThat(calls(a, "count(*)")).isEqualTo("1");
    assertThat(calls(b, "count(*)")).isEqualTo("0");
    assertThat(observe("SELECT count(*) FROM eam_work_orders WHERE plan_id='" + b.path("id").asString() + "'")).isEqualTo("0");
    assertThat(read(b).path("last_call_error").asString()).contains("Dépôt");

    execute("UPDATE warehouses SET status='active' WHERE id='" + warehouse + "'");
    assertThat(launch(b)).isEqualTo(1);
    assertThat(launch(b)).isZero();
    assertThat(read(b).path("last_call_error").isNull()).isTrue();
  }

  @Test
  @DisplayName("REM-T13 : réalisé = date des derniers travaux confirmés (contre-passés exclus) ; rythme fixe et depuis réalisation divergent")
  void dateDeRealisation() throws Exception {
    taskList("G-DATE", 1, false, false);
    LocalDate start = LocalDate.now().minusDays(30), done = LocalDate.now().minusDays(3);
    JsonNode fixed = plan("PL-FIXE", 30, "G-DATE", start, "fixed", null);
    JsonNode after = plan("PL-REAL", 30, "G-DATE", start, "from_completion", null);
    assertThat(launch(null)).isEqualTo(2);
    assertThat(read(after).path("next").get(0).path("waiting_completion").asBoolean()).isTrue();

    for (JsonNode plan : new JsonNode[] {fixed, after}) {
      JsonNode order = rpc(approver, "release_order", versioned(order(plan, 0))).path("order");
      order = rpc(planner, "confirm", versioned(order).put("hours", 1)).path("order");
      order = rpc(planner, "reverse_confirmation", versioned(order).put("reason", "Mauvais jour")
          .put("confirmation_id", order.path("confirmations").get(0).path("id").asString())).path("order");
      order = rpc(planner, "confirm", versioned(order).put("hours", 1).put("work_date", done.toString()).put("final", true)).path("order");
      rpc(planner, "close_technical", versioned(order).put("closing_notes", "Fait").put("equipment_condition", "serviceable"));
      assertThat(calls(plan, "status||' '||completed_on")).isEqualTo("completed " + done);
      // V503 : rouvert puis reclos avec un travail plus récent, l'appel prend la nouvelle date ; aucun appel de plus.
      if (plan == fixed) {
        JsonNode reopened = rpc(planner, "reopen_order", versioned(order(plan, 0)).put("reason", "Bruit anormal")).path("order");
        assertThat(calls(plan, "status")).isEqualTo("completed");
        reopened = rpc(planner, "confirm", versioned(reopened).put("hours", 1).put("work_date", done.plusDays(1).toString())).path("order");
        rpc(planner, "close_technical", versioned(reopened).put("closing_notes", "Resserré").put("equipment_condition", "serviceable"));
        assertThat(calls(plan, "status||' '||completed_on")).isEqualTo("completed " + done.plusDays(1));
      }
    }
    assertThat(read(fixed).path("next").get(0).path("due_date").asString()).isEqualTo(LocalDate.now().plusDays(30).toString());
    assertThat(read(after).path("next").get(0).path("due_date").asString()).isEqualTo(done.plusDays(30).toString());
  }

  @Test
  @DisplayName("Travaux faits en avance d'un cycle entier : l'échéance retombe sur l'appel soldé, le plan continue quand même")
  void realisationTresEnAvance() throws Exception {
    taskList("G-TOT", 1, false, false);
    JsonNode plan = plan("PL-TOT", 10, "G-TOT", LocalDate.now(), "from_completion", null);
    assertThat(launch(plan)).isEqualTo(1);
    finish(plan, LocalDate.now());
    // Prochaine théorique = aujourd'hui + 10, déjà prise par l'appel soldé : jour suivant.
    assertThat(read(plan).path("next").get(0).path("due_date").asString()).isEqualTo(LocalDate.now().plusDays(11).toString());
    // Son ordre naît un cycle plus tôt au plus, donc demain (V509) : le plan n'est pas bloqué.
    assertThat(launch(plan)).isZero();
    assertThat(forecast(plan).get(0).path("call_date").asString()).isEqualTo(LocalDate.now().plusDays(1).toString());
  }

  @Test
  @DisplayName("REM-T14 : la simulation annonce l'échéance du moteur, signale l'attente et l'estimé, n'écrit rien, ignore le déclassé")
  void simulationCommeLeMoteur() throws Exception {
    taskList("G-SIM", 1, false, false);
    JsonNode plan = plan("PL-SIM", 30, "G-SIM", LocalDate.now().minusDays(400), "from_completion", null);
    JsonNode dues = simulate(plan, 90);
    String announced = dues.get(0).path("due_date").asString();
    assertThat(dues.get(0).path("estimated").asBoolean()).isFalse();
    assertThat(dues.get(1).path("estimated").asBoolean()).isTrue();
    assertThat(calls(plan, "count(*)")).isEqualTo("0");
    assertThat(launch(plan)).isEqualTo(1);
    assertThat(calls(plan, "due_date::text")).isEqualTo(announced);

    JsonNode waiting = simulate(plan, 90);
    assertThat(waiting.size()).isEqualTo(1);
    assertThat(waiting.get(0).path("waiting_completion").asBoolean()).isTrue();
    assertThat(waiting.get(0).path("due_date").isNull()).isTrue();

    finish(plan, LocalDate.now().minusDays(2));
    assertThat(simulate(plan, 90).get(0).path("due_date").asString()).isEqualTo(LocalDate.now().plusDays(28).toString());

    execute("UPDATE eam_technical_objects SET technical_status='decommissioned',decommissioned_on=CURRENT_DATE,decommission_reason='Vendu' WHERE equipment_id='" + equipment + "'");
    assertThat(simulate(plan, 90).size()).isZero();
    assertThat(launch(plan)).isZero();
  }

  @Test
  @DisplayName("Lot E : la prévision d'un plan non enregistré annonce exactement les appels du plan enregistré, sans rien écrire")
  void previsionAvantEnregistrement() throws Exception {
    taskList("G-PREV", 1, false, false);
    LocalDate start = LocalDate.now().minusDays(20);
    ObjectNode draft = scope().put("kind", "time").put("equipment_id", equipment).put("scheduling", "fixed")
        .put("start_date", start.toString()).put("call_horizon_days", 5);
    draft.putArray("cycles").add(cycle(30, null)).add(cycle(90, null));
    String before = observe("SELECT count(*)||'/'||(SELECT count(*) FROM eam_plan_cycles) FROM eam_maintenance_plans");
    JsonNode reply = rpc(planner, "read_plan_forecast", draft);
    JsonNode calls = reply.path("calls");
    assertThat(observe("SELECT count(*)||'/'||(SELECT count(*) FROM eam_plan_cycles) FROM eam_maintenance_plans")).isEqualTo(before);
    // 30 jours sur douze mois : douze appels ; le cycle de 90 jours tombe sur le troisième, un seul ordre pour les deux.
    assertThat(calls.size()).isEqualTo(12);
    assertThat(calls.get(0).path("due_date").asString()).isEqualTo(start.plusDays(30).toString());
    assertThat(calls.get(0).path("call_date").asString()).isEqualTo(start.plusDays(25).toString());
    assertThat(calls.get(0).path("cycles").size()).isEqualTo(1);
    assertThat(calls.get(2).path("due_date").asString()).isEqualTo(start.plusDays(90).toString());
    assertThat(calls.get(2).path("cycles").size()).isEqualTo(2);

    // Enregistré suspendu : rien n'est appelé tant qu'il n'est pas programmé.
    ObjectNode saved = planData("PL-PREV", start, "fixed").put("call_horizon_days", 15).put("status", "inactive");
    saved.putArray("cycles").add(cycle(30, "G-PREV")).add(cycle(90, "G-PREV"));
    JsonNode plan = rpc(planner, "save_plan", saved).path("plan");
    assertThat(plan.path("status").asString()).isEqualTo("inactive");
    assertThat(launch(plan)).isZero();
    // Une avance modifiée dans le formulaire se voit avant d'enregistrer ; le plan, lui, ne bouge pas.
    ObjectNode edited = scope().put("id", plan.path("id").asString()).put("call_horizon_days", 2);
    assertThat(rpc(planner, "read_plan_forecast", edited).path("calls").get(0).path("call_date").asString())
        .isEqualTo(start.plusDays(28).toString());
    JsonNode forecast = rpc(planner, "read_plan_forecast", scope().put("id", plan.path("id").asString())).path("calls").get(0);
    assertThat(forecast.path("call_date").asString()).isEqualTo(LocalDate.now().toString());

    rpc(planner, "save_plan", versioned(plan).put("status", "active"));
    assertThat(launch(plan)).isEqualTo(1);
    assertThat(calls(plan, "due_date::text")).isEqualTo(forecast.path("due_date").asString());
    // L'appel réel compte dans la prévision suivante, même quand le formulaire renvoie tous les cycles.
    ObjectNode after = scope().put("id", plan.path("id").asString());
    after.putArray("cycles").add(cycle(30, "G-PREV")).add(cycle(90, "G-PREV"));
    assertThat(rpc(planner, "read_plan_forecast", after).path("calls").get(0).path("due_date").asString())
        .isEqualTo(start.plusDays(60).toString());
  }

  @Test
  @DisplayName("Lot E : prévision d'un cycle long toujours visible, compteur sans rythme sans date, saisies impossibles refusées")
  void previsionCasLimites() throws Exception {
    ObjectNode draft = scope().put("kind", "time").put("equipment_id", equipment).put("scheduling", "from_completion")
        .put("start_date", LocalDate.now().toString()).put("call_horizon_days", 0);
    draft.putArray("cycles").add(cycle(800, null));
    JsonNode calls = rpc(planner, "read_plan_forecast", draft).path("calls");
    assertThat(calls.size()).isEqualTo(1);
    assertThat(calls.get(0).path("due_date").asString()).isEqualTo(LocalDate.now().plusDays(800).toString());

    draft.putArray("cycles").add(cycle(0, null));
    assertRefusal("QG050", () -> rpc(planner, "read_plan_forecast", draft));
    draft.putArray("cycles").add(cycle(30, null));
    assertRefusal("22023", () -> rpc(planner, "read_plan_forecast", draft.put("months", 61)));
    draft.put("months", 12).put("equipment_id", uuid());
    assertRefusal("QG050", () -> rpc(planner, "read_plan_forecast", draft));
    assertRefusal("42501", () -> rpc(planner, "read_plan_forecast", scope().put("id", uuid())));

    String point = rpc(planner, "save_measuring_point", request().put("equipment_id", equipment).put("code", "HP")
        .put("label", "Heures").put("kind", "counter").put("unit", "h")).path("point").path("id").asString();
    ObjectNode counter = scope().put("kind", "counter").put("equipment_id", equipment).put("point_id", point).put("start_counter", 0)
        .put("counter_call_offset", 20);
    counter.putArray("cycles").add(JSON.createObjectNode().put("interval_value", 250).put("unit", "counter"));
    JsonNode unknown = rpc(planner, "read_plan_forecast", counter).path("calls");
    assertThat(unknown.size()).isEqualTo(1);
    assertThat(unknown.get(0).path("due_counter").decimalValue()).isEqualByComparingTo("250");
    assertThat(unknown.get(0).path("due_date").isNull()).isTrue();
    assertThat(unknown.get(0).path("call_date").isNull()).isTrue();

    // 3 650 h par an, soit 10 h par jour : 250 h dans 15 jours, appel 20 h avant, donc dans 13 jours.
    execute("UPDATE eam_measuring_points SET annual_estimate=3650 WHERE id='" + point + "'");
    reading(point, 100, 0);
    JsonNode known = rpc(planner, "read_plan_forecast", counter).path("calls");
    assertThat(known.size()).isEqualTo(12);
    assertThat(known.get(0).path("due_date").asString()).isEqualTo(LocalDate.now().plusDays(15).toString());
    assertThat(known.get(0).path("call_date").asString()).isEqualTo(LocalDate.now().plusDays(13).toString());
    assertThat(known.get(0).path("estimated").asBoolean()).isTrue();
  }

  @Test
  @DisplayName("REM-T15 : compteur 240/250/260 → un appel ; saut de seuil → une seule échéance ; rythme inconnu → aucune date")
  void compteur() throws Exception {
    taskList("G-H", 1, false, false);
    String point = rpc(planner, "save_measuring_point", request().put("equipment_id", equipment).put("code", "H")
        .put("label", "Heures").put("kind", "counter").put("unit", "h")).path("point").path("id").asString();
    JsonNode plan = counterPlan("PL-H", point, "fixed", 250, "G-H");
    assertThat(reading(point, 240, 5)).isZero();
    JsonNode due = simulate(plan, 365);
    assertThat(due.size()).isEqualTo(1);
    assertThat(due.get(0).path("due_counter").decimalValue()).isEqualByComparingTo("250");
    assertThat(due.get(0).path("due_date").isNull()).isTrue();
    assertThat(reading(point, 250, 4)).isEqualTo(1);
    assertThat(reading(point, 260, 3)).isZero();
    assertThat(launch(plan)).isZero();
    // Longue absence de relevé : 500 et 750 sont dépassées, seule 1000 est appelée.
    assertThat(reading(point, 1100, 2)).isEqualTo(1);
    assertThat(launch(plan)).isZero();
    assertThat(calls(plan, "string_agg(trim_scale(due_counter)::text,',' ORDER BY due_counter)")).isEqualTo("250,1000");
  }

  @Test
  @DisplayName("REM-T15 : depuis réalisation, le compteur retenu est celui du jour des travaux, jamais un relevé postérieur")
  void compteurAuJourDesTravaux() throws Exception {
    taskList("G-R", 1, false, false);
    String point = rpc(planner, "save_measuring_point", request().put("equipment_id", equipment).put("code", "R")
        .put("label", "Heures").put("kind", "counter").put("unit", "h").put("annual_estimate", 3650)).path("point").path("id").asString();
    JsonNode plan = counterPlan("PL-R", point, "from_completion", 100, "G-R");
    assertThat(reading(point, 105, 4)).isEqualTo(1);
    assertThat(reading(point, 140, 1)).isZero();
    finish(plan, LocalDate.now().minusDays(3));
    assertThat(calls(plan, "trim_scale(completed_counter)")).isEqualTo("105");
    assertThat(read(plan).path("next").get(0).path("due_counter").decimalValue()).isEqualByComparingTo("205");
    JsonNode dues = simulate(plan, 30);
    assertThat(dues.get(0).path("due_counter").decimalValue()).isEqualByComparingTo("205");
    assertThat(dues.get(0).path("estimated").asBoolean()).isTrue();
    assertThat(dues.get(0).path("due_date").isNull()).isFalse();
  }

  @Test
  @DisplayName("REM-T16 : cycles à la même échéance → un ordre, une copie de la gamme commune, toutes les gammes distinctes")
  void cyclesCoincidents() throws Exception {
    taskList("G-UN", 2, false, false);
    taskList("G-DEUX", 1, false, false);
    ObjectNode data = planData("PL-3", LocalDate.now().minusDays(60), "fixed");
    data.putArray("cycles").add(cycle(30, "G-UN").put("label", "30 j")).add(cycle(60, "G-UN").put("label", "60 j"))
        .add(cycle(20, "G-DEUX").put("label", "20 j"));
    JsonNode plan = rpc(planner, "save_plan", data).path("plan");
    assertThat(launch(plan)).isEqualTo(1);
    assertThat(calls(plan, "cardinality(cycle_ids)")).isEqualTo("3");
    assertThat(order(plan, 0).path("operations").size()).isEqualTo(3);
  }

  @Test
  @DisplayName("PM01 : modifier un plan appelé garde l'identifiant des cycles ; intervalle et retrait d'un cycle appelé refusés")
  void modifierSansPerdreLHistorique() throws Exception {
    taskList("G-V1", 1, false, false);
    taskList("G-V2", 2, false, false);
    JsonNode plan = plan("PL-MOD", 30, "G-V1", LocalDate.now().minusDays(20), "fixed", null);
    assertThat(launch(plan)).isEqualTo(1);
    String id = plan.path("cycles").get(0).path("id").asString();

    ObjectNode edit = versioned(plan).put("name", "Nouveau nom");
    edit.putArray("cycles").add(cycle(30, "G-V2").put("id", id).put("label", "Mensuel")).add(cycle(30, "G-V1").put("label", "Second"));
    plan = rpc(planner, "save_plan", edit).path("plan");
    assertThat(plan.path("cycles").get(0).path("id").asString()).isEqualTo(id);
    assertThat(plan.path("cycles").get(0).path("task_list_code").asString()).isEqualTo("G-V2");
    assertThat(calls(plan, "cycle_ids[1]")).isEqualTo(id);
    // Le cycle ajouté tombe sur l'échéance déjà appelée : il prend le jour suivant au lieu d'être bloqué pour toujours.
    assertThat(launch(plan)).isEqualTo(1);
    assertThat(calls(plan, "max(due_date)::text")).isEqualTo(LocalDate.now().plusDays(11).toString());

    JsonNode current = plan;
    ObjectNode interval = versioned(current);
    interval.putArray("cycles").add(cycle(45, "G-V2").put("id", id)).add(cycle(30, "G-V1"));
    assertRefusal("QG050", () -> rpc(planner, "save_plan", interval));
    ObjectNode removal = versioned(current);
    removal.putArray("cycles").add(cycle(90, "G-V1"));
    assertRefusal("QG050", () -> rpc(planner, "save_plan", removal));
    // Appel ancien sans identifiant : reconnu par l'intervalle, l'identifiant reste.
    ObjectNode legacy = versioned(current);
    legacy.putArray("cycles").add(cycle(30, "G-V2")).add(cycle(30, "G-V1"));
    assertThat(rpc(planner, "save_plan", legacy).path("plan").path("cycles").get(0).path("id").asString()).isEqualTo(id);
  }

  @Test
  @DisplayName("PM01 / PM06 : plan suspendu non calculé ; réactivé après six échéances manquées, il en rattrape une")
  void suspendreReactiver() throws Exception {
    taskList("G-S", 1, false, false);
    JsonNode plan = plan("PL-S", 30, "G-S", LocalDate.now().minusDays(190), "fixed", null);
    assertThat(launch(plan)).isEqualTo(1);
    execute("UPDATE eam_plan_calls SET due_date=due_date-180 WHERE plan_id='" + plan.path("id").asString() + "'");
    plan = rpc(planner, "save_plan", versioned(plan).put("status", "inactive")).path("plan");
    assertThat(launch(plan)).isZero();
    assertThat(simulate(plan, 90).size()).isZero();
    plan = rpc(planner, "save_plan", versioned(plan).put("status", "active")).path("plan");
    assertThat(launch(plan)).isEqualTo(1);
    assertThat(launch(plan)).isZero();
  }

  @Test
  @DisplayName("REM-T18 : saut avec motif d'un ordre en brouillon ; refusé sans motif ou une fois l'ordre libéré ; l'historique reste entier")
  void sauterUnAppel() throws Exception {
    taskList("G-SAUT", 1, false, false);
    JsonNode plan = plan("PL-SAUT", 5, "G-SAUT", LocalDate.now().minusDays(6), "fixed", null);
    // L'échéance d'hier, puis celle dans quatre jours : son ordre peut naître dès l'échéance précédente (V509).
    for (int i = 0; i < 2; i++) assertThat(launch(plan)).isEqualTo(1);
    JsonNode call = read(plan).path("calls").get(0);
    assertRefusal("22023", () -> rpc(planner, "skip_call", request().put("id", call.path("id").asString()).put("reason", " ")));
    JsonNode skipped = rpc(planner, "skip_call", request().put("id", call.path("id").asString()).put("reason", "Machine à l'arrêt")).path("plan");
    assertThat(skipped.path("calls").get(0).path("status").asString()).isEqualTo("skipped");
    assertThat(skipped.path("calls").get(0).path("skip_reason").asString()).isEqualTo("Machine à l'arrêt");
    assertThat(skipped.path("calls").get(0).path("order_status").asString()).isEqualTo("cancelled");

    JsonNode open = skipped.path("calls").get(1);
    JsonNode order = rpc(planner, "read_order", JSON.createObjectNode().put("id", open.path("work_order_id").asString())).path("order");
    rpc(approver, "release_order", versioned(order));
    assertRefusal("QG050", () -> rpc(planner, "skip_call", request().put("id", open.path("id").asString()).put("reason", "Trop tard")));
  }

  @Test
  @DisplayName("PM02 : une gamme réservée à une autre classe d'équipement ne se relie pas au plan")
  void gammeDUneAutreClasse() throws Exception {
    taskList("G-CLASSE", 1, false, false);
    String other = rpc(planner, "save_class", request().put("code", "CONV").put("name", "Convoyeur")).path("class").path("id").asString();
    execute("UPDATE eam_task_lists SET class_id='" + other + "' WHERE tenant_id='" + tenant + "' AND code='G-CLASSE'");
    ObjectNode data = planData("PL-CL", LocalDate.now(), "fixed");
    data.putArray("cycles").add(cycle(30, "G-CLASSE"));
    assertRefusal("QG050", () -> rpc(planner, "save_plan", data));
  }

  @Test
  @DisplayName("PM09 : un appel sauté est compté à part ; il n'entre pas dans le taux de respect")
  void sautsVisiblesDansLesIndicateurs() throws Exception {
    taskList("G-KPI", 1, false, false);
    JsonNode plan = plan("PL-KPI", 5, "G-KPI", LocalDate.now().minusDays(1), "fixed", null);
    assertThat(launch(plan)).isEqualTo(1);
    ObjectNode period = JSON.createObjectNode().put("from", LocalDate.now().minusDays(30).toString()).put("to", LocalDate.now().plusDays(30).toString());
    JsonNode before = rpc(planner, "read_kpis", period);
    assertThat(before.path("preventive_skipped").asInt(-1)).isZero();
    rpc(planner, "skip_call", request().put("id", read(plan).path("calls").get(0).path("id").asString()).put("reason", "Machine à l'arrêt"));

    JsonNode after = rpc(planner, "read_kpis", period);
    assertThat(after.path("preventive_skipped").asInt()).isEqualTo(1);
    assertThat(after.path("preventive_due").asInt()).isEqualTo(before.path("preventive_due").asInt());
    ObjectNode past = JSON.createObjectNode().put("from", LocalDate.now().minusDays(400).toString()).put("to", LocalDate.now().minusDays(300).toString());
    assertThat(rpc(planner, "read_kpis", past).path("preventive_skipped").asInt(-1)).isZero();
  }

  @Test
  @DisplayName("R08 : le comparatif d'un planning figé montre les heures et les jours réels, contre-passations déduites")
  void comparatifAvecLeReel() throws Exception {
    taskList("G-REF", 1, false, false);
    JsonNode plan = plan("PL-REF", 5, "G-REF", LocalDate.now().minusDays(1), "fixed", null);
    assertThat(launch(plan)).isEqualTo(1);
    JsonNode order = order(plan, 0);
    String start = order.path("planned_start").asString();
    String baseline = rpc(planner, "create_baseline", request().put("name", "Référence").put("period_from", start).put("period_to", start))
        .path("baseline").path("id").asString();
    JsonNode item = rpc(planner, "read_baseline", JSON.createObjectNode().put("id", baseline)).path("items").get(0);
    assertThat(item.path("actual_hours").decimalValue()).isEqualByComparingTo("0");
    assertThat(item.path("actual_start").isNull()).isTrue();

    order = rpc(approver, "release_order", versioned(order)).path("order");
    String day = LocalDate.now().minusDays(3).toString(), wrong = LocalDate.now().minusDays(9).toString();
    order = rpc(planner, "confirm", versioned(order).put("hours", 4).put("work_date", wrong)).path("order");
    String mistake = observe("SELECT id FROM eam_confirmations WHERE work_order_id='" + order.path("id").asString() + "'");
    order = rpc(planner, "reverse_confirmation", versioned(order).put("confirmation_id", mistake).put("reason", "Erreur de jour")).path("order");
    rpc(planner, "confirm", versioned(order).put("hours", 3).put("work_date", day));

    item = rpc(planner, "read_baseline", JSON.createObjectNode().put("id", baseline)).path("items").get(0);
    assertThat(item.path("baseline_hours").decimalValue()).isEqualByComparingTo("2");
    assertThat(item.path("actual_hours").decimalValue()).isEqualByComparingTo("3");
    assertThat(item.path("actual_start").asString()).isEqualTo(day);
    assertThat(item.path("actual_end").asString()).isEqualTo(day);
  }

  @Test
  @DisplayName("V509 : une avance plus longue que le cycle ne crée pas plusieurs ordres d'avance ; la prévision donne le vrai jour de création")
  void appelLimiteAuCycle() throws Exception {
    taskList("G-HEBDO", 1, false, false);
    LocalDate today = LocalDate.now();
    ObjectNode data = planData("PL-HEBDO", today, "fixed").put("call_horizon_days", 21);
    data.putArray("cycles").add(cycle(7, "G-HEBDO"));
    JsonNode plan = rpc(planner, "save_plan", data).path("plan");
    JsonNode calls = forecast(plan);
    assertThat(calls.get(0).path("call_date").asString()).isEqualTo(today.toString());
    assertThat(calls.get(1).path("call_date").asString()).isEqualTo(today.plusDays(7).toString());
    assertThat(launch(plan)).isEqualTo(1);
    assertThat(launch(plan)).isZero();
    assertThat(calls(plan, "string_agg(due_date::text,',')")).isEqualTo(today.plusDays(7).toString());
  }

  @Test
  @DisplayName("V509 : avance en part du cycle écoulée (0, 80, 100 %), au jour près ; jours et pourcentage ensemble refusés")
  void avanceEnPourcentage() throws Exception {
    taskList("G-PCT", 1, false, false);
    LocalDate today = LocalDate.now();
    // Cycle de 10 jours à 80 % : l'ordre naît au jour 8, pas au jour 7.
    assertThat(launch(percentPlan("PL-80A", today.minusDays(7), 80))).isZero();
    JsonNode due = percentPlan("PL-80B", today.minusDays(8), 80);
    assertThat(forecast(due).get(1).path("call_date").asString()).isEqualTo(today.plusDays(10).toString());
    assertThat(launch(due)).isEqualTo(1);
    assertThat(launch(percentPlan("PL-0", today, 0))).isEqualTo(1);
    assertThat(launch(percentPlan("PL-100A", today.minusDays(9), 100))).isZero();
    assertThat(launch(percentPlan("PL-100B", today.minusDays(10), 100))).isEqualTo(1);

    ObjectNode both = planData("PL-DEUX", today, "fixed").put("call_horizon_pct", 80).put("call_horizon_days", 3);
    both.putArray("cycles").add(cycle(10, "G-PCT"));
    assertRefusal("QG050", () -> rpc(planner, "save_plan", both));
    ObjectNode beyond = planData("PL-101", today, "fixed").put("call_horizon_pct", 101);
    beyond.putArray("cycles").add(cycle(10, "G-PCT"));
    assertRefusal("QG050", () -> rpc(planner, "save_plan", beyond));
    // Un nombre de jours saisi ensuite remplace le pourcentage.
    JsonNode days = rpc(planner, "save_plan", versioned(read(due)).put("call_horizon_days", 2)).path("plan");
    assertThat(days.path("call_horizon_pct").isNull()).isTrue();
    assertThat(days.path("call_horizon_days").asInt()).isEqualTo(2);
  }

  @Test
  @DisplayName("V509 : deux cycles qui tombent le même jour font un seul ordre, comme la prévision, même si un seul est à appeler")
  void echeancesCommunesUnSeulOrdre() throws Exception {
    taskList("G-COM", 1, false, false);
    LocalDate today = LocalDate.now();
    ObjectNode data = planData("PL-COM", today, "fixed").put("call_horizon_days", 30);
    data.putArray("cycles").add(cycle(7, "G-COM")).add(cycle(28, "G-COM"));
    JsonNode plan = rpc(planner, "save_plan", data).path("plan");
    assertThat(forecast(plan).get(3).path("cycles").size()).isEqualTo(2);
    assertThat(launch(plan)).isEqualTo(2);
    assertThat(launch(plan)).isZero();
    assertThat(calls(plan, "string_agg((due_date-CURRENT_DATE)||':'||cardinality(cycle_ids),' ' ORDER BY due_date)")).isEqualTo("7:1 28:2");
    // L'échéance commune déjà appelée ne revient pas : l'hebdomadaire reprend à 14 jours, puis passe à 35.
    JsonNode calls = forecast(plan);
    assertThat(calls.get(0).path("due_date").asString()).isEqualTo(today.plusDays(14).toString());
    assertThat(calls.get(2).path("due_date").asString()).isEqualTo(today.plusDays(35).toString());
  }

  @Test
  @DisplayName("V509 : le plan qui attend l'ordre précédent n'en crée pas un second ; l'ordre fait, le rythme fixe reprend à sa date")
  void attendreOrdrePrecedent() throws Exception {
    taskList("G-ATT", 1, false, false);
    LocalDate today = LocalDate.now();
    for (boolean wait : new boolean[] {false, true}) {
      ObjectNode data = planData("PL-ATT-" + wait, today.minusDays(8), "fixed").put("call_horizon_days", 6).put("wait_previous", wait);
      data.putArray("cycles").add(cycle(7, "G-ATT"));
      JsonNode plan = rpc(planner, "save_plan", data).path("plan");
      assertThat(launch(plan)).isEqualTo(1);
      assertThat(launch(plan)).isEqualTo(wait ? 0 : 1);
      if (!wait) continue;
      JsonNode next = forecast(plan).get(0);
      assertThat(next.path("held").asBoolean()).isTrue();
      assertThat(next.path("due_date").asString()).isEqualTo(today.plusDays(6).toString());
      finish(plan, today);
      assertThat(forecast(plan).get(0).path("held").asBoolean()).isFalse();
      assertThat(launch(plan)).isEqualTo(1);
      assertThat(calls(plan, "max(due_date)::text")).isEqualTo(today.plusDays(6).toString());
    }
  }

  @Test
  @DisplayName("V509 : au compteur, l'avance suit la même règle, en unités ou en part du cycle")
  void avanceAuCompteur() throws Exception {
    taskList("G-CPT9", 1, false, false);
    String point = rpc(planner, "save_measuring_point", request().put("equipment_id", equipment).put("code", "CPT-V509").put("label", "Heures")
        .put("kind", "counter").put("unit", "h")).path("point").path("id").asString();
    JsonNode plan = counterPlan("PL-CPT9", point, "fixed", 100, "G-CPT9");
    rpc(planner, "save_plan", versioned(read(plan)).put("call_horizon_pct", 80));
    assertThat(reading(point, 79, 3)).isZero();
    assertThat(reading(point, 80, 2)).isEqualTo(1);
    assertThat(reading(point, 179, 1)).isZero();
    assertThat(reading(point, 180, 0)).isEqualTo(1);
  }

  @Test
  @DisplayName("V520 : échéance un jour non travaillé, gardée, avancée ou reculée ; le rythme du plan ne bouge pas")
  void echeanceJourNonTravaille() throws Exception {
    LocalDate today = LocalDate.now();
    // Poste fermé aux jours 7 et 8, puis au jour 21.
    restingList("G-REP", today.plusDays(7), today.plusDays(8), today.plusDays(21));
    for (String[] c : new String[][] {{"keep", "7", "21"}, {"before", "6", "20"}, {"after", "9", "22"}}) {
      ObjectNode data = planData("PL-REP-" + c[0], today, "fixed").put("call_horizon_days", 7).put("non_working_day", c[0]);
      data.putArray("cycles").add(cycle(7, "G-REP"));
      JsonNode plan = rpc(planner, "save_plan", data).path("plan");
      assertThat(plan.path("non_working_day").asString()).isEqualTo(c[0]);
      JsonNode calls = forecast(plan);
      assertThat(days(today, calls, "due_date")).startsWith(7L, 14L, 21L);
      assertThat(days(today, calls, "planned_on")).startsWith(Long.parseLong(c[1]), 14L, Long.parseLong(c[2]));
      assertThat(launch(plan)).isEqualTo(1);
      // L'ordre part au jour prévu ; l'échéance de l'appel, elle, reste celle du plan.
      assertThat(order(plan, 0).path("planned_start").asString()).startsWith(today.plusDays(Long.parseLong(c[1])).toString());
      assertThat(calls(plan, "max(due_date)::text")).isEqualTo(today.plusDays(7).toString());
      assertThat(calls(plan, "coalesce(max(planned_on)::text,'')")).isEqualTo("keep".equals(c[0]) ? "" : today.plusDays(Long.parseLong(c[1])).toString());
      assertThat(days(today, forecast(plan), "due_date")).startsWith(14L, 21L);
    }
  }

  @Test
  @DisplayName("V520 : avancé, l'ordre existe au plus tard le jour prévu ; en retard, il est reporté au prochain jour travaillé")
  void creationEtRetardJourNonTravaille() throws Exception {
    LocalDate today = LocalDate.now();
    // Échéance demain, poste fermé demain : sans avance d'appel, l'ordre naît quand même aujourd'hui.
    restingList("G-VEI", today.plusDays(1));
    ObjectNode before = planData("PL-VEI", today.minusDays(6), "fixed").put("call_horizon_days", 0).put("non_working_day", "before");
    before.putArray("cycles").add(cycle(7, "G-VEI"));
    JsonNode eve = rpc(planner, "save_plan", before).path("plan");
    assertThat(forecast(eve).get(0).path("call_date").asString()).isEqualTo(today.toString());
    assertThat(launch(eve)).isEqualTo(1);
    assertThat(order(eve, 0).path("planned_start").asString()).startsWith(today.toString());

    // Échéance il y a deux jours, poste fermé aujourd'hui : travaux demain.
    restingList("G-RET", today);
    ObjectNode after = planData("PL-RET", today.minusDays(9), "fixed").put("call_horizon_days", 0).put("non_working_day", "after");
    after.putArray("cycles").add(cycle(7, "G-RET"));
    JsonNode late = rpc(planner, "save_plan", after).path("plan");
    assertThat(launch(late)).isEqualTo(1);
    assertThat(order(late, 0).path("planned_start").asString()).startsWith(today.plusDays(1).toString());
  }

  @Test
  @DisplayName("V520 : date gardée si le cycle est quotidien, si le poste est inconnu ou toujours fermé ; compteur et valeur inconnue refusés")
  void limitesJourNonTravaille() throws Exception {
    LocalDate today = LocalDate.now();
    restingList("G-JOUR", today.plusDays(1));
    ObjectNode daily = planData("PL-JOUR", today, "fixed").put("non_working_day", "after");
    daily.putArray("cycles").add(cycle(1, "G-JOUR"));
    assertThat(days(today, forecast(rpc(planner, "save_plan", daily).path("plan")), "planned_on")).startsWith(1L, 2L);

    LocalDate[] closed = new LocalDate[8];
    for (int i = 0; i < 8; i++) closed[i] = today.plusDays(7 + i);
    restingList("G-FERME", closed);
    ObjectNode shut = planData("PL-FERME", today, "fixed").put("non_working_day", "after");
    shut.putArray("cycles").add(cycle(7, "G-FERME"));
    assertThat(days(today, forecast(rpc(planner, "save_plan", shut).path("plan")), "planned_on")).startsWith(7L, 15L);

    taskList("G-SANS", 1, false, false);
    ObjectNode unknown = scope().put("kind", "time").put("equipment_id", equipment).put("start_date", today.toString()).put("non_working_day", "after");
    unknown.putArray("cycles").add(cycle(7, "G-SANS"));
    JsonNode reply = rpc(planner, "read_plan_forecast", unknown);
    assertThat(reply.path("no_center").asBoolean()).isTrue();
    assertThat(days(today, reply.path("calls"), "planned_on")).startsWith(7L);

    String point = rpc(planner, "save_measuring_point", request().put("equipment_id", equipment).put("code", "CPT-V520").put("label", "Heures")
        .put("kind", "counter").put("unit", "h")).path("point").path("id").asString();
    JsonNode counter = counterPlan("PL-CPT520", point, "fixed", 100, "G-SANS");
    assertRefusal("QG050", () -> rpc(planner, "save_plan", versioned(read(counter)).put("non_working_day", "after")));
    ObjectNode wrong = planData("PL-FAUX", today, "fixed").put("non_working_day", "demain");
    wrong.putArray("cycles").add(cycle(7, "G-SANS"));
    assertRefusal("22023", () -> rpc(planner, "save_plan", wrong));
  }

  @Test
  @DisplayName("V520 : le dimanche d'un calendrier et le repos d'une équipe comptent ; un ordre reculé et fait ce jour-là est à l'heure")
  void calendrierEquipeEtRespect() throws Exception {
    LocalDate today = LocalDate.now();
    // Calendrier ouvert tous les jours sauf celui de la semaine où tombe l'échéance.
    int closed = today.plusDays(7).getDayOfWeek().getValue();
    String weekly = center("P-HEBDO", closed);
    centerList("G-HEBDO", weekly);
    ObjectNode data = planData("PL-HEBDO", today, "fixed").put("non_working_day", "after");
    data.putArray("cycles").add(cycle(7, "G-HEBDO"));
    assertThat(days(today, forecast(rpc(planner, "save_plan", data).path("plan")), "planned_on")).startsWith(8L, 15L, 22L);

    // Équipe : six jours de travail puis un jour de repos, le jour 7 du cycle.
    String crewed = center("P-EQUIPE", 0);
    ObjectNode crew = request().put("code", "EQ-520").put("name", "Équipe 520").put("work_center_id", crewed).put("headcount", 3)
        .put("cycle_start", today.plusDays(1).toString());
    var hours = crew.putObject("cycle").put("name", "6/1").putArray("day_hours");
    for (int i = 0; i < 7; i++) hours.add(i == 6 ? 0 : 8);
    rpc(planner, "save_crew", crew);
    centerList("G-EQUIPE", crewed);
    ObjectNode rested = planData("PL-EQUIPE", today, "fixed").put("non_working_day", "before");
    rested.putArray("cycles").add(cycle(7, "G-EQUIPE"));
    assertThat(days(today, forecast(rpc(planner, "save_plan", rested).path("plan")), "planned_on")).startsWith(6L, 13L);

    // Respect du préventif : échéance il y a 5 jours, reculée et faite il y a 4 jours.
    restingList("G-RESP", today.minusDays(5));
    ObjectNode kept = planData("PL-RESP", today.minusDays(12), "fixed").put("non_working_day", "after").put("call_horizon_days", 0);
    kept.putArray("cycles").add(cycle(7, "G-RESP"));
    JsonNode plan = rpc(planner, "save_plan", kept).path("plan");
    ObjectNode run = scope().put("from", today.minusDays(6).toString()).put("to", today.minusDays(3).toString());
    assertThat(launch(plan)).isEqualTo(1);
    assertThat(calls(plan, "max(planned_on)::text")).isEqualTo(today.minusDays(4).toString());
    finish(plan, today.minusDays(4));
    JsonNode kpis = rpc(planner, "read_kpis", run);
    assertThat(kpis.path("preventive_on_time").asInt()).isEqualTo(kpis.path("preventive_due").asInt()).isPositive();
  }

  @Test
  @DisplayName("V521 : des échéances proches font un seul ordre, à la première date, et chaque cycle garde son rythme")
  void regrouperEcheancesProches() throws Exception {
    LocalDate today = LocalDate.now();
    taskList("G-GR7", 1, false, false);
    taskList("G-GR10", 1, false, false);
    ObjectNode data = planData("PL-GRP", today, "fixed").put("call_horizon_days", 0);
    data.putArray("cycles").add(cycle(7, "G-GR7")).add(cycle(10, "G-GR10"));
    JsonNode plan = rpc(planner, "save_plan", data).path("plan");
    assertThat(plan.path("group_days").asInt(-1)).isZero();
    assertThat(days(today, forecast(plan), "due_date")).startsWith(7L, 10L, 14L, 20L, 21L);

    plan = rpc(planner, "save_plan", versioned(plan).put("group_days", 3)).path("plan");
    JsonNode calls = forecast(plan);
    // 7+10, 14, 20+21, 28+30 : le travail le plus proche fixe la date, l'autre est avancé.
    assertThat(days(today, calls, "due_date")).startsWith(7L, 14L, 20L, 28L, 35L);
    assertThat(calls.get(0).path("cycles").size()).isEqualTo(2);
    assertThat(calls.get(0).path("advanced").size()).isEqualTo(1);
    assertThat(calls.get(0).path("advanced").get(0).path("due_date").asString()).isEqualTo(today.plusDays(10).toString());
    assertThat(calls.get(1).path("advanced").size()).isZero();

    String id = plan.path("id").asString();
    for (int d = 0; d <= 30; d++) {
      observe("WITH u AS MATERIALIZED (SELECT set_config('request.jwt.claims','{\"sub\":\"" + planner + "\"}',true) AS c)"
          + " SELECT qerp_module_internal.eam_schedule('" + tenant + "','" + id + "',NULL,CURRENT_DATE+" + d + ")::text FROM u WHERE u.c IS NOT NULL");
    }
    JsonNode done = read(plan);
    var dues = days(today, done.path("calls"), "due_date");
    java.util.Collections.sort(dues);
    assertThat(dues).containsExactly(7L, 14L, 20L, 28L);
    // Chaque échéance propre est servie une fois : le cycle de 10 jours reprend à 40, pas à 38.
    assertThat(days(today, done.path("next"), "due_date")).containsExactly(35L, 40L);
    assertThat(observe("SELECT count(*) FROM eam_work_order_operations o JOIN eam_plan_calls c ON c.work_order_id=o.work_order_id WHERE c.plan_id='" + id
        + "' AND c.due_date=CURRENT_DATE+7")).isEqualTo("2");
  }

  @Test
  @DisplayName("V521 : une échéance dépassée emmène celle des prochains jours")
  void regrouperAvecRetard() throws Exception {
    LocalDate today = LocalDate.now();
    ObjectNode data = planData("PL-GRP-RET", today.minusDays(9), "fixed").put("call_horizon_days", 0).put("group_days", 3);
    data.putArray("cycles").add(cycle(7, null)).add(cycle(11, null));
    JsonNode plan = rpc(planner, "save_plan", data).path("plan");
    assertThat(launch(plan)).isEqualTo(1);
    JsonNode call = read(plan).path("calls").get(0);
    assertThat(call.path("due_date").asString()).isEqualTo(today.minusDays(2).toString());
    assertThat(call.path("cycle_ids").size()).isEqualTo(2);
    assertThat(launch(plan)).isZero();
  }

  @Test
  @DisplayName("V521 : limites du regroupement")
  void limitesRegroupement() throws Exception {
    LocalDate today = LocalDate.now();
    ObjectNode data = planData("PL-GRP-LIM", today, "fixed").put("group_days", 6);
    data.putArray("cycles").add(cycle(7, null)).add(cycle(30, null));
    JsonNode plan = rpc(planner, "save_plan", data).path("plan");
    assertThat(plan.path("group_days").asInt()).isEqualTo(6);
    assertRefusal("QG050", () -> rpc(planner, "save_plan", versioned(read(plan)).put("group_days", 7)));
    assertRefusal("QG050", () -> rpc(planner, "save_plan", versioned(read(plan)).put("group_days", 1.5)));
    assertRefusal("QG050", () -> rpc(planner, "save_plan", versioned(read(plan)).put("wait_previous", true)));
    // Un cycle plus court que la tolérance, même sans renvoyer celle-ci, est refusé.
    ObjectNode shorter = versioned(read(plan));
    shorter.putArray("cycles").add(cycle(5, null)).add(cycle(30, null));
    assertRefusal("QG050", () -> rpc(planner, "save_plan", shorter));
    ObjectNode later = planData("PL-GRP-REA", today, "from_completion").put("group_days", 2);
    later.putArray("cycles").add(cycle(7, null)).add(cycle(30, null));
    assertRefusal("QG050", () -> rpc(planner, "save_plan", later));
    ObjectNode seen = scope().put("id", plan.path("id").asString()).put("group_days", 9);
    assertRefusal("QG050", () -> rpc(planner, "read_plan_forecast", seen));
    // Retirer la tolérance et attendre l'ordre précédent en une seule fois est permis.
    assertThat(rpc(planner, "save_plan", versioned(read(plan)).put("group_days", 0).put("wait_previous", true)).path("plan").path("group_days").asInt(-1)).isZero();
  }

  private static java.util.List<Long> days(LocalDate from, JsonNode calls, String field) {
    var out = new java.util.ArrayList<Long>();
    for (JsonNode c : calls) out.add(java.time.temporal.ChronoUnit.DAYS.between(from, LocalDate.parse(c.path(field).asString())));
    return out;
  }

  /** Poste ouvert tous les jours, sauf un jour de semaine (0 : aucun) et des dates exceptionnelles. */
  private String center(String code, int closed, LocalDate... off) throws Exception {
    ObjectNode calendar = request().put("code", "CAL-" + code).put("name", code);
    var week = calendar.putArray("working_days");
    for (int i = 1; i <= 7; i++) if (i != closed) week.add(i);
    var exceptions = calendar.putArray("exceptions");
    for (LocalDate d : off) exceptions.add(JSON.createObjectNode().put("day", d.toString()).put("hours", 0));
    String id = rpc(planner, "save_calendar", calendar).path("calendar").path("id").asString();
    return rpc(planner, "save_work_center", request().put("code", code).put("name", code).put("calendar_id", id))
        .path("work_center").path("id").asString();
  }

  private void centerList(String code, String center) throws Exception {
    ObjectNode list = request().put("code", code).put("name", code).put("kind", "generic");
    list.putArray("operations").add(JSON.createObjectNode().put("description", code).put("planned_hours", 2).put("work_center_id", center));
    rpc(planner, "release_task_list", versioned(rpc(planner, "save_task_list", list).path("task_list")));
  }

  private void restingList(String code, LocalDate... off) throws Exception { centerList(code, center("P-" + code, 0, off)); }

  private JsonNode percentPlan(String code, LocalDate start, int percent) throws Exception {
    ObjectNode data = planData(code, start, "fixed").put("call_horizon_pct", percent);
    data.putArray("cycles").add(cycle(10, "G-PCT"));
    return rpc(planner, "save_plan", data).path("plan");
  }

  private JsonNode forecast(JsonNode plan) throws Exception {
    return rpc(planner, "read_plan_forecast", scope().put("id", plan.path("id").asString())).path("calls");
  }

  // ── Aides ───────────────────────────────────────────────────────────────────────────────────────────────────

  private void taskList(String code, int operations, boolean check, boolean part) throws Exception {
    ObjectNode list = request().put("code", code).put("name", code).put("kind", "generic");
    var ops = list.putArray("operations");
    for (int i = 1; i <= operations; i++) {
      ObjectNode op = JSON.createObjectNode().put("description", code + " " + i).put("planned_hours", 2);
      if (check && i == 1) op.putArray("checks").add(JSON.createObjectNode().put("label", "Niveau d'huile").put("kind", "pass_fail"));
      ops.add(op);
    }
    if (part) list.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("quantity", 1));
    rpc(planner, "release_task_list", versioned(rpc(planner, "save_task_list", list).path("task_list")));
  }

  private ObjectNode planData(String code, LocalDate start, String scheduling) {
    return request().put("code", code).put("name", code).put("equipment_id", equipment).put("kind", "time")
        .put("scheduling", scheduling).put("start_date", start.toString());
  }

  private static ObjectNode cycle(int days, String taskList) {
    return JSON.createObjectNode().put("interval_value", days).put("unit", "day").put("task_list_code", taskList);
  }

  private JsonNode plan(String code, int days, String taskList, LocalDate start, String scheduling, String shop) throws Exception {
    ObjectNode data = planData(code, start, scheduling);
    if (shop != null) data.put("warehouse_id", shop);
    data.putArray("cycles").add(cycle(days, taskList));
    return rpc(planner, "save_plan", data).path("plan");
  }

  private JsonNode counterPlan(String code, String point, String scheduling, int interval, String taskList) throws Exception {
    ObjectNode data = request().put("code", code).put("name", code).put("equipment_id", equipment).put("kind", "counter")
        .put("point_id", point).put("start_counter", 0).put("scheduling", scheduling);
    data.putArray("cycles").add(JSON.createObjectNode().put("interval_value", interval).put("unit", "counter").put("task_list_code", taskList));
    return rpc(planner, "save_plan", data).path("plan");
  }

  /** Lance la planification (tous les plans, ou un seul) et rend le nombre d'appels créés. */
  private int launch(JsonNode plan) {
    try {
      ObjectNode data = request();
      if (plan != null) data.put("plan_id", plan.path("id").asString());
      return rpc(planner, "run_scheduling", data).path("calls").size();
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  /** Relevé fait il y a quelques jours ; rend le nombre d'ordres qu'il a déclenchés. */
  private int reading(String point, int value, int daysAgo) throws Exception {
    return rpc(planner, "record_measurement", request().put("point_id", point).put("value", value)
        .put("reading_at", java.time.Instant.now().minus(java.time.Duration.ofDays(daysAgo)).toString())).path("calls").size();
  }

  private JsonNode simulate(JsonNode plan, int days) throws Exception {
    return rpc(planner, "read_simulation", JSON.createObjectNode().put("plan_id", plan.path("id").asString()).put("days", days)).path("dues");
  }

  private JsonNode read(JsonNode plan) throws Exception {
    for (JsonNode p : rpc(planner, "read_preventive", JSON.createObjectNode()).path("plans")) {
      if (p.path("id").asString().equals(plan.path("id").asString())) return p;
    }
    throw new AssertionError("plan absent");
  }

  private JsonNode order(JsonNode plan, int call) throws Exception {
    return rpc(planner, "read_order", JSON.createObjectNode().put("id", read(plan).path("calls").get(call).path("work_order_id").asString()))
        .path("order");
  }

  /** Ordre du dernier appel : libéré, terminé au jour donné, clôturé aujourd'hui. */
  private void finish(JsonNode plan, LocalDate day) throws Exception {
    JsonNode order = rpc(approver, "release_order", versioned(order(plan, 0))).path("order");
    order = rpc(planner, "confirm", versioned(order).put("hours", 1).put("work_date", day.toString()).put("final", true)).path("order");
    rpc(planner, "close_technical", versioned(order).put("closing_notes", "Fait").put("equipment_condition", "serviceable"));
  }

  private static String calls(JsonNode plan, String expression) {
    return observe("SELECT " + expression + " FROM eam_plan_calls WHERE plan_id='" + plan.path("id").asString() + "'");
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
