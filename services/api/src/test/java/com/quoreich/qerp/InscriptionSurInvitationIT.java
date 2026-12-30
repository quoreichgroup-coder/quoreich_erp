package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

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

/** Réglage par défaut d'une installation (V700) : le premier compte est libre, les suivants exigent une invitation valable. */
@SpringBootTest(properties = "qerp.identity.key-file=target/it-identity/signing-key.json")
@AutoConfigureMockMvc
class InscriptionSurInvitationIT {

  private static final String DATABASE = "qerp_it_inscription_invitation";
  private static final String A = PostgresFixture.ALPHA_TENANT;

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @Autowired private MockMvc mvc;

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    TenantContextHolder.clear();
  }

  private int inscrire(String nom, String code) throws Exception {
    return mvc.perform(post("/auth/v1/signup").contentType(MediaType.APPLICATION_JSON).content("{\"email\":\"" + nom
        + "@exemple.invalid\",\"password\":\"Motdepasse-tres-long\",\"data\":{" + (code == null ? "" : "\"invitation_code\":\"" + code + "\"") + "}}"))
        .andReturn().getResponse().getStatus();
  }

  private void invitation(String code, String validite, String revoquee) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "INSERT INTO tenant_invitations (tenant_id, code, role_id, created_at, expires_at, revoked_at) SELECT '" + A + "', '"
        + code + "', id, now() - interval '9 days', now() + interval '" + validite + "', " + revoquee + " FROM erp_roles WHERE tenant_id = '" + A + "' AND code = 'viewer'");
  }

  @Test
  @DisplayName("premier compte libre, puis code valable exigé ; expiré, révoqué ou inventé : refus identique")
  void inscription() throws Exception {
    assertThat(inscrire("premier", null)).as("mise en service").isEqualTo(200);
    assertThat(inscrire("deuxieme", null)).isEqualTo(403);
    invitation("AAAA-BBBB-CCCC-0001", "1 day", "NULL");
    invitation("AAAA-BBBB-CCCC-0002", "-1 day", "NULL");
    invitation("AAAA-BBBB-CCCC-0003", "1 day", "now()");
    assertThat(inscrire("expire", "AAAA-BBBB-CCCC-0002")).isEqualTo(403);
    assertThat(inscrire("revoque", "AAAA-BBBB-CCCC-0003")).isEqualTo(403);
    assertThat(inscrire("invente", "AAAA-BBBB-CCCC-9999")).isEqualTo(403);
    // Une adresse déjà prise n'est pas révélée sans invitation : même refus que pour une adresse libre.
    assertThat(inscrire("premier", null)).isEqualTo(403);
    assertThat(inscrire("invite", " aaaa-bbbb-cccc-0001 ")).isEqualTo(200);
  }
}
