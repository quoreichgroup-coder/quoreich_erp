package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.quoreich.qerp.tenant.TenantContextHolder;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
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
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** V492 — lots de saisie des factures clients, par HTTP comme l'écran : le lot ne change ni les montants, ni la TVA, ni les contrôles. */
@SpringBootTest
@AutoConfigureMockMvc
class LotsDeSaisieClientsIT {
  private static final String DB = "qerp_it_lots_saisie_clients";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String AUTRE = PostgresFixture.BETA_USER;
  private static final String LECTEUR = "aaaaaaaa-0000-0000-0000-000000000009";
  private static final String CAISSIER = "aaaaaaaa-0000-0000-0000-000000000019";
  private static final String CLIENT = "c0000001-0000-0000-0000-000000000000";

  @DynamicPropertySource static void proprietes(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }
  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper json;

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.applySyscohada(DB, A);
    owner("INSERT INTO auth.users (id) VALUES ('" + LECTEUR + "'), ('" + CAISSIER + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + CAISSIER + "', '" + A + "', 'Caissier') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + LECTEUR + "', '" + A + "', 'Lecteur') ON CONFLICT (id) DO NOTHING;"
        + "UPDATE ar_general_settings SET auto_numbering = true WHERE tenant_id = '" + A + "';");
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A, LECTEUR, "viewer", A, CAISSIER, "treasury_clerk", A, AUTRE, "admin", PostgresFixture.BETA_TENANT);
    TenantContextHolder.clear();
  }

  private static void owner(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String texte(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }

  private ResultActions envoyer(String url, String user, String body) throws Exception {
    return mvc.perform(post(url).with(jwt().jwt(b -> b.subject(user))).contentType(MediaType.APPLICATION_JSON).content(body));
  }
  private ResultActions action(String fonction, String user, String body) throws Exception {
    return envoyer("/api/v1/ar/actions/" + fonction, user, body);
  }
  private JsonNode lire(ResultActions r) throws Exception {
    return json.readTree(r.andExpect(status().is2xxSuccessful()).andReturn().getResponse().getContentAsString());
  }
  private String lot(String libelle) throws Exception {
    JsonNode n = lire(action("create_ar_invoice_batch", ADMIN, "{\"_description\":\"" + libelle + "\"}"));
    return (n.isArray() ? n.get(0) : n).get("id").asString();
  }
  private static String corps(String date, int ht, String lot, boolean brouillon) {
    return "{\"customerId\":\"" + CLIENT + "\",\"invoiceDate\":\"" + date + "\",\"dueDate\":\"2045-12-31\",\"subtotal\":" + ht
        + ",\"taxAmount\":" + ht * 18 / 100 + ",\"draft\":" + brouillon + (lot == null ? "" : ",\"entryBatchId\":\"" + lot + "\"") + "}";
  }
  private String brouillon(String date, int ht, String lot) throws Exception {
    return lire(envoyer("/api/v1/ar/invoices", ADMIN, corps(date, ht, lot, true))).get("id").asString();
  }
  private static String resume(String lot) {
    return texte("SELECT invoice_count || '/' || draft_count || '/' || total::int || '/' || draft_total::int FROM ar_invoice_batch_summary WHERE id = '" + lot + "'");
  }
  /** Effet au grand livre de chaque facture : pièce hors numéro, pour comparer les chemins d'émission. */
  private static String effet(String facture) {
    return texte("SELECT e.status || ' ' || e.source || ' ' || e.journal_code || ' ' || string_agg(a.code || ':' || l.debit::int || '/' || l.credit::int, ' ' ORDER BY a.code)"
        + " FROM ar_invoices i JOIN journal_entries e ON e.id = i.journal_entry_id JOIN journal_lines l ON l.entry_id = e.id JOIN gl_accounts a ON a.id = l.account_id"
        + " WHERE i.id = '" + facture + "' GROUP BY e.source, e.journal_code, e.status");
  }

  @Test
  @DisplayName("un lot de cinq factures : les brouillons ne comptent pas, quatre passent, la refusée reste avec son motif")
  void lotEntier() throws Exception {
    String l = lot("Factures de mars");
    String f3 = brouillon("2044-03-20", 300_000, l);
    String f1 = brouillon("2044-03-05", 100_000, l);
    brouillon("2044-03-10", 200_000, l);
    String fermee = brouillon("2044-02-15", 400_000, l);
    brouillon("2044-03-25", 500_000, l);
    assertThat(resume(l)).isEqualTo("5/5/1770000/1770000");
    assertThat(texte("SELECT count(*)::text FROM journal_entries WHERE entry_date BETWEEN '2044-02-01' AND '2044-03-31'"))
        .as("un brouillon n'a aucun effet comptable").isEqualTo("0");
    assertThat(texte("SELECT string_agg(DISTINCT left(invoice_number, 10), ',') FROM ar_invoices WHERE entry_batch_id = '" + l + "'"))
        .as("pas de numéro légal avant la comptabilisation").isEqualTo("BROUILLON-");
    owner("INSERT INTO period_locks (tenant_id, period, module, status) VALUES ('" + A + "', '2044-02', 'AR', 'closed')");

    JsonNode essai = lire(action("post_ar_invoice_batch", ADMIN, "{\"_batch\":\"" + l + "\",\"_simulate\":true}"));
    assertThat(essai.size()).isEqualTo(5);
    assertThat(essai.get(0).get("invoice_id").asString()).as("ordre des dates").isEqualTo(fermee);
    assertThat(essai.get(0).get("code").asString()).isEqualTo("QG003");
    assertThat(essai.get(1).get("code").isNull()).isTrue();
    assertThat(resume(l)).as("la vérification ne garde rien").isEqualTo("5/5/1770000/1770000");

    JsonNode r = lire(action("post_ar_invoice_batch", ADMIN, "{\"_batch\":\"" + l + "\"}"));
    assertThat(r.get(0).get("posted").asBoolean()).isFalse();
    assertThat(r.get(0).get("message").asString()).contains("2044-02");
    for (int i = 1; i < 5; i++) assertThat(r.get(i).get("posted").asBoolean()).isTrue();
    assertThat(resume(l)).isEqualTo("5/1/1770000/472000");
    assertThat(texte("SELECT (a.invoice_number < b.invoice_number)::text FROM ar_invoices a, ar_invoices b WHERE a.id = '" + f1 + "' AND b.id = '" + f3 + "'"))
        .as("numéros légaux dans l'ordre des dates").isEqualTo("true");
    assertThat(texte("SELECT status || ' ' || (journal_entry_id IS NULL) FROM ar_invoices WHERE id = '" + fermee + "'")).isEqualTo("draft true");
    assertThat(texte("SELECT array_to_string(gl_batches, ',') FROM ar_invoice_batch_summary WHERE id = '" + l + "'")).isEqualTo("LOT-VT-2044-03");
    assertThat(texte("SELECT sum(l.credit)::int::text FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN gl_accounts a ON a.id = l.account_id"
        + " JOIN ar_invoices i ON i.journal_entry_id = e.id WHERE i.entry_batch_id = '" + l + "' AND a.code LIKE '443%'")).as("TVA des quatre factures").isEqualTo("198000");
    // Relancer ne recomptabilise rien.
    assertThat(lire(action("post_ar_invoice_batch", ADMIN, "{\"_batch\":\"" + l + "\"}")).size()).isEqualTo(1);
    mvc.perform(get("/api/v1/ar/invoice-batches").with(jwt().jwt(b -> b.subject(ADMIN)))).andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.id=='" + l + "')].posted_count").value(4));
    // Le grand livre cite le lot de saisie.
    mvc.perform(get("/api/v1/gl/transactions").with(jwt().jwt(b -> b.subject(ADMIN)))).andExpect(status().isOk())
        .andExpect(jsonPath("$[0].ar_invoices[0].entry_batch.batch_number").exists());
  }

  @Test
  @DisplayName("émission directe, sélection et lot entier donnent la même écriture ; transfert différé compris")
  void memeEcriture() throws Exception {
    String l = lot("Factures de mai");
    String directe = lire(envoyer("/api/v1/ar/invoices", ADMIN, corps("2044-05-10", 100_000, null, false))).get("id").asString();
    String choisie = brouillon("2044-05-11", 100_000, l);
    String reste = brouillon("2044-05-12", 100_000, l);
    lire(action("post_ar_invoice_batch", ADMIN, "{\"_batch\":\"" + l + "\",\"_invoices\":[\"" + choisie + "\"]}"));
    assertThat(resume(l)).isEqualTo("2/1/236000/118000");
    lire(action("post_ar_invoice_batch", ADMIN, "{\"_batch\":\"" + l + "\"}"));
    assertThat(effet(directe)).startsWith("posted ar_invoice VT").contains("118000/0").contains("0/18000").contains("0/100000")
        .isEqualTo(effet(choisie)).isEqualTo(effet(reste));
    // Transfert au grand livre à la demande : même écriture, en attente ; la TVA la compte dès l'émission, une seule fois par pièce.
    owner("INSERT INTO gl_transfer_settings (tenant_id, module_code, timing) VALUES ('" + A + "', 'AR', 'on_request')"
        + " ON CONFLICT (tenant_id, module_code) DO UPDATE SET timing = 'on_request'");
    try {
      String differee = brouillon("2044-05-13", 100_000, l);
      String avant = tva();
      lire(action("post_ar_invoice_batch", ADMIN, "{\"_batch\":\"" + l + "\"}"));
      assertThat(effet(differee)).isEqualTo(effet(directe).replaceFirst("^posted", "pending"));
      assertThat(avant).isEqualTo("54000/0/0");
      assertThat(tva()).as("TVA due / écart avec le grand livre / pièces en attente").isEqualTo("72000/18000/1");
      owner("BEGIN; SELECT set_config('request.jwt.claims', '{\"sub\":\"" + ADMIN + "\",\"role\":\"authenticated\"}', true);"
          + " SELECT public.create_gl_batch('AR', '2044-05-31'); COMMIT;");
      assertThat(tva()).as("après transfert : même TVA, plus d'écart").isEqualTo("72000/0/0");
      assertThat(effet(differee)).isEqualTo(effet(directe));
    } finally {
      owner("UPDATE gl_transfer_settings SET timing = 'on_post' WHERE tenant_id = '" + A + "' AND module_code = 'AR'");
    }
  }
  private static String tva() {
    return texte("SELECT (r->>'output_vat')::numeric::int || '/' || (r->>'gap')::numeric::int || '/' || (r->>'pending_documents')"
        + " FROM vat_return_compute('" + A + "', '2044-05-01', '2044-05-31') r");
  }

  @Test
  @DisplayName("sans lot choisi, la facture va au lot de son mois ; changer de mois la déplace")
  void lotDuMois() throws Exception {
    String f = brouillon("2044-07-10", 10_000, null);
    String periode = "SELECT b.auto_period FROM ar_invoices i JOIN ar_invoice_batches b ON b.id = i.entry_batch_id WHERE i.id = '" + f + "'";
    assertThat(texte(periode)).isEqualTo("2044-07");
    owner("UPDATE ar_invoices SET invoice_date = '2044-08-02' WHERE id = '" + f + "'");
    assertThat(texte(periode)).isEqualTo("2044-08");
    String juillet = texte("SELECT id::text FROM ar_invoice_batches WHERE tenant_id = '" + A + "' AND auto_period = '2044-07'");
    envoyer("/api/v1/ar/invoices", ADMIN, corps("2044-09-01", 10_000, juillet, true)).andExpect(status().is(422))
        .andExpect(jsonPath("$.code").value("QG070"));
    String l = lot("Régularisations");
    action("move_ar_invoices_to_batch", ADMIN, "{\"_invoices\":[\"" + f + "\"],\"_batch\":\"" + l + "\"}").andExpect(status().is2xxSuccessful());
    assertThat(resume(l)).startsWith("1/1/");
    action("delete_ar_invoice_batch", ADMIN, "{\"_batch\":\"" + l + "\"}").andExpect(status().is(422)).andExpect(jsonPath("$.code").value("QG070"));
    action("move_ar_invoices_to_batch", ADMIN, "{\"_invoices\":[\"" + f + "\"]}").andExpect(status().is2xxSuccessful());
    assertThat(texte(periode)).isEqualTo("2044-08");
    action("delete_ar_invoice_batch", ADMIN, "{\"_batch\":\"" + l + "\"}").andExpect(status().is2xxSuccessful());
    assertThat(resume(l)).isNull();
    // Comptabilisée, la facture garde son lot.
    lire(action("post_ar_invoice_batch", ADMIN, "{\"_batch\":\"" + texte("SELECT entry_batch_id::text FROM ar_invoices WHERE id = '" + f + "'") + "\"}"));
    action("move_ar_invoices_to_batch", ADMIN, "{\"_invoices\":[\"" + f + "\"],\"_batch\":\"" + juillet + "\"}").andExpect(status().is(422));
    assertThatThrownBy(() -> owner("UPDATE ar_invoices SET entry_batch_id = NULL WHERE id = '" + f + "'")).rootCause().hasMessageContaining("comptabilisée");
  }

  @Test
  @DisplayName("un lecteur et une autre société ne créent, ne déplacent ni ne comptabilisent rien")
  void droitsEtSocietes() throws Exception {
    String l = lot("Factures d'octobre");
    String f = brouillon("2044-10-10", 10_000, l);
    action("create_ar_invoice_batch", LECTEUR, "{\"_description\":\"x\"}").andExpect(status().isForbidden());
    action("post_ar_invoice_batch", LECTEUR, "{\"_batch\":\"" + l + "\"}").andExpect(status().isForbidden());
    action("delete_ar_invoice_batch", LECTEUR, "{\"_batch\":\"" + l + "\"}").andExpect(status().isForbidden());
    action("move_ar_invoices_to_batch", LECTEUR, "{\"_invoices\":[\"" + f + "\"]}").andExpect(status().is4xxClientError());
    action("post_ar_invoice_batch", AUTRE, "{\"_batch\":\"" + l + "\"}").andExpect(status().is(422));
    action("delete_ar_invoice_batch", AUTRE, "{\"_batch\":\"" + l + "\"}").andExpect(status().is(422));
    action("move_ar_invoices_to_batch", AUTRE, "{\"_invoices\":[\"" + f + "\"]}").andExpect(status().is(422));
    mvc.perform(get("/api/v1/ar/invoice-batches").with(jwt().jwt(b -> b.subject(AUTRE)))).andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.id=='" + l + "')]").isEmpty());
    assertThat(resume(l)).startsWith("1/1/");
  }

  private static String comptes(JsonNode facture) {
    StringBuilder b = new StringBuilder();
    for (JsonNode x : facture.get("lines")) b.append(x.get("account").get("code").asString()).append(':').append((int) x.get("debit").asDouble()).append('/').append((int) x.get("credit").asDouble()).append(' ');
    return b.toString().trim();
  }

  @Test
  @DisplayName("V493 : comptes débités et crédités de chaque facture du lot ; la prévision d'un brouillon égale son écriture et n'enregistre rien")
  void comptesDebitesEtCredites() throws Exception {
    String l = lot("Factures d'avril");
    String passee = brouillon("2044-04-05", 100_000, l);
    lire(action("post_ar_invoice_batch", ADMIN, "{\"_batch\":\"" + l + "\"}"));
    String prevue = brouillon("2044-04-06", 200_000, l);
    String fermee = brouillon("2044-01-10", 50_000, l);
    owner("INSERT INTO period_locks (tenant_id, period, module, status) VALUES ('" + A + "', '2044-01', 'AR', 'closed')");
    String trace = "SELECT (SELECT count(*) FROM journal_entries) || '/' || (SELECT count(*) FROM journal_lines) || '/' || (SELECT count(*) FROM gl_audit_logs) || '/'"
        + " || (SELECT string_agg(invoice_number || status, ',' ORDER BY id) FROM ar_invoices WHERE entry_batch_id = '" + l + "')"
        + " || (SELECT string_agg(md5(d::text), ',' ORDER BY d::text) FROM document_counters d)";
    String avant = texte(trace);
    String demande = "{\"_batch\":\"" + l + "\"}";

    JsonNode r = lire(action("ar_invoice_batch_entries", ADMIN, demande));
    assertThat(r.size()).isEqualTo(3);
    assertThat(r.get(0).get("invoice_id").asString()).isEqualTo(fermee);
    assertThat(r.get(0).get("code").asString()).isEqualTo("QG003");
    assertThat(r.get(0).get("lines").size()).isZero();
    assertThat(r.get(1).get("invoice_id").asString()).isEqualTo(passee);
    assertThat(r.get(1).get("preview").asBoolean()).isFalse();
    assertThat(r.get(1).get("gl_batch").asString()).isEqualTo("LOT-VT-2044-04");
    assertThat(comptes(r.get(1))).as("débit d'abord").isEqualTo("411:118000/0 4431:0/18000 701:0/100000");
    assertThat(r.get(2).get("preview").asBoolean()).isTrue();
    assertThat(r.get(2).get("piece_number").isNull()).as("aucun numéro annoncé avant la comptabilisation").isTrue();
    String prevision = comptes(r.get(2));
    assertThat(prevision).isEqualTo("411:236000/0 4431:0/36000 701:0/200000");
    assertThat(texte(trace)).as("la lecture ne garde rien").isEqualTo(avant);

    // Une seule facture demandée ; un caissier voit l'écriture réelle, pas la prévision ; un lecteur et une autre société ne voient rien.
    assertThat(lire(action("ar_invoice_batch_entries", ADMIN, "{\"_batch\":\"" + l + "\",\"_invoices\":[\"" + prevue + "\"]}")).size()).isEqualTo(1);
    JsonNode caissier = lire(action("ar_invoice_batch_entries", CAISSIER, demande));
    assertThat(comptes(caissier.get(1))).isEqualTo(comptes(r.get(1)));
    assertThat(caissier.get(2).get("code").asString()).isEqualTo("42501");
    assertThat(caissier.get(2).get("lines").size()).isZero();
    action("ar_invoice_batch_entries", LECTEUR, demande).andExpect(status().isForbidden());
    action("ar_invoice_batch_entries", AUTRE, demande).andExpect(status().is(422)).andExpect(jsonPath("$.code").value("QG070"));

    lire(action("post_ar_invoice_batch", ADMIN, demande));
    assertThat(comptes(lire(action("ar_invoice_batch_entries", ADMIN, "{\"_batch\":\"" + l + "\",\"_invoices\":[\"" + prevue + "\"]}")).get(0)))
        .as("l'écriture comptabilisée est celle qui était prévue").isEqualTo(prevision);
  }

  @Test
  @DisplayName("deux comptabilisations du même lot en même temps : chaque facture passe une seule fois")
  void concurrence() throws Exception {
    String l = lot("Factures de novembre");
    for (int i = 1; i <= 8; i++) brouillon("2044-11-0" + i, 10_000, l);
    List<Callable<Integer>> deux = new ArrayList<>();
    for (int i = 0; i < 2; i++) deux.add(() -> {
      int n = 0;
      for (JsonNode x : lire(action("post_ar_invoice_batch", ADMIN, "{\"_batch\":\"" + l + "\"}"))) if (x.get("posted").asBoolean()) n++;
      return n;
    });
    int total = 0;
    try (var pool = Executors.newFixedThreadPool(2)) { for (var f : pool.invokeAll(deux)) total += f.get(); }
    assertThat(total).isEqualTo(8);
    assertThat(texte("SELECT count(*) || '/' || count(DISTINCT invoice_number) || '/' || count(DISTINCT journal_entry_id) FROM ar_invoices WHERE entry_batch_id = '" + l + "' AND status = 'sent'"))
        .isEqualTo("8/8/8");
  }
}
