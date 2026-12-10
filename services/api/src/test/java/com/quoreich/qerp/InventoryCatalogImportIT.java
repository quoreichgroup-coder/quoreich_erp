package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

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
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest
@AutoConfigureMockMvc
class InventoryCatalogImportIT {
  private static final String DB = "qerp_it_inventory_import";
  private static final String RPC = "/api/v1/inventory/actions/inventory_import";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), manager = uuid(), colleague = uuid(), clerk = uuid();
  @Autowired MockMvc mvc;

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) { PostgresFixture.configureContext(DB, registry); }

  @BeforeEach
  void prepare() throws SQLException {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    query("INSERT INTO tenants(id,name) VALUES ('" + tenant + "','Import catalogue') RETURNING id");
    for (String user : new String[]{manager, colleague, clerk}) {
      query("INSERT INTO auth.users(id) VALUES ('" + user + "') RETURNING id");
      query("INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + user + "','" + tenant + "','Utilisateur') RETURNING id");
    }
    PostgresFixture.completeCompanyFixture(DB, tenant);
    PostgresFixture.grantRoles(DB, manager, "inventory_manager", tenant, colleague, "inventory_manager", tenant, clerk, "inventory_clerk", tenant);
    query("INSERT INTO inventory_units(tenant_id,code,name) VALUES ('" + tenant + "','BOX','Carton') RETURNING id");
    query("INSERT INTO inventory_categories(tenant_id,code,name) VALUES ('" + tenant + "','PAPER','Papeterie') RETURNING id");
  }

  @Test
  void previewDoesNotReserveAndApplyIsIdempotentWithExactAmountsAndLegacyUnit() throws Exception {
    String batch = uuid();
    String rows = """
        [{"name":"Papier","external_id":"ERP-1","unit":"Carton","category_code":"PAPER",
          "selling_price":"9 007 199 254 740 993,25","sales_price_currency":"EUR"}]
        """;
    JsonNode before = preview(batch, "create", rows);
    assertThat(before.path("valid").asInt()).isEqualTo(1);
    assertThat(before.path("rows").get(0).path("unit").asString()).isEqualTo("Carton");
    assertThat(before.path("rows").get(0).path("selling_price").asString()).isEqualTo("9007199254740993.25");
    assertThat(query("SELECT count(*) FROM items WHERE tenant_id='" + tenant + "'")).isEqualTo("0");
    assertThat(query("SELECT next_number FROM inventory_item_series WHERE tenant_id='" + tenant + "' AND is_default")).isEqualTo("1");

    assertThat(apply(batch).path("inserted").asInt()).isEqualTo(1);
    JsonNode replay = apply(batch);
    assertThat(replay.path("replayed").asBoolean()).isTrue();
    assertThat(replay.path("inserted").asInt()).isEqualTo(1);
    assertThat(query("SELECT code||'/'||unit||'/'||category||'/'||selling_price||'/'||sales_price_currency"
        + " FROM items WHERE tenant_id='" + tenant + "'")).isEqualTo("ART-000001/Carton/Papeterie/9007199254740993.25/EUR");
    mvc.perform(post(RPC).with(jwt().jwt(j -> j.subject(manager))).contentType(MediaType.APPLICATION_JSON)
        .content(body("preview", previewData(batch, "create", "[{\"name\":\"Changé\"}]"))))
        .andExpect(status().isConflict());
  }

  @Test
  void partialUpdateKeepsBlankFieldsAndHistoricalCurrencyUnconfirmed() throws Exception {
    query("INSERT INTO items(tenant_id,code,external_id,name,unit,selling_price) VALUES ('" + tenant
        + "','OLD','EXT','Ancien','Carton',15.00) RETURNING id");
    String batch = uuid();
    JsonNode preview = preview(batch, "update", """
        [{"external_id":"EXT","name":"  ","unit_code":" ","reorder_level":"2,50"}]
        """);
    assertThat(preview.path("valid").asInt()).isEqualTo(1);
    assertThat(apply(batch).path("updated").asInt()).isEqualTo(1);
    assertThat(query("SELECT name||'/'||unit||'/'||selling_price||'/'||reorder_level||'/'||(sales_price_currency IS NULL)"
        + " FROM items WHERE tenant_id='" + tenant + "'")).isEqualTo("Ancien/Carton/15.00/2.50/true");
    JsonNode price = action("preview", previewData(uuid(), "update",
        "[{\"code\":\"OLD\",\"selling_price\":\"15,00\"}]").replace("{\"batch_id\"", "{\"default_sales_currency\":\"USD\",\"batch_id\""), manager);
    assertThat(price.path("errors").get(0).path("field").asString()).isEqualTo("sales_price_currency");
  }

  @Test
  void rejectsPhysicalFieldsUnknownReferencesAndLegacyInsertWithoutWriting() throws Exception {
    String batch = uuid();
    JsonNode preview = preview(batch, "create", """
        [{"name":"Valide","unit_code":"BOX"},
         {"name":"Stock interdit","quantity_on_hand":100,"average_cost":1},
         {"name":"Inconnue","unit_code":"BAD","category":"Non créée"}]
        """);
    assertThat(preview.path("valid").asInt()).isEqualTo(1);
    assertThat(preview.path("errors").toString()).contains("quantity_on_hand", "average_cost", "unit_code", "category");
    assertThat(apply(batch).path("inserted").asInt()).isZero();
    assertThat(query("SELECT count(*) FROM items WHERE tenant_id='" + tenant + "'")).isEqualTo("0");
    assertThat(query("SELECT count(*) FROM inventory_categories WHERE tenant_id='" + tenant + "'")).isEqualTo("1");

    // Legacy payload supplied both a unit label and a physical quantity. It must never reach raw INSERT.
    PostgresFixture.grantRoles(DB, manager, "admin", tenant);
    mvc.perform(post("/api/v1/import").with(jwt().jwt(j -> j.subject(manager))).contentType(MediaType.APPLICATION_JSON)
        .content("""
          {"entity":"items","rows":[{"code":"BYPASS","name":"Ancien import","unit":"Carton","quantity_on_hand":2}]}
          """))
        .andExpect(status().isBadRequest());
    assertThat(query("SELECT count(*) FROM items WHERE tenant_id='" + tenant + "'")).isEqualTo("0");
  }

  @Test
  void revalidatesEntireBatchAndKeepsFailedBatchRetryable() throws Exception {
    String batch = uuid();
    assertThat(preview(batch, "create", """
        [{"name":"Premier","code":"FIRST"},{"name":"Second","unit_code":"BOX"}]
        """).path("valid").asInt()).isEqualTo(2);
    query("UPDATE inventory_units SET active=false WHERE tenant_id='" + tenant + "' AND code='BOX' RETURNING id");
    JsonNode failed = apply(batch);
    assertThat(failed.path("inserted").asInt()).isZero();
    assertThat(failed.path("errors").get(0).path("row").asInt()).isEqualTo(2);
    assertThat(query("SELECT count(*) FROM items WHERE tenant_id='" + tenant + "'")).isEqualTo("0");
    query("UPDATE inventory_units SET active=true WHERE tenant_id='" + tenant + "' AND code='BOX' RETURNING id");
    assertThat(apply(batch).path("inserted").asInt()).isEqualTo(2);
  }

  @Test
  void enforcesActorTenantModuleAndBridgeContract() throws Exception {
    String batch = uuid();
    String data = previewData(batch, "create", "[{\"name\":\"Papier\"}]");
    mvc.perform(post(RPC).with(jwt().jwt(j -> j.subject(clerk))).contentType(MediaType.APPLICATION_JSON).content(body("preview", data)))
        .andExpect(status().isForbidden());
    mvc.perform(post(RPC).with(jwt().jwt(j -> j.subject(manager))).contentType(MediaType.APPLICATION_JSON)
        .content(body("preview", data.replace(tenant, PostgresFixture.BETA_TENANT))))
        .andExpect(status().isForbidden());
    mvc.perform(post("/api/v1/import/items/preview").with(jwt().jwt(j -> j.subject(manager)))
        .contentType(MediaType.APPLICATION_JSON).content(data))
        .andExpect(status().isOk()).andExpect(jsonPath("$.valid").value(1));
    mvc.perform(post(RPC).with(jwt().jwt(j -> j.subject(colleague))).contentType(MediaType.APPLICATION_JSON)
        .content(body("apply", applyData(batch))))
        .andExpect(status().isUnprocessableEntity());
    query("UPDATE tenant_modules SET status='inactive' WHERE tenant_id='" + tenant + "' AND module_name='Inventory' RETURNING id");
    mvc.perform(post(RPC).with(jwt().jwt(j -> j.subject(manager))).contentType(MediaType.APPLICATION_JSON)
        .content(body("apply", applyData(batch))))
        .andExpect(status().isForbidden());
  }

  @Test
  void profileCompanyChangeInvalidatesAnOpenBatchEvenWithTheOldHeader() throws Exception {
    String batch = uuid(), destination = uuid();
    assertThat(preview(batch, "create", "[{\"name\":\"Scope\"}]").path("valid").asInt()).isEqualTo(1);
    query("INSERT INTO tenants(id,name) VALUES ('" + destination + "','Autre société') RETURNING id");
    PostgresFixture.completeCompanyFixture(DB, destination);
    PostgresFixture.grantRoles(DB, manager, "inventory_manager", destination);
    query("UPDATE profiles SET tenant_id='" + destination + "' WHERE id='" + manager + "' RETURNING id");

    mvc.perform(post(RPC).header("x-tenant-id", tenant).with(jwt().jwt(j -> j.subject(manager).claim("tenant_id", tenant)))
        .contentType(MediaType.APPLICATION_JSON).content(body("apply", applyData(batch))))
        .andExpect(status().isForbidden());
    mvc.perform(post(RPC).header("x-tenant-id", tenant).with(jwt().jwt(j -> j.subject(manager).claim("tenant_id", tenant)))
        .contentType(MediaType.APPLICATION_JSON).content(body("apply", applyData(batch).replace(tenant, destination))))
        .andExpect(status().isUnprocessableEntity());
    assertThat(query("SELECT count(*) FROM items WHERE tenant_id IN ('" + tenant + "','" + destination + "')")).isEqualTo("0");
  }

  @Test
  void companyDefaultIsExplicitAndRecheckedBeforeWritingAZeroPrice() throws Exception {
    query("UPDATE tenants SET currency='EUR' WHERE id='" + tenant + "' RETURNING id");
    String batch = uuid();
    String data = previewData(batch, "create", "[{\"name\":\"Gratuit\",\"selling_price\":\"0,00\"}]");
    data = data.substring(0, data.length() - 1) + ",\"default_sales_currency\":\"EUR\"}";
    assertThat(action("preview", data, manager).path("rows").get(0).path("sales_price_currency").asString()).isEqualTo("EUR");
    query("UPDATE tenants SET currency='USD' WHERE id='" + tenant + "' RETURNING id");
    assertThat(apply(batch).path("errors").get(0).path("field").asString()).isEqualTo("sales_price_currency");
    query("UPDATE tenants SET currency='EUR' WHERE id='" + tenant + "' RETURNING id");
    assertThat(apply(batch).path("inserted").asInt()).isEqualTo(1);
    assertThat(query("SELECT selling_price || '/' || sales_price_currency FROM items WHERE tenant_id='" + tenant + "'")).isEqualTo("0.00/EUR");
  }

  @Test
  void concurrentApplyWritesOneArticleAndOversizedBatchIsRefused() throws Exception {
    String batch = uuid();
    assertThat(preview(batch, "create", "[{\"name\":\"Concurrent\"}]").path("valid").asInt()).isEqualTo(1);
    var start = new CountDownLatch(1);
    try (var pool = Executors.newFixedThreadPool(2)) {
      java.util.concurrent.Callable<Boolean> run = () -> {
        start.await(5, TimeUnit.SECONDS);
        return apply(batch).path("replayed").asBoolean();
      };
      var first = pool.submit(run);
      var second = pool.submit(run);
      start.countDown();
      assertThat(java.util.List.of(first.get(30, TimeUnit.SECONDS), second.get(30, TimeUnit.SECONDS))).containsExactlyInAnyOrder(false, true);
    }
    assertThat(query("SELECT count(*) FROM items WHERE tenant_id='" + tenant + "'")).isEqualTo("1");

    String rows = "[" + "{\"name\":\"Ligne\"},".repeat(500) + "{\"name\":\"Dernière ligne\"}]";
    mvc.perform(post(RPC).with(jwt().jwt(j -> j.subject(manager))).contentType(MediaType.APPLICATION_JSON)
        .content(body("preview", previewData(uuid(), "create", rows))))
        .andExpect(status().isUnprocessableEntity());
  }

  @Test
  void historicalLabelsKeepExactWhitespaceIncludingWhenBothSpellingVariantsExist() throws Exception {
    query("INSERT INTO inventory_units(tenant_id,code,name) VALUES ('" + tenant + "','BOX-LEGACY','Carton ') RETURNING id");
    String batch = uuid();
    JsonNode preview = preview(batch, "create", "[{\"name\":\"Article\",\"unit\":\"Carton \"}]");
    assertThat(preview.path("rows").get(0).path("unit").asString()).isEqualTo("Carton ");
    assertThat(apply(batch).path("inserted").asInt()).isEqualTo(1);
    assertThat(query("SELECT u.code FROM items i JOIN inventory_units u ON u.id=i.unit_id WHERE i.tenant_id='" + tenant + "'"))
        .isEqualTo("BOX-LEGACY");
  }

  private JsonNode preview(String batch, String mode, String rows) throws Exception {
    return action("preview", previewData(batch, mode, rows), manager);
  }

  private JsonNode apply(String batch) throws Exception { return action("apply", applyData(batch), manager); }

  private JsonNode action(String action, String data, String actor) throws Exception {
    return JSON.readTree(mvc.perform(post(RPC).with(jwt().jwt(j -> j.subject(actor))).contentType(MediaType.APPLICATION_JSON)
        .content(body(action, data))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
  }

  private String previewData(String batch, String mode, String rows) {
    return "{\"batch_id\":\"" + batch + "\",\"expected_tenant_id\":\"" + tenant + "\",\"mode\":\"" + mode
        + "\",\"number_format\":\"fr\",\"rows\":" + rows + "}";
  }

  private String applyData(String batch) {
    return "{\"batch_id\":\"" + batch + "\",\"expected_tenant_id\":\"" + tenant + "\"}";
  }

  private static String body(String action, String data) {
    return "{\"_action\":\"" + action + "\",\"_data\":" + data + "}";
  }

  private static String uuid() { return UUID.randomUUID().toString(); }

  private static String query(String sql) throws SQLException {
    return PostgresFixture.textAsAdmin(DB, sql);
  }
}
