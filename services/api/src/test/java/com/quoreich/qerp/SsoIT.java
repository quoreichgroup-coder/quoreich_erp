package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.quoreich.qerp.tenant.TenantContextHolder;
import com.sun.net.httpserver.HttpsConfigurator;
import com.sun.net.httpserver.HttpsServer;
import java.io.File;
import java.io.FileInputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import org.junit.jupiter.api.AfterAll;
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

/** Accès, lot F, étape 3 (V780) : connexion par un fournisseur OpenID Connect, contre un vrai serveur HTTPS en mémoire. */
@SpringBootTest(properties = {"qerp.identity.key-file=target/it-identity/signing-key.json", "qerp.identity.mfa-key-file=target/it-identity/mfa.key",
    "qerp.identity.attempts-per-address=1000", "qerp.identity.attempts-per-account-and-address=50", "qerp.identity.public-url=https://erp.exemple.invalid"})
@AutoConfigureMockMvc
class SsoIT {

  private static final String DATABASE = "qerp_it_sso";
  private static final String URL = PostgresFixture.urlOf(DATABASE);
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;
  private static final String MOT_DE_PASSE = "Motdepasse-tres-long";
  private static final String CLIENT = "qerp-client";
  private static final String SECRET = "Secret+du/client=1";
  private static HttpsServer serveur;
  private static String emetteur;
  private static RSAKey cle;
  private static RSAKey publiee;
  /** Code remis par le fournisseur → demande d'origine, modifiée au besoin par l'essai. */
  private static final Map<String, Map<String, Object>> CODES = new LinkedHashMap<>();
  private static String defi;

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) throws Exception {
    PostgresFixture.configureContext(DATABASE, registry);
    File dossier = Files.createTempDirectory("sso").toFile();
    File magasin = new File(dossier, "fournisseur.p12");
    Process p = new ProcessBuilder(System.getProperty("java.home") + "/bin/keytool", "-genkeypair", "-alias", "f", "-keyalg", "EC", "-dname", "CN=localhost",
        "-ext", "SAN=dns:localhost", "-validity", "30", "-storetype", "PKCS12", "-storepass", "fournisseur", "-keystore", magasin.getPath()).redirectErrorStream(true).start();
    String sortie = new String(p.getInputStream().readAllBytes());
    assertThat(p.waitFor()).as(sortie).isZero();
    KeyStore ks = KeyStore.getInstance("PKCS12");
    try (FileInputStream in = new FileInputStream(magasin)) {
      ks.load(in, "fournisseur".toCharArray());
    }
    File ca = new File(dossier, "ca.pem");
    Files.writeString(ca.toPath(), "-----BEGIN CERTIFICATE-----\n" + Base64.getMimeEncoder(64, "\n".getBytes()).encodeToString(ks.getCertificate("f").getEncoded()) + "\n-----END CERTIFICATE-----\n");
    KeyManagerFactory kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
    kmf.init(ks, "fournisseur".toCharArray());
    SSLContext tls = SSLContext.getInstance("TLS");
    tls.init(kmf.getKeyManagers(), null, null);
    cle = new RSAKeyGenerator(2048).keyID("k1").generate();
    publiee = cle;
    serveur = HttpsServer.create(new InetSocketAddress("localhost", 0), 0);
    serveur.setHttpsConfigurator(new HttpsConfigurator(tls));
    emetteur = "https://localhost:" + serveur.getAddress().getPort() + "/societe";
    serveur.createContext("/", e -> {
      String corps = new String(e.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
      int statut = 200;
      String rep;
      switch (e.getRequestURI().getPath()) {
        case "/societe/.well-known/openid-configuration" -> rep = "{\"issuer\":\"" + emetteur + "\",\"authorization_endpoint\":\"" + emetteur + "/autoriser\",\"token_endpoint\":\"" + emetteur
            + "/jeton\",\"jwks_uri\":\"" + emetteur + "/cles\",\"token_endpoint_auth_methods_supported\":[\"client_secret_post\"]}";
        case "/societe/cles" -> rep = new JWKSet(publiee.toPublicJWK()).toString();
        case "/societe/jeton" -> {
          Map<String, String> q = parametres(corps);
          Map<String, Object> d = CODES.remove(q.get("code"));
          if (!CLIENT.equals(q.get("client_id")) || !SECRET.equals(q.get("client_secret"))) {
            statut = 401;
            rep = "{\"error\":\"invalid_client\"}";
          } else if (d == null || !defi.equals(s256(q.get("code_verifier"))) || !String.valueOf(q.get("redirect_uri")).startsWith("https://erp.exemple.invalid/sso/")) {
            statut = 400;
            rep = "{\"error\":\"invalid_grant\"}";
          } else {
            rep = "{\"id_token\":\"" + d.get("jeton") + "\",\"access_token\":\"x\"}";
          }
        }
        default -> {
          statut = 404;
          rep = "{}";
        }
      }
      byte[] o = rep.getBytes(StandardCharsets.UTF_8);
      e.sendResponseHeaders(statut, o.length);
      e.getResponseBody().write(o);
      e.close();
    });
    serveur.start();
    registry.add("qerp.identity.sso-issuers", () -> A + "=" + emetteur + ",https://ailleurs.exemple.invalid");
    registry.add("qerp.identity.sso-ca-file", ca::getPath);
  }

  @AfterAll
  static void arreter() {
    serveur.stop(0);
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
    publiee = cle;
    admin = compte(A, "admin");
    membre = compte(A, "accountant");
    jetonAdmin = connecter(email(admin));
    connexion = appeler(action("enterprise_connection_create", jetonAdmin, Map.of("_kind", "oidc", "_label", "Compte Exemple")), 200).asString();
    enregistrer(Map.of(), 200);
  }

  @Test
  @DisplayName("Essai obligatoire, activation, rattachement par son titulaire, connexion ; le mot de passe QERP n'ouvre plus rien, sauf pour un administrateur")
  void parcours() throws Exception {
    assertThat(appeler(action("enterprise_connection_enable", jetonAdmin, Map.of("_connection_id", connexion, "_enabled", true)), 422).path("error").asString()).contains("Essayez");
    Demande essai = demander("/api/v1/identity/sso/test", jetonAdmin, Map.of("connection", connexion));
    JsonNode r = finir(essai, essai.jeton(Map.of("sub", "admin-1")), 200);
    assertThat(r.path("purpose").asString()).isEqualTo("test");
    assertThat(r.has("session")).isFalse();
    activer();

    // Pas encore rattaché.
    assertThat(seConnecter("perso-42", 403).path("error_code").asString()).isEqualTo("sso_not_linked");
    String jeton = connecter(email(membre));
    assertThat(appeler(ecrire("/api/v1/identity/sso/link", jeton, Map.of("connection", connexion, "current_password", "faux", "challenge", "x".repeat(43))), 400).path("error_code").asString())
        .isEqualTo("current_password_invalid");
    Demande lien = demander("/api/v1/identity/sso/link", jeton, Map.of("connection", connexion, "current_password", MOT_DE_PASSE));
    finir(lien, lien.jeton(Map.of("sub", "perso-42")), 200);

    JsonNode session = seConnecter("perso-42", 200);
    assertThat(session.path("user_id").asString()).isEqualTo(membre.toString());
    String sso = session.path("session").path("access_token").asString();
    assertThat(societe(sso)).isEqualTo(A);
    assertThat(PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM qerp_identity.events WHERE user_id = '" + membre + "' AND event IN ('identity_linked', 'login_sso')")).isEqualTo(2);

    // Session ouverte avant, puis nouvelle par mot de passe : refusées toutes les deux, avec le motif.
    for (String ancien : List.of(jeton, connecter(email(membre)))) {
      assertThat(societe(ancien)).isNull();
      assertThat(etat(ancien).path("refusal").asString()).isEqualTo("sso_required");
      assertThat(etat(ancien).path("sso").path("label").asString()).isEqualTo("Compte Exemple");
    }
    // L'administrateur, rattaché lui aussi, garde son mot de passe pour les pannes.
    sql("INSERT INTO qerp_identity.enterprise_identities (connection_id, external_id, user_id) VALUES ('" + connexion + "', 'admin-1', '" + admin + "')");
    assertThat(societe(connecter(email(admin)))).isEqualTo(A);

    // Délai écoulé : la session s'arrête, une nouvelle passe par le fournisseur.
    sql("UPDATE qerp_identity.sso_sessions SET opened_at = now() - interval '13 hours'");
    assertThat(societe(sso)).isNull();
    assertThat(etat(sso).path("refusal").asString()).isEqualTo("sso_expired");
    assertThat(societe(seConnecter("perso-42", 200).path("session").path("access_token").asString())).isEqualTo(A);

    // Membre désactivé, puis connexion arrêtée.
    sql("UPDATE qerp_identity.accounts SET disabled_at = now() WHERE user_id = '" + membre + "'");
    assertThat(seConnecter("perso-42", 403).path("error_code").asString()).isEqualTo("user_banned");
    sql("UPDATE qerp_identity.accounts SET disabled_at = NULL WHERE user_id = '" + membre + "'");
    appeler(action("enterprise_connection_enable", jetonAdmin, Map.of("_connection_id", connexion, "_enabled", false)), 200);
    assertThat(appeler(commencer(Map.of("code", code, "challenge", "x".repeat(43))), 404).path("error_code").asString()).isEqualTo("sso_unknown");
    assertThat(societe(connecter(email(membre)))).isEqualTo(A);
  }

  @Test
  @DisplayName("Réponses falsifiées : signature, destinataire, émetteur, nonce, date, code d'un autre, demande rejouée ou modifiée")
  void falsifications() throws Exception {
    activerSansEssai();
    sql("INSERT INTO qerp_identity.enterprise_identities (connection_id, external_id, user_id) VALUES ('" + connexion + "', 'perso-42', '" + membre + "')");
    Map<String, Object> bon = Map.of("sub", "perso-42");
    List<Map<String, Object>> faux = new ArrayList<>();
    faux.add(Map.of("sub", "perso-42", "iss", "https://ailleurs.exemple.invalid"));
    faux.add(Map.of("sub", "perso-42", "aud", "autre-application"));
    faux.add(Map.of("sub", "perso-42", "aud", List.of(CLIENT, "autre-application")));
    faux.add(Map.of("sub", "perso-42", "nonce", "devine"));
    faux.add(Map.of("sub", "perso-42", "exp", Date.from(Instant.now().minusSeconds(300))));
    faux.add(Map.of("sub", "perso-42", "iat", Date.from(Instant.now().minusSeconds(3600))));
    faux.add(Map.of("sub", " "));
    for (Map<String, Object> f : faux) {
      Demande d = demande();
      assertThat(finir(d, d.jeton(f), 403).path("error_code").asString()).as("%s", f).isEqualTo("sso_refused");
    }
    // Signé par une autre clé, et sans signature.
    Demande d = demande();
    assertThat(finir(d, signer(new RSAKeyGenerator(2048).keyID("k1").generate(), d, bon), 403).path("error_code").asString()).isEqualTo("sso_refused");
    d = demande();
    String nu = Base64.getUrlEncoder().withoutPadding().encodeToString("{\"alg\":\"none\"}".getBytes()) + "." + d.jeton(bon).split("\\.")[1] + ".";
    assertThat(finir(d, nu, 403).path("error_code").asString()).isEqualTo("sso_refused");

    // Code glissé dans un autre navigateur : il n'a pas le secret PKCE de la demande.
    d = demande();
    remettre("vole", d.jeton(bon));
    assertThat(appeler(terminer(Map.of("state", d.state(), "code", "vole", "verifier", "a".repeat(43))), 400).path("error_code").asString()).isEqualTo("sso_state");
    // Demande modifiée, et réglages changés pendant la connexion.
    assertThat(appeler(terminer(Map.of("state", d.state().substring(0, d.state().length() - 4) + "AAAA", "code", "vole", "verifier", d.verifier())), 400).path("error_code").asString()).isEqualTo("sso_state");
    assertThat(appeler(terminer(Map.of("state", d.state(), "code", "vole", "verifier", d.verifier(), "iss", "https://ailleurs.exemple.invalid")), 403).path("error_code").asString()).isEqualTo("sso_refused");
    // Réponse reçue à l'adresse d'une autre connexion : elle ne part vers aucun fournisseur.
    assertThat(appeler(terminer(Map.of("state", d.state(), "code", "vole", "verifier", d.verifier(), "connection", UUID.randomUUID().toString())), 400).path("error_code").asString()).isEqualTo("sso_state");
    // La bonne demande passe, une seule fois.
    assertThat(appeler(terminer(Map.of("state", d.state(), "code", "vole", "verifier", d.verifier(), "iss", emetteur)), 200).path("user_id").asString()).isEqualTo(membre.toString());
    assertThat(appeler(terminer(Map.of("state", d.state(), "code", "vole", "verifier", d.verifier())), 403).path("error_code").asString()).isEqualTo("sso_refused");
    d = demande();
    enregistrer(Map.of("session_hours", 24), 200);
    assertThat(finir(d, d.jeton(bon), 400).path("error_code").asString()).isEqualTo("sso_state");

    // Le fournisseur renouvelle sa clé : relue, au plus une fois par minute.
    RSAKey nouvelle = new RSAKeyGenerator(2048).keyID("k2").generate();
    publiee = nouvelle;
    d = demande();
    assertThat(finir(d, signer(nouvelle, d, bon), 403).path("error_code").asString()).isEqualTo("sso_refused");
  }

  @Test
  @DisplayName("Première connexion : compte créé seulement si la société l'a choisi et si l'adresse est vérifiée ; jamais à la place d'un compte existant")
  void creation() throws Exception {
    String role = PostgresFixture.textAsAdmin(DATABASE, "SELECT id::text FROM erp_roles WHERE tenant_id = '" + A + "' AND code = 'viewer'");
    String roleAdmin = PostgresFixture.textAsAdmin(DATABASE, "SELECT id::text FROM erp_roles WHERE tenant_id = '" + A + "' AND code = 'admin'");
    enregistrer(Map.of("auto_create", true, "default_role_id", roleAdmin), 422);
    // Son propre fournisseur pourrait affirmer l'adresse d'une personne d'une autre société : seule société de l'installation exigée.
    enregistrer(Map.of("auto_create", true, "default_role_id", role), 422);
    List<String> ailleurs = List.of(PostgresFixture.textAsAdmin(DATABASE, "SELECT string_agg(id::text, ',') FROM profiles WHERE tenant_id = '" + B + "'").split(","));
    sql("UPDATE profiles SET tenant_id = NULL WHERE tenant_id = '" + B + "'");
    enregistrer(Map.of("auto_create", true, "default_role_id", role), 200);
    activerSansEssai();
    String adresse = "nouveau-" + UUID.randomUUID() + "@exemple.invalid";
    Demande d = demande();
    assertThat(finir(d, d.jeton(Map.of("sub", "neuf-1", "email", adresse)), 403).path("error_code").asString()).isEqualTo("sso_not_linked");
    d = demande();
    JsonNode r = finir(d, d.jeton(Map.of("sub", "neuf-1", "email", adresse, "email_verified", true, "name", "Awa Exemple")), 200);
    assertThat(societe(r.path("session").path("access_token").asString())).isEqualTo(A);
    assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT string_agg(r.code, ',') FROM user_role_assignments a JOIN erp_roles r ON r.id = a.role_id WHERE a.user_id = '" + r.path("user_id").asString() + "'")).isEqualTo("viewer");
    // L'adresse d'un compte existant, d'ici ou d'une autre société, ne donne pas ce compte.
    UUID sansSociete = UUID.randomUUID();
    sql("SELECT qerp_identity.account_create('" + sansSociete + "', '" + email(sansSociete) + "', NULL, 'Sans société')");
    for (UUID existant : List.of(membre, sansSociete)) {
      d = demande();
      assertThat(finir(d, d.jeton(Map.of("sub", "usurpe-" + existant, "email", email(existant), "email_verified", true)), 403).path("error_code").asString()).isEqualTo("sso_not_linked");
    }
    for (String p : ailleurs) sql("UPDATE profiles SET tenant_id = '" + B + "' WHERE id = '" + p + "'");
  }

  @Test
  @DisplayName("Un gestionnaire sans rôle d'administrateur ne lève pas les protections ; un administrateur seul peut détacher son compte")
  void delegation() throws Exception {
    UUID gestionnaire = compte(A, "viewer");
    sql("WITH r AS (INSERT INTO erp_roles (tenant_id, name) VALUES ('" + A + "', 'Connexions " + gestionnaire + "') RETURNING id), p AS (INSERT INTO erp_role_permissions (role_id, permission_code)"
        + " SELECT id, 'security.enterprise_login' FROM r) INSERT INTO user_role_assignments (user_id, role_id, tenant_id) SELECT '" + gestionnaire + "', id, '" + A + "' FROM r");
    String admin_ = jetonAdmin;
    jetonAdmin = connecter(email(gestionnaire));
    enregistrer(Map.of("session_hours", 8), 200);
    enregistrer(Map.of("session_hours", 24), 403);
    enregistrer(Map.of("required_for_members", false), 403);
    activerSansEssai();
    assertThat(appeler(action("enterprise_connection_enable", jetonAdmin, Map.of("_connection_id", connexion, "_enabled", false)), 403).path("error").asString()).contains("administrateur");
    jetonAdmin = admin_;
    sql("INSERT INTO qerp_identity.enterprise_identities (connection_id, external_id, user_id, linked_by) VALUES ('" + connexion + "', 'admin-1', '" + admin + "', '" + admin + "')");
    appeler(ecrire("/api/v1/identity/directory/connections/" + connexion + "/members/" + admin + "/release", jetonAdmin, Map.of()), 200);
    assertThat(societe(connecter(email(admin)))).isEqualTo(A);
  }

  @Test
  @DisplayName("Réglage : secret jamais rendu, fournisseur figé une fois actif, droit et société contrôlés, fournisseurs limités par l'exploitant")
  void reglage() throws Exception {
    JsonNode lu = appeler(action("enterprise_connections", jetonAdmin, Map.of()), 200);
    assertThat(lu.toString()).contains("qerp-client").doesNotContain("client_secret").doesNotContain(SECRET);
    assertThat(PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM qerp_identity.enterprise_sso WHERE client_secret = '" + SECRET + "'")).isZero();
    enregistrer(Map.of("issuer", "https://ailleurs.exemple.invalid"), 422);
    enregistrer(Map.of("provider", "microsoft", "directory", "9188040d-6c67-4c5b-b112-36a304b66dad"), 422);
    enregistrer(Map.of("provider", "google"), 422);
    activerSansEssai();
    enregistrer(Map.of("client_id", "autre"), 422);
    // Le secret expire : il se remplace sans arrêter la connexion.
    enregistrer(Map.of("client_secret", "Nouveau"), 200);
    Demande d = demande();
    assertThat(finir(d, d.jeton(Map.of("sub", "x")), 424).path("error_code").asString()).isEqualTo("sso_secret");

    String jetonMembre = connecter(email(membre));
    for (String chemin : List.of("save", "test", "setup")) {
      appeler(ecrire("/api/v1/identity/sso/" + chemin, jetonMembre, Map.of("connection", connexion, "provider", "other", "issuer", emetteur, "client_id", "x", "challenge", "x".repeat(43))), 403);
    }
    String jetonB = connecter(email(compte(B, "admin")));
    appeler(ecrire("/api/v1/identity/sso/test", jetonB, Map.of("connection", connexion, "challenge", "x".repeat(43))), 404);
    assertThat(appeler(action2("sso_own", jetonB), 200)).isEmpty();
    // Plusieurs sociétés ici : l'écran de connexion ne cite personne.
    JsonNode public_ = appeler(get("/auth/v1/settings"), 200).path("sso");
    assertThat(public_.path("by_code").asBoolean()).isTrue();
    assertThat(public_.path("choices")).isEmpty();
  }

  // ─── Outils ───

  private record Demande(String state, String nonce, String verifier) {

    String jeton(Map<String, Object> contenu) {
      return signer(cle, this, contenu);
    }
  }

  private static String signer(RSAKey avec, Demande d, Map<String, Object> contenu) {
    try {
      JWTClaimsSet.Builder c = new JWTClaimsSet.Builder().issuer(emetteur).audience(CLIENT).issueTime(new Date()).expirationTime(Date.from(Instant.now().plusSeconds(300))).claim("nonce", d.nonce());
      contenu.forEach(c::claim);
      SignedJWT jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(avec.getKeyID()).build(), c.build());
      jwt.sign(new RSASSASigner(avec));
      return jwt.serialize();
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  private static void remettre(String code, String jeton) {
    CODES.put(code, Map.of("jeton", jeton));
  }

  private Demande demander(String chemin, String jeton, Map<String, Object> corps) throws Exception {
    String verifier = UUID.randomUUID().toString().replace("-", "") + "abcdefghijk";
    defi = s256(verifier);
    Map<String, Object> b = new LinkedHashMap<>(corps);
    b.put("challenge", defi);
    JsonNode r = appeler(jeton == null ? commencer(b) : ecrire(chemin, jeton, b), 200);
    URI url = URI.create(r.path("url").asString());
    assertThat(url.toString()).startsWith(emetteur + "/autoriser?");
    Map<String, String> q = parametres(url.getRawQuery());
    assertThat(q).containsEntry("code_challenge", defi).containsEntry("code_challenge_method", "S256").containsEntry("redirect_uri", "https://erp.exemple.invalid/sso/" + connexion).containsEntry("response_type", "code");
    return new Demande(q.get("state"), q.get("nonce"), verifier);
  }

  private Demande demande() throws Exception {
    return demander("/auth/v1/sso/start", null, Map.of("code", code.substring(0, 5) + "-" + code.substring(5).toLowerCase()));
  }

  private JsonNode finir(Demande d, String jeton, int statut) throws Exception {
    String c = UUID.randomUUID().toString();
    remettre(c, jeton);
    return appeler(terminer(Map.of("state", d.state(), "code", c, "verifier", d.verifier())), statut);
  }

  private JsonNode seConnecter(String personne, int statut) throws Exception {
    Demande d = demande();
    return finir(d, d.jeton(Map.of("sub", personne)), statut);
  }

  private void enregistrer(Map<String, Object> change, int statut) throws Exception {
    Map<String, Object> b = new LinkedHashMap<>(Map.of("connection", connexion, "provider", "other", "issuer", emetteur, "client_id", CLIENT, "client_secret", SECRET, "session_hours", 12,
        "required_for_members", true));
    b.putAll(change);
    appeler(ecrire("/api/v1/identity/sso/save", jetonAdmin, b), statut);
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
    sql("SELECT qerp_identity.account_create('" + id + "', 'sso-" + id + "@exemple.invalid', '" + new BCryptPasswordEncoder(4).encode(MOT_DE_PASSE) + "', 'Membre " + role + "')");
    sql("UPDATE profiles SET tenant_id = '" + societe + "' WHERE id = '" + id + "'");
    PostgresFixture.grantRoles(DATABASE, id.toString(), role, societe);
    return id;
  }

  private static String email(UUID id) {
    return "sso-" + id + "@exemple.invalid";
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

  private MockHttpServletRequestBuilder commencer(Map<String, Object> corps) {
    return post("/auth/v1/sso/start").contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(corps));
  }

  private MockHttpServletRequestBuilder terminer(Map<String, Object> corps) {
    Map<String, Object> b = new LinkedHashMap<>(corps);
    b.putIfAbsent("connection", connexion);
    return post("/auth/v1/sso/finish").contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(b));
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
