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
import java.security.KeyStore;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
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

/** Accès, lot F, étape 2 (V740) : connexion par l'annuaire de l'entreprise, contre un vrai serveur LDAP chiffré en mémoire. */
@SpringBootTest(properties = {"qerp.identity.key-file=target/it-identity/signing-key.json", "qerp.identity.mfa-key-file=target/it-identity/mfa.key",
    "qerp.identity.attempts-per-address=1000", "qerp.identity.attempts-per-account-and-address=50", "qerp.identity.max-failed-attempts=5", "qerp.identity.directory-attempts-per-person=50"})
@AutoConfigureMockMvc
class AnnuaireEntrepriseIT {

  private static final String DATABASE = "qerp_it_annuaire_entreprise";
  private static final String URL = PostgresFixture.urlOf(DATABASE);
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;
  private static final String MOT_DE_PASSE = "Motdepasse-tres-long";
  private static final String ANNUAIRE = "Motdepasse-annuaire";
  private static final String BASE = "dc=exemple,dc=invalid";
  private static final String LECTEUR = "cn=lecteur," + BASE;
  private static final String GROUPE = "cn=qerp," + BASE;
  /** Adresse de cette machine hors bouclage : le client LDAP ne compare pas les noms sur le bouclage. */
  private static final String ADRESSE = adresse();
  private static InMemoryDirectoryServer serveur;
  private static String certificat;
  private static int numero;

  private static String adresse() {
    try {
      return java.net.NetworkInterface.networkInterfaces().flatMap(java.net.NetworkInterface::inetAddresses)
          .filter(a -> a instanceof java.net.Inet4Address && !a.isLoopbackAddress()).findFirst().orElseThrow().getHostAddress();
    } catch (java.net.SocketException e) {
      throw new IllegalStateException(e);
    }
  }

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) throws Exception {
    PostgresFixture.configureContext(DATABASE, registry);
    registry.add("qerp.identity.ldap-hosts", () -> "LOCALHOST:" + serveur.getListenPort("ldaps") + ", localhost:" + serveur.getListenPort("ldap") + ", localhost:"
        + serveur.getListenPort("clair") + ", localhost:1, arrete.exemple.invalid, " + B + "=reserve.exemple.invalid, " + ADRESSE + ":" + serveur.getListenPort("ldaps"));
    char[] cle = "annuaire-de-test".toCharArray();
    File fichier = File.createTempFile("annuaire", ".p12");
    assertThat(fichier.delete()).isTrue();
    fichier.deleteOnExit();
    // Valable pour « localhost » seulement : l'adresse de la machine sur le réseau doit être refusée.
    Process p = new ProcessBuilder(System.getProperty("java.home") + "/bin/keytool", "-genkeypair", "-alias", "annuaire", "-keyalg", "EC", "-dname", "CN=localhost",
        "-ext", "SAN=dns:localhost", "-validity", "30", "-storetype", "PKCS12", "-storepass", new String(cle), "-keystore", fichier.getPath()).redirectErrorStream(true).start();
    String sortie = new String(p.getInputStream().readAllBytes());
    assertThat(p.waitFor()).as(sortie).isZero();
    KeyStore magasin = KeyStore.getInstance("PKCS12");
    try (FileInputStream in = new FileInputStream(fichier)) {
      magasin.load(in, cle);
    }
    String alias = magasin.aliases().nextElement();
    certificat = "-----BEGIN CERTIFICATE-----\n" + Base64.getMimeEncoder(64, "\n".getBytes()).encodeToString(magasin.getCertificate(alias).getEncoded())
        + "\n-----END CERTIFICATE-----\n";
    SSLUtil ssl = new SSLUtil(new KeyStoreKeyManager(fichier, cle, "PKCS12", alias), null);
    InMemoryDirectoryServerConfig config = new InMemoryDirectoryServerConfig(BASE);
    config.setSchema(null);
    config.setListenerConfigs(InMemoryListenerConfig.createLDAPSConfig("ldaps", null, 0, ssl.createSSLServerSocketFactory(), ssl.createSSLSocketFactory()),
        InMemoryListenerConfig.createLDAPConfig("ldap", null, 0, ssl.createSSLSocketFactory()), InMemoryListenerConfig.createLDAPConfig("clair", 0));
    serveur = new InMemoryDirectoryServer(config);
    serveur.add(new Entry(BASE, new Attribute("objectClass", "domain"), new Attribute("dc", "exemple")));
    serveur.add(new Entry(LECTEUR, new Attribute("objectClass", "person"), new Attribute("userPassword", "Secret-de-lecture")));
    serveur.add(new Entry(GROUPE, new Attribute("objectClass", "groupOfNames"), new Attribute("member", LECTEUR)));
    serveur.startListening();
  }

  @AfterAll
  static void arreter() {
    serveur.shutDown(true);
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
    // Une seule société a des membres, sauf dans les essais qui en créent dans l'autre.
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
    sql("INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + id + "', '" + societe + "', 'Membre " + id.substring(0, 4)
        + "') ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id");
    sql("INSERT INTO qerp_identity.accounts (user_id, email, password_hash, email_confirmed_at) VALUES ('" + id + "', '" + id + "@exemple.invalid', '"
        + new BCryptPasswordEncoder(4).encode(MOT_DE_PASSE) + "', now())");
    for (String r : roles) PostgresFixture.grantRoles(DATABASE, id, r, societe);
    return id;
  }

  /** Une personne de l'annuaire ; son identifiant de connexion est rendu. */
  private static String personne(String mail) throws Exception {
    String uid = "agent" + ++numero;
    String dn = "uid=" + uid + "," + BASE;
    serveur.add(new Entry(dn, new Attribute("objectClass", "person"), new Attribute("uid", uid), new Attribute("cn", "Agent " + uid),
        new Attribute("mail", mail == null ? uid + "@annuaire.invalid" : mail), new Attribute("entryUUID", UUID.randomUUID().toString()),
        new Attribute("objectGUID", octets(UUID.randomUUID())), new Attribute("userAccountControl", "512"), new Attribute("userPassword", ANNUAIRE)));
    return uid;
  }

  private static byte[] octets(UUID u) {
    return java.nio.ByteBuffer.allocate(16).putLong(u.getMostSignificantBits()).putLong(u.getLeastSignificantBits()).array();
  }

  private static void modifier(String uid, String attribut, String valeur) throws Exception {
    serveur.modify("uid=" + uid + "," + BASE, new Modification(ModificationType.REPLACE, attribut, valeur));
  }

  private MockHttpServletResponse appel(MockHttpServletRequestBuilder req, String jeton, Object corps) throws Exception {
    if (jeton != null) req.header("Authorization", "Bearer " + jeton);
    if (corps != null) req.contentType(MediaType.APPLICATION_JSON).content(corps instanceof String s ? s : json.writeValueAsString(corps));
    return mvc.perform(req).andReturn().getResponse();
  }

  private MockHttpServletResponse essai(String identifiant, String motDePasse) throws Exception {
    return appel(post("/auth/v1/token").param("grant_type", "password"), null, Map.of("email", identifiant, "password", motDePasse));
  }

  private String code(MockHttpServletResponse r) throws Exception {
    return json.readTree(r.getContentAsString()).path("error_code").asString("");
  }

  private String connexion(String identifiant, String motDePasse) throws Exception {
    MockHttpServletResponse r = essai(identifiant, motDePasse);
    assertThat(r.getStatus()).as(r.getContentAsString()).isEqualTo(200);
    return json.readTree(r.getContentAsString()).get("access_token").asString();
  }

  private String admin(String societe) throws Exception {
    return connexion(membre(societe, "admin") + "@exemple.invalid", MOT_DE_PASSE);
  }

  private MockHttpServletResponse societe(String fonction, String jeton, Object corps) throws Exception {
    return appel(post("/api/v1/identity/security/actions/" + fonction), jeton, corps);
  }

  private static Map<String, Object> reglages() {
    Map<String, Object> m = new LinkedHashMap<>();
    m.put("servers", List.of("ldaps://localhost:" + serveur.getListenPort("ldaps")));
    m.put("base_dn", BASE);
    m.put("bind_dn", LECTEUR);
    m.put("bind_secret", "Secret-de-lecture");
    m.put("user_filter", "(|(uid={0})(mail={0}))");
    m.put("id_attribute", "entryUUID");
    m.put("ca_certificate", certificat);
    return m;
  }

  private String creer(String jeton, String nom) throws Exception {
    return json.readTree(societe("enterprise_connection_create", jeton, Map.of("_kind", "ldap", "_label", nom)).getContentAsString()).asString();
  }

  private MockHttpServletResponse enregistrer(String jeton, String c, Map<String, Object> r) throws Exception {
    return appel(put("/api/v1/identity/directory/connections/" + c), jeton, r);
  }

  private JsonNode essayer(String jeton, String c, String identifiant) throws Exception {
    MockHttpServletResponse r = appel(post("/api/v1/identity/directory/connections/" + c + "/test"), jeton, identifiant == null ? Map.of() : Map.of("identifier", identifiant));
    assertThat(r.getStatus()).as(r.getContentAsString()).isEqualTo(200);
    return json.readTree(r.getContentAsString());
  }

  private int activer(String jeton, String c, boolean oui) throws Exception {
    return societe("enterprise_connection_enable", jeton, Map.of("_connection_id", c, "_enabled", oui)).getStatus();
  }

  /** Connexion réglée, essayée et active. */
  private String active(String jeton, Map<String, Object> r) throws Exception {
    String c = creer(jeton, "Annuaire " + UUID.randomUUID().toString().substring(0, 6));
    MockHttpServletResponse e = enregistrer(jeton, c, r);
    assertThat(e.getStatus()).as(e.getContentAsString()).isEqualTo(200);
    assertThat(essayer(jeton, c, null).path("ok").asBoolean()).isTrue();
    assertThat(activer(jeton, c, true)).isEqualTo(200);
    return c;
  }

  private MockHttpServletResponse rattacher(String jeton, String c, String identifiant, String motDePasse, String actuel) throws Exception {
    return appel(post("/api/v1/identity/directory/link"), jeton,
        Map.of("connection", c, "identifier", identifiant, "password", motDePasse, "current_password", actuel));
  }

  private int controler() {
    Object service = contexte.getBean("enterpriseLogin");
    return (Integer) ReflectionTestUtils.invokeMethod(service, "checkMembers");
  }

  private int lecture(String jeton) throws Exception {
    return appel(get("/api/v1/identity/directory"), jeton, null).getStatus();
  }

  @Test
  @DisplayName("réglage : serveur autorisé, chiffrement vérifié, secret jamais rendu, essai exigé avant d'activer, droit dédié")
  void reglage() throws Exception {
    String jeton = admin(A);
    String c = creer(jeton, "Siège");
    Map<String, Object> r = reglages();

    for (String adresse : List.of("ldaps://ailleurs.exemple.invalid:636", "http://localhost:1", "ldaps://localhost/dc=x", "ldaps://localhost:636", "ldaps://reserve.exemple.invalid", "n'importe quoi")) {
      r.put("servers", List.of(adresse));
      assertThat(enregistrer(jeton, c, r).getStatus()).as(adresse).isEqualTo(422);
    }
    r.put("servers", reglages().get("servers"));
    for (String filtre : List.of("(uid=*)", "(uid={0}")) {
      r.put("user_filter", filtre);
      assertThat(enregistrer(jeton, c, r).getStatus()).as(filtre).isEqualTo(422);
    }
    r = reglages();
    assertThat(enregistrer(jeton, c, r).getStatus()).isEqualTo(200);
    assertThat(activer(jeton, c, true)).as("pas encore essayée").isEqualTo(422);

    String uid = personne(null);
    JsonNode e = essayer(jeton, c, uid);
    assertThat(e.path("ok").asBoolean()).as(e.toString()).isTrue();
    assertThat(e.path("person").path("active").asBoolean()).isTrue();
    assertThat(essayer(jeton, c, "personne-inconnue").path("person").isNull()).isTrue();
    assertThat(essayer(jeton, c, "*").path("person").isNull()).as("caractère spécial du filtre").isTrue();
    assertThat(activer(jeton, c, true)).isEqualTo(200);

    String liste = societe("enterprise_connections", jeton, Map.of()).getContentAsString();
    assertThat(liste).contains(BASE).doesNotContain("bind_secret").doesNotContain("Secret-de-lecture");
    assertThat(lire("SELECT bind_secret FROM qerp_identity.enterprise_ldap WHERE connection_id = '" + c + "'")).doesNotContain("Secret-de-lecture");

    // Annuaire actif : une faute de frappe n'est pas enregistrée, un bon réglage l'est et reste essayé.
    r.put("bind_secret", "faux");
    assertThat(enregistrer(jeton, c, r).getStatus()).isEqualTo(422);
    r.put("bind_secret", "Secret-de-lecture");
    assertThat(enregistrer(jeton, c, r).getStatus()).isEqualTo(200);
    connexions(jeton).forEach(x -> assertThat(x.path("tested").asBoolean()).isTrue());
    r.put("required_group", "cn=absent," + BASE);
    assertThat(enregistrer(jeton, c, r).getStatus()).as("groupe introuvable").isEqualTo(422);
    r.put("servers", List.of("ldaps://localhost:1"));
    assertThat(enregistrer(jeton, c, r).getStatus()).isEqualTo(422);
    assertThat(code(essai(uid, ANNUAIRE))).as("un essai raté ne suspend pas les connexions").isEqualTo("directory_not_linked");
    r = reglages();
    r.put("id_attribute", "mail");
    assertThat(enregistrer(jeton, c, r).getStatus()).as("identifiant que la personne peut changer").isGreaterThanOrEqualTo(400);
    r.put("id_attribute", "entryUUID");
    assertThat(activer(jeton, c, false)).isEqualTo(200);

    // Même serveur : secret conservé ; l'essai est à refaire. Autre serveur : secret à ressaisir.
    r.remove("bind_secret");
    assertThat(enregistrer(jeton, c, r).getStatus()).isEqualTo(200);
    assertThat(essayer(jeton, c, null).path("ok").asBoolean()).isTrue();
    r.put("servers", List.of("ldaps://arrete.exemple.invalid:636"));
    assertThat(enregistrer(jeton, c, r).getStatus()).as("le secret ne part pas vers un nouveau serveur").isEqualTo(422);

    // Motifs d'échec, et jamais de connexion en clair ni de certificat inconnu.
    r = reglages();
    r.put("bind_secret", "faux");
    enregistrer(jeton, c, r);
    assertThat(essayer(jeton, c, null).path("reason").asString()).isEqualTo("account");
    r = reglages();
    r.remove("ca_certificate");
    enregistrer(jeton, c, r);
    assertThat(essayer(jeton, c, null).path("reason").asString()).isEqualTo("certificate");
    r = reglages();
    r.put("servers", List.of("ldaps://" + ADRESSE + ":" + serveur.getListenPort("ldaps")));
    enregistrer(jeton, c, r);
    assertThat(essayer(jeton, c, null).path("reason").asString()).as("certificat d'un autre nom").isEqualTo("certificate");
    r.put("servers", List.of("ldap://localhost:" + serveur.getListenPort("clair")));
    enregistrer(jeton, c, r);
    assertThat(essayer(jeton, c, null).path("ok").asBoolean()).as("serveur sans chiffrement").isFalse();
    r.put("servers", List.of("ldaps://localhost:1", "ldap://localhost:" + serveur.getListenPort("ldap")));
    enregistrer(jeton, c, r);
    assertThat(essayer(jeton, c, null).path("ok").asBoolean()).as("serveur de secours, StartTLS").isTrue();

    // Droit et société.
    assertThat(appel(get("/api/v1/identity/directory/hosts"), jeton, null).getContentAsString()).contains("localhost").doesNotContain("reserve");
    String autre = admin(B);
    assertThat(enregistrer(autre, c, reglages()).getStatus()).isEqualTo(404);
    assertThat(appel(post("/api/v1/identity/directory/connections/" + c + "/test"), autre, Map.of()).getStatus()).isEqualTo(404);
    String lecteur = connexion(membre(A, "viewer") + "@exemple.invalid", MOT_DE_PASSE);
    assertThat(enregistrer(lecteur, c, reglages()).getStatus()).isEqualTo(403);
    assertThat(appel(post("/api/v1/identity/directory/connections/" + c + "/test"), lecteur, Map.of()).getStatus()).isEqualTo(403);
    assertThat(appel(get("/api/v1/identity/directory/hosts"), lecteur, null).getStatus()).isEqualTo(403);
    assertThat(appel(get("/api/v1/identity/directory/hosts"), autre, null).getContentAsString()).as("chacune les siens").isEqualTo("[\"reserve.exemple.invalid\"]");
  }

  private JsonNode connexions(String jeton) throws Exception {
    return json.readTree(societe("enterprise_connections", jeton, Map.of()).getContentAsString());
  }

  @Test
  @DisplayName("plusieurs sociétés : un mot de passe ne part jamais vers l'annuaire d'une autre")
  void plusieursSocietes() throws Exception {
    String jeton = admin(A);
    String c = active(jeton, reglages());
    String m = membre(A, "accountant");
    String uid = personne(null);
    assertThat(rattacher(connexion(m + "@exemple.invalid", MOT_DE_PASSE), c, uid, ANNUAIRE, MOT_DE_PASSE).getStatus()).isEqualTo(200);
    connexion(uid, ANNUAIRE);

    String b = membre(B, "accountant");
    String jetonB = connexion(b + "@exemple.invalid", MOT_DE_PASSE);
    assertThat(code(rattacher(jetonB, c, uid, ANNUAIRE, MOT_DE_PASSE))).as("annuaire d'une autre société").isEqualTo("directory_not_found");
    // L'arrivée d'une autre société ne ferme pas la première, mais un serveur sans société désignée ne s'enregistre plus.
    connexion(m + "@exemple.invalid", ANNUAIRE);
    assertThat(enregistrer(jeton, c, reglages()).getStatus()).isEqualTo(422);
    var hotes = (List<?>) ReflectionTestUtils.getField(contexte.getBean("identitySettings"), "ldapHosts");
    ReflectionTestUtils.setField(contexte.getBean("identitySettings"), "ldapHosts",
        List.of(new com.quoreich.qerp.identity.IdentitySettings.LdapHost(UUID.fromString(A), "localhost", serveur.getListenPort("ldaps"))));
    try {
      // Un annuaire en panne n'est rappelé qu'après une pause : levée ici.
      ((Map<?, ?>) ReflectionTestUtils.getField(contexte.getBean("ldapDirectory"), "downUntil")).clear();
      connexion(m + "@exemple.invalid", ANNUAIRE);
      assertThat(json.readTree(appel(get("/auth/v1/settings"), null, null).getContentAsString()).path("directory").asBoolean(true)).as("nom d'utilisateur ambigu").isFalse();
      assertThat(code(essai(uid, ANNUAIRE))).as("identifiant inconnu de QERP : présenté à personne").isEqualTo("invalid_credentials");
      personne(b + "@exemple.invalid");
      assertThat(code(essai(b + "@exemple.invalid", ANNUAIRE))).as("compte d'une autre société").isEqualTo("invalid_credentials");
      Map<String, Object> reg = reglages();
      reg.put("auto_create", true);
      reg.put("default_role_id", lire("SELECT id::text FROM erp_roles WHERE code = 'viewer' AND tenant_id = '" + A + "'"));
      assertThat(enregistrer(jeton, c, reg).getStatus()).as("création automatique").isEqualTo(422);
      // En panne, une adresse connue et une inconnue reçoivent la même réponse, et l'essai n'est pas compté.
      sql("UPDATE qerp_identity.enterprise_ldap SET servers = ARRAY['ldaps://localhost:1'] WHERE connection_id = '" + c + "'");
      assertThat(code(essai(m + "@exemple.invalid", ANNUAIRE))).isEqualTo("invalid_credentials");
      assertThat(lire("SELECT failed_attempts::text FROM qerp_identity.accounts WHERE user_id = '" + m + "'")).isEqualTo("0");
    } finally {
      ReflectionTestUtils.setField(contexte.getBean("identitySettings"), "ldapHosts", hotes);
    }
  }

  @Test
  @DisplayName("droit sans être administrateur : ni mot de passe d'un membre, ni rôle donné d'avance")
  void droitSansAdministrateur() throws Exception {
    String jeton = admin(A);
    String c = active(jeton, reglages());
    String m = membre(A, "accountant");
    String uid = personne(null);
    rattacher(connexion(m + "@exemple.invalid", MOT_DE_PASSE), c, uid, ANNUAIRE, MOT_DE_PASSE);
    String delegue = membre(A);
    String role = UUID.randomUUID().toString();
    sql("INSERT INTO erp_roles (id, tenant_id, name) VALUES ('" + role + "', '" + A + "', 'Délégué " + role.substring(0, 6) + "')");
    sql("INSERT INTO erp_role_permissions (role_id, permission_code) VALUES ('" + role + "', 'security.enterprise_login')");
    sql("INSERT INTO user_role_assignments (user_id, role_id, tenant_id) VALUES ('" + delegue + "', '" + role + "', '" + A + "')");
    String d = connexion(delegue + "@exemple.invalid", MOT_DE_PASSE);
    assertThat(enregistrer(d, c, reglages()).getStatus()).isEqualTo(200);
    Map<String, Object> reg = reglages();
    reg.put("auto_create", true);
    reg.put("default_role_id", role);
    assertThat(enregistrer(d, c, reg).getStatus()).isEqualTo(403);
    assertThat(appel(post("/api/v1/identity/directory/connections/" + c + "/members/" + m + "/release"), d, null).getStatus()).isEqualTo(403);
    assertThat(appel(post("/api/v1/identity/directory/connections/" + c + "/members/" + m + "/release"), jeton, null).getStatus()).isEqualTo(200);
  }

  @Test
  @DisplayName("dernier administrateur : jamais coupé par l'annuaire ; une session d'avant le blocage ne sert plus")
  void dernierAdministrateur() throws Exception {
    sql("DELETE FROM user_role_assignments WHERE tenant_id = '" + A + "' AND role_id IN (SELECT id FROM erp_roles WHERE code = 'admin')");
    String seul = membre(A, "admin");
    String jeton = connexion(seul + "@exemple.invalid", MOT_DE_PASSE);
    String c = active(jeton, reglages());
    String uid = personne(null);
    assertThat(rattacher(jeton, c, uid, ANNUAIRE, MOT_DE_PASSE).getStatus()).isEqualTo(200);
    modifier(uid, "userAccountControl", "514");
    controler();
    assertThat(lecture(jeton)).isEqualTo(200);
    assertThat(lire("SELECT count(*)::text FROM erp_alerts WHERE alert_type = 'security_directory_last_admin'")).isEqualTo("1");

    // Un second administrateur : le départ du premier s'applique, annuaire en marche ou arrêté.
    String second = connexion(membre(A, "admin") + "@exemple.invalid", MOT_DE_PASSE);
    controler();
    assertThat(lecture(jeton)).isNotEqualTo(200);
    assertThat(activer(second, c, false)).isEqualTo(200);
    assertThat(code(essai(seul + "@exemple.invalid", MOT_DE_PASSE))).as("coupé aussi pendant l'arrêt de l'annuaire (V750)").isEqualTo("user_banned");
    assertThat(activer(second, c, true)).isEqualTo(200);
    assertThat(code(essai(seul + "@exemple.invalid", MOT_DE_PASSE))).isEqualTo("user_banned");
  }

  @Test
  @DisplayName("rattachement par le titulaire : deux mots de passe exigés ; ensuite seul l'annuaire ouvre le compte")
  void rattachement() throws Exception {
    String jeton = admin(A);
    String c = active(jeton, reglages());
    String m = membre(A, "accountant");
    String adresse = m + "@exemple.invalid";
    String uid = personne(adresse);

    // La ressemblance d'adresse ne suffit pas : le compte n'est pas encore rattaché.
    assertThat(code(essai(adresse, ANNUAIRE))).isEqualTo("directory_not_linked");
    assertThat(code(essai(uid, ANNUAIRE))).isEqualTo("directory_not_linked");
    assertThat(code(essai(uid, "mauvais"))).as("rien n'est dit sans le bon mot de passe").isEqualTo("invalid_credentials");

    String titulaire = connexion(adresse, MOT_DE_PASSE);
    String ailleurs = connexion(adresse, MOT_DE_PASSE);
    assertThat(code(rattacher(titulaire, c, uid, ANNUAIRE, "faux"))).isEqualTo("current_password_invalid");
    assertThat(code(rattacher(titulaire, c, uid, "faux", MOT_DE_PASSE))).isEqualTo("directory_refused");
    MockHttpServletResponse r = rattacher(titulaire, c, uid, ANNUAIRE, MOT_DE_PASSE);
    assertThat(r.getStatus()).as(r.getContentAsString()).isEqualTo(200);
    assertThat(json.readTree(r.getContentAsString()).path("password_removed").asBoolean()).isTrue();
    assertThat(lecture(titulaire)).as("session en cours gardée").isEqualTo(200);
    assertThat(lecture(ailleurs)).as("autres sessions fermées").isNotEqualTo(200);

    assertThat(essai(adresse, MOT_DE_PASSE).getStatus()).as("ancien mot de passe QERP").isEqualTo(400);
    connexion(adresse, ANNUAIRE);
    connexion(uid, ANNUAIRE);
    connexion(uid.toUpperCase(), ANNUAIRE);
    assertThat(essai(uid, "mauvais").getStatus()).isEqualTo(400);
    assertThat(code(essai("*", ANNUAIRE))).isEqualTo("invalid_credentials");
    assertThat(code(essai(uid + ")(uid=*", ANNUAIRE))).isEqualTo("invalid_credentials");

    // Détaché : mot de passe provisoire, et l'annuaire n'ouvre plus rien.
    MockHttpServletResponse d = appel(post("/api/v1/identity/directory/connections/" + c + "/members/" + m + "/release"), jeton, null);
    assertThat(d.getStatus()).as(d.getContentAsString()).isEqualTo(200);
    String provisoire = json.readTree(d.getContentAsString()).path("password").asString();
    assertThat(code(essai(adresse, ANNUAIRE))).isEqualTo("directory_not_linked");
    assertThat(connexion(adresse, provisoire)).isNotBlank();
  }

  @Test
  @DisplayName("un administrateur garde son mot de passe QERP : une panne de l'annuaire ne ferme pas la société")
  void administrateurEtPanne() throws Exception {
    String m = membre(A, "admin");
    String adresse = m + "@exemple.invalid";
    String jeton = connexion(adresse, MOT_DE_PASSE);
    String c = active(jeton, reglages());
    String uid = personne(null);
    MockHttpServletResponse r = rattacher(jeton, c, uid, ANNUAIRE, MOT_DE_PASSE);
    assertThat(json.readTree(r.getContentAsString()).path("password_removed").asBoolean(true)).isFalse();
    connexion(uid, ANNUAIRE);
    String agent = membre(A, "accountant");
    String autre = personne(null);
    rattacher(connexion(agent + "@exemple.invalid", MOT_DE_PASSE), c, autre, ANNUAIRE, MOT_DE_PASSE);

    sql("UPDATE qerp_identity.enterprise_ldap SET servers = ARRAY['ldaps://localhost:1'] WHERE connection_id = '" + c + "'");
    connexion(adresse, MOT_DE_PASSE);
    assertThat(code(essai(agent + "@exemple.invalid", ANNUAIRE))).isEqualTo("directory_unavailable");
    assertThat(code(essai("inconnu", ANNUAIRE))).as("même réponse pour un identifiant inconnu").isEqualTo("directory_unavailable");
    assertThat(controler()).as("aucun contrôle possible").isZero();
    assertThat(lire("SELECT count(*)::text FROM qerp_identity.enterprise_identities WHERE blocked_at IS NOT NULL")).isEqualTo("0");

    // Un compte d'annuaire ne reçoit pas de mot de passe ; repris sans son annuaire (sauvegarde), il le peut.
    assertThat(appel(post("/api/v1/identity/members/" + agent + "/temporary-password"), jeton, null).getStatus()).isEqualTo(422);
    sql("DELETE FROM qerp_identity.enterprise_identities WHERE user_id = '" + agent + "'");
    MockHttpServletResponse reprise = appel(post("/api/v1/identity/members/" + agent + "/temporary-password"), jeton, null);
    assertThat(reprise.getStatus()).as(reprise.getContentAsString()).isEqualTo(200);

    // Connexion arrêtée : l'annuaire n'ouvre plus rien, l'administrateur entre toujours.
    assertThat(activer(jeton, c, false)).isEqualTo(200);
    assertThat(code(essai(agent + "@exemple.invalid", ANNUAIRE))).isEqualTo("invalid_credentials");
    connexion(adresse, MOT_DE_PASSE);
  }

  @Test
  @DisplayName("départ : désactivée, sortie du groupe ou supprimée, la personne perd l'accès ; rétablie, elle le retrouve")
  void depart() throws Exception {
    String jeton = admin(A);
    String uid = personne(null);
    String temoin = personne(null);
    for (String u : List.of(uid, temoin)) serveur.modify(GROUPE, new Modification(ModificationType.ADD, "member", "uid=" + u + "," + BASE));
    Map<String, Object> reg = reglages();
    reg.put("required_group", GROUPE);
    String c = active(jeton, reg);
    String m = membre(A, "accountant");
    String session = connexion(m + "@exemple.invalid", MOT_DE_PASSE);
    assertThat(rattacher(session, c, uid, ANNUAIRE, MOT_DE_PASSE).getStatus()).isEqualTo(200);
    String t = membre(A, "accountant");
    String autre = connexion(t + "@exemple.invalid", MOT_DE_PASSE);
    assertThat(rattacher(autre, c, temoin, ANNUAIRE, MOT_DE_PASSE).getStatus()).isEqualTo(200);
    assertThat(rattacher(connexion(membre(A, "accountant") + "@exemple.invalid", MOT_DE_PASSE), c, personne(null), ANNUAIRE, MOT_DE_PASSE).getStatus())
        .as("hors du groupe exigé").isEqualTo(400);

    assertThat(controler()).isEqualTo(2);
    assertThat(lecture(session)).isEqualTo(200);
    modifier(uid, "userAccountControl", "514");
    controler();
    assertThat(lecture(session)).as("session fermée").isNotEqualTo(200);
    assertThat(lecture(autre)).as("les autres ne sont pas touchés").isEqualTo(200);
    assertThat(essai(uid, ANNUAIRE).getStatus()).isEqualTo(400);
    modifier(uid, "userAccountControl", "512");
    connexion(uid, ANNUAIRE);

    serveur.modify(GROUPE, new Modification(ModificationType.DELETE, "member", "uid=" + uid + "," + BASE));
    controler();
    assertThat(essai(uid, ANNUAIRE).getStatus()).isEqualTo(400);

    // Un compte qui a gardé un mot de passe QERP est bloqué aussi.
    sql("UPDATE qerp_identity.accounts SET password_hash = '" + new BCryptPasswordEncoder(4).encode(MOT_DE_PASSE) + "' WHERE user_id = '" + m + "'");
    assertThat(code(essai(m + "@exemple.invalid", MOT_DE_PASSE))).isEqualTo("user_banned");

    // Tout le monde introuvable d'un coup : réglage ou droit de lecture, personne n'est coupé.
    connexion(temoin, ANNUAIRE);
    sql("UPDATE qerp_identity.enterprise_ldap SET required_group = 'cn=absent," + BASE + "' WHERE connection_id = '" + c + "'");
    controler();
    assertThat(lecture(autre)).isEqualTo(200);

    String journal = societe("security_log", jeton, Map.of("_kind", "changes")).getContentAsString();
    assertThat(journal).contains("identity_blocked", "identity_restored", "directory_alert", "connection_enabled", "connection_changed");
    assertThat(societe("enterprise_members", jeton, Map.of("_connection_id", c)).getContentAsString()).contains(m);
    assertThat(json.readTree(societe("enterprise_members", admin(B), Map.of("_connection_id", c)).getContentAsString()).size()).isZero();
  }

  @Test
  @DisplayName("création automatique : seulement si la société l'a choisie, avec son rôle, jamais administrateur, jamais sur une adresse prise")
  void creationAutomatique() throws Exception {
    String jeton = admin(A);
    Map<String, Object> reg = reglages();
    reg.put("id_attribute", "objectGUID");
    reg.put("auto_create", true);
    String c = creer(jeton, "Création");
    assertThat(enregistrer(jeton, c, reg).getStatus()).as("rôle manquant").isEqualTo(422);
    reg.put("default_role_id", lire("SELECT id::text FROM erp_roles WHERE code = 'admin' AND tenant_id = '" + A + "'"));
    assertThat(enregistrer(jeton, c, reg).getStatus()).as("jamais administrateur").isEqualTo(422);
    reg.put("default_role_id", lire("SELECT id::text FROM erp_roles WHERE code = 'viewer' AND tenant_id = '" + B + "'"));
    assertThat(enregistrer(jeton, c, reg).getStatus()).as("rôle d'une autre société").isEqualTo(422);
    reg.put("default_role_id", lire("SELECT id::text FROM erp_roles WHERE code = 'viewer' AND tenant_id = '" + A + "'"));
    c = active(jeton, reg);

    String uid = personne(null);
    connexion(uid, ANNUAIRE);
    connexion(uid, ANNUAIRE);
    connexion(uid + "@annuaire.invalid", ANNUAIRE);
    String id = lire("SELECT user_id::text FROM qerp_identity.accounts WHERE email = '" + uid + "@annuaire.invalid'");
    assertThat(lire("SELECT tenant_id::text || (SELECT string_agg(r.code, ',') FROM user_role_assignments a JOIN erp_roles r ON r.id = a.role_id WHERE a.user_id = p.id) "
        + "FROM profiles p WHERE id = '" + id + "'")).isEqualTo(A + "viewer");

    // Une adresse déjà prise n'est jamais reprise.
    String prise = membre(A, "accountant");
    String p = personne(prise + "@exemple.invalid");
    assertThat(code(essai(p, ANNUAIRE))).isEqualTo("directory_not_linked");
    assertThat(lire("SELECT count(*)::text FROM qerp_identity.enterprise_identities WHERE user_id = '" + prise + "'")).isEqualTo("0");
    connexion(prise + "@exemple.invalid", MOT_DE_PASSE);
  }

  @Test
  @DisplayName("l'écran de connexion sait qu'un annuaire est actif ; les échecs verrouillent le compte rattaché")
  void annonceEtVerrou() throws Exception {
    assertThat(json.readTree(appel(get("/auth/v1/settings"), null, null).getContentAsString()).path("directory").asBoolean(true)).isFalse();
    String jeton = admin(A);
    String c = active(jeton, reglages());
    assertThat(json.readTree(appel(get("/auth/v1/settings"), null, null).getContentAsString()).path("directory").asBoolean()).isTrue();
    String m = membre(A, "accountant");
    String uid = personne(null);
    rattacher(connexion(m + "@exemple.invalid", MOT_DE_PASSE), c, uid, ANNUAIRE, MOT_DE_PASSE);
    // Peu d'essais transmis à l'annuaire par personne, pour ne pas verrouiller son compte Windows.
    ReflectionTestUtils.setField(contexte.getBean("identitySettings"), "directoryAttempts", 2);
    try {
      essai(uid, "mauvais");
      essai(uid, "mauvais");
      assertThat(essai(uid, ANNUAIRE).getStatus()).isEqualTo(400);
    } finally {
      ReflectionTestUtils.setField(contexte.getBean("identitySettings"), "directoryAttempts", 50);
    }
    connexion(uid, ANNUAIRE);
    for (int i = 0; i < 6; i++) essai(uid, "mauvais");
    assertThat(lire("SELECT (locked_until > now())::text FROM qerp_identity.accounts WHERE user_id = '" + m + "'")).isEqualTo("true");
    assertThat(essai(uid, ANNUAIRE).getStatus()).as("verrouillé, même avec le bon mot de passe").isEqualTo(400);
  }
}
