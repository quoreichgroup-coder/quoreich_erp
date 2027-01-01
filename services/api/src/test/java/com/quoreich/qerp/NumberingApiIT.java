package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.quoreich.qerp.tenant.TenantContextHolder;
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
 * Registre transverse des numérotations sur site (V340) : la liste montre chaque type du catalogue, un lecteur ne
 * modifie rien, l'administrateur crée ou modifie la série de sa société, un format sans année est refusé.
 */
@SpringBootTest
@AutoConfigureMockMvc
class NumberingApiIT {

  private static final String DATABASE = "qerp_it_numbering_api";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String LECTEUR = "aaaaaaaa-0000-0000-0000-000000000341";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper json;

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "INSERT INTO auth.users (id) VALUES ('" + LECTEUR + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + LECTEUR + "', '" + A + "', 'Lecteur') ON CONFLICT (id) DO NOTHING");
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, LECTEUR, "viewer", A);
    TenantContextHolder.clear();
  }

  private static RequestPostProcessor as(String user) {
    return jwt().jwt(b -> b.subject(user));
  }

  private JsonNode transfert(String user) throws Exception {
    JsonNode liste = json.readTree(mvc.perform(get("/api/v1/numbering/series").with(as(user)))
        .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    assertThat(liste.size()).as("un élément par type du catalogue").isEqualTo(50); // V711 : crm_opportunity ; V653 : purchase_contract ; V627 : ap_payment_proposal ; V566 : downtime_report ; V523 : eam_permit ; V519 : cash_count ; V513 : ap_invoice_batch ; V484 : 11 données de base Maintenance ; V495 : gl_entry_batch ; V492 : ar_invoice_batch ; V410 : production_order ; V433 : downtime_stop ; V461 : eam_warranty_claim
    return liste.valueStream().filter(s -> "stock_transfer".equals(s.get("doc_type").asString())).findFirst().orElseThrow();
  }

  @Test
  @DisplayName("liste du catalogue, lecteur refusé, série créée puis modifiée par l'administrateur, format sans année refusé")
  void registre() throws Exception {
    JsonNode avant = transfert(LECTEUR);
    assertThat(avant.get("configured").asBoolean()).isFalse();
    assertThat(avant.get("format").asString()).isEqualTo("BT-YYYY-#####");

    String corps = "{\"prefix\":\"TR-\",\"format\":\"TR-YYYY-####\",\"reset_frequency\":\"yearly\"}";
    mvc.perform(put("/api/v1/numbering/series/stock_transfer").with(as(LECTEUR)).contentType(MediaType.APPLICATION_JSON).content(corps))
        .andExpect(status().isForbidden());
    mvc.perform(put("/api/v1/numbering/series/stock_transfer").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON).content(corps))
        .andExpect(status().isOk());
    JsonNode apres = transfert(ADMIN);
    assertThat(apres.get("configured").asBoolean()).isTrue();
    assertThat(apres.get("format").asString()).isEqualTo("TR-YYYY-####");

    mvc.perform(put("/api/v1/numbering/series/stock_transfer").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
            .content("{\"prefix\":\"TR-\",\"format\":\"TR-####\",\"reset_frequency\":\"yearly\"}"))
        .andExpect(status().isUnprocessableContent());
    mvc.perform(put("/api/v1/numbering/series/type_inconnu").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON).content(corps))
        .andExpect(status().isConflict());
  }

  @Test
  @DisplayName("structures de codification : création par l'administrateur, niveaux contrôlés, lecteur refusé, liste avec usage")
  void structures() throws Exception {
    String corps = "{\"object_kind\":\"functional_location\",\"code\":\"API_SITE\",\"label\":\"Sites\",\"edit_mask\":\"XXXX-XXX\","
        + "\"level_ends\":[4,8],\"level_names\":[\"Site\",\"Zone\"],\"is_default\":false}";
    mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/v1/numbering/structures")
            .with(as(LECTEUR)).contentType(MediaType.APPLICATION_JSON).content(corps))
        .andExpect(status().isForbidden());
    mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/v1/numbering/structures")
            .with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON).content(corps.replace("[4,8]", "[5,8]").replace("API_SITE", "API_KO")))
        .andExpect(status().isUnprocessableContent());
    String id = json.readTree(mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/v1/numbering/structures")
            .with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON).content(corps))
        .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).get("id").asString();
    JsonNode liste = json.readTree(mvc.perform(get("/api/v1/numbering/structures").with(as(LECTEUR)))
        .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    JsonNode s = liste.valueStream().filter(x -> id.equals(x.get("id").asString())).findFirst().orElseThrow();
    assertThat(s.get("used").asBoolean()).isFalse();
    assertThat(s.get("level_ends").get(1).asInt()).isEqualTo(8);
    mvc.perform(put("/api/v1/numbering/structures/" + id).with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
            .content("{\"label\":\"Sites et zones\",\"level_roles\":[\"site\",\"area\"],\"machine_place_rule\":\"block\",\"single_machine\":true,"
                + "\"machine_types\":[{\"code\":\"CR\",\"label\":\"Concasseur\"}]}"))
        .andExpect(status().isOk())
        .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.level_roles[1]").value("area"))
        .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.machine_types[0].code").value("CR"));
  }
}
