package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.quoreich.qerp.identity.SamlIdp;
import com.quoreich.qerp.tenant.TenantContextHolder;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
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

/** Accès, lot F, étape 3 (V800) : connexion par un fournisseur SAML, de la demande à la session. Réponses truquées : SamlProviderTest. */
@SpringBootTest(properties = {"qerp.identity.key-file=target/it-identity/signing-key.json", "qerp.identity.mfa-key-file=target/it-identity/mfa.key",
    "qerp.identity.attempts-per-address=1000", "qerp.identity.attempts-per-account-and-address=50", "qerp.identity.public-url=https://erp.exemple.invalid",
    "qerp.identity.api-url=https://api.exemple.invalid"})
@AutoConfigureMockMvc
class SamlIT {

  private static final String DATABASE = "qerp_it_saml";
  private static final String URL = PostgresFixture.urlOf(DATABASE);
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;
  private static final String MOT_DE_PASSE = "Motdepasse-tres-long";
  private static SamlIdp idp;
  private static SamlIdp autre;
  private static JsonNode cas;

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeAll
  static void fournisseurs() throws Exception {
    idp = new SamlIdp();
    autre = new SamlIdp();
    cas = tools.jackson.databind.json.JsonMapper.shared().readTree(SamlIT.class.getResourceAsStream("/fixtures/saml-cases.json"));
  }

  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper json;
  private UUID admin;
  private UUID membre;
  private String jetonAdmin;
  private String connexion;
  private String code;

  @BeforeEach
  void preparer() throws Exception {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    for (String t : new String[] {A, B}) {
      sql("INSERT INTO qerp_identity.tenant_security (tenant_id, mfa_policy) VALUES ('" + t + "', 'off') ON CONFLICT (tenant_id) DO UPDATE SET mfa_policy = 'off'");
    }
    sql("DELETE FROM qerp_identity.enterprise_identities");
    sql("DELETE FROM qerp_identity.enterprise_connections");
    admin = compte(A, "admin");
    membre = compte(A, "accountant");
    jetonAdmin = connecter(email(admin));
    connexion = appeler(action("enterprise_connection_create", jetonAdmin, Map.of("_kind", "saml", "_label", "Portail Exemple")), 200).asString();
    enregistrer(jetonAdmin, Map.of("metadata", metadonnees(idp)), 200);
  }

  @Test
  @DisplayName("Essai obligatoire, activation, rattachement, connexion ; le mot de passe QERP n'ouvre plus rien au membre")
  void parcours() throws Exception {
    assertThat(appeler(ecrire("/api/v1/identity/sso/setup", jetonAdmin, Map.of()), 200).path("acs_uri").asString()).isEqualTo("https://api.exemple.invalid/auth/v1/sso/acs/");
    assertThat(appeler(action("enterprise_connection_enable", jetonAdmin, Map.of("_connection_id", connexion, "_enabled", true)), 422).path("error").asString()).contains("Essayez");
    Demande essai = demander("/api/v1/identity/sso/test", jetonAdmin, Map.of("connection", connexion));
    JsonNode r = finir(essai, essai.reponse("admin-1"), 200);
    assertThat(r.path("purpose").asString()).isEqualTo("test");
    assertThat(r.path("person").path("name").asString()).isEqualTo("Awa Exemple");
    assertThat(r.has("session")).isFalse();
    activer();

    Demande d = demande();
    assertThat(finir(d, d.reponse("perso-42"), 403).path("error_code").asString()).isEqualTo("sso_not_linked");
    Demande lien = demander("/api/v1/identity/sso/link", connecter(email(membre)), Map.of("connection", connexion, "current_password", MOT_DE_PASSE));
    // Session du fournisseur ouverte bien avant la demande : peut-être celle de la personne d'avant.
    String avant = lien.xml("perso-42").replaceFirst("AuthnInstant=\"[^\"]+\"", "AuthnInstant=\"" + Instant.now().minusSeconds(3600) + "\"");
    assertThat(finir(lien, idp.sign(avant, "Assertion", false), 403).path("error_code").asString()).isEqualTo("sso_again");
    finir(lien, lien.reponse("perso-42"), 200);
    d = demande();
    JsonNode session = finir(d, d.reponse("perso-42"), 200);
    assertThat(session.path("user_id").asString()).isEqualTo(membre.toString());
    assertThat(societe(session.path("session").path("access_token").asString())).isEqualTo(A);
    String ancien = connecter(email(membre));
    assertThat(societe(ancien)).isNull();
    assertThat(etat(ancien).path("sso").path("provider").asString()).isEqualTo("saml");
  }

  @Test
  @DisplayName("Une réponse ne sert qu'une fois, dans l'onglet qui l'a demandée, à l'adresse de sa connexion et pour les réglages du moment")
  void liaison() throws Exception {
    activerSansEssai();
    sql("INSERT INTO qerp_identity.enterprise_identities (connection_id, external_id, user_id) VALUES ('" + connexion + "', 'perso-42', '" + membre + "')");
    Demande d = demande();
    String bonne = d.reponse("perso-42");
    Map<String, String> retour = recevoir(bonne, d.id());
    assertThat(retour).containsEntry("state", d.id()).containsKey("code");
    // Glissée dans un autre onglet : ni le secret, ni la demande ne correspondent.
    Demande ailleurs = demande();
    assertThat(appeler(terminer(ailleurs.state(), retour.get("code"), ailleurs.verifier()), 400).path("error_code").asString()).isEqualTo("sso_state");
    assertThat(appeler(terminer(d.state(), retour.get("code"), "a".repeat(43)), 400).path("error_code").asString()).isEqualTo("sso_state");
    assertThat(appeler(terminer(d.state(), retour.get("code").substring(0, 60), d.verifier()), 400).path("error_code").asString()).isEqualTo("sso_state");
    assertThat(appeler(terminer(d.state(), retour.get("code"), d.verifier()), 200).path("user_id").asString()).isEqualTo(membre.toString());
    // Rejouée, y compris renvoyée une seconde fois au serveur.
    assertThat(appeler(terminer(d.state(), recevoir(bonne, d.id()).get("code"), d.verifier()), 400).path("error_code").asString()).isEqualTo("sso_state");
    // Réglages changés entre-temps.
    d = demande();
    String code_ = recevoir(d.reponse("perso-42"), d.id()).get("code");
    enregistrer(jetonAdmin, Map.of("session_hours", 24), 200);
    assertThat(appeler(terminer(d.state(), code_, d.verifier()), 400).path("error_code").asString()).isEqualTo("sso_state");

    // Refus : retour vers la page de connexion, avec un motif et jamais de détail.
    d = demande();
    assertThat(recevoir(autre.sign(d.xml("perso-42"), "Assertion", false), d.id())).containsEntry("error", "refused").containsEntry("state", d.id()).doesNotContainKey("code");
    assertThat(recevoir("<x/>", "<script>")).containsEntry("error", "refused").containsEntry("state", "");
    // Ouverte depuis le portail de l'entreprise : rien ne s'ouvre, la connexion repart de QERP.
    assertThat(adresse(idp.sign(d.xml("perso-42").replace("SubjectConfirmationData InResponseTo=\"" + d.id() + "\"", "SubjectConfirmationData"), "Assertion", false), "", connexion))
        .isEqualTo("https://erp.exemple.invalid/login?entreprise=" + code);
    assertThat(adresse(bonne, "", UUID.randomUUID().toString())).isEqualTo("https://erp.exemple.invalid/login");
  }

  @Test
  @DisplayName("Le certificat permet d'entrer au nom de tous : administrateur seul ; il se renouvelle sans arrêter la connexion")
  void reglage() throws Exception {
    assertThat(appeler(action("enterprise_connections", jetonAdmin, Map.of()), 200).toString()).contains("certificates_until").doesNotContain(idp.certificate);
    enregistrer(jetonAdmin, Map.of("metadata", "<x/>"), 422);
    UUID gestionnaire = compte(A, "viewer");
    sql("WITH r AS (INSERT INTO erp_roles (tenant_id, name) VALUES ('" + A + "', 'Connexions " + gestionnaire + "') RETURNING id), p AS (INSERT INTO erp_role_permissions (role_id, permission_code)"
        + " SELECT id, 'security.enterprise_login' FROM r) INSERT INTO user_role_assignments (user_id, role_id, tenant_id) SELECT '" + gestionnaire + "', id, '" + A + "' FROM r");
    String jeton = connecter(email(gestionnaire));
    enregistrer(jeton, Map.of("session_hours", 8), 200);
    enregistrer(jeton, Map.of("session_hours", 8, "metadata", metadonnees(autre)), 403);
    enregistrer(jeton, Map.of("session_hours", 8, "id_attribute", "uid"), 403);

    sql("UPDATE qerp_identity.enterprise_sso SET tested_at = now()");
    enregistrer(jetonAdmin, Map.of(), 200);
    assertThat(PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM qerp_identity.enterprise_sso WHERE tested_at >= updated_at")).as("même fournisseur : essai gardé").isEqualTo(1);
    activer();
    sql("INSERT INTO qerp_identity.enterprise_identities (connection_id, external_id, user_id) VALUES ('" + connexion + "', 'perso-42', '" + membre + "')");
    enregistrer(jetonAdmin, Map.of("id_attribute", "uid"), 422);
    enregistrer(jetonAdmin, Map.of("metadata", metadonnees(idp).replace("services/trust", "autre")), 422);
    enregistrer(jetonAdmin, Map.of("metadata", metadonnees(autre)), 200);
    Demande d = demande();
    assertThat(recevoir(d.reponse("perso-42"), d.id())).containsEntry("error", "refused");
    d = demande();
    finir(d, autre.sign(d.xml("perso-42"), "Response", false), 200);

    // Une connexion SAML ne reçoit pas les réglages d'un autre genre, et l'inverse.
    appeler(ecrire("/api/v1/identity/sso/save", jetonAdmin, Map.of("connection", connexion, "provider", "microsoft", "directory", "72f988bf-86f1-41af-91ab-2d7cd011db47", "client_id", "x",
        "client_secret", "y")), 422);
    String jetonB = connecter(email(compte(B, "admin")));
    enregistrer(jetonB, Map.of("metadata", metadonnees(autre)), 404);
    assertThat(appeler(get("/auth/v1/settings"), 200).path("sso").path("by_code").asBoolean()).isTrue();
  }

  // ─── Outils ───

  private record Demande(String id, String state, String verifier, String connexion) {

    String xml(String personne) {
      Instant now = Instant.now();
      return cas.path("template").asString().replace("{NOW}", now.toString()).replace("{SOON}", now.plusSeconds(300).toString()).replace("{ACS}", "https://api.exemple.invalid/auth/v1/sso/acs/" + connexion)
          .replace("{ISSUER}", cas.path("issuer").asString()).replace("{ENTITY}", "https://erp.exemple.invalid/sso/" + connexion)
          // Guillemets compris : un numéro tiré au hasard peut commencer par _a1 ou _d1.
          .replace("\"_a1\"", "\"_" + UUID.randomUUID() + "\"").replace("\"_d1\"", "\"" + id + "\"")
          .replace("perso-42", personne);
    }

    String reponse(String personne) throws Exception {
      return idp.sign(xml(personne), "Assertion", false);
    }
  }

  private static String metadonnees(SamlIdp de) {
    return cas.path("metadata").asString().replace("{CERTIFICATE}", de.certificate);
  }

  private Demande demander(String chemin, String jeton, Map<String, Object> corps) throws Exception {
    String verifier = UUID.randomUUID().toString().replace("-", "") + "abcdefghijk";
    Map<String, Object> b = new LinkedHashMap<>(corps);
    b.put("challenge", s256(verifier));
    JsonNode r = appeler(jeton == null ? post(chemin).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(b)) : ecrire(chemin, jeton, b), 200);
    assertThat(r.path("url").asString()).startsWith("https://idp.exemple.invalid/redirect?SAMLRequest=");
    return new Demande(parametres(URI.create(r.path("url").asString()).getRawQuery()).get("RelayState"), r.path("state").asString(), verifier, connexion);
  }

  private Demande demande() throws Exception {
    return demander("/auth/v1/sso/start", null, Map.of("code", code));
  }

  /** Formulaire envoyé par la page du fournisseur : une autre origine. */
  private String adresse(String xml, String relai, String vers) throws Exception {
    MockHttpServletResponse r = mvc.perform(post("/auth/v1/sso/acs/" + vers).header("Origin", "https://idp.exemple.invalid").contentType(MediaType.APPLICATION_FORM_URLENCODED)
        .param("SAMLResponse", Base64.getEncoder().encodeToString(xml.getBytes(StandardCharsets.UTF_8))).param("RelayState", relai)).andReturn().getResponse();
    TenantContextHolder.clear();
    assertThat(r.getStatus()).as(r.getContentAsString()).isEqualTo(303);
    return r.getHeader("Location");
  }

  private Map<String, String> recevoir(String xml, String relai) throws Exception {
    String a = adresse(xml, relai, connexion);
    assertThat(a).startsWith("https://erp.exemple.invalid/sso/" + connexion + "?");
    return parametres(a.substring(a.indexOf('?') + 1));
  }

  private MockHttpServletRequestBuilder terminer(String state, String code, String verifier) {
    return post("/auth/v1/sso/finish").contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("state", state, "code", code, "verifier", verifier, "connection", connexion)));
  }

  private JsonNode finir(Demande d, String xml, int statut) throws Exception {
    return appeler(terminer(d.state(), recevoir(xml, d.id()).get("code"), d.verifier()), statut);
  }

  private void enregistrer(String jeton, Map<String, Object> change, int statut) throws Exception {
    Map<String, Object> b = new LinkedHashMap<>(Map.of("connection", connexion, "provider", "saml", "session_hours", 12, "required_for_members", true));
    b.putAll(change);
    appeler(ecrire("/api/v1/identity/sso/save", jeton, b), statut);
    code = PostgresFixture.textAsAdmin(DATABASE, "SELECT login_code FROM qerp_identity.enterprise_sso WHERE connection_id = '" + connexion + "'");
  }

  private void activer() throws Exception {
    appeler(action("enterprise_connection_enable", jetonAdmin, Map.of("_connection_id", connexion, "_enabled", true)), 200);
  }

  private void activerSansEssai() throws Exception {
    sql("UPDATE qerp_identity.enterprise_sso SET tested_at = now()");
    activer();
  }

  private UUID compte(String societe, String role) {
    UUID id = UUID.randomUUID();
    sql("SELECT qerp_identity.account_create('" + id + "', 'saml-" + id + "@exemple.invalid', '" + new BCryptPasswordEncoder(4).encode(MOT_DE_PASSE) + "', 'Membre " + role + "')");
    sql("UPDATE profiles SET tenant_id = '" + societe + "' WHERE id = '" + id + "'");
    PostgresFixture.grantRoles(DATABASE, id.toString(), role, societe);
    return id;
  }

  private static String email(UUID id) {
    return "saml-" + id + "@exemple.invalid";
  }

  private String connecter(String email) throws Exception {
    return appeler(post("/auth/v1/token").param("grant_type", "password").contentType(MediaType.APPLICATION_JSON)
        .content(json.writeValueAsString(Map.of("email", email, "password", MOT_DE_PASSE))), 200).path("access_token").asString();
  }

  private String societe(String jeton) throws Exception {
    JsonNode r = appeler(get("/api/v1/authorizations/me").header("Authorization", "Bearer " + jeton), 200);
    return r.path("roles").isEmpty() ? null : A;
  }

  private JsonNode etat(String jeton) throws Exception {
    return appeler(action2("mfa_status", jeton), 200);
  }

  private MockHttpServletRequestBuilder action(String nom, String jeton, Map<String, Object> corps) {
    return ecrire("/api/v1/identity/security/actions/" + nom, jeton, corps);
  }

  private MockHttpServletRequestBuilder action2(String nom, String jeton) {
    return ecrire("/api/v1/identity/mfa/actions/" + nom, jeton, Map.of());
  }

  private MockHttpServletRequestBuilder ecrire(String chemin, String jeton, Map<String, Object> corps) {
    return post(chemin).header("Authorization", "Bearer " + jeton).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(corps));
  }

  private JsonNode appeler(MockHttpServletRequestBuilder requete, int attendu) throws Exception {
    MockHttpServletResponse r = mvc.perform(requete).andReturn().getResponse();
    TenantContextHolder.clear();
    String corps = r.getContentAsString(StandardCharsets.UTF_8);
    assertThat(r.getStatus()).as(corps).isEqualTo(attendu);
    return json.readTree(corps.isEmpty() ? "null" : corps);
  }

  private static Map<String, String> parametres(String q) {
    Map<String, String> m = new LinkedHashMap<>();
    for (String p : q.split("&")) m.put(p.substring(0, p.indexOf('=')), URLDecoder.decode(p.substring(p.indexOf('=') + 1), StandardCharsets.UTF_8));
    return m;
  }

  private static String s256(String s) {
    try {
      return Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.US_ASCII)));
    } catch (java.security.NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }

  private static void sql(String requete) {
    PostgresFixture.execute(URL, requete);
  }
}
