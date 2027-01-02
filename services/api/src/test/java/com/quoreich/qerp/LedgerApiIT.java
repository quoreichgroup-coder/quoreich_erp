package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.quoreich.qerp.tenant.TenantContextHolder;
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
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Grand livre et plans comptables par l'API (lot 3 sur site) : écriture manuelle en une transaction
 * (brouillon, lignes, comptabilisation ; déséquilibre refusé sans rien laisser), balance, contre-passation,
 * route d'action limitée à sa liste, audit du plan, jeux de comptes, contrôles, états par rubriques.
 */
@SpringBootTest
@AutoConfigureMockMvc
class LedgerApiIT {

  private static final String DATABASE = "qerp_it_ledger_api";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper json;

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A);
    // Depuis le contrôle d'accès aux modules (V146–V147), un compte sans rôle dans sa propre société est refusé avant même
    // l'isolation : BETA reçoit donc un rôle chez elle, et le test prouve toujours qu'elle ne voit rien d'ALPHA.
    PostgresFixture.grantRoles(DATABASE, PostgresFixture.BETA_USER, "admin", PostgresFixture.BETA_TENANT);
    TenantContextHolder.clear();
  }

  private static RequestPostProcessor as(String user) {
    return jwt().jwt(b -> b.subject(user));
  }

  private JsonNode envoyer(String path, String body, int expected) throws Exception {
    String r = mvc.perform(MockMvcRequestBuilders.post(path).with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON).content(body))
        .andExpect(status().is(expected)).andReturn().getResponse().getContentAsString();
    return r.isBlank() ? null : json.readTree(r);
  }

  private String compte(String code) {
    return PostgresFixture.textAsAdmin(DATABASE, "SELECT id::text FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '" + code + "'");
  }

  @Test
  @DisplayName("écriture manuelle comptabilisée en une transaction ; déséquilibrée refusée sans rien laisser ; balance ; contre-passation")
  void ecritures() throws Exception {
    String banque = compte("521"), achats = compte("601");
    JsonNode e = envoyer("/api/v1/gl/journal-entries", "{\"entry_number\":\"OD-API-1\",\"entry_date\":\"" + java.time.LocalDate.now() + "\",\"description\":\"Achat comptant\","
        + "\"source\":\"manual\",\"status\":\"posted\",\"lines\":[{\"account_id\":\"" + achats + "\",\"description\":\"Achat\",\"debit\":5000,\"credit\":0},"
        + "{\"account_id\":\"" + banque + "\",\"description\":\"Banque\",\"debit\":0,\"credit\":5000}]}", 201);
    assertThat(e.get("status").asString()).isEqualTo("posted");
    assertThat(e.get("posted_by").asString()).as("auteur de la comptabilisation posé par le serveur").isEqualTo(ADMIN);
    String id = e.get("id").asString();
    // Piste d'audit : la pièce et le libellé de l'écriture, jamais un identifiant technique seul.
    JsonNode trace = lire("/api/v1/gl/audit-logs?from=" + java.time.LocalDate.now().minusDays(1) + "&to=" + java.time.LocalDate.now().plusDays(1)).get(0);
    assertThat(trace.get("piece_number").asString()).isEqualTo(e.get("piece_number").asString());
    assertThat(trace.get("snapshot").get("description").asString()).isEqualTo("Achat comptant");

    // V360 : la relance d'une même requête (double clic, nouvel essai après coupure) rend la même écriture.
    String rejouable = "{\"entry_number\":\"OD-API-3\",\"entry_date\":\"" + java.time.LocalDate.now() + "\",\"description\":\"Relance\","
        + "\"request_id\":\"00000000-0000-0000-0000-00000000c0de\",\"status\":\"posted\",\"lines\":[{\"account_id\":\"" + achats + "\",\"debit\":700,\"credit\":0},"
        + "{\"account_id\":\"" + banque + "\",\"debit\":0,\"credit\":700}]}";
    JsonNode premier = envoyer("/api/v1/gl/journal-entries", rejouable, 201);
    JsonNode second = envoyer("/api/v1/gl/journal-entries", rejouable, 201);
    assertThat(second.get("id").asString()).isEqualTo(premier.get("id").asString());
    assertThat(second.get("replayed").asBoolean()).isTrue();
    assertThat(PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM journal_entries WHERE entry_number = 'OD-API-3'")).isEqualTo(1);

    JsonNode refus = envoyer("/api/v1/gl/journal-entries", "{\"entry_number\":\"OD-API-2\",\"entry_date\":\"" + java.time.LocalDate.now() + "\",\"description\":\"x\","
        + "\"source\":\"manual\",\"status\":\"posted\",\"lines\":[{\"account_id\":\"" + achats + "\",\"debit\":5000,\"credit\":0},"
        + "{\"account_id\":\"" + banque + "\",\"debit\":0,\"credit\":4000}]}", 422);
    assertThat(refus.get("error").asString()).isNotBlank();
    assertThat(PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM journal_entries WHERE entry_number = 'OD-API-2'")).as("rien ne reste").isEqualTo(0);

    mvc.perform(get("/api/v1/gl/journal-entries/" + id).with(as(ADMIN))).andExpect(status().isOk()).andExpect(jsonPath("$.lines.length()").value(2));
    mvc.perform(get("/api/v1/gl/trial-balance").with(as(ADMIN))).andExpect(status().isOk()).andExpect(jsonPath("$[?(@.code == '601')]").isNotEmpty());
    mvc.perform(get("/api/v1/gl/transactions").with(as(ADMIN))).andExpect(status().isOk()).andExpect(jsonPath("$[?(@.id == '" + id + "')].batch").isNotEmpty());
    envoyer("/api/v1/gl/journal-entries/" + id + "/reverse", "{\"reason\":\"Erreur de saisie\"}", 200);
    assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT status FROM journal_entries WHERE id = '" + id + "'")).isEqualTo("reversed");
    mvc.perform(get("/api/v1/gl/journal-entries/" + id).with(as(PostgresFixture.BETA_USER))).andExpect(status().isOk()).andExpect(content -> assertThat(content.getResponse().getContentAsString()).isEqualTo("null"));
  }

  @Test
  @DisplayName("V499 : écritures par mois, lot, pièce, recherche et limite ; un ancien brouillon reste visible ; même contenu que sans portée")
  void porteeDesEcritures() throws Exception {
    String achats = compte("601"), banque = compte("521");
    String[] ids = new String[4];
    for (int i = 0; i < 4; i++) {
      // Trois écritures comptabilisées de mars à mai 2039, un brouillon oublié en janvier.
      String date = "2039-0" + (i == 3 ? 1 : i + 3) + "-15";
      ids[i] = envoyer("/api/v1/gl/journal-entries", "{\"entry_number\":\"OD-PORTEE-" + i + "\",\"entry_date\":\"" + date + "\",\"description\":\"Loyer 100% du mois " + i + "\",\"source\":\"manual\",\"status\":\""
          + (i == 3 ? "draft" : "posted") + "\",\"lines\":[{\"account_id\":\"" + achats + "\",\"debit\":900,\"credit\":0},{\"account_id\":\"" + banque + "\",\"debit\":0,\"credit\":900}]}", 201).get("id").asString();
    }
    for (String route : new String[] {"journal-entries", "transactions"}) {
      JsonNode toutes = lire("/api/v1/gl/" + route);
      JsonNode avril = lire("/api/v1/gl/" + route + "?period=2039-04");
      assertThat(avril.size()).isEqualTo(1);
      assertThat(avril.get(0)).as("même forme que sans portée : " + route).isEqualTo(parId(toutes, ids[1]));
      assertThat(lire("/api/v1/gl/" + route + "?entry=" + ids[0]).get(0)).isEqualTo(parId(toutes, ids[0]));
      JsonNode limite = lire("/api/v1/gl/" + route + "?limit=1");
      assertThat(parId(limite, ids[3])).as("brouillon ancien gardé malgré la limite").isNotNull();
      assertThat(parId(limite, ids[0])).as("écriture terminée au-delà de la limite").isNull();
      assertThat(lire("/api/v1/gl/" + route + "?q={q}", "OD-PORTEE-2").size()).isEqualTo(1);
      assertThat(lire("/api/v1/gl/" + route + "?q={q}", "100% du mois").size()).as("le signe % se cherche tel quel").isEqualTo(4);
      assertThat(lire("/api/v1/gl/" + route + "?q={q}", "' OR 1=1 --").size()).isZero();
      mvc.perform(get("/api/v1/gl/" + route + "?q=OD-PORTEE").with(as(PostgresFixture.BETA_USER))).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
    }
    long nombre = 0;
    java.math.BigDecimal debit = java.math.BigDecimal.ZERO;
    for (JsonNode r : lire("/api/v1/gl/journal-entries/summary?from=2039-03-01&to=2039-04-30")) {
      nombre += r.get("entry_count").asLong();
      debit = debit.add(r.get("period_debit").decimalValue());
    }
    assertThat(nombre).as("compte exact de toute la société").isEqualTo(lire("/api/v1/gl/journal-entries").size());
    assertThat(debit).isEqualByComparingTo("1800");
  }

  private JsonNode lire(String path, Object... values) throws Exception {
    return json.readTree(mvc.perform(get(path, values).with(as(ADMIN))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
  }

  private static JsonNode parId(JsonNode rows, String id) {
    for (JsonNode r : rows) if (r.get("id").asString().equals(id)) return r;
    return null;
  }

  @Test
  @DisplayName("approbation des écritures manuelles (V361) : soumise au lieu d'être comptabilisée, l'auteur ne décide pas")
  void approbationDesEcritures() throws Exception {
    String banque = compte("521"), achats = compte("601");
    mvc.perform(MockMvcRequestBuilders.put("/api/v1/gl/controls/settings").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"manual_approval\":true,\"manual_approval_threshold\":1000}")).andExpect(status().isOk());
    try {
      JsonNode petite = envoyer("/api/v1/gl/journal-entries", "{\"entry_number\":\"OD-APP-API-1\",\"entry_date\":\"" + java.time.LocalDate.now()
          + "\",\"status\":\"posted\",\"lines\":[{\"account_id\":\"" + achats + "\",\"debit\":999,\"credit\":0},"
          + "{\"account_id\":\"" + banque + "\",\"debit\":0,\"credit\":999}]}", 201);
      assertThat(petite.get("status").asString()).as("sous le seuil : comptabilisée").isEqualTo("posted");

      JsonNode grosse = envoyer("/api/v1/gl/journal-entries", "{\"entry_number\":\"OD-APP-API-2\",\"entry_date\":\"" + java.time.LocalDate.now()
          + "\",\"status\":\"posted\",\"lines\":[{\"account_id\":\"" + achats + "\",\"debit\":5000,\"credit\":0},"
          + "{\"account_id\":\"" + banque + "\",\"debit\":0,\"credit\":5000}]}", 201);
      assertThat(grosse.get("status").asString()).isEqualTo("draft");
      assertThat(grosse.get("approval_status").asString()).isEqualTo("submitted");

      JsonNode refus = envoyer("/api/v1/gl/journal-entries/" + grosse.get("id").asString() + "/decision", "{\"approve\":true}", 422);
      assertThat(refus.get("code").asString()).isEqualTo("QG043");
    } finally {
      mvc.perform(MockMvcRequestBuilders.put("/api/v1/gl/controls/settings").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
          .content("{\"manual_approval\":false}")).andExpect(status().isOk());
    }
  }

  @Test
  @DisplayName("lettrage : comptes lettrables, proposition, lettrage complet, délettrage motivé")
  void lettrage() throws Exception {
    String fournisseurs = compte("401"), banque = compte("521"), achats = compte("601");
    String jour = java.time.LocalDate.now().toString();
    String facture = envoyer("/api/v1/gl/journal-entries", "{\"entry_number\":\"OD-LET-API-1\",\"entry_date\":\"" + jour
        + "\",\"status\":\"posted\",\"lines\":[{\"account_id\":\"" + achats + "\",\"debit\":377.77,\"credit\":0},"
        + "{\"account_id\":\"" + fournisseurs + "\",\"debit\":0,\"credit\":377.77}]}", 201).get("id").asString();
    String reglement = envoyer("/api/v1/gl/journal-entries", "{\"entry_number\":\"OD-LET-API-2\",\"entry_date\":\"" + jour
        + "\",\"status\":\"posted\",\"lines\":[{\"account_id\":\"" + fournisseurs + "\",\"debit\":377.77,\"credit\":0},"
        + "{\"account_id\":\"" + banque + "\",\"debit\":0,\"credit\":377.77}]}", 201).get("id").asString();

    JsonNode comptes = lire("/api/v1/gl/lettering/accounts");
    assertThat(comptes.findValuesAsString("code")).contains("401").doesNotContain("521");
    JsonNode propositions = lire("/api/v1/gl/lettering/proposals?accountId=" + fournisseurs);
    assertThat(propositions.findValues("amount").stream().map(JsonNode::asDouble)).contains(377.77);

    java.util.List<String> lignes = new java.util.ArrayList<>();
    for (JsonNode l : lire("/api/v1/gl/lettering/open-items?accountId=" + fournisseurs)) {
      String e = l.get("entry_id").asString();
      if (e.equals(facture) || e.equals(reglement)) lignes.add("\"" + l.get("line_id").asString() + "\"");
    }
    assertThat(lignes).hasSize(2);
    JsonNode groupe = envoyer("/api/v1/gl/letterings", "{\"line_ids\":" + lignes + "}", 200);
    assertThat(groupe.get("kind").asString()).isEqualTo("full");
    assertThat(lire("/api/v1/gl/letterings?accountId=" + fournisseurs).findValuesAsString("id")).contains(groupe.get("id").asString());

    envoyer("/api/v1/gl/letterings/" + groupe.get("id").asString() + "/cancel", "{\"reason\":\" \"}", 422);
    JsonNode annule = envoyer("/api/v1/gl/letterings/" + groupe.get("id").asString() + "/cancel", "{\"reason\":\"test API\"}", 200);
    assertThat(annule.get("end_reason").asString()).isEqualTo("cancelled");
  }

  @Test
  @DisplayName("cockpit de clôture : contrôles calculés, justification obligatoire, preuves lisibles")
  void cockpitDeCloture() throws Exception {
    String periode = java.time.LocalDate.now().toString().substring(0, 7);
    JsonNode controles = lire("/api/v1/gl/close/checklist?period=" + periode);
    assertThat(controles.findValuesAsString("code")).contains("SUBLEDGERS", "GL_TRANSFER", "DRAFTS", "ANOMALIES", "INTEGRITY", "RECONCILIATION", "BALANCE");
    envoyer("/api/v1/gl/close/justifications", "{\"period\":\"" + periode + "\",\"justification\":\" \"}", 422);
    JsonNode preuve = envoyer("/api/v1/gl/close/justifications", "{\"period\":\"" + periode + "\",\"justification\":\"test API\"}", 200);
    assertThat(preuve.get("kind").asString()).isEqualTo("justification");
    assertThat(lire("/api/v1/gl/close/evidence?period=" + periode).findValuesAsString("id")).contains(preuve.get("id").asString());
  }

  @Test
  @DisplayName("abonnements : modèle créé, simulation sans écriture, génération unique, historique")
  void abonnements() throws Exception {
    String charge = compte("601"), banque = compte("521");
    java.time.LocalDate jour = java.time.LocalDate.now();
    String debut = jour.withDayOfMonth(1).toString();
    JsonNode modele = envoyer("/api/v1/gl/recurring-entries", "{\"code\":\"API-ABO\",\"description\":\"Abonnement API\",\"frequency\":\"monthly\","
        + "\"day_of_month\":1,\"start_date\":\"" + debut + "\",\"lines\":[{\"account_id\":\"" + charge + "\",\"debit\":50,\"credit\":0},"
        + "{\"account_id\":\"" + banque + "\",\"debit\":0,\"credit\":50}]}", 201);
    assertThat(modele.get("next_run_date").asString()).isEqualTo(debut);
    JsonNode simulation = envoyer("/api/v1/gl/recurring-entries/run", "{\"up_to\":\"" + jour + "\",\"simulate\":true}", 200);
    assertThat(simulation.findValuesAsString("action")).containsExactly("generate");
    assertThat(lire("/api/v1/gl/recurring-runs").findValuesAsString("code")).doesNotContain("API-ABO");
    envoyer("/api/v1/gl/recurring-entries/run", "{\"up_to\":\"" + jour + "\",\"simulate\":false}", 200);
    assertThat(envoyer("/api/v1/gl/recurring-entries/run", "{\"up_to\":\"" + jour + "\",\"simulate\":false}", 200)).isEmpty();
    assertThat(lire("/api/v1/gl/recurring-runs").findValuesAsString("code")).containsOnlyOnce("API-ABO");
    envoyer("/api/v1/gl/recurring-entries", "{\"code\":\"API-KO\",\"description\":\"Déséquilibré\",\"frequency\":\"monthly\","
        + "\"start_date\":\"" + debut + "\",\"lines\":[{\"account_id\":\"" + charge + "\",\"debit\":50,\"credit\":0},"
        + "{\"account_id\":\"" + banque + "\",\"debit\":0,\"credit\":40}]}", 422);
  }

  @Test
  @DisplayName("journaux de la société : création, règle d'origine posée puis retirée, refus QG048")
  void journauxParametrables() throws Exception {
    JsonNode journal = envoyer("/api/v1/gl/company-journals", "{\"code\":\"APIJ\",\"label\":\"Journal API\",\"kind\":\"misc\"}", 201);
    assertThat(journal.get("active").asBoolean()).isTrue();
    assertThat(lire("/api/v1/gl/journals").get("journals").findValuesAsString("code")).contains("APIJ", "VT");
    mvc.perform(MockMvcRequestBuilders.put("/api/v1/gl/journal-sources/reclassification").with(as(ADMIN))
        .contentType(MediaType.APPLICATION_JSON).content("{\"journal_code\":\"APIJ\"}")).andExpect(status().isOk());
    assertThat(lire("/api/v1/gl/journal-sources").findValuesAsString("rule_journal")).contains("APIJ");
    mvc.perform(MockMvcRequestBuilders.put("/api/v1/gl/journal-sources/reclassification").with(as(ADMIN))
        .contentType(MediaType.APPLICATION_JSON).content("{\"journal_code\":\"\"}")).andExpect(status().isOk());
    assertThat(lire("/api/v1/gl/journal-sources").findValuesAsString("rule_journal")).doesNotContain("APIJ");
    JsonNode refus = envoyer("/api/v1/gl/company-journals", "{\"code\":\"VT\",\"label\":\"Ventes bis\",\"kind\":\"sales\"}", 422);
    assertThat(refus.get("code").asString()).isEqualTo("QG048");
  }

  private JsonNode lire(String path) throws Exception {
    return json.readTree(mvc.perform(MockMvcRequestBuilders.get(path).with(as(ADMIN))).andExpect(status().isOk())
        .andReturn().getResponse().getContentAsString());
  }

  @Test
  @DisplayName("reprise des soldes d'ouverture : routes branchées, règle de date rendue en 422 avec son code")
  void repriseDesSoldes() throws Exception {
    JsonNode liste = mvc.perform(MockMvcRequestBuilders.get("/api/v1/gl/opening-imports").with(as(ADMIN)))
        .andExpect(status().isOk()).andReturn().getResponse().getContentAsString().transform(json::readTree);
    assertThat(liste.isArray()).isTrue();
    // Aucun exercice ne commence le 01/01/2100 : la base refuse avant d'enregistrer quoi que ce soit.
    JsonNode refus = envoyer("/api/v1/gl/opening-imports", "{\"balance_date\":\"2099-12-31\",\"file_name\":\"b.csv\","
        + "\"rows\":[{\"code\":\"521\",\"debit\":1}]}", 422);
    assertThat(refus.get("code").asString()).isEqualTo("QG044");
    envoyer("/api/v1/gl/opening-imports/00000000-0000-0000-0000-000000000000/validate", "{}", 403);
  }

  @Test
  @DisplayName("import d'écritures (V420) : routes branchées, préparation contrôlée, validation par soi-même refusée en 422")
  void importDesEcritures() throws Exception {
    assertThat(lire("/api/v1/gl/entry-imports").isArray()).isTrue();
    // Une pièce déséquilibrée : préparée, rien n'est comptabilisé, l'import porte son blocage.
    JsonNode run = envoyer("/api/v1/gl/entry-imports", "{\"file_name\":\"e.csv\",\"rows\":["
        + "{\"piece\":\"P1\",\"date\":\"2026-01-10\",\"code\":\"521\",\"debit\":10},"
        + "{\"piece\":\"P1\",\"date\":\"2026-01-10\",\"code\":\"521\",\"credit\":9}]}", 200);
    assertThat(run.get("status").asString()).isEqualTo("prepared");
    assertThat(run.get("blocking").isNull()).isFalse();
    String id = run.get("id").asString();
    assertThat(lire("/api/v1/gl/entry-imports/" + id + "/rows").size()).isEqualTo(2);
    JsonNode refus = envoyer("/api/v1/gl/entry-imports/" + id + "/validate", "{}", 422);
    assertThat(refus.get("code").asString()).isEqualTo("QG060");
    assertThat(envoyer("/api/v1/gl/entry-imports/" + id + "/cancel", "{}", 200).get("status").asString()).isEqualTo("cancelled");
  }

  @Test
  @DisplayName("plans comptables : route d'action limitée à sa liste, audit du plan, jeux de comptes, contrôles, états")
  void plansEtControles() throws Exception {
    envoyer("/api/v1/gl/charts/actions/delete_everything", "{}", 404);
    JsonNode issues = envoyer("/api/v1/gl/charts/actions/chart_of_accounts_issues", "{}", 200);
    assertThat(issues.isArray()).isTrue();
    mvc.perform(get("/api/v1/gl/charts/frameworks").with(as(ADMIN))).andExpect(status().isOk()).andExpect(jsonPath("$.frameworks").isArray());
    mvc.perform(get("/api/v1/gl/charts/operational").with(as(ADMIN))).andExpect(status().isOk());

    JsonNode set = envoyer("/api/v1/gl/charts/account-sets", "{\"kind\":\"supplier\",\"code\":\"ETR\",\"name\":\"Fournisseurs étrangers\"}", 201);
    String setId = set.get("id").asString();
    mvc.perform(put("/api/v1/gl/charts/account-sets/" + setId + "/roles/AP_PAYABLE").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"gl_account_id\":\"" + compte("401") + "\"}")).andExpect(status().isOk());
    mvc.perform(get("/api/v1/gl/charts/account-sets?kind=supplier").with(as(ADMIN))).andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.code == 'ETR')].lines[0].role_code").value("AP_PAYABLE"));

    mvc.perform(get("/api/v1/gl/controls/integrity").with(as(ADMIN))).andExpect(status().isOk());
    mvc.perform(get("/api/v1/gl/controls/reconciliation?asOf=" + java.time.LocalDate.now()).with(as(ADMIN))).andExpect(status().isOk());
    // V421 / V422 : pièces en cause d'un écart de trésorerie, modèles d'états avec leurs rubriques de contrôle.
    mvc.perform(get("/api/v1/gl/controls/reconciliation/treasury-gaps?asOf=" + java.time.LocalDate.now()).with(as(ADMIN))).andExpect(status().isOk());
    mvc.perform(get("/api/v1/gl/report-layouts").with(as(ADMIN))).andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.code == 'TFT_SYSCOHADA')].controls.non_cash").value("ZN"));
    mvc.perform(put("/api/v1/gl/controls/settings").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON).content("{\"large_entry_threshold\":1000000}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.updated_by").value(ADMIN));
    mvc.perform(get("/api/v1/gl/financial-statement?layout=CR_SYSCOHADA&from=2026-01-01&to=2026-12-31").with(as(ADMIN))).andExpect(status().isOk())
        .andExpect(jsonPath("$").isArray());
    // V367 : forage d'une rubrique (totaux compris) ; une rubrique inconnue est un refus métier 422.
    mvc.perform(get("/api/v1/gl/financial-statement/accounts?layout=CR_SYSCOHADA&from=2026-01-01&to=2026-12-31&line=XI").with(as(ADMIN)))
        .andExpect(status().isOk()).andExpect(jsonPath("$").isArray());
    mvc.perform(get("/api/v1/gl/financial-statement/accounts?layout=CR_SYSCOHADA&from=2026-01-01&to=2026-12-31&line=ZZZ").with(as(ADMIN)))
        .andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.code").value("QG019"));
    mvc.perform(get("/api/v1/gl/cash-flow-details?layout=TFT_SYSCOHADA&from=2026-01-01&to=2026-12-31&line=ZB").with(as(ADMIN)))
        .andExpect(status().isOk()).andExpect(jsonPath("$").isArray());
    mvc.perform(get("/api/v1/gl/journals").with(as(ADMIN))).andExpect(status().isOk()).andExpect(jsonPath("$.journals").isArray());
    // V450 : mesure de base de la saisie (WP31) ; une période inversée est refusée en 422 avec le message de la base.
    mvc.perform(get("/api/v1/gl/automation-baseline?from=2026-01-01&to=2026-12-31").with(as(ADMIN)))
        .andExpect(status().isOk()).andExpect(jsonPath("$").isArray());
    mvc.perform(get("/api/v1/gl/automation-baseline?from=2026-12-31&to=2026-01-01").with(as(ADMIN)))
        .andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.code").value("22023"));
  }

  @Test
  @DisplayName("V368 : déclaration de TVA par l'API (aperçu, paramètre, gel, liste, revérification, annulation, refus)")
  void declarationDeTva() throws Exception {
    mvc.perform(get("/api/v1/gl/vat-returns/preview?from=2024-01-01&to=2024-01-31").with(as(ADMIN)))
        .andExpect(status().isOk()).andExpect(jsonPath("$.output_vat").exists()).andExpect(jsonPath("$.gl.accounts").isArray());
    mvc.perform(MockMvcRequestBuilders.put("/api/v1/gl/vat-settings").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"post_settlement\":false}")).andExpect(status().is2xxSuccessful());
    mvc.perform(get("/api/v1/gl/vat-settings").with(as(ADMIN))).andExpect(status().isOk()).andExpect(jsonPath("$[0].post_settlement").value(false));
    JsonNode gelee = envoyer("/api/v1/gl/vat-returns", "{\"from\":\"2024-01-01\",\"to\":\"2024-01-31\",\"note\":\"Essai API\"}", 200);
    String id = gelee.get("id").asString();
    assertThat(gelee.get("status").asString()).isEqualTo("frozen");
    mvc.perform(get("/api/v1/gl/vat-returns").with(as(ADMIN))).andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.id == '" + id + "')].settlement_entry_id").exists());
    mvc.perform(get("/api/v1/gl/vat-returns/" + id + "/recheck").with(as(ADMIN))).andExpect(status().isOk()).andExpect(jsonPath("$.sha256_ok").value(true));
    assertThat(envoyer("/api/v1/gl/vat-returns/" + id + "/cancel", "{\"reason\":\"Essai terminé\"}", 200).get("status").asString()).isEqualTo("cancelled");
    assertThat(envoyer("/api/v1/gl/vat-returns", "{\"from\":\"2024-02-28\",\"to\":\"2024-02-01\"}", 422).get("code").asString()).isEqualTo("QG049");
  }

  @Test
  @DisplayName("V369 : concordance des reprises par l'API (lecture avec et sans reprise préparée, paramètre, refus)")
  void concordanceDesReprises() throws Exception {
    mvc.perform(get("/api/v1/gl/opening-ap-concordance?date=2023-12-31").with(as(ADMIN)))
        .andExpect(status().isOk()).andExpect(jsonPath("$.mode").value("warn")).andExpect(jsonPath("$.accounts").isArray())
        .andExpect(jsonPath("$.concordant").value(true));
    mvc.perform(get("/api/v1/gl/opening-ap-concordance?date=2023-12-31&importId=" + java.util.UUID.randomUUID()).with(as(ADMIN)))
        .andExpect(status().isOk()).andExpect(jsonPath("$.gl_total").value(0));
    mvc.perform(get("/api/v1/gl/opening-reference").with(as(ADMIN))).andExpect(status().isOk());
    assertThat(envoyer("/api/v1/gl/opening-imports/" + java.util.UUID.randomUUID() + "/reverse", "{\"reason\":\"essai\"}", 403)).isNotNull();
    mvc.perform(MockMvcRequestBuilders.put("/api/v1/gl/opening-settings").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"ap_concordance\":\"block\"}")).andExpect(status().is2xxSuccessful());
    mvc.perform(get("/api/v1/gl/opening-settings").with(as(ADMIN))).andExpect(status().isOk()).andExpect(jsonPath("$[0].ap_concordance").value("block"));
    String refus = mvc.perform(MockMvcRequestBuilders.put("/api/v1/gl/opening-settings").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"ap_concordance\":\"peut-etre\"}")).andExpect(status().is(422)).andReturn().getResponse().getContentAsString();
    assertThat(json.readTree(refus).get("code").asString()).isEqualTo("QG044");
    mvc.perform(MockMvcRequestBuilders.put("/api/v1/gl/opening-settings").with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON)
        .content("{\"ap_concordance\":\"warn\"}")).andExpect(status().is2xxSuccessful());
  }
}
