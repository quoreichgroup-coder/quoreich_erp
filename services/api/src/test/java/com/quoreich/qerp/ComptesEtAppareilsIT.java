package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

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

/** Accès, lot C (V702) : membre désactivé, appareils connectés, inactivité, journal de sécurité et alertes, dans les deux modes. */
@SpringBootTest(properties = {"qerp.identity.key-file=target/it-identity/signing-key.json", "qerp.identity.mfa-key-file=target/it-identity/mfa.key",
    "qerp.identity.attempts-per-address=1000", "qerp.identity.max-failed-attempts=3"})
@AutoConfigureMockMvc
class ComptesEtAppareilsIT {

  private static final String DATABASE = "qerp_it_comptes_appareils";
  private static final String URL = PostgresFixture.urlOf(DATABASE);
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String MOT_DE_PASSE = "Motdepasse-tres-long";
  private static final String FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper json;

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.grantRoles(DATABASE, PostgresFixture.ALPHA_USER, "admin", A);
    // Le second facteur a ses propres tests : ici, un mot de passe suffit.
    sql("INSERT INTO qerp_identity.tenant_security (tenant_id, mfa_policy) VALUES ('" + A + "', 'off') ON CONFLICT (tenant_id) DO UPDATE"
        + " SET mfa_policy = 'off', idle_minutes = 30, alerts_enabled = true");
    TenantContextHolder.clear();
  }

  private static void sql(String s) {
    PostgresFixture.execute(URL, s);
  }

  private static String lire(String s) {
    return PostgresFixture.textAsAdmin(DATABASE, s);
  }

  private static String membre(String... roles) {
    String id = UUID.randomUUID().toString();
    sql("INSERT INTO auth.users (id) VALUES ('" + id + "')");
    sql("INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + id + "', '" + A + "', 'Membre " + id.substring(0, 4) + "') ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id");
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

  private MockHttpServletResponse essai(String membre, String motDePasse) throws Exception {
    return appel(post("/auth/v1/token").param("grant_type", "password").header("User-Agent", FIREFOX), null,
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

  private JsonNode compte(String fonction, String jeton, String corps) throws Exception {
    return ok(post("/api/v1/identity/mfa/actions/" + fonction), jeton, corps);
  }

  private static String cible(String id) {
    return "{\"_user_id\":\"" + id + "\"}";
  }

  private static String motif(String id) {
    return "{\"_user_id\":\"" + id + "\",\"_reason\":\"Départ\"}";
  }

  private JsonNode fiche(String jeton, String membre) throws Exception {
    MockHttpServletResponse r = societe("security_settings", jeton, "{}");
    assertThat(r.getStatus()).as(r.getContentAsString()).isEqualTo(200);
    for (JsonNode m : json.readTree(r.getContentAsString()).get("members")) if (membre.equals(m.get("user_id").asString())) return m;
    throw new AssertionError("membre absent : " + membre);
  }

  /** Requête sur la base avec les revendications d'un jeton, comme l'API de données du nuage. */
  private static String commeJeton(String utilisateur, String session, String aal, String expression) {
    return lire("SELECT CASE WHEN set_config('request.jwt.claims', '{\"sub\":\"" + utilisateur + "\",\"session_id\":\"" + session + "\""
        + (aal == null ? "" : ",\"aal\":\"" + aal + "\"") + "}', true) IS NOT NULL THEN (" + expression + ")::text END");
  }

  @Test
  @DisplayName("membre désactivé : accès coupé aussitôt, connexion refusée, rôles gardés ; réactivé, il retrouve son accès")
  void desactivation() throws Exception {
    String admin = connexion(membre("admin"));
    String comptable = membre("accountant");
    String jeton = connexion(comptable);
    assertThat(ok(get("/api/v1/profiles"), jeton, null).size()).isPositive();
    String roles = lire("SELECT count(*)::text FROM user_role_assignments WHERE user_id = '" + comptable + "'");

    assertThat(societe("member_suspend", admin, cible(comptable)).getStatus()).as("motif obligatoire").isNotEqualTo(200);
    assertThat(societe("member_suspend", admin, "{\"_user_id\":\"" + comptable + "\",\"_reason\":\"  \"}").getStatus()).isEqualTo(422);
    assertThat(societe("member_suspend", admin, motif(comptable)).getStatus()).isEqualTo(200);
    assertThat(appel(get("/api/v1/profiles"), jeton, null).getStatus()).as("session fermée").isEqualTo(401);
    // Même avec un jeton que la base ne connaît pas (émetteur externe, tâche) : aucune société, aucun droit.
    assertThat(commeJeton(comptable, UUID.randomUUID().toString(), null, "SELECT public.get_user_tenant_id('" + comptable + "')")).isNull();
    assertThat(commeJeton(comptable, UUID.randomUUID().toString(), "aal2", "SELECT public.has_permission('" + comptable + "', 'ar.invoice')")).isEqualTo("false");
    MockHttpServletResponse refus = essai(comptable, MOT_DE_PASSE);
    assertThat(refus.getStatus()).isEqualTo(400);
    assertThat(refus.getContentAsString()).contains("user_banned");
    assertThat(fiche(admin, comptable).get("suspended_reason").asString()).isEqualTo("Départ");
    assertThat(societe("member_suspend", admin, motif(comptable)).getStatus()).as("déjà fait").isEqualTo(422);

    assertThat(societe("member_reactivate", admin, cible(comptable)).getStatus()).isEqualTo(200);
    assertThat(ok(get("/api/v1/profiles"), connexion(comptable), null).size()).isPositive();
    assertThat(lire("SELECT count(*)::text FROM user_role_assignments WHERE user_id = '" + comptable + "'")).isEqualTo(roles);
    assertThat(societe("member_reactivate", admin, cible(comptable)).getStatus()).isEqualTo(422);
  }

  @Test
  @DisplayName("verrou de l'exploitant : la réactivation par la société ne le lève pas")
  void verrouExploitant() throws Exception {
    String admin = connexion(membre("admin"));
    String m = membre("accountant");
    sql("UPDATE qerp_identity.accounts SET disabled_at = now() WHERE user_id = '" + m + "'");
    assertThat(societe("member_suspend", admin, motif(m)).getStatus()).isEqualTo(200);
    assertThat(societe("member_reactivate", admin, cible(m)).getStatus()).isEqualTo(200);
    assertThat(essai(m, MOT_DE_PASSE).getStatus()).isEqualTo(400);
  }

  @Test
  @DisplayName("qui peut désactiver : le droit, sa société, jamais soi-même ; un administrateur seulement par un administrateur, et il en reste un actif")
  void quiPeut() throws Exception {
    String a1 = membre("admin");
    String a2 = membre("admin");
    String admin = connexion(a1);
    String simple = membre("accountant");
    assertThat(societe("member_suspend", connexion(simple), motif(a1)).getStatus()).as("sans le droit").isEqualTo(403);
    assertThat(societe("member_suspend", admin, motif(a1)).getStatus()).as("soi-même").isEqualTo(422);
    assertThat(societe("member_suspend", admin, motif(PostgresFixture.BETA_USER)).getStatus()).as("autre société").isEqualTo(403);

    // Rôle personnalisé qui porte le droit : il agit sur un membre, pas sur un administrateur.
    String gardien = membre();
    sql("WITH r AS (INSERT INTO erp_roles (tenant_id, name, is_system) VALUES ('" + A + "', 'Gardien " + gardien + "', false) RETURNING id),"
        + " p AS (INSERT INTO erp_role_permissions (role_id, permission_code) SELECT id, 'security.manage_members' FROM r)"
        + " INSERT INTO user_role_assignments (user_id, role_id, tenant_id) SELECT '" + gardien + "', id, '" + A + "' FROM r");
    String jeton = connexion(gardien);
    assertThat(societe("member_suspend", jeton, motif(a1)).getStatus()).isEqualTo(403);
    assertThat(societe("member_close_sessions", jeton, cible(a1)).getStatus()).isEqualTo(403);
    assertThat(societe("member_suspend", jeton, motif(simple)).getStatus()).isEqualTo(200);
    assertThat(societe("set_idle_timeout", jeton, "{\"_minutes\":60}").getStatus()).as("pas les réglages").isEqualTo(403);
    assertThat(societe("security_log", jeton, "{}").getStatus()).as("pas le journal").isEqualTo(403);

    // La décision d'un administrateur ne se défait que par un administrateur.
    assertThat(societe("member_reactivate", jeton, cible(simple)).getStatus()).as("la sienne").isEqualTo(200);
    assertThat(societe("member_suspend", admin, motif(simple)).getStatus()).isEqualTo(200);
    assertThat(societe("member_reactivate", jeton, cible(simple)).getStatus()).isEqualTo(403);
    org.assertj.core.api.Assertions.assertThatThrownBy(() -> sql("UPDATE user_role_assignments SET role_id = (SELECT id FROM erp_roles WHERE tenant_id = '" + A
        + "' AND code = 'viewer') WHERE user_id = '" + a1 + "'")).hasMessageContaining("ne se modifie pas");

    // Un administrateur désactivé ne compte plus : le dernier actif garde son rôle.
    assertThat(societe("member_suspend", admin, motif(a2)).getStatus()).isEqualTo(200);
    String autres = "SELECT user_id FROM user_role_assignments a JOIN erp_roles r ON r.id = a.role_id WHERE r.code = 'admin' AND a.tenant_id = '" + A + "' AND a.user_id NOT IN ('" + a1 + "', '" + a2 + "')";
    sql("INSERT INTO qerp_identity.suspended_members (user_id, tenant_id, reason, login_closed) SELECT x.user_id, '" + A + "', 'essai', false FROM (" + autres + ") x ON CONFLICT DO NOTHING");
    try {
      org.assertj.core.api.Assertions.assertThatThrownBy(() -> sql("DELETE FROM user_role_assignments WHERE user_id = '" + a1 + "'")).hasMessageContaining("dernier administrateur");
    } finally {
      sql("DELETE FROM qerp_identity.suspended_members WHERE reason = 'essai'");
    }
  }

  @Test
  @DisplayName("appareils : chacun voit les siens, en ferme un ou tous les autres ; jamais ceux d'un autre")
  void appareils() throws Exception {
    String m = membre("accountant");
    String ici = connexion(m);
    String ailleurs = connexion(m);
    connexion(m);
    JsonNode liste = compte("account_sessions", ici, "{}");
    assertThat(liste.size()).isEqualTo(3);
    assertThat(liste.get(0).get("current").asBoolean()).isTrue();
    assertThat(liste.get(0).get("user_agent").asString()).isEqualTo(FIREFOX);
    assertThat(liste.get(0).get("ip").asString()).isNotBlank();
    assertThat(liste.get(1).get("current").asBoolean()).isFalse();

    String sid = compte("account_sessions", ailleurs, "{}").get(0).get("id").asString();
    String etranger = connexion(membre("accountant"));
    assertThat(compte("account_close_sessions", etranger, "{\"_session_id\":\"" + sid + "\"}").asInt()).isZero();
    assertThat(compte("account_close_sessions", ici, "{\"_session_id\":\"" + sid + "\"}").asInt()).isEqualTo(1);
    assertThat(appel(get("/api/v1/me"), ailleurs, null).getStatus()).isEqualTo(401);
    assertThat(compte("account_close_sessions", ici, "{\"_session_id\":\"" + compte("account_sessions", ici, "{}").get(0).get("id").asString() + "\"}").asInt()).as("pas la session en cours").isZero();
    assertThat(compte("account_close_sessions", ici, "{}").asInt()).isEqualTo(1);
    assertThat(compte("account_sessions", ici, "{}").size()).isEqualTo(1);

    assertThat(societe("member_close_sessions", connexion(membre("admin")), cible(m)).getContentAsString()).isEqualTo("1");
    assertThat(appel(get("/api/v1/me"), ici, null).getStatus()).isEqualTo(401);
  }

  @Test
  @DisplayName("inactivité : la base refuse la session au-delà du délai, l'activité la prolonge mais ne la ranime pas ; réglable et désactivable")
  void inactivite() throws Exception {
    String m = membre("accountant");
    String jeton = connexion(m);
    String sid = compte("account_sessions", jeton, "{}").get(0).get("id").asString();
    assertThat(ok(get("/api/v1/me"), jeton, null).get("mfa").get("idle_minutes").asInt()).isEqualTo(30);
    sql("UPDATE qerp_identity.sessions SET created_at = now() - interval '31 minutes' WHERE id = '" + sid + "'");
    assertThat(ok(get("/api/v1/me"), jeton, null).get("mfa").get("refusal").isNull()).as("marge de deux minutes").isTrue();
    assertThat(compte("session_touch", jeton, "{}").isNull()).isTrue();
    sql("UPDATE qerp_identity.sessions SET created_at = now() - interval '3 hours' WHERE id = '" + sid + "'");
    assertThat(ok(get("/api/v1/profiles"), jeton, null).size()).as("activité récente").isPositive();

    sql("UPDATE qerp_identity.session_activity SET last_at = now() - interval '33 minutes' WHERE session_id = '" + sid + "'");
    assertThat(ok(get("/api/v1/me"), jeton, null).get("mfa").get("refusal").asString()).isEqualTo("idle");
    assertThat(ok(get("/api/v1/profiles"), jeton, null).size()).isZero();
    assertThat(compte("session_touch", jeton, "{}").asString()).isEqualTo("idle");
    assertThat(ok(get("/api/v1/profiles"), jeton, null).size()).as("pas ranimée").isZero();
    assertThat(commeJeton(m, sid, null, "SELECT public.get_user_tenant_id('" + m + "')")).as("jeton sans niveau : hors du contrôle").isEqualTo(A);

    assertThat(appel(post("/auth/v1/factors"), jeton, "{\"factor_type\":\"totp\"}").getStatus()).as("ni enregistrer un téléphone").isEqualTo(401);
    assertThat(appel(post("/api/v1/identity/mfa/actions/mfa_use_recovery_code"), jeton, "{\"_code\":\"AAAA\"}").getStatus()).isEqualTo(403);

    String admin = connexion(membre("admin"));
    assertThat(societe("set_idle_timeout", admin, "{\"_minutes\":4}").getStatus()).isEqualTo(422);
    assertThat(societe("set_idle_timeout", connexion(membre("accountant")), "{\"_minutes\":60}").getStatus()).isEqualTo(403);
    assertThat(societe("set_idle_timeout", admin, "{\"_minutes\":60}").getStatus()).isEqualTo(200);
    assertThat(ok(get("/api/v1/profiles"), jeton, null).size()).as("délai allongé").isPositive();
    sql("UPDATE qerp_identity.session_activity SET last_at = now() - interval '9 hours' WHERE session_id = '" + sid + "'");
    assertThat(societe("set_idle_timeout", admin, "{\"_minutes\":null}").getStatus()).isEqualTo(200);
    assertThat(ok(get("/api/v1/me"), jeton, null).get("mfa").get("idle_minutes").isNull()).isTrue();
    assertThat(ok(get("/api/v1/profiles"), jeton, null).size()).as("jamais").isPositive();
  }

  @Test
  @DisplayName("journal : événements de sa société seulement, filtrés et paginés ; il ne se modifie pas ; alertes aux administrateurs, désactivables")
  void journal() throws Exception {
    String a = membre("admin");
    String admin = connexion(a);
    String m = membre("accountant");
    for (int i = 0; i < 3; i++) assertThat(essai(m, "Mauvais-mot-de-passe").getStatus()).isEqualTo(400);
    societe("member_suspend", admin, motif(m));

    JsonNode page = json.readTree(societe("security_log", admin, "{\"_user_id\":\"" + m + "\"}").getContentAsString());
    assertThat(page.get("rows").findValuesAsString("event")).containsExactly("member_suspended", "login_locked", "login_failed", "login_failed");
    assertThat(page.get("rows").get(0).get("actor_id").asString()).isEqualTo(a);
    assertThat(page.get("rows").get(1).get("user_agent").asString()).isEqualTo(FIREFOX);
    assertThat(page.get("more").asBoolean()).isFalse();
    JsonNode debut = json.readTree(societe("security_log", admin, "{\"_user_id\":\"" + m + "\",\"_limit\":1}").getContentAsString());
    assertThat(debut.get("rows").size()).isEqualTo(1);
    assertThat(debut.get("more").asBoolean()).isTrue();
    assertThat(json.readTree(societe("security_log", admin, "{\"_user_id\":\"" + m + "\",\"_before\":" + debut.get("rows").get(0).get("seq").asLong() + ",\"_kind\":\"alerts\"}")
        .getContentAsString()).get("rows").findValuesAsString("event")).containsExactly("login_locked", "login_failed", "login_failed");
    sql("INSERT INTO qerp_identity.events (user_id, event) VALUES ('" + PostgresFixture.BETA_USER + "', 'login')");
    assertThat(societe("security_log", admin, "{\"_limit\":500}").getContentAsString()).doesNotContain(PostgresFixture.BETA_USER);
    org.assertj.core.api.Assertions.assertThatThrownBy(() -> sql("DELETE FROM qerp_identity.events WHERE user_id = '" + m + "'")).hasMessageContaining("ne se modifie pas");
    org.assertj.core.api.Assertions.assertThatThrownBy(() -> sql("UPDATE qerp_identity.events SET ip = 'x' WHERE user_id = '" + m + "'")).hasMessageContaining("ne se modifie pas");

    String alertes = "SELECT string_agg(alert_type, ',' ORDER BY alert_type) FROM erp_alerts WHERE tenant_id = '" + A + "' AND source_key LIKE '%" + m + "%'";
    assertThat(lire(alertes)).isEqualTo("security_login_locked,security_member_suspended");
    assertThat(appel(get("/api/v1/alerts"), admin, null).getContentAsString()).contains("security_login_locked");
    assertThat(appel(get("/api/v1/alerts"), connexion(membre("accountant")), null).getContentAsString()).doesNotContain("security_login_locked");

    assertThat(societe("set_security_alerts", admin, "{\"_enabled\":false}").getStatus()).isEqualTo(200);
    assertThat(lire("SELECT count(*)::text FROM erp_alerts WHERE source_key LIKE 'security-alerts_policy-" + a + "%'")).as("l'arrêt lui-même alerte").isEqualTo("1");
    String autre = membre("accountant");
    societe("member_suspend", admin, motif(autre));
    assertThat(lire("SELECT count(*)::text FROM erp_alerts WHERE source_key LIKE '%" + autre + "%'")).isEqualTo("0");
  }

  @Test
  @DisplayName("tâches du serveur : elles ne passent jamais par un membre désactivé")
  void taches() throws Exception {
    String a = membre("admin");
    sql("INSERT INTO ai_analysis_schedules (tenant_id, analysis_type, frequency, enabled, next_run_at, created_by) VALUES ('" + A + "', 'cashflow_forecast', 'daily', true, now() - interval '1 minute', '" + a + "')");
    assertThat(societe("member_suspend", connexion(membre("admin")), motif(a)).getStatus()).isEqualTo(200);
    String auteur = lire("SELECT run_as::text FROM qerp_jobs.ai_claim_due_schedules(50) WHERE tenant_id = '" + A + "' LIMIT 1");
    assertThat(auteur).isNotNull().isNotEqualTo(a);
  }

  @Test
  @DisplayName("nuage : session fermée refusée avant l'expiration du jeton, connexion bloquée et rouverte, connexions écrites au journal")
  void nuage() throws Exception {
    String admin = connexion(membre("admin"));
    String adminSession = lire("SELECT id::text FROM qerp_identity.sessions ORDER BY created_at DESC LIMIT 1");
    String adminId = lire("SELECT user_id::text FROM qerp_identity.sessions WHERE id = '" + adminSession + "'");
    String m = membre("accountant");
    String sid = UUID.randomUUID().toString();
    sql("CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid, aal text, created_at timestamptz NOT NULL DEFAULT now(), refreshed_at timestamp, not_after timestamptz, ip inet, user_agent text);"
        + " ALTER TABLE auth.users ADD COLUMN banned_until timestamptz;"
        + " CREATE TRIGGER t AFTER INSERT ON auth.sessions FOR EACH ROW EXECUTE FUNCTION qerp_identity.cloud_auth_event()");
    try {
      sql("INSERT INTO auth.sessions (id, user_id, aal, ip, user_agent) VALUES ('" + sid + "', '" + m + "', 'aal1', '192.0.2.7', '" + FIREFOX + "'), ('" + adminSession + "', '" + adminId + "', 'aal1', NULL, NULL)");
      assertThat(lire("SELECT event || ' ' || ip FROM qerp_identity.events WHERE user_id = '" + m + "'")).isEqualTo("login 192.0.2.7");
      String moi = "SELECT public.get_user_tenant_id('" + m + "')";
      assertThat(commeJeton(m, sid, "aal1", moi)).isEqualTo(A);
      assertThat(commeJeton(m, UUID.randomUUID().toString(), "aal1", moi)).as("session inconnue").isNull();
      assertThat(commeJeton(m, UUID.randomUUID().toString(), "aal1", "SELECT public.mfa_status() ->> 'refusal'")).isEqualTo("closed");
      assertThat(fiche(admin, m).get("devices").asInt()).isEqualTo(1);
      assertThat(societe("member_suspend", admin, motif(m)).getStatus()).isEqualTo(200);
      assertThat(lire("SELECT count(*)::text FROM auth.sessions WHERE user_id = '" + m + "'")).isEqualTo("0");
      assertThat(lire("SELECT (banned_until > now() + interval '50 years')::text FROM auth.users WHERE id = '" + m + "'")).isEqualTo("true");
      assertThat(societe("member_reactivate", admin, cible(m)).getStatus()).isEqualTo(200);
      assertThat(lire("SELECT (banned_until IS NULL)::text FROM auth.users WHERE id = '" + m + "'")).isEqualTo("true");
    } finally {
      sql("DROP TABLE auth.sessions; ALTER TABLE auth.users DROP COLUMN banned_until");
    }
  }
}
