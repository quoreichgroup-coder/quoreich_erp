package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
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

  private ResultActions corriger(String user, String id, int revision, String date, int debit, int credit, String statut) throws Exception {
    String l = "SELECT id::text FROM gl_accounts WHERE tenant_id='" + A + "' AND code='";
    return mvc.perform(put("/api/v1/gl/journal-entries/" + id).with(jwt().jwt(j -> j.subject(user))).contentType("application/json").content("{\"revision\":" + revision
        + ",\"entry_date\":\"" + date + "\",\"description\":\"Corrigée\",\"status\":\"" + statut + "\",\"lines\":[{\"account_id\":\"" + base(l + "601'") + "\",\"debit\":" + debit
        + ",\"credit\":0,\"description\":\"Fournitures\"},{\"account_id\":\"" + base(l + "521'") + "\",\"debit\":0,\"credit\":" + credit + "}]}"));
  }
  private ResultActions supprimer(String user, String id) throws Exception {
    return mvc.perform(delete("/api/v1/gl/journal-entries/" + id).with(jwt().jwt(j -> j.subject(user))));
  }
  private static String piece(String id) { return base("SELECT piece_number FROM journal_entries WHERE id='" + id + "'"); }
  private static void refus(ResultActions r) throws Exception { r.andExpect(status().is(422)).andExpect(jsonPath("$.code").value("QG071")); }

  @Test
  @DisplayName("V496 : numéro de pièce à la comptabilisation, sans trou après une suppression, même quand un refus est passé par là")
  void numeroSansTrou() throws Exception {
    String a = brouillon(null, "2047-03-01", 100, 100), b = brouillon(null, "2047-03-02", 200, 200), c = brouillon(null, "2047-03-03", 300, 299);
    assertThat(piece(a)).startsWith("BR-OD-");
    supprimer(COMPTABLE, a).andExpect(status().isNoContent());
    lire(envoyer(COMPTABLE, "/journal-entries/post", corps(b, c) + ",\"simulate\":true}"));
    assertThat(piece(b)).as("vérifier n'attribue rien").startsWith("BR-OD-");
    lire(envoyer(COMPTABLE, "/journal-entries/post", corps(c, b) + "}"));
    assertThat(piece(b)).isEqualTo("OD-2047-000001");
    assertThat(piece(c)).startsWith("BR-OD-");
    assertThat(lire(corriger(COMPTABLE, c, 0, "2047-03-03", 300, 300, "posted")).get("piece_number").asString()).isEqualTo("OD-2047-000002");
    // Le numéro suit l'année de la date finale, et le lot son mois.
    String d = brouillon(null, "2047-12-31", 50, 50);
    lire(corriger(COMPTABLE, d, 0, "2048-01-02", 50, 50, "draft"));
    assertThat(base("SELECT b.batch_number FROM journal_batches b JOIN journal_entries e ON e.batch_id=b.id WHERE e.id='" + d + "'")).isEqualTo("LOT-OD-2048-01");
    lire(envoyer(COMPTABLE, "/journal-entries/post", corps(d) + "}"));
    assertThat(piece(d)).isEqualTo("OD-2048-000001");
    mvc.perform(get("/api/v1/gl/journal-entries/" + d).with(jwt().jwt(j -> j.subject(COMPTABLE)))).andExpect(status().isOk());
    assertThat(base("SELECT count(*) FROM journal_piece_counters k WHERE k.tenant_id='" + A + "' AND k.journal_code='OD' AND k.last_value<>(SELECT count(*) FROM journal_entries e"
        + " WHERE e.tenant_id=k.tenant_id AND e.piece_number LIKE 'OD-'||k.year||'-%')")).as("aucune série avec un trou").isEqualTo("0");
  }

  @Test
  @DisplayName("V496 : corriger un brouillon ; version dépassée, écriture comptabilisée ou soumise, lecteur et autre société refusés")
  void corrigerUnBrouillon() throws Exception {
    String l = lot("Corrections"), e = brouillon(l, "2045-05-01", 100, 90);
    lire(corriger(COMPTABLE, e, 0, "2045-05-02", 100, 100, "draft"));
    JsonNode lu = lire(mvc.perform(get("/api/v1/gl/journal-entries/" + e).with(jwt().jwt(j -> j.subject(COMPTABLE)))));
    assertThat(lu.get("revision").asInt()).isEqualTo(1);
    assertThat(lu.get("description").asString()).isEqualTo("Corrigée");
    assertThat(lu.get("entry_batch_id").isNull()).as("le corps sans lot sort l'écriture du lot").isTrue();
    assertThat(lu.get("lines")).hasSize(2);
    assertThat(lu.get("lines").get(0).get("account_id").asString()).isNotBlank();
    assertThat(lu.get("lines").get(0).get("journal_line_analytics").isArray()).isTrue();
    refus(corriger(COMPTABLE, e, 0, "2045-05-03", 1, 1, "draft"));
    // Un refus de comptabilisation ne garde pas la correction : l'écran garde la saisie.
    corriger(COMPTABLE, e, 1, "2045-05-09", 70, 60, "posted").andExpect(status().is(422)).andExpect(jsonPath("$.error").value(org.hamcrest.Matchers.containsString("non équilibrée")));
    assertThat(base("SELECT entry_date||' '||revision FROM journal_entries WHERE id='" + e + "'")).isEqualTo("2045-05-02 1");
    refus(corriger(AUTRE_COMPTABLE(), e, 1, "2045-05-02", 1, 1, "draft"));
    refus(supprimer(AUTRE, e));
    String lecteur = "aaaaaaaa-0000-0000-0000-000000000028";
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "INSERT INTO auth.users(id) VALUES ('" + lecteur + "') ON CONFLICT DO NOTHING; INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + lecteur + "','" + A + "','Lecteur') ON CONFLICT (id) DO NOTHING; UPDATE profiles SET tenant_id='" + A + "' WHERE id='" + lecteur + "'");
    PostgresFixture.grantRoles(DB, lecteur, "viewer", A);
    corriger(lecteur, e, 1, "2045-05-02", 1, 1, "draft").andExpect(status().isForbidden());
    supprimer(lecteur, e).andExpect(status().isForbidden());

    PostgresFixture.execute(PostgresFixture.urlOf(DB), "INSERT INTO gl_control_settings(tenant_id,manual_approval,manual_approval_threshold) VALUES ('" + A
        + "',true,5000) ON CONFLICT(tenant_id) DO UPDATE SET manual_approval=true,manual_approval_threshold=5000");
    try {
      lire(corriger(COMPTABLE, e, 1, "2045-05-02", 9000, 9000, "posted"));
      assertThat(base("SELECT status||' '||approval_status||' '||(piece_number LIKE 'BR-%') FROM journal_entries WHERE id='" + e + "'")).isEqualTo("draft submitted true");
      refus(corriger(COMPTABLE, e, 3, "2045-05-02", 1, 1, "draft"));
      refus(supprimer(COMPTABLE, e));
      direct("DELETE FROM journal_entries WHERE id='" + e + "'", "RAISE EXCEPTION 'accepté'; EXCEPTION WHEN SQLSTATE 'QG043' THEN NULL;");
      PostgresFixture.execute(PostgresFixture.urlOf(DB), "UPDATE journal_entries SET approval_status='rejected', approval_comment='Montant à revoir' WHERE id='" + e + "'");
      int r = Integer.parseInt(base("SELECT revision FROM journal_entries WHERE id='" + e + "'"));
      assertThat(lire(corriger(COMPTABLE, e, r, "2045-05-02", 4000, 4000, "posted")).get("status").asString()).as("rejetée, corrigée sous le seuil").isEqualTo("posted");
    } finally {
      PostgresFixture.execute(PostgresFixture.urlOf(DB), "UPDATE gl_control_settings SET manual_approval=false WHERE tenant_id='" + A + "'");
    }
    refus(corriger(COMPTABLE, e, 9, "2045-05-02", 1, 1, "draft"));
    refus(supprimer(COMPTABLE, e));
  }
  /** Écriture directe d'un comptable dans la table, comme le ferait PostgREST ; annulée ensuite. */
  private static void direct(String sql, String ensuite) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + COMPTABLE + "',true); SET LOCAL ROLE authenticated;"
        + "DO $t$ BEGIN " + sql + "; " + ensuite + " END $t$; ROLLBACK;");
  }
  private static String AUTRE_COMPTABLE() { PostgresFixture.grantRoles(DB, AUTRE, "accountant", PostgresFixture.BETA_TENANT); return AUTRE; }

  @Test
  @DisplayName("V496 : écritures directes fermées, trace de l'auteur et des lignes, brouillon déjà numéroté ou lié gardé")
  void gardesEtTrace() throws Exception {
    String e = brouillon(null, "2045-06-01", 100, 100);
    for (String sql : new String[] {
        "UPDATE journal_entries SET source='ar_invoice' WHERE id='" + e + "'", "UPDATE journal_entries SET entry_number='X' WHERE id='" + e + "'",
        "INSERT INTO journal_entries(tenant_id,entry_number,entry_date,source,status,created_by) VALUES ('" + A + "','Y','2045-06-01','ar_invoice','draft','" + COMPTABLE + "')"})
      direct(sql, "RAISE EXCEPTION 'accepté'; EXCEPTION WHEN SQLSTATE 'QG071' THEN NULL;");

    // Deux brouillons supprimés par une même commande : chacun garde ses propres lignes dans la piste.
    String x = brouillon(null, "2045-06-02", 11, 11), y = brouillon(null, "2045-06-02", 22, 22);
    direct("DELETE FROM journal_entries WHERE id IN ('" + x + "','" + y + "')", "EXECUTE 'RESET ROLE'; IF (SELECT string_agg(snapshot->>'total_debit', ',' ORDER BY (snapshot->>'total_debit')::numeric)"
        + " FROM gl_audit_logs WHERE action='Deleted' AND entry_id IN ('" + x + "','" + y + "')) IS DISTINCT FROM '11.00,22.00' THEN RAISE EXCEPTION 'trace mêlée'; END IF;");

    // Brouillon lié à un import : il se corrige, il ne se supprime pas.
    String lie = brouillon(null, "2045-06-03", 33, 33);
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "DO $t$ DECLARE i uuid; BEGIN INSERT INTO gl_entry_imports(tenant_id,file_name,created_by) VALUES ('" + A + "','reprise.csv','" + COMPTABLE
        + "') RETURNING id INTO i; INSERT INTO gl_entry_import_rows(import_id,tenant_id,row_no,status,piece,entry_id) VALUES (i,'" + A + "',1,'ok','P1','" + lie + "'); END $t$");
    supprimer(COMPTABLE, lie).andExpect(status().is(422)).andExpect(jsonPath("$.error").value(org.hamcrest.Matchers.containsString("liée à un import")));
    lire(corriger(COMPTABLE, lie, 0, "2045-06-03", 44, 44, "draft"));

    String second = "aaaaaaaa-0000-0000-0000-000000000029";
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "INSERT INTO auth.users(id) VALUES ('" + second + "') ON CONFLICT DO NOTHING; INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + second + "','" + A + "','Second comptable') ON CONFLICT (id) DO NOTHING; UPDATE profiles SET tenant_id='" + A + "' WHERE id='" + second + "'");
    PostgresFixture.grantRoles(DB, second, "accountant", A);
    lire(corriger(second, e, 0, "2045-06-01", 140, 140, "draft"));
    supprimer(second, e).andExpect(status().isNoContent());
    assertThat(base("SELECT string_agg(action||':'||(user_name='" + second + "')||':'||(snapshot->>'total_debit')::numeric::int||':'||COALESCE(jsonb_array_length(snapshot->'lines'),0), ' ' ORDER BY seq)"
        + " FROM gl_audit_logs WHERE entry_id='" + e + "'")).isEqualTo("Created:false:0:0 Updated:true:140:2 Deleted:true:140:2");
    assertThat(base("SELECT count(*) FROM journal_lines WHERE entry_id='" + e + "'")).isEqualTo("0");

    // Brouillon numéroté avant V496 : il se corrige dans son année, ne se supprime pas, garde son numéro.
    String ancien = brouillon(null, "2049-02-01", 10, 10);
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "ALTER TABLE journal_entries DISABLE TRIGGER USER; UPDATE journal_entries SET piece_number='OD-2049-000001' WHERE id='" + ancien
        + "'; ALTER TABLE journal_entries ENABLE TRIGGER USER; INSERT INTO journal_piece_counters(tenant_id,journal_code,year,last_value) VALUES ('" + A + "','OD',2049,1)");
    refus(supprimer(COMPTABLE, ancien));
    refus(corriger(COMPTABLE, ancien, 0, "2050-01-01", 10, 10, "draft"));
    assertThat(lire(corriger(COMPTABLE, ancien, 0, "2049-03-01", 20, 20, "posted")).get("piece_number").asString()).isEqualTo("OD-2049-000001");
    assertThat(base("SELECT last_value FROM journal_piece_counters WHERE tenant_id='" + A + "' AND journal_code='OD' AND year=2049")).isEqualTo("1");
  }
}
