package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** V660 — portail fournisseur : lien, code et session ; chacun ne voit que ses pièces ; l'acheteur décide avec ses droits. */
@SpringBootTest
@AutoConfigureMockMvc
class PortailFournisseurIT {
  private static final String DB = "qerp_it_portail_fournisseur";
  private static final String T = "33333333-3333-3333-3333-333333330660";
  private static final String T2 = "33333333-3333-3333-3333-333333332660";
  private static final String U = "cccccccc-0000-0000-0000-000000000660";
  private static final String LECTEUR = "cccccccc-0000-0000-0000-000000001660";
  private static final String AUTRE = "cccccccc-0000-0000-0000-000000002660";
  private static final String F = "00000000-0000-0000-0000-0000000f0660";
  private static final String G = "00000000-0000-0000-0000-0000000f1660";
  private static final String H = "00000000-0000-0000-0000-0000000f2660";
  private static final String PORTAIL = "/api/v1/supplier-portal/";
  private static final byte[] PDF = "%PDF-1.7 facture du fournisseur".getBytes(StandardCharsets.US_ASCII);
  private static final LocalDate JOUR = LocalDate.now();
  private static final ObjectMapper JSON = new ObjectMapper();
  private static final CommandeParCourrielIT.FauxSmtp SMTP = new CommandeParCourrielIT.FauxSmtp();
  private static final Path FICHIERS = dossier();
  @Autowired private MockMvc mvc;

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DB, registry);
    registry.add("qerp.files.dir", FICHIERS::toString);
    registry.add("qerp.smtp.host", () -> "127.0.0.1");
    registry.add("qerp.smtp.port", () -> SMTP.server.getLocalPort());
    registry.add("qerp.smtp.from", () -> "achats@example.test");
    registry.add("qerp.smtp.starttls", () -> false);
  }

  @BeforeAll
  static void seed(@Autowired MockMvc demarre) {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    owner("INSERT INTO tenants(id,name,legal_name) VALUES ('" + T + "','Sahel','Sahel Négoce SARL'),('" + T2 + "','Voisine','Voisine');"
        + "INSERT INTO auth.users(id) VALUES ('" + U + "'),('" + LECTEUR + "'),('" + AUTRE + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + U + "','" + T + "','Awa'),('" + LECTEUR + "','" + T + "','Issa'),('" + AUTRE + "','" + T2 + "','Zoé')"
        + " ON CONFLICT (id) DO UPDATE SET tenant_id=excluded.tenant_id,full_name=excluded.full_name;"
        + "INSERT INTO suppliers(id,tenant_id,name,status,email) VALUES ('" + F + "','" + T + "','Brasserie du Faso','active','ventes@fournisseur.test'),"
        + "('" + G + "','" + T + "','Concurrent','active','offres@concurrent.test'),('" + H + "','" + T2 + "','Brasserie du Faso','active','ventes@fournisseur.test');");
    PostgresFixture.completeCompanyFixture(DB, T, T2);
    PostgresFixture.grantRoles(DB, U, "admin", T, LECTEUR, "project_planner", T, AUTRE, "admin", T2);
  }

  @BeforeEach
  void remise() throws Exception {
    owner("DELETE FROM qerp_module_internal.purchase_portal_accesses; DELETE FROM purchase_portal_submissions; UPDATE suppliers SET email='ventes@fournisseur.test', status='active' WHERE id='" + F + "'");
    regler(Map.of("enabled", true, "portal_url", "https://achats.sahel.test/", "auto_confirm", true, "allow_invoices", true, "allow_quotes", true, "show_payments", true));
  }

  @AfterAll
  static void fermer() throws IOException { SMTP.server.close(); }

  @Test
  @DisplayName("réglages et invitation : fermé par défaut, droits, adresse sûre, société, lien jamais donné à un lecteur")
  void reglagesEtInvitation() throws Exception {
    owner("DELETE FROM purchase_portal_settings");
    as(get("/api/v1/procurement/portal-settings"), LECTEUR).andExpect(status().isOk()).andExpect(jsonPath("$.enabled").value(false)).andExpect(jsonPath("$.mail_configured").value(true));
    as(post(acces(F)), U, Map.of("send", true)).andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.code").value("QG096"));
    as(put("/api/v1/procurement/portal-settings"), U, Map.of("enabled", true)).andExpect(status().isUnprocessableContent());
    as(put("/api/v1/procurement/portal-settings"), U, Map.of("enabled", true, "portal_url", "http://achats.sahel.test")).andExpect(status().isUnprocessableContent());
    as(put("/api/v1/procurement/portal-settings"), LECTEUR, Map.of("enabled", true, "portal_url", "https://a.test")).andExpect(status().isForbidden());
    regler(Map.of("enabled", true, "portal_url", "https://achats.sahel.test/"));

    as(post(acces(F)), LECTEUR, Map.of("send", true)).andExpect(status().isForbidden());
    as(get(acces(F)), LECTEUR).andExpect(status().isForbidden());
    as(post(acces(H)), U, Map.of("send", true)).andExpect(status().isUnprocessableContent());
    int avant = SMTP.messages.size();
    JsonNode a = corps(as(post(acces(F)), U, Map.of("send", true, "language", "fr")));
    assertThat(a.path("state").asString()).isEqualTo("active");
    assertThat(a.path("sent").asBoolean()).isTrue();
    assertThat(a.path("link").asString()).matches("https://achats\\.sahel\\.test/portail#[0-9a-f]{64}");
    assertThat(a.has("mail")).as("le message ne repart pas vers l'écran").isFalse();
    assertThat(SMTP.messages).hasSize(avant + 1);
    assertThat(SMTP.messages.getLast()).contains("To: ventes@fournisseur.test");
    assertThat(corps(as(post(acces(F)), U, Map.of())).path("link").asString()).as("même lien tant qu'il est valable").isEqualTo(a.path("link").asString());

    // Changer l'adresse de la fiche suspend l'accès : le lien envoyé à l'ancienne adresse ne sert plus.
    owner("UPDATE suppliers SET email='nouveau@fournisseur.test' WHERE id='" + F + "'");
    as(get(acces(F)), U).andExpect(jsonPath("$.state").value("email_changed")).andExpect(jsonPath("$.link").isEmpty());
    portail("code", null, Map.of("token", jeton(a))).andExpect(jsonPath("$.state").value("invalid_link"));
    assertThat(corps(as(post(acces(F)), U, Map.of())).path("link").asString()).isNotEqualTo(a.path("link").asString());
    assertThat(texte("SELECT has_function_privilege('authenticated','purchase_portal_call(text,text,jsonb)','EXECUTE')::text||has_function_privilege('authenticated','purchase_portal_code(text)','EXECUTE')"
        + "||has_function_privilege('anon','purchase_portal_open(text,text)','EXECUTE')||has_table_privilege('authenticated','purchase_portal_submissions','INSERT,UPDATE,DELETE')"
        + "||has_table_privilege('authenticated','qerp_module_internal.purchase_portal_accesses','SELECT')||has_table_privilege('qerp_api','qerp_module_internal.purchase_portal_accesses','SELECT')"))
        .isEqualTo("falsefalsefalsefalsefalsefalse");
  }

  @Test
  @DisplayName("textes des courriels et taux de douane (V661) : réglés par la société, droits, lien obligatoire, référence intacte")
  void reglagesSansCodeEnDur() throws Exception {
    JsonNode avant = corps(as(get("/api/v1/procurement/portal-settings"), U));
    assertThat(avant.path("invite_message_fr").asString()).contains("{lien}").contains("coordonnées bancaires");
    as(put("/api/v1/procurement/portal-settings"), U, Map.of("invite_message_fr", "Bonjour, sans lien")).andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.code").value("QG096"));
    as(put("/api/v1/procurement/portal-settings"), LECTEUR, Map.of("invite_subject_fr", "Pirate")).andExpect(status().isForbidden());
    // Un nom qui ressemble à un mot remplacé ne l'est jamais une seconde fois.
    owner("UPDATE suppliers SET name='Brasserie {lien}' WHERE id='" + F + "'");
    regler(Map.of("enabled", true, "portal_url", "https://achats.sahel.test/", "invite_subject_fr", "Bienvenue {fournisseur}", "invite_message_fr", "Cher {fournisseur}, votre acces : {lien}"));
    int n = SMTP.messages.size();
    String lien = corps(as(post(acces(F)), U, Map.of("send", true, "language", "fr"))).path("link").asString();
    owner("UPDATE suppliers SET name='Brasserie du Faso' WHERE id='" + F + "'");
    assertThat(SMTP.messages).hasSize(n + 1);
    assertThat(texte("SELECT qerp_module_internal.portal_mail_fill('Cher {fournisseur} : {lien}','Sahel','Brasserie {lien}',NULL,NULL,'" + lien + "')")).isEqualTo("Cher Brasserie {lien} : " + lien);
    // Vider un texte rend le texte standard ; l'autre société n'est jamais touchée.
    regler(Map.of("invite_subject_fr", "", "invite_message_fr", ""));
    assertThat(corps(as(get("/api/v1/procurement/portal-settings"), U)).path("invite_message_fr").asString()).isEqualTo(avant.path("invite_message_fr").asString());

    Map<String, Object> taux = Map.of("country", "BF", "code", "RS", "label", "Redevance de la société", "rate", 2, "base", "cif", "sort_order", 20);
    as(post("/api/v1/procurement/customs-tariffs"), LECTEUR, taux).andExpect(status().isForbidden());
    JsonNode propre = corps(as(post("/api/v1/procurement/customs-tariffs"), U, taux));
    String id = (propre.isArray() ? propre.get(0) : propre).path("id").asString();
    assertThat(redevance(U)).as("le taux de la société remplace la référence").isEqualTo(2);
    assertThat(redevance(AUTRE)).as("l'autre société garde la référence").isEqualTo(1);
    assertThat(corps(as(get("/api/v1/procurement/customs-tariffs"), AUTRE)).toString()).doesNotContain("Redevance de la société");
    String reference = texte("SELECT id::text FROM customs_tariffs WHERE tenant_id IS NULL AND country='BF' AND code='RS'");
    as(patch("/api/v1/procurement/customs-tariffs/" + reference), U, Map.of("rate", 9)).andExpect(status().isForbidden());
    as(delete("/api/v1/procurement/customs-tariffs/" + id), AUTRE).andExpect(status().isForbidden());
    as(delete("/api/v1/procurement/customs-tariffs/" + id), U).andExpect(status().isOk());
    assertThat(redevance(U)).isEqualTo(1);

    // Paiement à temps : l'alerte ne dépasse jamais le seuil « bon ».
    assertThatThrownBy(() -> owner("INSERT INTO ap_general_settings(tenant_id,on_time_good_pct,on_time_alert_pct) VALUES ('" + T + "',50,80) ON CONFLICT (tenant_id) DO UPDATE SET on_time_good_pct=50,on_time_alert_pct=80")).hasMessageContaining("on_time_ok");
  }

  @Test
  @DisplayName("entrée : code envoyé à la fiche, cinq essais, une demande par minute, session fermée par la révocation")
  void entree() throws Exception {
    JsonNode a = corps(as(post(acces(F)), U, Map.of()));
    String lien = jeton(a);
    portail("code", null, Map.of("token", "0".repeat(64))).andExpect(status().isOk()).andExpect(jsonPath("$.state").value("invalid_link"));
    portail("code", null, Map.of("token", "' OR 1=1")).andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.error").value("invalid_link"));
    portail("code", null, Map.of("token", lien)).andExpect(jsonPath("$.state").value("sent")).andExpect(jsonPath("$.hint").value("v***@fournisseur.test")).andExpect(jsonPath("$.mail").doesNotExist());
    portail("code", null, Map.of("token", lien)).andExpect(jsonPath("$.state").value("wait"));
    String code = code();
    assertThat(texte("SELECT count(*) FROM qerp_module_internal.purchase_portal_codes WHERE code_hash LIKE '%" + code + "%'")).isEqualTo("0");
    String faux = code.equals("111111") ? "222222" : "111111";
    for (int i = 0; i < 5; i++) portail("open", null, Map.of("token", lien, "code", faux)).andExpect(jsonPath("$.state").value("wrong_code"));
    portail("open", null, Map.of("token", lien, "code", code)).andExpect(jsonPath("$.state").value("code_expired"));

    String session = entrer(lien);
    portail("home", session, Map.of()).andExpect(status().isOk()).andExpect(jsonPath("$.company.name").value("Sahel Négoce SARL"));
    portail("open", null, Map.of("token", lien, "code", code())).andExpect(jsonPath("$.state").value("code_expired"));
    portail("home", null, Map.of()).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.error").value("session_expired"));
    portail("whoami", session, Map.of()).andExpect(status().isNotFound());
    // Un jeton QUOREICH dans le même navigateur n'ouvre rien de plus.
    mvc.perform(post(PORTAIL + "home").with(jwt().jwt(j -> j.subject(U))).contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isUnauthorized());

    owner("UPDATE purchase_portal_settings SET enabled=false WHERE tenant_id='" + T + "'");
    portail("home", session, Map.of()).andExpect(status().isUnauthorized());
    owner("UPDATE purchase_portal_settings SET enabled=true WHERE tenant_id='" + T + "'");
    portail("home", session, Map.of()).andExpect(status().isOk());
    as(post(acces(F) + "/revoke"), U, Map.of()).andExpect(jsonPath("$.state").value("revoked")).andExpect(jsonPath("$.link").isEmpty());
    portail("home", session, Map.of()).andExpect(status().isUnauthorized());
    portail("code", null, Map.of("token", lien)).andExpect(jsonPath("$.state").value("invalid_link"));

    // Vingt codes faux sans entrer : le lien ne sert plus, même avec le bon code ; réinviter en crée un autre.
    String second = jeton(corps(as(post(acces(F)), U, Map.of())));
    entrer(second);
    assertThat(texte("SELECT failures FROM qerp_module_internal.purchase_portal_accesses WHERE token='" + second + "'")).isEqualTo("0");
    owner("UPDATE qerp_module_internal.purchase_portal_accesses SET failures=19 WHERE token='" + second + "'; UPDATE qerp_module_internal.purchase_portal_codes SET created_at=created_at-interval '2 minutes'");
    portail("code", null, Map.of("token", second)).andExpect(jsonPath("$.state").value("sent"));
    portail("open", null, Map.of("token", second, "code", "x")).andExpect(jsonPath("$.state").value("wrong_code"));
    portail("open", null, Map.of("token", second, "code", code())).andExpect(jsonPath("$.state").value("invalid_link"));
    as(get(acces(F)), U).andExpect(jsonPath("$.state").value("blocked")).andExpect(jsonPath("$.link").isEmpty());
    String troisieme = jeton(corps(as(post(acces(F)), U, Map.of())));
    assertThat(troisieme).isNotEqualTo(second);

    // Courriel de commande : le lien part à l'adresse de la fiche seulement ; l'historique garde le repère.
    String po = commande(F, "local", JOUR.plusDays(20));
    String message = "SELECT qerp_module_internal.portal_mail_message(jsonb_populate_record(NULL::purchase_order_emails, jsonb_build_object('po_id','" + po + "','tenant_id','" + T
        + "','message',E'Bonjour\n\nVoir :\n[lien personnel du fournisseur]','recipient',%s)))";
    assertThat(texte(message.formatted("(SELECT upper(email) FROM suppliers WHERE id='" + F + "')"))).isEqualTo("Bonjour\n\nVoir :\nhttps://achats.sahel.test/portail#" + troisieme);
    assertThat(texte(message.formatted("'autre@ailleurs.test'"))).isEqualTo("Bonjour");
  }

  @Test
  @DisplayName("commandes : seulement les siennes ; date identique acceptée d'office, autre date décidée par l'acheteur")
  void commandes() throws Exception {
    String mienne = commande(F, "local", JOUR.plusDays(20));
    String concurrent = commande(G, "local", JOUR.plusDays(20));
    String brouillon = texte("INSERT INTO purchase_orders(tenant_id,supplier_id,order_date,status,created_by) VALUES ('" + T + "','" + F + "',CURRENT_DATE,'draft','" + U + "') RETURNING id");
    String s = entrer(jeton(corps(as(post(acces(F)), U, Map.of()))));
    String accueil = portail("home", s, Map.of()).andReturn().getResponse().getContentAsString();
    assertThat(accueil).contains(mienne).doesNotContain(concurrent).doesNotContain(brouillon).doesNotContain("bank");
    portail("order", s, Map.of("po_id", mienne)).andExpect(jsonPath("$.lines[0].remaining").value(60)).andExpect(jsonPath("$.has_pdf").value(false));
    for (String autre : List.of(concurrent, brouillon)) {
      portail("order", s, Map.of("po_id", autre)).andExpect(status().isNotFound());
      portail("confirm", s, Map.of("po_id", autre, "expected_date", JOUR.plusDays(20).toString())).andExpect(status().is4xxClientError());
      portail("document", s, Map.of("poId", autre)).andExpect(status().isNotFound());
    }
    assertThat(texte("SELECT status FROM purchase_orders WHERE id='" + concurrent + "'")).isEqualTo("approved");

    portail("confirm", s, Map.of("po_id", mienne, "expected_date", JOUR.minusDays(3).toString())).andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.error").value("invalid_date"));
    portail("confirm", s, Map.of("po_id", mienne, "expected_date", JOUR.plusDays(20).toString(), "reference", "AR-77")).andExpect(jsonPath("$.status").value("accepted"));
    assertThat(texte("SELECT status||supplier_reference||(acknowledged_by IS NULL) FROM purchase_orders WHERE id='" + mienne + "'")).isEqualTo("orderedAR-77true");

    portail("confirm", s, Map.of("po_id", mienne, "expected_date", JOUR.plusDays(25).toString(), "comment", "Rupture <b>usine</b>")).andExpect(jsonPath("$.status").value("pending"));
    portail("confirm", s, Map.of("po_id", mienne, "expected_date", JOUR.plusDays(30).toString(), "comment", "Rupture usine")).andExpect(jsonPath("$.status").value("pending"));
    assertThat(texte("SELECT count(*) FROM purchase_portal_submissions WHERE po_id='" + mienne + "' AND status='pending'")).as("la dernière réponse remplace la précédente").isEqualTo("1");
    assertThat(texte("SELECT supplier_confirmed_date FROM purchase_orders WHERE id='" + mienne + "'")).as("rien ne change avant la décision").isEqualTo(JOUR.plusDays(20).toString());
    assertThat(texte("SELECT count(*) FROM qerp_module_internal.purchasing_alerts('" + T + "') WHERE alert_type='purchase_portal_confirmation'")).isEqualTo("1");

    String id = enAttente("confirmation");
    as(get("/api/v1/procurement/portal-submissions"), LECTEUR).andExpect(jsonPath("$.length()").value(0));
    decider(id, LECTEUR, true, null).andExpect(status().isForbidden());
    decider(id, AUTRE, true, null).andExpect(status().isUnprocessableContent());
    decider(id, U, false, " ").andExpect(status().isUnprocessableContent());
    decider(id, U, true, null).andExpect(jsonPath("$.status").value("accepted"));
    decider(id, U, true, null).andExpect(status().isUnprocessableContent());
    assertThat(texte("SELECT supplier_confirmed_date FROM purchase_orders WHERE id='" + mienne + "'")).isEqualTo(JOUR.plusDays(30).toString());

    owner("UPDATE purchase_orders SET expected_date=NULL, supplier_confirmed_date=NULL WHERE id='" + mienne + "'");
    portail("confirm", s, Map.of("po_id", mienne, "expected_date", JOUR.plusDays(3).toString())).andExpect(jsonPath("$.status").value("pending"));
    decider(enAttente("confirmation"), U, true, null).andExpect(status().isOk());
    portail("ship", s, Map.of("po_id", mienne)).andExpect(jsonPath("$.error").value("shipment_empty"));
    portail("ship", s, Map.of("po_id", mienne, "carrier", "Sahel Fret", "eta", JOUR.plusDays(28).toString())).andExpect(jsonPath("$.status").value("pending"));
    decider(enAttente("shipment"), U, false, "Camion refusé").andExpect(jsonPath("$.status").value("rejected"));
    portail("home", s, Map.of()).andExpect(jsonPath("$.submissions[0].comment").value("Camion refusé"));
  }

  @Test
  @DisplayName("import : l'expédition annoncée remplit le dossier après accord ; bon de commande archivé vérifié")
  void expeditionEtDocument() throws Exception {
    String po = commande(F, "import", JOUR.plusDays(40));
    if (texte("SELECT count(*) FROM import_file_orders WHERE po_id='" + po + "'").equals("0")) user("SELECT create_import_file_from_po('" + po + "')");
    String s = entrer(jeton(corps(as(post(acces(F)), U, Map.of()))));
    portail("ship", s, Map.of("po_id", po, "carrier", "MAERSK", "bill_of_lading", "maeu123456", "containers", "msku1234565", "departure_date", JOUR.plusDays(5).toString(), "eta", JOUR.plusDays(2).toString()))
        .andExpect(jsonPath("$.error").value("invalid_date"));
    portail("ship", s, Map.of("po_id", po, "carrier", "MAERSK", "bill_of_lading", "maeu123456", "containers", "msku1234565", "departure_date", JOUR.plusDays(5).toString(), "eta", JOUR.plusDays(35).toString()))
        .andExpect(status().isOk());
    decider(enAttente("shipment"), U, true, null).andExpect(status().isOk());
    assertThat(texte("SELECT carrier||'/'||bill_of_lading||'/'||containers||'/'||eta FROM import_files f JOIN import_file_orders o ON o.import_file_id=f.id WHERE o.po_id='" + po + "' AND o.role='goods'"))
        .isEqualTo("MAERSK/MAEU123456/MSKU1234565/" + JOUR.plusDays(35));

    user("SELECT install_purchase_order_templates()");
    user("SELECT request_purchase_order_edition('" + po + "')");
    String edition = texte("SELECT id FROM issued_documents WHERE po_id='" + po + "'");
    Files.write(Files.createDirectories(FICHIERS.resolve(T).resolve("issued")).resolve(edition + ".pdf"), PDF);
    owner("SET session_replication_role=replica; UPDATE issued_documents SET status='ready',started_at=now(),finished_at=now(),renderer='essai',renderer_version='1',storage_path=tenant_id||'/issued/'||id||'.pdf',pdf_sha256='"
        + HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(PDF)) + "' WHERE id='" + edition + "'; SET session_replication_role=origin");
    portail("order", s, Map.of("po_id", po)).andExpect(jsonPath("$.has_pdf").value(true));
    portail("document", s, Map.of("poId", po)).andExpect(status().isOk()).andExpect(content().contentType(MediaType.APPLICATION_PDF)).andExpect(content().bytes(PDF));
    portail("document", null, Map.of("poId", po)).andExpect(status().isUnauthorized());
  }

  @Test
  @DisplayName("demande de prix : offre du fournisseur, jamais celle des autres, plus rien après la date ou l'attribution")
  void offres() throws Exception {
    String rfq = consultation(JOUR.plusDays(3));
    String ligne = texte("SELECT id FROM rfq_lines WHERE rfq_id='" + rfq + "'");
    user("SELECT record_rfq_quote('" + rfq + "','" + G + "','[{\"line_id\":\"" + ligne + "\",\"unit_price\":4321}]')");
    int avant = SMTP.messages.size();
    JsonNode a = corps(as(post(acces(F)), U, Map.of("rfqId", rfq, "send", true, "language", "en")));
    assertThat(SMTP.messages).hasSize(avant + 1);
    assertThat(jakarta.mail.internet.MimeUtility.decodeText(jakarta.mail.internet.MimeUtility.unfold(SMTP.messages.getLast().replaceAll("(?s).*?\\nSubject: (.*?)\\n(?! ).*", "$1"))))
        .startsWith("Request for quotation DP-").endsWith("Sahel Négoce SARL");
    String s = entrer(jeton(a));
    String detail = portail("rfq", s, Map.of("rfq_id", rfq)).andExpect(jsonPath("$.open").value(true)).andReturn().getResponse().getContentAsString();
    assertThat(detail + portail("home", s, Map.of()).andReturn().getResponse().getContentAsString()).doesNotContain("4321").doesNotContain("Concurrent");

    for (Object prix : new Object[] {"", "0", "-5", "1e9", "NaN"})
      portail("quote", s, Map.of("rfq_id", rfq, "quotes", List.of(Map.of("line_id", ligne, "unit_price", prix)))).andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.error").value("invalid_quote"));
    portail("quote", s, Map.of("rfq_id", rfq, "quotes", List.of())).andExpect(jsonPath("$.error").value("invalid_quote"));
    portail("quote", s, Map.of("rfq_id", rfq, "currency", "ZZZ", "quotes", List.of(Map.of("line_id", ligne, "unit_price", "1")))).andExpect(jsonPath("$.error").value("currency_unknown"));
    portail("quote", s, Map.of("rfq_id", rfq, "quotes", List.of(Map.of("line_id", F, "unit_price", "1")))).andExpect(status().isUnprocessableContent());
    portail("quote", s, Map.of("rfq_id", rfq, "currency", "EUR", "payment_terms", "30", "reference", "OFF-9", "quotes", List.of(Map.of("line_id", ligne, "unit_price", "6.5", "lead_time_days", "12"))))
        .andExpect(jsonPath("$.status").value("accepted"));
    assertThat(texte("SELECT q.unit_price::float||q.currency||rs.from_portal||(rs.recorded_by IS NULL)||rs.status FROM rfq_quotes q JOIN rfq_suppliers rs USING (rfq_id,supplier_id) WHERE q.rfq_id='" + rfq + "' AND q.supplier_id='" + F + "'"))
        .isEqualTo("6.5EURtruetrueresponded");
    // Une note tapée par l'acheteur est interne ; celle du fournisseur lui revient.
    owner("UPDATE rfq_quotes SET notes='a negocier' WHERE rfq_id='" + rfq + "' AND supplier_id='" + F + "'");
    portail("rfq", s, Map.of("rfq_id", rfq)).andExpect(jsonPath("$.lines[0].notes").value("a negocier"));
    owner("UPDATE rfq_suppliers SET from_portal=false WHERE rfq_id='" + rfq + "' AND supplier_id='" + F + "'");
    portail("rfq", s, Map.of("rfq_id", rfq)).andExpect(jsonPath("$.lines[0].notes").isEmpty());
    portail("quote", s, Map.of("rfq_id", rfq, "decline", true, "quotes", List.of())).andExpect(status().isOk());
    assertThat(texte("SELECT status FROM rfq_suppliers WHERE rfq_id='" + rfq + "' AND supplier_id='" + F + "'")).isEqualTo("declined");
    assertThat(texte("SELECT count(*) FROM rfq_quotes WHERE rfq_id='" + rfq + "' AND supplier_id='" + G + "'")).isEqualTo("1");

    owner("UPDATE rfqs SET response_due=CURRENT_DATE-1 WHERE id='" + rfq + "'");
    portail("quote", s, Map.of("rfq_id", rfq, "quotes", List.of(Map.of("line_id", ligne, "unit_price", "1")))).andExpect(jsonPath("$.error").value("rfq_closed"));
    owner("DELETE FROM rfq_suppliers WHERE rfq_id='" + rfq + "' AND supplier_id='" + F + "'");
    portail("rfq", s, Map.of("rfq_id", rfq)).andExpect(status().isNotFound());
    // La saisie par l'acheteur reste identique.
    user("SELECT record_rfq_quote('" + rfq + "','" + G + "','[{\"line_id\":\"" + ligne + "\",\"unit_price\":4000}]')");
    assertThat(texte("SELECT (recorded_by='" + U + "')||''||from_portal FROM rfq_suppliers WHERE rfq_id='" + rfq + "' AND supplier_id='" + G + "'")).isEqualTo("truefalse");
  }

  @Test
  @DisplayName("facture déposée : contenu vérifié, doublon refusé, brouillon créé par le comptable avec son fichier")
  void factures() throws Exception {
    String po = commande(F, "local", JOUR.plusDays(20));
    String s = entrer(jeton(corps(as(post(acces(F)), U, Map.of()))));
    Map<String, Object> f = new HashMap<>(Map.of("po_id", po, "invoice_number", "FA-2026/9", "invoice_date", JOUR.toString(), "subtotal", "30000", "tax_amount", "5400"));
    facture(s, f, "facture.pdf", "<script>alert(1)</script>".getBytes(StandardCharsets.UTF_8)).andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.error").value("invalid_file"));
    facture(null, f, "facture.pdf", PDF).andExpect(status().isUnauthorized());
    facture(s, with(f, "subtotal", "-1"), "facture.pdf", PDF).andExpect(jsonPath("$.error").value("invalid_amount"));
    facture(s, with(f, "invoice_date", JOUR.plusDays(3).toString()), "facture.pdf", PDF).andExpect(jsonPath("$.error").value("invalid_date"));
    // Fournisseur en avance sur l'UTC : sa date du jour passe, le refus ne porte plus que sur le montant.
    String demain = texte("SELECT (CURRENT_DATE + 1)::text");
    facture(s, with(with(f, "invoice_date", demain), "subtotal", "-1"), "facture.pdf", PDF).andExpect(jsonPath("$.error").value("invalid_amount"));
    // Une lettre encodée dans l'adresse ne contourne pas la vérification de session avant lecture du fichier.
    mvc.perform(post(java.net.URI.create(PORTAIL + "invoic%65")).contentType("multipart/form-data; boundary=x").content(new byte[10])).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.error").value("session_expired"));
    // Panne de la base : 503, la session du fournisseur reste valable.
    owner("ALTER FUNCTION purchase_portal_call(text,text,jsonb) RENAME TO purchase_portal_call_absente");
    try {
      facture(s, f, "facture.pdf", PDF).andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.error").value("unavailable"));
    } finally {
      owner("ALTER FUNCTION purchase_portal_call_absente(text,text,jsonb) RENAME TO purchase_portal_call");
    }
    portail("home", s, Map.of()).andExpect(status().isOk());
    facture(s, with(f, "po_id", commande(G, "local", JOUR.plusDays(9))), "facture.pdf", PDF).andExpect(status().isNotFound());
    assertThat(depots()).as("aucun fichier laissé par un refus").isZero();
    // Le chemin envoyé par le navigateur est ignoré : seul celui du serveur compte.
    facture(s, with(f, "storage_path", T + "/purchase_portal/" + F + "/autre.pdf"), "../../é facture\".pdf", PDF).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("pending"));
    assertThat(depots()).isEqualTo(1);
    facture(s, f, "facture.pdf", PDF).andExpect(jsonPath("$.error").value("invoice_duplicate"));
    assertThat(texte("SELECT count(*) FROM ap_invoices WHERE tenant_id='" + T + "'")).as("rien en comptabilité avant l'accord").isEqualTo("0");

    String id = enAttente("invoice");
    String fichier = "/api/v1/procurement/portal-submissions/" + id + "/file";
    as(get(fichier), U).andExpect(status().isOk()).andExpect(content().bytes(PDF));
    as(get(fichier), LECTEUR).andExpect(status().isNotFound());
    as(get(fichier), AUTRE).andExpect(status().isNotFound());
    decider(id, LECTEUR, true, null).andExpect(status().isForbidden());
    String facture = corps(decider(id, U, true, null)).path("ap_invoice_id").asString();
    assertThat(texte("SELECT approval_status||'/'||total::int||'/'||control_total::int||'/'||invoice_number||'/'||(po_id='" + po + "') FROM ap_invoices WHERE id='" + facture + "'")).isEqualTo("draft/35400/35400/FA-2026/9/true");
    String piece = texte("SELECT id FROM document_attachments WHERE doc_type='ap_invoice' AND doc_id='" + facture + "'");
    as(get("/api/v1/attachments/" + piece + "/file"), U).andExpect(status().isOk()).andExpect(content().bytes(PDF));
    facture(s, f, "facture.pdf", PDF).andExpect(jsonPath("$.error").value("invoice_duplicate"));
    portail("home", s, Map.of()).andExpect(jsonPath("$.invoices[0].status").value("received")).andExpect(jsonPath("$.invoices[0].due").isEmpty());
    owner("INSERT INTO ap_invoices(tenant_id,invoice_number,supplier_id,invoice_date,subtotal,tax_amount,total,created_by) VALUES ('" + T + "','BROUILLON-INTERNE','" + F + "',CURRENT_DATE,10,0,10,'" + U + "')");
    portail("home", s, Map.of()).andExpect(jsonPath("$.invoices.length()").value(1));
    // Taille annoncée trop grande : refus sans lire le fichier.
    mvc.perform(post(PORTAIL + "invoice").header("X-Portal-Session", s).contentType("multipart/form-data; boundary=x").content(new byte[30 * 1024 * 1024])).andExpect(jsonPath("$.error").value("file_too_large"));

    regler(Map.of("allow_invoices", false, "show_payments", false));
    facture(s, with(f, "invoice_number", "FA-10"), "facture.pdf", PDF).andExpect(jsonPath("$.error").value("feature_closed"));
    portail("home", s, Map.of()).andExpect(jsonPath("$.invoices").isEmpty());
    assertThatThrownBy(() -> user("SELECT purchase_portal_call('" + s + "','home','{}')")).hasMessageContaining("permission denied");
  }

  // ─── Outils ───

  private static Map<String, Object> with(Map<String, Object> f, String cle, Object valeur) { var m = new HashMap<>(f); m.put(cle, valeur); return m; }
  private static long depots() throws IOException {
    Path racine = FICHIERS.resolve(T).resolve("purchase_portal");
    if (!Files.exists(racine)) return 0;
    try (var fichiers = Files.walk(racine)) { return fichiers.filter(Files::isRegularFile).count(); }
  }
  private static String commande(String fournisseur, String nature, LocalDate date) {
    String id = texte("INSERT INTO purchase_orders(tenant_id,supplier_id,order_date,expected_date,supply_type,status,created_by) VALUES ('" + T + "','" + fournisseur + "',CURRENT_DATE,'" + date + "','" + nature + "','draft','" + U + "') RETURNING id");
    owner("INSERT INTO po_lines(po_id,description,quantity,unit_cost) VALUES ('" + id + "','Eau',60,500); UPDATE purchase_orders SET status='approved' WHERE id='" + id + "'");
    return id;
  }
  private static String consultation(LocalDate limite) {
    String titre = "Consultation " + System.nanoTime();
    user("SELECT create_rfq('" + titre + "',NULL,'[{\"description\":\"Eau\",\"quantity\":10}]','{" + F + "," + G + "}','" + limite + "',NULL)");
    String id = texte("SELECT id FROM rfqs WHERE title='" + titre + "'");
    user("SELECT rfq_send('" + id + "')");
    return id;
  }
  private void regler(Map<String, Object> r) throws Exception { as(put("/api/v1/procurement/portal-settings"), U, r).andExpect(status().isOk()); }
  private double redevance(String qui) throws Exception {
    for (JsonNode l : corps(as(get("/api/v1/procurement/customs-estimate").param("country", "BF").param("category", "20").param("cif", "1000000"), qui))) if ("RS".equals(l.path("code").asString())) return l.path("rate").asDouble();
    return -1;
  }
  private static String acces(String fournisseur) { return "/api/v1/procurement/suppliers/" + fournisseur + "/portal"; }
  private static String jeton(JsonNode acces) { return acces.path("link").asString().replaceAll(".*#", ""); }
  private String entrer(String lien) throws Exception {
    owner("UPDATE qerp_module_internal.purchase_portal_codes SET created_at=created_at-interval '2 minutes'");
    portail("code", null, Map.of("token", lien)).andExpect(jsonPath("$.state").value("sent"));
    return corps(portail("open", null, Map.of("token", lien, "code", code())).andExpect(jsonPath("$.state").value("open"))).path("session").asString();
  }
  private static String code() {
    for (String m : SMTP.messages.reversed()) {
      var trouve = Pattern.compile("(?m)^Subject: (?:Votre code de connexion|Your sign-in code) : ?(\\d{6})|^Subject: Your sign-in code: (\\d{6})").matcher(m);
      if (trouve.find()) return trouve.group(1) != null ? trouve.group(1) : trouve.group(2);
    }
    throw new AssertionError("aucun code reçu");
  }
  private static String enAttente(String nature) { return texte("SELECT id FROM purchase_portal_submissions WHERE kind='" + nature + "' AND status='pending'"); }
  private ResultActions decider(String id, String qui, boolean oui, String motif) throws Exception {
    var b = new HashMap<String, Object>(); b.put("accept", oui); b.put("comment", motif);
    return as(post("/api/v1/procurement/portal-submissions/" + id + "/decide"), qui, b);
  }
  private ResultActions portail(String action, String session, Map<String, Object> corps) throws Exception {
    var r = post(PORTAIL + action).contentType(MediaType.APPLICATION_JSON).content(JSON.writeValueAsString(corps));
    return mvc.perform(session == null ? r : r.header("X-Portal-Session", session));
  }
  private ResultActions facture(String session, Map<String, Object> champs, String nom, byte[] octets) throws Exception {
    var r = multipart(PORTAIL + "invoice").file(new MockMultipartFile("file", nom, "application/pdf", octets)).param("data", JSON.writeValueAsString(champs));
    return mvc.perform(session == null ? r : r.header("X-Portal-Session", session));
  }
  private ResultActions as(MockHttpServletRequestBuilder r, String qui) throws Exception { return mvc.perform(r.with(jwt().jwt(j -> j.subject(qui)))); }
  private ResultActions as(MockHttpServletRequestBuilder r, String qui, Map<String, Object> corps) throws Exception {
    return as(r.contentType(MediaType.APPLICATION_JSON).content(JSON.writeValueAsString(corps)), qui);
  }
  private static JsonNode corps(ResultActions r) throws Exception { return JSON.readTree(r.andExpect(status().isOk()).andReturn().getResponse().getContentAsString()); }
  private static Path dossier() {
    try { return Files.createTempDirectory("qerp-portail"); } catch (IOException e) { throw new java.io.UncheckedIOException(e); }
  }
  private static void owner(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static void user(String sql) { owner("BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims','{\"sub\":\"" + U + "\",\"role\":\"authenticated\"}',true); " + sql + "; COMMIT"); }
  private static String texte(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
}
