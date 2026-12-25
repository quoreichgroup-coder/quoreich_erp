package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import static org.junit.jupiter.api.Assumptions.assumeFalse;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class ReplenishmentScopeDatabaseIT {
  private static final String DB = "qerp_it_replenishment_scope";
  private static final String LEGACY_TENANT=id(), LEGACY_ACTOR=id(), LEGACY_ITEM=id(), LEGACY_WH=id();
  private static final String PRICE_TENANT=id(), PRICE_ACTOR=id(), PRICE_ITEM=id(), PRICE_SUPPLIER=id();
  private final String tenant = id(), actor = id(), a = id(), b = id(), item = id(), supplier = id();
  private static final String TARGET = System.getProperty("qerp.replenishment.target", "180");
  private static final boolean BASELINE = "169".equals(TARGET);

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureEmptyContext(DB, (key, value) -> {});
    flyway("169");
    PostgresFixture.loadReferenceDatasetOnce(DB);
    if (!BASELINE) {
      owner("""
        INSERT INTO tenants(id,name) VALUES ('%s','Portée historique');
        INSERT INTO auth.users(id) VALUES ('%s');
        INSERT INTO profiles(id,tenant_id,full_name) VALUES ('%s','%s','Responsable');
        INSERT INTO items(id,tenant_id,code,name) VALUES ('%s','%s','OLD','Ancienne règle');
        INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('%s','%s','OLD','Ancien dépôt');
        INSERT INTO item_replenishment_rules(tenant_id,item_id,warehouse_id,method,reorder_point,order_qty)
          VALUES ('%s','%s',NULL,'reorder_point',1,4),('%s','%s','%s','reorder_point',1,4);
        """.formatted(LEGACY_TENANT,LEGACY_ACTOR,LEGACY_ACTOR,LEGACY_TENANT,LEGACY_ITEM,LEGACY_TENANT,
          LEGACY_WH,LEGACY_TENANT,LEGACY_TENANT,LEGACY_ITEM,LEGACY_TENANT,LEGACY_ITEM,LEGACY_WH));
      PostgresFixture.completeCompanyFixture(DB, LEGACY_TENANT);
      PostgresFixture.grantRoles(DB, LEGACY_ACTOR, "admin", LEGACY_TENANT);
      owner("""
        INSERT INTO tenants(id,name,currency) VALUES ('%s','Tarif historique','XOF');
        INSERT INTO auth.users(id) VALUES ('%s');
        INSERT INTO profiles(id,tenant_id,full_name) VALUES ('%s','%s','Acheteur');
        INSERT INTO items(id,tenant_id,code,name) VALUES ('%s','%s','PRICE','Article');
        INSERT INTO suppliers(id,tenant_id,name) VALUES ('%s','%s','Fournisseur');
        """.formatted(PRICE_TENANT, PRICE_ACTOR, PRICE_ACTOR, PRICE_TENANT, PRICE_ITEM, PRICE_TENANT, PRICE_SUPPLIER, PRICE_TENANT));
      PostgresFixture.completeCompanyFixture(DB, PRICE_TENANT);
      PostgresFixture.grantRoles(DB, PRICE_ACTOR, "admin", PRICE_TENANT);
      try (var test = connection(PRICE_ACTOR)) {
        read(test, "INSERT INTO supplier_items(tenant_id,item_id,supplier_id) VALUES ("
            + q(PRICE_TENANT) + "," + q(PRICE_ITEM) + "," + q(PRICE_SUPPLIER) + ") RETURNING unit_price");
        read(test, "INSERT INTO item_replenishment_rules(tenant_id,item_id,method,reorder_point,order_qty) VALUES ("
            + q(PRICE_TENANT) + "," + q(PRICE_ITEM) + ",'reorder_point',1,4) RETURNING id");
        test.commit();
      } catch (SQLException error) {
        throw new IllegalStateException("Historique fournisseur V169", error);
      }
      flyway(TARGET);
    }
  }

  private static void flyway(String version) {
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .target(version).load().migrate();
  }

  @BeforeEach
  void fixture() {
    owner("""
      INSERT INTO tenants(id,name,currency) VALUES ('%s','Couverture','EUR');
      INSERT INTO auth.users(id) VALUES ('%s');
      INSERT INTO profiles(id,tenant_id,full_name) VALUES ('%s','%s','Acheteur');
      INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('%s','%s','A','Dépôt A'),('%s','%s','B','Dépôt B');
      INSERT INTO items(id,tenant_id,code,name) VALUES ('%s','%s','STK','Article');
      INSERT INTO suppliers(id,tenant_id,name) VALUES ('%s','%s','Fournisseur');
      """.formatted(tenant, actor, actor, tenant, a, tenant, b, tenant, item, tenant, supplier, tenant));
    PostgresFixture.completeCompanyFixture(DB, tenant);
    PostgresFixture.grantRoles(DB, actor, "admin", tenant);
    owner("UPDATE inventory_settings SET auto_je_on_movement=false WHERE tenant_id=" + q(tenant)
        + "; UPDATE procurement_settings SET require_pr_before_po=false,grni_on_receipt=false WHERE tenant_id=" + q(tenant));
  }

  @Test
  void anUnallocatedOrOtherWarehouseOrderCannotCoverAnEmptyWarehouse() throws Exception {
    user("SELECT create_stock_adjustment(" + q(item) + "," + q(b) + ",10,2,current_date,'Stock B')");
    String order = order(9, null);
    if (!BASELINE) owner("UPDATE purchase_orders SET warehouse_id=" + q(b) + " WHERE id=" + q(order));
    rule(a);
    assertThat(user("SELECT generate_replenishment_proposals()")).as("Empty A needs a proposal despite B's stock and order").isEqualTo("1");
    assertThat(user("SELECT warehouse_id FROM replenishment_proposals WHERE item_id=" + q(item))).isEqualTo(a);
  }

  @Test
  void pendingApprovalKeepsBothRequisitionAndOrderCoverage() throws Exception {
    String pr = requisition(10), po = order(5, null);
    assertThat(globalOnOrder()).isEqualTo("15");
    owner("UPDATE purchase_requisitions SET status='pending_approval' WHERE id=" + q(pr)
        + "; UPDATE purchase_orders SET status='pending_approval' WHERE id=" + q(po));
    assertThat(globalOnOrder()).as("Draft coverage remains continuous in approval").isEqualTo("15");
    owner("UPDATE purchase_requisitions SET status='approved' WHERE id=" + q(pr)
        + "; UPDATE purchase_orders SET status='approved' WHERE id=" + q(po));
    assertThat(globalOnOrder()).isEqualTo("15");
  }

  @Test
  void purchaseOrderSourceLineReducesTheLinkedRequisitionCoverage() throws Exception {
    String pr = requisition(10);
    String line = observe("SELECT id FROM requisition_lines WHERE requisition_id=" + q(pr));
    order(6, line);
    assertThat(globalOnOrder()).as("A linked order leaves four on the DA and six on the PO").isEqualTo("10");
  }

  @Test
  void savingLinkedDraftKeepsItsSourceCoverageAndBlocksDuplicatePurchase() throws Exception {
    assumeFalse(BASELINE);
    String prLine = "jsonb_build_object('item_id'," + q(item) + ",'description','Article','quantity',10,'estimated_unit_cost',2)";
    String pr = draft("PR", null, "'{\"description\":\"Avant\"}'", prLine);
    String lineId = user("SELECT id FROM requisition_lines WHERE requisition_id=" + q(pr));
    String po = draft("PO", null, "jsonb_build_object('supplier_id'," + q(supplier) + ")",
        "jsonb_build_object('item_id'," + q(item) + ",'description','Article','quantity',6,'unit_cost',2,'requisition_line_id'," + q(lineId) + ")");
    assertThat(globalOnOrder()).isEqualTo("10");
    String withId = prLine + " || jsonb_build_object('id'," + q(lineId) + ")";
    draft("PR", pr, "'{\"description\":\"Après\"}'", withId);
    assertThat(globalOnOrder()).as("Une modification de brouillon conserve la couverture source").isEqualTo("10");
    assertThat(user("SELECT requisition_line_id FROM po_lines WHERE po_id=" + q(po))).isEqualTo(lineId);
    var unchangedHeader = "SELECT description FROM purchase_requisitions WHERE id=" + q(pr);
    assertThatThrownBy(() -> draft("PR", pr, "'{\"description\":\"Refus\"}'", prLine))
        .isInstanceOf(SQLException.class).hasMessageContaining("liée à une commande");
    assertThatThrownBy(() -> draft("PR", pr, "'{\"description\":\"Refus\"}'", withId + " || '{\"quantity\":11}'::jsonb"))
        .isInstanceOf(SQLException.class).hasMessageContaining("liée à une commande");
    assertThatThrownBy(() -> draft("PR", pr, "'{\"description\":\"Refus\"}'", withId + "," + withId))
        .isInstanceOf(SQLException.class).hasMessageContaining("en double");
    String otherPr = draft("PR", null, "'{}'", prLine);
    assertThatThrownBy(() -> draft("PR", otherPr, "'{}'", withId))
        .isInstanceOf(SQLException.class).hasMessageContaining("ligne de la demande");
    assertThat(user(unchangedHeader)).isEqualTo("Après");
    user("SELECT procurement_submit('PR'," + q(pr) + ")");
    approve(pr, addUser("admin"));
    assertThatThrownBy(() -> user("SELECT convert_pr_to_po(" + q(pr) + "," + q(supplier) + ")"))
        .isInstanceOf(SQLException.class).hasMessageContaining("reprend déjà");
  }

  @Test
  void linkedRequisitionLineKeepsItsAnalyticsWhenSaved() throws Exception {
    // The linked-line branch deletes the line's sections: the variable line_id must not be read as the column.
    assumeFalse(BASELINE);
    String axis = id(), first = id(), second = id();
    owner("INSERT INTO analytic_axes(id,tenant_id,code,name) VALUES (" + q(axis) + "," + q(tenant) + ",'C','Centre');"
        + "INSERT INTO analytic_values(id,tenant_id,axis_id,code,name) VALUES (" + q(first) + "," + q(tenant) + "," + q(axis) + ",'E','Est'),("
        + q(second) + "," + q(tenant) + "," + q(axis) + ",'O','Ouest')");
    String prLine = "jsonb_build_object('item_id'," + q(item) + ",'description','Article','quantity',10,'estimated_unit_cost',2)";
    String pr = draft("PR", null, "'{}'", prLine + " || jsonb_build_object('analytics',jsonb_build_object(" + q(axis) + "," + q(first) + "))");
    String lineId = user("SELECT id FROM requisition_lines WHERE requisition_id=" + q(pr));
    draft("PO", null, "jsonb_build_object('supplier_id'," + q(supplier) + ")",
        "jsonb_build_object('item_id'," + q(item) + ",'description','Article','quantity',6,'unit_cost',2,'requisition_line_id'," + q(lineId) + ")");
    draft("PR", pr, "'{}'", prLine + " || jsonb_build_object('id'," + q(lineId) + ",'analytics',jsonb_build_object(" + q(axis) + "," + q(second) + "))");
    assertThat(user("SELECT string_agg(value_id::text,',') FROM requisition_line_analytics WHERE line_id=" + q(lineId))).isEqualTo(second);
  }

  private String draft(String kind, String id, String header, String lines) throws Exception {
    return user("SELECT save_document_draft(" + q(kind) + "," + q(id) + "," + q(tenant) + "," + header
        + ",jsonb_build_array(" + lines + "),NULL)->>'id'");
  }

  @Test
  void migratedOmittedSupplierPriceNeedsExplicitConfirmation() throws Exception {
    assumeFalse(BASELINE);
    String filter = " WHERE tenant_id=" + q(PRICE_TENANT) + " AND item_id=" + q(PRICE_ITEM);
    assertThat(as(PRICE_ACTOR, "SELECT trim_scale(unit_price) FROM supplier_items" + filter)).isEqualTo("0");
    as(PRICE_ACTOR, "UPDATE supplier_items SET lead_time_days=2,unit_price=0" + filter + " RETURNING id");
    assertThat(as(PRICE_ACTOR, "SELECT generate_replenishment_proposals()")).isEqualTo("1");
    String proposal = as(PRICE_ACTOR, "SELECT id FROM replenishment_proposals" + filter);
    assertThat(as(PRICE_ACTOR, "SELECT price_amount FROM replenishment_proposals" + filter)).isNull();
    for (String side : new String[]{"purchase", "ap"}) {
      assertThat(as(PRICE_ACTOR, "SELECT resolve_item_price(" + q(PRICE_ITEM) + "," + q(side) + ","
          + q(PRICE_SUPPLIER) + ",'XOF',CURRENT_DATE,4)->>'matched'")).isEqualTo("false");
    }
    assertThatThrownBy(() -> as(PRICE_ACTOR, convert(proposal))).isInstanceOf(SQLException.class).hasMessageContaining("Prix");
    as(PRICE_ACTOR, "UPDATE supplier_items SET price_needs_confirmation=false" + filter + " RETURNING id");
    assertThat(as(PRICE_ACTOR, "SELECT generate_replenishment_proposals()")).isEqualTo("1");
    assertThat(as(PRICE_ACTOR, "SELECT price_amount||'/'||currency FROM replenishment_proposals" + filter)).isEqualTo("0/XOF");
    assertThat(as(PRICE_ACTOR, convert(as(PRICE_ACTOR, "SELECT id FROM replenishment_proposals" + filter)))).isEqualTo("1");
  }

  @Test
  void missingPriceIsNullAndBlocksConversion() throws Exception {
    rule(a);
    assertThat(user("SELECT generate_replenishment_proposals()")).isEqualTo("1");
    String proposal = user("SELECT id FROM replenishment_proposals WHERE item_id=" + q(item));
    assertThat(user("SELECT unit_price FROM replenishment_proposals WHERE id=" + q(proposal))).isNull();
    assertThatThrownBy(() -> user(convert(proposal))).isInstanceOf(SQLException.class).hasMessageContaining("Prix");
  }

  @Test
  void pricesInDifferentCurrenciesAreNeverComparedAsBareAmounts() throws Exception {
    String foreign = id();
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES (" + q(foreign) + "," + q(tenant) + ",'Devise étrangère')");
    price(foreign, "1.0001", "USD");
    price(supplier, "120.1234", "EUR");
    rule(a);
    assertThat(user("SELECT generate_replenishment_proposals()")).isEqualTo("1");
    assertThat(user("SELECT supplier_id FROM replenishment_proposals WHERE item_id=" + q(item))).isEqualTo(supplier);
  }

  @Test
  void existingOverlapRemainsVisibleUntilExplicitSuspension() throws Exception {
    assumeFalse(BASELINE);
    String scoped = " FROM replenishment_rule_scope_view WHERE item_id=" + q(LEGACY_ITEM) + " AND scope_conflict";
    assertThat(as(LEGACY_ACTOR, "SELECT count(*)" + scoped)).isEqualTo("2");
    assertThat(user("SELECT count(*)" + scoped)).isEqualTo("0");
    assertThatThrownBy(() -> as(LEGACY_ACTOR, "SELECT generate_replenishment_proposals()"))
        .isInstanceOf(SQLException.class).hasMessageContaining("Conflit de règles");
    as(LEGACY_ACTOR, "UPDATE item_replenishment_rules SET active=false WHERE warehouse_id IS NULL AND item_id="
        + q(LEGACY_ITEM) + " RETURNING id");
    assertThat(as(LEGACY_ACTOR, "SELECT generate_replenishment_proposals()")).isEqualTo("1");
    assertThatThrownBy(() -> as(LEGACY_ACTOR, "UPDATE item_replenishment_rules SET active=true WHERE item_id="
        + q(LEGACY_ITEM) + " AND warehouse_id IS NULL RETURNING id"))
        .isInstanceOf(SQLException.class).hasMessageContaining("ne peut pas coexister");
  }

  @Test
  void reservationsReachInventoryWithoutSalesPermissionsOrCustomerDetails() throws Exception {
    assumeFalse(BASELINE);
    rule(a);
    rule(b);
    String operator = addUser("inventory_manager");
    String buyer = addUser("procurement_l1");
    String salesOnly = addUser("sales_rep");
    String customer = customer();
    String sale = id();
    owner("INSERT INTO sales_orders(id,tenant_id,customer_id,order_date,status,created_by) VALUES ("
        + q(sale) + "," + q(tenant) + "," + q(customer) + ",CURRENT_DATE,'confirmed'," + q(actor) + ");"
        + " INSERT INTO so_lines(so_id,item_id,description,warehouse_id,quantity,unit_price) VALUES ("
        + q(sale) + "," + q(item) + ",'Vente confidentielle'," + q(b) + ",2.125,0)");
    assertThat(as(operator, "SELECT (public.my_access()->'permissions')::text")).doesNotContain("\"sales.");
    assertThat(as(salesOnly, "SELECT (can_access_alert_module('Inventory') OR can_access_alert_module('Procurement'))::text")).isEqualTo("false");
    assertThat(as(operator, "SELECT trim_scale(reserved) FROM replenishment_rule_scope_view WHERE warehouse_id=" + q(a))).isEqualTo("0");
    assertThat(as(operator, "SELECT trim_scale(reserved) FROM replenishment_rule_scope_view WHERE warehouse_id=" + q(b))).isEqualTo("2.125");
    assertThat(as(operator, "SELECT jsonb_agg(to_jsonb(r))::text FROM stock_planning_reservations() r"))
        .contains(item,b).doesNotContain(customer,sale,"Vente confidentielle");
    assertThat(as(LEGACY_ACTOR, "SELECT count(*) FROM stock_planning_reservations() r WHERE r.tenant_id=" + q(tenant))).isEqualTo("0");
    for (String source : new String[]{"stock_projection_by_warehouse_view", "replenishment_rule_scope_view"}) {
      String rows = "SELECT count(*) FROM " + source + " WHERE warehouse_id=" + q(b);
      assertThat(as(salesOnly, rows)).as("Aucun accès planificateur à " + source).isEqualTo("0");
      assertThat(as(buyer, rows)).isEqualTo("1");
    }
    assertThat(as(salesOnly, "SELECT count(*) FROM stock_planning_reservations()")).isEqualTo("0");
    owner("UPDATE procurement_settings SET replenishment_include_reservations=false WHERE tenant_id=" + q(tenant));
    assertThat(as(operator, "SELECT trim_scale(reserved) FROM replenishment_rule_scope_view WHERE warehouse_id=" + q(b))).isEqualTo("0");
    owner("UPDATE procurement_settings SET replenishment_include_reservations=true WHERE tenant_id=" + q(tenant));
    user("SELECT deactivate_company_module('Sales')");
    assertThat(as(operator, "SELECT count(*) FROM stock_planning_reservations()")).isEqualTo("0");
    assertThat(as(operator, "SELECT trim_scale(reserved) FROM replenishment_rule_scope_view WHERE warehouse_id=" + q(b))).isEqualTo("0");
    assertThat(as(operator, "SELECT trim_scale(reserved) FROM stock_projection_by_warehouse_view WHERE warehouse_id=" + q(b))).isEqualTo("0");
    user("SELECT deactivate_company_module('Procurement')");
    assertThat(as(buyer, "SELECT count(*) FROM stock_projection_by_warehouse_view")).isEqualTo("0");
    assertThat(as(buyer, "SELECT count(*) FROM replenishment_rule_scope_view")).isEqualTo("0");
  }

  @Test
  void custodyIsPhysicalButUnavailableToAutomaticAndExplicitDelivery() throws Exception {
    assumeFalse(BASELINE);
    owner("UPDATE warehouses SET purpose='equipment_custody' WHERE id=" + q(b)
        + "; UPDATE items SET default_warehouse_id=" + q(b) + " WHERE id=" + q(item)
        + "; UPDATE sales_settings SET auto_invoice_on_delivery=false,reserve_stock_on_confirm=false WHERE tenant_id=" + q(tenant));
    user("SELECT create_stock_adjustment(" + q(item) + "," + q(b) + ",8,2,current_date,'Parc')");
    assertThat(user("SELECT trim_scale(on_hand)||'/'||trim_scale(available_on_hand) FROM stock_projection_by_warehouse_view WHERE item_id="
        + q(item) + " AND warehouse_id=" + q(b))).isEqualTo("8/0");
    String so = user("SELECT create_sales_order(" + q(customer()) + ",CURRENT_DATE,jsonb_build_array(jsonb_build_object('item_id',"
        + q(item) + "::uuid,'description','Article','quantity',1,'unit_price',2)))");
    user("SELECT confirm_so(" + q(so) + ")");
    String line = user("SELECT id FROM so_lines WHERE so_id=" + q(so));
    String payload = "SELECT post_delivery(" + q(so) + ",jsonb_build_array(jsonb_build_object('so_line_id'," + q(line) + "::uuid,'quantity',1";
    String automatic = payload + ")))";
    String explicit = payload + ",'warehouse_id'," + q(b) + "::uuid)))";
    assertThatThrownBy(() -> user(automatic)).isInstanceOf(SQLException.class).hasMessageContaining("Stock insuffisant");
    assertThatThrownBy(() -> user(explicit)).isInstanceOf(SQLException.class).hasMessageContaining("dépôt de stock actif");
    user("SELECT create_stock_adjustment(" + q(item) + "," + q(a) + ",3,2,current_date,'Disponible')");
    String dn = user(automatic);
    assertThat(user("SELECT warehouse_id FROM stock_movements WHERE reference_id=" + q(dn))).isEqualTo(a);
  }

  @Test
  void foreignOfferCanBecomeManualZeroAndManufacturedDemandDoesNotGenerate() throws Exception {
    assumeFalse(BASELINE);
    price(supplier,"123.1234","USD");
    rule(a);
    owner("UPDATE items SET procurement_mode='manufactured' WHERE id=" + q(item));
    assertThat(user("SELECT generate_replenishment_proposals()")).isEqualTo("0");
    owner("UPDATE items SET procurement_mode='mixed' WHERE id=" + q(item));
    assertThat(user("SELECT generate_replenishment_proposals()")).isEqualTo("1");
    String p = user("SELECT id FROM replenishment_proposals WHERE item_id=" + q(item));
    assertThat(user("SELECT offered_price_amount||'/'||offered_currency||'/'||price_issue FROM replenishment_proposals WHERE id=" + q(p)))
        .isEqualTo("123.1234/USD/currency_mismatch");
    assertThatThrownBy(() -> user("SELECT resolve_replenishment_proposal_price(" + q(p) + ",'0','USD')"))
        .isInstanceOf(SQLException.class).hasMessageContaining("devise de la société");
    user("SELECT resolve_replenishment_proposal_price(" + q(p) + ",'0.0000','EUR')");
    assertThat(user(convert(p))).isEqualTo("1");
    assertThat(user("SELECT price_amount||'/'||price_currency||'/'||price_source||'/'||(supplier_item_id IS NULL)"
        + " FROM requisition_lines WHERE item_id=" + q(item))).isEqualTo("0/EUR/manual/true");
  }

  @Test
  void concurrentGenerationAndConversionKeepOneCoverAcrossPurchaseAndReturns() throws Exception {
    assumeFalse(BASELINE);
    price(supplier,"12.3456","EUR");
    owner("UPDATE supplier_items SET min_order_qty=5,order_multiple=2.5,lead_time_days=3 WHERE tenant_id=" + q(tenant));
    rule(a);
    try (var first=connection(); var pool=Executors.newSingleThreadExecutor()) {
      assertThat(read(first,"SELECT generate_replenishment_proposals()")).isEqualTo("1");
      String name="generate-"+tenant;
      var second=pool.submit(() -> namedUser("SELECT generate_replenishment_proposals()",name));
      try { assertThat(waitForLock(name)).isTrue(); }
      finally { first.commit(); }
      assertThat(second.get(20,TimeUnit.SECONDS)).isEqualTo("1");
    }
    assertThat(user("SELECT count(*) FROM replenishment_proposals WHERE item_id=" + q(item))).isEqualTo("1");
    String p=user("SELECT id FROM replenishment_proposals WHERE item_id=" + q(item));
    assertThat(user("SELECT trim_scale(quantity)||'/'||price_amount||'/'||(expected_date-required_date)"
        + " FROM replenishment_proposals WHERE id=" + q(p))).isEqualTo("5/12.3456/3");
    try (var first=connection(); var pool=Executors.newSingleThreadExecutor()) {
      assertThat(read(first,convert(p))).isEqualTo("1");
      String name="convert-"+tenant;
      var replay=pool.submit(() -> namedUser(convert(p),name));
      try { assertThat(waitForLock(name)).isTrue(); }
      finally { first.commit(); }
      assertThatThrownBy(() -> replay.get(20,TimeUnit.SECONDS)).isInstanceOf(ExecutionException.class)
          .hasCauseInstanceOf(SQLException.class).hasMessageContaining("déjà traitée");
    }

    String pr=user("SELECT requisition_id FROM replenishment_proposals WHERE id=" + q(p));
    assertThat(scopedOnOrder(a)).isEqualTo("5");
    String approver=addUser("admin");
    user("SELECT procurement_submit('PR'," + q(pr) + ")");
    assertThat(scopedOnOrder(a)).isEqualTo("5");
    approve(pr,approver);
    assertThat(scopedOnOrder(a)).isEqualTo("5");
    owner("DELETE FROM supplier_items WHERE tenant_id=" + q(tenant));
    String po=user("SELECT convert_pr_to_po(" + q(pr) + "," + q(supplier) + ")");
    assertThatThrownBy(() -> user("SELECT convert_pr_to_po(" + q(pr) + "," + q(supplier) + ")")).isInstanceOf(SQLException.class);
    assertThat(user("SELECT (o.warehouse_id=r.warehouse_id AND o.required_date=r.required_date)||'/'||l.price_amount||'/'||l.price_source"
        + " FROM purchase_orders o JOIN purchase_requisitions r ON r.po_id=o.id JOIN po_lines l ON l.po_id=o.id WHERE o.id=" + q(po)))
        .isEqualTo("true/12.3456/supplier_item");
    assertThat(scopedOnOrder(a)).isEqualTo("5");
    user("SELECT procurement_submit('PO'," + q(po) + ")");
    approve(po,approver);
    String gr=id(), grLine=id();
    receive(po,gr,grLine,"2.125",b);
    assertThat(scopedOnOrder(a)).isEqualTo("2.875");
    assertThat(user("SELECT trim_scale(on_hand)||'/'||trim_scale(on_order) FROM stock_projection_by_warehouse_view WHERE item_id="
        + q(item) + " AND warehouse_id=" + q(b))).isEqualTo("2.13/0");
    doReturn(gr,grLine,"0.125",false);
    assertThat(scopedOnOrder(a)).isEqualTo("2.875");
    doReturn(gr,grLine,"0.25",true);
    assertThat(scopedOnOrder(a)).isEqualTo("3.125");
  }

  @Test
  void aLegacyOrderRemainsUnallocatedAfterPartialReceipt() throws Exception {
    assumeFalse(BASELINE);
    String po=order(5,null);
    owner("UPDATE purchase_orders SET status='approved' WHERE id="+q(po));
    receive(po,id(),id(),"3",b);
    assertThat(scopedOnOrder(null)).isEqualTo("2");
    assertThat(scopedOnOrder(b)).isEqualTo("0");
  }

  private void receive(String po, String gr, String grLine, String quantity, String warehouse) throws Exception {
    String poLine=user("SELECT id FROM po_lines WHERE po_id=" + q(po));
    try (var c=connection(); var st=c.createStatement()) {
      st.executeUpdate("INSERT INTO goods_receipts(id,tenant_id,po_id,received_by,warehouse_id,gr_number) VALUES ("
          + q(gr) + "," + q(tenant) + "," + q(po) + "," + q(actor) + "," + q(warehouse) + "," + q("BR-" + gr) + ")");
      st.executeUpdate("INSERT INTO gr_lines(id,gr_id,po_line_id,item_id,quantity_received) VALUES ("
          + q(grLine) + "," + q(gr) + "," + q(poLine) + "," + q(item) + "," + quantity + ")");
      st.executeUpdate("UPDATE goods_receipts SET status='completed' WHERE id=" + q(gr));
      c.commit();
    }
  }

  private void approve(String document, String approver) throws Exception {
    String approval=observe("SELECT id FROM procurement_approvals WHERE doc_id="+q(document)+" AND status='pending' ORDER BY level_order LIMIT 1");
    if (approval!=null) as(approver,"SELECT approve_procurement_step("+q(approval)+",'Validation')");
    assertThat(observe("SELECT status FROM purchase_requisitions WHERE id="+q(document)
        +" UNION ALL SELECT status FROM purchase_orders WHERE id="+q(document))).isEqualTo("approved");
  }

  private void doReturn(String gr, String line, String qty, boolean replace) throws Exception {
    user("SELECT create_supplier_return(" + q(gr) + ",'Retour',CURRENT_DATE,jsonb_build_array(jsonb_build_object('gr_line_id',"
        + q(line) + "::uuid,'quantity'," + qty + "))," + replace + ")");
  }

  private String scopedOnOrder(String warehouse) throws Exception {
    return user("SELECT trim_scale(on_order) FROM stock_projection_by_warehouse_view WHERE item_id=" + q(item)
        + " AND warehouse_id IS NOT DISTINCT FROM " + q(warehouse) + "::uuid");
  }

  private String customer() {
    String id=id();
    owner("INSERT INTO customers(id,tenant_id,name) VALUES (" + q(id) + "," + q(tenant) + ",'Client')");
    return id;
  }

  private String addUser(String role) {
    String who=id();
    owner("INSERT INTO auth.users(id) VALUES (" + q(who) + "); INSERT INTO profiles(id,tenant_id,full_name) VALUES ("
        + q(who) + "," + q(tenant) + ",'Responsable')");
    PostgresFixture.grantRoles(DB,who,role,tenant);
    return who;
  }

  private boolean waitForLock(String name) throws Exception {
    long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(8);
    do {
      if ("true".equals(observe("SELECT EXISTS (SELECT FROM pg_stat_activity WHERE application_name=" + q(name)
          + " AND wait_event_type='Lock' AND wait_event='advisory')::text"))) return true;
      Thread.sleep(25);
    } while (System.nanoTime()<until);
    return false;
  }

  private String globalOnOrder() throws Exception {
    return user("SELECT trim_scale(on_order) FROM stock_projection_view WHERE item_id=" + q(item));
  }

  private String requisition(int quantity) {
    String pr = id();
    owner("INSERT INTO purchase_requisitions(id,tenant_id,requested_by) VALUES (" + q(pr) + "," + q(tenant) + "," + q(actor) + ");"
        + " INSERT INTO requisition_lines(requisition_id,item_id,description,quantity,estimated_unit_cost) VALUES ("
        + q(pr) + "," + q(item) + ",'Article'," + quantity + ",0)");
    return pr;
  }

  private String order(int quantity, String requisitionLine) {
    String po = id();
    owner("INSERT INTO purchase_orders(id,tenant_id,supplier_id,created_by) VALUES (" + q(po) + "," + q(tenant) + "," + q(supplier) + "," + q(actor) + ");"
        + " INSERT INTO po_lines(po_id,item_id,description,quantity,requisition_line_id,unit_cost) VALUES ("
        + q(po) + "," + q(item) + ",'Article'," + quantity + "," + q(requisitionLine) + ",0)");
    return po;
  }

  @Test
  void changedNeedRequiresRegenerationBeforePurchase() throws Exception {
    price(supplier,"3","EUR");
    rule(a);
    owner("UPDATE item_replenishment_rules SET method='min_max',reorder_point=10,max_qty=20 WHERE item_id=" + q(item));
    user("SELECT generate_replenishment_proposals()");
    String proposal = user("SELECT id FROM replenishment_proposals WHERE item_id=" + q(item));
    user("SELECT create_stock_adjustment(" + q(item) + "," + q(a) + ",8,2,current_date,'Réception')");
    assertThatThrownBy(() -> user(convert(proposal))).isInstanceOf(SQLException.class).hasMessageContaining("relancez le calcul");
    assertThat(user("SELECT status FROM replenishment_proposals WHERE id=" + q(proposal))).isEqualTo("proposed");
    assertThat(user("SELECT count(*) FROM purchase_requisitions WHERE tenant_id=" + q(tenant))).isEqualTo("0");
    user("SELECT generate_replenishment_proposals()");
    assertThat(user("SELECT trim_scale(quantity) FROM replenishment_proposals WHERE item_id=" + q(item))).isEqualTo("12");
  }

  @Test
  void changedOrderQuantityAndSupplierMultipleEachRequireRefresh() throws Exception {
    price(supplier,"3","EUR");
    rule(a);
    for (String change : new String[]{
        "UPDATE item_replenishment_rules SET order_qty=7 WHERE item_id=" + q(item),
        "UPDATE supplier_items SET min_order_qty=15,order_multiple=4 WHERE item_id=" + q(item)}) {
      user("SELECT generate_replenishment_proposals()");
      String proposal=user("SELECT id FROM replenishment_proposals WHERE item_id=" + q(item));
      owner(change);
      assertThatThrownBy(() -> user(convert(proposal))).isInstanceOf(SQLException.class).hasMessageContaining("relancez le calcul");
      assertThat(user("SELECT status FROM replenishment_proposals WHERE id=" + q(proposal))).isEqualTo("proposed");
    }
    assertThat(user("SELECT count(*) FROM purchase_requisitions WHERE tenant_id=" + q(tenant))).isEqualTo("0");
    user("SELECT generate_replenishment_proposals()");
    assertThat(user("SELECT trim_scale(quantity) FROM replenishment_proposals WHERE item_id=" + q(item))).isEqualTo("16");
  }

  @Test
  void catalogueChecksDisplayedCompanyBeforeReadingOrSaving() throws Exception {
    String stale = "'{\"expected_tenant\":\"" + LEGACY_TENANT + "\"";
    for (String request : new String[]{"'read'," + stale + "}'", "'save_unit'," + stale + ",\"code\":\"OLD\",\"name\":\"Old\"}'"}) {
      assertThatThrownBy(() -> user("SELECT inventory_catalog(" + request + ")"))
        .isInstanceOf(SQLException.class).hasMessageContaining("Société affichée");
    }
    assertThat(user("SELECT inventory_catalog('read',jsonb_build_object('expected_tenant'," + q(tenant) + "::uuid)) ? 'units'")).isEqualTo("t");
  }

  @Test
  void firstSupplierAcceptanceRequiresResolverTerms() throws Exception {
    price(supplier,"3","EUR");
    String ref=user("SELECT id FROM supplier_items WHERE item_id=" + q(item));
    String header="jsonb_build_object('supplier_id'," + q(supplier) + ")";
    String line="jsonb_build_object('item_id'," + q(item) + ",'description','Article','quantity',2,'unit_cost',9,"
      + "'price_amount','9','price_unit','wrong','price_source','supplier_item','price_currency','EUR','supplier_item_id'," + q(ref) + ")";
    for (String invalid : new String[]{line.replace("'wrong'","'unit'"),
        line.replace("'unit_cost',9","'unit_cost',3").replace("'price_amount','9'","'price_amount','3'")}) {
      assertThatThrownBy(() -> draft("PO",null,header,invalid)).isInstanceOf(SQLException.class).hasMessageContaining("incompatible");
    }
    owner("UPDATE supplier_items SET min_order_qty=4 WHERE id=" + q(ref));
    String belowMinimum=line.replace("'unit_cost',9","'unit_cost',3").replace("'price_amount','9'","'price_amount','3'")
        .replace("'wrong'","'unit'");
    assertThatThrownBy(() -> draft("PO",null,header,belowMinimum)).isInstanceOf(SQLException.class).hasMessageContaining("incompatible");
    assertThat(user("SELECT count(*) FROM purchase_orders WHERE tenant_id=" + q(tenant))).isEqualTo("0");
  }

  private void rule(String warehouse) {
    owner("INSERT INTO item_replenishment_rules(tenant_id,item_id,warehouse_id,method,reorder_point,order_qty) VALUES ("
        + q(tenant) + "," + q(item) + "," + q(warehouse) + ",'reorder_point',1,4)");
  }

  private void price(String vendor, String value, String currency) {
    owner("INSERT INTO supplier_items(tenant_id,item_id,supplier_id,unit_price,currency) VALUES ("
        + q(tenant) + "," + q(item) + "," + q(vendor) + "," + value + "," + q(currency) + ")");
  }

  private static String convert(String proposal) {
    return "SELECT convert_replenishment_proposals(ARRAY[" + q(proposal) + "]::uuid[])";
  }

  private Connection connection() throws SQLException { return connection(actor); }

  private static Connection connection(String who) throws SQLException {
    var connection = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD);
    connection.setAutoCommit(false);
    try (var claims = connection.prepareStatement("SELECT set_config('request.jwt.claims',?,true)")) {
      claims.setString(1, "{\"sub\":\"" + who + "\",\"role\":\"authenticated\"}");
      claims.execute();
      return connection;
    } catch (SQLException error) {
      connection.close();
      throw error;
    }
  }

  private String user(String sql) throws Exception { return as(actor, sql); }

  private String namedUser(String sql, String name) throws Exception {
    try (var connection=connection()) {
      read(connection,"SELECT set_config('application_name'," + q(name) + ",true)");
      String result=read(connection,sql);
      connection.commit();
      return result;
    }
  }

  private String as(String who, String sql) throws Exception {
    try (var connection = connection(who)) {
      String result = read(connection, sql);
      connection.commit();
      return result;
    }
  }

  private static String read(Connection connection, String sql) throws SQLException {
    try (var statement = connection.createStatement(); var rows = statement.executeQuery(sql)) {
      return rows.next() ? rows.getString(1) : null;
    }
  }

  private static String observe(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static void owner(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String q(String value) { return value == null ? "NULL" : "'" + value + "'"; }
  private static String id() { return UUID.randomUUID().toString(); }
}
