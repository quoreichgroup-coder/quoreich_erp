package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.quoreich.qerp.tenant.TenantContextHolder;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Emplacements sur site (V342) : génération d'emplacements en une fois, passage du dépôt en « géré par emplacement »
 * (stock existant en réception, R3), emplacement fixe, stock par emplacement, transfert entre emplacements.
 */
@SpringBootTest
@AutoConfigureMockMvc
class WarehouseBinsApiIT {

  private static final String DATABASE = "qerp_it_bins_api";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper json;

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A);
    // Inventaire intermittent : ce test porte sur les emplacements, pas sur la comptabilisation des stocks.
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "INSERT INTO inventory_settings(tenant_id,auto_je_on_movement) VALUES ('" + A
        + "',false) ON CONFLICT (tenant_id) DO UPDATE SET auto_je_on_movement=false");
    TenantContextHolder.clear();
  }

  private static RequestPostProcessor as(String user) { return jwt().jwt(b -> b.subject(user)); }

  private JsonNode body(org.springframework.test.web.servlet.ResultActions r) throws Exception {
    return json.readTree(r.andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
  }

  @Test
  @DisplayName("emplacements générés, dépôt passé en gestion par emplacement, emplacement fixe, stock et transfert")
  void emplacements() throws Exception {
    String depot = UUID.randomUUID().toString(), article = UUID.randomUUID().toString();
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('" + depot + "','" + A
        + "','BIN-" + depot.substring(0, 4) + "','Dépôt API');INSERT INTO items(id,tenant_id,code,name) VALUES ('" + article + "','" + A
        + "','BA-" + article.substring(0, 6) + "','Article API');"
        + "INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,movement_type,quantity,unit_cost,movement_date,reference_type,status,created_by)"
        + " VALUES ('" + A + "','" + article + "','" + depot + "','adjustment',8,10,CURRENT_DATE,'adjustment','posted','" + ADMIN + "')");

    JsonNode bins = body(mvc.perform(post("/api/v1/inventory/bins").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("[{\"warehouse_id\":\"" + depot + "\",\"code\":\"REC\",\"bin_type\":\"receiving\"},"
            + "{\"warehouse_id\":\"" + depot + "\",\"code\":\"A01-1\"},{\"warehouse_id\":\"" + depot + "\",\"code\":\"A01-2\"}]")));
    assertThat(bins.size()).isEqualTo(3);
    String rec = bins.get(0).get("id").asString(), a1 = bins.get(1).get("id").asString();

    mvc.perform(patch("/api/v1/inventory/warehouses/" + depot).with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"bin_managed\":true,\"receiving_bin_id\":\"" + rec + "\"}")).andExpect(status().isOk());
    JsonNode stock = body(mvc.perform(get("/api/v1/inventory/bin-stock").param("warehouseId", depot).with(as(ADMIN))));
    assertThat(stock.get(0).get("bin").get("code").asString()).as("R3 : stock existant en réception").isEqualTo("REC");
    assertThat(stock.get(0).get("quantity").asString()).startsWith("8");

    mvc.perform(put("/api/v1/inventory/fixed-bins").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"item_id\":\"" + article + "\",\"warehouse_id\":\"" + depot + "\",\"bin_id\":\"" + a1 + "\"}")).andExpect(status().isOk());
    JsonNode transfert = body(mvc.perform(post("/api/v1/inventory/bin-transfers").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"item_id\":\"" + article + "\",\"from_bin_id\":\"" + rec + "\",\"to_bin_id\":\"" + a1 + "\",\"quantity\":5,\"reason\":\"Rangement\"}")));
    assertThat(transfert.get("number").asString()).startsWith("TE-");
    mvc.perform(post("/api/v1/inventory/bin-transfers").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"item_id\":\"" + article + "\",\"from_bin_id\":\"" + rec + "\",\"to_bin_id\":\"" + a1 + "\",\"quantity\":50}"))
        .andExpect(status().isUnprocessableContent());
    JsonNode liste = body(mvc.perform(get("/api/v1/inventory/bins").param("warehouseId", depot).with(as(ADMIN))));
    assertThat(liste.valueStream().filter(b -> "A01-1".equals(b.get("code").asString())).findFirst().orElseThrow()
        .get("quantity").asString()).startsWith("5");
  }

  @Test
  @DisplayName("lots : lot créé à l'avance, entrée sans lot qui crée LOT-, péremption corrigée, stock par lot")
  void lots() throws Exception {
    String depot = UUID.randomUUID().toString(), article = UUID.randomUUID().toString();
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('" + depot + "','" + A
        + "','LT-" + depot.substring(0, 4) + "','Dépôt lots');INSERT INTO items(id,tenant_id,code,name,tracking_mode,shelf_life_days) VALUES ('"
        + article + "','" + A + "','LA-" + article.substring(0, 6) + "','Article à lots','batch',30)");
    JsonNode avance = body(mvc.perform(post("/api/v1/inventory/batches").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"item_id\":\"" + article + "\",\"batch_number\":\"FRN-001\",\"expiry_date\":\"2041-05-01\"}")));
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,movement_type,quantity,"
        + "unit_cost,movement_date,reference_type,status,created_by) VALUES ('" + A + "','" + article + "','" + depot + "','adjustment',4,10,"
        + "CURRENT_DATE,'adjustment','posted','" + ADMIN + "')");
    JsonNode lots = body(mvc.perform(get("/api/v1/inventory/batches").param("itemId", article).with(as(ADMIN))));
    assertThat(lots.size()).as("le lot créé à l'avance et le lot automatique").isEqualTo(2);
    assertThat(lots.valueStream().anyMatch(l -> l.get("batch_number").asString().startsWith("LOT-") && l.get("quantity").asString().startsWith("4")))
        .isTrue();
    mvc.perform(patch("/api/v1/inventory/batches/" + avance.get("id").asString()).with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"expiry_date\":\"2041-06-01\"}")).andExpect(status().isOk());
    // V740 : un lot déjà mouvementé ne se corrige qu'avec un motif.
    String mouvemente = lots.valueStream().filter(l -> l.get("batch_number").asString().startsWith("LOT-")).findFirst().orElseThrow().get("id").asString();
    mvc.perform(patch("/api/v1/inventory/batches/" + mouvemente).with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"expiry_date\":\"2041-06-01\"}")).andExpect(status().isUnprocessableEntity());
    mvc.perform(patch("/api/v1/inventory/batches/" + mouvemente).with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"expiry_date\":\"2041-06-01\",\"reason\":\"Étiquette relue\"}")).andExpect(status().isOk());
    JsonNode stock = body(mvc.perform(get("/api/v1/inventory/batch-stock").param("itemId", article).with(as(ADMIN))));
    assertThat(stock.get(0).get("batch").get("batch_number").asString()).startsWith("LOT-");
  }

  @Test
  @DisplayName("types de stock : réception en contrôle, libération, rebut d'un bloqué, journal CS-")
  void typesDeStock() throws Exception {
    String depot = UUID.randomUUID().toString(), article = UUID.randomUUID().toString();
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('" + depot + "','" + A
        + "','TQ-" + depot.substring(0, 4) + "','Dépôt types');INSERT INTO items(id,tenant_id,code,name,receive_into_quality) VALUES ('"
        + article + "','" + A + "','TQ-" + article.substring(0, 6) + "','Article contrôlé',true);"
        + "INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,movement_type,quantity,unit_cost,movement_date,reference_type,status,"
        + "created_by) VALUES ('" + A + "','" + article + "','" + depot + "','receipt',5,10,CURRENT_DATE,'goods_receipt','posted','" + ADMIN + "')");
    mvc.perform(post("/api/v1/inventory/stock-type-postings").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"item_id\":\"" + article + "\",\"warehouse_id\":\"" + depot + "\",\"quantity\":3,\"from_type\":\"quality\","
            + "\"to_type\":\"unrestricted\",\"reason\":\"Conforme\"}")).andExpect(status().isOk());
    mvc.perform(post("/api/v1/inventory/stock-type-postings").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"item_id\":\"" + article + "\",\"warehouse_id\":\"" + depot + "\",\"quantity\":2,\"from_type\":\"quality\","
            + "\"to_type\":\"scrapped\",\"reason\":\"Non conforme\"}")).andExpect(status().isOk());
    mvc.perform(post("/api/v1/inventory/stock-type-postings").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"item_id\":\"" + article + "\",\"warehouse_id\":\"" + depot + "\",\"quantity\":9,\"from_type\":\"unrestricted\","
            + "\"to_type\":\"blocked\",\"reason\":\"Trop\"}")).andExpect(status().isUnprocessableContent());
    JsonNode types = body(mvc.perform(get("/api/v1/inventory/stock-types").with(as(ADMIN))));
    JsonNode ligne = types.valueStream().filter(t -> article.equals(t.get("item_id").asString())).findFirst().orElseThrow();
    assertThat(ligne.get("unrestricted_qty").asString()).startsWith("3");
    assertThat(ligne.get("quality_qty").asString()).startsWith("0");
    JsonNode journal = body(mvc.perform(get("/api/v1/inventory/stock-type-postings").with(as(ADMIN))));
    assertThat(journal.valueStream().filter(p -> article.equals(p.get("item_id").asString())).count()).isEqualTo(2);
  }
}
