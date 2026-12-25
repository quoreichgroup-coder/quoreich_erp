package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import java.sql.*;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class DocumentItemPricesIT {
  private static final String DATABASE = "qerp_it_document_item_prices";
  private final String tenant = id(), actor = id();
  private static String id() { return UUID.randomUUID().toString(); }
  private static final String historicInvoice = id();
  @BeforeAll static void migrate() {
    PostgresFixture.configureEmptyContext(DATABASE, (key,value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .target("168").load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    String legacyTenant=id(), legacyUser=id(), legacySupplier=id();
    owner("INSERT INTO tenants(id,name) VALUES ('"+legacyTenant+"','Historique');"
        +"INSERT INTO auth.users(id) VALUES ('"+legacyUser+"'); INSERT INTO suppliers(id,tenant_id,name) VALUES ('"+legacySupplier+"','"+legacyTenant+"','Historique');"
        +"INSERT INTO ap_invoices(id,tenant_id,invoice_number,supplier_id,due_date,created_by) VALUES ('"+historicInvoice+"','"+legacyTenant+"','HIST','"+legacySupplier+"',current_date,'"+legacyUser+"');"
        +"INSERT INTO ap_invoice_lines(tenant_id,invoice_id,line_no,description,quantity,unit_price) VALUES ('"+legacyTenant+"','"+historicInvoice+"',1,'Historique',1,9999999999999999.99)");
    Flyway.configure().dataSource(PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
  }
  @BeforeEach void setup() {
    owner("INSERT INTO tenants(id,name,currency) VALUES ('"+tenant+"','Prix','XOF'); INSERT INTO auth.users(id) VALUES ('"+actor+"');"
        +"INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"+actor+"','"+tenant+"','Commercial')");
    PostgresFixture.completeCompanyFixture(DATABASE,tenant);
    PostgresFixture.grantRoles(DATABASE,actor,"sales_rep",tenant);
  }
  private String item(String kind, String price, String currency) {
    String item=id();
    owner("INSERT INTO items(id,tenant_id,code,name,item_type,selling_price,sales_price_currency) VALUES ('"+item+"','"+tenant+"','"+item+"','Article','"+kind+"',"+price+","+currency+")");
    return item;
  }
  @Test void salesOnlyCanReadActiveCompanyItemsAndResolveConfirmedZero() throws Exception {
    String stock=item("stock","0","'XOF'"), legacy=item("service","15","NULL");
    owner("UPDATE tenant_modules SET status='inactive' WHERE tenant_id='"+tenant+"' AND module_name='Inventory'");
    assertThat(asUser("SELECT p->>'unit_precision' FROM jsonb_array_elements(document_item_page('sale',NULL,'"+tenant+"')) p WHERE p->>'id'='"+stock+"'")).isNotNull();
    String sale="SELECT resolve_item_price('"+stock+"','sale',NULL,'XOF',current_date,1)";
    assertThat(asUser(sale+"->>'amount'")).isEqualTo("0");
    assertThat(asUser("SELECT jsonb_typeof(resolve_item_price('"+stock+"','sale',NULL,'XOF')->'amount')")).isEqualTo("string");
    assertThat(asUser("SELECT resolve_item_price('"+stock+"','sale',NULL,'EUR')->>'matched'")).isEqualTo("false");
    assertThat(asUser("SELECT resolve_item_price('"+legacy+"','sale',NULL,'XOF')->>'amount'")).isNull();
    assertThatThrownBy(() -> asUser("SELECT resolve_item_price('"+stock+"','purchase')")).isInstanceOf(SQLException.class).hasMessageContaining("interdit");
    owner("UPDATE items SET status='inactive' WHERE id='"+legacy+"'");
    assertThat(asUser("SELECT document_item_page('sale',NULL,'"+tenant+"')::text")).contains(stock).doesNotContain(legacy);
    assertThatThrownBy(() -> asUser("SELECT document_item_page('sale',NULL,'"+id()+"')")).isInstanceOf(SQLException.class);
    owner("UPDATE tenant_modules SET status='inactive' WHERE tenant_id='"+tenant+"' AND module_name='Sales'");
    assertThatThrownBy(() -> asUser(sale)).isInstanceOf(SQLException.class).hasMessageContaining("interdit");
  }
  @Test void oldInvoiceAndFullPrecisionSupplierUnitCostSurvivePostingScale() throws Exception {
    assertThat(text("SELECT unit_price||'/'||net_amount FROM ap_invoice_lines WHERE invoice_id='"+historicInvoice+"'"))
        .isEqualTo("9999999999999999.99/9999999999999999.99");
    PostgresFixture.grantRoles(DATABASE,actor,"admin",tenant);
    String supplier=id(),invoice=id(), stock=item("stock","12","'XOF'");
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('"+supplier+"','"+tenant+"','Vendor');"
        +"INSERT INTO ap_invoices(id,tenant_id,invoice_number,supplier_id,due_date,created_by) VALUES ('"+invoice+"','"+tenant+"','NEW','"+supplier+"',current_date,'"+actor+"')");
    asUser("INSERT INTO ap_invoice_lines(tenant_id,invoice_id,line_no,description,quantity,unit_price,item_id,price_amount,price_currency,price_source,price_unit)"
        +" VALUES ('"+tenant+"','"+invoice+"',1,'Article',8,0.125,'"+stock+"','0.125','XOF','manual','kg') RETURNING id");
    assertThat(text("SELECT unit_price||'/'||net_amount FROM ap_invoice_lines WHERE invoice_id='"+invoice+"'")).isEqualTo("0.125/1.00");
    assertThatThrownBy(() -> asUser("INSERT INTO ap_invoice_lines(tenant_id,invoice_id,line_no,description,quantity,unit_price,price_amount,price_source)"
        +" VALUES ('"+tenant+"','"+invoice+"',2,'Montant incohérent',1,8,'88','manual') RETURNING id"))
        .isInstanceOf(SQLException.class).hasMessageContaining("Montant du prix");
    assertThat(text("SELECT total FROM ap_invoices WHERE id='"+invoice+"'")).isEqualTo("1.00");
  }
  @Test void supplierPriceRequiresCorrectDateCurrencyQuantityAndTenant() throws Exception {
    PostgresFixture.grantRoles(DATABASE,actor,"procurement_l1",tenant);
    String stock=item("stock","12","'XOF'"), supplier=id();
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('"+supplier+"','"+tenant+"','Vendor');"
        +"INSERT INTO supplier_items(tenant_id,supplier_id,item_id,unit_price,currency,min_order_qty,order_multiple,valid_from,valid_to)"
        +" VALUES ('"+tenant+"','"+supplier+"','"+stock+"',12345678901234.9876,'EUR',4,2,'2026-01-01','2026-12-31')");
    owner("UPDATE tenant_modules SET status='inactive' WHERE tenant_id='"+tenant+"' AND module_name='Inventory'");
    String query="SELECT resolve_item_price('"+stock+"','purchase','"+supplier+"',";
    assertThat(asUser(query+"'EUR','2026-01-01',4)->>'amount'")).isEqualTo("12345678901234.9876");
    for(String args: new String[]{"'USD','2026-01-01',4","'EUR','2027-01-01',4","'EUR','2026-01-01',2","'EUR','2026-01-01',5"})
      assertThat(asUser(query+args+")->>'amount'")).isNull();
    assertThat(asUser("SELECT resolve_item_price('"+id()+"','purchase','"+supplier+"','EUR','2026-02-01',4)->>'amount'")).isNull();
  }
  @Test void quoteOrderAndDeliveryKeepAcceptedSnapshotAndMoveOnlyStockOnce() throws Exception {
    PostgresFixture.grantRoles(DATABASE,actor,"admin",tenant);
    String stock=item("stock","100","'XOF'"), service=item("service","12","'XOF'"), nonStock=item("non_stock","9","'XOF'");
    String customer=id();
    owner("INSERT INTO customers(id,tenant_id,name) VALUES ('"+customer+"','"+tenant+"','Client');"
        +"UPDATE inventory_settings SET auto_je_on_movement=false WHERE tenant_id='"+tenant+"';"
        +"UPDATE sales_settings SET auto_invoice_on_delivery=false,reserve_stock_on_confirm=false WHERE tenant_id='"+tenant+"'");
    asUser("SELECT create_stock_adjustment('"+stock+"',NULL,3,7,current_date,'Stock initial')");
    String lines=asUser("SELECT jsonb_agg(jsonb_build_object('item_id',i.id,'description',i.name,'quantity',1,'unit_price',r->>'amount','price_amount',r->>'amount',"
        +"'price_unit',r->>'unit','price_currency',r->>'currency','price_source',r->>'source')) FROM items i"
        +" CROSS JOIN LATERAL resolve_item_price(i.id,'sale',NULL,'XOF') r WHERE i.tenant_id='"+tenant+"'");
    assertThatThrownBy(() -> asUser("SELECT create_sales_quotation('"+customer+"',current_date,current_date,'"+lines.replace("XOF","EUR")+"'::jsonb)"))
        .isInstanceOf(SQLException.class).hasMessageContaining("Devise du prix");
    String wrongSalesUnit=lines.replace("\"price_unit\": \"unit\"","\"price_unit\": \"wrong\"");
    assertThat(wrongSalesUnit).isNotEqualTo(lines);
    assertThatThrownBy(() -> asUser("SELECT create_sales_quotation('"+customer+"',current_date,current_date,'"+wrongSalesUnit+"'::jsonb)"))
        .isInstanceOf(SQLException.class).hasMessageContaining("incompatible");
    assertThat(text("SELECT count(*) FROM quotations WHERE customer_id='"+customer+"'")).isEqualTo("0");
    String quote=asUser("SELECT create_sales_quotation('"+customer+"',current_date,current_date,'"+lines+"'::jsonb)");
    owner("UPDATE items SET selling_price=1000 WHERE id='"+stock+"'");
    asUser("SELECT update_sales_quotation('"+quote+"','"+customer+"',current_date,current_date,'"+lines+"'::jsonb)");
    String order=asUser("SELECT confirm_quote_to_so('"+quote+"')");
    asUser("SELECT confirm_so('"+order+"')");
    String deliveryLines=asUser("SELECT jsonb_agg(jsonb_build_object('so_line_id',id,'quantity',1)) FROM so_lines WHERE so_id='"+order+"'");
    String delivery=asUser("SELECT post_delivery('"+order+"','"+deliveryLines+"'::jsonb)");
    assertThatThrownBy(()->asUser("SELECT post_delivery('"+order+"','"+deliveryLines+"'::jsonb)")).isInstanceOf(SQLException.class);
    assertThat(text("SELECT count(*) FROM dn_lines d JOIN so_lines s ON s.id=d.so_line_id JOIN quote_lines q ON q.id=s.quote_line_id"
        +" WHERE d.dn_id='"+delivery+"' AND d.item_id=s.item_id AND s.item_id=q.item_id AND d.price_amount=q.price_amount AND d.price_currency='XOF'"
        +" AND d.price_source='sales_default' AND d.price_unit=q.price_unit")).isEqualTo("3");
    assertThat(text("SELECT count(*) FROM stock_movements WHERE reference_id='"+delivery+"'")).isEqualTo("1");
    assertThat(text("SELECT trim_scale(average_cost)||'/'||trim_scale(quantity_on_hand) FROM items WHERE id='"+stock+"'")).isEqualTo("7/2");
    assertThat(text("SELECT price_amount FROM dn_lines WHERE dn_id='"+delivery+"' AND item_id='"+stock+"'")).isEqualTo("100");
  }
  @Test void foreignCurrencyOrderCanBeDeliveredAtItsOrderCurrency() throws Exception {
    // delivery_notes have no currency column: the delivery line keeps the order's currency.
    PostgresFixture.grantRoles(DATABASE,actor,"admin",tenant);
    String stock=item("stock","25","'USD'"), customer=id();
    owner("INSERT INTO customers(id,tenant_id,name,currency) VALUES ('"+customer+"','"+tenant+"','Client USD','USD');"
        +"INSERT INTO exchange_rates(tenant_id,base_currency,currency,rate_date,rate,source) VALUES ('"+tenant+"','XOF','USD',current_date-1,600,'Banque');"
        +"UPDATE inventory_settings SET auto_je_on_movement=false WHERE tenant_id='"+tenant+"';"
        +"UPDATE sales_settings SET auto_invoice_on_delivery=false,reserve_stock_on_confirm=false WHERE tenant_id='"+tenant+"'");
    asUser("SELECT create_stock_adjustment('"+stock+"',NULL,3,7,current_date,'Stock initial')");
    String lines=asUser("SELECT jsonb_agg(jsonb_build_object('item_id',i.id,'description',i.name,'quantity',1,'unit_price',r->>'amount','price_amount',r->>'amount',"
        +"'price_unit',r->>'unit','price_currency',r->>'currency','price_source',r->>'source')) FROM items i"
        +" CROSS JOIN LATERAL resolve_item_price(i.id,'sale',NULL,'USD') r WHERE i.id='"+stock+"'");
    String quote=asUser("SELECT create_sales_quotation('"+customer+"',current_date,current_date,'"+lines+"'::jsonb)");
    String order=asUser("SELECT confirm_quote_to_so('"+quote+"')");
    asUser("SELECT confirm_so('"+order+"')");
    assertThat(text("SELECT currency||'/'||(SELECT price_currency FROM so_lines WHERE so_id=o.id) FROM sales_orders o WHERE id='"+order+"'"))
        .isEqualTo("USD/USD");
    String deliveryLines=asUser("SELECT jsonb_agg(jsonb_build_object('so_line_id',id,'quantity',1)) FROM so_lines WHERE so_id='"+order+"'");
    String delivery=asUser("SELECT post_delivery('"+order+"','"+deliveryLines+"'::jsonb)");
    assertThat(text("SELECT price_currency||'/'||price_amount FROM dn_lines WHERE dn_id='"+delivery+"'")).isEqualTo("USD/25");
  }
  @Test void changedRfqCostNeverChangesTheSourceArticle() throws Exception {
    PostgresFixture.grantRoles(DATABASE,actor,"admin",tenant);
    String a=item("stock","10","'XOF'"), b=item("service","20","'XOF'");
    String pr=id(), src=id(), po=id(), supplier=id();
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('"+supplier+"','"+tenant+"','Vendeur');"
        +"INSERT INTO purchase_requisitions(id,tenant_id,requested_by) VALUES ('"+pr+"','"+tenant+"','"+actor+"');"
        +"INSERT INTO requisition_lines(id,requisition_id,item_id,description,quantity,estimated_unit_cost) VALUES ('"+src+"','"+pr+"','"+a+"','Article',1,10);"
        +"INSERT INTO purchase_orders(id,tenant_id,supplier_id,created_by) VALUES ('"+po+"','"+tenant+"','"+supplier+"','"+actor+"')");
    String insert="INSERT INTO po_lines(po_id,requisition_line_id,item_id,description,quantity,unit_cost) VALUES ('"+po+"','"+src+"','";
    assertThatThrownBy(()->asUser(insert+b+"','Autre article',1,99) RETURNING id")).isInstanceOf(SQLException.class).hasMessageContaining("Article incompatible");
    assertThat(asUser(insert+a+"','Offre retenue',1,99) RETURNING price_source")).isEqualTo("manual");
  }

  private String save(String kind,String doc,String expected,String header,String lines,String analytics) throws SQLException {
    return asUser("SELECT save_document_draft('"+kind+"',"+(doc==null?"NULL":"'"+doc+"'")+",'"+expected+"','"+header+"'::jsonb,'"
        +lines+"'::jsonb,'"+analytics+"'::jsonb)->>'id'");
  }

  @Test void commercialPreviewMatchesDraftLineAndHeaderCalculations() throws Exception {
    PostgresFixture.grantRoles(DATABASE, actor, "admin", tenant);
    String supplier = id(), customer = id(), tax = id();
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('"+supplier+"','"+tenant+"','Vendeur');"
        +"INSERT INTO customers(id,tenant_id,name) VALUES ('"+customer+"','"+tenant+"','Client');"
        +"INSERT INTO tax_codes(id,tenant_id,code,name,rate) VALUES ('"+tax+"','"+tenant+"','PREVIEW18','TVA 18',18)");
    String lines = """
        [
          {"description":"1","quantity":"1","unit_price":"90071992547409.91","tax_code_id":"%1$s"},
          {"description":"2","quantity":"8","unit_price":"0.125","tax_code_id":"%1$s"},
          {"description":"3","quantity":"1","unit_price":"1.005","tax_code_id":"%1$s"},
          {"description":"4","quantity":"1","unit_price":"2.6750","tax_code_id":"%1$s"},
          {"description":"5","quantity":"2","unit_price":"1.0050","discount_pct":"12.5","tax_code_id":"%1$s"},
          {"description":"6","quantity":"1","unit_price":"100","discount_pct":"10.005","tax_code_id":"%1$s"},
          {"description":"7","quantity":"1","unit_price":"0","tax_code_id":"%1$s"}
        ]
        """.formatted(tax);
    String expectedLines = "90071992547409.91/16212958658533.78,1.00/0.18,1.01/0.18,"
        +"2.68/0.48,1.76/0.32,89.99/16.20,0.00/0.00";
    String expectedHeader = "90071992547506.35/16212958658551.14/106284951206057.49";
    String quote = asUser("SELECT create_sales_quotation('"+customer+"',current_date,current_date,'"+lines+"'::jsonb)");
    assertThat(text("SELECT string_agg(total||'/'||tax_amount,',' ORDER BY description) FROM quote_lines WHERE quotation_id='"+quote+"'"))
        .isEqualTo(expectedLines);
    assertThat(text("SELECT total||'/'||tax_amount||'/'||total_ttc FROM quotations WHERE id='"+quote+"'"))
        .isEqualTo(expectedHeader);
    String header = """
        {"supplier_id":"%s","invoice_number":"PREVIEW","invoice_date":"2026-11-30","due_date":"2026-12-01"}
        """.formatted(supplier);
    String invoice = save("AP", null, tenant, header, lines, "null");
    assertThat(text("SELECT string_agg(net_amount||'/'||tax_amount,',' ORDER BY line_no) FROM ap_invoice_lines WHERE invoice_id='"+invoice+"'"))
        .isEqualTo(expectedLines);
    assertThat(text("SELECT subtotal||'/'||tax_amount||'/'||total FROM ap_invoices WHERE id='"+invoice+"'"))
        .isEqualTo(expectedHeader);
  }

  @Test void commercialDraftEditsKeepDecimalQuantitiesAndCurrencyRounding() throws Exception {
    PostgresFixture.grantRoles(DATABASE, actor, "admin", tenant);
    String supplier = id(), customer = id();
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('"+supplier+"','"+tenant+"','Vendeur');"
        +"INSERT INTO customers(id,tenant_id,name) VALUES ('"+customer+"','"+tenant+"','Client')");
    String quantity = "99999999999999.9999";
    String line = """
        [{"description":"Historique","quantity":"%s","unit_price":"0.125"}]
        """.formatted(quantity);
    String quote = asUser("SELECT create_sales_quotation('"+customer+"',current_date,current_date,'"+line+"'::jsonb)");
    asUser("SELECT update_sales_quotation('"+quote+"','"+customer+"',current_date,current_date,'"+line+"'::jsonb)");
    assertThat(text("SELECT quantity::text FROM quote_lines WHERE quotation_id='"+quote+"'")).isEqualTo(quantity);
    String poHeader = "{\"supplier_id\":\""+supplier+"\"}";
    String poLine = line.replace("unit_price", "unit_cost");
    String prLine = line.replace("unit_price", "estimated_unit_cost");
    String pr = save("PR", null, tenant, "{\"description\":\"Demande historique\"}", prLine, "null");
    String sourceLine = text("SELECT id::text FROM requisition_lines WHERE requisition_id='"+pr+"'");
    String linkedPOLine = poLine.replace("\"description\"", "\"requisition_line_id\":\""+sourceLine+"\",\"description\"");
    String po = save("PO", null, tenant, poHeader, linkedPOLine, "null");
    save("PO", po, tenant, poHeader, linkedPOLine, "null");
    assertThat(text("SELECT quantity||'/'||requisition_line_id FROM po_lines WHERE po_id='"+po+"'")).isEqualTo(quantity+"/"+sourceLine);
    String tinyPoLines = """
        [{"description":"1","quantity":1,"unit_cost":"0.005"},{"description":"2","quantity":1,"unit_cost":"0.005"}]
        """;
    String basePO = save("PO", null, tenant, poHeader, tinyPoLines, "null");
    assertThat(text("SELECT round(total,2)::text FROM purchase_orders WHERE id='"+basePO+"'")).isEqualTo("0.01");
    String fxPO = save("PO", null, tenant, poHeader.replace("}", ",\"currency\":\"EUR\",\"exchange_rate\":1}"), tinyPoLines, "null");
    assertThat(text("SELECT fx_total::text FROM purchase_orders WHERE id='"+fxPO+"'")).isEqualTo("0.02");

    String invoiceHeader = """
        {"supplier_id":"%s","invoice_number":"DECIMAL-QTY","invoice_date":"2026-11-30","due_date":"2026-12-01"}
        """.formatted(supplier);
    String invoice = save("AP", null, tenant, invoiceHeader, line, "null");
    save("AP", invoice, tenant, invoiceHeader, line, "null");
    assertThat(text("SELECT quantity::text FROM ap_invoice_lines WHERE invoice_id='"+invoice+"'")).isEqualTo(quantity);
    String fxInvoiceHeader = invoiceHeader.replace("DECIMAL-QTY", "PREVIEW-EUR").replace("}", ",\"currency\":\"EUR\",\"exchange_rate\":1}");
    String fxInvoice = save("AP", null, tenant, fxInvoiceHeader, """
        [{"description":"Échelles","quantity":"1.00005","unit_price":"100.00495","fx_unit_price":"100.00495"}]
        """, "null");
    assertThat(text("SELECT quantity||'/'||fx_unit_price||'/'||fx_net_amount FROM ap_invoice_lines WHERE invoice_id='"+fxInvoice+"'"))
        .isEqualTo("1.0001/100.0050/100.02");
  }

  private String snapshot(String ht,String lt,String fk,String ha,String la,String doc) {
    return text("SELECT jsonb_build_array(to_jsonb(h),(SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM "+lt+" l WHERE l."+fk+"=h.id),"
        +"(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.axis_id) FROM "+ha+" a WHERE a.document_id=h.id),"
        +"(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.line_id,a.axis_id) FROM "+la+" a JOIN "+lt+" l ON l.id=a.line_id WHERE l."+fk+"=h.id))"
        +" FROM "+ht+" h WHERE h.id='"+doc+"'");
  }

  @Test void atomicDraftsRestoreEveryRowWhenALaterLineOrAnalyticFails() throws Exception {
    PostgresFixture.grantRoles(DATABASE,actor,"admin",tenant);
    String vendor=id(), axis=id(), value=id();
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('"+vendor+"','"+tenant+"','Vendor');"
        +"INSERT INTO analytic_axes(id,tenant_id,code,name) VALUES ('"+axis+"','"+tenant+"','C','Centre');"
        +"INSERT INTO analytic_values(id,tenant_id,axis_id,code,name) VALUES ('"+value+"','"+tenant+"','"+axis+"','E','Est')");
    String section="{\""+axis+"\":\""+value+"\"}", badSection=section.replace(value,id());
    for (String[] k:new String[][]{
        {"PR","purchase_requisitions","requisition_lines","requisition_id","purchase_requisition_analytics","requisition_line_analytics","estimated_unit_cost","pr_number"},
        {"PO","purchase_orders","po_lines","po_id","purchase_order_analytics","po_line_analytics","unit_cost","po_number"},
        {"AP","ap_invoices","ap_invoice_lines","invoice_id","ap_invoice_analytics","ap_invoice_line_analytics","unit_price","invoice_number"}}) {
      // V370 : demandes et commandes sont numérotées par la base ; seule la facture fournisseur porte un numéro saisi.
      String number="OLD-"+k[0], header="{"+(k[0].equals("AP")?"\""+k[7]+"\":\""+number+"\",":"")
          +"\"supplier_id\":\""+vendor+"\",\"due_date\":\"2026-12-31\"}";
      String line="{\"description\":\"Ligne\",\"quantity\":2,\""+k[6]+"\":\"11.25\",\"price_source\":\"manual\",\"price_amount\":\"11.25\",\"analytics\":"+section+"}";
      String doc=save(k[0],null,tenant,header,"["+line+"]",section);
      String before=snapshot(k[1],k[2],k[3],k[4],k[5],doc);
      // V370 : la base numérote demandes et commandes ; seule la facture fournisseur garde le numéro saisi.
      assertThat(before).contains(value,"11.25",k[0].equals("AP")?number:k[0]+"-");
      for(String failure:new String[]{line.replace("\"price_amount\":\"11.25\"","\"price_amount\":\"55\""),line.replace(section,badSection)}) {
        String pair="["+line+","+failure+"]";
        assertThatThrownBy(()->save(k[0],doc,tenant,header.replace(number,"NEW"),pair,"{}")).isInstanceOf(SQLException.class);
        assertThat(snapshot(k[1],k[2],k[3],k[4],k[5],doc)).isEqualTo(before);
        assertThatThrownBy(()->save(k[0],null,tenant,header.replace(number,"ORPHAN"),pair,section)).isInstanceOf(SQLException.class);
        assertThat(text("SELECT count(*) FROM "+k[1]+" WHERE tenant_id='"+tenant+"' AND "+k[7]+"='ORPHAN'")).isEqualTo("0");
      }
      assertThat(save(k[0],doc,tenant,header.replace(number,"NEW-"+k[0]),"["+line+"]",section)).isEqualTo(doc);
    }
  }

  @Test void draftWritesCheckRoleCompanyModuleAndFinalStatus() throws Exception {
    String vendor=id(),header="{\"invoice_number\":\"DRAFT\",\"supplier_id\":\""+vendor+"\",\"due_date\":\"2026-12-31\"}";
    String lines="[{\"quantity\":1,\"description\":\"A\",\"unit_price\":2}]";
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('"+vendor+"','"+tenant+"','Vendeur')");
    assertThatThrownBy(()->save("AP",null,tenant,header,lines,"null")).isInstanceOf(SQLException.class).hasMessageContaining("interdite");
    PostgresFixture.grantRoles(DATABASE,actor,"admin",tenant);
    String draft=save("AP",null,tenant,header,lines,"null");
    assertThatThrownBy(()->save("AP",draft,id(),header,lines,"null")).isInstanceOf(SQLException.class).hasMessageContaining("interdite");
    assertThatThrownBy(()->save("AP",historicInvoice,tenant,header,lines,"null")).isInstanceOf(SQLException.class).hasMessageContaining("introuvable");
    owner("UPDATE tenant_modules SET status='inactive' WHERE tenant_id='"+tenant+"' AND module_name='AP'");
    assertThatThrownBy(()->save("AP",draft,tenant,header,lines,"null")).isInstanceOf(SQLException.class).hasMessageContaining("interdite");
    owner("UPDATE tenant_modules SET status='active' WHERE tenant_id='"+tenant+"' AND module_name='AP';"
        +"UPDATE ap_invoices SET status='posted' WHERE id='"+draft+"'");
    assertThatThrownBy(()->save("AP",draft,tenant,header,lines,"null")).isInstanceOf(SQLException.class).hasMessageContaining("modifiée");
  }

  @Test void supplierReferenceMustBelongToTheSupplierOfTheDocument() throws Exception {
    PostgresFixture.grantRoles(DATABASE,actor,"admin",tenant);
    String a=id(),b=id(),ref=id(),stock=item("stock","10","'XOF'");
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('"+a+"','"+tenant+"','A'),('"+b+"','"+tenant+"','B');"
        +"INSERT INTO supplier_items(id,tenant_id,supplier_id,item_id,unit_price,currency) VALUES ('"+ref+"','"+tenant+"','"+a+"','"+stock+"',10,'XOF')");
    for(String k:new String[]{"AP","PO"}) {
      owner("UPDATE supplier_items SET unit_price=10 WHERE id='"+ref+"'");
      String header="{\"invoice_number\":\"A\",\"due_date\":\"2026-12-31\",\"supplier_id\":\""+a+"\"}";
      String lines="[{\"description\":\"A\",\"quantity\":1,\""+(k.equals("AP")?"unit_price":"unit_cost")+"\":10,"
          +"\"item_id\":\""+stock+"\",\"price_source\":\"supplier_item\",\"supplier_item_id\":\""+ref+"\"}]";
      String doc=save(k,null,tenant,header,lines,"null");
      owner("UPDATE supplier_items SET unit_price=20 WHERE id='"+ref+"'");
      assertThat(save(k,doc,tenant,header,lines,"null")).isEqualTo(doc);
      assertThatThrownBy(()->save(k,doc,tenant,header.replace(a,b),lines,"null")).isInstanceOf(SQLException.class).hasMessageContaining("incompatible");
    }
  }
  @Test void retiredSupplierPriceRemainsUsableOnlyOnItsHistoricalDraftOrItsSourceOrder() throws Exception {
    PostgresFixture.grantRoles(DATABASE,actor,"admin",tenant);
    String vendor=id(), ref=id(), stock=item("stock","10","'XOF'");
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('"+vendor+"','"+tenant+"','Vendor');"
        +"INSERT INTO supplier_items(id,tenant_id,supplier_id,item_id,unit_price,currency) VALUES ('"+ref+"','"+tenant+"','"+vendor+"','"+stock+"',10,'XOF')");
    String header="{\"supplier_id\":\""+vendor+"\"}";
    String poLine="[{\"description\":\"Article\",\"quantity\":1,\"unit_cost\":10,\"item_id\":\""+stock+"\",\"price_amount\":\"10\","
        +"\"price_currency\":\"XOF\",\"price_source\":\"supplier_item\",\"supplier_item_id\":\""+ref+"\"}]";
    String po=save("PO",null,tenant,header,poLine,"null");
    owner("DELETE FROM supplier_items WHERE id='"+ref+"'");
    assertThat(save("PO",po,tenant,header,poLine,"null")).isEqualTo(po);
    assertThatThrownBy(()->save("PO",null,tenant,header,poLine,"null")).isInstanceOf(SQLException.class).hasMessageContaining("incompatible");
    assertThatThrownBy(()->save("PO",po,tenant,header,poLine.replace(ref,id()),"null")).isInstanceOf(SQLException.class).hasMessageContaining("incompatible");
    assertThatThrownBy(()->save("PO",po,tenant,header,poLine.replace("\"unit_cost\":10","\"unit_cost\":11").replace("\"price_amount\":\"10\"","\"price_amount\":\"11\""),"null")).isInstanceOf(SQLException.class).hasMessageContaining("incompatible");
    String source=text("SELECT id FROM po_lines WHERE po_id='"+po+"'");
    String ap=save("AP",null,tenant,"{\"supplier_id\":\""+vendor+"\",\"invoice_number\":\"COPY\",\"due_date\":\"2026-12-31\",\"po_id\":\""+po+"\"}",
        poLine.replace("\"unit_cost\":10","\"unit_price\":10,\"po_line_id\":\""+source+"\""),"null");
    assertThat(text("SELECT price_amount||'/'||supplier_item_id FROM ap_invoice_lines WHERE invoice_id='"+ap+"'")).isEqualTo("10/"+ref);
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
