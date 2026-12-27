package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.DayOfWeek;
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
 * Maintenance après MVP, lot E6 (V443) : équipes, cycles de rotation, disponibilité des personnes (congés et fériés RH),
 * capacité nette des postes, avertissement ou blocage à l'affectation. La Maintenance ne voit jamais le motif d'une absence.
 */
class MaintenanceEquipesIT {
  private static final String DB = "qerp_it_maintenance_equipes";
  private static final ObjectMapper JSON = new ObjectMapper();
  private static final String MOTIF = "Motif confidentiel E6", TYPE = "Absence medicale secrete";
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), approver = uuid(), technician = uuid(), colleague = uuid();
  private String equipment;
  /** Premier jour du cycle : le 5 du mois prochain, pour que D-1 à D+5 restent dans le même mois (congés RH mensuels). */
  private final LocalDate d = LocalDate.now().plusMonths(1).withDayOfMonth(5);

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
    profile(colleague, tenant, "Issa Collègue", "maintenance_technician");
    equipment = equipment(planner, tenant, "Broyeur");
  }

  @Test
  @DisplayName("E6 : cycle 2/2 à 12 h, capacité = somme des membres, congé jour et heures, férié RH, poste sans équipe inchangé")
  void cycleEtCapacite() throws Exception {
    String wc = workCenter("EQ1", 8, 1), oldWc = workCenter("OLD", 8, 2);
    String rotation = rpc(planner, "save_rotation", request().put("code", "R22").put("name", "Deux jours, deux jours")
        .set("day_hours", JSON.valueToTree(new double[] {12, 12, 0, 0}))).path("rotation").path("id").asString();
    String awa = employee(tenant, "E6-001", "Awa", technician), issa = employee(tenant, "E6-002", "Issa", null);
    ObjectNode crew = request().put("code", "A").put("name", "Équipe A").put("work_center_id", wc).put("rotation_id", rotation)
        .put("cycle_start", d.toString());
    crew.putArray("members").add(member(awa, d.minusDays(10), null)).add(member(issa, d.minusDays(10), null));
    rpc(planner, "save_crew", crew);

    leave(awa, "day", d.plusDays(1), d.plusDays(1), 1);
    leave(issa, "hour", d, d, 4);
    execute("INSERT INTO hr_public_holidays(tenant_id,label,holiday_date) VALUES ('" + tenant + "','Fête E6','" + d.plusDays(4) + "')");

    JsonNode days = capacity(wc, d.minusDays(1), d.plusDays(5));
    // D-1 : jour 4 du cycle (modulo positif) = repos ; D : 12 + (12 - 4) ; D+1 : Awa absente ; D+2, D+3 repos ;
    // D+4 : férié RH retiré par défaut ; D+5 : 24.
    assertThat(capacities(days)).containsExactly("0", "20", "12", "0", "0", "0", "24");

    // Le poste sans équipe garde l'ancienne règle, férié RH compris (aucun changement sans équipe).
    JsonNode old = capacity(oldWc, d.minusDays(1), d.plusDays(5));
    for (int i = 0; i < 7; i++) {
      DayOfWeek dow = d.minusDays(1).plusDays(i).getDayOfWeek();
      String expected = dow == DayOfWeek.SATURDAY || dow == DayOfWeek.SUNDAY ? "0" : "16";
      assertThat(trim(old.get(i).path("capacity").asString())).as("poste sans équipe, jour %d", i).isEqualTo(expected);
    }

    // Réglage : fériés RH non retirés (sites qui travaillent les jours fériés).
    rpc(planner, "save_settings", request().put("expected_version", settingsVersion()).put("hr_holidays_off", false));
    assertThat(capacities(capacity(wc, d.plusDays(4), d.plusDays(4)))).containsExactly("24");

    // Équipe active sans membre ce jour-là : capacité nulle, jamais l'effectif du poste.
    execute("UPDATE eam_crew_members SET valid_to='" + d.plusDays(4) + "' WHERE tenant_id='" + tenant + "'");
    assertThat(capacities(capacity(wc, d.plusDays(5), d.plusDays(5)))).containsExactly("0");

    // Calendrier mensuel : états sans motif.
    JsonNode calendar = rpc(planner, "read_crew_calendar", scope().put("crew_id", crewId("A")).put("month", d.toString().substring(0, 7)));
    assertThat(calendar.toString()).doesNotContain(MOTIF).doesNotContain(TYPE);
    JsonNode awaDays = calendar.path("members").get(0).path("days");
    assertThat(awaDays.get(d.getDayOfMonth()).path("state").asString()).isEqualTo("absent");
    assertThat(awaDays.get(d.getDayOfMonth() + 1).path("state").asString()).isEqualTo("rest");
    assertRefusal("42501", () -> rpc(technician, "read_crew_calendar", scope().put("crew_id", crewId("A"))
        .put("month", d.toString().substring(0, 7))));
  }

  @Test
  @DisplayName("E6 : une personne dans une seule équipe à une date ; salarié d'une autre société refusé ; lecture réservée")
  void chevauchementEtIsolation() throws Exception {
    String wc = workCenter("EQ2", 8, 1);
    String awa = employee(tenant, "E6-101", "Awa", null), foreign = employee(other, "E6-102", "Autre", null);
    ObjectNode a = request().put("code", "A").put("name", "Équipe A").put("work_center_id", wc);
    a.putArray("members").add(member(awa, d, d.plusDays(9)));
    rpc(planner, "save_crew", a);

    ObjectNode b = request().put("code", "B").put("name", "Équipe B").put("work_center_id", wc);
    b.putArray("members").add(member(awa, d.plusDays(9), null));
    assertRefusal("QG050", () -> rpc(planner, "save_crew", b));
    ObjectNode b2 = request().put("code", "B").put("name", "Équipe B").put("work_center_id", wc);
    b2.putArray("members").add(member(awa, d.plusDays(10), null));
    rpc(planner, "save_crew", b2);

    ObjectNode c = request().put("code", "C").put("name", "Équipe C").put("work_center_id", wc);
    c.putArray("members").add(member(foreign, d, null));
    assertRefusal("QG050", () -> rpc(planner, "save_crew", c));
    assertRefusal("QG050", () -> rpc(planner, "save_rotation", request().put("code", "VIDE").put("name", "Sans travail")
        .set("day_hours", JSON.valueToTree(new int[] {0, 0}))));
    assertRefusal("42501", () -> rpc(technician, "read_crews", scope()));
    assertRefusal("42501", () -> rpc(technician, "save_crew", request().put("code", "X").put("name", "X").put("work_center_id", wc)));
    assertThat(observe("SELECT count(*) FROM eam_crew_members WHERE tenant_id='" + tenant + "'")).isEqualTo("2");
  }

  @Test
  @DisplayName("E6 : affectation un jour d'absence : avertissement, puis blocage si la société le choisit ; Mes travaux et choix du technicien sans motif")
  void avertissementEtBlocage() throws Exception {
    String wc = workCenter("EQ3", 8, 1);
    String awa = employee(tenant, "E6-201", "Awa", technician);
    ObjectNode crew = request().put("code", "A").put("name", "Équipe A").put("work_center_id", wc);
    crew.putArray("members").add(member(awa, d.minusDays(30), null));
    rpc(planner, "save_crew", crew);
    LocalDate weekday = d.with(DayOfWeek.WEDNESDAY).isBefore(d) ? d.with(DayOfWeek.WEDNESDAY).plusWeeks(1) : d.with(DayOfWeek.WEDNESDAY);
    if (weekday.getMonth() != d.getMonth()) weekday = weekday.minusWeeks(1);
    leave(awa, "day", weekday, weekday, 1);

    JsonNode order = releasedOrder(2);
    String id = order.path("id").asString();
    String op1 = order.path("operations").get(0).path("id").asString(), op2 = order.path("operations").get(1).path("id").asString();
    execute("UPDATE eam_work_order_operations SET scheduled_on='" + weekday + "' WHERE work_order_id='" + id + "'");

    JsonNode assigned = rpc(planner, "assign_operation", versioned(fresh(id)).put("operation_id", op1).put("user_id", technician));
    assertThat(assigned.path("availability").path("state").asString()).isEqualTo("absent");
    assertThat(assigned.path("availability").path("day").asString()).isEqualTo(weekday.toString());
    assertThat(assigned.toString()).doesNotContain(MOTIF).doesNotContain(TYPE);

    JsonNode people = rpc(planner, "read_technicians", scope().put("day", weekday.toString())).path("technicians");
    people.forEach(p -> {
      if (p.path("id").asString().equals(technician)) assertThat(p.path("availability").asString()).isEqualTo("absent");
      if (p.path("id").asString().equals(colleague)) assertThat(p.path("availability").asString()).isEqualTo("unknown");
    });
    // Sans droit de planifier, aucune disponibilité n'est renvoyée.
    rpc(technician, "read_technicians", scope().put("day", weekday.toString())).path("technicians")
        .forEach(p -> assertThat(p.has("availability")).isFalse());

    JsonNode mine = rpc(technician, "read_my_work", scope()).path("items");
    assertThat(mine.get(0).path("availability").asString()).isEqualTo("absent");
    assertThat(mine.toString()).doesNotContain(MOTIF).doesNotContain(TYPE);

    rpc(planner, "save_settings", request().put("expected_version", settingsVersion()).put("block_unavailable_assignment", true));
    assertRefusal("QG050", () -> rpc(planner, "assign_operation", versioned(fresh(id)).put("operation_id", op2).put("user_id", technician)));
    // Un collègue sans dossier salarié reste affectable : disponibilité inconnue, ni avertissement ni blocage.
    JsonNode other = rpc(planner, "assign_operation", versioned(fresh(id)).put("operation_id", op2).put("user_id", colleague));
    assertThat(other.path("availability").path("state").asString()).isEqualTo("unknown");
  }

  @Test
  @DisplayName("V489 : charge par personne du poste ; même total que le poste, présence inconnue hors équipe, réservée au planificateur")
  void chargeParPersonne() throws Exception {
    String wc = workCenter("EQ4", 8, 1);
    String awa = employee(tenant, "E6-301", "Awa", technician);
    String rotation = rpc(planner, "save_rotation", request().put("code", "R10").put("name", "Dix heures")
        .set("day_hours", JSON.valueToTree(new int[] {10}))).path("rotation").path("id").asString();
    ObjectNode crew = request().put("code", "A").put("name", "Équipe A").put("work_center_id", wc).put("rotation_id", rotation).put("cycle_start", d.toString());
    crew.putArray("members").add(member(awa, d, null));
    rpc(planner, "save_crew", crew);

    JsonNode order = releasedOrder(3);
    String id = order.path("id").asString();
    execute("UPDATE eam_work_order_operations SET scheduled_on='" + d + "',work_center_id='" + wc + "' WHERE work_order_id='" + id + "'");
    String[] workers = {technician, colleague};
    for (int i = 0; i < workers.length; i++) {
      rpc(planner, "assign_operation", versioned(fresh(id)).put("operation_id", order.path("operations").get(i).path("id").asString()).put("user_id", workers[i]));
    }

    ObjectNode window = scope().put("work_center_id", wc).put("from", d.minusDays(1).toString()).put("to", d.toString());
    JsonNode r = rpc(planner, "read_center_people", window);
    JsonNode member = r.path("people").get(0), outside = r.path("people").get(1);
    assertThat(r.path("people").size()).isEqualTo(2);
    assertThat(member.path("in_crew").asBoolean()).isTrue();
    assertThat(outside.path("in_crew").asBoolean()).isFalse();
    // La veille, Awa n'est pas encore dans l'équipe : présence inconnue, jamais zéro.
    assertThat(member.path("days").get(0).path("capacity").isNull()).isTrue();
    assertThat(member.path("days").get(1).path("capacity").asDouble()).isEqualTo(10);
    assertThat(member.path("days").get(1).path("load").asDouble()).isEqualTo(2);
    assertThat(outside.path("days").get(1).path("capacity").isNull()).isTrue();
    assertThat(outside.path("days").get(1).path("load").asDouble()).isEqualTo(2);
    // Une personne ou personne : la somme rejoint la charge du poste.
    assertThat(r.path("unassigned").asDouble()).isEqualTo(2);
    assertThat(capacity(wc, d, d).get(0).path("load").asDouble()).isEqualTo(6);

    assertRefusal("22023", () -> rpc(planner, "read_center_people", scope().put("work_center_id", wc).put("from", d.toString()).put("to", d.plusDays(187).toString())));
    assertRefusal("42501", () -> rpc(technician, "read_center_people", window));
    assertRefusal("42501", () -> rpc(planner, "read_center_people", scope().put("work_center_id", uuid())));
  }

  @Test
  @DisplayName("V508 : l'équipe apporte ses jours de montée et de descente ; cycle créé une fois, repris ensuite ; état de chaque jour")
  void monteeEtDescenteAuChoix() throws Exception {
    String wc = workCenter("EQ508", 8, 1);
    String awa = employee(tenant, "E6-508", "Aïcha", null);
    int[] hours = {12, 12, 0};
    ObjectNode a = request().put("code", "M508A").put("name", "Équipe montée A").put("work_center_id", wc).put("cycle_start", d.toString());
    a.putObject("cycle").put("name", "2/1 à 12 h").set("day_hours", JSON.valueToTree(hours));
    a.putArray("members").add(member(awa, d, null));
    String first = rpc(planner, "save_crew", a).path("crew").path("rotation_id").asString();
    ObjectNode b = request().put("code", "M508B").put("name", "Équipe montée B").put("work_center_id", wc).put("cycle_start", d.plusDays(2).toString()).put("headcount", 2);
    b.putObject("cycle").put("name", "autre nom").set("day_hours", JSON.valueToTree(hours));
    assertThat(rpc(planner, "save_crew", b).path("crew").path("rotation_id").asString()).isEqualTo(first);

    JsonNode r = rpc(planner, "read_center_people", scope().put("work_center_id", wc).put("from", d.minusDays(1).toString()).put("to", d.plusDays(2).toString()));
    assertThat(r.path("crews").size()).isEqualTo(2);
    assertThat(r.path("crews").get(0).path("days").findValuesAsString("state")).containsExactly("rest", "work", "work", "rest");
    JsonNode days = r.path("people").get(0).path("days");
    assertThat(days.findValuesAsString("state")).containsExactly("outside", "work", "work", "rest");
    assertThat(days.get(0).path("capacity").isNull()).isTrue();
    assertThat(days.get(3).path("capacity").asDouble()).isZero();

    // Un cycle invalide refuse l'équipe entière : ni cycle ni équipe créés.
    ObjectNode bad = request().put("code", "M508C").put("name", "Équipe montée C").put("work_center_id", wc).put("cycle_start", d.toString());
    bad.putObject("cycle").put("name", "vide").set("day_hours", JSON.valueToTree(new int[] {0, 0}));
    assertRefusal("QG050", () -> rpc(planner, "save_crew", bad));
    assertRefusal("22023", () -> rpc(planner, "save_crew", request().put("code", "M508D").put("name", "D").put("work_center_id", wc).put("cycle", "x")));
    assertRefusal("42501", () -> rpc(technician, "save_crew", a.deepCopy().put("request_id", uuid()).put("code", "M508E")));
  }

  @Test
  @DisplayName("V506 : technicien choisi par matricule et poste, même sans compte ; affectation, confirmation, charge et heures le suivent")
  void technicienSansCompte() throws Exception {
    String wc = workCenter("EQ7", 8, 1);
    String salif = employee(tenant, "E6-701", "Salif", null), hors = employee(tenant, "E6-702", "Fatou", null);
    String ailleurs = employee(other, "E6-703", "Étranger", null);
    LocalDate today = LocalDate.now();
    ObjectNode crew = request().put("code", "ELEC").put("name", "Électriciens").put("work_center_id", wc);
    crew.putArray("members").add(member(salif, today.minusDays(30), null));
    rpc(planner, "save_crew", crew);

    JsonNode row = technicianRow(scope(), salif);
    assertThat(row.path("matricule").asString()).isEqualTo("E6-701");
    assertThat(row.path("name").asString()).isEqualTo("Salif E6");
    assertThat(row.path("work_centers").get(0).path("code").asString()).isEqualTo("EQ7");
    // La charge du jour n'est donnée qu'à qui planifie ; un employé hors équipe n'est pas un technicien.
    assertThat(row.has("load")).isFalse();
    assertThat(technicianRow(scope(), hors)).isNull();

    JsonNode order = releasedOrder(2);
    String id = order.path("id").asString();
    String op1 = order.path("operations").get(0).path("id").asString(), op2 = order.path("operations").get(1).path("id").asString();
    execute("UPDATE eam_work_order_operations SET scheduled_on='" + today + "',work_center_id='" + wc + "' WHERE work_order_id='" + id + "'");
    execute("UPDATE eam_work_orders SET planned_start='" + today + "',planned_end='" + today + "' WHERE id='" + id + "'");
    assertRefusal("QG050", () -> rpc(planner, "assign_operation", versioned(fresh(id)).put("operation_id", op1).put("user_id", hors)));
    assertRefusal("QG050", () -> rpc(planner, "assign_operation", versioned(fresh(id)).put("operation_id", op1).put("user_id", ailleurs)));
    rpc(planner, "assign_operation", versioned(fresh(id)).put("operation_id", op1).put("user_id", salif));
    assertThat(technicianRow(scope().put("day", today.toString()), salif).path("load").asDouble()).isEqualTo(2);
    JsonNode people = rpc(planner, "read_center_people", scope().put("work_center_id", wc).put("from", today.toString()).put("to", today.toString()));
    assertThat(people.path("people").size()).isEqualTo(1);
    assertThat(people.path("people").get(0).path("days").get(0).path("load").asDouble()).isEqualTo(2);
    assertThat(rpc(planner, "read_job_card", scope().put("id", id)).path("assignees").path(op1).asString()).isEqualTo("Salif E6");

    // Le superviseur confirme pour Salif : son nom vient de sa fiche, il ne se tape plus.
    assertRefusal("QG050", () -> rpc(planner, "confirm", versioned(fresh(id)).put("operation_id", op1).put("hours", 1).put("technician_name", "Salif")));
    assertRefusal("QG050", () -> rpc(planner, "confirm", versioned(fresh(id)).put("operation_id", op1).put("hours", 1).put("technician_id", hors)));
    rpc(planner, "confirm", versioned(fresh(id)).put("operation_id", op1).put("hours", 1.5).put("technician_id", salif));
    assertThat(observe("SELECT technician_id||'|'||technician_name FROM eam_confirmations WHERE work_order_id='" + id + "'")).isEqualTo(salif + "|Salif E6");

    // Salif reçoit un compte : son travail passé et prévu le suit, sans reprise.
    execute("UPDATE employees SET user_id='" + colleague + "' WHERE id='" + salif + "'");
    assertThat(rpc(colleague, "read_my_work", scope()).path("items").get(0).path("my_hours").asDouble()).isEqualTo(1.5);
    rpc(planner, "confirm", versioned(fresh(id)).put("operation_id", op2).put("hours", 0.5).put("technician_id", salif));
    int seen = 0;
    for (JsonNode p : rpc(planner, "read_technician_hours", scope().put("months", 3)).path("technicians")) {
      if (!"E6-701".equals(p.path("matricule").asString())) continue;
      seen++;
      assertThat(p.path("total").asDouble()).isEqualTo(2);
    }
    assertThat(seen).isEqualTo(1);
  }

  private JsonNode technicianRow(ObjectNode data, String id) throws Exception {
    for (JsonNode p : rpc(planner, "read_technicians", data).path("technicians")) if (id.equals(p.path("id").asString())) return p;
    return null;
  }

  @Test
  @DisplayName("V505 : rotation 7/7 par effectif, deux équipes qui se relaient ; charge restante répartie sur les jours travaillés, surcharge visible")
  void rotationParEffectifEtCharge() throws Exception {
    String wc = workCenter("EQ5", 8, 1);
    int[] cycle = {12, 12, 12, 12, 12, 12, 12, 0, 0, 0, 0, 0, 0, 0};
    String rotation = rpc(planner, "save_rotation", request().put("code", "R77").put("name", "Sept sur sept")
        .set("day_hours", JSON.valueToTree(cycle))).path("rotation").path("id").asString();
    ObjectNode a = request().put("code", "A").put("name", "Équipe A").put("work_center_id", wc).put("rotation_id", rotation)
        .put("cycle_start", d.toString()).put("headcount", 3);
    rpc(planner, "save_crew", a);
    assertRefusal("QG050", () -> rpc(planner, "save_crew", request().put("code", "Z").put("name", "Zéro").put("work_center_id", wc).put("headcount", 0)));
    // Une seule équipe : sept jours à 36 h, puis rien.
    assertThat(capacities(capacity(wc, d.plusDays(5), d.plusDays(8)))).containsExactly("36", "36", "0", "0");
    // La relève suit le même cycle, décalé de sept jours : le poste est couvert tous les jours.
    rpc(planner, "save_crew", request().put("code", "B").put("name", "Équipe B").put("work_center_id", wc).put("rotation_id", rotation)
        .put("cycle_start", d.plusDays(7).toString()).put("headcount", 2));
    assertThat(capacities(capacity(wc, d.plusDays(5), d.plusDays(8)))).containsExactly("36", "36", "24", "24");
    JsonNode shift = rpc(planner, "read_crew_calendar", scope().put("crew_id", crewId("A")).put("month", d.toString().substring(0, 7))).path("shift");
    assertThat(shift.get(d.getDayOfMonth() - 1).path("hours").asDouble()).isEqualTo(12);
    assertThat(shift.get(d.getDayOfMonth() + 6).path("state").asString()).isEqualTo("rest");
    // Un membre nommé remplace l'effectif de son équipe, il ne s'y ajoute pas.
    String moussa = employee(tenant, "E6-501", "Moussa", technician);
    ObjectNode named = request().put("id", crewId("A")).put("expected_version", 1);
    named.putArray("members").add(member(moussa, d, d));
    rpc(planner, "save_crew", named);
    assertThat(capacities(capacity(wc, d, d.plusDays(1)))).containsExactly("12", "36");

    // Quarante heures, sans jour propre, sur un ordre de D+4 à D+8 : 12 + 12 + 12 + 4, équipes A puis B.
    String id = planned(wc, 40, d.plusDays(4), d.plusDays(8));
    assertThat(loads(capacity(wc, d.plusDays(4), d.plusDays(8)))).containsExactly("12", "12", "12", "4", "0");
    // La fenêtre coupée au milieu garde la même répartition.
    assertThat(loads(capacity(wc, d.plusDays(6), d.plusDays(7)))).containsExactly("12", "4");
    // Dix heures faites : il en reste trente. Un reste déclaré l'emporte.
    JsonNode order = fresh(id);
    String op = order.path("operations").get(0).path("id").asString();
    order = rpc(planner, "confirm", versioned(order).put("operation_id", op).put("hours", 10)).path("order");
    assertThat(loads(capacity(wc, d.plusDays(4), d.plusDays(8)))).containsExactly("12", "12", "6", "0", "0");
    order = rpc(planner, "confirm", versioned(order).put("operation_id", op).put("hours", 2).put("remaining_hours", 5)).path("order");
    assertThat(loads(capacity(wc, d.plusDays(4), d.plusDays(8)))).containsExactly("5", "0", "0", "0", "0");
    rpc(planner, "confirm", versioned(order).put("operation_id", op).put("hours", 5).put("final", true));
    assertThat(loads(capacity(wc, d.plusDays(4), d.plusDays(8)))).containsExactly("0", "0", "0", "0", "0");

    // Ce qui ne tient pas avant la fin reste sur le dernier jour : 12 puis 88 h pour 36 h, la surcharge se voit.
    planned(wc, 100, d.plusDays(2), d.plusDays(3));
    assertThat(loads(capacity(wc, d.plusDays(2), d.plusDays(4)))).containsExactly("12", "88", "0");
    assertThat(rpc(planner, "read_planning", scope().put("from", d.toString()).put("to", d.plusDays(5).toString())).path("conflicts").toString())
        .contains("\"overload\"");
  }

  @Test
  @DisplayName("V505 : la personne affectée charge ses propres jours travaillés ; un ordre dépassé est compté en retard")
  void rotationDeLaPersonneEtRetard() throws Exception {
    String wc = workCenter("EQ6", 8, 1);
    String rotation = rpc(planner, "save_rotation", request().put("code", "R12").put("name", "Un jour sur deux")
        .set("day_hours", JSON.valueToTree(new int[] {12, 0}))).path("rotation").path("id").asString();
    String awa = employee(tenant, "E6-601", "Awa", technician);
    ObjectNode crew = request().put("code", "A").put("name", "Équipe A").put("work_center_id", wc).put("rotation_id", rotation).put("cycle_start", d.toString());
    crew.putArray("members").add(member(awa, d.minusDays(90), null));
    rpc(planner, "save_crew", crew);
    rpc(planner, "save_crew", request().put("code", "B").put("name", "Équipe B").put("work_center_id", wc).put("rotation_id", rotation)
        .put("cycle_start", d.plusDays(1).toString()).put("headcount", 1));
    String id = planned(wc, 20, d, d.plusDays(3));
    assertThat(loads(capacity(wc, d, d.plusDays(3)))).containsExactly("12", "8", "0", "0");
    JsonNode order = fresh(id);
    rpc(planner, "assign_operation", versioned(order).put("operation_id", order.path("operations").get(0).path("id").asString()).put("user_id", technician));
    assertThat(loads(capacity(wc, d, d.plusDays(3)))).containsExactly("12", "0", "8", "0");
    JsonNode person = rpc(planner, "read_center_people", scope().put("work_center_id", wc).put("from", d.toString()).put("to", d.plusDays(3).toString())).path("people").get(0);
    assertThat(loads(person.path("days"))).containsExactly("12", "0", "8", "0");

    LocalDate past = LocalDate.now().minusDays(20);
    execute("UPDATE eam_work_orders SET planned_start='" + past + "',planned_end='" + past + "' WHERE id='" + id + "'");
    JsonNode centers = rpc(planner, "read_planning", scope().put("from", d.toString()).put("to", d.plusDays(3).toString())).path("work_centers");
    for (JsonNode row : centers) if (row.path("work_center_id").asString().equals(wc)) {
      assertThat(row.path("late_hours").asDouble()).isEqualTo(20);
      assertThat(row.path("crews").size()).isEqualTo(2);
      assertThat(loads(row.path("days"))).containsExactly("0", "0", "0", "0");
    }
  }

  /** Ordre libéré d'une opération sans jour propre, prévu du premier au dernier jour. */
  private String planned(String wc, int hours, LocalDate from, LocalDate to) throws Exception {
    String id = releasedOrder(1).path("id").asString();
    execute("UPDATE eam_work_order_operations SET planned_hours=" + hours + ",work_center_id='" + wc + "' WHERE work_order_id='" + id + "'");
    execute("UPDATE eam_work_orders SET planned_start='" + from + "',planned_end='" + to + "' WHERE id='" + id + "'");
    return id;
  }

  private static java.util.List<String> loads(JsonNode days) {
    java.util.List<String> out = new java.util.ArrayList<>();
    days.forEach(x -> out.add(trim(x.path("load").asString())));
    return out;
  }

  private JsonNode capacity(String wc, LocalDate from, LocalDate to) throws Exception {
    JsonNode load = rpc(planner, "read_planning", scope().put("from", from.toString()).put("to", to.toString())).path("work_centers");
    for (JsonNode row : load) if (row.path("work_center_id").asString().equals(wc)) return row.path("days");
    throw new AssertionError("Poste absent du planning");
  }

  private static java.util.List<String> capacities(JsonNode days) {
    java.util.List<String> out = new java.util.ArrayList<>();
    days.forEach(x -> out.add(trim(x.path("capacity").asString())));
    return out;
  }

  private static String trim(String n) { return new java.math.BigDecimal(n).stripTrailingZeros().toPlainString(); }

  private String workCenter(String code, int hours, int headcount) throws Exception {
    return rpc(planner, "save_work_center", request().put("code", code).put("name", "Poste " + code).put("hours_per_day", hours)
        .put("headcount", headcount).put("hourly_rate", 0)).path("work_center").path("id").asString();
  }

  private String crewId(String code) {
    return observe("SELECT id FROM eam_crews WHERE tenant_id='" + tenant + "' AND code='" + code + "'");
  }

  private int settingsVersion() {
    return Integer.parseInt(observe("SELECT coalesce((SELECT version FROM eam_settings WHERE tenant_id='" + tenant + "'),0)"));
  }

  private static ObjectNode member(String employee, LocalDate from, LocalDate to) {
    ObjectNode m = JSON.createObjectNode().put("employee_id", employee).put("valid_from", from.toString());
    if (to != null) m.put("valid_to", to.toString());
    return m;
  }

  private static String employee(String company, String matricule, String name, String user) {
    execute("INSERT INTO hr_movement_references(tenant_id,kind,code,label) SELECT '" + company + "','contract_type','CDI','CDI'"
        + " WHERE NOT EXISTS (SELECT 1 FROM hr_movement_references WHERE tenant_id='" + company + "' AND kind='contract_type' AND code='CDI')");
    String id = uuid();
    execute("INSERT INTO employees(id,tenant_id,matricule,first_name,last_name,contract_type,status,user_id) VALUES ('" + id + "','"
        + company + "','" + matricule + "','" + name + "','E6','CDI','active'," + (user == null ? "NULL" : "'" + user + "'") + ")");
    return id;
  }

  private void leave(String employee, String unit, LocalDate from, LocalDate to, double quantity) {
    String type = uuid();
    execute("INSERT INTO hr_time_types(id,tenant_id,code,label,kind,unit) VALUES ('" + type + "','" + tenant + "','e6-" + type.substring(0, 8)
        + "','" + TYPE + "','leave','" + unit + "')");
    execute("INSERT INTO hr_time_requests(tenant_id,employee_id,type_id,start_date,end_date,quantity,reason,status,created_by) VALUES ('" + tenant
        + "','" + employee + "','" + type + "','" + from + "','" + to + "'," + quantity + ",'" + MOTIF + "','approved','" + planner + "')");
  }

  private JsonNode releasedOrder(int operations) throws Exception {
    JsonNode order = rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", "Révision"))
        .path("order");
    ObjectNode preparation = versioned(order);
    var lines = preparation.putArray("operations");
    for (int i = 1; i <= operations; i++) lines.add(JSON.createObjectNode().put("description", "Étape " + i).put("planned_hours", 2));
    order = rpc(planner, "save_order", preparation).path("order");
    return rpc(approver, "release_order", versioned(order)).path("order");
  }

  private JsonNode fresh(String id) throws Exception {
    return rpc(planner, "read_order", scope().put("id", id)).path("order");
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
