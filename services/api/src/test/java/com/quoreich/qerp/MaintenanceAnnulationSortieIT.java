package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** Annuler une sortie de pièces et retour fidèle (V483) : emplacements, lots, numéros de série, coût, état de l'ordre. */
class MaintenanceAnnulationSortieIT {
  private static final String DB = "qerp_it_maintenance_annulation_sortie";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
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
  }

  @Test
  @DisplayName("Annuler une sortie : emplacements, lots, coût et état de l'ordre reviennent comme avant ; l'ordre peut être annulé")
  void annulation() throws Exception {
    String equipment = equipment(planner, tenant, "Broyeur"), item = item("JOINT", "batch"), warehouse = warehouse(true);
    String fixed = bin(warehouse, "Z-09"), older = bin(warehouse, "A-01"), early = batch(item, "LOT-A", "2031-01-31"), late = batch(item, "LOT-B", "2032-01-31");
    execute("INSERT INTO item_fixed_bins(tenant_id,item_id,warehouse_id,bin_id) VALUES ('" + tenant + "','" + item + "','" + warehouse + "','" + fixed + "')");
    stock(item, warehouse, older, early, null, 3, 5);
    stock(item, warehouse, fixed, late, null, 3, 5);
    String before = state(item);
    assertThat(before).isEqualTo("stock=6@5 bins=A-01:3 Z-09:3 lots=LOT-A:3 LOT-B:3");

    // La sortie prend dans deux emplacements et deux lots, à des quantités différentes.
    JsonNode order = order(equipment, item, warehouse, 4, "2030-02-10");
    JsonNode issued = move("issue_parts", order, line(order, 4));
    assertThat(state(item)).isEqualTo("stock=2@5 bins=A-01:2 lots=LOT-B:2");
    assertThat(issued.path("status").asString()).isEqualTo("in_progress");
    String issue = issued.path("issues").get(0).path("id").asString();

    assertRefusal("22023", () -> rpc(planner, "cancel_issue", versioned(issued).put("issue_id", issue)));
    assertRefusal("42501", () -> rpc(viewer, "cancel_issue", versioned(issued).put("issue_id", issue).put("reason", "Erreur")));
    assertRefusal("QG050", () -> rpc(planner, "cancel_issue", versioned(issued).put("issue_id", uuid()).put("reason", "Erreur")));

    ObjectNode request = versioned(issued).put("issue_id", issue).put("reason", "Mauvais ordre");
    JsonNode cancelled = rpc(planner, "cancel_issue", request).path("order");
    // Rejouée avec le même identifiant de demande : une seule annulation.
    rpc(planner, "cancel_issue", request);
    assertThat(state(item)).isEqualTo(before);
    assertThat(PostgresFixture.textAsAdmin(DB, "SELECT count(*) FROM stock_batches WHERE item_id='" + item + "'")).isEqualTo("2");
    assertThat(cancelled.path("status").asString()).isEqualTo("released");
    assertThat(cancelled.path("started_at").isNull()).isTrue();
    assertThat(cancelled.path("materials").get(0).path("issued_quantity").decimalValue()).isEqualByComparingTo("0");
    assertThat(cancelled.path("materials").get(0).path("returned_quantity").decimalValue()).isEqualByComparingTo("0");
    // Les deux mouvements restent, et la comptabilité de l'ordre revient à zéro.
    assertThat(PostgresFixture.textAsAdmin(DB, "SELECT count(*) FILTER (WHERE kind='issue')||'/'||sum(CASE kind WHEN 'issue' THEN quantity ELSE -quantity END)::int"
        + "||'/'||count(DISTINCT reason) FROM eam_work_order_issues WHERE work_order_id='" + order.path("id").asString() + "'")).isEqualTo("1/0/1");
    assertThat(PostgresFixture.textAsAdmin(DB, "SELECT bool_and(net=0) FROM (SELECT l.account_id,sum(l.debit-l.credit) net FROM stock_movements m JOIN journal_lines l"
        + " ON l.entry_id=m.journal_entry_id WHERE m.reference_id='" + order.path("id").asString() + "' GROUP BY 1) x")).isEqualTo("t");

    JsonNode moves = rpc(planner, "read_part_moves", scope().put("id", order.path("id").asString())).path("moves");
    for (JsonNode m : moves) assertThat(m.path("cancellable").asBoolean()).isFalse();
    assertRefusal("QG050", () -> rpc(planner, "cancel_issue", versioned(cancelled).put("issue_id", issue).put("reason", "Encore")));

    // La même pièce ressort, puis tout est annulé : rien ne retient plus l'ordre.
    JsonNode again = move("issue_parts", cancelled, line(cancelled, 2));
    JsonNode clean = rpc(planner, "cancel_issue", versioned(again).put("issue_id", live(again)).put("reason", "Travaux reportés")).path("order");
    assertThat(rpc(planner, "cancel_order", versioned(clean).put("reason", "Reporté")).path("order").path("status").asString()).isEqualTo("cancelled");
    assertThat(state(item)).isEqualTo(before);
  }

  @Test
  @DisplayName("Annuler une sortie : le coût d'origine est rendu, et un travail commencé garde l'ordre en cours")
  void annulationTravailCommence() throws Exception {
    String equipment = equipment(planner, tenant, "Pompe"), item = item("FILTRE", "none"), warehouse = warehouse(false);
    stock(item, warehouse, null, null, null, 10, 5);
    JsonNode order = order(equipment, item, warehouse, 4, "2030-02-10");
    JsonNode issued = move("issue_parts", order, line(order, 4));
    // Le coût moyen change entre la sortie et son annulation : la pièce revient au coût où elle est partie.
    stock(item, warehouse, null, null, null, 6, 15);
    JsonNode started = rpc(planner, "start_operation", versioned(issued).put("operation_id", issued.path("operations").get(0).path("id").asString())).path("order");
    JsonNode cancelled = rpc(planner, "cancel_issue", versioned(started).put("issue_id", live(started)).put("reason", "Mauvaise pièce")).path("order");
    assertThat(cancelled.path("status").asString()).isEqualTo("in_progress");
    assertThat(PostgresFixture.textAsAdmin(DB, "SELECT trim_scale(quantity_on_hand)||'@'||trim_scale(average_cost) FROM items WHERE id='" + item + "'")).isEqualTo("16@8.75");
    ObjectNode foreign = JSON.createObjectNode().put("expected_tenant_id", other).put("id", order.path("id").asString());
    assertRefusal("42501", () -> rpc(stranger, "read_part_moves", foreign));
  }

  @Test
  @DisplayName("Retour : la pièce reprend son numéro de série ou son lot, à l'emplacement choisi ; plus d'annulation ensuite")
  void retourFidele() throws Exception {
    String equipment = equipment(planner, tenant, "Moteur"), warehouse = warehouse(true), shelf = bin(warehouse, "B-02"), back = bin(warehouse, "R-01");
    String motor = item("MOTEUR", "serial");
    stock(motor, warehouse, shelf, null, "SN-1,SN-2", 2, 100);
    JsonNode order = order(equipment, motor, warehouse, 2, "2030-02-10");
    JsonNode issued = move("issue_parts", order, line(order, 2));
    // Un seul numéro revient : la base demande lequel, et refuse un numéro jamais sorti ici.
    assertRefusal("QG050", () -> move("return_parts", issued, line(issued, 1)));
    ObjectNode wrong = line(issued, 1);
    wrong.putArray("serial_numbers").add("SN-9");
    assertRefusal("QG050", () -> move("return_parts", issued, wrong));
    ObjectNode right = line(issued, 1).put("bin_id", back);
    right.putArray("serial_numbers").add("SN-2");
    JsonNode returned = move("return_parts", issued, right);
    assertThat(PostgresFixture.textAsAdmin(DB, "SELECT string_agg(serial_number||':'||status,' ' ORDER BY serial_number) FROM stock_serials WHERE item_id='" + motor + "'"))
        .isEqualTo("SN-1:issued SN-2:in_stock");
    assertThat(state(motor)).isEqualTo("stock=1@100 bins=R-01:1 lots=");
    assertRefusal("QG050", () -> rpc(planner, "cancel_issue", versioned(returned).put("issue_id", live(returned)).put("reason", "Trop tard")));
    // Le dernier numéro dehors est le seul possible : aucune question.
    move("return_parts", returned, line(returned, 1));
    assertThat(PostgresFixture.textAsAdmin(DB, "SELECT string_agg(serial_number||':'||status,' ' ORDER BY serial_number) FROM stock_serials WHERE item_id='" + motor + "'"))
        .isEqualTo("SN-1:in_stock SN-2:in_stock");

    String grease = item("GRAISSE", "batch"), a = batch(grease, "LOT-A", "2031-01-31"), b = batch(grease, "LOT-B", "2032-01-31");
    stock(grease, warehouse, shelf, a, null, 1, 5);
    stock(grease, warehouse, shelf, b, null, 2, 5);
    JsonNode second = order(equipment, grease, warehouse, 3, "2030-03-10");
    JsonNode out = move("issue_parts", second, line(second, 3));
    assertRefusal("QG050", () -> move("return_parts", out, line(out, 1)));
    assertRefusal("QG050", () -> move("return_parts", out, line(out, 2).put("batch_id", a)));
    JsonNode trace = rpc(planner, "read_part_moves", scope().put("id", out.path("id").asString())).path("returnable").get(0);
    assertThat(trace.path("batches").size()).isEqualTo(2);
    move("return_parts", out, line(out, 1).put("batch_id", b), line(out, 1).put("batch_id", a));
    assertThat(state(grease)).endsWith("lots=LOT-A:1 LOT-B:1");
    assertThat(PostgresFixture.textAsAdmin(DB, "SELECT count(*) FROM stock_batches WHERE item_id='" + grease + "'")).isEqualTo("2");
  }

  @Test
  @DisplayName("V502 : toute une sortie annulée en un geste, ou rien ; la sortie non prévue quitte l'ordre ; le temps contre-passé ne retient plus l'ordre")
  void annulerToutUnPrelevement() throws Exception {
    String equipment = equipment(planner, tenant, "Convoyeur"), belt = item("BANDE", "none"), rag = item("CHIFFON", "none"), warehouse = warehouse(false);
    stock(belt, warehouse, null, null, null, 10, 50);
    stock(rag, warehouse, null, null, null, 10, 2);
    JsonNode order = order(equipment, belt, warehouse, 4, "2030-02-10");
    // Quatre bandes prévues, une de plus et trois chiffons non prévus : une seule sortie, deux lignes.
    ObjectNode extra = versioned(order).put("reason", "Bande abîmée à la pose");
    var lines = extra.putArray("lines");
    lines.add(JSON.createObjectNode().put("item_id", belt).put("warehouse_id", warehouse).put("quantity", 5));
    lines.add(JSON.createObjectNode().put("item_id", rag).put("warehouse_id", warehouse).put("quantity", 3));
    JsonNode issued = rpc(planner, "issue_unplanned", extra).path("order");
    assertThat(issued.path("materials").size()).isEqualTo(2);

    JsonNode recent = rpc(planner, "read_recent_issues", scope());
    assertThat(recent.path("truncated").asBoolean()).isFalse();
    assertThat(recent.path("picks").size()).isEqualTo(1);
    JsonNode pick = recent.path("picks").get(0);
    assertThat(pick.path("order_number").asString()).isEqualTo(order.path("number").asString());
    assertThat(pick.path("lines").size()).isEqualTo(2);
    for (JsonNode l : pick.path("lines")) assertThat(l.path("cancellable").asBoolean()).isTrue();
    assertThat(rpc(stranger, "read_recent_issues", JSON.createObjectNode().put("expected_tenant_id", other)).path("picks").size()).isZero();
    assertRefusal("22023", () -> rpc(planner, "read_recent_issues", scope().put("days", 0)));

    String first = pick.path("lines").get(0).path("id").asString(), second = pick.path("lines").get(1).path("id").asString();
    // Une ligne étrangère : rien ne bouge, pas même la bonne.
    assertRefusal("QG050", () -> rpc(planner, "cancel_issue", many(issued, "Erreur", first, uuid())));
    assertRefusal("42501", () -> rpc(viewer, "cancel_issue", many(issued, "Erreur", first, second)));
    assertRefusal("22023", () -> rpc(planner, "cancel_issue", many(issued, "Erreur")));
    assertThat(quantities(belt, rag)).isEqualTo("5 7");

    JsonNode clean = rpc(planner, "cancel_issue", many(issued, "Mauvais ordre", first, second)).path("order");
    assertThat(quantities(belt, rag)).isEqualTo("10 10");
    assertThat(clean.path("status").asString()).isEqualTo("released");
    // Le chiffon n'était pas prévu : il n'est plus demandé. Les quatre bandes prévues le restent.
    assertThat(clean.path("materials").size()).isEqualTo(1);
    assertThat(clean.path("materials").get(0).path("planned_quantity").decimalValue()).isEqualByComparingTo("4");
    JsonNode waiting = rpc(planner, "read_pick_orders", scope()).path("orders");
    assertThat(waiting.size()).isEqualTo(1);
    assertThat(waiting.get(0).path("lines").asInt()).isEqualTo(1);
    assertThat(PostgresFixture.textAsAdmin(DB, "SELECT bool_and(net=0) FROM (SELECT l.account_id,sum(l.debit-l.credit) net FROM stock_movements m JOIN journal_lines l"
        + " ON l.entry_id=m.journal_entry_id WHERE m.reference_id='" + order.path("id").asString() + "' GROUP BY 1) x")).isEqualTo("t");
    for (JsonNode l : rpc(planner, "read_recent_issues", scope()).path("picks").get(0).path("lines")) {
      assertThat(l.path("cancelled").asBoolean()).isTrue();
      assertThat(l.path("cancellable").asBoolean()).isFalse();
    }

    // La même pièce peut ressortir, prévue cette fois par une nouvelle sortie non prévue.
    ObjectNode again = versioned(clean).put("reason", "Nettoyage");
    again.putArray("lines").add(JSON.createObjectNode().put("item_id", rag).put("warehouse_id", warehouse).put("quantity", 1));
    JsonNode back = rpc(planner, "issue_unplanned", again).path("order");
    assertThat(back.path("materials").size()).isEqualTo(2);
    JsonNode free = rpc(planner, "cancel_issue", many(back, "Inutile", live(back))).path("order");

    // Un temps saisi par erreur puis contre-passé : l'ordre redevient libéré et peut être annulé.
    JsonNode timed = rpc(planner, "confirm", versioned(free).put("operation_id", free.path("operations").get(0).path("id").asString()).put("hours", 1)).path("order");
    assertThat(timed.path("status").asString()).isEqualTo("in_progress");
    JsonNode reversed = rpc(planner, "reverse_confirmation", versioned(timed)
        .put("confirmation_id", timed.path("confirmations").get(0).path("id").asString()).put("reason", "Mauvais ordre")).path("order");
    assertThat(reversed.path("status").asString()).isEqualTo("released");
    assertThat(rpc(planner, "cancel_order", versioned(reversed).put("reason", "Doublon")).path("order").path("status").asString()).isEqualTo("cancelled");
  }

  private ObjectNode many(JsonNode order, String reason, String... issues) {
    ObjectNode data = versioned(order).put("reason", reason);
    var ids = data.putArray("issue_ids");
    for (String id : issues) ids.add(id);
    return data;
  }

  private static String quantities(String first, String second) {
    return PostgresFixture.textAsAdmin(DB, "SELECT string_agg(trim_scale(quantity_on_hand)::text,' ' ORDER BY (id='" + second + "')) FROM items WHERE id IN ('" + first + "','" + second + "')");
  }

  /** Stock, emplacements et lots d'un article, en une ligne comparable avant et après. */
  private static String state(String item) {
    return PostgresFixture.textAsAdmin(DB, "SELECT 'stock='||trim_scale(i.quantity_on_hand)||'@'||trim_scale(i.average_cost)||' bins='||coalesce((SELECT string_agg(b.code||':'||trim_scale(s.quantity),' ' ORDER BY b.code)"
        + " FROM item_bin_stock s JOIN warehouse_bins b ON b.id=s.bin_id WHERE s.item_id=i.id AND s.quantity<>0),'')||' lots='||coalesce((SELECT string_agg(b.batch_number||':'||trim_scale(s.quantity),' ' ORDER BY b.batch_number)"
        + " FROM item_batch_stock s JOIN stock_batches b ON b.id=s.batch_id WHERE s.item_id=i.id AND s.quantity<>0),'') FROM items i WHERE i.id='" + item + "'");
  }

  /** Sortie de l'ordre qui n'est pas encore annulée. */
  private static String live(JsonNode order) {
    java.util.Set<String> reversed = new java.util.HashSet<>();
    for (JsonNode x : order.path("issues")) if (!x.path("reversal_of").isNull()) reversed.add(x.path("reversal_of").asString());
    for (JsonNode x : order.path("issues")) if (x.path("kind").asString().equals("issue") && !reversed.contains(x.path("id").asString())) return x.path("id").asString();
    throw new AssertionError("aucune sortie active");
  }

  private static ObjectNode line(JsonNode order, int quantity) {
    return JSON.createObjectNode().put("material_id", order.path("materials").get(0).path("id").asString()).put("quantity", quantity);
  }

  private JsonNode move(String action, JsonNode order, ObjectNode... lines) throws Exception {
    ObjectNode data = versioned(order);
    var list = data.putArray("lines");
    for (ObjectNode l : lines) list.add(l);
    return rpc(planner, action, data).path("order");
  }

  private String item(String code, String tracking) {
    String id = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name,tracking_mode) VALUES ('" + id + "','" + tenant + "','" + code + "','" + code + "','" + tracking + "')");
    return id;
  }

  private String warehouse(boolean bins) {
    String id = uuid();
    execute("INSERT INTO warehouses(id,tenant_id,code,name,purpose) VALUES ('" + id + "','" + tenant + "','MAG','Magasin','stock')");
    if (bins) {
      String reception = uuid();
      execute("INSERT INTO warehouse_bins(id,tenant_id,warehouse_id,code,bin_type) VALUES ('" + reception + "','" + tenant + "','" + id
          + "','REC','receiving'); UPDATE warehouses SET bin_managed=true,receiving_bin_id='" + reception + "' WHERE id='" + id + "'");
    }
    return id;
  }

  private String bin(String warehouse, String code) {
    String id = uuid();
    execute("INSERT INTO warehouse_bins(id,tenant_id,warehouse_id,code,bin_type) VALUES ('" + id + "','" + tenant + "','" + warehouse + "','" + code + "','storage')");
    return id;
  }

  private String batch(String item, String number, String expiry) {
    String id = uuid();
    execute("INSERT INTO stock_batches(id,tenant_id,item_id,batch_number,expiry_date) VALUES ('" + id + "','" + tenant + "','" + item + "','" + number + "','" + expiry + "')");
    return id;
  }

  private void stock(String item, String warehouse, String bin, String batch, String serials, int quantity, int cost) {
    execute("INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,bin_id,batch_id,serial_numbers,movement_type,quantity,unit_cost,movement_date,created_by) VALUES ('"
        + tenant + "','" + item + "','" + warehouse + "'," + quoted(bin) + "," + quoted(batch) + "," + (serials == null ? "NULL" : "string_to_array('" + serials + "',',')")
        + ",'adjustment'," + quantity + "," + cost + ",CURRENT_DATE-1,'" + planner + "')");
  }

  private static String quoted(String id) { return id == null ? "NULL" : "'" + id + "'"; }

  private JsonNode order(String equipment, String item, String warehouse, int quantity, String start) throws Exception {
    JsonNode created = rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", "Prélever " + start)).path("order");
    ObjectNode prepared = versioned(created).put("planned_start", start);
    prepared.putArray("operations").add(JSON.createObjectNode().put("description", "Remplacer").put("planned_hours", 1));
    prepared.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", warehouse).put("planned_quantity", quantity));
    return rpc(approver, "release_order", versioned(rpc(planner, "save_order", prepared).path("order"))).path("order");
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
  private static String uuid() { return UUID.randomUUID().toString(); }
}
