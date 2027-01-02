package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.quoreich.qerp.identity.PasskeyDevice;
import com.quoreich.qerp.tenant.TenantContextHolder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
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

/** Accès, lot F, étape 4 (V810) : clés d'accès, avec un appareil simulé qui signe vraiment. */
@SpringBootTest(properties = {"qerp.identity.key-file=target/it-identity/signing-key.json", "qerp.identity.mfa-key-file=target/it-identity/mfa.key",
    "qerp.identity.attempts-per-address=1000", "qerp.identity.attempts-per-account-and-address=50", "qerp.identity.public-url=https://erp.exemple.invalid"})
@AutoConfigureMockMvc
class PasskeyIT {

  private static final String DATABASE = "qerp_it_passkey";
  private static final String SITE = "https://erp.exemple.invalid";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String MOT_DE_PASSE = "Motdepasse-tres-long";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper json;
  private UUID admin;
  private UUID membre;

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    sql("DELETE FROM qerp_identity.tenant_security WHERE tenant_id = '" + A + "'");
    sql("DELETE FROM qerp_identity.enterprise_connections");
    admin = compte("admin");
    membre = compte("viewer");
  }

  @Test
  @DisplayName("Ajouter une clé, entrer sans mot de passe, la renommer, la retirer : les autres sessions qu'elle a ouvertes se ferment")
  void parcours() throws Exception {
    String jeton = connecter(membre);
    assertThat(appeler(get("/auth/v1/settings"), 200).path("passkeys").asBoolean()).isTrue();
    PasskeyDevice telephone = ajouter(jeton, "Chrome · Android");
    JsonNode s = entrer(telephone, 200);
    assertThat(s.path("user_id").asString()).isEqualTo(membre.toString());
    String cle = acces(s);
    assertThat(societe(cle)).isTrue();
    String autre = acces(entrer(telephone, 200));

    JsonNode k = etat(cle).path("passkeys").get(0);
    assertThat(k.path("name").asString()).isEqualTo("Chrome · Android");
    assertThat(k.path("last_used_at").isNull()).isFalse();
    mien("passkey_rename", cle, Map.of("_passkey_id", k.path("id").asString(), "_name", "Mon téléphone"), 200);
    // La clé d'un autre ne se touche pas.
    String voisin = connecter(compte("viewer"));
    for (String f : List.of("passkey_rename", "passkey_remove")) {
      mien(f, voisin, f.endsWith("rename") ? Map.of("_passkey_id", k.path("id").asString(), "_name", "x") : Map.of("_passkey_id", k.path("id").asString()), 422);
    }
    assertThat(etat(voisin).path("passkeys")).isEmpty();
    mien("passkey_remove", cle, Map.of("_passkey_id", k.path("id").asString()), 200);
    assertThat(societe(cle)).isTrue();
    mvc.perform(get("/api/v1/authorizations/me").header("Authorization", "Bearer " + autre));
    TenantContextHolder.clear();
    assertThat(compter("qerp_identity.sessions WHERE user_id = '" + membre + "' AND revoked_at IS NOT NULL")).isEqualTo(1);
    assertThat(motif(entrer(telephone, 400))).isEqualTo("passkey_unknown");
    assertThat(compter("qerp_identity.events WHERE user_id = '" + membre + "' AND event IN ('passkey_added', 'login_passkey', 'passkey_removed')")).isEqualTo(4);
  }

  @Test
  @DisplayName("Une clé vaut les deux facteurs, mais ne dispense pas un compte qui les doit d'enregistrer une application")
  void secondFacteur() throws Exception {
    String jeton = connecter(membre);
    PasskeyDevice appareil = ajouter(jeton, null);
    sql("INSERT INTO qerp_identity.tenant_security (tenant_id, mfa_policy) VALUES ('" + A + "', 'everyone')");
    String sans = acces(entrer(appareil, 200));
    assertThat(societe(sans)).isFalse();
    assertThat(mfa(sans).path("blocked").asBoolean()).isTrue();
    application(membre);
    // Le mot de passe seul ne suffit plus ; la clé, si.
    String motDePasse = connecter(membre);
    assertThat(societe(motDePasse)).isFalse();
    String cle = acces(entrer(appareil, 200));
    assertThat(societe(cle)).isTrue();
    assertThat(mfa(cle).path("fresh").asBoolean()).isTrue();
    assertThat(mfa(cle).path("passkeys").asInt()).isEqualTo(1);
    // Mot de passe connu, code manquant : ni lecture ni ajout de clé.
    mien("passkey_status", motDePasse, Map.of(), 403);
    appeler(ecrire("/api/v1/identity/passkeys/start", motDePasse, Map.of()), 403);
  }

  @Test
  @DisplayName("Ajouter une clé demande une preuve d'identité récente, que la session laissée ouverte ne donne pas")
  void preuveRecente() throws Exception {
    String jeton = connecter(membre);
    sql("UPDATE qerp_identity.sessions SET created_at = now() - interval '11 minutes' WHERE user_id = '" + membre + "'");
    assertThat(etat(jeton).path("refusal").asString()).isEqualTo("stale");
    assertThat(motif(appeler(ecrire("/api/v1/identity/passkeys/start", jeton, Map.of()), 403))).isEqualTo("passkey_stale");
    // Demande d'ajout obtenue à temps.
    String neuf = connecter(membre);
    JsonNode d = appeler(ecrire("/api/v1/identity/passkeys/start", neuf, Map.of()), 200);
    PasskeyDevice appareil = new PasskeyDevice(SITE);
    Map<String, Object> reponse = appareil.create(d.path("options").path("challenge").asString(), d.path("options").path("user").path("id").asString());
    // Demande d'un compte, présentée par un autre.
    assertThat(motif(appeler(ecrire("/api/v1/identity/passkeys/finish", connecter(compte("viewer")), Map.of("state", d.path("state").asString(), "credential", reponse)), 400))).isEqualTo("passkey_expired");
    // Session fermée entre-temps (remise à zéro du compte) : rien n'est ajouté.
    sql("UPDATE qerp_identity.sessions SET revoked_at = now(), revoked_reason = 'admin_reset' WHERE user_id = '" + membre + "'");
    mvc.perform(ecrire("/api/v1/identity/passkeys/finish", neuf, Map.of("state", d.path("state").asString(), "credential", reponse)));
    TenantContextHolder.clear();
    assertThat(compter("qerp_identity.passkeys WHERE user_id = '" + membre + "'")).isZero();
    // Demande commencée à temps : elle porte la preuve, l'appareil ne garde pas une clé refusée.
    sql("UPDATE qerp_identity.sessions SET revoked_at = NULL, revoked_reason = NULL, created_at = now() - interval '11 minutes' WHERE user_id = '" + membre + "'");
    appeler(ecrire("/api/v1/identity/passkeys/finish", neuf, Map.of("state", d.path("state").asString(), "credential", reponse)), 200);
    // Session ouverte par l'ordinateur, sans mot de passe : ce n'est pas une preuve.
    String parOrdinateur = connecter(membre);
    sql("UPDATE qerp_identity.sessions SET by_ticket = true WHERE user_id = '" + membre + "'");
    assertThat(etat(parOrdinateur).path("refusal").asString()).isEqualTo("stale");
  }

  @Test
  @DisplayName("Connexion refusée : demande rejouée ou modifiée, personne non vérifiée, clé recopiée, clé inconnue, demande d'ajout")
  void refus() throws Exception {
    String jeton = connecter(membre);
    PasskeyDevice appareil = ajouter(jeton, null);
    JsonNode d = commencer();
    Map<String, Object> bon = Map.of("state", d.path("state").asString(), "credential", appareil.sign(d.path("options").path("challenge").asString()));
    appeler(finir(bon), 200);
    assertThat(motif(appeler(finir(bon), 400))).isEqualTo("passkey_expired");
    String etat = d.path("state").asString();
    assertThat(motif(appeler(finir(Map.of("state", etat.substring(0, etat.length() - 6) + "AAAAAA", "credential", bon.get("credential"))), 400))).isEqualTo("passkey_expired");
    // Signature d'une autre demande.
    assertThat(motif(appeler(finir(Map.of("state", commencer().path("state").asString(), "credential", bon.get("credential"))), 400))).isEqualTo("passkey_refused");
    appareil.verified = false;
    assertThat(motif(entrer(appareil, 400))).isEqualTo("passkey_refused");
    appareil.verified = true;
    appareil.count = 5;
    entrer(appareil, 200);
    // Une copie de la clé signe avec un compteur plus ancien.
    appareil.count = 4;
    assertThat(motif(entrer(appareil, 400))).isEqualTo("passkey_refused");
    // Une demande d'ajout ne sert pas à se connecter.
    JsonNode ajout = appeler(ecrire("/api/v1/identity/passkeys/start", jeton, Map.of()), 200);
    appareil.count = 6;
    assertThat(motif(appeler(finir(Map.of("state", ajout.path("state").asString(), "credential", appareil.sign(ajout.path("options").path("challenge").asString()))), 400))).isEqualTo("passkey_expired");
    assertThat(ajout.path("options").path("excludeCredentials")).hasSize(1);
    for (Object faux : new Object[] {Map.of(), "x", Map.of("id", "é", "response", Map.of())}) {
      assertThat(motif(appeler(finir(Map.of("state", commencer().path("state").asString(), "credential", faux)), 400))).isEqualTo("passkey_refused");
    }
    // Clé inconnue, et même clé ajoutée deux fois.
    PasskeyDevice inconnu = new PasskeyDevice(SITE);
    inconnu.create("AAAA", "AAAA");
    assertThat(motif(entrer(inconnu, 400))).isEqualTo("passkey_unknown");
    PasskeyDevice double_ = ajouter(jeton, null);
    JsonNode encore = appeler(ecrire("/api/v1/identity/passkeys/start", jeton, Map.of()), 200);
    appeler(ecrire("/api/v1/identity/passkeys/finish", jeton, Map.of("state", encore.path("state").asString(), "credential",
        double_.create(encore.path("options").path("challenge").asString(), encore.path("options").path("user").path("id").asString()))), 409);
  }

  @Test
  @DisplayName("La société ferme les clés d'accès, désactive un membre ou remet un compte à zéro : la clé n'ouvre plus rien")
  void societeEtComptes() throws Exception {
    String chef = connecter(admin);
    application(admin);
    // Le droit de la société n'appartient pas à un simple membre.
    societe("set_passkey_policy", connecter(membre), Map.of("_enabled", false), 403);
    PasskeyDevice appareil = ajouter(connecter(membre), null);
    sql("DELETE FROM auth.mfa_factors WHERE user_id = '" + admin + "'");
    sql("INSERT INTO qerp_identity.tenant_security (tenant_id, mfa_policy) VALUES ('" + A + "', 'off') ON CONFLICT (tenant_id) DO UPDATE SET mfa_policy = 'off'");
    societe("set_passkey_policy", chef, Map.of("_enabled", false), 200);
    assertThat(motif(entrer(appareil, 403))).isEqualTo("passkey_disabled");
    String jeton = connecter(membre);
    assertThat(etat(jeton).path("refusal").asString()).isEqualTo("disabled");
    assertThat(mfa(jeton).path("passkeys").asInt()).isZero();
    assertThat(motif(appeler(ecrire("/api/v1/identity/passkeys/start", jeton, Map.of()), 403))).isEqualTo("passkey_disabled");
    societe("set_passkey_policy", chef, Map.of("_enabled", true), 200);

    societe("member_suspend", chef, Map.of("_user_id", membre.toString(), "_reason", "Départ"), 200);
    assertThat(motif(entrer(appareil, 403))).isEqualTo("user_banned");
    societe("member_reactivate", chef, Map.of("_user_id", membre.toString()), 200);
    entrer(appareil, 200);

    // Membre que le fournisseur de l'entreprise doit laisser entrer : la clé survivrait à son départ.
    sql("WITH c AS (INSERT INTO qerp_identity.enterprise_connections (tenant_id, kind, label, enabled) VALUES ('" + A + "', 'oidc', 'Compte Exemple', true) RETURNING id),"
        + " x AS (INSERT INTO qerp_identity.enterprise_sso (connection_id, provider, issuer, client_id, client_secret) SELECT id, 'other', 'https://f.exemple.invalid', 'c', 's' FROM c)"
        + " INSERT INTO qerp_identity.enterprise_identities (connection_id, external_id, user_id) SELECT id, 'p-1', '" + membre + "' FROM c");
    assertThat(motif(entrer(appareil, 403))).isEqualTo("passkey_company");
    sql("DELETE FROM qerp_identity.enterprise_connections");

    JsonNode reglages = societe("security_settings", chef, Map.of(), 200);
    assertThat(reglages.path("passkeys_enabled").asBoolean()).isTrue();
    assertThat(reglages.path("members").valueStream().filter(m -> m.path("user_id").asString().equals(membre.toString())).findFirst().orElseThrow().path("passkeys").asInt()).isEqualTo(1);
    societe("mfa_admin_reset", chef, Map.of("_user_id", membre.toString()), 200);
    assertThat(compter("qerp_identity.sessions WHERE user_id = '" + membre + "' AND revoked_at IS NULL")).isZero();
    assertThat(motif(entrer(appareil, 400))).isEqualTo("passkey_unknown");
    PasskeyDevice autre = ajouter(connecter(membre), null);
    appeler(ecrire("/api/v1/identity/members/" + membre + "/temporary-password", chef, Map.of()), 200);
    assertThat(motif(entrer(autre, 400))).isEqualTo("passkey_unknown");
  }

  @Test
  @DisplayName("Aucune fonction du serveur n'est ouverte aux écrans, et dix clés au plus")
  void droitsEtLimite() throws Exception {
    assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT string_agg(p.proname, ',' ORDER BY p.proname) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace"
        + " WHERE n.nspname = 'public' AND (p.proname LIKE 'passkey%' OR p.proname = 'set_passkey_policy') AND has_function_privilege('authenticated', p.oid, 'EXECUTE')"))
        .isEqualTo("passkey_remove,passkey_rename,passkey_status,set_passkey_policy");
    sql("INSERT INTO qerp_identity.passkeys (user_id, credential_id, public_key, name) SELECT '" + membre + "', 'plein-" + membre + "-' || n, 'x', 'c' FROM generate_series(1, 10) n");
    String jeton = connecter(membre);
    JsonNode d = appeler(ecrire("/api/v1/identity/passkeys/start", jeton, Map.of()), 200);
    assertThat(appeler(ecrire("/api/v1/identity/passkeys/finish", jeton, Map.of("state", d.path("state").asString(), "credential",
        new PasskeyDevice(SITE).create(d.path("options").path("challenge").asString(), d.path("options").path("user").path("id").asString()))), 422).toString()).contains("Dix clés");
  }

  // ─── Outils ───

  private PasskeyDevice ajouter(String jeton, String nom) throws Exception {
    JsonNode d = appeler(ecrire("/api/v1/identity/passkeys/start", jeton, Map.of()), 200);
    JsonNode o = d.path("options");
    assertThat(o.path("rp").path("id").asString()).isEqualTo("erp.exemple.invalid");
    assertThat(o.path("authenticatorSelection").path("userVerification").asString()).isEqualTo("required");
    PasskeyDevice appareil = new PasskeyDevice(SITE);
    Map<String, Object> corps = new java.util.LinkedHashMap<>(Map.of("state", d.path("state").asString(), "credential", appareil.create(o.path("challenge").asString(), o.path("user").path("id").asString())));
    if (nom != null) corps.put("name", nom);
    appeler(ecrire("/api/v1/identity/passkeys/finish", jeton, corps), 200);
    return appareil;
  }

  private JsonNode commencer() throws Exception {
    return appeler(post("/auth/v1/passkeys/start"), 200);
  }

  private MockHttpServletRequestBuilder finir(Map<String, Object> corps) {
    return post("/auth/v1/passkeys/finish").contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(corps));
  }

  private JsonNode entrer(PasskeyDevice appareil, int statut) throws Exception {
    JsonNode d = commencer();
    return appeler(finir(Map.of("state", d.path("state").asString(), "credential", appareil.sign(d.path("options").path("challenge").asString()))), statut);
  }

  private static String acces(JsonNode s) {
    return s.path("session").path("access_token").asString();
  }

  private static String motif(JsonNode r) {
    return r.path("error_code").asString();
  }

  private void application(UUID id) {
    sql("INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status) VALUES (gen_random_uuid(), '" + id + "', 'Téléphone', 'totp', 'verified')");
  }

  private UUID compte(String role) {
    UUID id = UUID.randomUUID();
    sql("SELECT qerp_identity.account_create('" + id + "', 'cle-" + id + "@exemple.invalid', '" + new BCryptPasswordEncoder(4).encode(MOT_DE_PASSE) + "', 'Membre " + role + "')");
    sql("UPDATE profiles SET tenant_id = '" + A + "' WHERE id = '" + id + "'");
    PostgresFixture.grantRoles(DATABASE, id.toString(), role, A);
    return id;
  }

  private String connecter(UUID id) throws Exception {
    return appeler(post("/auth/v1/token").param("grant_type", "password").contentType(MediaType.APPLICATION_JSON)
        .content(json.writeValueAsString(Map.of("email", "cle-" + id + "@exemple.invalid", "password", MOT_DE_PASSE))), 200).path("access_token").asString();
  }

  private boolean societe(String jeton) throws Exception {
    return !appeler(get("/api/v1/authorizations/me").header("Authorization", "Bearer " + jeton), 200).path("roles").isEmpty();
  }

  private JsonNode societe(String fonction, String jeton, Map<String, Object> corps, int statut) throws Exception {
    return appeler(ecrire("/api/v1/identity/security/actions/" + fonction, jeton, corps), statut);
  }

  private JsonNode mien(String fonction, String jeton, Map<String, Object> corps, int statut) throws Exception {
    return appeler(ecrire("/api/v1/identity/mfa/actions/" + fonction, jeton, corps), statut);
  }

  private JsonNode etat(String jeton) throws Exception {
    return mien("passkey_status", jeton, Map.of(), 200);
  }

  private JsonNode mfa(String jeton) throws Exception {
    return mien("mfa_status", jeton, Map.of(), 200);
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

  private static long compter(String depuis) {
    return PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM " + depuis);
  }

  private static void sql(String requete) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), requete);
  }
}
