package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.quoreich.qerp.tenant.TenantContextHolder;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/** Business invariants reproduced against V165, in an isolated fixture database only. */
@SpringBootTest
@AutoConfigureMockMvc
class InventoryIntegrityIT {
  private static final String DATABASE = "qerp_it_inventory_integrity";
  private String tenant;
  private String actor;
  @Autowired private MockMvc mvc;

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    tenant = UUID.randomUUID().toString();
    actor = UUID.randomUUID().toString();
    owner("INSERT INTO tenants(id,name,currency) VALUES ('" + tenant + "','Stock integrity','EUR');"
        + "INSERT INTO auth.users(id) VALUES ('" + actor + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + actor + "','" + tenant + "','Stock controller')");
    PostgresFixture.completeCompanyFixture(DATABASE, tenant);
    PostgresFixture.applySyscohada(DATABASE, tenant);
    PostgresFixture.grantRoles(DATABASE, actor, "admin", tenant);
    owner("UPDATE inventory_settings SET auto_je_on_movement=false,negative_stock_allowed=false WHERE tenant_id='" + tenant + "'");
    TenantContextHolder.clear();
  }

  @Test
  @DisplayName("a transfer cannot take stock belonging to another depot")
  void transferChecksSourceDepotAndRollsBackBothLegs() throws Exception {
    String item = item(), from = warehouse("standard"), to = warehouse("standard");
    adjustment(item, from, 2, 100, "2020-01-01");
    adjustment(item, to, 8, 100, "2020-01-01");
    assertThatThrownBy(() -> asUser("SELECT transfer_stock('" + item + "','" + from + "','" + to + "',5,NULL)::text"))
        .isInstanceOf(SQLException.class).hasMessageContaining("Stock insuffisant");
    assertThat(text("SELECT trim_scale(quantity_on_hand) FROM items WHERE id='" + item + "'" )).isEqualTo("10");
    assertThat(text("SELECT count(*) FROM stock_movements WHERE item_id='" + item + "' AND movement_type LIKE 'transfer%'" )).isEqualTo("0");
    assertThat(quantity(item, from)).isEqualTo("2");
    assertThat(quantity(item, to)).isEqualTo("8");
  }

  @Test
  void negativeAdjustmentChecksItsDepot() throws Exception {
    String item = item(), from = warehouse("standard"), other = warehouse("standard");
    adjustment(item, from, 2, 100, "2020-01-01");
    adjustment(item, other, 8, 100, "2020-01-01");
    assertThatThrownBy(() -> adjustment(item, from, -3, 0, "2020-01-02"))
        .isInstanceOf(SQLException.class).hasMessageContaining("Stock insuffisant");
    assertThat(quantity(item, from)).isEqualTo("2");
  }

  @Test
  void adjustmentWithoutDepotCannotConsumeStockAllocatedElsewhere() throws Exception {
    String item = item(), warehouse = warehouse("standard");
    adjustment(item, null, 2, 100, "2020-01-01");
    adjustment(item, warehouse, 8, 100, "2020-01-01");
    assertThatThrownBy(() -> adjustment(item, null, -3, 0, "2020-01-02"))
        .isInstanceOf(SQLException.class).hasMessageContaining("Stock insuffisant");
    assertThat(text("SELECT trim_scale(quantity_on_hand) FROM items WHERE id='" + item + "'" )).isEqualTo("10");
    assertThat(quantity(item, warehouse)).isEqualTo("8");
  }

  @Test
  void legacyDepotCountComparesOnlyThatDepot() throws Exception {
    String item = item(), from = warehouse("standard"), other = warehouse("standard"), count = UUID.randomUUID().toString();
    adjustment(item, from, 3, 100, "2020-01-01");
    adjustment(item, other, 7, 100, "2020-01-01");
    owner("INSERT INTO inventory_counts(id,tenant_id,count_number,warehouse_id,created_by) VALUES ('" + count + "','" + tenant
        + "','COUNT','" + from + "','" + actor + "'); INSERT INTO inventory_count_lines(count_id,item_id,counted_qty) VALUES ('"
        + count + "','" + item + "',3)");
    asUser("SELECT post_inventory_count('" + count + "')::text");
    assertThat(text("SELECT trim_scale(expected_qty) FROM inventory_count_lines WHERE count_id='" + count + "'" )).isEqualTo("3");
    assertThat(text("SELECT count(*) FROM stock_movements WHERE reference_id='" + count + "'" )).isEqualTo("0");
    assertThat(quantity(item, from)).isEqualTo("3");
    assertThat(text("SELECT trim_scale(quantity_on_hand) FROM items WHERE id='" + item + "'" )).isEqualTo("10");
  }

  @Test
  void transferPreservesFifoValueAndOriginalLayerAge() throws Exception {
    String item = item(), from = warehouse("standard"), to = warehouse("standard");
    adjustment(item, from, 1, 100, "2020-01-01");
    adjustment(item, from, 1, 200, "2020-06-01");
    asUser("SELECT transfer_stock('" + item + "','" + from + "','" + to + "',1,'Internal move')::text");
    assertThat(text("SELECT trim_scale(quantity_on_hand)||'/'||trim_scale(average_cost) FROM items WHERE id='" + item + "'" )).isEqualTo("2/150");
    assertThat(text("SELECT trim_scale(sum(qty_remaining*cost_in)) FROM stock_valuation_layers WHERE item_id='" + item + "'" )).isEqualTo("300");
    assertThat(text("SELECT layer_date||'/'||trim_scale(cost_in)||'/'||trim_scale(qty_remaining) FROM stock_valuation_layers WHERE item_id='"
        + item + "' AND warehouse_id='" + to + "' AND qty_remaining>0" )).isEqualTo("2020-01-01/100/1");
  }

  @Test
  void transferSharesOneReferenceAndReclassificationEntryBetweenItsLegs() throws Exception {
    String item = item(), from = warehouse("transit"), to = warehouse("standard");
    adjustment(item, from, 2, 150, "2020-01-01");
    owner("UPDATE inventory_settings SET auto_je_on_movement=true WHERE tenant_id='" + tenant + "'");
    asUser("SELECT transfer_stock('" + item + "','" + from + "','" + to + "',1,NULL)::text");
    assertThat(text("SELECT count(*)||'/'||count(DISTINCT reference_id)||'/'||count(reference_id)||'/'||count(DISTINCT journal_entry_id)||'/'||count(journal_entry_id)"
        + " FROM stock_movements WHERE item_id='" + item + "' AND reference_type='stock_transfer'" )).isEqualTo("2/1/2/1/2");
    assertThat(text("SELECT string_agg(g.code||':'||trim_scale(l.debit)||'/'||trim_scale(l.credit),' ' ORDER BY g.code) FROM journal_lines l"
        + " JOIN gl_accounts g ON g.id=l.account_id WHERE l.entry_id=(SELECT journal_entry_id FROM stock_movements WHERE item_id='"
        + item + "' AND movement_type='transfer_out')" )).isEqualTo("311:150/0 381:0/150");
  }

  @Test
  void concurrentReceiptCannotLeaveAnAdjustmentWithTheOldAverageCost() throws Exception {
    String item = item(), warehouse = warehouse("standard");
    adjustment(item, warehouse, 10, 100, "2020-01-01");
    try (Connection inbound = userConnection(); Connection outboundConnection = userConnection();
         var executor = Executors.newSingleThreadExecutor()) {
      try {
        String outboundPid = query(outboundConnection, "SELECT pg_backend_pid()");
        query(outboundConnection, "SELECT set_config('lock_timeout','15s',true)");
        query(inbound, adjustmentSql(item, warehouse, 10, 300, "2020-01-02"));
        var outbound = executor.submit(() -> {
          String movement = query(outboundConnection, adjustmentSql(item, warehouse, -1, 0, "2020-01-03"));
          outboundConnection.commit();
          return movement;
        });
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (!"true".equals(text("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=" + outboundPid + " AND NOT granted)::text"))) {
          if (outbound.isDone()) throw new AssertionError("The concurrent adjustment completed before its stock lock: " + outbound.get());
          if (System.nanoTime() >= deadline) throw new AssertionError("The concurrent adjustment never reached its stock lock (pid=" + outboundPid + ")");
          Thread.sleep(20);
        }
        inbound.commit();
        String movement = outbound.get(10, TimeUnit.SECONDS);
        assertThat(text("SELECT trim_scale(unit_cost) FROM stock_movements WHERE id='" + movement + "'" )).isEqualTo("200");
      } finally {
        // Release the inbound lock before ExecutorService.close waits for the worker, including on a failed assertion.
        inbound.rollback();
      }
    }
  }

  @Test
  void capitalizedCostsIncreaseTheRemainingReceiptLayersOnly() throws Exception {
    String item = item(), warehouse = warehouse("standard"), supplier = UUID.randomUUID().toString();
    String po = UUID.randomUUID().toString(), gr = UUID.randomUUID().toString(), file = UUID.randomUUID().toString();
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('" + supplier + "','" + tenant + "','Supplier');"
        + "INSERT INTO purchase_orders(id,tenant_id,po_number,supplier_id,order_date,status,created_by) VALUES ('" + po + "','" + tenant
        + "','PO','" + supplier + "','2020-01-01','approved','" + actor + "');"
        + "INSERT INTO po_lines(po_id,item_id,description,quantity,unit_cost) VALUES ('" + po + "','" + item + "','Goods',10,100);"
        + "INSERT INTO goods_receipts(id,tenant_id,gr_number,po_id,warehouse_id,receipt_date,received_by) VALUES ('" + gr + "','" + tenant
        + "','GR','" + po + "','" + warehouse + "','2020-01-02','" + actor + "');"
        + "INSERT INTO gr_lines(gr_id,po_line_id,item_id,quantity_received) SELECT '" + gr + "',id,item_id,quantity FROM po_lines WHERE po_id='" + po + "';"
        + "UPDATE goods_receipts SET status='completed' WHERE id='" + gr + "';"
        + "INSERT INTO import_files(id,tenant_id,supplier_id,created_by) VALUES ('" + file + "','" + tenant + "','" + supplier + "','" + actor + "');"
        + "INSERT INTO import_file_orders(import_file_id,po_id) VALUES ('" + file + "','" + po + "');"
        + "INSERT INTO import_file_costs(import_file_id,cost_type_id,amount) SELECT '" + file + "',id,1000 FROM landed_cost_types WHERE tenant_id='" + tenant + "' AND code='FRET'");
    adjustment(item, warehouse, -4, 0, "2020-01-03");
    String result = asUser("SELECT allocate_import_costs('" + file + "','2020-01-04')::text");
    assertThat(result).contains("\"to_stock\": 600", "\"to_expense\": 400");
    assertThat(text("SELECT trim_scale(quantity_on_hand*average_cost) FROM items WHERE id='" + item + "'" )).isEqualTo("1200");
    assertThat(text("SELECT trim_scale(sum(qty_remaining*cost_in)) FROM stock_valuation_layers WHERE item_id='" + item + "'" )).isEqualTo("1200");
    assertThat(text("SELECT min(layer_date) FROM stock_valuation_layers WHERE item_id='" + item + "' AND qty_remaining>0" )).isEqualTo("2020-01-02");
  }

  @Test
  void valuationRetainsAnExplicitUnallocatedBalance() throws Exception {
    String item = item(), warehouse = warehouse("standard");
    adjustment(item, null, 7, 100, "2020-01-01");
    adjustment(item, warehouse, 3, 100, "2020-01-01");
    assertThat(text("SELECT trim_scale(sum(quantity_on_hand)) FROM stock_valuation_view WHERE item_id='" + item + "'" )).isEqualTo("10");
    assertThat(text("SELECT trim_scale(quantity_on_hand) FROM stock_valuation_view WHERE item_id='" + item + "' AND warehouse_id IS NULL" )).isEqualTo("7");
  }

  @Test
  void stockDetailReadsPreserveDecimalTextOnBothEndpoints() throws Exception {
    String item = item(), warehouse = warehouse("standard");
    String cost = "9007199254740993.01";
    asUser("SELECT create_stock_adjustment('" + item + "','" + warehouse + "',1.01," + cost
        + ",'2020-01-01','Exact stock projection')::text");
    String stockValue = text("SELECT stock_value::text FROM stock_valuation_view WHERE item_id='" + item + "' AND warehouse_id='" + warehouse + "'");
    String average = text("SELECT average_cost::text FROM stock_valuation_view WHERE item_id='" + item + "' AND warehouse_id='" + warehouse + "'");
    String movementValue = text("SELECT total_value::text FROM stock_movements WHERE item_id='" + item + "'");
    assertThat(movementValue).startsWith("9097271247288402.94");

    mvc.perform(get("/api/v1/inventory/movements").param("all", "true").param("itemId", item)
        .with(jwt().jwt(b -> b.subject(actor))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].quantity_exact").value("1.01"))
        .andExpect(jsonPath("$[0].unit_cost_exact").value(cost))
        .andExpect(jsonPath("$[0].total_value_exact").value(movementValue));
    String position = "$[?(@.item_id == '" + item + "' && @.warehouse_id == '" + warehouse + "')]";
    mvc.perform(get("/api/v1/inventory/views/valuation").with(jwt().jwt(b -> b.subject(actor))))
        .andExpect(status().isOk())
        .andExpect(jsonPath(position + ".quantity_on_hand_exact").value("1.01"))
        .andExpect(jsonPath(position + ".average_cost_exact").value(average))
        .andExpect(jsonPath(position + ".stock_value_exact").value(stockValue));
  }

  @Test
  void residualStockOfAnInactiveItemIsValuedWithoutCountingItAsActive() throws Exception {
    String active = item(), inactive = item(), warehouse = warehouse("standard");
    adjustment(active, warehouse, 1, 100, "2020-01-01");
    owner("UPDATE items SET status='inactive' WHERE id='" + inactive + "'");
    // Reconstitute a historical balance that predates the archive guard.
    owner("UPDATE items SET quantity_on_hand=1,average_cost=200 WHERE id='" + inactive + "';"
        + "INSERT INTO stock_valuation_layers(tenant_id,item_id,warehouse_id,layer_date,qty_in,cost_in,qty_remaining)"
        + " VALUES ('" + tenant + "','" + inactive + "','" + warehouse + "','2020-01-01',1,200,1)");
    assertThat(text("SELECT trim_scale(fifo_value)||'/'||trim_scale(avg_cost_value)||'/'||items_count FROM inventory_valuation_by_category_view WHERE tenant_id='"
        + tenant + "'" )).isEqualTo("300/300/2");
    assertThat(text("SELECT trim_scale(total_stock_value)||'/'||active_items FROM inventory_kpis_view WHERE tenant_id='" + tenant + "'" )).isEqualTo("300/1");
    assertThat(text("SELECT trim_scale(sum(quantity_on_hand)) FROM stock_valuation_view WHERE tenant_id='" + tenant + "'" )).isEqualTo("2");
    assertThat(text("SELECT trim_scale(inv_value) FROM inventory_turnover_view WHERE tenant_id='" + tenant + "'")).isEqualTo("300");
    assertThat(text("SELECT trim_scale(stock_value) FROM inventory_slow_moving_view WHERE item_id='" + inactive + "'")).isEqualTo("200");
  }

  @Test
  void monthEndCloseExcludesNextMonthAndUsesCompanyCurrency() throws Exception {
    String item = item(), warehouse = warehouse("standard");
    adjustment(item, warehouse, 10, 100, "2020-01-01");
    adjustment(item, warehouse, 5, 200, "2020-02-01");
    asUser("SELECT close_inventory_period('2020-01')::text");
    assertThat(text("SELECT trim_scale(total_qty)||'/'||trim_scale(total_value) FROM inventory_period_closes WHERE tenant_id='" + tenant + "' AND period='2020-01'" )).isEqualTo("10/1000");
    assertThat(text("SELECT snapshot->>'currency'||'/'||(snapshot->>'basis')||'/'||(snapshot->>'as_of') FROM inventory_period_closes WHERE tenant_id='"
        + tenant + "' AND period='2020-01'" )).isEqualTo("EUR/month_end_movement_history/2020-01-31");
    assertThat(text("SELECT snapshot#>>'{lines,0,qty}' FROM inventory_period_closes WHERE tenant_id='" + tenant + "' AND period='2020-01'" )).isEqualTo("10");
  }

  @Test
  void monthEndCloseRejectsAnUnexplainedOpeningBalance() throws Exception {
    String item = item();
    owner("UPDATE items SET quantity_on_hand=7,average_cost=100 WHERE id='" + item + "'");
    assertThatThrownBy(() -> asUser("SELECT close_inventory_period('2020-01')::text"))
        .isInstanceOf(SQLException.class).hasMessageContaining("historique");
    assertThat(text("SELECT count(*) FROM inventory_period_closes WHERE tenant_id='" + tenant + "'" )).isEqualTo("0");
  }

  @Test
  void monthEndCloseRejectsLayersThatDoNotReconcileWithRecordedHistory() throws Exception {
    String item = item(), warehouse = warehouse("standard");
    adjustment(item, warehouse, 2, 100, "2020-01-01");
    owner("UPDATE stock_valuation_layers SET cost_in=999 WHERE item_id='" + item + "'");
    assertThatThrownBy(() -> asUser("SELECT close_inventory_period('2020-01')::text"))
        .isInstanceOf(SQLException.class).hasMessageContaining("historique");
    assertThat(text("SELECT count(*) FROM inventory_period_closes WHERE tenant_id='" + tenant + "'" )).isEqualTo("0");
  }

  @Test
  void fifoCloseRejectsAmbiguousEqualTimestampReceiptsEvenAfterAllStockWasConsumed() throws Exception {
    String item = item(), warehouse = warehouse("standard"), prefix = UUID.randomUUID().toString().substring(0,24);
    String expensiveMovement = prefix + "000000000001", cheapMovement = prefix + "000000000002";
    String cheapLayer = prefix + "000000000011", expensiveLayer = prefix + "000000000012";
    owner("UPDATE inventory_settings SET valuation_method='FIFO' WHERE tenant_id='" + tenant + "';"
        + "UPDATE items SET valuation_method='FIFO' WHERE id='" + item + "';"
        + "INSERT INTO stock_movements(id,tenant_id,item_id,warehouse_id,movement_type,quantity,unit_cost,movement_date,created_at,reference_type,created_by) VALUES"
        + " ('" + expensiveMovement + "','" + tenant + "','" + item + "','" + warehouse + "','receipt',1,200,'2020-01-01','2020-01-01T08:00:00Z','receipt','" + actor + "'),"
        + " ('" + cheapMovement + "','" + tenant + "','" + item + "','" + warehouse + "','receipt',1,100,'2020-01-01','2020-01-01T08:00:00Z','receipt','" + actor + "');"
        + "UPDATE stock_valuation_layers SET id=CASE cost_in WHEN 100 THEN '" + cheapLayer + "'::uuid ELSE '" + expensiveLayer
        + "'::uuid END,created_at='2020-01-01T08:00:00Z',posting_seq=NULL WHERE item_id='" + item + "'");
    // The live engine consumes the cheap layer first, while movement UUID order would replay
    // the expensive receipt first. Once February consumes the last unit, current layers cannot
    // reveal that January should have retained 200 rather than 100.
    adjustment(item, warehouse, -1, 0, "2020-01-02");
    assertThat(text("SELECT trim_scale(sum(qty_remaining*cost_in)) FROM stock_valuation_layers WHERE item_id='" + item + "'" )).isEqualTo("200");
    adjustment(item, warehouse, -1, 0, "2020-02-01");
    assertThat(text("SELECT trim_scale(sum(qty_remaining)) FROM stock_valuation_layers WHERE item_id='" + item + "'" )).isEqualTo("0");
    assertThatThrownBy(() -> asUser("SELECT close_inventory_period('2020-01')::text"))
        .isInstanceOf(SQLException.class).hasMessageContaining("historique");
    assertThat(text("SELECT count(*) FROM inventory_period_closes WHERE tenant_id='" + tenant + "'" )).isEqualTo("0");
  }

  @Test
  void monthEndCloseRespectsConfiguredFifoRatherThanAverageCost() throws Exception {
    String item = item(), warehouse = warehouse("standard");
    owner("UPDATE inventory_settings SET valuation_method='FIFO' WHERE tenant_id='" + tenant + "';"
        + "UPDATE items SET valuation_method='FIFO' WHERE id='" + item + "'");
    adjustment(item, warehouse, 1, 100, "2020-01-01");
    adjustment(item, warehouse, 1, 200, "2020-01-02");
    adjustment(item, warehouse, -1, 0, "2020-01-03");
    adjustment(item, warehouse, 1, 300, "2020-02-01");
    asUser("SELECT close_inventory_period('2020-01')::text");
    assertThat(text("SELECT trim_scale(total_qty)||'/'||trim_scale(total_value) FROM inventory_period_closes WHERE tenant_id='"
        + tenant + "' AND period='2020-01'" )).isEqualTo("1/200");
  }

  @ParameterizedTest(name = "{0}")
  @CsvSource({"CMP,2250", "FIFO,2500"})
  @DisplayName("V553 : une sortie saisie en retard, datée avant un changement de coût, ne bloque plus la clôture")
  void lateIssueDatedBeforeACostChangeIsClosedAsItWasApplied(String method, String january) throws Exception {
    String item = item(), warehouse = warehouse("standard");
    method(method);
    adjustment(item, warehouse, 10, 100, "2020-01-05");
    adjustment(item, warehouse, 10, 200, "2020-01-20");
    adjustment(item, warehouse, -5, 0, "2020-01-10");
    asUser("SELECT close_inventory_period('2020-01')::text");
    assertThat(closedMonth("2020-01")).isEqualTo("15/" + january);
    adjustment(item, warehouse, 1, 300, "2020-02-10");
    adjustment(item, warehouse, -4, 0, "2020-02-01");
    asUser("SELECT close_inventory_period('2020-02')::text");
    assertThat(closedMonth("2020-02")).isEqualTo("12/" + text("SELECT trim_scale(round(" + stockValue(method, item) + ",2))"));
    assertThat(closedMonth("2020-01")).as("le mois clôturé ne bouge pas").isEqualTo("15/" + january);
  }

  @ParameterizedTest(name = "{0}")
  @CsvSource({"CMP,400,2400", "FIFO,600,2600"})
  @DisplayName("V553 : une sortie saisie le mois suivant baisse le mois de sa date, de la valeur réellement retirée")
  void lateIssueOfThePreviousMonthReducesThatMonth(String method, String january, String february) throws Exception {
    String item = item(), warehouse = warehouse("standard");
    method(method);
    adjustment(item, warehouse, 10, 100, "2020-01-10");
    adjustment(item, warehouse, 10, 200, "2020-02-05");
    adjustment(item, warehouse, -4, 0, "2020-01-28");
    asUser("SELECT close_inventory_period('2020-01')::text");
    asUser("SELECT close_inventory_period('2020-02')::text");
    assertThat(closedMonth("2020-01")).isEqualTo("6/" + january);
    assertThat(closedMonth("2020-02")).isEqualTo("16/" + february);
    assertThatThrownBy(() -> adjustment(item, warehouse, -1, 0, "2020-01-29")).as("mois clôturé").isInstanceOf(SQLException.class)
        .hasMessageContaining("clôturée");
  }

  @Test
  @DisplayName("V553 : une fin de mois impossible est refusée à la saisie, sans effet partiel")
  void impossibleMonthEndIsRefusedAtEntry() throws Exception {
    String item = item(), costly = item(), warehouse = warehouse("standard");
    adjustment(item, warehouse, 10, 100, "2020-02-05");
    assertThatThrownBy(() -> adjustment(item, warehouse, -5, 0, "2020-01-28")).isInstanceOf(SQLException.class)
        .hasMessageContaining("négatif au 31/01/2020").hasMessageContaining("Choisissez une date plus récente");
    adjustment(costly, warehouse, 10, 10, "2020-01-10");
    adjustment(costly, warehouse, 10, 100, "2020-02-05");
    assertThatThrownBy(() -> adjustment(costly, warehouse, -5, 0, "2020-01-28")).isInstanceOf(SQLException.class)
        .hasMessageContaining("Valeur du stock").hasMessageContaining("négative au 31/01/2020");
    assertThat(text("SELECT string_agg(trim_scale(quantity_on_hand)::text,'/' ORDER BY average_cost DESC) FROM items WHERE tenant_id='" + tenant + "'")).isEqualTo("10/20");
    assertThat(text("SELECT count(*) FROM stock_movements WHERE tenant_id='" + tenant + "'")).isEqualTo("3");
    asUser("SELECT close_inventory_period('2020-01')::text");
    asUser("SELECT close_inventory_period('2020-02')::text");
  }

  @Test
  @DisplayName("V553 : la société peut refuser les mouvements antidatés")
  void companyCanRefuseBackdatedMovements() throws Exception {
    String item = item(), warehouse = warehouse("standard"), other = warehouse("standard");
    mvc.perform(put("/api/v1/inventory/settings").contentType(MediaType.APPLICATION_JSON).content("{\"backdated_movements\":\"block\"}")
        .with(jwt().jwt(b -> b.subject(actor)))).andExpect(status().is2xxSuccessful());
    adjustment(item, warehouse, 10, 100, "2020-01-10");
    assertThatThrownBy(() -> adjustment(item, warehouse, 1, 100, "2020-01-09")).isInstanceOf(SQLException.class)
        .hasMessageContaining("antidaté").hasMessageContaining("10/01/2020");
    adjustment(item, warehouse, -1, 0, "2020-01-10");
    asUser("SELECT transfer_stock('" + item + "','" + warehouse + "','" + other + "',2,NULL)::text");
    assertThat(quantity(item, other)).isEqualTo("2");
  }

  @ParameterizedTest(name = "{0} {1}")
  @CsvSource({"CMP,allow", "FIFO,allow", "CMP,block"})
  @DisplayName("V553 : des frais d'approche datés après la sortie comptent aussi comme un changement de coût")
  void landedCostsDatedLaterAreSeenByTheEntryGuard(String method, String policy) throws Exception {
    String item = item(), warehouse = warehouse("standard");
    method(method);
    String file = receivedImportFile(item, warehouse, "2020-01-28");
    asUser("SELECT allocate_import_costs('" + file + "','2020-02-03')::text");
    owner("UPDATE inventory_settings SET backdated_movements='" + policy + "' WHERE tenant_id='" + tenant + "'");
    assertThatThrownBy(() -> adjustment(item, warehouse, -8, 0, "2020-01-30")).isInstanceOf(SQLException.class)
        .hasMessageContaining(policy.equals("block") ? "antidaté" : "négative au 31/01/2020");
    owner("UPDATE inventory_settings SET backdated_movements='allow' WHERE tenant_id='" + tenant + "'");
    adjustment(item, warehouse, -2, 0, "2020-01-30");
    asUser("SELECT close_inventory_period('2020-01')::text");
    asUser("SELECT close_inventory_period('2020-02')::text");
    assertThat(closedMonth("2020-01")).isEqualTo("8/600");
    assertThat(closedMonth("2020-02")).isEqualTo("8/1600");
  }

  private String receivedImportFile(String item, String warehouse, String receiptDate) {
    String supplier = UUID.randomUUID().toString(), po = UUID.randomUUID().toString(), gr = UUID.randomUUID().toString(), file = UUID.randomUUID().toString();
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('" + supplier + "','" + tenant + "','Supplier');"
        + "INSERT INTO purchase_orders(id,tenant_id,po_number,supplier_id,order_date,status,created_by) VALUES ('" + po + "','" + tenant
        + "','PO','" + supplier + "','2020-01-01','approved','" + actor + "');"
        + "INSERT INTO po_lines(po_id,item_id,description,quantity,unit_cost) VALUES ('" + po + "','" + item + "','Goods',10,100);"
        + "INSERT INTO goods_receipts(id,tenant_id,gr_number,po_id,warehouse_id,receipt_date,received_by) VALUES ('" + gr + "','" + tenant
        + "','GR','" + po + "','" + warehouse + "','" + receiptDate + "','" + actor + "');"
        + "INSERT INTO gr_lines(gr_id,po_line_id,item_id,quantity_received) SELECT '" + gr + "',id,item_id,quantity FROM po_lines WHERE po_id='" + po + "';"
        + "UPDATE goods_receipts SET status='completed' WHERE id='" + gr + "';"
        + "INSERT INTO import_files(id,tenant_id,supplier_id,created_by) VALUES ('" + file + "','" + tenant + "','" + supplier + "','" + actor + "');"
        + "INSERT INTO import_file_orders(import_file_id,po_id) VALUES ('" + file + "','" + po + "');"
        + "INSERT INTO import_file_costs(import_file_id,cost_type_id,amount) SELECT '" + file + "',id,1000 FROM landed_cost_types WHERE tenant_id='" + tenant + "' AND code='FRET'");
    return file;
  }

  @ParameterizedTest(name = "{0}")
  @ValueSource(strings = {"CMP", "FIFO"})
  @DisplayName("V553 : transfert puis frais d'approche, croisés par une sortie antidatée")
  void lateIssueAcrossATransferAndLandedCosts(String method) throws Exception {
    String item = item(), warehouse = warehouse("standard"), other = warehouse("standard");
    method(method);
    adjustment(item, warehouse, 5, 90, "2020-01-01");
    String file = receivedImportFile(item, warehouse, "2020-01-10");
    asUser("SELECT allocate_import_costs('" + file + "','2020-01-15')::text");
    adjustment(item, warehouse, -3, 0, "2020-01-05");
    asUser("SELECT transfer_stock('" + item + "','" + warehouse + "','" + other + "',4,NULL)::text");
    adjustment(item, other, -1, 0, "2020-01-12");
    asUser("SELECT close_inventory_period('2020-01')::text");
    // Le transfert est daté du jour : il ne change ni la quantité ni la valeur de janvier.
    assertThat(closedMonth("2020-01")).isEqualTo("11/" + text("SELECT trim_scale(round(" + stockValue(method, item) + ",2))"));
  }

  @Test
  @DisplayName("V553 : deux saisies simultanées sont rejouées dans l'ordre où elles ont été appliquées")
  void concurrentEntriesReplayInTheOrderTheyWereApplied() throws Exception {
    String item = item(), warehouse = warehouse("standard");
    adjustment(item, warehouse, 10, 100, "2020-01-01");
    try (Connection first = userConnection(); Connection second = userConnection()) {
      // « second » commence avant « first » : son heure d'enregistrement est plus ancienne, mais il est appliqué après.
      query(second, "SELECT now()::text");
      query(first, adjustmentSql(item, warehouse, 10, 200, "2020-01-02"));
      first.commit();
      query(second, adjustmentSql(item, warehouse, -5, 0, "2020-01-02"));
      second.commit();
    }
    asUser("SELECT close_inventory_period('2020-01')::text");
    assertThat(closedMonth("2020-01")).as("sortie au coût moyen de 150, après l'entrée à 200").isEqualTo("15/2250");
  }

  private void method(String method) {
    owner("UPDATE inventory_settings SET valuation_method='" + method + "' WHERE tenant_id='" + tenant + "';"
        + "UPDATE items SET valuation_method='" + method + "' WHERE tenant_id='" + tenant + "'");
  }

  private String closedMonth(String period) {
    return text("SELECT trim_scale(total_qty)||'/'||trim_scale(total_value) FROM inventory_period_closes WHERE tenant_id='" + tenant + "' AND period='" + period + "'");
  }

  private static String stockValue(String method, String item) {
    return method.equals("FIFO") ? "(SELECT sum(qty_remaining*cost_in) FROM stock_valuation_layers WHERE item_id='" + item + "')"
        : "(SELECT quantity_on_hand*average_cost FROM items WHERE id='" + item + "')";
  }

  @Test
  void warehouseApiReturnsTheAccountingKindAndCountry() throws Exception {
    String warehouse = warehouse("transit");
    mvc.perform(get("/api/v1/inventory/warehouses").with(jwt().jwt(b -> b.subject(actor))))
        .andExpect(status().isOk()).andExpect(jsonPath("$[?(@.id == '" + warehouse + "')].kind").value("transit"))
        .andExpect(jsonPath("$[?(@.id == '" + warehouse + "')].country").value("BF"));
  }

  @Test
  void completeCloseAuditCanBeRequestedWithoutTheRecentHistoryCap() throws Exception {
    owner("INSERT INTO inventory_role_audit(tenant_id,target_user_id,role,action,performed_by,comment)"
        + " SELECT '" + tenant + "','" + actor + "','inventory_controller','period_close_attempt','" + actor
        + "','History '||n FROM generate_series(1,1001) n");
    mvc.perform(get("/api/v1/inventory/role-audit?actions=period_close_attempt&limit=50&all=true").with(jwt().jwt(b -> b.subject(actor))))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1001));
    mvc.perform(get("/api/v1/inventory/role-audit?actions=period_close_attempt&limit=50").with(jwt().jwt(b -> b.subject(actor))))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(50));
  }

  @Test
  void deliveryUsesTheExplicitStockedDepot() throws Exception {
    String item = item(), warehouse = warehouse("standard"), line = salesLine(item, 3);
    adjustment(item, warehouse, 5, 100, "2020-01-01");
    String order = text("SELECT so_id FROM so_lines WHERE id='" + line + "'");
    String delivery = asUser("SELECT post_delivery('" + order + "',jsonb_build_array(jsonb_build_object('so_line_id','"
        + line + "','quantity',3,'warehouse_id','" + warehouse + "')))::text");
    assertThat(quantity(item, warehouse)).isEqualTo("2");
    assertThat(text("SELECT warehouse_id||'/'||trim_scale(unit_cost) FROM stock_movements WHERE reference_id='" + delivery
        + "' AND movement_type='delivery'" )).isEqualTo(warehouse + "/100");
  }

  /** Audit 58, constat 7 : le retour client remet le stock dans le dépôt de la sortie d'origine. */
  @Test
  void customerReturnGoesBackToTheDeliveryDepot() throws Exception {
    String item = item(), warehouse = warehouse("standard"), line = salesLine(item, 3);
    adjustment(item, warehouse, 5, 100, "2020-01-01");
    String order = text("SELECT so_id FROM so_lines WHERE id='" + line + "'");
    String delivery = asUser("SELECT post_delivery('" + order + "',jsonb_build_array(jsonb_build_object('so_line_id','"
        + line + "','quantity',3,'warehouse_id','" + warehouse + "')))::text");
    owner("DELETE FROM ar_invoices WHERE dn_id='" + delivery + "' AND status='draft'");
    String ret = asUser("SELECT create_customer_return('" + delivery + "','Refus client',CURRENT_DATE,"
        + "(SELECT jsonb_agg(jsonb_build_object('dn_line_id',id,'quantity',1)) FROM dn_lines WHERE dn_id='" + delivery + "'),false)::text");
    assertThat(text("SELECT trim_scale(quantity_on_hand) FROM items WHERE id='" + item + "'")).as("stock global 5 − 3 + 1").isEqualTo("3");
    assertThat(text("SELECT coalesce(warehouse_id::text,'aucun') FROM stock_movements WHERE reference_id='" + ret
        + "' AND movement_type='customer_return'")).as("dépôt du mouvement de retour").isEqualTo(warehouse);
    assertThat(quantity(item, warehouse)).as("stock du dépôt 5 − 3 + 1").isEqualTo("3");
    // V452 : la livraison sans facture figure dans « livré non facturé », nette du retour (3 − 1).
    mvc.perform(get("/api/v1/sales/delivered-not-invoiced").param("asOf", java.time.LocalDate.now().plusDays(1).toString())
            .with(jwt().jwt(b -> b.subject(actor))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.dn_id == '" + delivery + "')].quantity").value(org.hamcrest.Matchers.hasItem(2)));
  }

  @Test
  void deliveryResolvesTheOnlyAvailableDepotWithoutTreatingItAsUnallocated() throws Exception {
    String item = item(), warehouse = warehouse("standard"), line = salesLine(item, 3);
    adjustment(item, warehouse, 5, 100, "2020-01-01");
    String order = text("SELECT so_id FROM so_lines WHERE id='" + line + "'");
    asUser("SELECT post_delivery('" + order + "',jsonb_build_array(jsonb_build_object('so_line_id','" + line + "','quantity',3)))::text");
    assertThat(quantity(item, warehouse)).isEqualTo("2");
    assertThat(text("SELECT trim_scale(quantity_on_hand) FROM items WHERE id='" + item + "'" )).isEqualTo("2");
  }

  @Test
  void deliveryRequiresAnExplicitDepotWhenSeveralAreAvailable() throws Exception {
    String item = item(), first = warehouse("standard"), second = warehouse("standard"), line = salesLine(item, 3);
    adjustment(item, first, 5, 100, "2020-01-01");
    adjustment(item, second, 5, 100, "2020-01-01");
    owner("UPDATE inventory_settings SET default_warehouse_id=NULL WHERE tenant_id='" + tenant + "';"
        + "UPDATE items SET default_warehouse_id=NULL WHERE id='" + item + "'");
    String order = text("SELECT so_id FROM so_lines WHERE id='" + line + "'");
    assertThatThrownBy(() -> asUser("SELECT post_delivery('" + order + "',jsonb_build_array(jsonb_build_object('so_line_id','" + line + "','quantity',3)))::text"))
        .isInstanceOf(SQLException.class).hasMessageContaining("Choisissez le dépôt");
    assertThat(quantity(item, first)).isEqualTo("5");
    assertThat(quantity(item, second)).isEqualTo("5");
    assertThat(text("SELECT count(*) FROM delivery_notes WHERE so_id='" + order + "'" )).isEqualTo("0");
  }

  @Test
  void supplierReturnUsesTheReceiptDepot() throws Exception {
    String item = item(), warehouse = warehouse("standard"), supplier = UUID.randomUUID().toString();
    String po = UUID.randomUUID().toString(), gr = UUID.randomUUID().toString();
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('" + supplier + "','" + tenant + "','Return supplier');"
        + "INSERT INTO purchase_orders(id,tenant_id,po_number,supplier_id,order_date,status,created_by) VALUES ('" + po + "','" + tenant
        + "','PO-RETURN','" + supplier + "','2020-01-01','approved','" + actor + "');"
        + "INSERT INTO po_lines(po_id,item_id,description,quantity,unit_cost) VALUES ('" + po + "','" + item + "','Goods',5,100);"
        + "INSERT INTO goods_receipts(id,tenant_id,gr_number,po_id,warehouse_id,receipt_date,received_by) VALUES ('" + gr + "','" + tenant
        + "','GR-RETURN','" + po + "','" + warehouse + "','2020-01-02','" + actor + "');"
        + "INSERT INTO gr_lines(gr_id,po_line_id,item_id,quantity_received) SELECT '" + gr + "',id,item_id,quantity FROM po_lines WHERE po_id='" + po + "';"
        + "UPDATE goods_receipts SET status='completed' WHERE id='" + gr + "'");
    String line = text("SELECT id FROM gr_lines WHERE gr_id='" + gr + "'");
    String returned = asUser("SELECT create_supplier_return('" + gr + "','Damaged','2020-01-03',jsonb_build_array(jsonb_build_object('gr_line_id','"
        + line + "','quantity',2)))::text");
    assertThat(quantity(item, warehouse)).isEqualTo("3");
    assertThat(text("SELECT warehouse_id FROM stock_movements WHERE reference_id='" + returned + "' AND movement_type='supplier_return'" )).isEqualTo(warehouse);
  }

  @Test
  void supplierReturnRelievesLandedStockCostWithoutChangingTheSupplierCreditPrice() throws Exception {
    String item = item(), warehouse = warehouse("standard"), supplier = UUID.randomUUID().toString();
    String po = UUID.randomUUID().toString(), gr = UUID.randomUUID().toString(), file = UUID.randomUUID().toString(), invoice = UUID.randomUUID().toString();
    owner("UPDATE inventory_settings SET auto_je_on_movement=true WHERE tenant_id='" + tenant + "';"
        + "INSERT INTO suppliers(id,tenant_id,name) VALUES ('" + supplier + "','" + tenant + "','Landed supplier');"
        + "INSERT INTO purchase_orders(id,tenant_id,po_number,supplier_id,order_date,status,created_by) VALUES ('" + po + "','" + tenant
        + "','PO-LANDED','" + supplier + "','2020-01-01','approved','" + actor + "');"
        + "INSERT INTO po_lines(po_id,item_id,description,quantity,unit_cost) VALUES ('" + po + "','" + item + "','Goods',5,100);"
        + "INSERT INTO goods_receipts(id,tenant_id,gr_number,po_id,warehouse_id,receipt_date,received_by) VALUES ('" + gr + "','" + tenant
        + "','GR-LANDED','" + po + "','" + warehouse + "','2020-01-02','" + actor + "');"
        + "INSERT INTO gr_lines(gr_id,po_line_id,item_id,quantity_received) SELECT '" + gr + "',id,item_id,quantity FROM po_lines WHERE po_id='" + po + "';"
        + "UPDATE goods_receipts SET status='completed' WHERE id='" + gr + "';"
        + "INSERT INTO import_files(id,tenant_id,supplier_id,created_by) VALUES ('" + file + "','" + tenant + "','" + supplier + "','" + actor + "');"
        + "INSERT INTO import_file_orders(import_file_id,po_id) VALUES ('" + file + "','" + po + "');"
        + "INSERT INTO import_file_costs(import_file_id,cost_type_id,amount) SELECT '" + file + "',id,500 FROM landed_cost_types WHERE tenant_id='" + tenant + "' AND code='FRET';"
        + "INSERT INTO ap_invoices(id,tenant_id,invoice_number,supplier_id,invoice_date,due_date,subtotal,tax_amount,status,approval_status,created_by,po_id)"
        + " VALUES ('" + invoice + "','" + tenant + "','INV-LANDED','" + supplier + "','2020-01-02','2020-02-02',500,0,'draft','pending','" + actor + "','" + po + "');"
        + "UPDATE ap_invoices SET approval_status='approved',status='open' WHERE id='" + invoice + "'");
    asUser("SELECT allocate_import_costs('" + file + "','2020-01-03')::text");
    String line = text("SELECT id FROM gr_lines WHERE gr_id='" + gr + "'");
    String returned = asUser("SELECT create_supplier_return('" + gr + "','Damaged','2020-01-04',jsonb_build_array(jsonb_build_object('gr_line_id','"
        + line + "','quantity',2)),false,'" + invoice + "','CREDIT-LANDED')::text");
    assertThat(text("SELECT trim_scale(unit_cost)||'/'||trim_scale(total_value) FROM stock_movements WHERE reference_type='supplier_return' AND reference_id='" + returned + "'" )).isEqualTo("200/400");
    assertThat(text("SELECT trim_scale(sum(l.credit-l.debit)) FROM stock_movements m JOIN journal_lines l ON l.entry_id=m.journal_entry_id"
        + " JOIN gl_accounts g ON g.id=l.account_id WHERE m.reference_id='" + returned + "' AND g.code='311'" )).isEqualTo("400");
    assertThat(text("SELECT trim_scale(quantity_on_hand*average_cost) FROM items WHERE id='" + item + "'" )).isEqualTo("600");
    assertThat(text("SELECT trim_scale(sum(qty_remaining*cost_in)) FROM stock_valuation_layers WHERE item_id='" + item + "'" )).isEqualTo("600");
    assertThat(text("SELECT trim_scale(l.unit_cost)||'/'||trim_scale(r.total_value)||'/'||trim_scale(c.total) FROM supplier_returns r"
        + " JOIN supplier_return_lines l ON l.return_id=r.id JOIN ap_credit_notes c ON c.id=r.credit_note_id WHERE r.id='" + returned + "'" )).isEqualTo("100/200/200");
  }

  @Test
  void salesWarehousesAreTenantScopedActiveAndReadableWithoutStockPermissions() throws Exception {
    String salesUser = UUID.randomUUID().toString(), visible = warehouse("standard"), inactive = warehouse("standard"), foreign = UUID.randomUUID().toString();
    owner("INSERT INTO auth.users(id) VALUES ('" + salesUser + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + salesUser + "','" + tenant + "','Sales only');"
        + "UPDATE warehouses SET status='inactive' WHERE id='" + inactive + "';"
        + "INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('" + foreign + "','" + PostgresFixture.BETA_TENANT + "','FOREIGN-" + foreign.substring(0,8) + "','Other company')");
    PostgresFixture.grantRoles(DATABASE, salesUser, "sales_rep", tenant);
    mvc.perform(get("/api/v1/inventory/warehouses").with(jwt().jwt(b -> b.subject(salesUser)))).andExpect(status().isForbidden());
    mvc.perform(get("/api/v1/sales/warehouses").with(jwt().jwt(b -> b.subject(salesUser))))
        .andExpect(status().isOk()).andExpect(jsonPath("$[?(@.id == '" + visible + "')]").isNotEmpty())
        .andExpect(jsonPath("$[?(@.id == '" + inactive + "')]").isEmpty())
        .andExpect(jsonPath("$[?(@.id == '" + foreign + "')]").isEmpty());
  }

  private String salesLine(String item, int quantity) {
    String customer = UUID.randomUUID().toString(), order = UUID.randomUUID().toString(), line = UUID.randomUUID().toString();
    owner("INSERT INTO customers(id,tenant_id,name) VALUES ('" + customer + "','" + tenant + "','Stock customer');"
        + "INSERT INTO sales_orders(id,tenant_id,so_number,customer_id,status,created_by) VALUES ('" + order + "','" + tenant
        + "','SO-" + order.substring(0,8) + "','" + customer + "','confirmed','" + actor + "');"
        + "INSERT INTO so_lines(id,so_id,item_id,description,quantity,unit_price) VALUES ('" + line + "','" + order + "','" + item + "','Goods'," + quantity + ",200)");
    return line;
  }

  private String item() {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO items(id,tenant_id,code,name,category) VALUES ('" + id + "','" + tenant + "','I-" + id.substring(0,8) + "','Goods','Integrity')");
    return id;
  }

  private String warehouse(String kind) {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO warehouses(id,tenant_id,code,name,kind,country) VALUES ('" + id + "','" + tenant + "','W-" + id.substring(0,8) + "','Depot','" + kind + "','BF')");
    return id;
  }

  private String quantity(String item, String warehouse) {
    return text("SELECT trim_scale(quantity_on_hand) FROM item_locations WHERE item_id='" + item + "' AND warehouse_id='" + warehouse + "'");
  }

  private String adjustment(String item, String warehouse, int quantity, int cost, String date) throws SQLException {
    return asUser(adjustmentSql(item, warehouse, quantity, cost, date));
  }

  private String adjustmentSql(String item, String warehouse, int quantity, int cost, String date) {
    return "SELECT create_stock_adjustment('" + item + "'," + (warehouse == null ? "NULL" : "'" + warehouse + "'") + "," + quantity + "," + cost + ",'" + date + "','Integrity fixture')::text";
  }

  private Connection userConnection() throws SQLException {
    Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD);
    c.setAutoCommit(false);
    try (PreparedStatement claims = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
      claims.setString(1, "{\"sub\":\"" + actor + "\",\"role\":\"authenticated\"}");
      claims.execute();
    }
    return c;
  }

  private String asUser(String sql) throws SQLException {
    try (Connection c = userConnection()) {
      try {
        String result = query(c, sql);
        c.commit();
        return result;
      } catch (SQLException e) {
        c.rollback();
        throw e;
      }
    }
  }

  private static String query(Connection c, String sql) throws SQLException {
    try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
      return rs.next() ? rs.getString(1) : null;
    }
  }

  private static void owner(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql); }
  private static String text(String sql) { return PostgresFixture.textAsAdmin(DATABASE, sql); }
}
