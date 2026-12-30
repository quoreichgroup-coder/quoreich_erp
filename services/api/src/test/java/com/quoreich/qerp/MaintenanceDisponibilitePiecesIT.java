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

/** Disponibilité des pièces d'un ordre : statut, livraison prévue, achats liés, autres dépôts, liste et planning (V504). */
class MaintenanceDisponibilitePiecesIT {
  private static final String DB = "qerp_it_maintenance_pieces";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String item = uuid(), depot = uuid(), annex = uuid();
  private final LocalDate today = LocalDate.now(), start = today.plusDays(20);
  private final String planner = uuid(), approver = uuid(), stranger = uuid(), viewer = uuid();

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .outOfOrder(true).load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() throws Exception {
    company(tenant);
    PostgresFixture.applySyscohada(DB, tenant);
    company(other);
    profile(planner, tenant, "Préparateur maintenance", "admin");
    profile(approver, tenant, "Approbateur maintenance", "admin");
    profile(viewer, tenant, "Lecteur", "viewer");
    profile(stranger, other, "Admin autre société", "admin");
    execute("INSERT INTO items(id,tenant_id,code,name,average_cost) VALUES ('" + item + "','" + tenant + "','JOINT-6310','Joint à lèvre 6310',4500);"
        + "INSERT INTO warehouses(id,tenant_id,code,name,purpose) VALUES ('" + depot + "','" + tenant + "','MAG','Magasin central','stock'),('"
        + annex + "','" + tenant + "','ANX','Magasin annexe','stock')");
  }

  @Test
  @DisplayName("Chaque étape de l'achat change le statut de la pièce ; l'ordre suit, dans la fiche et dans la liste")
  void statuts() throws Exception {
    JsonNode order = order("Remplacer le joint de la pompe", 4);
    String id = order.path("id").asString();
    assertPart(order, "missing", null);
    assertThat(part(order).path("shortage").asInt()).isEqualTo(4);
    stock(annex, 9);
    order = read(planner, id);
    assertThat(part(order).path("elsewhere").get(0).path("warehouse_name").asString()).isEqualTo("Magasin annexe");
    assertThat(part(order).path("elsewhere").get(0).path("on_hand").asInt()).isEqualTo(9);

    order = rpc(planner, "request_purchase", versioned(order)).path("order");
    assertPart(order, "requested", null);
    assertThat(part(order).path("purchases").get(0).path("kind").asString()).isEqualTo("pr");

    // Un brouillon de commande ne promet rien ; approuvée sans date, la livraison est à risque.
    String po = uuid(), line = uuid();
    purchase(po, line, id, 4, "draft", null);
    assertPart(read(planner, id), "requested", null);
    replica("UPDATE purchase_orders SET status='approved' WHERE id='" + po + "'");
    assertPart(read(planner, id), "at_risk", null);

    // Datée avant le début : à temps, et plus de conflit de planning. La date confirmée par le fournisseur passe devant.
    replica("UPDATE purchase_orders SET expected_date='" + start + "' WHERE id='" + po + "'");
    order = read(planner, id);
    assertPart(order, "delivery", start);
    assertThat(part(order).path("purchases").size()).isEqualTo(1);
    assertThat(part(order).path("purchases").get(0).path("number").asString()).startsWith("BC-");
    assertThat(shortages()).isZero();
    replica("UPDATE purchase_orders SET supplier_confirmed_date='" + start.plusDays(1) + "' WHERE id='" + po + "'");
    order = read(planner, id);
    assertPart(order, "at_risk", start.plusDays(1));
    assertThat(part(order).path("overdue").asBoolean()).isFalse();
    assertThat(shortages()).isEqualTo(1);
    replica("UPDATE purchase_orders SET supplier_confirmed_date='" + today.minusDays(1) + "' WHERE id='" + po + "'");
    order = read(planner, id);
    assertPart(order, "at_risk", today.minusDays(1));
    assertThat(part(order).path("overdue").asBoolean()).isTrue();

    // Commande annulée : personne n'achète plus la pièce, elle redevient à demander.
    replica("UPDATE purchase_orders SET status='cancelled' WHERE id='" + po + "'");
    order = read(planner, id);
    assertPart(order, "missing", null);
    assertThat(part(order).path("residual").asInt()).isEqualTo(4);
    assertThat(rpc(planner, "request_purchase", versioned(order)).path("requisition").path("status").asString()).isEqualTo("draft");

    // En stock : la pièce est prête, l'ordre sort du filtre.
    assertThat(list(true)).isEqualTo(1);
    stock(depot, 4);
    assertPart(read(planner, id), "stock", null);
    assertThat(list(true)).isZero();
    assertThat(list(false)).isEqualTo(1);
  }

  @Test
  @DisplayName("Commande qui ne couvre qu'une partie du manque : demandée, pas livrée ; reçue en partie : seul le reste compte")
  void partiel() throws Exception {
    JsonNode order = order("Révision du réducteur", 10);
    String id = order.path("id").asString(), po = uuid(), line = uuid(), receipt = uuid();
    rpc(planner, "request_purchase", versioned(order));
    purchase(po, line, id, 6, "ordered", start.minusDays(5));
    assertPart(read(planner, id), "requested", null);
    replica("UPDATE po_lines SET quantity=10 WHERE id='" + line + "'");
    assertPart(read(planner, id), "delivery", start.minusDays(5));
    replica("INSERT INTO goods_receipts(id,tenant_id,gr_number,po_id,received_by,status,receipt_date) VALUES ('" + receipt + "','" + tenant
        + "','BR-1','" + po + "','" + planner + "','completed',CURRENT_DATE);"
        + "INSERT INTO gr_lines(gr_id,po_line_id,item_id,quantity_received) VALUES ('" + receipt + "','" + line + "','" + item + "',7)");
    stock(depot, 7);
    // V507 : les 7 reçus sont au stock, seuls les 3 attendus à 100 restent engagés.
    assertThat(read(planner, id).path("extra").path("costs").path("committed").asDouble()).isEqualTo(300);
    JsonNode part = part(read(planner, id));
    assertThat(part.path("shortage").asInt()).isEqualTo(3);
    assertThat(part.path("purchases").get(0).path("quantity").asInt()).isEqualTo(3);
    assertThat(part.path("status").asString()).isEqualTo("delivery");
    // V618 : le reliquat soldé n'arrivera pas, les 3 pièces redeviennent à demander et rien ne reste engagé.
    replica("UPDATE po_lines SET quantity_closed=3 WHERE id='" + line + "'");
    order = read(planner, id);
    assertPart(order, "missing", null);
    assertThat(part(order).path("residual").asInt()).isEqualTo(3);
    assertThat(order.path("extra").path("costs").path("committed").asDouble()).isZero();
  }

  @Test
  @DisplayName("V507 : une prestation facturée moins cher que prévu est soldée, elle ne reste pas engagée")
  void prestationFacturee() throws Exception {
    stock(depot, 1);
    JsonNode order = order("Rebobiner le moteur", 1);
    String id = order.path("id").asString(), po = uuid(), invoice = uuid(), line = uuid();
    ObjectNode services = versioned(order);
    services.putArray("services").add(JSON.createObjectNode().put("description", "Rebobinage en atelier").put("quantity", 1).put("estimated_unit_cost", 100));
    order = rpc(planner, "save_services", services).path("order");
    rpc(planner, "request_purchase", versioned(order));
    purchase(po, line, id, 1, "received", null);
    assertThat(read(planner, id).path("extra").path("costs").path("committed").asDouble()).isEqualTo(100);
    replica("INSERT INTO ap_invoices(id,tenant_id,invoice_number,supplier_id,invoice_date,due_date,due_date_manual,created_by,approval_status) VALUES ('" + invoice + "','" + tenant
        + "','FA-1','" + uuid() + "',CURRENT_DATE,CURRENT_DATE,false,'" + planner + "','approved');"
        + "INSERT INTO ap_invoice_lines(tenant_id,invoice_id,line_no,description,quantity,unit_price,po_line_id,net_amount) VALUES ('" + tenant + "','" + invoice
        + "',1,'Rebobinage',1,90,'" + line + "',90)");
    JsonNode costs = read(planner, id).path("extra").path("costs");
    assertThat(costs.path("committed").asDouble()).isZero();
    assertThat(costs.path("actual").path("services").asDouble()).isEqualTo(90);
  }

  @Test
  @DisplayName("L'ordre prend le pire statut ; le contrôle de libération dit la livraison prévue ; rien ne sort de la société")
  void pireStatutEtLiberation() throws Exception {
    String second = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name,average_cost) VALUES ('" + second + "','" + tenant + "','ROUL-6310','Roulement 6310',12000)");
    stock(depot, 2);
    JsonNode order = order("Remplacer le roulement", 2);
    String id = order.path("id").asString();
    ObjectNode both = versioned(order);
    var lines = both.putArray("materials");
    lines.add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", depot).put("planned_quantity", 2));
    lines.add(JSON.createObjectNode().put("item_id", second).put("warehouse_id", depot).put("planned_quantity", 1));
    rpc(planner, "save_order", both);
    JsonNode parts = rpc(planner, "read_orders", scope()).path("orders").get(0).path("parts");
    assertThat(parts.path("status").asString()).isEqualTo("missing");
    assertThat(parts.path("short").asInt()).isEqualTo(1);

    order = rpc(planner, "request_purchase", versioned(read(planner, id))).path("order");
    purchase(uuid(), uuid(), id, 1, "ordered", start.plusDays(3));
    parts = rpc(planner, "read_orders", scope()).path("orders").get(0).path("parts");
    assertThat(parts.path("status").asString()).isEqualTo("at_risk");
    assertThat(parts.path("expected_on").asString()).isEqualTo(start.plusDays(3).toString());
    rpc(planner, "save_release_check", request().put("check", "parts").put("mode", "block").put("expected_version", 0));
    JsonNode blocked = order;
    assertThatThrownBy(() -> rpc(approver, "release_order", versioned(blocked))).hasMessageContaining("ROUL-6310 : livraison prévue le "
        + start.plusDays(3).format(java.time.format.DateTimeFormatter.ofPattern("dd/MM/yyyy")));

    assertRefusal("42501", () -> read(stranger, id));
    assertThat(rpc(stranger, "read_orders", JSON.createObjectNode().put("expected_tenant_id", other).put("parts_short", true)).path("total").asInt()).isZero();
    assertRefusal("22023", () -> rpc(planner, "read_orders", scope().put("parts_short", "oui")));
  }

  @Test
  @DisplayName("V524 : la fabrication lancée, la réservation de stock et le stock bloqué ne sont plus promis à l'ordre de travail")
  void piecesReserveesAilleurs() throws Exception {
    stock(depot, 10);
    String id = order("Remplacer le joint du broyeur", 4).path("id").asString();
    assertPart(read(planner, id), "stock", null);

    // Ordre de fabrication : 7 prévus, 2 sortis, 1 rendu, il en faut encore 6. Seul un ordre lancé réserve.
    String made = uuid();
    replica("INSERT INTO production_order_components(tenant_id,order_id,position,item_id,unit_id,planned_quantity,backflush,issued_quantity,returned_quantity)"
        + " VALUES ('" + tenant + "','" + made + "',10,'" + item + "','" + uuid() + "',7,false,2,1)");
    productionOrder(made, tenant, depot, "created");
    assertReserved(id, 0, 0, "stock");
    replica("UPDATE production_orders SET status='released' WHERE id='" + made + "'");
    assertReserved(id, 6, 0, "stock");

    // Réservation manuelle : 3 demandés, 1 sorti. Il reste 10 - 6 - 2 = 2 pour l'ordre, il en manque 2.
    String booking = uuid();
    replica("INSERT INTO stock_reservations(id,tenant_id,document_number,item_id,warehouse_id,quantity,issued_quantity,needed_date,reason,created_by) VALUES ('"
        + booking + "','" + tenant + "','RES-1','" + item + "','" + depot + "',3,1,CURRENT_DATE,'Entretien du convoyeur','" + planner + "')");
    assertReserved(id, 8, 2, "missing");
    assertThat(shortages()).isEqualTo(1);
    assertThat(issueStock().path("reserved").asInt()).isEqualTo(8);

    // Libéré, l'ordre réserve aussi pour lui-même dans la sortie directe, jamais contre lui dans sa propre fiche.
    rpc(approver, "release_order", versioned(read(approver, id)));
    assertReserved(id, 8, 2, "missing");
    assertThat(issueStock().path("reserved").asInt()).isEqualTo(12);

    // Bloqué ou en contrôle : présent au dépôt, mais la sortie le refuse. Il n'est donc pas disponible.
    replica("INSERT INTO item_stock_types(tenant_id,item_id,warehouse_id,quality_qty,blocked_qty) VALUES ('" + tenant + "','" + item + "','" + depot + "',1,1)");
    assertReserved(id, 8, 4, "missing");
    assertThat(part(read(planner, id)).path("on_hand").asInt()).isEqualTo(10);
    assertThat(part(read(planner, id)).path("not_free").asInt()).isEqualTo(2);

    // Un autre dépôt et une autre société ne comptent pas ; un ordre terminé et une réservation annulée se libèrent.
    replica("DELETE FROM item_stock_types WHERE tenant_id='" + tenant + "'; UPDATE stock_reservations SET status='cancelled',cancel_reason='Report' WHERE id='" + booking + "';"
        + "UPDATE production_orders SET issue_warehouse_id='" + annex + "' WHERE id='" + made + "'");
    assertReserved(id, 0, 0, "stock");
    replica("UPDATE production_orders SET issue_warehouse_id='" + depot + "',tenant_id='" + other + "' WHERE id='" + made + "';"
        + "UPDATE production_order_components SET tenant_id='" + other + "' WHERE order_id='" + made + "'");
    assertReserved(id, 0, 0, "stock");
  }

  private void assertReserved(String id, int reserved, int shortage, String status) throws Exception {
    JsonNode part = part(read(planner, id));
    assertThat(part.path("reserved_by_others").asInt()).isEqualTo(reserved);
    assertThat(part.path("shortage").asInt()).isEqualTo(shortage);
    assertPart(read(planner, id), status, null);
  }

  private JsonNode issueStock() throws Exception {
    return rpc(planner, "read_issue_stock", scope().put("warehouse_id", depot)).path("items").get(0);
  }

  /** Ordre de fabrication réduit aux faits lus par la disponibilité. */
  private void productionOrder(String id, String company, String warehouse, String status) {
    replica("INSERT INTO production_orders(id,tenant_id,number,status,version_id,version_snapshot,site_id,item_id,unit_id,quantity,start_date,issue_warehouse_id,receipt_warehouse_id,created_by) VALUES ('"
        + id + "','" + company + "','OF-1','" + status + "','" + uuid() + "','{}','" + uuid() + "','" + item + "','" + uuid() + "',5,CURRENT_DATE,'" + warehouse + "','" + warehouse + "','" + planner + "')");
  }

  private JsonNode order(String title, int quantity) throws Exception {
    JsonNode created = rpc(planner, "create_direct_order", request().put("equipment_id", equipment(planner, tenant, "Pompe à pulpe P-101")).put("title", title)).path("order");
    ObjectNode prepared = versioned(created).put("planned_start", start.toString());
    prepared.putArray("operations").add(JSON.createObjectNode().put("description", "Démonter et remplacer").put("planned_hours", 2));
    prepared.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", depot).put("planned_quantity", quantity));
    return rpc(planner, "save_order", prepared).path("order");
  }

  private JsonNode read(String actor, String id) throws Exception { return rpc(actor, "read_order", JSON.createObjectNode().put("id", id)).path("order"); }
  private static JsonNode part(JsonNode order) { return order.path("extra").path("availability").get(0); }

  /** Même réponse dans la fiche et dans la liste. */
  private void assertPart(JsonNode order, String status, LocalDate expected) throws Exception {
    JsonNode listed = rpc(planner, "read_orders", scope()).path("orders").get(0).path("parts");
    assertThat(part(order).path("status").asString()).isEqualTo(status);
    assertThat(listed.path("status").asString()).isEqualTo(status);
    for (JsonNode x : new JsonNode[] {part(order).path("expected_on"), listed.path("expected_on")}) {
      if (expected == null) assertThat(x.isNull()).isTrue();
      else assertThat(x.asString()).isEqualTo(expected.toString());
    }
  }

  private int list(boolean shortOnly) throws Exception { return rpc(planner, "read_orders", scope().put("parts_short", shortOnly)).path("total").asInt(); }

  private int shortages() throws Exception {
    int n = 0;
    for (JsonNode c : rpc(planner, "read_planning", JSON.createObjectNode().put("from", today.toString()).put("to", today.plusDays(40).toString())).path("conflicts"))
      if (c.path("kind").asString().equals("material_shortage")) n++;
    return n;
  }

  private void stock(String warehouse, int quantity) {
    replica("INSERT INTO item_locations(tenant_id,item_id,warehouse_id,quantity_on_hand) VALUES ('" + tenant + "','" + item + "','" + warehouse + "'," + quantity + ")");
  }

  /** Commande née de la dernière demande de l'ordre ; déclencheurs coupés, seuls les faits lus par la disponibilité comptent. */
  private void purchase(String po, String line, String order, int quantity, String status, LocalDate expected) {
    replica("INSERT INTO purchase_orders(id,tenant_id,po_number,supplier_id,status,supply_type,created_by,expected_date) VALUES ('" + po + "','" + tenant
        + "','BC-" + po.substring(0, 6) + "','" + uuid() + "','" + status + "','local','" + planner + "'," + (expected == null ? "NULL" : "'" + expected + "'") + ");"
        + "INSERT INTO po_lines(id,po_id,item_id,description,quantity,unit_cost,requisition_line_id) SELECT '" + line + "','" + po + "',l.item_id,l.description,"
        + quantity + ",100,l.id FROM eam_order_requisitions x JOIN requisition_lines l ON l.id=x.requisition_line_id WHERE x.work_order_id='" + order + "'");
  }

  private static void replica(String sql) { execute("SET session_replication_role = replica;" + sql + ";SET session_replication_role = origin"); }

  private static String text(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }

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
  private static String uuid() { return UUID.randomUUID().toString(); }
}
