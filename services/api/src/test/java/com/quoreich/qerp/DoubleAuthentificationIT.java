package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.quoreich.qerp.identity.Totp;
import com.quoreich.qerp.tenant.TenantContextHolder;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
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

/**
 * Double authentification (V701), par de vrais jetons et par la base directement : sans second facteur, un administrateur
 * ne lit et n'écrit rien ; un code ne sert qu'une fois ; codes de secours ; retrait par un administrateur ; politiques.
 */
@SpringBootTest(properties = {"qerp.identity.key-file=target/it-identity/signing-key.json", "qerp.identity.mfa-key-file=target/it-identity/mfa.key",
    "qerp.identity.attempts-per-address=1000"})
@AutoConfigureMockMvc
class DoubleAuthentificationIT {

  private static final String DATABASE = "qerp_it_double_authentification";
  private static final String URL = PostgresFixture.urlOf(DATABASE);
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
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
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A);
    politique("privileged");
    TenantContextHolder.clear();
  }

  // ─── Outils ───

  private static void sql(String s) {
    PostgresFixture.execute(URL, s);
  }

  private static void politique(String p) {
    sql("INSERT INTO qerp_identity.tenant_security (tenant_id, mfa_policy) VALUES ('" + A + "', '" + p + "') ON CONFLICT (tenant_id) DO UPDATE SET mfa_policy = '" + p + "'");
  }

  /** Nouveau membre de la société A, avec un compte et les rôles donnés. */
  private static String membre(String... roles) {
    String id = UUID.randomUUID().toString();
    sql("INSERT INTO auth.users (id) VALUES ('" + id + "')");
    sql("INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + id + "', '" + A + "', 'Membre') ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id");
    sql("INSERT INTO qerp_identity.accounts (user_id, email, password_hash, email_confirmed_at) VALUES ('" + id + "', '" + id + "@exemple.invalid', '"
        + new BCryptPasswordEncoder(4).encode(MOT_DE_PASSE) + "', now())");
    for (String r : roles) PostgresFixture.grantRoles(DATABASE, id, r, A);
    return id;
  }

  private MockHttpServletResponse appel(MockHttpServletRequestBuilder req, String jeton, String corps) throws Exception {
    if (jeton != null) req.header("Authorization", "Bearer " + jeton);
    if (corps != null) req.contentType(MediaType.APPLICATION_JSON).content(corps);
    return mvc.perform(req).andReturn().getResponse();
  }

  private JsonNode ok(MockHttpServletRequestBuilder req, String jeton, String corps) throws Exception {
    MockHttpServletResponse r = appel(req, jeton, corps);
    assertThat(r.getStatus()).as(r.getContentAsString()).isEqualTo(200);
    return r.getContentAsString().isEmpty() ? json.nullNode() : json.readTree(r.getContentAsString());
  }

  private JsonNode connexion(String membre) throws Exception {
    return ok(post("/auth/v1/token").param("grant_type", "password"), null, "{\"email\":\"" + membre + "@exemple.invalid\",\"password\":\"" + MOT_DE_PASSE + "\"}");
  }

  private static String jeton(JsonNode session) {
    return session.get("access_token").asString();
  }

  private JsonNode mfa(String fonction, String jeton, String corps) throws Exception {
    return ok(post("/api/v1/identity/mfa/actions/" + fonction), jeton, corps);
  }

  private JsonNode revendications(String jeton) {
    return json.readTree(Base64.getUrlDecoder().decode(jeton.split("\\.")[1]));
  }

  private static byte[] secret(String base32) {
    java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
    int tampon = 0;
    int bits = 0;
    for (char c : base32.toCharArray()) {
      tampon = (tampon << 5) | "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c);
      bits += 5;
      if (bits >= 8) {
        bits -= 8;
        out.write(tampon >> bits);
        tampon &= (1 << bits) - 1;
      }
    }
    return out.toByteArray();
  }

  private record Application(String id, byte[] secret) {
    /** Code de l'intervalle courant, décalé ({@code +1} : intervalle suivant, encore admis). */
    String code(int decalage) {
      return Totp.code(secret, System.currentTimeMillis() / 30_000 + decalage);
    }
  }

  private Application enregistrer(String jeton) throws Exception {
    JsonNode f = ok(post("/auth/v1/factors"), jeton, "{\"factor_type\":\"totp\",\"friendly_name\":\"Téléphone\"}");
    assertThat(f.get("totp").get("uri").asString()).startsWith("otpauth://totp/QERP:").contains("secret=" + f.get("totp").get("secret").asString());
    return new Application(f.get("id").asString(), secret(f.get("totp").get("secret").asString()));
  }

  private MockHttpServletResponse verifier(String jeton, Application a, String code) throws Exception {
    String defi = ok(post("/auth/v1/factors/" + a.id() + "/challenge"), jeton, "{}").get("id").asString();
    return appel(post("/auth/v1/factors/" + a.id() + "/verify"), jeton, "{\"challenge_id\":\"" + defi + "\",\"code\":\"" + code + "\"}");
  }

  private JsonNode acceptee(MockHttpServletResponse r) throws Exception {
    assertThat(r.getStatus()).as(r.getContentAsString()).isEqualTo(200);
    return json.readTree(r.getContentAsString());
  }

  /** Requête sous le rôle de l'API avec les revendications données, comme le ferait n'importe quel client de l'API de données. */
  private static List<String> enBase(String utilisateur, String aal, String requete) throws SQLException {
    try (Connection c = DriverManager.getConnection(URL, PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement p = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        p.setString(1, "{\"sub\":\"" + utilisateur + "\",\"role\":\"authenticated\"" + (aal == null ? "" : ",\"aal\":\"" + aal + "\"") + "}");
        p.execute();
      }
      List<String> out = new ArrayList<>();
      try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(requete)) {
        while (rs.next()) out.add(rs.getString(1));
      } finally {
        c.rollback();
      }
      return out;
    }
  }

  // ─── Tests ───

  @Test
  @DisplayName("administrateur sans second facteur : aucune ligne d'aucune table de la société, aucun droit, aucune société")
  void aucuneDonneeSansSecondFacteur() throws Exception {
    String admin = membre("admin");
    List<String> tables = enBase(admin, "aal2", "SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped"
        + " WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v') AND has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT') ORDER BY 1");
    assertThat(tables).hasSizeGreaterThan(200);
    // Son propre profil reste lisible : l'écran en a besoin pour savoir qu'un code est attendu.
    List<String> lisibles = new ArrayList<>();
    int avec = 0;
    for (int i = 0; i < tables.size(); i += 40) {
      List<String> lot = tables.subList(i, Math.min(i + 40, tables.size()));
      String q = String.join(" UNION ALL ", lot.stream().filter(t -> !t.equals("profiles"))
          .map(t -> "SELECT '" + t + "' WHERE EXISTS (SELECT 1 FROM public." + t + " WHERE tenant_id IS NOT NULL)").toList());
      lisibles.addAll(enBase(admin, "aal1", q));
      avec += enBase(admin, "aal2", q).size();
    }
    assertThat(lisibles).as("tables lisibles avec le seul mot de passe").isEmpty();
    assertThat(avec).as("le même contrôle voit bien des données avec le second facteur").isGreaterThan(15);

    for (String q : new String[] {"SELECT id::text FROM get_accessible_tenants()", "SELECT id::text FROM tenants", "SELECT id::text FROM customers",
        "SELECT jsonb_array_elements_text(my_access()->'permissions')", "SELECT get_user_tenant_id(auth.uid())::text WHERE get_user_tenant_id(auth.uid()) IS NOT NULL"}) {
      assertThat(enBase(admin, "aal2", q)).as(q).isNotEmpty();
      assertThat(enBase(admin, "aal1", q)).as(q).isEmpty();
    }
    for (String q : new String[] {"SELECT inventory_catalog('read', '{}')::text", "SELECT inventory_equipment('read', '{}')::text", "SELECT maintenance('read_orders', '{}')::text",
        "SELECT security_settings()::text", "SELECT set_mfa_policy('off')::text", "SELECT mfa_admin_reset('" + ADMIN + "')::text", "SELECT request_company_dump('essai')::text"}) {
      assertThatThrownBy(() -> enBase(admin, "aal1", q)).as(q).isInstanceOf(SQLException.class);
    }
    // Ni ses propres lignes : le nom affiché aux collègues ne se change pas avec le seul mot de passe.
    assertThat(enBase(admin, "aal1", "UPDATE profiles SET full_name = 'Autre' WHERE id = '" + admin + "' RETURNING id::text")).isEmpty();
    assertThat(enBase(admin, "aal2", "UPDATE profiles SET full_name = 'Autre' WHERE id = '" + admin + "' RETURNING id::text")).hasSize(1);
    // Ni changer de société, ni en créer une pour contourner la règle.
    assertThatThrownBy(() -> enBase(admin, "aal1", "SELECT create_tenant_for_user('Autre')::text")).hasMessageContaining("déjà rattaché");
  }

  @Test
  @DisplayName("droit sensible sans marque : tout droit d'approbation ou de trésorerie exige le second facteur")
  void catalogue() throws Exception {
    assertThat(enBase(ADMIN, null, "SELECT code FROM erp_permission_catalog WHERE NOT requires_mfa AND (module = 'treasury' OR code ~ 'approve')"))
        .as("nouveau droit sensible : poser requires_mfa = true dans sa migration").isEmpty();
  }

  @Test
  @DisplayName("parcours complet par l'API : bloqué, enregistrement, accès, renouvellement, code à usage unique, session suivante")
  void parcours() throws Exception {
    String admin = membre("admin");
    JsonNode s1 = connexion(admin);
    String j1 = jeton(s1);
    assertThat(revendications(j1).get("aal").asString()).isEqualTo("aal1");
    JsonNode etat = ok(get("/api/v1/me"), j1, null).get("mfa");
    assertThat(etat.get("required").asBoolean()).isTrue();
    assertThat(etat.get("enrolled").asBoolean()).isFalse();
    assertThat(etat.get("blocked").asBoolean()).isTrue();
    assertThat(ok(get("/api/v1/profiles"), j1, null).toString()).doesNotContain(ADMIN);
    assertThat(appel(post("/api/v1/identity/members/" + membre("viewer") + "/temporary-password"), j1, "{}").getStatus()).isEqualTo(403);
    assertThat(appel(post("/api/v1/identity/mfa/actions/mfa_generate_recovery_codes"), j1, "{}").getStatus()).isEqualTo(403);
    assertThat(appel(post("/api/v1/identity/mfa/actions/mfa_disable"), j1, "{}").getStatus()).isEqualTo(403);

    Application app = enregistrer(j1);
    assertThat(verifier(j1, app, "000000").getStatus()).isEqualTo(422);
    assertThat(ok(get("/api/v1/me"), j1, null).get("mfa").get("enrolled").asBoolean()).as("pas encore confirmée").isFalse();
    String code = app.code(0);
    JsonNode s2 = acceptee(verifier(j1, app, code));
    String j2 = jeton(s2);
    assertThat(revendications(j2).get("aal").asString()).isEqualTo("aal2");
    assertThat(s2.get("user").get("factors").get(0).get("status").asString()).isEqualTo("verified");
    assertThat(ok(get("/api/v1/profiles"), j2, null).toString()).contains(ADMIN);
    assertThat(ok(get("/api/v1/me"), j2, null).get("mfa").get("blocked").asBoolean()).isFalse();
    // Le secret n'est ni en clair en base, ni rendu ensuite.
    assertThat(ok(get("/auth/v1/user"), j2, null).toString()).doesNotContain("secret");
    // Le niveau est gardé au renouvellement.
    JsonNode s3 = ok(post("/auth/v1/token").param("grant_type", "refresh_token"), null, "{\"refresh_token\":\"" + s2.get("refresh_token").asString() + "\"}");
    assertThat(revendications(jeton(s3)).get("aal").asString()).isEqualTo("aal2");
    // Une deuxième application ne s'ajoute pas à la première.
    assertThat(appel(post("/auth/v1/factors"), j2, "{\"factor_type\":\"totp\"}").getStatus()).isEqualTo(422);
    assertThat(appel(delete("/auth/v1/factors/" + app.id()), j2, null).getStatus()).as("retrait d'une application en service").isEqualTo(404);

    // Session suivante : bloquée ; le code déjà utilisé est refusé, le suivant passe, une seule fois.
    String j4 = jeton(connexion(admin));
    assertThat(ok(get("/api/v1/profiles"), j4, null).toString()).doesNotContain(ADMIN);
    assertThat(appel(put("/auth/v1/user"), j4, "{\"password\":\"Un-autre-mot-de-passe\",\"current_password\":\"" + MOT_DE_PASSE + "\"}").getContentAsString()).contains("insufficient_aal");
    assertThat(verifier(j4, app, code).getStatus()).as("rejeu").isEqualTo(422);
    String suivant = app.code(1);
    assertThat(ok(get("/api/v1/profiles"), jeton(acceptee(verifier(j4, app, suivant))), null).toString()).contains(ADMIN);
    assertThat(verifier(jeton(connexion(admin)), app, suivant).getStatus()).as("rejeu sur une autre session").isEqualTo(422);
  }

  @Test
  @DisplayName("demande d'une autre session ou d'un autre compte refusée ; essais limités par compte")
  void demandesEtLimite() throws Exception {
    String a = membre("admin");
    String ja = jeton(connexion(a));
    Application app = enregistrer(ja);
    String defi = ok(post("/auth/v1/factors/" + app.id() + "/challenge"), ja, "{}").get("id").asString();
    String autreSession = jeton(connexion(a));
    assertThat(appel(post("/auth/v1/factors/" + app.id() + "/verify"), autreSession, "{\"challenge_id\":\"" + defi + "\",\"code\":\"" + app.code(0) + "\"}").getStatus()).isEqualTo(422);
    String jb = jeton(connexion(membre("admin")));
    assertThat(appel(post("/auth/v1/factors/" + app.id() + "/challenge"), jb, "{}").getStatus()).isEqualTo(404);
    assertThat(appel(post("/auth/v1/factors/" + app.id() + "/verify"), jb, "{\"challenge_id\":\"" + defi + "\",\"code\":\"" + app.code(0) + "\"}").getStatus()).isEqualTo(404);
    for (int i = 0; i < 4; i++) assertThat(verifier(ja, app, "abc").getStatus()).isEqualTo(422);
    assertThat(verifier(autreSession, app, app.code(0)).getStatus()).as("limite commune à toutes les sessions du compte").isEqualTo(429);
  }

  private record Ouverte(Application app, String jeton) {}

  private Ouverte avecApplication(String membre) throws Exception {
    String j = jeton(connexion(membre));
    Application app = enregistrer(j);
    return new Ouverte(app, jeton(acceptee(verifier(j, app, app.code(0)))));
  }

  @Test
  @DisplayName("codes de secours : dix, à usage unique, pour cette session seulement ; de nouveaux codes annulent les anciens")
  void codesDeSecours() throws Exception {
    String admin = membre("admin");
    Ouverte o = avecApplication(admin);
    JsonNode premiers = mfa("mfa_generate_recovery_codes", o.jeton(), "{}");
    JsonNode codes = mfa("mfa_generate_recovery_codes", o.jeton(), "{}");
    assertThat(codes).hasSize(10);
    assertThat(codes.get(0).asString()).matches("([A-Z2-9]{4}-){3}[A-Z2-9]{4}");

    String j = jeton(connexion(admin));
    assertThat(mfa("mfa_use_recovery_code", j, "{\"_code\":\"" + premiers.get(0).asString() + "\"}").asBoolean()).as("code remplacé").isFalse();
    assertThat(mfa("mfa_use_recovery_code", j, "{\"_code\":\"AAAA-BBBB-CCCC-DDDD\"}").asBoolean()).isFalse();
    assertThat(ok(get("/api/v1/profiles"), j, null).toString()).doesNotContain(ADMIN);
    String saisi = codes.get(3).asString().toLowerCase().replace("-", " ");
    assertThat(mfa("mfa_use_recovery_code", j, "{\"_code\":\"" + saisi + "\"}").asBoolean()).as("casse et tirets indifférents").isTrue();
    assertThat(ok(get("/api/v1/profiles"), j, null).toString()).contains(ADMIN);
    assertThat(mfa("mfa_status", j, "{}").get("codes_left").asInt()).isEqualTo(9);

    String autre = jeton(connexion(admin));
    assertThat(ok(get("/api/v1/profiles"), autre, null).toString()).as("une autre session reste bloquée").doesNotContain(ADMIN);
    assertThat(mfa("mfa_use_recovery_code", autre, "{\"_code\":\"" + saisi + "\"}").asBoolean()).as("déjà utilisé").isFalse();
    // Le code d'un autre compte ne vaut rien ici.
    Ouverte voisin = avecApplication(membre("admin"));
    String etranger = mfa("mfa_generate_recovery_codes", voisin.jeton(), "{}").get(0).asString();
    assertThat(mfa("mfa_use_recovery_code", autre, "{\"_code\":\"" + etranger + "\"}").asBoolean()).isFalse();

    // Nouveau téléphone : la session de secours retire l'ancienne application, ferme les autres sessions, puis doit en enregistrer une.
    mfa("mfa_disable", j, "{}");
    assertThat(appel(get("/api/v1/me"), o.jeton(), null).getStatus()).isEqualTo(401);
    assertThat(ok(get("/api/v1/profiles"), j, null).toString()).doesNotContain(ADMIN);
    Application neuve = enregistrer(j);
    assertThat(ok(get("/api/v1/profiles"), jeton(acceptee(verifier(j, neuve, neuve.code(0)))), null).toString()).contains(ADMIN);
  }

  /** Fait vieillir la preuve : le jeton est renouvelé avec l'heure enregistrée. */
  private JsonNode vieillir(String membre, JsonNode session) throws Exception {
    sql("UPDATE qerp_identity.sessions SET mfa_at = now() - interval '11 minutes' WHERE user_id = '" + membre + "' AND mfa_at IS NOT NULL");
    return ok(post("/auth/v1/token").param("grant_type", "refresh_token"), null, "{\"refresh_token\":\"" + session.get("refresh_token").asString() + "\"}");
  }

  @Test
  @DisplayName("session laissée ouverte : ni application ni codes ne se remplacent sans nouvelle preuve ; un ancien renouvellement ne monte pas de niveau")
  void preuveRecente() throws Exception {
    String admin = membre("admin");
    JsonNode avant = connexion(admin);
    Application app = enregistrer(jeton(avant));
    JsonNode s = acceptee(verifier(jeton(avant), app, app.code(0)));
    PostgresFixture.execute(URL, "UPDATE qerp_identity.refresh_tokens SET used_at = used_at - interval '1 minute' WHERE used_at IS NOT NULL");
    String j = jeton(vieillir(admin, s));
    assertThat(ok(get("/api/v1/profiles"), j, null).toString()).as("le travail continue").contains(ADMIN);
    assertThat(mfa("mfa_status", j, "{}").get("fresh").asBoolean()).isFalse();
    assertThat(appel(post("/api/v1/identity/mfa/actions/mfa_disable"), j, "{}").getStatus()).isEqualTo(403);
    assertThat(appel(post("/api/v1/identity/mfa/actions/mfa_generate_recovery_codes"), j, "{}").getStatus()).isEqualTo(403);
    String prouve = jeton(acceptee(verifier(j, app, app.code(1))));
    assertThat(mfa("mfa_generate_recovery_codes", prouve, "{}")).hasSize(10);
    PostgresFixture.execute(URL, "UPDATE qerp_identity.refresh_tokens SET used_at = used_at - interval '1 minute' WHERE used_at IS NOT NULL");
    assertThat(appel(post("/auth/v1/token").param("grant_type", "refresh_token"), null, "{\"refresh_token\":\"" + avant.get("refresh_token").asString() + "\"}").getStatus())
        .as("jeton émis avant le code").isEqualTo(400);
  }

  @Test
  @DisplayName("session de secours : bloquée après douze heures, ou dès que de nouveaux codes sont créés ailleurs")
  void sessionDeSecoursLimitee() throws Exception {
    String admin = membre("admin");
    Ouverte o = avecApplication(admin);
    JsonNode codes = mfa("mfa_generate_recovery_codes", o.jeton(), "{}");
    String vole = jeton(connexion(admin));
    assertThat(mfa("mfa_use_recovery_code", vole, "{\"_code\":\"" + codes.get(0).asString() + "\"}").asBoolean()).isTrue();
    sql("UPDATE qerp_identity.mfa_recovered_sessions SET created_at = now() - interval '13 hours' WHERE user_id = '" + admin + "'");
    assertThat(ok(get("/api/v1/profiles"), vole, null).toString()).doesNotContain(ADMIN);
    assertThat(mfa("mfa_use_recovery_code", vole, "{\"_code\":\"" + codes.get(1).asString() + "\"}").asBoolean()).isTrue();
    assertThat(ok(get("/api/v1/profiles"), vole, null).toString()).contains(ADMIN);
    mfa("mfa_generate_recovery_codes", o.jeton(), "{}");
    assertThat(ok(get("/api/v1/profiles"), vole, null).toString()).doesNotContain(ADMIN);
  }

  @Test
  @DisplayName("échecs cumulés : l'application est refusée au seuil, même avec le bon code ; un code de secours reste possible")
  void seuilDEchecs() throws Exception {
    String admin = membre("admin");
    Ouverte o = avecApplication(admin);
    JsonNode codes = mfa("mfa_generate_recovery_codes", o.jeton(), "{}");
    String j = jeton(connexion(admin));
    assertThat(verifier(j, o.app(), "abc").getStatus()).isEqualTo(422);
    assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT failures::text FROM qerp_identity.mfa_secrets WHERE user_id = '" + admin + "'")).isEqualTo("1");
    sql("UPDATE qerp_identity.mfa_secrets SET failures = 50 WHERE user_id = '" + admin + "'");
    assertThat(verifier(j, o.app(), o.app().code(1)).getContentAsString()).contains("mfa_locked");
    assertThat(mfa("mfa_use_recovery_code", j, "{\"_code\":\"" + codes.get(0).asString() + "\"}").asBoolean()).isTrue();
  }

  @Test
  @DisplayName("nuage : le retrait ferme les autres sessions de Supabase et ramène la session en cours au premier niveau")
  void retraitDansLeNuage() throws Exception {
    String admin = membre("admin");
    Ouverte o = avecApplication(admin);
    String courante = revendications(o.jeton()).get("session_id").asString();
    // Preuve datée dans le jeton de Supabase : récente, ancienne, ou d'un simple mot de passe.
    for (String[] cas : new String[][] {{"totp", "60", "true"}, {"totp", "700", "false"}, {"password", "5", "false"}}) {
      long quand = System.currentTimeMillis() / 1000 - Long.parseLong(cas[1]);
      assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT CASE WHEN set_config('request.jwt.claims', '{\"sub\":\"" + ADMIN + "\",\"aal\":\"aal2\",\"amr\":[{\"method\":\""
          + cas[0] + "\",\"timestamp\":" + quand + "}]}', true) IS NOT NULL THEN qerp_identity.mfa_fresh()::text END")).as(String.join(" ", cas)).isEqualTo(cas[2]);
    }
    // Tables de Supabase, réduites aux colonnes utiles.
    sql("CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid, aal text, factor_id uuid, created_at timestamptz NOT NULL DEFAULT now());"
        + " CREATE TABLE auth.mfa_amr_claims (session_id uuid REFERENCES auth.sessions (id) ON DELETE CASCADE, authentication_method text)");
    try {
      sql("INSERT INTO auth.sessions (id, user_id, aal, factor_id) VALUES ('" + courante + "', '" + admin + "', 'aal2', gen_random_uuid()), (gen_random_uuid(), '" + admin + "', 'aal2', NULL), (gen_random_uuid(), '" + ADMIN + "', 'aal2', NULL)");
      sql("INSERT INTO auth.mfa_amr_claims VALUES ('" + courante + "', 'totp'), ('" + courante + "', 'password')");
      mfa("mfa_disable", o.jeton(), "{}");
      assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT string_agg(id::text || aal, ',') FROM auth.sessions WHERE user_id = '" + admin + "'")).isEqualTo(courante + "aal1");
      assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT string_agg(authentication_method, ',') FROM auth.mfa_amr_claims")).isEqualTo("password");
      assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT count(*)::text FROM auth.sessions WHERE user_id = '" + ADMIN + "'")).isEqualTo("1");
    } finally {
      sql("DROP TABLE auth.mfa_amr_claims; DROP TABLE auth.sessions");
    }
  }

  @Test
  @DisplayName("téléphone perdu : un administrateur retire le second facteur d'un membre de sa société, jamais le sien ni ailleurs")
  void retraitParAdministrateur() throws Exception {
    Ouverte admin = avecApplication(membre("admin"));
    String comptable = membre("accountant");
    Ouverte perdu = avecApplication(comptable);
    String corps = "{\"_user_id\":\"" + comptable + "\"}";
    String chemin = "/api/v1/identity/security/actions/mfa_admin_reset";
    assertThat(appel(post(chemin), perdu.jeton(), corps).getStatus()).as("réservé à l'administrateur").isEqualTo(403);
    assertThat(appel(post(chemin), admin.jeton(), "{\"_user_id\":\"" + PostgresFixture.BETA_USER + "\"}").getStatus()).isEqualTo(403);
    assertThat(appel(post(chemin), admin.jeton(), "{\"_user_id\":\"" + revendications(admin.jeton()).get("sub").asString() + "\"}").getStatus()).isEqualTo(422);
    ok(post(chemin), admin.jeton(), corps);
    assertThat(appel(get("/api/v1/me"), perdu.jeton(), null).getStatus()).as("sessions fermées").isEqualTo(401);
    assertThat(mfa("mfa_status", jeton(connexion(comptable)), "{}").get("enrolled").asBoolean()).isFalse();
    JsonNode reglages = ok(post("/api/v1/identity/security/actions/security_settings"), admin.jeton(), "{}");
    assertThat(reglages.get("mfa_policy").asString()).isEqualTo("privileged");
    assertThat(reglages.get("members").toString()).contains(comptable).doesNotContain(PostgresFixture.BETA_USER);
  }

  @Test
  @DisplayName("politiques : sensibles, tous, aucun ; une application enregistrée est toujours demandée ; délégation comprise")
  void politiques() throws Exception {
    String lecteur = membre("viewer");
    String tresorier = membre("treasury_manager");
    String admin = membre("admin");
    String q = "SELECT get_user_tenant_id(auth.uid())::text";
    assertThat(enBase(lecteur, "aal1", q)).containsExactly(A);
    assertThat(enBase(tresorier, "aal1", q)).containsOnlyNulls();
    assertThat(enBase(tresorier, null, q)).as("exécution interne au serveur").containsExactly(A);
    assertThat(enBase(PostgresFixture.BETA_USER, "aal2", q)).containsExactly(B);

    sql("INSERT INTO approval_delegations (tenant_id, delegator_id, delegate_id, doc_types, valid_from, valid_to, reason, created_by) VALUES ('" + A + "', '" + ADMIN
        + "', '" + lecteur + "', '{PO}', CURRENT_DATE - 1, CURRENT_DATE + 1, 'Congés', '" + ADMIN + "')");
    assertThat(enBase(lecteur, "aal1", q)).as("approbateur par délégation").containsOnlyNulls();
    sql("UPDATE approval_delegations SET revoked_at = now(), revoked_by = '" + ADMIN + "' WHERE delegate_id = '" + lecteur + "'");
    assertThat(enBase(lecteur, "aal1", q)).containsExactly(A);

    politique("everyone");
    assertThat(enBase(lecteur, "aal1", q)).containsOnlyNulls();
    politique("off");
    assertThat(enBase(admin, "aal1", q)).containsExactly(A);
    avecApplication(lecteur);
    assertThat(enBase(lecteur, "aal1", q)).as("choix personnel respecté").containsOnlyNulls();

    // La règle se change avec le droit, et la durcir s'applique tout de suite à qui n'a pas d'application.
    String j = jeton(connexion(admin));
    assertThat(appel(post("/api/v1/identity/security/actions/set_mfa_policy"), jeton(connexion(membre("viewer"))), "{\"_policy\":\"off\"}").getStatus()).isEqualTo(403);
    assertThat(appel(post("/api/v1/identity/security/actions/set_mfa_policy"), j, "{\"_policy\":\"jamais\"}").getStatus()).isEqualTo(422);
    ok(post("/api/v1/identity/security/actions/set_mfa_policy"), j, "{\"_policy\":\"privileged\"}");
    assertThat(appel(post("/api/v1/identity/security/actions/set_mfa_policy"), j, "{\"_policy\":\"off\"}").getStatus()).isEqualTo(403);
  }

  @Test
  @DisplayName("mot de passe provisoire d'un membre qui a une application : son code d'abord, puis le nouveau mot de passe")
  void motDePasseProvisoire() throws Exception {
    String membre = membre("accountant");
    Ouverte o = avecApplication(membre);
    sql("UPDATE qerp_identity.accounts SET must_change_password = true WHERE user_id = '" + membre + "'");
    String j = jeton(connexion(membre));
    String corps = "{\"password\":\"Un-autre-mot-de-passe\",\"current_password\":\"" + MOT_DE_PASSE + "\"}";
    assertThat(appel(put("/auth/v1/user"), j, corps).getStatus()).isEqualTo(403);
    assertThat(mfa("mfa_status", j, "{}").get("blocked").asBoolean()).isTrue();
    String confirme = jeton(acceptee(verifier(j, o.app(), o.app().code(1))));
    assertThat(appel(get("/api/v1/profiles"), confirme, null).getStatus()).as("toujours provisoire").isEqualTo(403);
    ok(put("/auth/v1/user"), confirme, corps);
  }
}
