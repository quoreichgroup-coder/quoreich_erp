package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.UUID;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest
class AssetsAcquisitionIT {

  private static final String DATABASE = "qerp_it_assets_acquisition";
  private static final String TENANT = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String BETA = PostgresFixture.BETA_USER;
  private static final String APPROVER = "aaaaaaaa-8182-0000-0000-000000000001";
  private static final String ASSET_ONLY = "aaaaaaaa-8182-0000-0000-000000000002";
  private static final String SUPPLIER = "aaaaaaaa-8182-0000-0000-000000000003";
  private static final ObjectMapper JSON = new ObjectMapper();

  @DynamicPropertySource
  static void database(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void configure() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, TENANT);
    owner("""
        INSERT INTO auth.users (id) VALUES ('%1$s'), ('%2$s') ON CONFLICT DO NOTHING;
        INSERT INTO public.profiles (id, tenant_id, full_name)
        VALUES ('%1$s', '%3$s', 'Approbateur V182'), ('%2$s', '%3$s', 'Saisie immobilisations seule')
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.suppliers (id, tenant_id, name) VALUES ('%4$s', '%3$s', 'Fournisseur V182')
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.gl_accounts (tenant_id, code, name, account_type)
        VALUES ('%3$s', '2441', 'Matériel', 'asset'), ('%3$s', '2442', 'Mobilier', 'asset'),
               ('%3$s', '2844', 'Amortissements', 'asset'), ('%3$s', '6813', 'Dotation', 'expense')
        ON CONFLICT (tenant_id, code) DO NOTHING;
        DELETE FROM public.ap_approval_thresholds WHERE tenant_id = '%3$s';
        INSERT INTO public.ap_general_settings (tenant_id, po_required, three_way_match)
        VALUES ('%3$s', 'optional', false)
        ON CONFLICT (tenant_id) DO UPDATE SET po_required = 'optional', three_way_match = false;
        """.formatted(APPROVER, ASSET_ONLY, TENANT, SUPPLIER));
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", TENANT, APPROVER, "accountant", TENANT,
        ASSET_ONLY, "asset_clerk", TENANT, BETA, "admin", PostgresFixture.BETA_TENANT);
  }

  @Test
  void defaultsFromCategoryAndSkipsExistingCodes() throws Exception {
    String category = category("2441");
    String next = query(ADMIN, "SELECT coalesce((SELECT c.next_number FROM document_counters c WHERE c.tenant_id = '" + TENANT
        + "' AND c.doc_type = 'asset' AND c.period = 'ALL'), 1)::text");
    String reserved = "IMM-%06d".formatted(Integer.parseInt(next));
    assertThat(manualAsset(category, "'" + reserved + "'")).isEqualTo(reserved + " 48 declining_balance");
    assertThat(manualAsset(category, "'   '")).isEqualTo("IMM-%06d 48 declining_balance".formatted(Integer.parseInt(next) + 1));
    assertThat(manualAsset(category, "NULL")).isEqualTo("IMM-%06d 48 declining_balance".formatted(Integer.parseInt(next) + 2));
  }

  @Test
  void copiesPostedForeignCurrencyLineOnceWithoutPostingAgain() throws Exception {
    Source source = invoice("2441", true);
    String category = category("2441");
    String wrongCategory = category("2442");
    assertThatThrownBy(() -> allocate(ADMIN, source, category)).hasMessageContaining("indisponible");
    approve(source);
    var listed = JSON.readTree(query(ADMIN, "SELECT list_asset_acquisition_sources()::text")).valueStream()
        .filter(row -> row.path("line_id").asString().equals(source.line())).findFirst().orElseThrow();
    assertThat(listed.path("acquisition_cost").asDouble()).isEqualTo(54000);
    assertThat(listed.path("currency").asString()).isEqualTo("XOF");
    assertThat(listed.path("quantity").asDouble()).isEqualTo(2);
    assertThatThrownBy(() -> allocate(ADMIN, source, wrongCategory)).hasMessageContaining("Catégorie");
    assertThatThrownBy(() -> allocate(BETA, source, category)).hasMessageContaining("indisponible");
    assertThatThrownBy(() -> query(ASSET_ONLY, "SELECT list_asset_acquisition_sources()::text")).hasMessageContaining("montants des immobilisations");
    assertThatThrownBy(() -> allocate(ASSET_ONLY, source, category)).hasMessageContaining("fournisseurs");
    assertThat(query(BETA, "SELECT list_asset_acquisition_sources()::text")).doesNotContain(source.line());

    String journalCount = journalCount();
    String assetId;
    try (var workers = Executors.newFixedThreadPool(2)) {
      var first = workers.submit(() -> allocate(ADMIN, source, category));
      var duplicate = workers.submit(() -> allocate(ADMIN, source, category));
      assetId = first.get();
      assertThat(duplicate.get()).isEqualTo(assetId);
    }
    var sourcePosting = JSON.readTree(query(ADMIN, "SELECT asset_source_posting(a)::text FROM assets a WHERE a.id = '" + assetId + "'"));
    assertThat(sourcePosting.path("status").asString()).isEqualTo("posted");
    assertThat(sourcePosting.path("piece_number").asString()).isNotBlank();
    assertThat(query(ASSET_ONLY, "SELECT (asset_source_posting(a) IS NULL)::text FROM assets a WHERE a.id = '" + assetId + "'"))
        .as("sans accès AP, aucune métadonnée source").isEqualTo("true");
    assertThat(query(BETA, "SELECT (asset_source_posting(jsonb_populate_record(NULL::assets, jsonb_build_object('id', '" + assetId + "'))) IS NULL)::text"))
        .as("un argument composite fabriqué ne contourne pas la société").isEqualTo("true");

    assertThat(query(ADMIN, """
        SELECT a.name || ' / ' || a.acquisition_cost || ' / ' || a.acquisition_date || ' / '
          || a.in_service_date || ' / ' || a.useful_life_months || ' / ' || a.depreciation_method
        FROM assets a WHERE a.id = '%s'
        """.formatted(assetId))).isEqualTo("Équipement de bureau / 54000.00 / 2042-06-07 / 2042-06-07 / 48 / declining_balance");
    assertThat(journalCount()).isEqualTo(journalCount);
    assertThat(query(ADMIN, "SELECT list_asset_acquisition_sources()::text")).doesNotContain(source.line());
    assertThat(query(ADMIN, "SELECT count(*)::text FROM asset_acquisition_events WHERE asset_id = '" + assetId + "'")).isEqualTo("1");
    assertThatThrownBy(() -> query(ADMIN, "UPDATE assets SET name = 'Other description' WHERE id = '" + assetId + "' RETURNING id::text"))
        .isInstanceOfSatisfying(SQLException.class, failure -> assertThat(failure.getSQLState()).isEqualTo("QG025"));
    assertThatThrownBy(() -> query(ADMIN, "UPDATE assets SET in_service_date = '2042-06-06' WHERE id = '" + assetId + "' RETURNING id::text"))
        .hasMessageContaining("mise en service");
    Source draft = invoice("2441", false);
    assertThatThrownBy(() -> query(ADMIN, "UPDATE ap_invoice_lines SET invoice_id = '" + draft.invoice()
        + "', line_no = 2 WHERE id = '" + source.line() + "' RETURNING id::text")).hasMessageContaining("immobilisation");
  }

  @Test
  void offersAnAuditedCancellationBeforeSourceReversalAndRejectsFutureActivation() throws Exception {
    Source source = invoice("2441", false);
    approve(source);
    String assetId = allocate(ADMIN, source, category("2441"));
    String journalCount = journalCount();
    assertThatThrownBy(() -> reverseFromLedger(source)).hasMessageContaining("une facture fournisseur");
    assertThatThrownBy(() -> reverse(source)).hasMessageContaining("immobilisation");
    assertThatThrownBy(() -> query(ADMIN, """
        UPDATE journal_entries SET status = 'consolidated' WHERE id = (
          SELECT i.journal_entry_id FROM ap_invoices i WHERE i.id = '%s'
        ) RETURNING id::text
        """.formatted(source.invoice()))).hasMessageContaining("immobilisation");
    assertThatThrownBy(() -> cancel(assetId, "'   '")).hasMessageContaining("Motif");
    assertThatThrownBy(() -> executeAsApi(ADMIN, "DELETE FROM assets WHERE id = '" + assetId + "'"))
        .hasMessageContaining("permission denied");
    cancel(assetId, "'Erreur de catégorie'");
    assertThat(journalCount()).isEqualTo(journalCount);
    assertThat(query(ADMIN, "SELECT list_asset_acquisition_sources()::text")).contains(source.line());
    assertThat(query(ADMIN, """
        SELECT string_agg(event_type || ' ' || coalesce(reason, ''), ' / ' ORDER BY event_type DESC)
        FROM asset_acquisition_events WHERE asset_id = '%s'
        """.formatted(assetId))).isEqualTo("created  / cancelled Erreur de catégorie");
    assertThatThrownBy(() -> query(ADMIN, "UPDATE asset_acquisition_events SET reason = 'effacé' RETURNING asset_id::text"))
        .isInstanceOf(SQLException.class);
    reverse(source);
    assertThat(query(ADMIN, "SELECT list_asset_acquisition_sources()::text")).doesNotContain(source.line());
    assertThatThrownBy(() -> allocate(ADMIN, source, category("2441"))).hasMessageContaining("indisponible");
  }

  @Test
  void reclassesTheReceiptAccrualWhenTheLineWasReceivedWithGrni() throws Exception {
    String po = UUID.randomUUID().toString();
    String poLine = UUID.randomUUID().toString();
    String receipt = UUID.randomUUID().toString();
    owner("""
        INSERT INTO procurement_settings (tenant_id, grni_on_receipt) VALUES ('%1$s', true)
        ON CONFLICT (tenant_id) DO UPDATE SET grni_on_receipt = true;
        INSERT INTO purchase_orders (id, tenant_id, supplier_id, status, created_by)
        VALUES ('%2$s', '%1$s', '%3$s', 'approved', '%4$s');
        INSERT INTO po_lines (id, po_id, description, quantity, unit_cost) VALUES ('%5$s', '%2$s', 'Groupe électrogène', 1, 50000);
        INSERT INTO goods_receipts (id, tenant_id, gr_number, po_id, receipt_date, received_by)
        VALUES ('%6$s', '%1$s', 'REC-V260-%7$s', '%2$s', '2042-06-05', '%4$s');
        INSERT INTO gr_lines (gr_id, po_line_id, quantity_received) VALUES ('%6$s', '%5$s', 1);
        UPDATE goods_receipts SET status = 'completed' WHERE id = '%6$s';
        """.formatted(TENANT, po, SUPPLIER, ADMIN, poLine, receipt, receipt.substring(0, 6)));
    try {
      Source source = invoice("2441", false, "1", "50000", "0", po, poLine);
      String category = category("2441");
      approve(source);
      assertThat(query(ADMIN, "SELECT grni_cleared::text FROM ap_invoice_lines WHERE id = '" + source.line() + "'"))
          .as("la facture solde le 408 : la classe 2 n'est pas débitée").isEqualTo("50000.00");
      var listed = JSON.readTree(query(ADMIN, "SELECT list_asset_acquisition_sources()::text")).valueStream()
          .filter(row -> row.path("line_id").asString().equals(source.line())).findFirst().orElseThrow();
      assertThat(listed.path("grni_cleared").asDouble()).isEqualTo(50000);

      String asset = allocate(ADMIN, source, category);
      String reclass = query(ADMIN, "SELECT source_reclass_entry_id::text FROM assets WHERE id = '" + asset + "'");
      assertThat(reclass).isNotNull();
      assertThat(query(ADMIN, """
          SELECT string_agg(g.code || ':' || jl.debit || '/' || jl.credit, ' ' ORDER BY jl.debit DESC)
          FROM journal_lines jl JOIN gl_accounts g ON g.id = jl.account_id WHERE jl.entry_id = '%s'
          """.formatted(reclass))).isEqualTo("2441:50000.00/0.00 601:0.00/50000.00");
      assertThat(query(ADMIN, "SELECT entry_date || ' ' || status FROM journal_entries WHERE id = '" + reclass + "'"))
          .isEqualTo("2042-06-07 posted");
      assertThat(query(ADMIN, "SELECT acquisition_cost::text FROM assets WHERE id = '" + asset + "'")).isEqualTo("50000.00");
      assertThatThrownBy(() -> query(ADMIN, "SELECT reverse_journal_entry('" + reclass + "', '2042-06-09', 'Hors circuit')::text"))
          .hasMessageContaining("immobilisation");

      cancel(asset, "'Erreur de compte'");
      assertThat(query(ADMIN, "SELECT status FROM journal_entries WHERE id = '" + reclass + "'")).isEqualTo("reversed");
      assertThat(query(ADMIN, "SELECT count(*)::text FROM assets WHERE source_ap_invoice_line_id = '" + source.line() + "'")).isEqualTo("0");
    } finally {
      owner("UPDATE procurement_settings SET grni_on_receipt = false WHERE tenant_id = '" + TENANT + "'");
    }
  }

  @Test
  void createsOneAssetPerUnitOnRequestAndCancelsThemTogether() throws Exception {
    Source source = invoice("2441", false, "3", "33.335", "0", null, null);
    String category = category("2441");
    approve(source);
    String net = query(ADMIN, "SELECT net_amount::text FROM ap_invoice_lines WHERE id = '" + source.line() + "'");

    var created = JSON.readTree(query(ADMIN, "SELECT create_asset_from_ap_line('" + source.line() + "', '" + category
        + "', NULL, true)::text"));
    assertThat(created.path("assets").size()).isEqualTo(3);
    assertThat(query(ADMIN, """
        SELECT string_agg(a.name, ' | ' ORDER BY a.source_unit_no) || ' = ' || sum(a.acquisition_cost)
        FROM assets a WHERE a.source_ap_invoice_line_id = '%s'
        """.formatted(source.line()))).isEqualTo(
        "Équipement de bureau (1/3) | Équipement de bureau (2/3) | Équipement de bureau (3/3) = " + net);
    assertThat(query(ADMIN, "SELECT count(*)::text FROM assets WHERE source_ap_invoice_line_id = '" + source.line()
        + "' AND source_reclass_entry_id IS NOT NULL")).as("pas de FNP, pas de reclassement").isEqualTo("0");
    assertThat(query(ADMIN, "SELECT create_asset_from_ap_line('" + source.line() + "', '" + category + "', NULL, true)->>'id'"))
        .as("rejouer la même demande renvoie les unités créées").isEqualTo(created.path("id").asString());
    assertThatThrownBy(() -> allocate(ADMIN, source, category)).hasMessageContaining("déjà utilisée");

    cancel(created.path("assets").get(1).path("id").asString(), "'Saisie en double'");
    assertThat(query(ADMIN, "SELECT count(*)::text FROM assets WHERE source_ap_invoice_line_id = '" + source.line() + "'")).isEqualTo("0");
    assertThat(query(ADMIN, "SELECT count(*)::text FROM asset_acquisition_events WHERE source_ap_invoice_line_id = '"
        + source.line() + "' AND event_type = 'cancelled'")).isEqualTo("3");

    Source single = invoice("2441", false, "1", "500", "0", null, null);
    approve(single);
    assertThatThrownBy(() -> query(ADMIN, "SELECT create_asset_from_ap_line('" + single.line() + "', '" + category
        + "', NULL, true)::text")).hasMessageContaining("quantité entière");
  }

  @Test
  void refusesCancellationAfterDepreciation() throws Exception {
    Source source = invoice("2441", false);
    approve(source);
    String assetId = allocate(ADMIN, source, category("2441"));
    query(ADMIN, "SELECT run_depreciation('2042-06')::text");
    assertThatThrownBy(() -> cancel(assetId, "'Correction'")).hasMessageContaining("dotation");
    query(ADMIN, "SELECT reverse_last_depreciation('Recalcul des dotations')::text");
    assertThat(query(ADMIN, "SELECT count(*)::text FROM depreciation_entries WHERE asset_id = '" + assetId + "'")).isEqualTo("0");
    assertThatThrownBy(() -> cancel(assetId, "'Correction après contre-passation'")).hasMessageContaining("dotation");
    assertThat(query(ADMIN, "SELECT count(*)::text FROM asset_acquisition_events WHERE asset_id = '" + assetId + "' AND event_type = 'cancelled'"))
        .isEqualTo("0");
  }

  @Test
  void refusesCancellationWhileAnAttachmentUsesTheAsset() throws Exception {
    Source source = invoice("2441", false);
    approve(source);
    String assetId = allocate(ADMIN, source, category("2441"));
    owner("""
        INSERT INTO public.document_attachments (tenant_id, doc_type, doc_id, file_name, mime_type, size_bytes, storage_path, uploaded_by)
        VALUES ('%1$s', 'asset', '%2$s', 'fiche.pdf', 'application/pdf', 100, 'assets/%2$s/fiche.pdf', '%3$s')
        """.formatted(TENANT, assetId, ADMIN));
    assertThatThrownBy(() -> cancel(assetId, "'Facture à contre-passer'")).hasMessageContaining("pièce jointe");
    assertThat(query(ADMIN, "SELECT count(*)::text FROM assets WHERE id = '" + assetId + "'")).isEqualTo("1");
  }

  @Test
  void keepsConsolidatedSourceAndItsReversalLinked() throws Exception {
    Source source = invoice("2441", false);
    approve(source);
    String original = query(ADMIN, "SELECT i.journal_entry_id::text FROM ap_invoices i WHERE i.id = '" + source.invoice() + "'");
    String grouped = UUID.randomUUID().toString();
    // AP normally keeps the supplier open item detailed. Reproduce the V165 link shape
    // here to exercise reversal of an original whose debit has already been grouped.
    owner("""
        INSERT INTO public.journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by)
        VALUES ('%1$s', '%2$s', 'V182-CONS-%1$s', '2042-06-07', 'Écriture regroupée', 'ap_invoice', 'draft', '%3$s');
        INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
        SELECT '%1$s', jl.account_id, jl.debit, jl.credit, jl.description FROM public.journal_lines jl WHERE jl.entry_id = '%4$s';
        UPDATE public.journal_entries SET status = 'posted' WHERE id = '%1$s';
        INSERT INTO public.gl_transfer_links (consolidated_entry_id, source_entry_id, tenant_id) VALUES ('%1$s', '%4$s', '%2$s');
        UPDATE public.journal_entries SET status = 'consolidated' WHERE id = '%4$s';
        """.formatted(grouped, TENANT, ADMIN, original));

    String category = category("2441");
    String assetId = allocate(ADMIN, source, category);
    assertThat(JSON.readTree(query(ADMIN, "SELECT asset_source_posting(a)::text FROM assets a WHERE a.id = '" + assetId + "'"))
        .path("journal_entry_id").asString()).as("statut effectif de la pièce regroupée").isEqualTo(grouped);
    assertThatThrownBy(() -> reverse(source)).hasMessageContaining("immobilisation");
    cancel(assetId, "'Facture à contre-passer'");
    reverse(source);
    assertThat(query(ADMIN, "SELECT (x.reversal_entry_id IS NOT NULL)::text FROM gl_transfer_links x WHERE x.source_entry_id = '" + original + "'"))
        .isEqualTo("true");
    assertThatThrownBy(() -> allocate(ADMIN, source, category)).hasMessageContaining("indisponible");
  }

  @Test
  void excludesPostedExpenseAndPendingTransfer() throws Exception {
    Source expense = invoice("601", false);
    approve(expense);
    assertThat(query(ADMIN, "SELECT list_asset_acquisition_sources()::text")).doesNotContain(expense.line());
    try {
      owner("INSERT INTO public.gl_transfer_settings (tenant_id, module_code, timing) VALUES ('" + TENANT + "', 'AP', 'on_request')"
          + " ON CONFLICT (tenant_id, module_code) DO UPDATE SET timing = 'on_request'");
      Source pending = invoice("2441", false);
      approve(pending);
      assertThat(query(ADMIN, "SELECT list_asset_acquisition_sources()::text")).doesNotContain(pending.line());
      assertThatThrownBy(() -> allocate(ADMIN, pending, category("2441"))).hasMessageContaining("indisponible");
      reverse(pending);
      // V497 : annulée à une autre date, la facture et son annulation attendent toutes les deux et partent ensemble.
      String jour = query(ADMIN, "SELECT max(entry_date)::text FROM journal_entries WHERE status = 'pending' AND tenant_id = '" + TENANT + "'");
      if (jour != null) {
        query(ADMIN, "SELECT transfer_gl_snapshot('AP', '" + jour + "', gl_transfer_snapshot('AP', '" + jour + "') ->> 'token')::text");
      }
    } finally {
      owner("UPDATE public.gl_transfer_settings SET timing = 'on_post' WHERE tenant_id = '" + TENANT + "' AND module_code = 'AP'");
    }
  }

  private static String category(String account) throws SQLException {
    return query(ADMIN, """
        INSERT INTO asset_categories (tenant_id, name, depreciation_method, useful_life_years,
          gl_asset_account_id, gl_depreciation_account_id, gl_expense_account_id)
        VALUES ('%1$s', 'V182 - %3$s', 'declining_balance', 4,
          (SELECT g.id FROM gl_accounts g WHERE g.tenant_id = '%1$s' AND g.code = '%2$s'),
          (SELECT g.id FROM gl_accounts g WHERE g.tenant_id = '%1$s' AND g.code = '2844'),
          (SELECT g.id FROM gl_accounts g WHERE g.tenant_id = '%1$s' AND g.code = '6813'))
        RETURNING id::text
        """.formatted(TENANT, account, UUID.randomUUID()));
  }

  private static String manualAsset(String category, String requestedCode) throws SQLException {
    return query(ADMIN, """
        INSERT INTO assets (tenant_id, name, category_id, acquisition_date, acquisition_cost, asset_code, created_by)
        VALUES ('%s', 'Création hors facture', '%s', '2042-06-07', 150, %s, auth.uid())
        RETURNING asset_code || ' ' || useful_life_months || ' ' || depreciation_method
        """.formatted(TENANT, category, requestedCode));
  }

  private static Source invoice(String account, boolean fx) throws SQLException {
    return invoice(account, fx, "2", "60", "10", null, null);
  }

  private static Source invoice(String account, boolean fx, String quantity, String price, String discount,
      String po, String poLine) throws SQLException {
    String invoice = query(ADMIN, """
        INSERT INTO ap_invoices (tenant_id, invoice_number, supplier_id, po_id, invoice_date, due_date, approval_status,
          currency, exchange_rate, created_by)
        VALUES ('%s', 'V182-%s', '%s', %s, '2042-06-07', '2042-07-07', 'draft', %s, %s, auth.uid())
        RETURNING id::text
        """.formatted(TENANT, UUID.randomUUID(), SUPPLIER, po == null ? "NULL" : "'" + po + "'",
            fx ? "'EUR'" : "NULL", fx ? "500" : "NULL"));
    String line = query(ADMIN, """
        INSERT INTO ap_invoice_lines (tenant_id, invoice_id, line_no, po_line_id, description, quantity, unit_price, discount_pct, expense_account_id)
        VALUES ('%1$s', '%2$s', 1, %4$s, 'Équipement de bureau', %5$s, %6$s, %7$s,
          (SELECT g.id FROM gl_accounts g WHERE g.tenant_id = '%1$s' AND g.code = '%3$s'))
        RETURNING id::text
        """.formatted(TENANT, invoice, account, poLine == null ? "NULL" : "'" + poLine + "'", quantity, price, discount));
    return new Source(invoice, line);
  }

  private static void approve(Source source) throws SQLException {
    query(ADMIN, "SELECT ap_invoice_submit('" + source.invoice() + "')::text");
    query(APPROVER, "SELECT ap_invoice_decide((SELECT id FROM ap_invoice_approvals WHERE invoice_id = '" + source.invoice()
        + "' AND status = 'pending' ORDER BY level_order LIMIT 1), true, 'Bon à payer')::text");
  }

  private static String allocate(String user, Source source, String category) throws SQLException {
    return query(user, "SELECT create_asset_from_ap_line('" + source.line() + "', '" + category + "')->>'id'");
  }

  // V425 : la voie publique du grand livre refuse l'écriture d'une facture fournisseur (QG040) ; le module la
  // contre-passe par la fonction interne, où le contrôle des immobilisations (trigger sur le statut) s'applique.
  private static void reverse(Source source) throws SQLException {
    query(ADMIN, "SELECT qerp_module_internal.reverse_journal_entry((SELECT i.journal_entry_id FROM ap_invoices i WHERE i.id = '"
        + source.invoice() + "'), '2042-06-09', 'Correction')::text");
  }

  private static void reverseFromLedger(Source source) throws SQLException {
    query(ADMIN, "SELECT reverse_journal_entry((SELECT i.journal_entry_id FROM ap_invoices i WHERE i.id = '" + source.invoice()
        + "'), '2042-06-09', 'Correction')::text");
  }

  private static void cancel(String asset, String reason) throws SQLException {
    query(ADMIN, "SELECT cancel_asset_acquisition('" + asset + "', " + reason + ")::text");
  }

  private static String journalCount() throws SQLException {
    return query(ADMIN, "SELECT count(*)::text FROM journal_entries");
  }

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }

  private static String query(String user, String sql) throws SQLException {
    // This suite also performs raw SQL fixture setup and observation; dedicated access tests
    // retain qerp_api to verify that financial tables stay revoked from authenticated users.
    try (var connection = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)) {
      connection.setAutoCommit(false);
      try (var claims = connection.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + user + "\",\"role\":\"authenticated\"}");
        claims.execute();
      }
      try (var statement = connection.createStatement(); var rows = statement.executeQuery(sql)) {
        String result = rows.next() ? rows.getString(1) : null;
        connection.commit();
        return result;
      } catch (SQLException error) {
        connection.rollback();
        throw error;
      }
    }
  }

  private static void executeAsApi(String user, String sql) throws SQLException {
    try (var connection = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      connection.setAutoCommit(false);
      try (var claims = connection.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + user + "\",\"role\":\"authenticated\"}");
        claims.execute();
      }
      try (var statement = connection.createStatement()) {
        statement.execute(sql);
        connection.commit();
      } catch (SQLException error) {
        connection.rollback();
        throw error;
      }
    }
  }

  private record Source(String invoice, String line) {}
}
