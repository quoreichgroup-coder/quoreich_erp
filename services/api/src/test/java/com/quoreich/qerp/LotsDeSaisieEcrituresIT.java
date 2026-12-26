package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** V495 (audit 66 § 6.6) : lots de saisie des écritures manuelles, par l'API réelle et par une écriture directe en base. */
@SpringBootTest
@AutoConfigureMockMvc
class LotsDeSaisieEcrituresIT {
  private static final String DB = "qerp_it_lots_ecritures";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String COMPTABLE = PostgresFixture.ALPHA_USER;
  private static final String AUTRE = PostgresFixture.BETA_USER;
  private static final ObjectMapper JSON = new ObjectMapper();

  @Autowired MockMvc mvc;

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, COMPTABLE, "accountant", A);
    PostgresFixture.applySyscohada(DB, A);
  }

  private static String base(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }

  private ResultActions envoyer(String user, String path, String body) throws Exception {
    return mvc.perform(post("/api/v1/gl" + path).with(jwt().jwt(j -> j.subject(user))).contentType("application/json").content(body));
  }
  private JsonNode lire(ResultActions r) throws Exception {
    return JSON.readTree(r.andExpect(status().is2xxSuccessful()).andReturn().getResponse().getContentAsString());
  }
  private String lot(String nom) throws Exception {
    return un(lire(envoyer(COMPTABLE, "/entry-batches", "{\"description\":\"" + nom + "\"}"))).get("id").asString();
  }
  private static JsonNode un(JsonNode n) { return n.isArray() ? n.get(0) : n; }

  private JsonNode ecriture(String lot, String date, int debit, int credit, String statut) throws Exception {
    String l = "SELECT id::text FROM gl_accounts WHERE tenant_id='" + A + "' AND code='";
    return un(lire(envoyer(COMPTABLE, "/journal-entries", "{\"entry_number\":\"REG-" + UUID.randomUUID() + "\",\"entry_date\":\"" + date + "\",\"description\":\"Régularisation\","
        + "\"status\":\"" + statut + "\",\"entry_batch_id\":" + (lot == null ? "null" : "\"" + lot + "\"") + ",\"lines\":["
        + "{\"account_id\":\"" + base(l + "601'") + "\",\"debit\":" + debit + ",\"credit\":0},"
        + "{\"account_id\":\"" + base(l + "521'") + "\",\"debit\":0,\"credit\":" + credit + "}]}")));
  }
  private String brouillon(String lot, String date, int debit, int credit) throws Exception { return ecriture(lot, date, debit, credit, "draft").get("id").asString(); }

  /** écritures/brouillons/à approuver/comptabilisées/débit/crédit. */
  private static String etat(String lot) {
    return base("SELECT entry_count||'/'||draft_count||'/'||submitted_count||'/'||booked_count||'/'||total_debit::int||'/'||total_credit::int FROM gl_entry_batch_summary WHERE id='" + lot + "'");
  }
  private static String corps(String... ids) { return "{\"entries\":[\"" + String.join("\",\"", ids) + "\"]"; }

  @Test
  @DisplayName("plusieurs écritures dans un lot : vérifier ne garde rien, comptabiliser passe les justes et laisse la fausse avec son motif")
  void lotEntier() throws Exception {
    String l = lot("Régularisations de décembre");
    assertThat(etat(l)).isEqualTo("0/0/0/0/0/0");
    String juste = brouillon(l, "2045-12-10", 185_000, 185_000), fausse = brouillon(l, "2045-12-11", 100, 90), seconde = brouillon(l, "2046-01-05", 240_000, 240_000);
    assertThat(etat(l)).isEqualTo("3/3/0/0/425100/425090");

    JsonNode essai = lire(envoyer(COMPTABLE, "/journal-entries/post", corps(seconde, fausse, juste) + ",\"simulate\":true}"));
    assertThat(essai.valueStream().map(x -> x.get("outcome").asString())).containsExactly("posted", "refused", "posted");
    assertThat(etat(l)).as("vérifier ne comptabilise rien").isEqualTo("3/3/0/0/425100/425090");

    JsonNode r = lire(envoyer(COMPTABLE, "/journal-entries/post", corps(seconde, fausse, juste) + "}"));
    assertThat(r.get(1).get("entry_id").asString()).isEqualTo(fausse);
    assertThat(r.get(1).get("message").asString()).contains("non équilibrée");
    assertThat(etat(l)).isEqualTo("3/1/0/2/425100/425090");
    // Une écriture garde son lot du grand livre : journal et mois de sa date.
    assertThat(base("SELECT array_to_string(gl_batches, ',') FROM gl_entry_batch_summary WHERE id='" + l + "'")).isEqualTo("LOT-OD-2045-12,LOT-OD-2046-01");
    assertThat(base("SELECT entry_count||'/'||draft_count||'/'||total_debit::int FROM journal_batch_summary WHERE tenant_id='" + A + "' AND batch_number='LOT-OD-2045-12'"))
        .as("le lot du grand livre montre le brouillon, hors total").isEqualTo("1/1/185000");
  }

  @Test
  @DisplayName("une écriture se comptabilise dès la saisie, dans le lot ou sans lot ; les lectures rendent le lot")
  void uneParUneEtLectures() throws Exception {
    String l = lot("Écarts de caisse");
    JsonNode e = ecriture(l, "2045-02-03", 500, 500, "posted");
    assertThat(e.get("entry_batch_id").asString()).isEqualTo(l);
    assertThat(ecriture(null, "2045-02-03", 500, 500, "posted").get("entry_batch_id").isNull()).isTrue();
    assertThat(etat(l)).isEqualTo("1/0/0/1/500/500");
    mvc.perform(get("/api/v1/gl/transactions").with(jwt().jwt(j -> j.subject(COMPTABLE)))).andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.id=='" + e.get("id").asString() + "')].entry_batch.description").value("Écarts de caisse"));
    mvc.perform(get("/api/v1/gl/entry-batches").with(jwt().jwt(j -> j.subject(COMPTABLE)))).andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.id=='" + l + "')].booked_count").value(1));
    // Contre-passer laisse l'origine dans son lot et la contre-passation hors du lot.
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + COMPTABLE + "',true); SELECT reverse_journal_entry('"
        + e.get("id").asString() + "','2045-02-04','Erreur de compte'); COMMIT;");
    assertThat(etat(l)).isEqualTo("1/0/0/1/500/500");
  }

  @Test
  @DisplayName("un brouillon change de lot ou en sort ; une écriture comptabilisée ou soumise n'en change plus, même par une écriture directe")
  void deplacer() throws Exception {
    String l1 = lot("Provisions"), l2 = lot("Inventaire annuel");
    String e = brouillon(l1, "2045-03-01", 700, 700), e2 = brouillon(null, "2045-03-02", 800, 800);
    assertThat(lire(envoyer(COMPTABLE, "/journal-entries/move", corps(e, e2) + ",\"batch\":\"" + l2 + "\"}")).asString()).isEqualTo("2");
    assertThat(etat(l1) + " " + etat(l2)).isEqualTo("0/0/0/0/0/0 2/2/0/0/1500/1500");
    lire(envoyer(COMPTABLE, "/journal-entries/move", corps(e2) + ",\"batch\":null}"));
    assertThat(etat(l2)).isEqualTo("1/1/0/0/700/700");

    mvc.perform(delete("/api/v1/gl/entry-batches/" + l2).with(jwt().jwt(j -> j.subject(COMPTABLE)))).andExpect(status().is(422)).andExpect(jsonPath("$.code").value("QG070"));
    mvc.perform(delete("/api/v1/gl/entry-batches/" + l1).with(jwt().jwt(j -> j.subject(COMPTABLE)))).andExpect(status().is2xxSuccessful());

    lire(envoyer(COMPTABLE, "/journal-entries/post", corps(e) + "}"));
    envoyer(COMPTABLE, "/journal-entries/move", corps(e) + ",\"batch\":null}").andExpect(status().is(422)).andExpect(jsonPath("$.code").value("QG070"));
    // Tout ou rien : un brouillon coché avec une écriture comptabilisée ne bouge pas.
    envoyer(COMPTABLE, "/journal-entries/move", corps(e, e2) + ",\"batch\":\"" + l2 + "\"}").andExpect(status().is(422));
    assertThat(etat(l2)).isEqualTo("1/0/0/1/700/700");
    directRefuse("UPDATE journal_entries SET entry_batch_id=NULL WHERE id='" + e + "'");

    PostgresFixture.execute(PostgresFixture.urlOf(DB), "INSERT INTO gl_control_settings(tenant_id,manual_approval,manual_approval_threshold) VALUES ('" + A
        + "',true,5000) ON CONFLICT(tenant_id) DO UPDATE SET manual_approval=true,manual_approval_threshold=5000");
    try {
      String grosse = ecriture(l2, "2045-03-03", 9000, 9000, "posted").get("id").asString();
      assertThat(etat(l2)).as("au-dessus du seuil : soumise, pas comptabilisée").isEqualTo("2/0/1/1/9700/9700");
      envoyer(COMPTABLE, "/journal-entries/move", corps(grosse) + ",\"batch\":null}").andExpect(status().is(422));
    } finally {
      PostgresFixture.execute(PostgresFixture.urlOf(DB), "UPDATE gl_control_settings SET manual_approval=false WHERE tenant_id='" + A + "'");
    }
  }

  private static void directRefuse(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + COMPTABLE + "',true); SET LOCAL ROLE authenticated;"
        + "DO $t$ BEGIN " + sql + "; RAISE EXCEPTION 'accepté'; EXCEPTION WHEN SQLSTATE 'QG070' OR insufficient_privilege THEN NULL; END $t$; ROLLBACK;");
  }

  @Test
  @DisplayName("ni lecteur ni autre société ; ni écriture d'un module auxiliaire ; aucune écriture directe dans la table des lots")
  void droitsEtSocietes() throws Exception {
    String l = lot("Clôture"), e = brouillon(l, "2045-04-01", 100, 100);
    for (String nom : new String[] {"", "   ", "x".repeat(201)})
      envoyer(COMPTABLE, "/entry-batches", "{\"description\":\"" + nom + "\"}").andExpect(status().is(422));
    // Une autre société, avec les mêmes droits chez elle.
    String b = PostgresFixture.BETA_TENANT;
    PostgresFixture.grantRoles(DB, AUTRE, "accountant", b);
    envoyer(AUTRE, "/journal-entries/move", corps(e) + ",\"batch\":null}").andExpect(status().is(422));
    mvc.perform(delete("/api/v1/gl/entry-batches/" + l).with(jwt().jwt(j -> j.subject(AUTRE)))).andExpect(status().is(422));
    assertThat(mvc.perform(get("/api/v1/gl/entry-batches").with(jwt().jwt(j -> j.subject(AUTRE)))).andReturn().getResponse().getContentAsString()).doesNotContain(l);
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + AUTRE + "',true); SET LOCAL ROLE authenticated; DO $t$ BEGIN "
        + "INSERT INTO journal_entries(tenant_id,entry_number,entry_date,source,status,created_by,entry_batch_id) VALUES ('" + b + "','X','2045-04-01','manual','draft','" + AUTRE + "','" + l + "');"
        + "RAISE EXCEPTION 'lot d''une autre société accepté'; EXCEPTION WHEN SQLSTATE 'QG070' THEN NULL; END $t$; ROLLBACK;");
    directRefuse("INSERT INTO journal_entries(tenant_id,entry_number,entry_date,source,status,created_by,entry_batch_id) VALUES ('" + A + "','Y','2045-04-01','ar_invoice','draft','" + COMPTABLE + "','" + l + "')");
    directRefuse("INSERT INTO gl_entry_batches(tenant_id,batch_number,description) VALUES ('" + A + "','LS-GL-9','x')");
    directRefuse("DELETE FROM gl_entry_batches WHERE id='" + l + "'");
    // Un lecteur voit le lot, sans rien y changer.
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; DELETE FROM user_role_assignments WHERE user_id='" + COMPTABLE + "'; SELECT test_support.grant_role('" + COMPTABLE + "','viewer','" + A + "');"
        + "SELECT set_config('request.jwt.claim.sub','" + COMPTABLE + "',true); SET LOCAL ROLE authenticated; DO $t$ BEGIN "
        + "IF NOT EXISTS (SELECT 1 FROM gl_entry_batch_summary WHERE id='" + l + "') THEN RAISE EXCEPTION 'lecture'; END IF;"
        + "BEGIN PERFORM create_gl_entry_batch('x'); RAISE EXCEPTION 'création par un lecteur'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;"
        + "BEGIN PERFORM delete_gl_entry_batch('" + l + "'); RAISE EXCEPTION 'suppression par un lecteur'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;"
        + "BEGIN PERFORM move_journal_entries_to_batch(ARRAY['" + e + "'::uuid]); RAISE EXCEPTION 'déplacement par un lecteur'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;"
        + "END $t$; ROLLBACK;");
  }
}
