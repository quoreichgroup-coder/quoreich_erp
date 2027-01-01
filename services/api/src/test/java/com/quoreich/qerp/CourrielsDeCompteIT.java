package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.quoreich.qerp.tenant.TenantContextHolder;
import jakarta.mail.Session;
import jakarta.mail.internet.MimeMessage;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Courriels du compte sur site (V730), reçus par un faux serveur SMTP : lien « mot de passe oublié » à usage unique, session limitée
 * au changement de mot de passe, second facteur toujours exigé, confirmation d'adresse, et réponses qui ne disent jamais si une
 * adresse est connue.
 */
@SpringBootTest(properties = {"qerp.identity.key-file=target/it-identity/signing-key.json", "qerp.identity.signup-enabled=true",
    "qerp.identity.mfa-key-file=target/it-identity/mfa.key", "qerp.identity.signups-per-address=100", "qerp.identity.emails-per-address=100",
    "qerp.identity.public-url=https://erp.exemple.test/"})
@AutoConfigureMockMvc
class CourrielsDeCompteIT {

  private static final String DATABASE = "qerp_it_courriels_compte";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final FauxSmtp SMTP = new FauxSmtp();
  private static final Pattern LIEN = Pattern.compile("(\\S+)/email-link#type=(\\w+)&token_hash=([\\w-]{43})");

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
    registry.add("qerp.smtp.host", () -> "127.0.0.1");
    registry.add("qerp.smtp.port", () -> SMTP.server.getLocalPort());
    registry.add("qerp.smtp.from", () -> "qerp@exemple.test");
    registry.add("qerp.smtp.starttls", () -> false);
  }

  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper json;

  @BeforeEach
  void preparer() throws Exception {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    TenantContextHolder.clear();
    // Le premier compte n'attend aucun courriel : il est créé ici pour que les suivants en attendent un.
    if ("0".equals(sql("SELECT count(*)::text FROM qerp_identity.accounts"))) {
      JsonNode premier = lire(inscrire("premier@exemple.test", "Mise-en-service-QG", "fr"));
      assertThat(premier.get("access_token")).as("mise en service").isNotNull();
    }
    SMTP.messages.clear();
  }

  private static String sql(String requete) { return PostgresFixture.textAsAdmin(DATABASE, requete); }

  private static void executer(String requete) { PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), requete); }

  private MockHttpServletResponse appel(MockHttpServletRequestBuilder req, String bearer, String body) throws Exception {
    if (bearer != null) req.header("Authorization", "Bearer " + bearer);
    if (body != null) req.contentType(MediaType.APPLICATION_JSON).content(body);
    return mvc.perform(req).andReturn().getResponse();
  }

  private JsonNode lire(MockHttpServletResponse r) throws Exception { return json.readTree(r.getContentAsString()); }

  private MockHttpServletResponse inscrire(String email, String mdp, String langue) throws Exception {
    return appel(post("/auth/v1/signup"), null, "{\"email\":\"" + email + "\",\"password\":\"" + mdp + "\",\"data\":{\"full_name\":\"Awa Test\",\"language\":\"" + langue + "\"}}");
  }

  private MockHttpServletResponse connexion(String email, String mdp) throws Exception {
    return appel(post("/auth/v1/token").param("grant_type", "password"), null, "{\"email\":\"" + email + "\",\"password\":\"" + mdp + "\"}");
  }

  private MockHttpServletResponse oubli(String email) throws Exception {
    // Adresse de retour demandée par un tiers : elle ne doit jamais se retrouver dans le courriel.
    return appel(post("/auth/v1/recover").param("redirect_to", "https://pirate.test/reset"), null, "{\"email\":\"" + email + "\"}");
  }

  private MockHttpServletResponse utiliser(String type, String jeton) throws Exception {
    return appel(post("/auth/v1/verify"), null, "{\"type\":\"" + type + "\",\"token_hash\":\"" + jeton + "\"}");
  }

  private MockHttpServletResponse confirmer(String jeton, String mdp) throws Exception {
    return appel(post("/auth/v1/verify"), null, "{\"type\":\"signup\",\"token_hash\":\"" + jeton + "\",\"password\":\"" + mdp + "\"}");
  }

  private MockHttpServletResponse choisir(String session, String mdp) throws Exception {
    return appel(put("/auth/v1/user"), session, "{\"password\":\"" + mdp + "\"}");
  }

  private record Courriel(String a, String sujet, String texte) {
    String jeton(String type) {
      Matcher m = LIEN.matcher(texte);
      assertThat(m.find()).as(texte).isTrue();
      assertThat(m.group(1)).isEqualTo("https://erp.exemple.test");
      assertThat(m.group(2)).isEqualTo(type);
      return m.group(3);
    }
  }

  private static Courriel recu() throws Exception {
    String brut = SMTP.messages.poll(10, TimeUnit.SECONDS);
    assertThat(brut).as("courriel attendu").isNotNull();
    MimeMessage m = new MimeMessage(Session.getInstance(new java.util.Properties()), new ByteArrayInputStream(brut.getBytes(StandardCharsets.UTF_8)));
    return new Courriel(m.getAllRecipients()[0].toString(), m.getSubject(), String.valueOf(m.getContent()));
  }

  private static void aucunCourriel() throws Exception { assertThat(SMTP.messages.poll(700, TimeUnit.MILLISECONDS)).isNull(); }

  /** Compte confirmé, prêt à l'emploi. */
  private String compte(String mdp) throws Exception {
    String email = "compte-" + System.nanoTime() + "@exemple.test";
    inscrire(email, mdp, "fr");
    assertThat(confirmer(recu().jeton("signup"), mdp).getStatus()).isEqualTo(200);
    return email;
  }

  @Test
  @DisplayName("mot de passe oublié : lien à usage unique, session limitée, autres appareils fermés, titulaire averti")
  void motDePasseOublie() throws Exception {
    String email = compte("Phrase-de-depart");
    String autre = lire(connexion(email, "Phrase-de-depart")).get("access_token").asString();

    assertThat(lire(appel(get("/auth/v1/settings"), null, null)).get("email_recovery").asBoolean()).isTrue();
    MockHttpServletResponse connue = oubli(email.toUpperCase());
    MockHttpServletResponse inconnue = oubli("personne-" + email);
    assertThat(connue.getStatus()).isEqualTo(200);
    assertThat(inconnue.getStatus()).isEqualTo(200);
    assertThat(inconnue.getContentAsString()).as("même réponse").isEqualTo(connue.getContentAsString());
    Courriel c = recu();
    assertThat(c.a()).isEqualTo(email);
    assertThat(c.sujet()).isEqualTo("Réinitialiser votre mot de passe QERP");
    assertThat(c.texte()).contains("60 minutes").doesNotContain("pirate.test");
    aucunCourriel();
    String jeton = c.jeton("recovery");
    assertThat(sql("SELECT string_agg(token_hash, ',') FROM qerp_identity.email_links")).as("empreinte seule en base").doesNotContain(jeton);

    // Demander un second lien n'annule pas le premier ; un lien ne sert pas à autre chose, ni deux fois.
    oubli(email);
    String second = recu().jeton("recovery");
    assertThat(lire(utiliser("signup", jeton)).get("error_code").asString()).isEqualTo("otp_expired");
    JsonNode session = lire(utiliser("recovery", jeton));
    String limite = session.get("access_token").asString();
    assertThat(lire(utiliser("recovery", jeton)).get("error_code").asString()).isEqualTo("otp_expired");
    assertThat(utiliser("recovery", second).getStatus()).as("l'autre lien est annulé").isEqualTo(403);

    // La session ne lit rien, même renouvelée, et ne sert qu'à choisir un mot de passe.
    assertThat(appel(get("/api/v1/me"), limite, null).getStatus()).isEqualTo(403);
    JsonNode renouvelee = lire(appel(post("/auth/v1/token").param("grant_type", "refresh_token"), null, "{\"refresh_token\":\"" + session.get("refresh_token").asString() + "\"}"));
    assertThat(appel(get("/api/v1/me"), renouvelee.get("access_token").asString(), null).getStatus()).isEqualTo(403);
    assertThat(lire(choisir(limite, "court")).get("error_code").asString()).isEqualTo("weak_password");
    assertThat(lire(choisir(limite, "Phrase-de-depart")).get("error_code").asString()).isEqualTo("same_password");
    assertThat(choisir(limite, "Nouvelle-phrase-choisie").getStatus()).isEqualTo(200);
    assertThat(recu().sujet()).isEqualTo("Votre mot de passe QERP a été changé");

    assertThat(appel(get("/auth/v1/user"), autre, null).getStatus()).as("autre appareil fermé").isEqualTo(401);
    String libre = lire(appel(post("/auth/v1/token").param("grant_type", "refresh_token"), null, "{\"refresh_token\":\"" + renouvelee.get("refresh_token").asString() + "\"}")).get("access_token").asString();
    assertThat(appel(get("/api/v1/me"), libre, null).getStatus()).isEqualTo(200);
    assertThat(lire(choisir(libre, "Encore-une-phrase-autre")).get("error_code").asString()).as("session redevenue ordinaire").isEqualTo("current_password_required");
    assertThat(connexion(email, "Phrase-de-depart").getStatus()).isEqualTo(400);
    assertThat(connexion(email, "Nouvelle-phrase-choisie").getStatus()).isEqualTo(200);
    assertThat(sql("SELECT string_agg(event, ',' ORDER BY seq) FROM qerp_identity.events e JOIN qerp_identity.accounts a USING (user_id) WHERE a.email = '" + email + "'"))
        .contains("email_confirmed", "recovery_requested", "recovery_used", "password_changed");
  }

  @Test
  @DisplayName("lien ou session expirés, compte désactivé, second facteur, mot de passe provisoire donné entre-temps : refus")
  void refus() throws Exception {
    String email = compte("Phrase-de-depart");
    String id = sql("SELECT user_id::text FROM qerp_identity.accounts WHERE email = '" + email + "'");
    oubli(email);
    String expire = recu().jeton("recovery");
    executer("UPDATE qerp_identity.email_links SET expires_at = now() - interval '1 second' WHERE user_id = '" + id + "'");
    assertThat(utiliser("recovery", expire).getStatus()).isEqualTo(403);
    assertThat(utiliser("recovery", "x".repeat(43)).getStatus()).isEqualTo(403);
    assertThat(utiliser("magiclink", expire).getStatus()).isEqualTo(403);

    oubli(email);
    JsonNode ouverte = lire(utiliser("recovery", recu().jeton("recovery")));
    String limite = ouverte.get("access_token").asString();
    assertThat(appel(post("/auth/v1/factors"), limite, "{\"factor_type\":\"totp\"}").getStatus()).as("aucun téléphone enregistré par cette session").isEqualTo(401);
    // Second facteur enregistré : avoir la boîte de messagerie ne suffit pas.
    executer("INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at) VALUES (gen_random_uuid(), '" + id + "', 'QERP', 'totp', 'verified', now(), now())");
    assertThat(lire(choisir(limite, "Nouvelle-phrase-choisie")).get("error_code").asString()).isEqualTo("insufficient_aal");
    executer("DELETE FROM auth.mfa_factors WHERE user_id = '" + id + "'");
    // Session ouverte par le lien, mais trop ancienne.
    executer("UPDATE qerp_identity.sessions SET recovery_until = now() - interval '1 second' WHERE recovery_until IS NOT NULL AND user_id = '" + id + "'");
    assertThat(choisir(limite, "Nouvelle-phrase-choisie").getStatus()).isEqualTo(401);
    assertThat(appel(post("/auth/v1/token").param("grant_type", "refresh_token"), null, "{\"refresh_token\":\"" + ouverte.get("refresh_token").asString() + "\"}").getStatus())
        .as("ni renouvelée").isEqualTo(400);

    oubli(email);
    String desactive = recu().jeton("recovery");
    executer("UPDATE qerp_identity.accounts SET disabled_at = now() WHERE user_id = '" + id + "'");
    assertThat(utiliser("recovery", desactive).getStatus()).isEqualTo(403);
    String autre = compte("Phrase-de-depart");
    executer("UPDATE qerp_identity.accounts SET disabled_at = now() WHERE email = '" + autre + "'");
    assertThat(oubli(autre).getStatus()).as("rien ne dit que le compte est fermé").isEqualTo(200);
    aucunCourriel();

    String membre = compte("Phrase-de-depart");
    oubli(membre);
    String ancien = recu().jeton("recovery");
    PostgresFixture.grantRoles(DATABASE, PostgresFixture.ALPHA_USER, "admin", A);
    executer("UPDATE profiles SET tenant_id = '" + A + "' WHERE id = (SELECT user_id FROM qerp_identity.accounts WHERE email = '" + membre + "')");
    executer("SELECT qerp_identity.account_admin_reset('" + PostgresFixture.ALPHA_USER + "', user_id, password_hash) FROM qerp_identity.accounts WHERE email = '" + membre + "'");
    assertThat(utiliser("recovery", ancien).getStatus()).as("lien annulé par le mot de passe provisoire").isEqualTo(403);
  }

  @Test
  @DisplayName("trop de demandes : même refus pour une adresse connue et une inconnue")
  void demandesLimitees() throws Exception {
    String email = "limite-" + System.nanoTime() + "@exemple.test";
    for (int i = 0; i < 3; i++) assertThat(oubli(email).getStatus()).isEqualTo(200);
    MockHttpServletResponse r = oubli(email);
    assertThat(r.getStatus()).isEqualTo(429);
    assertThat(r.getHeader("Retry-After")).isNotNull();
    aucunCourriel();
  }

  @Test
  @DisplayName("inscription : aucun accès avant confirmation, adresse prise jamais révélée, compte d'une société jamais remplacé")
  void confirmation() throws Exception {
    String email = "nouveau-" + System.nanoTime() + "@exemple.test";
    JsonNode attente = lire(inscrire(email, "Phrase-de-l-intrus", "en"));
    assertThat(attente.get("access_token")).isNull();
    Courriel c = recu();
    assertThat(c.sujet()).as("langue choisie à l'inscription").isEqualTo("Confirm your email address");
    String intrus = c.jeton("signup");
    assertThat(lire(connexion(email, "Phrase-de-l-intrus")).get("error_code").asString()).isEqualTo("email_not_confirmed");

    // Le titulaire clique sur le lien d'un compte préparé par un autre : sans ce mot de passe, rien n'est confirmé.
    assertThat(lire(utiliser("signup", intrus)).get("error_code").asString()).isEqualTo("invalid_credentials");
    assertThat(lire(confirmer(intrus, "Phrase-du-titulaire")).get("error_code").asString()).isEqualTo("invalid_credentials");
    assertThat(sql("SELECT (email_confirmed_at IS NULL)::text FROM qerp_identity.accounts WHERE email = '" + email + "'")).isEqualTo("true");

    // Nouvelle inscription avant confirmation : le dernier mot de passe compte, et l'ancien lien ne confirme plus rien.
    inscrire(email, "Phrase-du-titulaire", "fr");
    String lien = recu().jeton("signup");
    assertThat(confirmer(intrus, "Phrase-de-l-intrus").getStatus()).isEqualTo(403);
    assertThat(appel(post("/auth/v1/resend"), null, "{\"type\":\"signup\",\"email\":\"" + email + "\"}").getStatus()).isEqualTo(200);
    recu().jeton("signup");
    // Courriels épuisés : l'inscription suivante est refusée sans toucher au compte en attente.
    assertThat(inscrire(email, "Phrase-de-l-intrus", "fr").getStatus()).isEqualTo(429);
    String session = lire(confirmer(lien, "Phrase-du-titulaire")).get("access_token").asString();
    assertThat(appel(get("/api/v1/me"), session, null).getStatus()).isEqualTo(200);
    assertThat(confirmer(lien, "Phrase-du-titulaire").getStatus()).isEqualTo(403);
    assertThat(connexion(email, "Phrase-de-l-intrus").getStatus()).isEqualTo(400);
    assertThat(connexion(email, "Phrase-du-titulaire").getStatus()).isEqualTo(200);

    // Adresse déjà prise : réponse de même forme, mot de passe inchangé, titulaire averti.
    String pris = compte("Phrase-de-depart");
    JsonNode reponse = lire(inscrire(pris, "Phrase-de-l-intrus", "fr"));
    assertThat(reponse.propertyNames()).containsExactlyInAnyOrderElementsOf(attente.propertyNames());
    assertThat(recu().sujet()).isEqualTo("Vous avez déjà un compte QERP");
    assertThat(connexion(pris, "Phrase-de-depart").getStatus()).isEqualTo(200);

    // Compte repris non confirmé mais rattaché à une société : une inscription ne change pas son mot de passe.
    executer("UPDATE qerp_identity.accounts SET email_confirmed_at = NULL WHERE email = '" + pris + "'");
    executer("UPDATE profiles SET tenant_id = '" + A + "' WHERE id = (SELECT user_id FROM qerp_identity.accounts WHERE email = '" + pris + "')");
    String avant = sql("SELECT password_hash FROM qerp_identity.accounts WHERE email = '" + pris + "'");
    inscrire(pris, "Phrase-de-l-intrus", "fr");
    assertThat(sql("SELECT password_hash FROM qerp_identity.accounts WHERE email = '" + pris + "'")).isEqualTo(avant);
  }

  @Test
  @DisplayName("mot de passe oublié sur un compte en attente : l'adresse n'est confirmée qu'avec le nouveau mot de passe")
  void oubliAvantConfirmation() throws Exception {
    String email = "attente-" + System.nanoTime() + "@exemple.test";
    inscrire(email, "Phrase-de-l-intrus", "fr");
    recu();
    oubli(email);
    String session = lire(utiliser("recovery", recu().jeton("recovery"))).get("access_token").asString();
    // Le titulaire a cliqué sans aller plus loin : le mot de passe posé à l'inscription n'ouvre toujours rien.
    assertThat(lire(connexion(email, "Phrase-de-l-intrus")).get("error_code").asString()).isEqualTo("email_not_confirmed");
    assertThat(choisir(session, "Phrase-du-titulaire").getStatus()).isEqualTo(200);
    assertThat(connexion(email, "Phrase-de-l-intrus").getStatus()).isEqualTo(400);
    assertThat(connexion(email, "Phrase-du-titulaire").getStatus()).isEqualTo(200);
  }

  @Test
  @DisplayName("en-têtes de protection sur les réponses de l'API")
  void enTetes() throws Exception {
    MockHttpServletResponse r = mvc.perform(get("/auth/v1/settings").secure(true)).andReturn().getResponse();
    assertThat(r.getHeader("Content-Security-Policy")).isEqualTo("default-src 'none'; frame-ancestors 'none'");
    assertThat(r.getHeader("X-Content-Type-Options")).isEqualTo("nosniff");
    assertThat(r.getHeader("X-Frame-Options")).isEqualTo("DENY");
    assertThat(r.getHeader("Referrer-Policy")).isEqualTo("no-referrer");
    assertThat(r.getHeader("Strict-Transport-Security")).contains("max-age=31536000");
    assertThat(r.getHeader("Cache-Control")).contains("no-store");
  }

  private static final class FauxSmtp {
    final ServerSocket server;
    final BlockingQueue<String> messages = new LinkedBlockingQueue<>();

    FauxSmtp() {
      try {
        server = new ServerSocket(0, 20, InetAddress.getLoopbackAddress());
      } catch (IOException e) {
        throw new IllegalStateException(e);
      }
      Thread worker = new Thread(() -> { while (!server.isClosed()) serve(); }, "faux-smtp-comptes");
      worker.setDaemon(true);
      worker.start();
    }

    private void serve() {
      try (Socket socket = server.accept();
          var in = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
          var out = new PrintWriter(socket.getOutputStream(), true, StandardCharsets.UTF_8)) {
        out.print("220 local.test ESMTP\r\n");
        out.flush();
        StringBuilder body = null;
        for (String line; (line = in.readLine()) != null;) {
          String answer = "250 ok";
          if (body != null) {
            if (!line.equals(".")) { body.append(line).append("\r\n"); continue; }
            messages.add(body.toString());
            body = null;
          } else if (line.equals("DATA")) { body = new StringBuilder(); answer = "354 a vous"; }
          else if (line.equals("QUIT")) answer = "221 au revoir";
          out.print(answer + "\r\n");
          out.flush();
          if (answer.startsWith("221")) return;
        }
      } catch (IOException e) {
        // Client parti : le test vérifie les messages reçus.
      }
    }
  }
}
