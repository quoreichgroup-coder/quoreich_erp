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
 * Maintenance après MVP, lot E3b (V461) : réclamation de garantie auprès du fournisseur. Lignes proposées depuis les coûts
 * réels de l'ordre, cycle brouillon → envoyée → décision → soldée, pièce à retourner, délai de réclamation, coût net
 * dans les rapports, droit propre, isolation des sociétés.
 */
class MaintenanceReclamationsIT {
  private static final String DB = "qerp_it_maintenance_reclamations";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), approver = uuid(), technician = uuid(), stranger = uuid();
  private final LocalDate today = LocalDate.now();
  private String equipment, supplier;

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
    equipment = equipment(planner, tenant, "Compresseur");
    supplier = supplier(tenant, "Atlas Garant");
  }

  @Test
  @DisplayName("E3b : lignes proposées depuis les coûts réels, envoi, acceptation en partie, retour de pièce, solde, coût net dans les rapports")
  void cycleComplet() throws Exception {
    String warrantyId = save(warranty("supplier", today.minusDays(30), today.plusDays(300)).put("supplier_id", supplier))
        .path("warranty").path("id").asString();
    String order = releasedOrder(equipment);
    costs(order, 200, 3, 50);

    JsonNode proposal = rpc(planner, "read_claim_proposal", scope().put("order_id", order));
    assertThat(proposal.path("claimable").asBoolean()).isTrue();
    assertThat(proposal.path("failure_date").asString()).isEqualTo(today.toString());
    assertThat(proposal.path("claim_deadline").isNull()).isTrue();
    assertThat(proposal.path("warranties").size()).isEqualTo(1);
    assertThat(kinds(proposal.path("warranties").get(0))).containsExactly("parts", "labour");

    JsonNode claim = rpc(planner, "save_warranty_claim", request().put("order_id", order).put("warranty_id", warrantyId)).path("claim");
    assertThat(claim.path("number").asString()).startsWith("RG-" + today.getYear() + "-");
    assertThat(claim.path("status").asString()).isEqualTo("draft");
    assertThat(claim.path("guarantor_name").asString()).isEqualTo("Atlas Garant");
    assertThat(amount(claim, "claimed_total")).isEqualTo(350);
    assertThat(claim.path("granted_total").isNull()).isTrue();
    JsonNode parts = claim.path("lines").get(0), labour = claim.path("lines").get(1);
    assertThat(parts.path("description").asString()).isEqualTo("FILTRE Filtre");
    assertThat(amount(parts, "source_amount")).isEqualTo(200);

    // Brouillon modifiable : pièce à retourner, main-d'œuvre ramenée au taux du fournisseur, ligne libre ajoutée.
    ObjectNode edit = versioned(claim).put("supplier_ref", "SAV-77");
    edit.putArray("lines")
        .add(JSON.createObjectNode().put("id", parts.path("id").asString()).put("description", "FILTRE Filtre").put("quantity", 2)
            .put("claimed_amount", 200).put("return_required", true).put("return_due", today.plusDays(15).toString()))
        .add(JSON.createObjectNode().put("id", labour.path("id").asString()).put("description", "Main-d'œuvre").put("claimed_amount", 120))
        .add(JSON.createObjectNode().put("kind", "other").put("description", "Déplacement").put("claimed_amount", 30));
    claim = rpc(planner, "save_warranty_claim", edit).path("claim");
    assertThat(amount(claim, "claimed_total")).isEqualTo(350);
    assertThat(claim.path("lines").size()).isEqualTo(3);
    // Le montant d'origine reste connu après la modification.
    assertThat(amount(claim.path("lines").get(1), "source_amount")).isEqualTo(150);
    assertThat(claim.path("returns_pending").asInt()).isEqualTo(1);
    // Le retour ne concerne qu'une pièce.
    JsonNode draft = claim;
    ObjectNode wrong = versioned(draft);
    wrong.putArray("lines").add(JSON.createObjectNode().put("id", labour.path("id").asString()).put("description", "Main-d'œuvre")
        .put("claimed_amount", 120).put("return_required", true));
    assertRefusal("QG050", () -> rpc(planner, "save_warranty_claim", wrong));

    claim = rpc(planner, "send_warranty_claim", versioned(claim)).path("claim");
    assertThat(claim.path("status").asString()).isEqualTo("sent");
    JsonNode sent = claim;
    // Envoyée : plus modifiable.
    assertRefusal("QG050", () -> rpc(planner, "save_warranty_claim", versioned(sent).put("note", "Trop tard")));

    ObjectNode decision = versioned(claim).put("decision", "accept");
    decision.putArray("lines")
        .add(JSON.createObjectNode().put("id", parts.path("id").asString()).put("granted_amount", 200))
        .add(JSON.createObjectNode().put("id", labour.path("id").asString()).put("granted_amount", 60));
    claim = rpc(planner, "decide_warranty_claim", decision).path("claim");
    assertThat(claim.path("status").asString()).isEqualTo("partial");
    assertThat(amount(claim, "granted_total")).isEqualTo(260);
    // Accordé, pas encore soldé : montré comme accordé, pas comme récupéré.
    JsonNode row = costRow(order);
    assertThat(amount(row, "warranty_granted")).isEqualTo(260);
    assertThat(amount(row, "warranty_recovered")).isZero();

    claim = rpc(planner, "record_claim_return", versioned(claim).put("line_id", parts.path("id").asString())
        .put("returned_on", today.toString()).put("return_ref", "DHL-123")).path("claim");
    assertThat(claim.path("returns_pending").asInt()).isZero();
    JsonNode decided = claim;
    assertRefusal("QG050", () -> rpc(planner, "record_claim_return", versioned(decided).put("line_id", labour.path("id").asString())
        .put("returned_on", today.toString())));

    assertRefusal("QG050", () -> rpc(planner, "settle_warranty_claim", versioned(decided).put("mode", "payment")));
    claim = rpc(planner, "settle_warranty_claim", versioned(claim).put("mode", "payment").put("reference", "VIR-2041")).path("claim");
    assertThat(claim.path("status").asString()).isEqualTo("settled");
    JsonNode settled = claim;
    assertRefusal("QG050", () -> rpc(planner, "cancel_warranty_claim", versioned(settled).put("reason", "Erreur")));

    // Rapports : le coût réel ne change pas, le remboursement est à part.
    row = costRow(order);
    assertThat(amount(row, "actual_total")).isEqualTo(350);
    assertThat(amount(row, "warranty_recovered")).isEqualTo(260);
    JsonNode points = rpc(planner, "read_trends", scope().put("months", 3)).path("points");
    assertThat(amount(points.get(points.size() - 1).path("costs"), "warranty_recovered")).isEqualTo(260);

    // La maintenance ne poste rien au grand livre pour une réclamation.
    assertThat(observe("SELECT count(*) FROM journal_entries WHERE tenant_id='" + tenant + "'")).isEqualTo("0");
    assertThat(observe("SELECT count(*) FROM eam_events WHERE object_type='warranty_claim' AND object_id='" + claim.path("id").asString() + "'"))
        .isEqualTo("6");
  }

  @Test
  @DisplayName("E3b : garantie du jour de la panne, une réclamation par ordre et par garantie, refus motivé, annulation, deuxième personne, délai")
  void reglesRefusDelai() throws Exception {
    String covered = save(warranty("supplier", today.minusDays(30), today.plusDays(300)).put("supplier_id", supplier))
        .path("warranty").path("id").asString();
    String later = save(warranty("contractor", today.plusDays(1), today.plusDays(90)).put("supplier_id", supplier))
        .path("warranty").path("id").asString();
    String order = releasedOrder(equipment);
    costs(order, 80, 0, 0);

    // Ordre correctif sous garantie sans réclamation : listé ; sans délai, aucun compte de jours.
    JsonNode list = rpc(planner, "read_warranty_claims", scope());
    assertThat(list.path("unclaimed").size()).isEqualTo(1);
    assertThat(list.path("unclaimed").get(0).path("days_left").isNull()).isTrue();
    rpc(planner, "save_settings", request().put("expected_version", settingsVersion()).put("warranty_claim_days", 30));
    assertThat(rpc(planner, "read_warranty_claims", scope()).path("unclaimed").get(0).path("days_left").asInt()).isEqualTo(30);
    assertRefusal("QG050", () -> rpc(planner, "save_settings", request().put("expected_version", settingsVersion())
        .put("warranty_claim_days", 0)));

    // La garantie doit courir le jour de la panne ; un ordre en brouillon ne se réclame pas.
    assertRefusal("QG050", () -> rpc(planner, "save_warranty_claim", request().put("order_id", order).put("warranty_id", later)));
    String draftOrder = preparedOrder(equipment).path("id").asString();
    assertRefusal("QG050", () -> rpc(planner, "save_warranty_claim", request().put("order_id", draftOrder).put("warranty_id", covered)));

    JsonNode claim = rpc(planner, "save_warranty_claim", request().put("order_id", order).put("warranty_id", covered)).path("claim");
    assertThat(claim.path("claim_deadline").asString()).isEqualTo(today.plusDays(30).toString());
    assertRefusal("QG050", () -> rpc(planner, "save_warranty_claim", request().put("order_id", order).put("warranty_id", covered)));
    assertThat(rpc(planner, "read_warranty_claims", scope()).path("unclaimed").size()).isZero();
    assertThat(rpc(planner, "read_warranty_claims", scope().put("order_id", order)).path("claims").size()).isEqualTo(1);

    // Deuxième personne exigée par la société : l'auteur n'enregistre pas la décision.
    rpc(planner, "save_settings", request().put("expected_version", settingsVersion()).put("warranty_claim_second_person", true));
    JsonNode sent = rpc(planner, "send_warranty_claim", versioned(claim)).path("claim");
    assertRefusal("QG050", () -> rpc(planner, "decide_warranty_claim", versioned(sent).put("decision", "accept")));
    String line = sent.path("lines").get(0).path("id").asString();
    ObjectNode tooMuch = versioned(sent).put("decision", "accept");
    tooMuch.putArray("lines").add(JSON.createObjectNode().put("id", line).put("granted_amount", 81));
    assertRefusal("QG050", () -> rpc(approver, "decide_warranty_claim", tooMuch));
    ObjectNode nothing = versioned(sent).put("decision", "accept");
    nothing.putArray("lines").add(JSON.createObjectNode().put("id", line).put("granted_amount", 0));
    assertRefusal("QG050", () -> rpc(approver, "decide_warranty_claim", nothing));
    assertRefusal("QG050", () -> rpc(approver, "decide_warranty_claim", versioned(sent).put("decision", "refuse")));
    JsonNode refused = rpc(approver, "decide_warranty_claim", versioned(sent).put("decision", "refuse")
        .put("reason", "Usure normale selon le fournisseur")).path("claim");
    assertThat(refused.path("status").asString()).isEqualTo("refused");
    assertThat(amount(refused, "granted_total")).isZero();

    // Après un refus, une nouvelle réclamation peut être ouverte ; l'ordre ne revient pas dans la liste des oublis.
    assertThat(rpc(planner, "read_warranty_claims", scope()).path("unclaimed").size()).isZero();
    JsonNode second = rpc(planner, "save_warranty_claim", request().put("order_id", order).put("warranty_id", covered)).path("claim");
    assertRefusal("22023", () -> rpc(planner, "cancel_warranty_claim", versioned(second)));
    JsonNode cancelled = rpc(planner, "cancel_warranty_claim", versioned(second).put("reason", "Saisie en double")).path("claim");
    assertThat(cancelled.path("status").asString()).isEqualTo("cancelled");

    // Acceptation complète sans détail : tout le montant demandé est accordé.
    rpc(planner, "save_settings", request().put("expected_version", settingsVersion()).put("warranty_claim_second_person", false));
    JsonNode third = rpc(planner, "send_warranty_claim", versioned(rpc(planner, "save_warranty_claim",
        request().put("order_id", order).put("warranty_id", covered)).path("claim"))).path("claim");
    JsonNode accepted = rpc(planner, "decide_warranty_claim", versioned(third).put("decision", "accept")).path("claim");
    assertThat(accepted.path("status").asString()).isEqualTo("accepted");
    assertThat(amount(accepted, "granted_total")).isEqualTo(80);

    // Ordre sans coût : aucune ligne proposée, l'envoi est refusé tant qu'aucun montant n'est demandé.
    JsonNode empty = rpc(planner, "save_warranty_claim", request().put("order_id", releasedOrder(equipment)).put("warranty_id", covered))
        .path("claim");
    assertThat(empty.path("lines").size()).isZero();
    assertRefusal("QG050", () -> rpc(planner, "send_warranty_claim", versioned(empty)));
  }

  @Test
  @DisplayName("E3b : droit propre, aucune lecture directe des montants, isolation des sociétés")
  void droitsIsolation() throws Exception {
    String warrantyId = save(warranty("supplier", today.minusDays(30), today.plusDays(300)).put("supplier_id", supplier))
        .path("warranty").path("id").asString();
    String order = releasedOrder(equipment);
    costs(order, 80, 0, 0);
    JsonNode claim = rpc(planner, "save_warranty_claim", request().put("order_id", order).put("warranty_id", warrantyId)).path("claim");

    // Le technicien n'a ni le droit de réclamer ni celui de voir les coûts.
    assertRefusal("42501", () -> rpc(technician, "read_warranty_claims", scope()));
    assertRefusal("42501", () -> rpc(technician, "read_claim_proposal", scope().put("order_id", order)));
    assertRefusal("42501", () -> rpc(technician, "save_warranty_claim", request().put("order_id", order).put("warranty_id", warrantyId)));
    assertRefusal("42501", () -> rpc(technician, "send_warranty_claim", versioned(claim)));

    // Autre société : elle ne voit rien et ne touche à rien.
    ObjectNode abroad = JSON.createObjectNode().put("expected_tenant_id", other);
    assertThat(rpc(stranger, "read_warranty_claims", abroad.deepCopy()).path("claims").size()).isZero();
    assertRefusal("42501", () -> rpc(stranger, "read_warranty_claims", abroad.deepCopy().put("order_id", order)));
    assertRefusal("42501", () -> rpc(stranger, "read_claim_proposal", abroad.deepCopy().put("order_id", order)));
    assertRefusal("42501", () -> rpc(stranger, "save_warranty_claim", abroad.deepCopy().put("request_id", uuid())
        .put("order_id", order).put("warranty_id", warrantyId)));
    assertRefusal("42501", () -> rpc(stranger, "send_warranty_claim", abroad.deepCopy().put("request_id", uuid())
        .put("id", claim.path("id").asString()).put("expected_version", claim.path("version").asInt())));
    assertThat(observe("SELECT count(*) FROM eam_warranty_claims WHERE tenant_id='" + other + "'")).isEqualTo("0");

    // Les montants sont des coûts : aucune lecture ni écriture directe des tables, même pour un administrateur.
    for (String sql : new String[] {"SELECT count(*) FROM eam_warranty_claims", "SELECT count(*) FROM eam_warranty_claim_lines",
        "UPDATE eam_warranty_claim_lines SET granted_amount=claimed_amount", "UPDATE eam_warranty_claims SET status='settled'"}) {
      try (Connection c = connection(planner); var s = c.createStatement()) {
        assertThatThrownBy(() -> s.execute(sql))
            .isInstanceOfSatisfying(SQLException.class, e -> assertThat(e.getSQLState()).isEqualTo("42501"));
      }
    }
  }

  private String releasedOrder(String equipmentId) throws Exception {
    return rpc(approver, "release_order", versioned(preparedOrder(equipmentId))).path("order").path("id").asString();
  }

  /** Coûts réels posés par l'administrateur de la base : une pièce sortie et, si demandé, des heures à un taux figé. */
  private void costs(String order, int partsValue, int hours, int rate) {
    String item = uuid(), warehouse = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name,average_cost) VALUES ('" + item + "','" + tenant + "','FILTRE','Filtre',100);"
        + "INSERT INTO warehouses(id,tenant_id,code,name,purpose) VALUES ('" + warehouse + "','" + tenant + "','MAG" + item.substring(0, 4)
        + "','Magasin','stock');"
        + "INSERT INTO eam_work_order_materials(tenant_id,work_order_id,item_id,warehouse_id,planned_quantity,issued_quantity,issued_value)"
        + " VALUES ('" + tenant + "','" + order + "','" + item + "','" + warehouse + "',2,2," + partsValue + ")");
    if (hours > 0) {
      execute("INSERT INTO eam_confirmations(tenant_id,work_order_id,work_date,hours,technician_name,created_by,created_by_name,hourly_rate)"
          + " VALUES ('" + tenant + "','" + order + "',current_date," + hours + ",'Awa','" + planner + "','Préparateur'," + rate + ")");
    }
  }

  private JsonNode costRow(String order) throws Exception {
    for (JsonNode row : rpc(planner, "read_costs", scope().put("from", today.minusDays(1).toString()).put("to", today.toString()))
        .path("orders")) {
      if (row.path("id").asString().equals(order)) return row;
    }
    throw new AssertionError("Ordre absent du rapport des coûts");
  }

  private static int amount(JsonNode row, String field) { return new java.math.BigDecimal(row.path(field).asString()).intValue(); }

  private static java.util.List<String> kinds(JsonNode warranty) {
    java.util.List<String> out = new java.util.ArrayList<>();
    warranty.path("lines").forEach(l -> out.add(l.path("kind").asString()));
    return out;
  }

  private ObjectNode warranty(String kind, LocalDate from, LocalDate to) {
    return request().put("equipment_id", equipment).put("kind", kind).put("starts_on", from.toString()).put("ends_on", to.toString());
  }

  private JsonNode save(ObjectNode data) throws Exception { return rpc(planner, "save_warranty", data); }

  private JsonNode preparedOrder(String equipmentId) throws Exception {
    JsonNode order = rpc(planner, "create_direct_order", request().put("equipment_id", equipmentId).put("title", "Révision"))
        .path("order");
    ObjectNode preparation = versioned(order);
    preparation.putArray("operations").add(JSON.createObjectNode().put("description", "Étape 1").put("planned_hours", 2));
    return rpc(planner, "save_order", preparation).path("order");
  }

  private static String supplier(String company, String name) {
    String id = uuid();
    execute("INSERT INTO suppliers(id,tenant_id,name) VALUES ('" + id + "','" + company + "','" + name + "')");
    return id;
  }

  private int settingsVersion() {
    return Integer.parseInt(observe("SELECT coalesce((SELECT version FROM eam_settings WHERE tenant_id='" + tenant + "'),0)"));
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
