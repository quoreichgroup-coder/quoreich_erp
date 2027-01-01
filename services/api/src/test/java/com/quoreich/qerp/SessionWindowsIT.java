package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.quoreich.qerp.tenant.TenantContextHolder;
import com.unboundid.ldap.listener.InMemoryDirectoryServer;
import com.unboundid.ldap.listener.InMemoryDirectoryServerConfig;
import com.unboundid.ldap.listener.InMemoryListenerConfig;
import com.unboundid.ldap.sdk.Attribute;
import com.unboundid.ldap.sdk.Entry;
import com.unboundid.ldap.sdk.Modification;
import com.unboundid.ldap.sdk.ModificationType;
import com.unboundid.util.ssl.KeyStoreKeyManager;
import com.unboundid.util.ssl.SSLUtil;
import java.io.File;
import java.io.FileInputStream;
import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.security.KeyStore;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import javax.security.auth.Subject;
import javax.security.auth.callback.NameCallback;
import javax.security.auth.callback.PasswordCallback;
import javax.security.auth.login.AppConfigurationEntry;
import javax.security.auth.login.Configuration;
import javax.security.auth.login.LoginContext;
import org.apache.kerby.kerberos.kerb.server.SimpleKdcServer;
import org.ietf.jgss.GSSContext;
import org.ietf.jgss.GSSCredential;
import org.ietf.jgss.GSSManager;
import org.ietf.jgss.Oid;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.ApplicationContext;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Accès, lot F, étape 2 bis (V750) : « Se connecter avec Windows », contre un vrai serveur Kerberos et un vrai annuaire chiffré en mémoire. */
@SpringBootTest(properties = {"qerp.identity.key-file=target/it-identity/signing-key.json", "qerp.identity.mfa-key-file=target/it-identity/mfa.key",
    "qerp.identity.attempts-per-address=1000", "qerp.identity.attempts-per-account-and-address=50"})
@AutoConfigureMockMvc
class SessionWindowsIT {

  private static final String DATABASE = "qerp_it_session_windows";
  private static final String URL = PostgresFixture.urlOf(DATABASE);
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;
  private static final String MOT_DE_PASSE = "Motdepasse-tres-long";
  private static final String BASE = "dc=exemple,dc=invalid";
  private static final String DOMAINE = "EXEMPLE.INVALID";
  private static final String SERVICE = "HTTP/localhost@" + DOMAINE;
  private static InMemoryDirectoryServer serveur;
  private static SimpleKdcServer kdc;
  private static String certificat;
  private static String ancienneConfiguration;

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) throws Exception {
    PostgresFixture.configureContext(DATABASE, registry);
    File dossier = Files.createTempDirectory("session-windows").toFile();
    File magasin = new File(dossier, "annuaire.p12");
    Process p = new ProcessBuilder(System.getProperty("java.home") + "/bin/keytool", "-genkeypair", "-alias", "annuaire", "-keyalg", "EC", "-dname", "CN=localhost",
        "-ext", "SAN=dns:localhost", "-validity", "30", "-storetype", "PKCS12", "-storepass", "annuaire-de-test", "-keystore", magasin.getPath()).redirectErrorStream(true).start();
    String sortie = new String(p.getInputStream().readAllBytes());
    assertThat(p.waitFor()).as(sortie).isZero();
    char[] cle = "annuaire-de-test".toCharArray();
    KeyStore ks = KeyStore.getInstance("PKCS12");
    try (FileInputStream in = new FileInputStream(magasin)) {
      ks.load(in, cle);
    }
    certificat = "-----BEGIN CERTIFICATE-----\n" + Base64.getMimeEncoder(64, "\n".getBytes()).encodeToString(ks.getCertificate("annuaire").getEncoded()) + "\n-----END CERTIFICATE-----\n";
    InMemoryDirectoryServerConfig config = new InMemoryDirectoryServerConfig(BASE);
    config.setSchema(null);
    config.setListenerConfigs(InMemoryListenerConfig.createLDAPSConfig("ldaps", 0, new SSLUtil(new KeyStoreKeyManager(magasin, cle, "PKCS12", "annuaire"), null).createSSLServerSocketFactory()));
    serveur = new InMemoryDirectoryServer(config);
    serveur.add(new Entry(BASE, new Attribute("objectClass", "domain"), new Attribute("dc", "exemple")));
    serveur.add(new Entry("cn=lecteur," + BASE, new Attribute("objectClass", "person"), new Attribute("userPassword", "Secret-de-lecture")));
    serveur.startListening();

    kdc = new SimpleKdcServer();
    kdc.setKdcRealm(DOMAINE);
    kdc.setKdcHost("localhost");
    kdc.setAllowUdp(false);
    kdc.setKdcTcpPort(org.apache.kerby.util.NetworkUtil.getServerPort());
    kdc.setWorkDir(dossier);
    kdc.init();
    kdc.start();
    File cles = new File(dossier, "qerp.keytab");
    kdc.createPrincipal(SERVICE);
    kdc.exportPrincipal(SERVICE, cles);
    ancienneConfiguration = System.getProperty("java.security.krb5.conf");
    System.setProperty("java.security.krb5.conf", new File(dossier, "krb5.conf").getPath());

    registry.add("qerp.identity.ldap-hosts", () -> "localhost:" + serveur.getListenPort("ldaps"));
    registry.add("qerp.identity.kerberos-keytab", cles::getPath);
    registry.add("qerp.identity.kerberos-principal", () -> SERVICE);
  }

  @AfterAll
  static void arreter() throws Exception {
    serveur.shutDown(true);
    kdc.stop();
    if (ancienneConfiguration == null) System.clearProperty("java.security.krb5.conf");
    else System.setProperty("java.security.krb5.conf", ancienneConfiguration);
  }

  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper json;
  @Autowired private ApplicationContext contexte;

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    for (String t : new String[] {A, B}) {
      sql("INSERT INTO qerp_identity.tenant_security (tenant_id, mfa_policy) VALUES ('" + t + "', 'off') ON CONFLICT (tenant_id) DO UPDATE SET mfa_policy = 'off'");
    }
    sql("DELETE FROM qerp_identity.enterprise_identities");
    sql("DELETE FROM qerp_identity.enterprise_connections");
    sql("UPDATE profiles SET tenant_id = NULL WHERE tenant_id = '" + B + "'");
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
    sql("INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + id + "', '" + societe + "', 'Membre " + id.substring(0, 4) + "') ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id");
    sql("INSERT INTO qerp_identity.accounts (user_id, email, password_hash, email_confirmed_at) VALUES ('" + id + "', '" + id + "@exemple.invalid', '"
        + new BCryptPasswordEncoder(4).encode(MOT_DE_PASSE) + "', now())");
    for (String r : roles) PostgresFixture.grantRoles(DATABASE, id, r, societe);
    return id;
  }

  /** Une personne de l'annuaire, avec son compte Windows ; son nom de session est rendu. */
  private static String personne() throws Exception {
    String nom = "agent" + UUID.randomUUID().toString().substring(0, 6);
    UUID guid = UUID.randomUUID();
    serveur.add(new Entry("cn=" + nom + "," + BASE, new Attribute("objectClass", "user"), new Attribute("objectCategory", "person"), new Attribute("sAMAccountName", nom),
        new Attribute("uid", nom), new Attribute("entryUUID", guid.toString()), new Attribute("objectSid", new byte[] {1, 1, 0, 0, 0, 0, 0, 5, 21, 4, 0, 0}),
        new Attribute("displayName", "Awa " + nom), new Attribute("mail", nom + "@annuaire.invalid"), new Attribute("userAccountControl", "512"),
        new Attribute("objectGUID", ByteBuffer.allocate(16).putLong(guid.getMostSignificantBits()).putLong(guid.getLeastSignificantBits()).array())));
    kdc.createPrincipal(nom + "@" + DOMAINE, "Session-de-" + nom);
    return nom;
  }

  /** Ce que le navigateur présente : un ticket pour QERP, obtenu par la session ouverte sur l'ordinateur. */
  private static String ticket(String nom) throws Exception {
    LoginContext poste = new LoginContext("poste", new Subject(), callbacks -> {
      for (var c : callbacks) {
        if (c instanceof NameCallback n) n.setName(nom + "@" + DOMAINE);
        if (c instanceof PasswordCallback m) m.setPassword(("Session-de-" + nom).toCharArray());
      }
    }, new Configuration() {
      @Override
      public AppConfigurationEntry[] getAppConfigurationEntry(String n) {
        return new AppConfigurationEntry[] {new AppConfigurationEntry("com.sun.security.auth.module.Krb5LoginModule", AppConfigurationEntry.LoginModuleControlFlag.REQUIRED,
            Map.of("refreshKrb5Config", "true"))};
      }
    });
    poste.login();
    return Subject.callAs(poste.getSubject(), (Callable<String>) () -> {
      GSSManager m = GSSManager.getInstance();
      Oid spnego = new Oid("1.3.6.1.5.5.2");
      GSSContext c = m.createContext(m.createName(SERVICE, new Oid("1.2.840.113554.1.2.2.1")), spnego, m.createCredential(null, GSSCredential.DEFAULT_LIFETIME, spnego, GSSCredential.INITIATE_ONLY), 0);
      c.requestMutualAuth(true);
      return Base64.getEncoder().encodeToString(c.initSecContext(new byte[0], 0, 0));
    });
  }

  private MockHttpServletResponse appel(MockHttpServletRequestBuilder req, String jeton, Object corps) throws Exception {
    if (jeton != null) req.header("Authorization", "Bearer " + jeton);
    if (corps != null) req.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(corps));
    return mvc.perform(req).andReturn().getResponse();
  }

  private MockHttpServletResponse session(String ticket) throws Exception {
    MockHttpServletRequestBuilder r = post("/auth/v1/session-login").header("X-QERP-Login", "1");
    if (ticket != null) r.header("Authorization", "Negotiate " + ticket);
    return mvc.perform(r).andReturn().getResponse();
  }

  private String code(MockHttpServletResponse r) throws Exception {
    return json.readTree(r.getContentAsString()).path("error_code").asString("");
  }

  private MockHttpServletResponse motDePasse(String membre) throws Exception {
    return appel(post("/auth/v1/token").param("grant_type", "password"), null, Map.of("email", membre + "@exemple.invalid", "password", MOT_DE_PASSE));
  }

  private String connexion(String membre) throws Exception {
    MockHttpServletResponse r = motDePasse(membre);
    assertThat(r.getStatus()).as(r.getContentAsString()).isEqualTo(200);
    return json.readTree(r.getContentAsString()).get("access_token").asString();
  }

  private String annuaire(String jeton) throws Exception {
    return annuaire(jeton, "entryUUID", "(uid={0})");
  }

  private String annuaire(String jeton, String identifiant, String filtre) throws Exception {
    String c = json.readTree(appel(post("/api/v1/identity/security/actions/enterprise_connection_create"), jeton, Map.of("_kind", "ldap", "_label", "Siège")).getContentAsString()).asString();
    Map<String, Object> m = new LinkedHashMap<>();
    m.put("servers", List.of("ldaps://localhost:" + serveur.getListenPort("ldaps")));
    m.put("base_dn", BASE);
    m.put("bind_dn", "cn=lecteur," + BASE);
    m.put("bind_secret", "Secret-de-lecture");
    m.put("user_filter", filtre);
    m.put("id_attribute", identifiant);
    m.put("ca_certificate", certificat);
    assertThat(appel(put("/api/v1/identity/directory/connections/" + c), jeton, m).getStatus()).isEqualTo(200);
    assertThat(appel(post("/api/v1/identity/directory/connections/" + c + "/test"), jeton, Map.of()).getContentAsString()).contains("true");
    assertThat(appel(post("/api/v1/identity/security/actions/enterprise_connection_enable"), jeton, Map.of("_connection_id", c, "_enabled", true)).getStatus()).isEqualTo(200);
    return c;
  }

  private int activer(String jeton, String c, boolean oui) throws Exception {
    return appel(post("/api/v1/identity/security/actions/enterprise_connection_enable"), jeton, Map.of("_connection_id", c, "_enabled", oui)).getStatus();
  }

  private int domaine(String jeton, String c, String realm) throws Exception {
    Map<String, Object> m = new LinkedHashMap<>();
    m.put("realm", realm);
    return appel(put("/api/v1/identity/directory/connections/" + c + "/realm"), jeton, m).getStatus();
  }

  private JsonNode chercher(String jeton, String c, String texte) throws Exception {
    MockHttpServletResponse r = appel(post("/api/v1/identity/directory/connections/" + c + "/people"), jeton, Map.of("query", texte));
    assertThat(r.getStatus()).as(r.getContentAsString()).isEqualTo(200);
    return json.readTree(r.getContentAsString());
  }

  private MockHttpServletResponse associer(String jeton, String c, String personne, String cle, String valeur, String motDePasse) throws Exception {
    return appel(post("/api/v1/identity/directory/connections/" + c + "/people/assign"), jeton, Map.of("person", personne, cle, valeur, "current_password", motDePasse));
  }

  @Test
  @DisplayName("l'administrateur associe ; la personne entre d'un clic avec sa session, ou avec son compte QERP ; son départ ferme les deux")
  void associationEtConnexion() throws Exception {
    String jeton = connexion(membre(A, "admin"));
    String c = annuaire(jeton);
    String agent = membre(A, "accountant");
    String nom = personne();

    assertThat(code(session(null))).as("pas encore proposé").isEqualTo("session_login_unavailable");
    assertThat(appel(get("/api/v1/identity/directory/realms"), jeton, null).getContentAsString()).isEqualTo("[\"" + DOMAINE + "\"]");
    assertThat(domaine(jeton, c, "AUTRE.INVALID")).as("domaine non autorisé").isEqualTo(422);
    assertThat(domaine(jeton, c, DOMAINE)).isEqualTo(200);
    assertThat(json.readTree(appel(get("/auth/v1/settings"), null, null).getContentAsString()).path("session_login").asBoolean()).isTrue();

    MockHttpServletResponse sans = session(null);
    assertThat(sans.getStatus()).isEqualTo(401);
    assertThat(sans.getHeader("WWW-Authenticate")).isEqualTo("Negotiate");
    assertThat(code(session(ticket(nom)))).as("session valable, compte pas encore associé").isEqualTo("directory_not_linked");

    JsonNode trouve = chercher(jeton, c, "Awa " + nom);
    assertThat(trouve.path("people").size()).as(trouve.toString()).isEqualTo(1);
    assertThat(trouve.path("members").toString()).contains(agent);
    assertThat(chercher(jeton, c, "*)(cn").path("people").size()).as("caractères spéciaux").isZero();
    String personne = trouve.path("people").get(0).path("id").asString();
    assertThat(code(associer(jeton, c, personne, "user_id", agent, "faux"))).isEqualTo("current_password_invalid");
    MockHttpServletResponse a = associer(jeton, c, personne, "user_id", agent, MOT_DE_PASSE);
    assertThat(a.getStatus()).as(a.getContentAsString()).isEqualTo(200);

    String presente = ticket(nom);
    MockHttpServletResponse r = session(presente);
    assertThat(r.getStatus()).as(r.getContentAsString()).isEqualTo(200);
    assertThat(r.getHeader("WWW-Authenticate")).as("QERP prouve aussi son identité").startsWith("Negotiate ");
    JsonNode s = json.readTree(r.getContentAsString());
    assertThat(s.path("user").path("id").asString()).isEqualTo(agent);
    String jetonAgent = s.path("access_token").asString();
    assertThat(appel(get("/api/v1/identity/directory"), jetonAgent, null).getStatus()).isEqualTo(200);
    assertThat(session(presente).getStatus()).as("ticket rejoué").isEqualTo(403);
    assertThat(motDePasse(agent).getStatus()).as("son compte QERP reste utilisable").isEqualTo(200);
    assertThat(lire("SELECT count(*)::text FROM erp_alerts WHERE alert_type = 'security_member_associated'")).as("les administrateurs sont prévenus").isNotEqualTo("0");

    // Mot de passe provisoire donné : il ne gêne pas une session qui n'a utilisé aucun mot de passe, renouvellement compris.
    sql("UPDATE qerp_identity.accounts SET must_change_password = true WHERE user_id = '" + agent + "'");
    JsonNode provisoire = json.readTree(session(ticket(nom)).getContentAsString());
    JsonNode suite = json.readTree(appel(post("/auth/v1/token").param("grant_type", "refresh_token"), null, Map.of("refresh_token", provisoire.path("refresh_token").asString())).getContentAsString());
    assertThat(appel(get("/api/v1/identity/directory"), suite.path("access_token").asString(), null).getStatus()).isEqualTo(200);
    sql("UPDATE qerp_identity.accounts SET must_change_password = false WHERE user_id = '" + agent + "'");
    assertThat(lire("SELECT count(*)::text FROM qerp_identity.events WHERE event = 'login_session' AND user_id = '" + agent + "'")).isEqualTo("2");

    // Un verrou posé par des mots de passe faux n'empêche pas une session prouvée.
    sql("UPDATE qerp_identity.accounts SET locked_until = now() + interval '10 minutes' WHERE user_id = '" + agent + "'");
    assertThat(session(ticket(nom)).getStatus()).isEqualTo(200);
    sql("UPDATE qerp_identity.accounts SET locked_until = NULL WHERE user_id = '" + agent + "'");

    // Départ : désactivée dans l'annuaire, le ticket encore valable n'ouvre rien.
    serveur.modify("cn=" + nom + "," + BASE, new Modification(ModificationType.REPLACE, "userAccountControl", "514"));
    assertThat(session(ticket(nom)).getStatus()).isEqualTo(403);
    ReflectionTestUtils.invokeMethod(contexte.getBean("enterpriseLogin"), "checkMembers");
    assertThat(motDePasse(agent).getStatus()).as("son mot de passe QERP ne l'ouvre plus").isEqualTo(400);
    assertThat(activer(jeton, c, false)).isEqualTo(200);
    assertThat(motDePasse(agent).getStatus()).as("même annuaire arrêté").isEqualTo(400);
    assertThat(activer(jeton, c, true)).isEqualTo(200);
    assertThat(motDePasse(agent).getStatus()).as("et remis en marche").isEqualTo(400);
    serveur.modify("cn=" + nom + "," + BASE, new Modification(ModificationType.REPLACE, "userAccountControl", "512"));
    assertThat(session(ticket(nom)).getStatus()).as("rétabli").isEqualTo(200);
    assertThat(appel(post("/api/v1/identity/security/actions/member_suspend"), jeton, Map.of("_user_id", agent, "_reason", "Départ")).getStatus()).isEqualTo(200);
    assertThat(code(session(ticket(nom)))).isEqualTo("user_banned");
  }

  @Test
  @DisplayName("nouveau membre ajouté depuis l'annuaire : sans mot de passe, avec le rôle choisi, jamais administrateur")
  void nouveauMembre() throws Exception {
    String jeton = connexion(membre(A, "admin"));
    String c = annuaire(jeton);
    domaine(jeton, c, DOMAINE);
    String nom = personne();
    String personne = chercher(jeton, c, nom).path("people").get(0).path("id").asString();
    String admin = lire("SELECT id::text FROM erp_roles WHERE code = 'admin' AND tenant_id = '" + A + "'");
    String autre = lire("SELECT id::text FROM erp_roles WHERE code = 'viewer' AND tenant_id = '" + B + "'");
    String lecteur = lire("SELECT id::text FROM erp_roles WHERE code = 'viewer' AND tenant_id = '" + A + "'");
    assertThat(associer(jeton, c, personne, "role_id", admin, MOT_DE_PASSE).getStatus()).isEqualTo(422);
    assertThat(associer(jeton, c, personne, "role_id", autre, MOT_DE_PASSE).getStatus()).as("rôle d'une autre société").isEqualTo(422);
    assertThat(associer(jeton, c, "n'importe quoi", "role_id", lecteur, MOT_DE_PASSE).getStatus()).isEqualTo(422);
    assertThat(associer(jeton, c, personne, "role_id", lecteur, MOT_DE_PASSE).getStatus()).isEqualTo(200);
    assertThat(associer(jeton, c, personne, "role_id", lecteur, MOT_DE_PASSE).getStatus()).as("déjà membre").isEqualTo(409);
    assertThat(chercher(jeton, c, nom).path("people").get(0).path("linked").asBoolean()).isTrue();
    JsonNode s = json.readTree(session(ticket(nom)).getContentAsString());
    assertThat(s.path("user").path("email").asString()).isEqualTo(nom + "@annuaire.invalid");
    assertThat(lire("SELECT tenant_id::text FROM profiles WHERE id = '" + s.path("user").path("id").asString() + "'")).isEqualTo(A);
  }

  @Test
  @DisplayName("refus : droit, autre société, soi-même, ticket faux, NTLM, appel d'un autre site, annuaire arrêté")
  void refus() throws Exception {
    String admin = membre(A, "admin");
    String jeton = connexion(admin);
    String c = annuaire(jeton);
    domaine(jeton, c, DOMAINE);
    String nom = personne();
    String personne = chercher(jeton, c, nom).path("people").get(0).path("id").asString();
    String agent = membre(A, "accountant");
    assertThat(associer(jeton, c, personne, "user_id", admin, MOT_DE_PASSE).getStatus()).as("soi-même").isEqualTo(422);

    String autreAdmin = membre(A, "admin");
    assertThat(associer(jeton, c, personne, "user_id", autreAdmin, MOT_DE_PASSE).getStatus()).as("un administrateur se rattache lui-même").isEqualTo(422);

    // Nom d'un autre domaine dans le ticket, ou fiche dont le nom Kerberos est autre : refusé.
    serveur.modify("cn=" + nom + "," + BASE, new Modification(ModificationType.REPLACE, "krbPrincipalName", "autre@" + DOMAINE));
    assertThat(session(ticket(nom)).getStatus()).isEqualTo(403);
    serveur.modify("cn=" + nom + "," + BASE, new Modification(ModificationType.DELETE, "krbPrincipalName"));

    String delegue = membre(A);
    String role = UUID.randomUUID().toString();
    sql("INSERT INTO erp_roles (id, tenant_id, name) VALUES ('" + role + "', '" + A + "', 'Délégué " + role.substring(0, 6) + "')");
    sql("INSERT INTO erp_role_permissions (role_id, permission_code) VALUES ('" + role + "', 'security.enterprise_login')");
    sql("INSERT INTO user_role_assignments (user_id, role_id, tenant_id) VALUES ('" + delegue + "', '" + role + "', '" + A + "')");
    String d = connexion(delegue);
    assertThat(appel(post("/api/v1/identity/directory/connections/" + c + "/people"), d, Map.of("query", nom)).getStatus()).isEqualTo(403);
    assertThat(associer(d, c, personne, "user_id", agent, MOT_DE_PASSE).getStatus()).isEqualTo(403);
    assertThat(domaine(d, c, DOMAINE)).as("choisir le domaine est réservé à un administrateur").isEqualTo(403);

    assertThat(code(session(Base64.getEncoder().encodeToString("n'importe quoi de long".getBytes())))).isEqualTo("session_login_refused");
    assertThat(session("%%%").getStatus()).isEqualTo(403);
    MockHttpServletResponse ntlm = session(Base64.getEncoder().encodeToString("NTLMSSP\0\1\0\0\0".getBytes()));
    assertThat(ntlm.getStatus()).as("pas de 401 : le navigateur redemanderait sans fin").isEqualTo(403);
    assertThat(ntlm.getHeader("WWW-Authenticate")).isNull();
    assertThat(mvc.perform(post("/auth/v1/session-login").header("Authorization", "Negotiate " + ticket(nom))).andReturn().getResponse().getStatus())
        .as("page d'un autre site").isEqualTo(400);

    // Autre société : elle ne voit ni ne règle cette connexion, et le domaine sans société désignée ne lui est pas proposé.
    String ailleurs = connexion(membre(B, "admin"));
    assertThat(appel(post("/api/v1/identity/directory/connections/" + c + "/people"), ailleurs, Map.of("query", nom)).getStatus()).isGreaterThanOrEqualTo(400);
    assertThat(domaine(ailleurs, c, DOMAINE)).isEqualTo(404);
    assertThat(appel(get("/api/v1/identity/directory/realms"), ailleurs, null).getContentAsString()).isEqualTo("[]");
    assertThat(associer(jeton, c, personne, "user_id", membre(B, "accountant"), MOT_DE_PASSE).getStatus()).as("membre d'une autre société").isEqualTo(403);

    assertThat(appel(post("/api/v1/identity/security/actions/enterprise_connection_enable"), jeton, Map.of("_connection_id", c, "_enabled", false)).getStatus()).isEqualTo(200);
    assertThat(code(session(ticket(nom)))).isEqualTo("session_login_unavailable");
  }

  @Test
  @DisplayName("Active Directory : sans le numéro du compte dans le ticket, un nom ne suffit pas")
  void activeDirectorySansNumero() throws Exception {
    String jeton = connexion(membre(A, "admin"));
    String c = annuaire(jeton, "objectGUID", "(sAMAccountName={0})");
    domaine(jeton, c, DOMAINE);
    String nom = personne();
    String personne = chercher(jeton, c, nom).path("people").get(0).path("id").asString();
    assertThat(associer(jeton, c, personne, "user_id", membre(A, "accountant"), MOT_DE_PASSE).getStatus()).isEqualTo(200);
    assertThat(code(session(ticket(nom)))).isEqualTo("session_login_refused");
  }

  @Test
  @DisplayName("création d'un clic : le filtre de la société décide aussi")
  void creationSelonLeFiltre() throws Exception {
    String jeton = connexion(membre(A, "admin"));
    String c = annuaire(jeton, "entryUUID", "(&(uid={0})(departmentNumber=finance))");
    domaine(jeton, c, DOMAINE);
    sql("UPDATE qerp_identity.enterprise_ldap SET auto_create = true, default_role_id = (SELECT id FROM erp_roles WHERE code = 'viewer' AND tenant_id = '" + A + "')");
    String nom = personne();
    assertThat(code(session(ticket(nom)))).isEqualTo("directory_not_linked");
    serveur.modify("cn=" + nom + "," + BASE, new Modification(ModificationType.ADD, "departmentNumber", "finance"));
    assertThat(session(ticket(nom)).getStatus()).isEqualTo(200);
  }
}
