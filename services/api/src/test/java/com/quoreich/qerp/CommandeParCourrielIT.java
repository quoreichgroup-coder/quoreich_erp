package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.ObjectMapper;

/** V652 — commande relue puis envoyée : coupée par défaut, PDF archivé joint, réponse à la société, jamais deux fois sans confirmation. */
@SpringBootTest
@AutoConfigureMockMvc
class CommandeParCourrielIT {
  private static final String DB = "qerp_it_commande_courriel";
  private static final String T = "33333333-3333-3333-3333-333333330652";
  private static final String ACHETEUR = "cccccccc-0000-0000-0000-000000000652";
  private static final String LECTEUR = "cccccccc-0000-0000-0000-000000001652";
  private static final String AUTRE = "cccccccc-0000-0000-0000-000000002652";
  private static final String F = "00000000-0000-0000-0000-0000000f0652";
  private static final String PO = "00000000-0000-0000-0000-0000000b0652";
  private static final byte[] PDF = "%PDF-1.7 bon de commande".getBytes(StandardCharsets.US_ASCII);
  private static final ObjectMapper JSON = new ObjectMapper();
  private static final FauxSmtp SMTP = new FauxSmtp();
  private static final Path fichiers = dossier();
  @Autowired private MockMvc mvc;

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DB, registry);
    registry.add("qerp.files.dir", () -> fichiers.toString());
    registry.add("qerp.smtp.host", () -> "127.0.0.1");
    registry.add("qerp.smtp.port", () -> SMTP.server.getLocalPort());
    registry.add("qerp.smtp.from", () -> "commandes@example.test");
    registry.add("qerp.smtp.starttls", () -> false);
  }

  private static void seed() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    owner("INSERT INTO tenants(id,name,legal_name) VALUES ('" + T + "','Sahel','Sahel Négoce SARL'),('" + T.replace("0652", "2652") + "','Voisine','Voisine');"
        + "INSERT INTO auth.users(id) VALUES ('" + ACHETEUR + "'),('" + LECTEUR + "'),('" + AUTRE + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + ACHETEUR + "','" + T + "','Awa'),('" + LECTEUR + "','" + T + "','Issa'),('" + AUTRE + "','" + T.replace("0652", "2652") + "','Zoé')"
        + " ON CONFLICT (id) DO UPDATE SET tenant_id=excluded.tenant_id,full_name=excluded.full_name;"
        + "INSERT INTO suppliers(id,tenant_id,name,status,email) VALUES ('" + F + "','" + T + "','Brasserie du Faso','active','ventes@fournisseur.test');");
    PostgresFixture.completeCompanyFixture(DB, T);
    PostgresFixture.completeCompanyFixture(DB, T.replace("0652", "2652"));
    PostgresFixture.grantRoles(DB, ACHETEUR, "admin", T);
    PostgresFixture.grantRoles(DB, LECTEUR, "viewer", T);
    PostgresFixture.grantRoles(DB, AUTRE, "admin", T.replace("0652", "2652"));
    owner("INSERT INTO purchase_orders(id,tenant_id,supplier_id,order_date,status,created_by) VALUES ('" + PO + "','" + T + "','" + F + "','2026-12-15','draft','" + ACHETEUR + "');"
        + "INSERT INTO po_lines(po_id,description,quantity,unit_cost) VALUES ('" + PO + "','Eau',60,500);"
        + "UPDATE purchase_orders SET status='approved' WHERE id='" + PO + "'");
  }

  @AfterAll
  static void fermer() throws IOException { SMTP.server.close(); }

  @Test
  @DisplayName("du réglage à l'envoi : droits, société, pièce jointe exacte, doublon refusé, refus et coupure distingués")
  void parcours() throws Exception {
    seed();
    // Coupé par défaut, sans adresse de réponse : l'activation la demande.
    ok(as(get("/api/v1/procurement/email-settings"), ACHETEUR)).andExpect(jsonPath("$.enabled").value(false)).andExpect(jsonPath("$.configured").value(true));
    as(put("/api/v1/procurement/email-settings"), ACHETEUR, Map.of("enabled", true)).andExpect(status().isUnprocessableContent());
    as(put("/api/v1/procurement/email-settings"), LECTEUR, Map.of("enabled", true, "reply_to", "a@b.test")).andExpect(status().isForbidden());

    String edition = edition();
    as(post(url()), ACHETEUR, envoi(edition, false)).andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.code").value("QG094"));
    ok(as(put("/api/v1/procurement/email-settings"), ACHETEUR, Map.of("enabled", true, "reply_to", "achats@sahel.test", "copy_to", "archives@sahel.test", "subject_en", "")))
        .andExpect(jsonPath("$.subject_en").value("Purchase order {commande} - {societe}"));

    String numero = text("SELECT po_number FROM purchase_orders WHERE id='" + PO + "'");
    ok(as(get(url()), ACHETEUR)).andExpect(jsonPath("$.recipient").value("ventes@fournisseur.test")).andExpect(jsonPath("$.reply_to").value("achats@sahel.test"))
        .andExpect(jsonPath("$.texts.subject_fr").value("Bon de commande " + numero + " - Sahel Négoce SARL")).andExpect(jsonPath("$.edition.status").value("ready"))
        .andExpect(jsonPath("$.edition.outdated").value(false)).andExpect(jsonPath("$.history.length()").value(0));
    as(get(url()), LECTEUR).andExpect(status().isForbidden());
    as(post(url()), LECTEUR, envoi(edition, false)).andExpect(status().isForbidden());
    as(get(url()), AUTRE).andExpect(status().isUnprocessableContent());
    as(post(url()), AUTRE, envoi(edition, false)).andExpect(status().isUnprocessableContent());
    var pieges = new java.util.HashMap<>(envoi(edition, false)); pieges.put("subject", "Commande\r\nBcc: x@y.test");
    as(post(url()), ACHETEUR, pieges).andExpect(status().isUnprocessableContent());
    pieges.put("subject", "Commande"); pieges.put("recipient", "a@b.test,c@d.test");
    as(post(url()), ACHETEUR, pieges).andExpect(status().isUnprocessableContent());
    assertThat(SMTP.messages).isEmpty();

    ok(as(post(url()), ACHETEUR, envoi(edition, false))).andExpect(jsonPath("$.status").value("sent"));
    assertThat(SMTP.messages).hasSize(1);
    String message = SMTP.messages.getFirst();
    assertThat(message).contains("To: ventes@fournisseur.test", "Cc: archives@sahel.test", "Reply-To: achats@sahel.test", "<commandes@example.test>", "application/pdf");
    assertThat(message.replace("\n", "")).as("octets archivés, inchangés").contains(Base64.getEncoder().encodeToString(PDF));
    assertThat(SMTP.recipients).containsExactly("ventes@fournisseur.test", "archives@sahel.test");
    assertThat(text("SELECT status FROM purchase_orders WHERE id='" + PO + "'")).as("envoyer n'est pas accuser réception").isEqualTo("approved");

    as(post(url()), ACHETEUR, envoi(edition, false)).andExpect(status().isUnprocessableContent());
    ok(as(post(url()), ACHETEUR, envoi(edition, true))).andExpect(jsonPath("$.status").value("sent"));

    SMTP.mode = "refus";
    ok(as(post(url()), ACHETEUR, envoi(edition, true))).andExpect(jsonPath("$.status").value("failed"));
    SMTP.mode = "trop gros";
    ok(as(post(url()), ACHETEUR, envoi(edition, true))).andExpect(jsonPath("$.status").value("failed"));
    SMTP.mode = "coupure";
    ok(as(post(url()), ACHETEUR, envoi(edition, true))).andExpect(jsonPath("$.status").value("uncertain"));
    SMTP.mode = "";
    Files.write(fichiers.resolve(T).resolve("issued").resolve(edition + ".pdf"), "%PDF-altéré".getBytes(StandardCharsets.UTF_8));
    ok(as(post(url()), ACHETEUR, envoi(edition, true))).andExpect(jsonPath("$.status").value("failed")).andExpect(jsonPath("$.error").value("Document archivé indisponible"));
    assertThat(SMTP.messages).as("un fichier modifié ne part pas").hasSize(2);

    owner("UPDATE purchase_orders SET expected_date='2027-02-01' WHERE id='" + PO + "'");
    ok(as(get(url()), ACHETEUR)).andExpect(jsonPath("$.edition.outdated").value(true)).andExpect(jsonPath("$.history.length()").value(6)).andExpect(jsonPath("$.history[0].sender").value("Awa"));
    assertThat(text("SELECT has_table_privilege('authenticated','purchase_order_emails','INSERT,UPDATE,DELETE')::text || has_function_privilege('authenticated','purchase_order_email_finish(uuid,text,text)','EXECUTE')::text"))
        .as("personne ne déclare un envoi à la main").isEqualTo("falsefalse");
  }

  private static Path dossier() {
    try {
      return Files.createTempDirectory("qerp-courriel");
    } catch (IOException e) {
      throw new java.io.UncheckedIOException(e);
    }
  }

  private static String url() { return "/api/v1/procurement/purchase-orders/" + PO + "/email"; }

  private static Map<String, Object> envoi(String edition, boolean again) {
    return Map.of("editionId", edition, "recipient", "ventes@fournisseur.test", "copyTo", "archives@sahel.test", "subject", "Bon de commande", "message", "Bonjour,\nÀ bientôt", "again", again);
  }

  /** Édition prête, avec son fichier : le moteur PDF a ses propres essais. */
  private String edition() throws Exception {
    user("SELECT install_purchase_order_templates()");
    user("SELECT request_purchase_order_edition('" + PO + "')");
    String id = text("SELECT id FROM issued_documents WHERE po_id='" + PO + "'");
    Path dossier = Files.createDirectories(fichiers.resolve(T).resolve("issued"));
    Files.write(dossier.resolve(id + ".pdf"), PDF);
    owner("SET session_replication_role=replica; UPDATE issued_documents SET status='ready',started_at=now(),finished_at=now(),renderer='essai',renderer_version='1',storage_path=tenant_id||'/issued/'||id||'.pdf',pdf_sha256='"
        + HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(PDF)) + "' WHERE id='" + id + "'; SET session_replication_role=origin");
    return id;
  }

  private ResultActions as(MockHttpServletRequestBuilder request, String user) throws Exception { return mvc.perform(request.with(jwt().jwt(j -> j.subject(user)))); }
  private ResultActions as(MockHttpServletRequestBuilder request, String user, Map<String, Object> body) throws Exception {
    return as(request.contentType(MediaType.APPLICATION_JSON).content(JSON.writeValueAsString(body)), user);
  }
  private static ResultActions ok(ResultActions result) throws Exception { return result.andExpect(status().isOk()); }
  private static void owner(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static void user(String sql) {
    owner("BEGIN; SELECT set_config('request.jwt.claims','{\"sub\":\"" + ACHETEUR + "\",\"role\":\"authenticated\"}',true); " + sql + "; COMMIT");
  }
  private static String text(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }

  /** Serveur SMTP local : aucun vrai courriel. `mode` : refus du destinataire, message trop gros, ou coupure après le contenu. */
  private static final class FauxSmtp {
    final ServerSocket server;
    final List<String> messages = new CopyOnWriteArrayList<>();
    final List<String> recipients = new CopyOnWriteArrayList<>();
    volatile String mode = "";

    FauxSmtp() {
      try {
        server = new ServerSocket(0, 5, InetAddress.getLoopbackAddress());
      } catch (IOException e) {
        throw new IllegalStateException(e);
      }
      Thread worker = new Thread(() -> { while (!server.isClosed()) serve(); }, "faux-smtp-commandes");
      worker.setDaemon(true);
      worker.start();
    }

    private void serve() {
      try (Socket socket = server.accept();
          var in = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
          var out = new PrintWriter(socket.getOutputStream(), true, StandardCharsets.UTF_8)) {
        out.print("220 local.test ESMTP\r\n"); out.flush();
        StringBuilder body = null;
        for (String line; (line = in.readLine()) != null;) {
          String answer = "250 ok";
          if (body != null) {
            if (!line.equals(".")) { body.append(line).append('\n'); continue; }
            if (mode.equals("coupure")) return;
            if (mode.equals("trop gros")) answer = "552 message trop gros";
            else messages.add(body.toString());
            body = null;
          } else if (line.startsWith("RCPT TO:")) {
            if (mode.equals("refus")) answer = "550 inconnu";
            else if (messages.isEmpty()) recipients.add(line.replaceAll(".*<(.*)>.*", "$1"));
          } else if (line.equals("DATA")) { body = new StringBuilder(); answer = "354 a vous"; }
          else if (line.equals("QUIT")) answer = "221 au revoir";
          out.print(answer + "\r\n"); out.flush();
          if (answer.startsWith("221")) return;
        }
      } catch (IOException e) {
        // Fin de l'essai ou client parti : le test vérifie les messages reçus.
      }
    }
  }
}
