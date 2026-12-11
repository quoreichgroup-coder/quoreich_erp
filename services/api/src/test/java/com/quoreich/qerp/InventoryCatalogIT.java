package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest
@AutoConfigureMockMvc
class InventoryCatalogIT {
  private static final String DB = "qerp_it_inventory_catalog";
  private final String tenant = uuid(), admin = uuid(), clerk = uuid(), reader = uuid();
  @Autowired MockMvc mvc;

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) { PostgresFixture.configureContext(DB, registry); }

  @BeforeEach
  void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    owner("INSERT INTO tenants(id,name) VALUES ('" + tenant + "','Catalogue')");
    for (String user : new String[]{admin, clerk, reader}) {
      owner("INSERT INTO auth.users(id) VALUES ('" + user + "'); INSERT INTO profiles(id,tenant_id,full_name)"
          + " VALUES ('" + user + "','" + tenant + "','Utilisateur catalogue')");
    }
    PostgresFixture.completeCompanyFixture(DB, tenant);
    PostgresFixture.grantRoles(DB, admin, "admin", tenant, clerk, "inventory_clerk", tenant, reader, "viewer", tenant);
  }

  @Test
  void equipmentStaleVersionReturnsAnActionableConflictOnSite() throws Exception {
    String path = "/api/v1/inventory/actions/inventory_equipment";
    var json = new ObjectMapper();
    var data = json.createObjectNode().put("expected_tenant_id", tenant).put("request_id", uuid())
        .put("name", "Projecteur").put("origin", "administrative");
    var request = json.createObjectNode().put("_action", "save");
    request.set("_data", data);
    var created = mvc.perform(post(path).with(jwt().jwt(b -> b.subject(admin))).contentType(MediaType.APPLICATION_JSON)
        .content(request.toString())).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    String id = json.readTree(created).path("equipment").path("id").asString();
    data.remove("origin");
    data.put("id", id).put("expected_version", 1).put("request_id", uuid()).put("name", "Nouveau libellé");
    mvc.perform(post(path).with(jwt().jwt(b -> b.subject(admin))).contentType(MediaType.APPLICATION_JSON)
        .content(request.toString())).andExpect(status().isOk()).andExpect(jsonPath("$.equipment.version").value(2));

    data.put("request_id", uuid()).put("name", "Ancienne version");
    mvc.perform(post(path).with(jwt().jwt(b -> b.subject(admin))).contentType(MediaType.APPLICATION_JSON)
        .content(request.toString())).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("55000"))
        .andExpect(jsonPath("$.error").value("Cet équipement a changé. Rechargez sa fiche"));

    request.put("_action", "read").set("_data", json.createObjectNode().put("expected_tenant_id", tenant).put("id", id));
    mvc.perform(post(path).with(jwt().jwt(b -> b.subject(admin))).contentType(MediaType.APPLICATION_JSON)
        .content(request.toString())).andExpect(status().isOk()).andExpect(jsonPath("$.equipment.version").value(2))
        .andExpect(jsonPath("$.events.length()").value(2));
  }

  @Test
  void displayedTenantIsAssertedThroughTheHttpAction() throws Exception {
    String path="/api/v1/inventory/actions/inventory_catalog";
    var json=new ObjectMapper();
    var data=json.createObjectNode().put("expected_tenant",tenant);
    var request=json.createObjectNode().put("_action","read");
    request.set("_data",data);
    mvc.perform(post(path).with(jwt().jwt(b -> b.subject(admin))).contentType(MediaType.APPLICATION_JSON)
        .content(request.toString())).andExpect(status().isOk()).andExpect(jsonPath("$.series").isArray());
    data.put("expected_tenant",PostgresFixture.BETA_TENANT);
    for (String action : new String[]{"read","save_unit"}) {
      request.put("_action",action);
      if (action.equals("save_unit")) data.put("code","STALE").put("name","Stale");
      mvc.perform(post(path).with(jwt().jwt(b -> b.subject(admin))).contentType(MediaType.APPLICATION_JSON)
          .content(request.toString())).andExpect(status().isForbidden());
    }
    assertThat(text("SELECT count(*) FROM inventory_units WHERE code='STALE' AND tenant_id='"+tenant+"'")).isEqualTo("0");
  }

  @Test
  void legacyCollisionAndConcurrentNumbering() throws Exception {
    owner("INSERT INTO items(tenant_id,code,name) VALUES ('" + tenant + "','ART-000001','Reprise')");
    var start = new CountDownLatch(1);
    try (var pool = Executors.newFixedThreadPool(2)) {
      java.util.concurrent.Callable<String> create = () -> {
        start.await(5, TimeUnit.SECONDS);
        return rpc(admin, "save_item", "{\"name\":\"Nouveau\"}", "code");
      };
      var first = pool.submit(create);
      var second = pool.submit(create);
      start.countDown();
      assertThat(java.util.List.of(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS)))
          .containsExactlyInAnyOrder("ART-000002", "ART-000003");
    }
    assertThat(asUser(admin, "INSERT INTO items(tenant_id,code,name) VALUES ('" + tenant + "',' ','Ancienne API') RETURNING code"))
        .isEqualTo("ART-000004");
  }

  @Test
  void referencesAndCategoryDefaults() throws SQLException {
    String unit = rpc(admin, "save_unit", "{\"code\":\"H\",\"name\":\"Heure\",\"precision\":3}", "id");
    String series = rpc(admin, "save_series", "{\"code\":\"SRV\",\"name\":\"Services\",\"prefix\":\"S-\",\"width\":3}", "id");
    String cat = rpc(admin, "save_category", "{\"code\":\"SERV\",\"name\":\"Prestations\",\"default_item_type\":\"service\","
        + "\"default_unit_id\":\"" + unit + "\",\"series_id\":\"" + series + "\"}", "id");
    String id = rpc(admin, "save_item", "{\"name\":\"Assistance\",\"category_id\":\"" + cat + "\"}", "id");
    assertThat(text("SELECT code||'/'||item_type||'/'||unit||'/'||category FROM items WHERE id='" + id + "'"))
        .isEqualTo("S-001/service/Heure/Prestations");
    String foreign = text("SELECT id FROM inventory_item_series WHERE tenant_id='" + PostgresFixture.BETA_TENANT + "' AND is_default");
    assertThat(rpc(admin, "read", "{}", "series")).doesNotContain(foreign);
    assertThatThrownBy(() -> rpc(admin, "save_item", "{\"name\":\"Hors société\",\"series_id\":\"" + foreign + "\"}", "id"))
        .isInstanceOf(SQLException.class);
  }

  @Test
  void writePermissionsModuleAndStrictFields() throws SQLException {
    for (String user : new String[]{clerk, reader}) {
      assertThatThrownBy(() -> rpc(user, "save_item", "{\"name\":\"Refus\"}", "id")).isInstanceOf(SQLException.class);
    }
    String id = rpc(admin, "save_item", "{\"name\":\"Référence\"}", "id");
    assertThat(rpc(clerk, "read", "{}", "permissions")).contains("false");
    for (String field : new String[]{"\"quantity_on_hand\":100", "\"average_cost\":2", "\"selling_price\":\"12,99\"", "\"selling_price\":1.234"}) {
      assertThatThrownBy(() -> rpc(admin, "save_item", "{\"id\":\"" + id + "\"," + field + "}", "id")).isInstanceOf(SQLException.class);
    }
    owner("UPDATE tenant_modules SET status='inactive' WHERE tenant_id='" + tenant + "' AND module_name='Inventory'");
    assertThatThrownBy(() -> rpc(admin, "read", "{}", "units")).hasMessageContaining("module_inactive");
  }

  @Test
  void bulkRollsBackWhenAnItemCannotBeArchived() throws SQLException {
    String free = item(), stocked = item();
    owner("UPDATE items SET quantity_on_hand=2 WHERE id='" + stocked + "'");
    String result = rpc(admin, "bulk_items", "{\"ids\":[\"" + free + "\",\"" + stocked
        + "\"],\"changes\":{\"status\":\"inactive\"}}", "applied");
    assertThat(result).isEqualTo("false");
    assertThat(text("SELECT status FROM items WHERE id='" + free + "'")).isEqualTo("active");
    assertThatThrownBy(() -> rpc(admin, "save_item", "{\"id\":\"" + stocked + "\",\"status\":\"inactive\"}", "id"))
        .hasMessageContaining("stock");
  }

  @Test
  void openPurchaseSaleAndCampaignPreventArchiveAndUsedUnitIsStable() throws SQLException {
    String purchase = item(), sale = item(), counted = item();
    String supplier = uuid(), po = uuid(), customer = uuid(), so = uuid(), wh = uuid(), campaign = uuid();
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('" + supplier + "','" + tenant + "','F');"
        + "INSERT INTO purchase_orders(id,tenant_id,supplier_id,status,created_by) VALUES ('" + po + "','" + tenant + "','" + supplier + "','pending_approval','" + admin + "');"
        + "INSERT INTO po_lines(po_id,item_id,description,quantity) VALUES ('" + po + "','" + purchase + "','F',1);"
        + "INSERT INTO customers(id,tenant_id,name) VALUES ('" + customer + "','" + tenant + "','C');"
        + "INSERT INTO sales_orders(id,tenant_id,customer_id,status,created_by) VALUES ('" + so + "','" + tenant + "','" + customer + "','confirmed','" + admin + "');"
        + "INSERT INTO so_lines(so_id,item_id,description,quantity) VALUES ('" + so + "','" + sale + "','C',2);"
        + "INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('" + wh + "','" + tenant + "','WH','Dépôt');"
        + "INSERT INTO inventory_campaigns(id,tenant_id,warehouse_id,opened_by) VALUES ('" + campaign + "','" + tenant + "','" + wh + "','" + admin + "');"
        + "INSERT INTO inventory_campaign_lines(tenant_id,campaign_id,item_id,expected) VALUES ('" + tenant + "','" + campaign + "','" + counted + "',0)");
    for (String id : new String[]{purchase, sale, counted}) {
      assertThatThrownBy(() -> rpc(admin, "save_item", "{\"id\":\"" + id + "\",\"status\":\"inactive\"}", "id")).isInstanceOf(SQLException.class);
    }
    String unit = rpc(admin, "save_unit", "{\"code\":\"KG\",\"name\":\"kg\"}", "id");
    assertThatThrownBy(() -> rpc(admin, "save_item", "{\"id\":\"" + purchase + "\",\"unit_id\":\"" + unit + "\"}", "id"))
        .hasMessageContaining("utilisé");
    String usedUnit=text("SELECT unit_id FROM items WHERE id='" + purchase + "'");
    assertThatThrownBy(() -> rpc(admin,"save_unit","{\"id\":\"" + usedUnit + "\",\"name\":\"kg de référence\"}","id"))
        .hasMessageContaining("utilisée");
  }

  private String item() throws SQLException { return rpc(admin, "save_item", "{\"name\":\"Article\"}", "id"); }

  @Test
  void legacyFullFormCanRenameWithSemanticallyUnchangedPricesOnly() throws Exception {
    String role=uuid();
    owner("INSERT INTO erp_roles(id,tenant_id,name) VALUES ('" + role + "','" + tenant + "','Catalogue seul');"
        + "INSERT INTO erp_role_permissions(role_id,permission_code) VALUES ('" + role + "','inventory.manage_catalog');"
        + "INSERT INTO user_role_assignments(user_id,tenant_id,role_id) VALUES ('" + reader + "','" + tenant + "','" + role + "')");
    String id=rpc(admin,"save_item","{\"name\":\"Ancien\",\"unit_cost\":3.5,\"selling_price\":12.30}","id");
    String priceLot="{\"ids\":[\""+id+"\"],\"changes\":{\"selling_price\":\"0\",\"sales_price_currency\":\"EUR\"}}";
    assertThatThrownBy(() -> rpc(reader,"bulk_items",priceLot,"applied")).isInstanceOf(SQLException.class).hasMessageContaining("inventory.manage_prices");
    String path="/api/v1/inventory/items/" + id;
    String data="{\"name\":\"Renommé\",\"unit\":\"unit\",\"item_type\":\"stock\",\"status\":\"active\","
        + "\"unit_cost\":\"3.500\",\"selling_price\":12.300,\"sales_price_currency\":null}";
    mvc.perform(patch(path).with(jwt().jwt(b->b.subject(reader))).contentType(MediaType.APPLICATION_JSON).content(data))
        .andExpect(status().isOk()).andExpect(jsonPath("$.name").value("Renommé")).andExpect(jsonPath("$.sales_price_currency").isEmpty());
    for (String changed : new String[]{data.replace("12.300","12.31"),data.replace("3.500","3.51"),
        data.replace("null","\"EUR\""),data.replace("12.300","null")}) {
      mvc.perform(patch(path).with(jwt().jwt(b->b.subject(reader))).contentType(MediaType.APPLICATION_JSON).content(changed))
          .andExpect(status().isForbidden());
    }
    assertThat(text("SELECT unit_cost||'/'||selling_price||'/'||coalesce(sales_price_currency,'?') FROM items WHERE id='" + id + "'"))
        .isEqualTo("3.50/12.30/?");
  }

  @Test
  void emptyAndPhysicalOnlyPatchesAreExplicitlyRefused() throws Exception {
    String id=item();
    for (String body : new String[]{"{}","{\"quantity_on_hand\":17,\"average_cost\":234.50}"}) {
      mvc.perform(patch("/api/v1/inventory/items/" + id).with(jwt().jwt(b->b.subject(admin)))
          .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isUnprocessableEntity());
    }
    assertThat(text("SELECT count(*) FROM items WHERE id='" + id + "' AND quantity_on_hand=0 AND average_cost=0")).isEqualTo("1");
  }

  @Test
  void legacyHttpUsesExactReferencesAndRequiresExplicitPriceConfirmation() throws Exception {
    String path="/api/v1/inventory/items";
    mvc.perform(post(path).with(jwt().jwt(b -> b.subject(admin))).contentType(MediaType.APPLICATION_JSON)
        .content("{\"name\":\"Unité héritée\",\"unit\":\"mW\",\"category\":\"Puissance\",\"selling_price\":12.30}"))
        .andExpect(status().isCreated()).andExpect(jsonPath("$.unit_id").isNotEmpty()).andExpect(jsonPath("$.category_id").isNotEmpty())
        .andExpect(jsonPath("$.sales_price_currency").isEmpty());
    String id=text("SELECT id FROM items WHERE tenant_id='" + tenant + "' AND unit='mW'");
    mvc.perform(patch(path + "/" + id).with(jwt().jwt(b -> b.subject(admin))).contentType(MediaType.APPLICATION_JSON)
        .content("{\"unit_cost\":12.345}")).andExpect(status().isUnprocessableEntity());
    mvc.perform(post(path).with(jwt().jwt(b -> b.subject(admin))).contentType(MediaType.APPLICATION_JSON)
        .content("{\"name\":\"Sans montant\",\"sales_price_currency\":\"USD\"}")).andExpect(status().isUnprocessableEntity());
    assertThatThrownBy(() -> asUser(admin,"INSERT INTO items(tenant_id,name,sales_price_currency) VALUES ('" + tenant
        + "','Sans montant direct','USD') RETURNING id")).hasMessageContaining("Devise sans prix");
    mvc.perform(patch(path + "/" + id).with(jwt().jwt(b -> b.subject(admin))).contentType(MediaType.APPLICATION_JSON)
        .content("{\"selling_price\":12.30,\"sales_price_currency\":\"EUR\"}")).andExpect(status().isOk())
        .andExpect(jsonPath("$.sales_price_currency").value("EUR"));
    String role=uuid();
    owner("INSERT INTO erp_roles(id,tenant_id,name) VALUES ('" + role + "','" + tenant + "','Catalogue');"
        + "INSERT INTO erp_role_permissions(role_id,permission_code) VALUES ('" + role + "','inventory.manage_catalog');"
        + "INSERT INTO user_role_assignments(user_id,tenant_id,role_id) VALUES ('" + clerk + "','" + tenant + "','" + role + "')");
    mvc.perform(patch(path + "/" + id).with(jwt().jwt(b -> b.subject(clerk))).contentType(MediaType.APPLICATION_JSON)
        .content("{\"selling_price\":42,\"sales_price_currency\":\"EUR\"}")).andExpect(status().isForbidden());
    mvc.perform(post(path).with(jwt().jwt(b -> b.subject(clerk))).contentType(MediaType.APPLICATION_JSON)
        .content("{\"name\":\"Nouvelle unité\",\"unit\":\"MW\"}")).andExpect(status().isForbidden());
    mvc.perform(post(path).with(jwt().jwt(b -> b.subject(clerk))).contentType(MediaType.APPLICATION_JSON)
        .content("{\"name\":\"Même unité\",\"unit\":\"mW\"}")).andExpect(status().isCreated())
        .andExpect(jsonPath("$.unit_id").isNotEmpty());
  }

  @Test
  void bothHttpEntryPointsPreserveMoneyBeyondDoublePrecision() throws Exception {
    String data="{\"name\":\"Exact\",\"selling_price\":9007199254740993.01,\"sales_price_currency\":\"EUR\"}";
    String legacy=mvc.perform(post("/api/v1/inventory/items").with(jwt().jwt(b -> b.subject(admin))).contentType(MediaType.APPLICATION_JSON)
        .content(data)).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
    String action=mvc.perform(post("/api/v1/inventory/actions/inventory_catalog").with(jwt().jwt(b -> b.subject(admin))).contentType(MediaType.APPLICATION_JSON)
        .content("{\"_action\":\"save_item\",\"_data\":" + data + "}")).andExpect(status().isOk())
        .andReturn().getResponse().getContentAsString();
    assertThat(legacy).contains("9007199254740993.01");
    assertThat(action).contains("9007199254740993.01");
    assertThat(text("SELECT count(*) FROM items WHERE tenant_id='" + tenant + "' AND selling_price=9007199254740993.01"))
        .isEqualTo("2");
  }

  @Test
  void directItemReadRequiresAnActiveAuthorizedModule() throws SQLException {
    String id=item(), query="SELECT count(*) FROM public.items WHERE id='" + id + "'";
    assertThat(asUser(reader,query)).isEqualTo("0");
    PostgresFixture.grantRoles(DB,reader,"procurement_l2",tenant);
    assertThat(asUser(reader,query)).isEqualTo("1");
    owner("UPDATE tenant_modules SET status='inactive' WHERE tenant_id='" + tenant + "' AND module_name='Procurement'");
    assertThat(asUser(reader,query)).isEqualTo("0");
    PostgresFixture.grantRoles(DB,reader,"sales_rep",tenant);
    assertThat(asUser(reader,query)).isEqualTo("1");
  }

  @Test
  void requisitionProtectsArchiveAndUsedUnitSymbol() throws SQLException {
    String unit=rpc(admin,"save_unit","{\"code\":\"PWR\",\"name\":\"mW\"}","id");
    String id=rpc(admin,"save_item","{\"name\":\"Instrument\",\"unit_id\":\"" + unit + "\"}","id"), pr=uuid();
    owner("INSERT INTO purchase_requisitions(id,tenant_id,requested_by,status) VALUES ('" + pr + "','" + tenant + "','" + admin + "','draft');"
        + "INSERT INTO requisition_lines(requisition_id,item_id,description) VALUES ('" + pr + "','" + id + "','Instrument')");
    String archive="{\"id\":\"" + id + "\",\"status\":\"inactive\"}";
    for (String state : new String[]{"draft","pending_approval","approved"}) {
      owner("UPDATE purchase_requisitions SET status='" + state + "' WHERE id='" + pr + "'");
      assertThatThrownBy(() -> rpc(admin,"save_item",archive,"id")).hasMessageContaining("demande");
    }
    for (String change : new String[]{"\"name\":\"MW\"","\"code\":\"MEGA\""}) {
      assertThatThrownBy(() -> rpc(admin,"save_unit","{\"id\":\"" + unit + "\"," + change + "}","id")).hasMessageContaining("utilisée");
    }
    owner("UPDATE purchase_requisitions SET status='cancelled' WHERE id='" + pr + "'");
    assertThat(rpc(admin,"save_item",archive,"status")).isEqualTo("inactive");
    assertThatThrownBy(() -> owner("INSERT INTO requisition_lines(requisition_id,item_id,description) VALUES ('" + pr + "','" + id + "','Autre')"))
        .hasMessageContaining("inactif");
    assertThatThrownBy(() -> owner("UPDATE purchase_requisitions SET status='draft' WHERE id='" + pr + "'"))
        .hasMessageContaining("inactif");
  }

  @Test
  void archiveRechecksAPurchaseRequestThatCommitsWhileItWaits() throws Exception {
    String id=item(), pr=uuid();
    owner("INSERT INTO purchase_requisitions(id,tenant_id,requested_by) VALUES ('" + pr + "','" + tenant + "','" + admin + "')");
    try (var c=DriverManager.getConnection(PostgresFixture.urlOf(DB),PostgresFixture.ADMIN_USER,PostgresFixture.ADMIN_PASSWORD);
         var st=c.createStatement(); var pool=Executors.newSingleThreadExecutor()) {
      c.setAutoCommit(false);
      st.execute("INSERT INTO requisition_lines(requisition_id,item_id,description) VALUES ('" + pr + "','" + id + "','En cours')");
      var archive=pool.submit(() -> {
        try { return rpc(admin,"save_item","{\"id\":\"" + id + "\",\"status\":\"inactive\"}","status"); }
        catch (SQLException e) { return e.getMessage(); }
      });
      long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(10);
      boolean waiting=false;
      try {
        while (!waiting && System.nanoTime()<deadline) {
          waiting="1".equals(text("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%" + id + "%'"));
          if (!waiting) Thread.sleep(25);
        }
      } finally { c.commit(); }
      assertThat(waiting).isTrue();
      assertThat(archive.get(10,TimeUnit.SECONDS)).contains("demande");
      assertThat(text("SELECT status FROM items WHERE id='" + id + "'")).isEqualTo("active");
    }
  }
  private static String uuid() { return UUID.randomUUID().toString(); }
  private static void owner(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String text(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static String rpc(String user, String action, String data, String field) throws SQLException {
    return asUser(user, "SELECT inventory_catalog('" + action + "','" + data + "'::jsonb)->>'" + field + "'");
  }
  private static String asUser(String user, String sql) throws SQLException {
    try (var c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD);
         var st = c.createStatement()) {
      c.setAutoCommit(false);
      st.execute("SELECT set_config('request.jwt.claims','{\"sub\":\"" + user + "\",\"role\":\"authenticated\"}',true)");
      try (var rs = st.executeQuery(sql)) {
        rs.next();
        String result = rs.getString(1);
        c.commit();
        return result;
      }
    }
  }
}
