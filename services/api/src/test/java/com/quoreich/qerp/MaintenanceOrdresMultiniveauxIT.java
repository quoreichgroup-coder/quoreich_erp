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
 * Maintenance après MVP, lot E4 (V462) : ordres multiniveaux. Sous-ordre créé depuis son ordre supérieur, rattachement et
 * détachement, profondeur et boucle refusées, clôture technique, annulation et clôture financière de l'ordre supérieur,
 * coûts sans double compte, conflits de planification, paramètre, isolation des sociétés.
 */
class MaintenanceOrdresMultiniveauxIT {
  private static final String DB = "qerp_it_maintenance_multiniveaux";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), approver = uuid(), technician = uuid(), stranger = uuid();
  private final LocalDate today = LocalDate.now();
  private String equipment;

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
    company(other);
    profile(planner, tenant, "Préparateur maintenance", "admin");
    profile(approver, tenant, "Approbateur maintenance", "admin");
    profile(technician, tenant, "Awa Technicienne", "maintenance_technician");
    profile(stranger, other, "Admin autre société", "admin");
    equipment = equipment(planner, tenant, "Broyeur");
  }

  @Test
  @DisplayName("E4 : sous-ordre créé, liste et arborescence, profondeur et boucle refusées, rattachement et détachement avec motif")
  void arborescence() throws Exception {
    JsonNode parent = rpc(planner, "schedule_order", versioned(direct("Révision générale"))
        .put("planned_start", today.plusDays(10).toString()).put("planned_end", today.plusDays(14).toString())).path("order");
    JsonNode child = sub(parent, "Dépose du moteur");
    assertThat(child.path("number").asString()).startsWith("OTM-" + today.getYear() + "-");
    assertThat(child.path("parent_id").asString()).isEqualTo(parent.path("id").asString());
    assertThat(child.path("status").asString()).isEqualTo("draft");
    // Équipement et dates recopiés de l'ordre supérieur.
    assertThat(child.path("equipment_id").asString()).isEqualTo(equipment);
    assertThat(child.path("planned_start").asString()).isEqualTo(today.plusDays(10).toString());
    assertThat(child.path("extra").path("planned_end").asString()).isEqualTo(today.plusDays(14).toString());

    assertThat(reload(parent).path("children").asInt()).isEqualTo(1);
    assertThat(reload(child).path("parent_number").asString()).isEqualTo(parent.path("number").asString());
    JsonNode view = tree(parent);
    assertThat(view.path("level").asInt()).isEqualTo(1);
    assertThat(view.path("max_depth").asInt()).isEqualTo(3);
    assertThat(view.path("children").size()).isEqualTo(1);
    assertThat(view.path("children").get(0).path("number").asString()).isEqualTo(child.path("number").asString());
    assertThat(tree(child).path("parent").path("number").asString()).isEqualTo(parent.path("number").asString());

    // Trois niveaux admis par défaut : le petit-fils passe, l'arrière-petit-fils est refusé.
    JsonNode grandchild = sub(child, "Rebobinage");
    assertThat(tree(grandchild).path("level").asInt()).isEqualTo(3);
    assertThat(view = tree(parent)).isNotNull();
    assertThat(view.path("descendants").asInt()).isEqualTo(2);
    assertRefusal("QG050", () -> sub(grandchild, "Trop profond"));

    // Boucle : l'ordre supérieur ne passe pas sous son propre sous-ordre.
    JsonNode top = reload(parent);
    assertRefusal("QG050", () -> rpc(planner, "set_order_parent", versioned(top).put("parent_id", grandchild.path("id").asString())
        .put("reason", "Erreur")));
    assertRefusal("QG050", () -> rpc(planner, "set_order_parent", versioned(top).put("parent_id", top.path("id").asString())
        .put("reason", "Erreur")));

    // Rattacher un ordre existant : motif obligatoire, profondeur comptée avec ses propres sous-ordres.
    JsonNode loose = direct("Contrôle électrique");
    assertRefusal("22023", () -> rpc(planner, "set_order_parent", versioned(loose).put("parent_id", parent.path("id").asString())));
    JsonNode attached = rpc(planner, "set_order_parent", versioned(loose).put("parent_id", parent.path("id").asString())
        .put("reason", "Même intervention")).path("order");
    assertThat(attached.path("parent_id").asString()).isEqualTo(parent.path("id").asString());
    assertRefusal("QG050", () -> rpc(planner, "set_order_parent", versioned(attached).put("parent_id", parent.path("id").asString())
        .put("reason", "Deux fois")));
    // « child » porte déjà un sous-ordre : le placer sous « attached » ferait quatre niveaux.
    JsonNode middle = reload(child);
    assertRefusal("QG050", () -> rpc(planner, "set_order_parent", versioned(middle).put("parent_id", attached.path("id").asString())
        .put("reason", "Trop profond")));
    // Détacher.
    JsonNode detached = rpc(planner, "set_order_parent", versioned(attached).put("reason", "Rattaché par erreur")).path("order");
    assertThat(detached.path("parent_id").isNull()).isTrue();
    assertThat(observe("SELECT count(*) FROM eam_events WHERE object_type='work_order' AND action='set_parent' AND object_id='"
        + loose.path("id").asString() + "'")).isEqualTo("2");

    // Un technicien ne crée pas de sous-ordre.
    assertRefusal("42501", () -> rpc(technician, "create_sub_order", request().put("parent_id", parent.path("id").asString())
        .put("title", "Sans droit")));
  }

  @Test
  @DisplayName("E4 : clôture technique, annulation et clôture financière de l'ordre supérieur attendent ses sous-ordres")
  void cycleDeVie() throws Exception {
    JsonNode parent = direct("Révision générale");
    JsonNode child = sub(parent, "Dépose du moteur");
    // Annulation de l'ordre supérieur refusée tant que le sous-ordre n'est ni annulé ni détaché.
    assertRefusal("QG050", () -> rpc(planner, "cancel_order", versioned(parent).put("reason", "Abandon")));

    // Pas de libération en cascade.
    JsonNode running = released(parent);
    assertThat(reload(child).path("status").asString()).isEqualTo("draft");
    JsonNode finished = done(running);
    // Clôture technique refusée : le sous-ordre est ouvert.
    assertRefusal("QG050", () -> rpc(planner, "close_technical", closing(finished)));

    JsonNode childDone = done(released(reload(child)));
    JsonNode childClosed = rpc(planner, "close_technical", closing(childDone)).path("order");
    assertThat(childClosed.path("status").asString()).isEqualTo("technically_closed");
    JsonNode parentClosed = rpc(planner, "close_technical", closing(finished)).path("order");
    assertThat(parentClosed.path("status").asString()).isEqualTo("technically_closed");
    // Un ordre clôturé ne reçoit plus de sous-ordre.
    assertRefusal("QG050", () -> sub(parentClosed, "Trop tard"));

    // Clôture financière : le sous-ordre d'abord.
    assertRefusal("QG050", () -> rpc(planner, "financial_close", versioned(parentClosed)));
    rpc(planner, "financial_close", versioned(childClosed));
    JsonNode closed = rpc(planner, "financial_close", versioned(parentClosed)).path("order");
    assertThat(closed.path("financially_closed_at").isNull()).isFalse();

    // Annulation : le sous-ordre annulé libère l'ordre supérieur.
    JsonNode second = direct("Remplacement du palier");
    JsonNode part = sub(second, "Usinage");
    rpc(planner, "cancel_order", versioned(part).put("reason", "Sous-traité"));
    JsonNode cancelled = rpc(planner, "cancel_order", versioned(reload(second)).put("reason", "Abandon")).path("order");
    assertThat(cancelled.path("status").asString()).isEqualTo("cancelled");
  }

  @Test
  @DisplayName("E4 : coûts par ordre sans double compte, cumul de l'intervention, conflits de planification, paramètre, isolation")
  void coutsPlanificationParametre() throws Exception {
    JsonNode parent = rpc(planner, "schedule_order", versioned(direct("Révision générale"))
        .put("planned_start", today.plusDays(10).toString()).put("planned_end", today.plusDays(12).toString())).path("order");
    JsonNode loose = direct("Contrôle électrique");
    labour(parent, 2, 100);
    labour(loose, 3, 50);
    int before = totalActual();
    assertThat(before).isEqualTo(350);

    JsonNode attached = rpc(planner, "set_order_parent", versioned(loose).put("parent_id", parent.path("id").asString())
        .put("reason", "Même intervention")).path("order");
    // Le rattachement ne change aucun total : chaque ordre garde ses seuls coûts.
    assertThat(totalActual()).isEqualTo(before);
    JsonNode view = tree(parent);
    assertThat(view.path("tree_costs").path("orders").asInt()).isEqualTo(2);
    assertThat(amount(view.path("tree_costs"), "actual_total")).isEqualTo(350);
    assertThat(amount(view.path("children").get(0), "actual_total")).isEqualTo(150);
    for (JsonNode row : rpc(planner, "read_costs", scope().put("from", today.minusDays(1).toString()).put("to", today.toString()))
        .path("orders")) {
      if (row.path("id").asString().equals(loose.path("id").asString())) {
        assertThat(row.path("parent_number").asString()).isEqualTo(parent.path("number").asString());
        assertThat(amount(row, "actual_total")).isEqualTo(150);
      } else {
        assertThat(amount(row, "actual_total")).isEqualTo(200);
      }
    }
    // Sans le droit des rapports, les montants ne sont pas rendus.
    JsonNode masked = rpc(technician, "read_order_tree", scope().put("id", parent.path("id").asString()));
    assertThat(masked.path("tree_costs").isNull()).isTrue();
    assertThat(masked.path("children").get(0).path("actual_total").isNull()).isTrue();

    // Planification : le sous-ordre daté hors de l'ordre supérieur est signalé ; pas de faux conflit d'équipement entre eux.
    rpc(planner, "schedule_order", versioned(attached).put("planned_start", today.plusDays(11).toString())
        .put("planned_end", today.plusDays(13).toString()));
    JsonNode planning = rpc(planner, "read_planning", scope().put("from", today.toString()).put("to", today.plusDays(30).toString()));
    boolean outside = false, overlap = false;
    for (JsonNode c : planning.path("conflicts")) {
      if (c.path("kind").asString().equals("outside_parent")
          && c.path("order_number").asString().equals(loose.path("number").asString())) outside = true;
      if (c.path("kind").asString().equals("equipment_overlap")) overlap = true;
    }
    assertThat(outside).isTrue();
    assertThat(overlap).isFalse();
    for (JsonNode o : planning.path("orders")) {
      if (o.path("id").asString().equals(loose.path("id").asString())) {
        assertThat(o.path("parent_number").asString()).isEqualTo(parent.path("number").asString());
      }
    }

    // Paramètre : bornes, réduction refusée tant qu'un sous-ordre ouvert dépasse, 1 désactive la fonction.
    assertThat(rpc(planner, "read_setup", scope()).path("settings").path("order_max_depth").asInt()).isEqualTo(3);
    assertRefusal("QG050", () -> rpc(planner, "save_settings", request().put("order_max_depth", 6).put("expected_version", settingsVersion())));
    assertRefusal("QG050", () -> rpc(planner, "save_settings", request().put("order_max_depth", 1).put("expected_version", settingsVersion())));
    rpc(planner, "set_order_parent", versioned(reload(loose)).put("reason", "Détaché pour désactiver"));
    JsonNode settings = rpc(planner, "save_settings", request().put("order_max_depth", 1).put("expected_version", settingsVersion()))
        .path("settings");
    assertThat(settings.path("order_max_depth").asInt()).isEqualTo(1);
    assertRefusal("QG050", () -> sub(reload(parent), "Fonction désactivée"));

    // Autre société : ni lecture ni écriture.
    ObjectNode abroad = JSON.createObjectNode().put("expected_tenant_id", other);
    assertRefusal("42501", () -> rpc(stranger, "read_order_tree", abroad.deepCopy().put("id", parent.path("id").asString())));
    assertRefusal("42501", () -> rpc(stranger, "create_sub_order", abroad.deepCopy().put("request_id", uuid())
        .put("parent_id", parent.path("id").asString()).put("title", "Intrus")));
    assertThat(observe("SELECT count(*) FROM eam_work_orders WHERE tenant_id='" + other + "'")).isEqualTo("0");
    // Écriture directe du lien refusée aux utilisateurs.
    try (Connection c = connection(planner); var s = c.createStatement()) {
      assertThatThrownBy(() -> s.execute("UPDATE eam_work_orders SET parent_id=NULL"))
          .isInstanceOfSatisfying(SQLException.class, e -> assertThat(e.getSQLState()).isEqualTo("42501"));
    }
  }

  @Test
  @DisplayName("V464 : liste des ordres, retard, période prévue, coût prévu et opérations")
  void listeDesOrdres() throws Exception {
    JsonNode late = direct("En retard"), planned = released(direct("Planifié")), bare = direct("Sans date");
    execute("UPDATE eam_work_orders SET planned_start=current_date-5,planned_end=current_date-3 WHERE id='" + late.path("id").asString() + "'");
    execute("UPDATE eam_work_orders SET planned_start=current_date+2,planned_end=current_date+4 WHERE id='" + planned.path("id").asString() + "'");

    JsonNode onlyLate = rpc(planner, "read_orders", scope().put("late", true));
    assertThat(onlyLate.path("total").asInt()).isEqualTo(1);
    assertThat(onlyLate.path("orders").get(0).path("id").asString()).isEqualTo(late.path("id").asString());
    assertThat(reload(late).path("late").asBoolean()).isTrue();
    assertThat(reload(planned).path("late").asBoolean()).isFalse();
    assertThat(reload(bare).path("late").asBoolean()).isFalse();

    // Période sur les dates prévues : recoupement, et un ordre sans date prévue n'y entre pas.
    JsonNode window = rpc(planner, "read_orders", scope().put("planned_from", today.plusDays(4).toString()).put("planned_to", today.plusDays(30).toString()));
    assertThat(window.path("total").asInt()).isEqualTo(1);
    assertThat(window.path("orders").get(0).path("id").asString()).isEqualTo(planned.path("id").asString());
    assertThat(rpc(planner, "read_orders", scope().put("planned_from", today.plusDays(5).toString())).path("total").asInt()).isZero();
    assertThat(rpc(planner, "read_orders", scope().put("planned_to", today.minusDays(4).toString())).path("total").asInt()).isEqualTo(1);

    // Coût prévu : vide tant que rien n'est prévu, renseigné dès qu'une opération l'est.
    assertThat(reload(bare).path("planned_cost").isNull()).isTrue();
    assertThat(reload(planned).path("planned_cost").isNull()).isFalse();

    JsonNode operations = reload(planned).path("operations");
    assertThat(operations).hasSize(1);
    assertThat(operations.get(0).path("description").asString()).isEqualTo("Étape 1");
    assertThat(operations.get(0).path("done").asBoolean()).isFalse();
    assertThat(reload(bare).path("operations")).isEmpty();
    done(reload(planned));
    JsonNode after = reload(planned).path("operations").get(0);
    assertThat(after.path("done").asBoolean()).isTrue();
    assertThat(new java.math.BigDecimal(after.path("actual_hours").asString()).intValue()).isEqualTo(1);

    assertRefusal("22023", () -> rpc(planner, "read_orders", scope().put("late", "oui")));
    // Isolation : l'autre société ne voit aucun de ces ordres.
    assertThat(rpc(stranger, "read_orders", JSON.createObjectNode().put("expected_tenant_id", other).put("late", true)).path("total").asInt()).isZero();
  }

  @Test
  @DisplayName("V465 : planification, réalisé à côté du prévu et ordres terminés à la demande")
  void planificationReel() throws Exception {
    JsonNode order = released(direct("Prévu et réalisé"));
    String id = order.path("id").asString();
    execute("UPDATE eam_work_orders SET planned_start=current_date,planned_end=current_date+1 WHERE id='" + id + "'");
    ObjectNode window = scope().put("from", today.minusDays(2).toString()).put("to", today.plusDays(5).toString());

    JsonNode before = planned(rpc(planner, "read_planning", window), "orders", id);
    assertThat(before.path("actual_start").isNull()).isTrue();
    assertThat(amount(before, "actual_hours")).isZero();
    assertThat(rpc(planner, "read_planning", window).path("done_orders")).isEmpty();

    // Une confirmation de temps donne le réalisé : jour travaillé et heures.
    JsonNode confirmed = done(reload(order));
    JsonNode during = planned(rpc(planner, "read_planning", window), "orders", id);
    assertThat(during.path("actual_start").asString()).isEqualTo(today.toString());
    assertThat(during.path("actual_end").asString()).isEqualTo(today.toString());
    assertThat(amount(during, "actual_hours")).isEqualTo(1);

    // Clôturé : il quitte les ordres ouverts (charge, conflits) et ne revient que sur demande.
    rpc(planner, "close_technical", closing(reload(confirmed)));
    JsonNode closed = rpc(planner, "read_planning", window);
    assertThat(planned(closed, "orders", id)).isNull();
    assertThat(closed.path("done_orders")).isEmpty();
    JsonNode withDone = rpc(planner, "read_planning", window.deepCopy().put("with_done", true));
    JsonNode finished = planned(withDone, "done_orders", id);
    assertThat(finished.path("status").asString()).isEqualTo("technically_closed");
    assertThat(finished.path("actual_start").asString()).isEqualTo(today.toString());
    assertThat(amount(finished, "planned_hours")).isEqualTo(2);

    // Hors fenêtre par le prévu comme par le réalisé : absent.
    assertThat(rpc(planner, "read_planning", scope().put("from", today.plusDays(10).toString()).put("to", today.plusDays(20).toString())
        .put("with_done", true)).path("done_orders")).isEmpty();
    assertRefusal("22023", () -> rpc(planner, "read_planning", window.deepCopy().put("with_done", "oui")));
    // Isolation : l'autre société ne voit pas cet ordre terminé.
    assertThat(rpc(stranger, "read_planning", JSON.createObjectNode().put("expected_tenant_id", other).put("from", today.minusDays(2).toString())
        .put("to", today.plusDays(5).toString()).put("with_done", true)).path("done_orders")).isEmpty();
  }

  private static JsonNode planned(JsonNode planning, String list, String id) {
    for (JsonNode row : planning.path(list)) if (id.equals(row.path("id").asString())) return row;
    return null;
  }

  private int settingsVersion() {
    return Integer.parseInt(observe("SELECT coalesce((SELECT version FROM eam_settings WHERE tenant_id='" + tenant + "'),0)"));
  }

  private static int amount(JsonNode row, String field) { return new java.math.BigDecimal(row.path(field).asString()).intValue(); }

  @Test
  @DisplayName("E4 : écritures simultanées, ni boucle ni ordre supérieur clôturé avec un sous-ordre ouvert, sans interblocage")
  void concurrence() throws Exception {
    for (int round = 0; round < 4; round++) {
      // Deux ordres rattachés l'un sous l'autre au même instant : un seul rattachement passe.
      JsonNode a = direct("Croisé A" + round), b = direct("Croisé B" + round);
      assertThat(together(attach(a, b), attach(b, a))).as("rattachements croisés").containsExactlyInAnyOrder("ok", "QG050");
      assertThat(observe("SELECT count(*) FROM eam_work_orders WHERE id IN ('" + a.path("id").asString() + "','"
          + b.path("id").asString() + "') AND parent_id IS NOT NULL")).isEqualTo("1");
    }

    // Anneau de quatre ordres : B sous C et D sous A existent ; « A sous B » et « C sous D », chacun valable seul, fermeraient
    // la boucle ensemble. Les deux écritures ne touchent aucun ordre commun : seul le verrou de l'arborescence les départage.
    rpc(planner, "save_settings", request().put("order_max_depth", 5).put("expected_version", settingsVersion()));
    for (int round = 0; round < 4; round++) {
      JsonNode a = direct("Anneau A" + round), b = direct("Anneau B" + round), c = direct("Anneau C" + round), d = direct("Anneau D" + round);
      rpc(planner, "set_order_parent", versioned(b).put("parent_id", c.path("id").asString()).put("reason", "Préparation"));
      rpc(planner, "set_order_parent", versioned(d).put("parent_id", a.path("id").asString()).put("reason", "Préparation"));
      assertThat(together(attach(a, b), attach(c, d))).as("anneau").containsExactlyInAnyOrder("ok", "QG050");
      assertThat(observe("WITH RECURSIVE up(id,parent_id,n) AS (SELECT id,parent_id,0 FROM eam_work_orders WHERE id='"
          + a.path("id").asString() + "' UNION ALL SELECT w.id,w.parent_id,up.n+1 FROM eam_work_orders w JOIN up ON w.id=up.parent_id"
          + " WHERE up.n<8) SELECT (max(n)<8)::text FROM up")).as("chaîne finie, sans boucle").isEqualTo("true");
    }

    // Clôture technique de l'ordre supérieur pendant la création d'un sous-ordre : l'une des deux est refusée.
    for (int round = 0; round < 4; round++) {
      JsonNode finished = done(released(direct("Clôture " + round)));
      String id = finished.path("id").asString();
      assertThat(together(() -> rpc(planner, "close_technical", closing(finished)), () -> sub(finished, "Tardif")))
          .as("clôture et sous-ordre").containsExactlyInAnyOrder("ok", "QG050");
      assertThat(observe("SELECT count(*) FROM eam_work_orders p WHERE p.id='" + id + "' AND p.status='technically_closed'"
          + " AND EXISTS (SELECT 1 FROM eam_work_orders c WHERE c.parent_id=p.id AND c.status IN ('draft','released','in_progress'))"))
          .isEqualTo("0");
    }
  }

  @Test
  @DisplayName("V463 : la nomenclature d'un équipement s'enregistre sur la version lue, jamais par-dessus la saisie d'un autre")
  void nomenclatureVersionnee() throws Exception {
    String filter = uuid(), seal = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name) VALUES ('" + filter + "','" + tenant + "','FILTRE','Filtre');"
        + "INSERT INTO items(id,tenant_id,code,name) VALUES ('" + seal + "','" + tenant + "','JOINT','Joint')");
    JsonNode sheet = rpc(planner, "read_equipment_detail", scope().put("id", equipment));
    assertThat(sheet.path("bom_version").asInt()).isZero();

    // Sans version, l'écriture est refusée : un ancien écran ne peut plus écraser en silence.
    assertRefusal("22023", () -> rpc(planner, "save_bom", bom(filter, 2)));
    JsonNode first = rpc(planner, "save_bom", bom(filter, 2).put("expected_version", 0));
    assertThat(first.path("bom_version").asInt()).isEqualTo(1);
    assertThat(first.path("bom").size()).isEqualTo(1);

    // Une seconde personne partie de la version 0 est refusée, et la nomenclature de la première reste.
    assertRefusal("40001", () -> rpc(approver, "save_bom", bom(seal, 5).put("expected_version", 0)));
    JsonNode kept = rpc(planner, "read_equipment_detail", scope().put("id", equipment));
    assertThat(kept.path("bom_version").asInt()).isEqualTo(1);
    assertThat(kept.path("bom").get(0).path("item_code").asString()).isEqualTo("FILTRE");
    // La lecture par code rend la même version.
    assertThat(rpc(planner, "read_equipment_detail", scope().put("code", kept.path("equipment").path("code").asString()))
        .path("bom_version").asInt()).isEqualTo(1);

    // Rechargée, elle enregistre ; un refus (article cité deux fois) ne consomme pas de version.
    ObjectNode twice = bom(seal, 5).put("expected_version", 1);
    ((tools.jackson.databind.node.ArrayNode) twice.path("lines")).add(JSON.createObjectNode().put("item_id", seal).put("quantity", 1));
    assertRefusal("QG050", () -> rpc(approver, "save_bom", twice));
    assertThat(rpc(approver, "save_bom", bom(seal, 5).put("expected_version", 1)).path("bom_version").asInt()).isEqualTo(2);

    // Deux enregistrements au même instant depuis la même version : un seul passe.
    assertThat(together(() -> rpc(planner, "save_bom", bom(filter, 1).put("expected_version", 2)),
        () -> rpc(approver, "save_bom", bom(seal, 9).put("expected_version", 2)))).containsExactlyInAnyOrder("ok", "40001");
    assertThat(rpc(planner, "read_equipment_detail", scope().put("id", equipment)).path("bom_version").asInt()).isEqualTo(3);
    // L'autre société ne lit ni n'écrit cette nomenclature.
    assertRefusal("42501", () -> rpc(stranger, "save_bom", JSON.createObjectNode().put("expected_tenant_id", other)
        .put("request_id", uuid()).put("equipment_id", equipment).put("expected_version", 3).set("lines", JSON.createArrayNode())));
  }

  private ObjectNode bom(String item, int quantity) {
    ObjectNode data = request().put("equipment_id", equipment);
    data.putArray("lines").add(JSON.createObjectNode().put("item_id", item).put("quantity", quantity));
    return data;
  }

  private interface Write { void run() throws Exception; }

  private Write attach(JsonNode order, JsonNode parent) {
    return () -> rpc(planner, "set_order_parent", versioned(order).put("parent_id", parent.path("id").asString()).put("reason", "Simultané"));
  }

  /** Lance les deux écritures au même signal ; rend « ok » ou le code de refus de chacune. Un interblocage (40P01) ferait échouer. */
  private static java.util.List<String> together(Write first, Write second) throws Exception {
    java.util.concurrent.CountDownLatch start = new java.util.concurrent.CountDownLatch(1);
    java.util.function.Function<Write, java.util.concurrent.CompletableFuture<String>> launch = write ->
        java.util.concurrent.CompletableFuture.supplyAsync(() -> {
          try {
            start.await();
            write.run();
            return "ok";
          } catch (SQLException refused) {
            return refused.getSQLState();
          } catch (Exception other) {
            return other.toString();
          }
        });
    var one = launch.apply(first);
    var two = launch.apply(second);
    start.countDown();
    return java.util.List.of(one.get(60, java.util.concurrent.TimeUnit.SECONDS), two.get(60, java.util.concurrent.TimeUnit.SECONDS));
  }

  private JsonNode direct(String title) throws Exception {
    return rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", title)).path("order");
  }

  private JsonNode sub(JsonNode parent, String title) throws Exception {
    return rpc(planner, "create_sub_order", request().put("parent_id", parent.path("id").asString()).put("title", title)).path("order");
  }

  /** Ordre préparé (une opération), libéré par une seconde personne. */
  private JsonNode released(JsonNode order) throws Exception {
    ObjectNode preparation = versioned(order);
    preparation.putArray("operations").add(JSON.createObjectNode().put("description", "Étape 1").put("planned_hours", 2));
    return rpc(approver, "release_order", versioned(rpc(planner, "save_order", preparation).path("order"))).path("order");
  }

  private JsonNode done(JsonNode order) throws Exception {
    return rpc(planner, "confirm", versioned(order).put("hours", 1).put("final", true)).path("order");
  }

  private ObjectNode closing(JsonNode order) {
    return versioned(order).put("closing_notes", "Fait").put("equipment_condition", "serviceable");
  }

  private JsonNode reload(JsonNode order) throws Exception {
    for (JsonNode row : rpc(planner, "read_orders", scope()).path("orders")) {
      if (row.path("id").asString().equals(order.path("id").asString())) return row;
    }
    throw new AssertionError("Ordre absent de la liste");
  }

  private JsonNode tree(JsonNode order) throws Exception {
    return rpc(planner, "read_order_tree", scope().put("id", order.path("id").asString()));
  }

  private int totalActual() throws Exception {
    int sum = 0;
    for (JsonNode row : rpc(planner, "read_costs", scope().put("from", today.minusDays(1).toString()).put("to", today.toString()))
        .path("orders")) sum += amount(row, "actual_total");
    return sum;
  }

  /** Coût réel posé par l'administrateur de la base : des heures à un taux figé. */
  private void labour(JsonNode order, int hours, int rate) {
    execute("INSERT INTO eam_confirmations(tenant_id,work_order_id,work_date,hours,technician_name,created_by,created_by_name,hourly_rate)"
        + " VALUES ('" + tenant + "','" + order.path("id").asString() + "',current_date," + hours + ",'Awa','" + planner
        + "','Préparateur'," + rate + ")");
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
    execute("INSERT INTO tenants(id,name) VALUES ('" + id + "','Maintenance " + id.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, id);
  }

  private static void execute(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String observe(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static String uuid() { return UUID.randomUUID().toString(); }
}
