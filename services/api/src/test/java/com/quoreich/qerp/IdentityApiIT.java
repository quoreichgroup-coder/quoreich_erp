package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.quoreich.qerp.tenant.TenantContextHolder;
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

/**
 * Identité sur site (V114) par de vrais jetons, sans simulation de l'émetteur : inscription, connexion (le porteur
 * « clé publique » de supabase-js est ignoré), données lues dans la société du compte, verrouillage après échecs,
 * rotation des jetons de renouvellement et révocation de la session en cas de réutilisation, déconnexion effective
 * immédiatement, compte repris du nuage avec son empreinte bcrypt, mot de passe provisoire limité à la société et à
 * remplacer avant tout accès (V700), mot de passe actuel exigé, réponses identiques pour une adresse inconnue.
 */
@SpringBootTest(properties = {"qerp.identity.key-file=target/it-identity/signing-key.json", "qerp.identity.max-failed-attempts=3", "qerp.identity.signup-enabled=true",
    "qerp.identity.signups-per-address=100", "qerp.identity.refresh-reuse-seconds=2"})
@AutoConfigureMockMvc
class IdentityApiIT {

  private static final String DATABASE = "qerp_it_identity_api";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String PUBLISHABLE = "Bearer sb_publishable_cle-publique-du-client";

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
    // Le second facteur a ses propres essais (DoubleAuthentificationIT).
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "INSERT INTO qerp_identity.tenant_security (tenant_id, mfa_policy) SELECT id, 'off' FROM tenants ON CONFLICT DO NOTHING");
    TenantContextHolder.clear();
  }

  private MockHttpServletResponse appel(MockHttpServletRequestBuilder req, String bearer, String body) throws Exception {
    if (bearer != null) req.header("Authorization", bearer.startsWith("Bearer ") ? bearer : "Bearer " + bearer);
    if (body != null) req.contentType(MediaType.APPLICATION_JSON).content(body);
    return mvc.perform(req.header("apikey", "sb_publishable_cle")).andReturn().getResponse();
  }

  private JsonNode connexion(String email, String password, int expected) throws Exception {
    MockHttpServletResponse r = appel(post("/auth/v1/token").param("grant_type", "password"), PUBLISHABLE,
        "{\"email\":\"" + email + "\",\"password\":\"" + password + "\",\"gotrue_meta_security\":{}}");
    assertThat(r.getStatus()).as(r.getContentAsString()).isEqualTo(expected);
    return json.readTree(r.getContentAsString());
  }

  private JsonNode renouveler(String refresh) throws Exception {
    return json.readTree(appel(post("/auth/v1/token").param("grant_type", "refresh_token"), PUBLISHABLE, "{\"refresh_token\":\"" + refresh + "\"}").getContentAsString());
  }

  @Test
  @DisplayName("inscription, connexion, compte ; verrouillage ; rotation et réutilisation ; déconnexion immédiate")
  void cycleDeSession() throws Exception {
    String email = "inscription-" + System.nanoTime() + "@exemple.invalid";
    MockHttpServletResponse s = appel(post("/auth/v1/signup"), PUBLISHABLE, "{\"email\":\"" + email + "\",\"password\":\"court\"}");
    assertThat(s.getStatus()).isEqualTo(422);
    s = appel(post("/auth/v1/signup"), PUBLISHABLE, "{\"email\":\"" + email + "\",\"password\":\"Motdepasse-tres-long\",\"data\":{\"full_name\":\"Awa Test\"}}");
    assertThat(s.getStatus()).as(s.getContentAsString()).isEqualTo(200);
    assertThat(appel(post("/auth/v1/signup"), PUBLISHABLE, "{\"email\":\"" + email + "\",\"password\":\"Motdepasse-tres-long\"}").getStatus()).isEqualTo(422);

    JsonNode session = connexion(email.toUpperCase(), "Motdepasse-tres-long", 200);
    String token = session.get("access_token").asString();
    assertThat(session.get("user").get("user_metadata").get("full_name").asString()).isEqualTo("Awa Test");
    JsonNode moi = json.readTree(appel(get("/api/v1/me"), token, null).getContentAsString());
    assertThat(moi.get("tenant_id").isNull()).as("compte sans société, profil créé").isTrue();
    assertThat(appel(get("/auth/v1/user"), token, null).getContentAsString()).contains(email);

    // Rotation : le jeton consommé ne sert plus ; sa réutilisation ferme la session, jetons d'accès compris.
    String r1 = session.get("refresh_token").asString();
    JsonNode s2 = renouveler(r1);
    assertThat(s2.get("access_token")).isNotNull();
    assertThat(appel(get("/auth/v1/user"), s2.get("access_token").asString(), null).getStatus()).isEqualTo(200);
    // Dans le délai (deux onglets au même instant) : nouveau jeton de la même session, pas de fermeture.
    JsonNode simultane = renouveler(r1);
    assertThat(simultane.get("access_token")).as(simultane.toString()).isNotNull();
    Thread.sleep(2_500);
    assertThat(renouveler(r1).get("error_code").asString()).isEqualTo("refresh_token_already_used");
    assertThat(renouveler(s2.get("refresh_token").asString()).get("error_code").asString()).isEqualTo("refresh_token_not_found");
    assertThat(appel(get("/auth/v1/user"), s2.get("access_token").asString(), null).getStatus()).isEqualTo(401);

    // Déconnexion : le jeton d'accès encore valide est refusé tout de suite.
    String t3 = connexion(email, "Motdepasse-tres-long", 200).get("access_token").asString();
    assertThat(appel(post("/auth/v1/logout").param("scope", "global"), t3, null).getStatus()).isEqualTo(204);
    assertThat(appel(get("/api/v1/me"), t3, null).getStatus()).isEqualTo(401);

    // Verrouillage au 3e échec : même le bon mot de passe est refusé ensuite.
    for (int i = 0; i < 3; i++) assertThat(connexion(email, "mauvais-mot-de-passe", 400).get("error_code").asString()).isEqualTo("invalid_credentials");
    assertThat(connexion(email, "Motdepasse-tres-long", 400).get("error_code").asString())
        .as("compte verrouillé : même réponse qu'une adresse inconnue").isEqualTo("invalid_credentials");
    assertThat(connexion("inconnu@exemple.invalid", "x", 400).get("error_code").asString()).isEqualTo("invalid_credentials");
    assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT string_agg(DISTINCT event, ',' ORDER BY event) FROM qerp_identity.events WHERE email = '" + email + "'"))
        .contains("login", "login_failed", "login_locked", "signup");
    assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT count(*)::text FROM qerp_identity.refresh_tokens WHERE token_hash !~ '^[0-9a-f]{64}$'")).isEqualTo("0");
  }

  @Test
  @DisplayName("compte repris du nuage (empreinte bcrypt $2a$) : mot de passe conservé, données de sa société")
  void compteRepris() throws Exception {
    String hash = new BCryptPasswordEncoder(10).encode("Mot-de-passe-du-nuage");
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "INSERT INTO qerp_identity.accounts (user_id, email, password_hash, email_confirmed_at) VALUES ('"
        + ADMIN + "', 'alpha.admin@exemple.invalid', '" + hash + "', now()) ON CONFLICT (user_id) DO UPDATE SET password_hash = EXCLUDED.password_hash, locked_until = NULL");
    String token = connexion("alpha.admin@exemple.invalid", "Mot-de-passe-du-nuage", 200).get("access_token").asString();
    MockHttpServletResponse moi = appel(get("/api/v1/me"), token, null);
    assertThat(json.readTree(moi.getContentAsString()).get("tenant_id").asString()).isEqualTo(A);
    assertThat(appel(get("/api/v1/customers"), token, null).getStatus()).isEqualTo(200);
    assertThat(appel(get("/api/v1/me"), token.substring(0, token.length() - 4) + "AAAA", null).getStatus()).as("signature altérée").isEqualTo(401);

    // Mot de passe provisoire : un membre de SA société seulement, sessions du membre fermées.
    String email = "membre-" + System.nanoTime() + "@exemple.invalid";
    String membreToken = json.readTree(appel(post("/auth/v1/signup"), PUBLISHABLE, "{\"email\":\"" + email + "\",\"password\":\"Motdepasse-initial\"}").getContentAsString())
        .get("access_token").asString();
    String membre = PostgresFixture.textAsAdmin(DATABASE, "SELECT user_id::text FROM qerp_identity.accounts WHERE email = '" + email + "'");
    String b = "{}";
    assertThat(appel(post("/api/v1/identity/members/" + membre + "/temporary-password"), token, b).getStatus()).as("pas encore dans la société").isEqualTo(403);
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "UPDATE profiles SET tenant_id = '" + A + "' WHERE id = '" + membre + "'");
    MockHttpServletResponse reset = appel(post("/api/v1/identity/members/" + membre + "/temporary-password"), token, b);
    assertThat(reset.getStatus()).as(reset.getContentAsString()).isEqualTo(200);
    String provisoire = json.readTree(reset.getContentAsString()).get("password").asString();
    assertThat(appel(get("/api/v1/me"), membreToken, null).getStatus()).as("sessions du membre fermées").isEqualTo(401);
    JsonNode provisoireSession = connexion(email, provisoire, 200);
    String jeton = provisoireSession.get("access_token").asString();
    assertThat(provisoireSession.get("user").get("app_metadata").get("must_change_password").asBoolean()).isTrue();
    // Provisoire : la session ne lit rien, ne se renouvelle pas en session normale, et ne sert qu'à choisir un mot de passe.
    MockHttpServletResponse refus = appel(get("/api/v1/me"), jeton, null);
    assertThat(refus.getStatus()).isEqualTo(403);
    assertThat(refus.getContentAsString()).contains("password_change_required");
    JsonNode renouvele = renouveler(provisoireSession.get("refresh_token").asString());
    assertThat(appel(get("/api/v1/me"), renouvele.get("access_token").asString(), null).getStatus()).isEqualTo(403);
    assertThat(changer(jeton, "Nouveau-choix-du-membre", "faux")).isEqualTo("current_password_invalid");
    assertThat(changer(jeton, provisoire, provisoire)).isEqualTo("same_password");
    assertThat(changer(jeton, "Bienvenue2026!", provisoire)).isEqualTo("weak_password");
    assertThat(changer(jeton, "Nouveau-choix-du-membre", provisoire)).isEqualTo("ok");
    String libre = renouveler(renouvele.get("refresh_token").asString()).get("access_token").asString();
    assertThat(appel(get("/api/v1/me"), libre, null).getStatus()).as("accès rendu après le changement").isEqualTo(200);
    assertThat(changer(libre, "Encore-un-autre-choix", null)).isEqualTo("current_password_required");
    connexion(email, provisoire, 400);
    connexion(email, "Motdepasse-initial", 400);
    assertThat(appel(post("/api/v1/identity/members/" + ADMIN + "/temporary-password"), token, b).getStatus()).isEqualTo(422);
  }

  /** « ok » ou le code du refus. */
  private String changer(String token, String nouveau, String actuel) throws Exception {
    MockHttpServletResponse r = appel(put("/auth/v1/user"), token,
        "{\"password\":\"" + nouveau + "\"" + (actuel == null ? "" : ",\"current_password\":\"" + actuel + "\"") + "}");
    return r.getStatus() == 200 ? "ok" : json.readTree(r.getContentAsString()).get("error_code").asString();
  }

  @Test
  @DisplayName("tentatives limitées par compte et par adresse IP, à l'identique pour une adresse inconnue")
  void tentativesLimitees() throws Exception {
    String email = "limite-" + System.nanoTime() + "@exemple.invalid";
    assertThat(appel(post("/auth/v1/signup"), PUBLISHABLE, "{\"email\":\"" + email + "\",\"password\":\"Motdepasse-tres-long\"}").getStatus()).isEqualTo(200);
    for (String adresse : new String[] {email, "absent-" + email}) {
      for (int i = 0; i < 5; i++) assertThat(tentative("203.0.113.10", adresse).getStatus()).isEqualTo(400);
      MockHttpServletResponse r = tentative("203.0.113.10", adresse);
      assertThat(r.getStatus()).as(adresse).isEqualTo(429);
      assertThat(r.getHeader("Retry-After")).isNotNull();
      assertThat(r.getContentAsString()).contains("over_request_rate_limit");
    }
    // Une même adresse IP essaie beaucoup de comptes : 60 échecs admis, le suivant est refusé ; une autre adresse passe.
    for (int i = 0; i < 60; i++) assertThat(tentative("203.0.113.20", "robot-" + i + "@exemple.invalid").getStatus()).isEqualTo(400);
    assertThat(tentative("203.0.113.20", "robot-61@exemple.invalid").getStatus()).isEqualTo(429);
    assertThat(tentative("203.0.113.21", "robot-61@exemple.invalid").getStatus()).isEqualTo(400);
  }

  private MockHttpServletResponse tentative(String ip, String email) throws Exception {
    return appel(post("/auth/v1/token").param("grant_type", "password").with(r -> {
      r.setRemoteAddr(ip);
      return r;
    }), PUBLISHABLE, "{\"email\":\"" + email + "\",\"password\":\"mauvais\"}");
  }

  @Test
  @DisplayName("réglages publics de la connexion : lisibles sans compte")
  void reglagesPublics() throws Exception {
    JsonNode r = json.readTree(appel(get("/auth/v1/settings"), PUBLISHABLE, null).getContentAsString());
    assertThat(r.get("password_min_length").asInt()).isEqualTo(12);
    assertThat(r.get("disable_signup").asBoolean()).isFalse();
    assertThat(r.get("email_recovery").asBoolean()).isFalse();
  }
}
