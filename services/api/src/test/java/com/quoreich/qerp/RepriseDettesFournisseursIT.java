package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.quoreich.qerp.tenant.TenantContextHolder;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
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
import org.springframework.test.web.servlet.ResultMatcher;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Supplier payables take-over (V330, BL-PRC-11, option A). The take-over posts no journal entry: the supplier account
 * keeps the balance loaded by the GL opening balance, and only the aged balance grows. A file is applied all or nothing.
 * Replaying the same file creates nothing. A payment on a taken-over invoice posts normally. A batch with a payment no
 * longer cancels. Another company sees nothing, and a member without the right is refused.
 */
@SpringBootTest
@AutoConfigureMockMvc
class RepriseDettesFournisseursIT {

  private static final String DATABASE = "qerp_it_reprise_dettes_ap";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String LECTEUR = "aaaaaaaa-0330-0000-0000-000000000330";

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
    PostgresFixture.grantRoles(DATABASE, ADMIN, "accountant", A);
    PostgresFixture.grantRoles(DATABASE, PostgresFixture.BETA_USER, "admin", PostgresFixture.BETA_TENANT);
    owner("INSERT INTO auth.users (id) VALUES ('" + LECTEUR + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + LECTEUR + "', '" + A + "', 'Lecteur reprise') ON CONFLICT (id) DO NOTHING;");
    PostgresFixture.grantRoles(DATABASE, LECTEUR, "viewer", A);
    TenantContextHolder.clear();
  }

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }

  private JsonNode send(String user, String path, Object body, ResultMatcher expected) throws Exception {
    return json.readTree(mvc.perform(post(path).with(jwt().jwt(b -> b.subject(user))).contentType(MediaType.APPLICATION_JSON)
        .content(json.writeValueAsString(body))).andExpect(expected).andReturn().getResponse().getContentAsString());
  }

  private JsonNode read(String user, String path, String... params) throws Exception {
    var req = get(path).with(jwt().jwt(b -> b.subject(user)));
    for (int i = 0; i + 1 < params.length; i += 2) req = req.param(params[i], params[i + 1]);
    return json.readTree(mvc.perform(req).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
  }

  private BigDecimal agingTotal(LocalDate asOf) throws Exception {
    BigDecimal s = BigDecimal.ZERO;
    for (JsonNode r : read(ADMIN, "/api/v1/ap/aging", "asOf", asOf.toString())) s = s.add(new BigDecimal(r.get("outstanding").asString()));
    return s;
  }

  private BigDecimal ledger(LocalDate asOf) throws Exception {
    return new BigDecimal(read(ADMIN, "/api/v1/ap/aging/ledger", "asOf", asOf.toString()).get("ledger").asString());
  }

  private static Map<String, Object> ligne(int line, String supplier, String number, LocalDate date, LocalDate due, String amount) {
    return Map.of("line", line, "supplier", supplier, "invoice_number", number, "invoice_date", date.toString(),
        "due_date", due.toString(), "amount", amount);
  }

  @Test
  @DisplayName("reprise sans écriture, rejouable, tout ou rien, réglable, annulable seulement sans règlement, réservée")
  void reprise() throws Exception {
    LocalDate cutoff = LocalDate.now().minusDays(10);
    String n = UUID.randomUUID().toString().substring(0, 6);
    String f1 = UUID.randomUUID().toString(), f2 = UUID.randomUUID().toString();
    owner("INSERT INTO suppliers (id, tenant_id, name, tax_id) VALUES ('" + f1 + "', '" + A + "', 'Reprise Alpha " + n + "', NULL),"
        + " ('" + f2 + "', '" + A + "', 'Reprise Beta " + n + "', 'IFU-" + n + "')");

    BigDecimal agingBefore = agingTotal(cutoff);
    BigDecimal ledgerBefore = ledger(cutoff);
    long entriesBefore = PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM journal_entries WHERE tenant_id = '" + A + "'");

    List<Map<String, Object>> fichier = List.of(
        ligne(2, "reprise alpha " + n, "RF-" + n + "-1", cutoff.minusDays(60), cutoff.minusDays(30), "150000"),
        ligne(3, "IFU-" + n, "RF-" + n + "-2", cutoff.minusDays(5), cutoff.plusDays(25), "40000,5".replace(',', '.')));

    // Un fichier avec une anomalie n'écrit rien et liste les lignes à corriger.
    JsonNode refus = send(ADMIN, "/api/v1/ap/opening-batches", Map.of("cutoff_date", cutoff.toString(), "file_name", "dettes.csv",
        "rows", List.of(fichier.get(0), fichier.get(1),
            ligne(4, "Inconnu " + n, "X-1", cutoff.minusDays(1), cutoff, "10"),
            ligne(5, "Reprise Alpha " + n, "X-2", cutoff.plusDays(1), cutoff.plusDays(2), "10"),
            ligne(6, "Reprise Alpha " + n, "X-3", cutoff.minusDays(1), cutoff, "0"),
            ligne(7, "Reprise Alpha " + n, "rf-" + n + "-1", cutoff.minusDays(1), cutoff, "10"))), status().isOk());
    assertThat(refus.get("ok").asBoolean()).isFalse();
    assertThat(refus.get("anomalies")).hasSize(4);
    assertThat(refus.get("anomalies").get(0).get("line").asInt()).isEqualTo(4);
    assertThat(PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM ap_invoices WHERE invoice_number LIKE 'RF-" + n + "%'"))
        .as("tout ou rien").isZero();

    JsonNode ok = send(ADMIN, "/api/v1/ap/opening-batches",
        Map.of("cutoff_date", cutoff.toString(), "file_name", "dettes.csv", "rows", fichier), status().isOk());
    assertThat(ok.get("ok").asBoolean()).isTrue();
    assertThat(ok.get("created").asInt()).isEqualTo(2);
    String batch = ok.get("batch_id").asString();

    assertThat(PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM journal_entries WHERE tenant_id = '" + A + "'"))
        .as("option A : aucune écriture").isEqualTo(entriesBefore);
    assertThat(PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM ap_invoices WHERE opening_batch_id = '" + batch
        + "' AND approval_status = 'approved' AND status = 'open' AND journal_entry_id IS NULL AND withholding_amount = 0")).isEqualTo(2);
    assertThat(agingTotal(cutoff).subtract(agingBefore)).as("balance âgée à la date de reprise").isEqualByComparingTo("190000.50");
    assertThat(ledger(cutoff)).as("le 401 vient du solde d'ouverture, pas de la reprise").isEqualByComparingTo(ledgerBefore);

    // Rejouer le même fichier ne crée rien.
    JsonNode rejeu = send(ADMIN, "/api/v1/ap/opening-batches",
        Map.of("cutoff_date", cutoff.toString(), "file_name", "dettes.csv", "rows", fichier), status().isOk());
    assertThat(rejeu.get("created").asInt()).isZero();
    assertThat(rejeu.get("skipped").asInt()).isEqualTo(2);
    assertThat(rejeu.get("batch_id").isNull()).isTrue();

    // Un règlement sur une facture reprise se comptabilise normalement (débit 401).
    String facture = PostgresFixture.textAsAdmin(DATABASE, "SELECT id::text FROM ap_invoices WHERE invoice_number = 'RF-" + n + "-1'");
    owner("INSERT INTO payments (tenant_id, payment_type, ap_invoice_id, amount, payment_date, payment_method, created_by)"
        + " VALUES ('" + A + "', 'ap_payment', '" + facture + "', 50000, CURRENT_DATE, 'check', '" + ADMIN + "')");
    assertThat(ledger(LocalDate.now()).subtract(ledger(cutoff))).as("règlement au 401").isEqualByComparingTo("-50000");

    JsonNode lignes = read(ADMIN, "/api/v1/ap/opening-batches/" + batch + "/invoices");
    assertThat(lignes).hasSize(2);

    // Un lot dont une facture est réglée ne s'annule plus ; un lot intact s'annule et libère ses numéros.
    send(ADMIN, "/api/v1/ap/opening-batches/" + batch + "/cancellation", Map.of("reason", "Erreur de fichier"), status().isUnprocessableEntity());
    JsonNode second = send(ADMIN, "/api/v1/ap/opening-batches", Map.of("cutoff_date", cutoff.toString(), "file_name", "complement.csv",
        "rows", List.of(ligne(2, "Reprise Beta " + n, "RF-" + n + "-3", cutoff.minusDays(2), cutoff.plusDays(10), "7000"))), status().isOk());
    String batch2 = second.get("batch_id").asString();
    send(ADMIN, "/api/v1/ap/opening-batches/" + batch2 + "/cancellation", Map.of("reason", " "), status().isUnprocessableEntity());
    JsonNode annule = send(ADMIN, "/api/v1/ap/opening-batches/" + batch2 + "/cancellation", Map.of("reason", "Doublon"), status().isOk());
    assertThat(annule.get("deleted").asInt()).isEqualTo(1);
    assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT status FROM ap_opening_batches WHERE id = '" + batch2 + "'")).isEqualTo("cancelled");
    assertThat(PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM ap_invoices WHERE invoice_number = 'RF-" + n + "-3'")).isZero();

    // Droits et isolation.
    send(LECTEUR, "/api/v1/ap/opening-batches", Map.of("cutoff_date", cutoff.toString(), "rows", fichier), status().isForbidden());
    JsonNode autre = read(PostgresFixture.BETA_USER, "/api/v1/ap/opening-batches");
    for (JsonNode b : autre) assertThat(b.get("id").asString()).isNotIn(batch, batch2);
  }

  private long subledgerIssues() throws Exception {
    for (JsonNode c : read(ADMIN, "/api/v1/gl/controls/integrity")) {
      if ("SUBLEDGER_LINKS".equals(c.get("check_code").asString())) return c.get("issues").asLong();
    }
    throw new AssertionError("contrôle SUBLEDGER_LINKS absent");
  }

  @Test
  @DisplayName("V332 : intégrité sans fausse alerte, nom quand l'IFU est inconnu, dates aaaa-mm-jj seulement, annulation bloquée par un dossier d'import")
  void correctionsRevue() throws Exception {
    LocalDate cutoff = LocalDate.now().minusDays(3);
    String f = UUID.randomUUID().toString(), n = f.substring(0, 6);
    owner("INSERT INTO suppliers (id, tenant_id, name, tax_id) VALUES ('" + f + "', '" + A + "', 'Corr " + n + "', NULL)");
    long avant = subledgerIssues();

    // IFU du fichier inconnu dans l'ERP : le nom prend le relais au lieu de refuser le fichier.
    Map<String, Object> parNom = new java.util.HashMap<>(ligne(2, "Corr " + n, "C-" + n + "-1", cutoff.minusDays(1), cutoff, "1000"));
    parNom.put("supplier_tax_id", "IFU-INCONNU-" + n);
    // Une date hors aaaa-mm-jj est refusée, jamais lue selon DateStyle.
    Map<String, Object> dateUs = new java.util.HashMap<>(ligne(3, "Corr " + n, "C-" + n + "-2", cutoff, cutoff, "1"));
    dateUs.put("invoice_date", "03/04/2026");
    JsonNode refus = send(ADMIN, "/api/v1/ap/opening-batches",
        Map.of("cutoff_date", cutoff.toString(), "rows", List.of(parNom, dateUs)), status().isOk());
    assertThat(refus.get("anomalies")).hasSize(1);
    assertThat(refus.get("anomalies").get(0).get("message").asString()).contains("03/04/2026");

    JsonNode ok = send(ADMIN, "/api/v1/ap/opening-batches",
        Map.of("cutoff_date", cutoff.toString(), "rows", List.of(parNom)), status().isOk());
    assertThat(ok.get("created").asInt()).isEqualTo(1);
    String batch = ok.get("batch_id").asString();
    assertThat(subledgerIssues()).as("une dette reprise n'a pas d'écriture par construction").isEqualTo(avant);

    // Une facture reprise citée par les frais d'un dossier d'import : refus explicite, pas un conflit de clé.
    String facture = PostgresFixture.textAsAdmin(DATABASE, "SELECT id::text FROM ap_invoices WHERE opening_batch_id = '" + batch + "'");
    String dossier = UUID.randomUUID().toString(), type = UUID.randomUUID().toString();
    owner("INSERT INTO landed_cost_types (id, tenant_id, code, label, category, allocation_basis, capitalize) VALUES ('" + type
        + "', '" + A + "', 'R" + n.toUpperCase() + "', 'Fret', 'freight', 'value', true);"
        + "INSERT INTO import_files (id, tenant_id, supplier_id, incoterm, transport_mode, destination_country, created_by) VALUES ('"
        + dossier + "', '" + A + "', '" + f + "', 'FOB', 'sea', 'BF', '" + ADMIN + "');"
        + "INSERT INTO import_file_costs (tenant_id, import_file_id, cost_type_id, amount, ap_invoice_id) VALUES ('" + A + "', '"
        + dossier + "', '" + type + "', 1000, '" + facture + "')");
    JsonNode bloque = send(ADMIN, "/api/v1/ap/opening-batches/" + batch + "/cancellation", Map.of("reason", "Erreur"),
        status().isUnprocessableEntity());
    assertThat(bloque.get("error").asString()).contains("dossier d'import");
  }

  @Test
  @DisplayName("V334 : chaque contrôle par ligne garde son message et sa priorité, dans l'ordre du fichier")
  void messagesParLigne() throws Exception {
    LocalDate cutoff = LocalDate.now().minusDays(2);
    String f = UUID.randomUUID().toString(), n = f.substring(0, 6);
    owner("INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + f + "', '" + A + "', 'Msg " + n + "'),"
        + " (gen_random_uuid(), '" + A + "', 'Double " + n + "'), (gen_random_uuid(), '" + A + "', 'double " + n + "');"
        + "INSERT INTO ap_invoices (tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount, status,"
        + " approval_status, created_by) VALUES ('" + A + "', 'M-" + n + "-EX', '" + f + "', CURRENT_DATE, CURRENT_DATE, 10, 0,"
        + " 'draft', 'draft', '" + ADMIN + "')");
    String m = "Msg " + n;
    JsonNode prealable = send(ADMIN, "/api/v1/ap/opening-batches", Map.of("cutoff_date", cutoff.toString(),
        "rows", List.of(ligne(1, m, "M-" + n + "-R", cutoff.minusDays(3), cutoff, "100"))), status().isOk());
    assertThat(prealable.get("created").asInt()).isEqualTo(1);

    Map<String, Object> dateInvalide = new java.util.HashMap<>(ligne(2, m, "M-" + n + "-2", cutoff, cutoff, "10"));
    dateInvalide.put("invoice_date", "2026-02-30");
    Map<String, Object> origine = new java.util.HashMap<>(ligne(8, m, "M-" + n + "-8", cutoff, cutoff, "10"));
    origine.put("original_total", "5");
    List<Map<String, Object>> fichier = List.of(dateInvalide,
        ligne(3, m, "M-" + n + "-3", cutoff, cutoff, "abc"),
        ligne(4, m, " ", cutoff, cutoff, "10"),
        ligne(5, "Absent " + n, "M-" + n + "-5", cutoff, cutoff, "10"),
        ligne(6, "Double " + n, "M-" + n + "-6", cutoff, cutoff, "10"),
        ligne(7, m, "M-" + n + "-7", cutoff, cutoff, "-5"),
        origine,
        ligne(9, m, "M-" + n + "-9", cutoff.plusDays(1), cutoff.plusDays(1), "10"),
        ligne(10, m, "M-" + n + "-10", cutoff, cutoff.minusDays(1), "10"),
        ligne(11, m, "M-" + n + "-11", cutoff, cutoff, "10"),
        ligne(12, m, "m-" + n + "-11", cutoff, cutoff, "10"),
        ligne(13, m, "M-" + n + "-EX", cutoff, cutoff, "10"),
        ligne(14, m, "M-" + n + "-R", cutoff, cutoff, "200"),
        ligne(15, m, "M-" + n + "-R", cutoff, cutoff, "100"));
    JsonNode r = send(ADMIN, "/api/v1/ap/opening-batches", Map.of("cutoff_date", cutoff.toString(), "rows", fichier), status().isOk());
    assertThat(r.get("ok").asBoolean()).isFalse();
    List<String> attendus = List.of(
        "2:Date « 2026-02-30 » illisible",
        "3:Montant « abc » illisible",
        "4:Fournisseur, n° de facture, date et reste dû sont obligatoires",
        "5:Fournisseur « Absent " + n + " » inconnu dans la société",
        "6:Fournisseur « Double " + n + " » ambigu (2 fiches)",
        "7:Le reste dû doit être positif",
        "8:Le montant d'origine est inférieur au reste dû",
        "9:après la date de reprise",
        "10:Échéance antérieure à la date de facture",
        "12:Facture « m-" + n + "-11 » en double dans le fichier",
        "13:Facture « M-" + n + "-EX » déjà saisie dans l'ERP (hors reprise)",
        "14:Facture « M-" + n + "-R » déjà reprise pour 100",
        "15:Facture « M-" + n + "-R » en double dans le fichier");
    assertThat(r.get("anomalies")).hasSize(attendus.size());
    for (int i = 0; i < attendus.size(); i++) {
      String[] e = attendus.get(i).split(":", 2);
      JsonNode a = r.get("anomalies").get(i);
      assertThat(a.get("line").asInt()).isEqualTo(Integer.parseInt(e[0]));
      assertThat(a.get("message").asString()).contains(e[1]);
    }
    assertThat(PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM ap_invoices WHERE invoice_number = 'M-" + n + "-11'"))
        .as("tout ou rien").isZero();

    // V336 : au plus 2 000 lignes par fichier (délai d'une requête dans le nuage) ; un fichier plus grand se découpe.
    List<Map<String, Object>> grand = new java.util.ArrayList<>();
    for (int i = 0; i <= 2000; i++) grand.add(ligne(i + 2, m, "G-" + n + "-" + i, cutoff, cutoff, "1"));
    JsonNode trop = send(ADMIN, "/api/v1/ap/opening-batches", Map.of("cutoff_date", cutoff.toString(), "rows", grand),
        status().isUnprocessableEntity());
    assertThat(trop.get("error").asString()).contains("Au plus 2 000 lignes");
  }

  @Test
  @DisplayName("le rattachement à un lot est refusé hors de la reprise")
  void rattachementReserve() throws Exception {
    String f = UUID.randomUUID().toString(), n = f.substring(0, 6);
    owner("INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + f + "', '" + A + "', 'Garde " + n + "')");
    JsonNode ok = send(ADMIN, "/api/v1/ap/opening-batches", Map.of("cutoff_date", LocalDate.now().toString(),
        "rows", List.of(ligne(1, "Garde " + n, "G-" + n, LocalDate.now(), LocalDate.now(), "100"))), status().isOk());
    String batch = ok.get("batch_id").asString();
    // Un utilisateur (ici en direct, rôle authenticated) ne crée pas une facture rattachée à un lot : sinon elle échapperait
    // à la charge et à l'écriture. Le garde de cycle de vie accepte le brouillon, celui de V330 le refuse.
    org.assertj.core.api.Assertions.assertThatThrownBy(() -> owner("BEGIN;"
        + "SELECT set_config('request.jwt.claims', '{\"sub\":\"" + ADMIN + "\",\"role\":\"authenticated\"}', true);"
        + "SET LOCAL ROLE authenticated;"
        + "INSERT INTO public.ap_invoices (tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount,"
        + " status, approval_status, created_by, opening_batch_id) VALUES ('" + A + "', 'G2-" + n + "', '" + f + "', CURRENT_DATE,"
        + " CURRENT_DATE, 10, 0, 'draft', 'draft', '" + ADMIN + "', '" + batch + "');COMMIT;"))
        .hasMessageContaining("reprise des dettes fournisseurs");
  }
}
