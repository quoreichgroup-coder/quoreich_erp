package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.quoreich.qerp.tenant.TenantContextHolder;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Accès, lot F, étape 1 (V720) : connexions d'entreprise d'une société, identités rattachées, comptes sans mot de passe QERP. */
@SpringBootTest(properties = {"qerp.identity.key-file=target/it-identity/signing-key.json", "qerp.identity.mfa-key-file=target/it-identity/mfa.key",
    "qerp.identity.attempts-per-address=1000"})
@AutoConfigureMockMvc
class ConnexionsEntrepriseIT {

  private static final String DATABASE = "qerp_it_connexions_entreprise";
  private static final String URL = PostgresFixture.urlOf(DATABASE);
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;
  private static final String MOT_DE_PASSE = "Motdepasse-tres-long";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper json;

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    // Le second facteur a ses propres tests : ici, un mot de passe suffit.
    for (String t : new String[] {A, B}) {
      sql("INSERT INTO qerp_identity.tenant_security (tenant_id, mfa_policy) VALUES ('" + t + "', 'off') ON CONFLICT (tenant_id) DO UPDATE SET mfa_policy = 'off'");
    }
    sql("DELETE FROM qerp_identity.enterprise_identities");
    sql("DELETE FROM qerp_identity.enterprise_connections");
    TenantContextHolder.clear();
  }

  private static void sql(String s) {
    PostgresFixture.execute(URL, s);
  }

  private static String lire(String s) {
    return PostgresFixture.textAsAdmin(DATABASE, s);
  }

  private static String membre(String societe, String... roles) {
    String id = UUID.randomUUID().toString();
    sql("INSERT INTO auth.users (id) VALUES ('" + id + "')");
    sql("INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + id + "', '" + societe + "', 'Membre " + id.substring(0, 4)
        + "') ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id");
    sql("INSERT INTO qerp_identity.accounts (user_id, email, password_hash, email_confirmed_at) VALUES ('" + id + "', '" + id + "@exemple.invalid', '"
        + new BCryptPasswordEncoder(4).encode(MOT_DE_PASSE) + "', now())");
    for (String r : roles) PostgresFixture.grantRoles(DATABASE, id, r, societe);
    return id;
  }

  private MockHttpServletResponse appel(MockHttpServletRequestBuilder req, String jeton, String corps) throws Exception {
    if (jeton != null) req.header("Authorization", "Bearer " + jeton);
    if (corps != null) req.contentType(MediaType.APPLICATION_JSON).content(corps);
    return mvc.perform(req).andReturn().getResponse();
  }

  private MockHttpServletResponse essai(String membre, String motDePasse) throws Exception {
    return appel(post("/auth/v1/token").param("grant_type", "password"), null,
        "{\"email\":\"" + membre + "@exemple.invalid\",\"password\":\"" + motDePasse + "\"}");
  }

  private String connexion(String membre) throws Exception {
    MockHttpServletResponse r = essai(membre, MOT_DE_PASSE);
    assertThat(r.getStatus()).as(r.getContentAsString()).isEqualTo(200);
    return json.readTree(r.getContentAsString()).get("access_token").asString();
  }

  private MockHttpServletResponse societe(String fonction, String jeton, String corps) throws Exception {
    return appel(post("/api/v1/identity/security/actions/" + fonction), jeton, corps);
  }

  private String creer(String jeton, String nom) throws Exception {
    MockHttpServletResponse r = societe("enterprise_connection_create", jeton, "{\"_kind\":\"ldap\",\"_label\":\"" + nom + "\"}");
    assertThat(r.getStatus()).as(r.getContentAsString()).isEqualTo(200);
    return json.readTree(r.getContentAsString()).asString();
  }

  private JsonNode connexions(String jeton) throws Exception {
    MockHttpServletResponse r = societe("enterprise_connections", jeton, "{}");
    assertThat(r.getStatus()).as(r.getContentAsString()).isEqualTo(200);
    return json.readTree(r.getContentAsString());
  }

  private static void rattacher(String connexion, String identifiant, String membre) {
    lire("SELECT qerp_identity.enterprise_link('" + connexion + "', '" + identifiant + "', '" + membre + "', NULL)::text");
  }

  private static String compteDe(String connexion, String identifiant) {
    return lire("SELECT qerp_identity.enterprise_user('" + connexion + "', '" + identifiant + "')::text");
  }

  @Test
  @DisplayName("connexions : créées arrêtées, propres à la société, réservées au droit dédié, inscrites au journal")
  void connexionsDeLaSociete() throws Exception {
    String admin = connexion(membre(A, "admin"));
    String autre = connexion(membre(B, "admin"));
    String comptable = connexion(membre(A, "accountant"));

    String id = creer(admin, "Annuaire du siège");
    JsonNode liste = connexions(admin);
    assertThat(liste.size()).isEqualTo(1);
    assertThat(liste.get(0).get("enabled").asBoolean()).as("rien ne peut encore être activé").isFalse();
    assertThat(liste.get(0).get("members").asInt()).isZero();
    assertThat(connexions(autre).size()).as("invisible d'une autre société").isZero();

    assertThat(societe("enterprise_connection_create", admin, "{\"_kind\":\"ldap\",\"_label\":\" ANNUAIRE DU SIÈGE \"}").getStatus()).as("nom déjà pris").isEqualTo(409);
    assertThat(societe("enterprise_connection_create", admin, "{\"_kind\":\"autre\",\"_label\":\"X\"}").getStatus()).isEqualTo(422);
    assertThat(societe("enterprise_connection_create", admin, "{\"_kind\":\"oidc\",\"_label\":\"  \"}").getStatus()).isEqualTo(422);
    for (String f : new String[] {"enterprise_connections", "enterprise_connection_create", "enterprise_connection_delete"}) {
      String corps = f.endsWith("s") ? "{}" : f.endsWith("create") ? "{\"_kind\":\"ldap\",\"_label\":\"Y\"}" : "{\"_connection_id\":\"" + id + "\"}";
      assertThat(societe(f, comptable, corps).getStatus()).as(f).isEqualTo(403);
    }
    assertThat(societe("enterprise_connection_delete", autre, "{\"_connection_id\":\"" + id + "\"}").getStatus()).as("connexion d'une autre société").isEqualTo(422);

    String m = membre(A);
    rattacher(id, "guid-1", m);
    assertThat(societe("enterprise_connection_delete", admin, "{\"_connection_id\":\"" + id + "\"}").getStatus()).as("des membres y sont rattachés").isEqualTo(422);
    lire("SELECT qerp_identity.enterprise_unlink('" + id + "', '" + m + "', NULL)::text");
    assertThat(societe("enterprise_connection_delete", admin, "{\"_connection_id\":\"" + id + "\"}").getStatus()).isEqualTo(200);
    assertThat(connexions(admin).size()).isZero();

    JsonNode journal = json.readTree(societe("security_log", admin, "{\"_kind\":\"changes\"}").getContentAsString()).get("rows");
    assertThat(journal.toString()).contains("connection_created", "identity_linked", "identity_unlinked", "connection_deleted");
    assertThat(json.readTree(societe("security_log", autre, "{}").getContentAsString()).toString()).doesNotContain("Annuaire du siège");
  }

  @Test
  @DisplayName("identité : un identifiant pour un compte, dans la société de la connexion, et seulement quand elle est active")
  void rattachement() throws Exception {
    String id = creer(connexion(membre(A, "admin")), "Annuaire " + UUID.randomUUID());
    String m = membre(A);
    rattacher(id, "guid-2", m);
    rattacher(id, "guid-2", m);
    assertThat(compteDe(id, "guid-2")).as("connexion arrêtée").isNull();
    sql("UPDATE qerp_identity.enterprise_connections SET enabled = true WHERE id = '" + id + "'");
    assertThat(compteDe(id, "guid-2")).isEqualTo(m);
    assertThat(compteDe(id, m + "@exemple.invalid")).as("une adresse n'ouvre rien").isNull();

    String second = membre(A);
    assertThatThrownBy(() -> rattacher(id, "guid-2", second)).hasStackTraceContaining("déjà rattachée");
    assertThatThrownBy(() -> rattacher(id, "guid-3", m)).hasStackTraceContaining("déjà rattachée");
    String etranger = membre(B);
    assertThatThrownBy(() -> rattacher(id, "guid-4", etranger)).hasStackTraceContaining("n'appartient pas à la société");

    // Un compte passé dans une autre société n'est plus ouvert par l'annuaire de l'ancienne.
    sql("UPDATE profiles SET tenant_id = '" + B + "' WHERE id = '" + m + "'");
    assertThat(compteDe(id, "guid-2")).isNull();
  }

  @Test
  @DisplayName("compte sans mot de passe QERP : aucun mot de passe ne l'ouvre, et personne ne peut lui en donner un")
  void sansMotDePasse() throws Exception {
    String admin = connexion(membre(A, "admin"));
    String id = creer(admin, "Annuaire " + UUID.randomUUID());
    String m = membre(A, "accountant");
    String jeton = connexion(m);
    rattacher(id, "guid-5", m);
    sql("UPDATE qerp_identity.accounts SET password_hash = NULL WHERE user_id = '" + m + "'");

    // Le deuxième essai est le mot de passe de comparaison d'une adresse inconnue : il ne doit ouvrir aucun compte.
    for (String essaye : new String[] {MOT_DE_PASSE, "qerp-adresse-inconnue"}) {
      MockHttpServletResponse r = essai(m, essaye);
      assertThat(r.getStatus()).as(essaye).isEqualTo(400);
      assertThat(r.getContentAsString()).as("même réponse qu'un mauvais mot de passe").contains("invalid_credentials");
    }
    assertThat(appel(get("/api/v1/me"), jeton, null).getStatus()).as("la session ouverte continue").isEqualTo(200);
    MockHttpServletResponse change = appel(put("/auth/v1/user"), jeton, "{\"password\":\"Un-tout-autre-choix\",\"current_password\":\"" + MOT_DE_PASSE + "\"}");
    assertThat(change.getStatus()).isEqualTo(422);
    assertThat(change.getContentAsString()).contains("password_managed_by_company");
    assertThat(appel(post("/api/v1/identity/members/" + m + "/temporary-password"), admin, "{}").getStatus()).isEqualTo(422);
    assertThat(lire("SELECT (password_hash IS NULL)::text FROM qerp_identity.accounts WHERE user_id = '" + m + "'")).isEqualTo("true");
    assertThat(appel(get("/api/v1/me"), jeton, null).getStatus()).as("le refus n'a pas fermé la session").isEqualTo(200);
    assertThat(lire("SELECT count(*)::text FROM qerp_identity.email_link_create((SELECT email FROM qerp_identity.accounts WHERE user_id = '" + m
        + "'), 'recovery', repeat('a', 64), 60, NULL)")).as("aucun lien « mot de passe oublié »").isEqualTo("0");
    assertThatThrownBy(() -> lire("SELECT qerp_identity.enterprise_unlink('" + id + "', '" + m + "', NULL)::text"))
        .as("le détacher lui fermerait tout accès").hasStackTraceContaining("pas de mot de passe QERP");
  }

  @Test
  @DisplayName("les tables restent fermées : ni l'écran ni l'API ne les lisent directement, l'écran ne rattache personne")
  void tablesFermees() {
    for (String role : new String[] {"authenticated", "anon", "qerp_api"}) {
      for (String table : new String[] {"enterprise_connections", "enterprise_identities"}) {
        assertThat(lire("SELECT has_table_privilege('" + role + "', 'qerp_identity." + table + "', 'SELECT, INSERT, UPDATE, DELETE')::text")).as(role + " " + table).isEqualTo("false");
      }
    }
    for (String f : new String[] {"enterprise_user(uuid, text)", "enterprise_link(uuid, text, uuid, uuid)", "enterprise_unlink(uuid, uuid, uuid)"}) {
      assertThat(lire("SELECT has_function_privilege('authenticated', 'qerp_identity." + f + "', 'EXECUTE')::text")).as(f).isEqualTo("false");
      assertThat(lire("SELECT has_function_privilege('qerp_api', 'qerp_identity." + f + "', 'EXECUTE')::text")).as(f).isEqualTo("true");
    }
  }
}
