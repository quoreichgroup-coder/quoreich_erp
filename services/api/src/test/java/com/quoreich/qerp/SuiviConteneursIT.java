package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.quoreich.qerp.modules.procurement.ShipmentTracker;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/**
 * V656 — suivi automatique des conteneurs, contre une fausse source HTTP : inscription ShipsGo unique (un crédit), lecture DCSA avec jeton et
 * pages, estimation remplacée, transbordement qui ne termine pas le voyage, clé refusée, crédit épuisé, arrêt, isolement des sociétés, clés
 * jamais lisibles.
 */
@SpringBootTest
@AutoConfigureMockMvc
class SuiviConteneursIT {

  private static final String DATABASE = "qerp_it_suivi_conteneurs";
  private static final String T = "33333333-3333-3333-3333-333333333656";
  private static final String U = "cccccccc-0000-0000-0000-000000000656";
  private static final String LECTEUR = "cccccccc-0000-0000-0000-000000001656";
  private static final String T2 = "33333333-3333-3333-3333-333333334656";
  private static final String U2 = "cccccccc-0000-0000-0000-000000002656";
  private static final String F = "00000000-0000-0000-0000-0000000f0656";

  private record Reply(int status, String body, String next) {}

  private static final Map<String, Reply> REPLIES = new ConcurrentHashMap<>();
  private static final List<String> CALLS = new CopyOnWriteArrayList<>();
  private static final HttpServer SOURCE = start();

  private static HttpServer start() {
    try {
      HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
      s.createContext("/", x -> {
        String key = x.getRequestMethod() + " " + x.getRequestURI();
        CALLS.add(key + " " + x.getRequestHeaders().getFirst("X-Shipsgo-User-Token") + " " + x.getRequestHeaders().getFirst("Consumer-Key") + " "
            + x.getRequestHeaders().getFirst("Authorization") + " " + new String(x.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
        Reply r = REPLIES.getOrDefault(key, new Reply(404, "{}", null));
        x.getResponseHeaders().add("Content-Type", "application/json");
        if (r.next() != null) x.getResponseHeaders().add("Next-Page", r.next());
        byte[] b = r.body().getBytes(StandardCharsets.UTF_8);
        x.sendResponseHeaders(r.status(), b.length);
        x.getResponseBody().write(b);
        x.close();
      });
      s.start();
      return s;
    } catch (IOException e) {
      throw new IllegalStateException(e);
    }
  }

  @AfterAll
  static void arreter() {
    SOURCE.stop(0);
  }

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
    registry.add("qerp.purchasing.tracking-relay-url", () -> "http://127.0.0.1:" + SOURCE.getAddress().getPort());
  }

  @Autowired ShipmentTracker tracker;
  @Autowired MockMvc mvc;

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }

  private static String texte(String sql) {
    return PostgresFixture.textAsAdmin(DATABASE, sql);
  }

  private static String as(String user, String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement claims = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + user + "\",\"role\":\"authenticated\"}");
        claims.execute();
      }
      try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
        String r = rs.next() ? rs.getString(1) : null;
        c.commit();
        return r;
      } catch (SQLException e) {
        c.rollback();
        throw e;
      }
    }
  }

  @BeforeEach
  void societe() {
    REPLIES.clear();
    CALLS.clear();
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    owner("INSERT INTO tenants (id, name) VALUES ('" + T + "', 'Importateur V656'), ('" + T2 + "', 'Voisin V656') ON CONFLICT DO NOTHING;"
        + "INSERT INTO auth.users (id) VALUES ('" + U + "'), ('" + U2 + "'), ('" + LECTEUR + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + U + "', '" + T + "', 'Acheteur V656'), ('" + U2 + "', '" + T2 + "', 'Voisin'), ('" + LECTEUR + "', '" + T
        + "', 'Lecteur') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + F + "', '" + T + "', 'Usine V656') ON CONFLICT (id) DO NOTHING;"
        + "DELETE FROM shipment_trackings; DELETE FROM shipment_tracking_sources; UPDATE import_settings SET tracking_auto_start = false WHERE tenant_id = '" + T + "'");
    PostgresFixture.completeCompanyFixture(DATABASE, T);
    PostgresFixture.completeCompanyFixture(DATABASE, T2);
    PostgresFixture.grantRoles(DATABASE, U, "admin", T);
    PostgresFixture.grantRoles(DATABASE, U2, "admin", T2);
    PostgresFixture.grantRoles(DATABASE, LECTEUR, "viewer", T);
  }

  private static String dossier(String bl, String containers, String carrier) throws SQLException {
    return as(U, "INSERT INTO import_files (tenant_id, supplier_id, bill_of_lading, containers, carrier) VALUES ('" + T + "', '" + F + "', " + q(bl) + ", " + q(containers) + ", " + q(carrier)
        + ") RETURNING id::text");
  }

  private static String q(String s) {
    return s == null ? "NULL" : "'" + s + "'";
  }

  private static void echeance() {
    owner("UPDATE shipment_trackings SET next_check_at = now() WHERE next_check_at IS NOT NULL");
  }

  private static String etapes(String file) {
    return texte("SELECT coalesce(string_agg(event_code || ':' || event_class || ':' || to_char(event_at AT TIME ZONE 'UTC', 'MM-DD') || ':' || coalesce(location, '-'), ' ' ORDER BY event_at, event_code), '')"
        + " FROM shipment_events WHERE import_file_id = '" + file + "'");
  }

  private static String suivi(String file) {
    return texte("SELECT string_agg(status || ':' || reference, ' ' ORDER BY reference) FROM shipment_trackings WHERE import_file_id = '" + file + "'");
  }

  private static String mouvement(String event, String status, String port, String at) {
    return "{\"event\":\"" + event + "\",\"status\":\"" + status + "\",\"location\":{\"code\":\"" + port + "\"},\"vessel\":{\"name\":\"CMA CGM TEMA\"},\"voyage\":\"01W\",\"timestamp\":\"" + at + "T08:00:00+00:00\"}";
  }

  private static String shipsgo(String... mouvements) {
    return "{\"message\":\"SUCCESS\",\"shipment\":{\"id\":77,\"status\":\"SAILING\",\"route\":{\"port_of_discharge\":{\"location\":{\"code\":\"CIABJ\"}}},"
        + "\"containers\":[{\"number\":\"CMAU1234567\",\"movements\":[" + String.join(",", mouvements) + "]}]}}";
  }

  @Test
  @DisplayName("ShipsGo : un seul crédit, estimation remplacée, transbordement distinct de l'arrivée, fin du suivi à la sortie")
  void prestataire() throws SQLException {
    as(U, "SELECT shipment_tracking_source_save('shipsgo', true, 'cle-shipsgo')");
    String file = dossier("CMDU 556677", "CMAU1234567", "CMA CGM");
    assertThat(as(U, "SELECT shipment_tracking_start('" + file + "')")).isEqualTo("1");
    REPLIES.put("POST /v2/ocean/shipments", new Reply(200, "{\"shipment\":{\"id\":77}}", null));
    REPLIES.put("GET /v2/ocean/shipments/77", new Reply(200, shipsgo(mouvement("EMSH", "ACT", "CNNGB", "2031-05-01"), mouvement("DEPA", "ACT", "CNNGB", "2031-05-10"),
        mouvement("ARRV", "ACT", "MAPTM", "2031-06-10"), mouvement("ARRV", "EST", "CIABJ", "2031-06-25")), null));
    assertThat(tracker.run(null)).isEqualTo(3);
    assertThat(etapes(file)).isEqualTo("DEPARTED:actual:05-10:CNNGB TRANSSHIPMENT:actual:06-10:MAPTM ARRIVED:estimated:06-25:CIABJ");
    assertThat(texte("SELECT status || ' ' || eta || ' ' || coalesce(arrival_date::text, 'pas arrivé') FROM import_files WHERE id = '" + file + "'")).isEqualTo("in_transit 2031-06-25 pas arrivé");
    assertThat(CALLS).anyMatch(c -> c.startsWith("POST") && c.contains("cle-shipsgo") && c.contains("\"booking_number\":\"CMDU556677\""));
    assertThat(tracker.run(null)).as("pas avant l'échéance").isZero();

    // La date prévue recule : l'ancienne estimation disparaît, rien n'est inscrit une seconde fois.
    echeance();
    REPLIES.put("GET /v2/ocean/shipments/77", new Reply(200, shipsgo(mouvement("DEPA", "ACT", "CNNGB", "2031-05-10"), mouvement("ARRV", "ACT", "MAPTM", "2031-06-10"),
        mouvement("ARRV", "EST", "CIABJ", "2031-07-02")), null));
    tracker.run(null);
    assertThat(etapes(file)).endsWith("ARRIVED:estimated:07-02:CIABJ").doesNotContain("06-25");
    assertThat(texte("SELECT eta || ' ' || initial_eta FROM import_files WHERE id = '" + file + "'")).isEqualTo("2031-07-02 2031-06-25");

    echeance();
    REPLIES.put("GET /v2/ocean/shipments/77", new Reply(200, shipsgo(mouvement("DEPA", "ACT", "CNNGB", "2031-05-10"), mouvement("ARRV", "ACT", "MAPTM", "2031-06-10"),
        mouvement("ARRV", "ACT", "CIABJ", "2031-07-03"), mouvement("GTOT", "ACT", "CIABJ", "2031-07-06")), null));
    tracker.run(null);
    assertThat(texte("SELECT arrival_date::text FROM import_files WHERE id = '" + file + "'")).isEqualTo("2031-07-03");
    assertThat(suivi(file)).isEqualTo("finished:CMDU556677");
    assertThat(CALLS.stream().filter(c -> c.startsWith("POST"))).as("un seul crédit").hasSize(1);
  }

  private static String dcsa(String id, String type, String code, String classe, String port, String at) {
    return "{\"eventID\":\"" + id + "\",\"eventType\":\"" + type + "\",\"" + (type.equals("TRANSPORT") ? "transport" : "equipment") + "EventTypeCode\":\"" + code + "\",\"eventClassifierCode\":\""
        + classe + "\",\"eventDateTime\":\"" + at + "T08:00:00Z\",\"eventCreatedDateTime\":\"" + at + "T09:00:00Z\",\"transportCall\":{\"UNLocationCode\":\"" + port + "\",\"exportVoyageNumber\":\"1\"}}";
  }

  @Test
  @DisplayName("Compagnie (DCSA) : choisie d'après le dossier, jeton, pages, arrivée démentie par un nouveau départ")
  void compagnie() throws SQLException {
    assertThatThrownBy(() -> as(U, "SELECT shipment_tracking_source_save('maersk', true, 'cle-maersk')")).hasMessageContaining("code secret");
    as(U, "SELECT shipment_tracking_source_save('maersk', true, 'cle-maersk', 'code-maersk')");
    as(U, "SELECT shipment_tracking_source_save('shipsgo', true, 'cle-shipsgo')");
    String file = dossier("MAEU123456789", null, "Maersk Line");
    as(U, "SELECT shipment_tracking_start('" + file + "')");
    assertThat(texte("SELECT provider_code FROM shipment_trackings WHERE import_file_id = '" + file + "'")).isEqualTo("maersk");
    REPLIES.put("POST /customer-identity/oauth/v2/access_token", new Reply(200, "{\"access_token\":\"jeton\"}", null));
    String url = "GET /track-and-trace-private/events?transportDocumentReference=123456789&limit=100";
    REPLIES.put(url, new Reply(200, "{\"events\":[" + dcsa("a", "TRANSPORT", "DEPA", "ACT", "CNNGB", "2031-05-10") + "]}", "<https://ailleurs.example/x?cursor=p2>"));
    REPLIES.put(url + "&cursor=p2", new Reply(200, "[" + dcsa("b", "TRANSPORT", "ARRI", "ACT", "MAPTM", "2031-06-10") + "]", null));
    assertThat(tracker.run(null)).isEqualTo(2);
    assertThat(texte("SELECT status || ' ' || arrival_date FROM import_files WHERE id = '" + file + "'")).isEqualTo("arrived 2031-06-10");
    assertThat(CALLS).anyMatch(c -> c.startsWith("GET") && c.contains("Bearer jeton") && c.contains("cle-maersk"));

    echeance();
    REPLIES.put(url + "&cursor=p2", new Reply(200, "[" + dcsa("b", "TRANSPORT", "ARRI", "ACT", "MAPTM", "2031-06-10") + "," + dcsa("c", "TRANSPORT", "DEPA", "ACT", "MAPTM", "2031-06-12") + ","
        + dcsa("d", "TRANSPORT", "ARRI", "EST", "CIABJ", "2031-06-20") + "]", null));
    tracker.run(null);
    assertThat(etapes(file)).isEqualTo("DEPARTED:actual:05-10:CNNGB TRANSSHIPMENT:actual:06-10:MAPTM DEPARTED:actual:06-12:MAPTM ARRIVED:estimated:06-20:CIABJ");
    assertThat(texte("SELECT status || ' ' || coalesce(arrival_date::text, 'pas arrivé') || ' ' || eta FROM import_files WHERE id = '" + file + "'")).isEqualTo("in_transit pas arrivé 2031-06-20");

    // La source se tait un jour : les faits connus restent.
    echeance();
    REPLIES.put(url, new Reply(200, "{\"events\":[]}", null));
    tracker.run(null);
    assertThat(etapes(file)).contains("DEPARTED:actual:06-12");
    assertThat(suivi(file)).startsWith("not_found:");
  }

  @Test
  @DisplayName("Clé refusée, crédit épuisé, panne, arrêt : état lisible, aucun appel inutile")
  void refus() throws SQLException {
    assertThatThrownBy(() -> as(U, "SELECT shipment_tracking_start('" + dossier("BL-1", null, null) + "')")).hasMessageContaining("Aucune source");
    as(U, "SELECT shipment_tracking_source_save('shipsgo', true, 'mauvaise')");
    assertThatThrownBy(() -> as(U, "SELECT shipment_tracking_start('" + dossier(null, "à venir", null) + "')")).hasMessageContaining("connaissement");
    String a = dossier(null, "MSCU1234567, TGHU 765432-1", null);
    assertThat(as(U, "SELECT shipment_tracking_start('" + a + "')")).as("sans connaissement, un suivi par conteneur").isEqualTo("2");
    REPLIES.put("POST /v2/ocean/shipments", new Reply(401, "{}", null));
    tracker.run(null);
    assertThat(suivi(a)).isEqualTo("refused:MSCU1234567 refused:TGHU7654321");
    int avant = CALLS.size();
    echeance();
    tracker.run(null);
    assertThat(CALLS).as("source bloquée : plus d'appel").hasSize(avant);

    as(U, "SELECT shipment_tracking_source_save('shipsgo', true, 'bonne')");
    REPLIES.put("POST /v2/ocean/shipments", new Reply(402, "{}", null));
    tracker.run(null);
    assertThat(suivi(a)).isEqualTo("no_credit:MSCU1234567 no_credit:TGHU7654321");
    assertThat(texte("SELECT count(*) FROM shipment_trackings WHERE next_check_at IS NOT NULL")).isEqualTo("0");

    REPLIES.put("POST /v2/ocean/shipments", new Reply(503, "{}", null));
    as(U, "SELECT shipment_tracking_start('" + a + "')");
    tracker.run(null);
    assertThat(suivi(a)).isEqualTo("error:MSCU1234567 error:TGHU7654321");
    assertThat(texte("SELECT bool_and(next_check_at > now() + interval '5 hours') FROM shipment_trackings")).isEqualTo("t");
    assertThat(as(U, "SELECT shipment_tracking_refresh('" + a + "')")).as("une minute entre deux lectures").isEqualTo("0");
    assertThat(as(U, "SELECT shipment_tracking_stop('" + a + "')")).isEqualTo("2");
    String id = texte("SELECT id::text FROM shipment_trackings LIMIT 1");
    owner("SELECT shipment_tracking_store('" + id + "', '{\"outcome\":\"error\"}')");
    assertThat(suivi(a)).as("une réponse tardive ne relance pas un suivi arrêté").isEqualTo("stopped:MSCU1234567 stopped:TGHU7654321");
  }

  private static String conteneur(String numero, String... mouvements) {
    return "{\"number\":\"" + numero + "\",\"movements\":[" + String.join(",", mouvements) + "]}";
  }

  private static Reply voyage(String... conteneurs) {
    return new Reply(200, "{\"shipment\":{\"id\":9,\"status\":\"SAILING\",\"containers\":[" + String.join(",", conteneurs) + "]}}", null);
  }

  @Test
  @DisplayName("Relecture sans rejeu, deux conteneurs, réponse illisible, bail, clé remplacée pendant la lecture")
  void robustesse() throws SQLException {
    as(U, "SELECT shipment_tracking_source_save('shipsgo', true, 'cle')");
    String file = dossier("BL-ROBUSTE", null, null);
    as(U, "SELECT shipment_tracking_start('" + file + "')");
    REPLIES.put("POST /v2/ocean/shipments", new Reply(200, "{\"shipment\":{\"id\":9}}", null));
    // Sortie de terminal avant tout trajet : retrait au départ, pas une livraison.
    String a = mouvement("DEPA", "ACT", "CNNGB", "2031-05-10");
    REPLIES.put("GET /v2/ocean/shipments/9", voyage(conteneur("CMAU1234567", mouvement("GTOT", "ACT", "CNNGB", "2031-05-01"), a, mouvement("ARRV", "EST", "CIABJ", "2031-06-25")),
        conteneur("CMAU7654321", mouvement("DEPA", "EST", "CNNGB", "2031-05-20"))));
    tracker.run(null);
    assertThat(texte("SELECT status || ' ' || etd || ' ' || eta FROM import_files WHERE id = '" + file + "'")).isEqualTo("in_transit 2031-05-10 2031-06-25");
    assertThat(etapes(file)).doesNotContain("GATE_OUT");
    // Une date corrigée à la main survit à une relecture sans nouveauté.
    owner("UPDATE import_files SET eta = '2031-06-28' WHERE id = '" + file + "'");
    echeance();
    assertThat(tracker.run(null)).isZero();
    assertThat(texte("SELECT eta::text FROM import_files WHERE id = '" + file + "'")).isEqualTo("2031-06-28");

    // Premier conteneur sorti, second encore attendu : le suivi continue, et son départ ne dément pas l'arrivée du premier.
    echeance();
    REPLIES.put("GET /v2/ocean/shipments/9", voyage(conteneur("CMAU1234567", a, mouvement("ARRV", "ACT", "CIABJ", "2031-06-24"), mouvement("GTOT", "ACT", "CIABJ", "2031-06-26")),
        conteneur("CMAU7654321", mouvement("DEPA", "ACT", "CNNGB", "2031-06-25"))));
    tracker.run(null);
    assertThat(suivi(file)).isEqualTo("active:BL-ROBUSTE");
    assertThat(etapes(file)).contains("ARRIVED:actual:06-24:CIABJ");

    // Date impossible et caractère nul : état lisible, prochaine lecture espacée, pas de nouvelle inscription.
    echeance();
    REPLIES.put("GET /v2/ocean/shipments/9", voyage(conteneur("CMAU1234567", "{\"event\":\"DEPA\",\"status\":\"ACT\",\"timestamp\":\"2031-13-45T99:99:00\"}")));
    tracker.run(null);
    assertThat(suivi(file)).isEqualTo("active:BL-ROBUSTE");
    echeance();
    REPLIES.put("GET /v2/ocean/shipments/9", voyage(conteneur("a\\u0000b", a)));
    tracker.run(null);
    assertThat(suivi(file)).isEqualTo("error:BL-ROBUSTE");
    assertThat(texte("SELECT (next_check_at > now() + interval '5 hours' AND lease IS NULL)::text FROM shipment_trackings")).isEqualTo("true");
    assertThat(CALLS.stream().filter(c -> c.startsWith("POST"))).hasSize(1);

    // Une lecture en cours ne se double pas, et seule celle qui tient le bail enregistre.
    echeance();
    String job = texte("SELECT shipment_tracking_claim()::text");
    owner("UPDATE shipment_trackings SET last_checked_at = NULL");
    as(U, "SELECT shipment_tracking_refresh('" + file + "')");
    assertThat(texte("SELECT count(*) FROM shipment_tracking_claim()")).isEqualTo("0");
    String id = texte("SELECT id::text FROM shipment_trackings");
    owner("SELECT shipment_tracking_store('" + id + "', '{\"outcome\":\"refused\",\"lease\":\"autre\"}')");
    assertThat(suivi(file)).isEqualTo("error:BL-ROBUSTE");
    // Le refus de l'ancienne clé arrive après la nouvelle : la source reste ouverte.
    as(U, "SELECT shipment_tracking_source_save('shipsgo', true, 'nouvelle')");
    String bail = job.replaceAll("(?s).*\"lease\": \"([^\"]+)\".*", "$1");
    owner("SELECT shipment_tracking_store('" + id + "', '{\"outcome\":\"refused\",\"lease\":\"" + bail + "\"}')");
    assertThat(suivi(file)).isEqualTo("waiting:BL-ROBUSTE");
    assertThat(texte("SELECT blocked::text FROM shipment_tracking_sources WHERE tenant_id = '" + T + "'")).isEqualTo("false");
  }

  @Test
  @DisplayName("Inscription automatique seulement si la société l'a choisie ; clés et dossiers fermés aux autres")
  void droits() throws Exception {
    as(U, "SELECT shipment_tracking_source_save('shipsgo', true, 'cle-secrete')");
    String file = dossier("BL-AUTO", null, null);
    tracker.run(null);
    assertThat(texte("SELECT count(*) FROM shipment_trackings WHERE import_file_id = '" + file + "'")).isEqualTo("0");
    owner("UPDATE import_files SET status = 'closed' WHERE tenant_id = '" + T + "' AND id <> '" + file + "'");
    // Cinquante dossiers sans référence utilisable, plus anciens, ne retardent pas celui-ci.
    owner("INSERT INTO import_files (tenant_id, supplier_id, created_by, containers, created_at) SELECT '" + T + "', '" + F + "', '" + U + "', 'à venir', now() - interval '1 year' FROM generate_series(1, 55)");
    owner("INSERT INTO import_settings (tenant_id, tracking_auto_start) VALUES ('" + T + "', true) ON CONFLICT (tenant_id) DO UPDATE SET tracking_auto_start = true");
    tracker.run(null);
    assertThat(texte("SELECT string_agg(reference, ',') FROM shipment_trackings")).isEqualTo("BL-AUTO");

    assertThatThrownBy(() -> as(LECTEUR, "SELECT shipment_tracking_start('" + file + "')")).hasMessageContaining("Droit insuffisant");
    assertThatThrownBy(() -> as(LECTEUR, "SELECT shipment_tracking_source_save('shipsgo', false)")).hasMessageContaining("Droit insuffisant");
    assertThatThrownBy(() -> as(U2, "SELECT shipment_tracking_stop('" + file + "')")).hasMessageContaining("introuvable");
    assertThat(as(U2, "SELECT count(*) FROM shipment_trackings")).isEqualTo("0");
    assertThatThrownBy(() -> as(U, "SELECT shipment_tracking_source_save('shipsgo', true, E'cle\\nX-Autre: 1')")).hasMessageContaining("invisible");
    for (String interdit : List.of("SELECT api_key FROM public.shipment_tracking_sources", "SELECT public.shipment_tracking_claim()", "SELECT public.shipment_tracking_store(gen_random_uuid(), '{}')",
        "UPDATE public.shipment_trackings SET status = 'active'")) {
      assertThatThrownBy(() -> owner("SET ROLE authenticated; " + interdit)).hasMessageContaining("permission denied");
    }

    var moi = jwt().jwt(j -> j.subject(U));
    String options = mvc.perform(get("/api/v1/procurement/tracking-sources").with(moi)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    assertThat(options).contains("\"has_key\":true", "Maersk").doesNotContain("cle-secrete");
    mvc.perform(put("/api/v1/procurement/tracking-sources/cma_cgm").with(moi).contentType(MediaType.APPLICATION_JSON).content("{\"enabled\":true}")).andExpect(status().is(422));
    REPLIES.put("POST /v2/ocean/shipments", new Reply(409, "{\"message\":\"ALREADY_EXISTS\",\"shipment\":{\"id\":5}}", null));
    REPLIES.put("GET /v2/ocean/shipments/5", new Reply(200, shipsgo(mouvement("DEPA", "ACT", "CNNGB", "2031-05-10")), null));
    owner("UPDATE shipment_trackings SET last_checked_at = now() - interval '1 hour'");
    mvc.perform(post("/api/v1/procurement/import-files/" + UUID.fromString(file) + "/tracking/refresh").with(moi)).andExpect(status().isOk());
    assertThat(suivi(file)).isEqualTo("active:BL-AUTO");
    String suivis = mvc.perform(get("/api/v1/procurement/trackings").with(moi)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    assertThat(suivis).contains("BL-AUTO").doesNotContain("cle-secrete");
    mvc.perform(post("/api/v1/procurement/import-files/" + file + "/tracking/stop").with(moi)).andExpect(status().isOk());
    assertThat(suivi(file)).isEqualTo("stopped:BL-AUTO");
  }
}
