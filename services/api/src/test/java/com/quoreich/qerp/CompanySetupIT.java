package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.quoreich.qerp.tenant.TenantContextHolder;
import com.quoreich.qerp.tenant.TenantPrincipal;
import java.util.UUID;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.ObjectMapper;

/** Exercises session scoping, saved wizard progress, and the direct SQL/Supabase boundary. */
@SpringBootTest
@AutoConfigureMockMvc
class CompanySetupIT {
  private static final String DATABASE = "qerp_it_company_setup";
  @Autowired private MockMvc mvc;
  @Autowired private JdbcTemplate jdbc;
  @Autowired private TransactionTemplate transactions;
  private String user;
  private String tenant;

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void createCompany() {
    user = UUID.randomUUID().toString();
    tenant = UUID.randomUUID().toString();
    owner("INSERT INTO auth.users(id) VALUES ('" + user + "');"
        + "INSERT INTO tenants(id,name) VALUES ('" + tenant + "','New company');"
        + "INSERT INTO profiles(id,tenant_id) VALUES ('" + user + "','" + tenant + "');"
        + "INSERT INTO user_role_assignments(user_id,role_id,tenant_id) SELECT '" + user + "',r.id,'" + tenant
        + "' FROM erp_roles r WHERE r.tenant_id='" + tenant + "' AND r.code='admin'");
  }

  @AfterEach
  void clearContext() { TenantContextHolder.clear(); }

  @Test
  void newCompanyResumesAtIdentityWithoutActivatingBusinessModules() throws Exception {
    mvc.perform(get("/api/v1/company/setup").with(jwt().jwt(b -> b.subject(user))))
        .andExpect(status().isOk()).andExpect(jsonPath("$.tenant_id").value(tenant))
        .andExpect(jsonPath("$.status").value("in_progress")).andExpect(jsonPath("$.step").value(2))
        .andExpect(jsonPath("$.is_admin").value(true)).andExpect(jsonPath("$.company.name").value("New company"));
    assertThat(PostgresFixture.countAsAdmin(DATABASE,
        "SELECT count(*) FROM tenant_modules WHERE tenant_id='" + tenant + "' AND status='active' AND module_name<>'Admin'"))
        .isZero();
  }

  @Test
  void authenticatedUnboundUserCreatesExactlyOneCompanyAndResumesItsSetup() throws Exception {
    String unbound = UUID.randomUUID().toString();
    String name = "Onboarding " + unbound;
    owner("INSERT INTO auth.users(id) VALUES ('" + unbound + "'); INSERT INTO profiles(id) VALUES ('" + unbound + "')");
    var response = mvc.perform(post("/api/v1/admin/onboarding/create").with(jwt().jwt(b -> b.subject(unbound)))
        .contentType("application/json").content("{\"value\":\"" + name + "\"}"))
        .andExpect(status().isOk()).andReturn().getResponse();
    String created = new ObjectMapper().readTree(response.getContentAsString()).asText();
    mvc.perform(get("/api/v1/company/setup").with(jwt().jwt(b -> b.subject(unbound))))
        .andExpect(status().isOk()).andExpect(jsonPath("$.tenant_id").value(created))
        .andExpect(jsonPath("$.is_admin").value(true)).andExpect(jsonPath("$.status").value("in_progress"))
        .andExpect(jsonPath("$.step").value(2));
    mvc.perform(post("/api/v1/admin/onboarding/create").with(jwt().jwt(b -> b.subject(unbound)))
        .contentType("application/json").content("{\"value\":\"" + name + "\"}"))
        .andExpect(status().isForbidden());
    assertThat(PostgresFixture.countAsAdmin(DATABASE,"SELECT count(*) FROM tenants WHERE name='" + name + "'"))
        .isEqualTo(1);
    assertThat(PostgresFixture.countAsAdmin(DATABASE,"SELECT count(*) FROM tenant_modules WHERE tenant_id='" + created + "' AND module_name<>'Admin'"))
        .isZero();
  }

  @Test
  void bulkAlertResolutionCountsAndMutatesOnlyActiveModuleAlerts() throws Exception {
    completeSetup();
    owner("INSERT INTO erp_alerts(tenant_id,module,alert_type,severity,title,message) VALUES"
        + " ('" + tenant + "','Inventory','activation_test','warning','Hidden alert','Dormant module'),"
        + " ('" + tenant + "','Admin','activation_test','warning','Core alert','Core metadata')");
    mvc.perform(post("/api/v1/alerts/resolve-all").with(jwt().jwt(b -> b.subject(user)))
        .contentType("application/json").content("{}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$").value(1));
    assertThat(PostgresFixture.countAsAdmin(DATABASE,"SELECT count(*) FROM erp_alerts WHERE tenant_id='" + tenant
        + "' AND module='Inventory' AND NOT is_resolved")).isEqualTo(1);
  }

  @Test
  void laterLedgerMigrationCannotReopenDirectRpcAccess() throws Exception {
    completeSetup();
    TenantContextHolder.set(new TenantPrincipal(UUID.fromString(user), UUID.fromString(tenant)));
    assertThatThrownBy(() -> jdbc.queryForObject("SELECT public.create_gl_batch('AR',CURRENT_DATE)",Object.class))
        .rootCause().hasMessageContaining("module_inactive");
    assertThatThrownBy(() -> jdbc.queryForObject("SELECT public.reverse_journal_entry(?::uuid)",Object.class,UUID.randomUUID().toString()))
        .rootCause().hasMessageContaining("module_inactive");
    assertThatThrownBy(() -> jdbc.queryForObject("SELECT public.close_gl_period(to_char(CURRENT_DATE,'YYYY-MM'))",Object.class))
        .rootCause().hasMessageContaining("module_inactive");
    assertThat(jdbc.queryForObject("SELECT count(*) FROM gl_transfer_modules",Integer.class)).isZero();
    assertThatThrownBy(() -> jdbc.update("INSERT INTO gl_transfer_settings(tenant_id,module_code) VALUES (?::uuid,'AR')",tenant))
        .rootCause().hasMessageContaining("permission denied for table gl_transfer_settings");
  }

  @Test
  void crmOnlyKeepsSharedCustomerReadsAndDoesNotGrantArWritesOrNewPermissions() throws Exception {
    completeSetup();
    mvc.perform(post("/api/v1/admin/modules/CRM/activate").with(jwt().jwt(b -> b.subject(user)))
        .contentType("application/json").content("{\"modules\":[\"CRM\"]}"))
        .andExpect(status().isOk());
    owner("INSERT INTO customers(tenant_id,name) VALUES ('" + tenant + "','CRM shared customer')");
    mvc.perform(get("/api/v1/customers").with(jwt().jwt(b -> b.subject(user))))
        .andExpect(status().isOk()).andExpect(jsonPath("$[?(@.name == 'CRM shared customer')]").isNotEmpty());
    TenantContextHolder.set(new TenantPrincipal(UUID.fromString(user), UUID.fromString(tenant)));
    assertThat(jdbc.queryForObject("SELECT count(*) FROM customers",Integer.class)).isEqualTo(1);
    assertThat(jdbc.queryForObject("SELECT public.company_module_active('AR')",Boolean.class)).isFalse();
    assertThatThrownBy(() -> jdbc.update("INSERT INTO customers(tenant_id,name) VALUES (?::uuid,'Refused AR write')",tenant))
        .rootCause().hasMessageContaining("row-level security");
    String reader=UUID.randomUUID().toString();
    owner("INSERT INTO auth.users(id) VALUES ('" + reader + "'); INSERT INTO profiles(id,tenant_id) VALUES ('" + reader + "','" + tenant + "');"
        + "INSERT INTO user_role_assignments(user_id,role_id,tenant_id) SELECT '" + reader + "',r.id,'" + tenant
        + "' FROM erp_roles r WHERE r.tenant_id='" + tenant + "' AND r.code='crm_agent'");
    TenantContextHolder.clear();
    mvc.perform(get("/api/v1/customers").with(jwt().jwt(b -> b.subject(reader))))
        .andExpect(status().isForbidden());
  }

  @Test
  void attachmentConfigurationRemainsCoreWhileDocumentAccessNeedsAnActiveModule() throws Exception {
    completeSetup();
    mvc.perform(get("/api/v1/attachments/settings").with(jwt().jwt(b -> b.subject(user))))
        .andExpect(status().isOk());
    var response=mvc.perform(get("/api/v1/attachments/categories").with(jwt().jwt(b -> b.subject(user))))
        .andExpect(status().isOk()).andReturn().getResponse();
    String category=new ObjectMapper().readTree(response.getContentAsString()).get(0).get("id").asText();
    mvc.perform(patch("/api/v1/attachments/categories/" + category).with(jwt().jwt(b -> b.subject(user)))
        .contentType("application/json").content("{\"label\":\"Catégorie modifiée\"}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.label").value("Catégorie modifiée"));
    mvc.perform(get("/api/v1/attachments").param("docType","ar_invoice").param("docId",UUID.randomUUID().toString())
        .with(jwt().jwt(b -> b.subject(user)))).andExpect(status().isForbidden());
  }

  @Test
  void paymentAttachmentScopeUsesTheSameActivationOwnerAsPayments() throws Exception {
    completeSetup();
    mvc.perform(post("/api/v1/admin/modules/GL/activate").with(jwt().jwt(b -> b.subject(user)))
        .contentType("application/json").content("{\"modules\":[\"GL\"]}"))
        .andExpect(status().isOk());
    TenantContextHolder.set(new TenantPrincipal(UUID.fromString(user),UUID.fromString(tenant)));
    assertThat(jdbc.queryForObject("SELECT public.attachment_doc_in_my_tenant('payment',?)",Boolean.class,UUID.randomUUID().toString()))
        .isFalse(); // A missing payment is a normal negative scope check once its module is active.
    mvc.perform(post("/api/v1/admin/modules/GL/deactivate").with(jwt().jwt(b -> b.subject(user))))
        .andExpect(status().isOk());
    TenantContextHolder.set(new TenantPrincipal(UUID.fromString(user),UUID.fromString(tenant)));
    assertThatThrownBy(() -> jdbc.queryForObject("SELECT public.attachment_doc_in_my_tenant('payment',?)",Boolean.class,UUID.randomUUID().toString()))
        .rootCause().hasMessageContaining("module_inactive");
  }

  @Test
  void documentTemplateMetadataRemainsCoreAndDoesNotEnableDocumentIssuance() throws Exception {
    completeSetup();
    mvc.perform(get("/api/v1/document-templates").with(jwt().jwt(b -> b.subject(user))))
        .andExpect(status().isOk());
    mvc.perform(post("/api/v1/document-templates/purchase-orders/defaults").with(jwt().jwt(b -> b.subject(user))))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2));
    mvc.perform(get("/api/v1/document-templates").param("docType","purchase_order").with(jwt().jwt(b -> b.subject(user))))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2));
    mvc.perform(get("/api/v1/document-editions").param("poId",UUID.randomUUID().toString()).with(jwt().jwt(b -> b.subject(user))))
        .andExpect(status().isForbidden());
    assertThat(PostgresFixture.countAsAdmin(DATABASE,"SELECT count(*) FROM tenant_modules WHERE tenant_id='" + tenant
        + "' AND module_name<>'Admin' AND status='active'")).isZero();
  }

  @Test
  void purchaseOrderEditionRetryRequiresProcurementInsteadOfAr() throws Exception {
    completeSetup();
    mvc.perform(post("/api/v1/admin/modules/Procurement/activate").with(jwt().jwt(b -> b.subject(user)))
        .contentType("application/json").content("{\"modules\":[\"GL\",\"AP\",\"Procurement\"]}"))
        .andExpect(status().isOk());
    String supplier=UUID.randomUUID().toString();
    String order=UUID.randomUUID().toString();
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('" + supplier + "','" + tenant + "','Retry supplier');"
        + "INSERT INTO purchase_orders(id,tenant_id,po_number,supplier_id,status,created_by) VALUES ('" + order + "','" + tenant
        + "','PO-RETRY','" + supplier + "','approved','" + user + "');"
        + "INSERT INTO po_lines(po_id,description,quantity,unit_cost) VALUES ('" + order + "','Service',1,1000)");
    TenantContextHolder.set(new TenantPrincipal(UUID.fromString(user),UUID.fromString(tenant)));
    String edition=transactions.execute(status -> {
      jdbc.queryForObject("SELECT public.install_purchase_order_templates()",Object.class);
      String version=jdbc.queryForObject("SELECT v.id::text FROM document_template_versions v JOIN document_templates t ON t.id=v.template_id"
          + " WHERE t.doc_type='purchase_order' ORDER BY v.created_at,v.id LIMIT 1",String.class);
      jdbc.queryForObject("SELECT public.publish_document_template(?::uuid,'Publication du modèle de recette')",Object.class,version);
      return jdbc.queryForObject("SELECT public.request_purchase_order_edition(?::uuid)->>'id'",String.class,order);
    });
    owner("UPDATE issued_documents SET status='failed',started_at=now(),finished_at=now(),error='Retry fixture' WHERE id='" + edition + "'");
    String retried=transactions.execute(status -> jdbc.queryForObject("SELECT public.retry_document_edition(?::uuid)->>'po_id'",String.class,edition));
    assertThat(retried).isEqualTo(order);
  }

  @Test
  void consolidatedRpcsRejectInactiveAccessibleSourcesAndIgnoreForeignRequestedTenants() throws Exception {
    completeSetup();
    PostgresFixture.completeCompanyFixture(DATABASE,tenant);
    String source=UUID.randomUUID().toString();
    String foreign=UUID.randomUUID().toString();
    owner("INSERT INTO tenants(id,name) VALUES ('" + source + "','Accessible dormant source'),('" + foreign + "','Foreign source');"
        + "INSERT INTO user_role_assignments(user_id,role_id,tenant_id) SELECT '" + user + "',r.id,'" + source
        + "' FROM erp_roles r WHERE r.tenant_id='" + source + "' AND r.code='admin'");
    PostgresFixture.completeCompanyFixture(DATABASE,source);
    owner("UPDATE tenant_modules SET status='inactive' WHERE tenant_id='" + source + "' AND module_name='Treasury'");
    TenantContextHolder.set(new TenantPrincipal(UUID.fromString(user),UUID.fromString(tenant)));
    assertThatThrownBy(() -> jdbc.queryForObject("SELECT count(*) FROM public.get_consolidated_cfo_kpis(ARRAY[?::uuid])",Integer.class,source))
        .rootCause().hasMessageContaining("module_inactive");
    assertThatThrownBy(() -> jdbc.queryForObject("SELECT count(*) FROM public.get_consolidated_cfo_trends(ARRAY[?::uuid],3)",Integer.class,source))
        .rootCause().hasMessageContaining("module_inactive");
    owner("UPDATE tenant_modules SET status='active' WHERE tenant_id='" + source + "' AND module_name='Treasury'");
    for (String operational : new String[]{"ProjectAccounting","RiskManagement"}) {
      owner("UPDATE tenant_modules SET status='inactive' WHERE tenant_id='" + source + "' AND module_name='" + operational + "'");
      assertThatThrownBy(() -> jdbc.queryForObject("SELECT count(*) FROM public.get_consolidated_cfo_kpis(ARRAY[?::uuid])",Integer.class,source))
          .rootCause().hasMessageContaining("module_inactive");
      assertThat(jdbc.queryForObject("SELECT count(*) FROM public.get_consolidated_cfo_trends(ARRAY[?::uuid],3)",Integer.class,source))
          .isEqualTo(3);
      owner("UPDATE tenant_modules SET status='active' WHERE tenant_id='" + source + "' AND module_name='" + operational + "'");
    }
    assertThat(jdbc.queryForObject("SELECT count(*) FROM public.get_consolidated_cfo_kpis(ARRAY[?::uuid,?::uuid])",Integer.class,tenant,foreign))
        .isEqualTo(1);
    assertThat(jdbc.queryForObject("SELECT count(*) FROM public.get_consolidated_cfo_trends(ARRAY[?::uuid,?::uuid],3)",Integer.class,tenant,foreign))
        .isEqualTo(3);
    assertThat(jdbc.queryForObject("SELECT count(*) FROM public.get_consolidated_cfo_kpis(ARRAY[?::uuid])",Integer.class,foreign))
        .isZero();
  }

  @Test
  void wizardValidatesPersistsAndCompletesOnlyAfterRegionalSettings() throws Exception {
    mvc.perform(post("/api/v1/company/setup/complete").with(jwt().jwt(b -> b.subject(user))).contentType("application/json").content("{}"))
        .andExpect(status().isUnprocessableEntity());
    mvc.perform(put("/api/v1/company/setup/steps/2").with(jwt().jwt(b -> b.subject(user)))
        .contentType("application/json").content("{\"legal_name\":\"Company SARL\",\"address\":\"Ouagadougou\"}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.step").value(3));
    mvc.perform(get("/api/v1/company/setup").with(jwt().jwt(b -> b.subject(user))))
        .andExpect(status().isOk()).andExpect(jsonPath("$.company.legal_name").value("Company SARL"))
        .andExpect(jsonPath("$.step").value(3));
    mvc.perform(put("/api/v1/company/setup/steps/3").with(jwt().jwt(b -> b.subject(user)))
        .contentType("application/json").content("{\"currency\":\"XOF\",\"language\":\"fr\",\"locale\":\"fr-BF\",\"timezone\":\"Africa/Ouagadougou\",\"languages\":[\"fr\",\"en\"]}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.step").value(4));
    mvc.perform(post("/api/v1/company/setup/complete").with(jwt().jwt(b -> b.subject(user))).contentType("application/json").content("{}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("complete"));
  }

  @Test
  void profileStepSavesTheCompanyLogoAndKeepsItWhenResavedWithoutOne() throws Exception {
    String logo = "data:image/png;base64,iVBORw0KGgo=";
    mvc.perform(put("/api/v1/company/setup/steps/2").with(jwt().jwt(b -> b.subject(user))).contentType("application/json")
        .content("{\"legal_name\":\"Company SARL\",\"address\":\"Ouagadougou\",\"logo\":\"data:image/gif;base64,R0lG\"}"))
        .andExpect(status().isUnprocessableEntity());
    mvc.perform(put("/api/v1/company/setup/steps/2").with(jwt().jwt(b -> b.subject(user))).contentType("application/json")
        .content("{\"legal_name\":\"Company SARL\",\"address\":\"Ouagadougou\",\"logo\":\"" + logo + "\"}"))
        .andExpect(status().isOk());
    assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT logo FROM tenants WHERE id = '" + tenant + "'")).isEqualTo(logo);
    // The screen omits the key when the logo was not changed: the saved logo stays.
    mvc.perform(put("/api/v1/company/setup/steps/2").with(jwt().jwt(b -> b.subject(user))).contentType("application/json")
        .content("{\"legal_name\":\"Company SARL\",\"address\":\"Bobo-Dioulasso\"}"))
        .andExpect(status().isOk());
    assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT logo FROM tenants WHERE id = '" + tenant + "'")).isEqualTo(logo);
  }

  @Test
  void finishedWizardCannotBeUsedToRewriteAnOperatingCompanyCurrency() throws Exception {
    completeSetup();
    mvc.perform(put("/api/v1/company/setup/steps/3").with(jwt().jwt(b -> b.subject(user)))
        .contentType("application/json").content("{\"currency\":\"USD\",\"language\":\"fr\",\"locale\":\"fr-BF\",\"timezone\":\"Africa/Ouagadougou\",\"languages\":[\"fr\"]}"))
        .andExpect(status().isUnprocessableEntity());
    assertThat(PostgresFixture.textAsAdmin(DATABASE,"SELECT currency FROM tenants WHERE id='"+tenant+"'"))
        .isEqualTo("XOF");
  }

  @Test
  void activationRequiresTheConfirmedDependencyGroupAndProtectsReverseDependencies() throws Exception {
    completeSetup();
    mvc.perform(post("/api/v1/admin/modules/Procurement/activate").with(jwt().jwt(b -> b.subject(user)))
        .contentType("application/json").content("{}"))
        .andExpect(status().isUnprocessableEntity());
    mvc.perform(post("/api/v1/admin/modules/Procurement/preview").with(jwt().jwt(b -> b.subject(user)))
        .contentType("application/json").content("{}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.requested").value("Procurement"))
        .andExpect(jsonPath("$.modules.length()").value(3));
    mvc.perform(post("/api/v1/admin/modules/Procurement/activate").with(jwt().jwt(b -> b.subject(user)))
        .contentType("application/json").content("{\"modules\":[\"Procurement\"]}"))
        .andExpect(status().isUnprocessableEntity());
    assertThat(PostgresFixture.countAsAdmin(DATABASE,
        "SELECT count(*) FROM tenant_modules WHERE tenant_id='" + tenant + "' AND status='active' AND module_name<>'Admin'"))
        .isZero();
    mvc.perform(post("/api/v1/admin/modules/Procurement/activate").with(jwt().jwt(b -> b.subject(user)))
        .contentType("application/json").content("{\"modules\":[\"GL\",\"AP\",\"Procurement\"]}"))
        .andExpect(status().isOk());
    mvc.perform(post("/api/v1/admin/modules/GL/deactivate").with(jwt().jwt(b -> b.subject(user))))
        .andExpect(status().isUnprocessableEntity());
    mvc.perform(post("/api/v1/admin/modules/Admin/deactivate").with(jwt().jwt(b -> b.subject(user))))
        .andExpect(status().isUnprocessableEntity());
  }

  @Test
  void inactiveModuleBlocksAdministratorHttpDirectTableAndSecurityDefinerRpcAccess() throws Exception {
    completeSetup();
    owner("INSERT INTO items(tenant_id,code,name) VALUES ('" + tenant + "','HIDDEN','Inactive module item')");
    mvc.perform(get("/api/v1/inventory/items").with(jwt().jwt(b -> b.subject(user))))
        .andExpect(status().isForbidden());
    TenantContextHolder.set(new TenantPrincipal(UUID.fromString(user), UUID.fromString(tenant)));
    assertThat(jdbc.queryForObject("SELECT count(*) FROM items", Integer.class)).isZero();
    assertThatThrownBy(() -> jdbc.queryForObject("SELECT public.inventory_campaign('active', ?::uuid)", Object.class, tenant))
        .rootCause().hasMessageContaining("module_inactive");
    assertThatThrownBy(() -> jdbc.update("INSERT INTO items(tenant_id,code,name) VALUES (?::uuid,'REFUSED','No activation')",tenant))
        .rootCause().hasMessageContaining("row-level security");
    assertThatThrownBy(() -> jdbc.update("INSERT INTO tenant_modules(tenant_id,module_name,status) VALUES (?::uuid,'Inventory','active')",tenant))
        .rootCause().hasMessageContaining("permission denied");
    mvc.perform(post("/api/v1/admin/modules/Inventory/activate").with(jwt().jwt(b -> b.subject(user)))
        .contentType("application/json").content("{\"modules\":[\"GL\",\"Inventory\"]}"))
        .andExpect(status().isOk());
    mvc.perform(get("/api/v1/inventory/items").with(jwt().jwt(b -> b.subject(user))))
        .andExpect(status().isOk()).andExpect(jsonPath("$[?(@.code == 'HIDDEN')]").isNotEmpty());
  }

  @Test
  void nonAdministratorCannotSaveSetupOrActivateEvenWithForgedTenantClaim() throws Exception {
    String member = UUID.randomUUID().toString();
    owner("INSERT INTO auth.users(id) VALUES ('" + member + "'); INSERT INTO profiles(id,tenant_id) VALUES ('" + member + "','" + tenant + "')");
    mvc.perform(put("/api/v1/company/setup/steps/2").with(jwt().jwt(b -> b.subject(member).claim("tenant_id", UUID.randomUUID().toString())))
        .contentType("application/json").content("{\"legal_name\":\"Intrusion\",\"address\":\"Other\"}"))
        .andExpect(status().isForbidden());
    mvc.perform(post("/api/v1/admin/modules/GL/activate").with(jwt().jwt(b -> b.subject(member)))
        .contentType("application/json").content("{\"modules\":[\"GL\"]}"))
        .andExpect(status().isForbidden());
  }

  @Test
  void databaseCatalogMatchesTheSharedCanonicalCodesDependenciesAndAliases() throws Exception {
    var mapper = new ObjectMapper();
    var catalog = mapper.readTree(new ClassPathResource("module-catalog.json").getContentAsString(StandardCharsets.UTF_8));
    TenantContextHolder.set(new TenantPrincipal(UUID.fromString(user), UUID.fromString(tenant)));
    var database = mapper.readTree(jdbc.queryForObject("SELECT public.company_module_catalog()::text", String.class));
    assertThat(database.size()).isEqualTo(catalog.size());
    for (var entry : catalog) {
      var actual = database.get(entry.get("code").asText());
      assertThat(actual).as(entry.get("code").asText()).isNotNull();
      assertThat(actual.get("dependencies")).isEqualTo(entry.get("dependencies"));
      assertThat(actual.get("aliases")).isEqualTo(entry.get("aliases"));
    }
  }

  @Test
  void businessPoliciesOnlyNarrowExistingAccessAndPrivateRpcBodiesCannotBeCalledDirectly() {
    for (String table : new String[]{"items", "stock_movements", "bank_accounts", "ar_invoices", "ap_invoices", "assets",
        "budgets", "projects", "purchase_orders", "sales_orders", "expense_reports", "employees", "crm_contacts",
        "compliance_controls", "risk_register", "journal_entries", "issued_documents", "document_attachments"}) {
      assertThat(PostgresFixture.countAsAdmin(DATABASE,
          "SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename='" + table + "'"
              + " AND policyname IN ('company_module_read','company_module_insert','company_module_update','company_module_delete') AND permissive='RESTRICTIVE'"))
          .as(table).isEqualTo(4);
    }
    String moduleTablesWithoutPolicies = PostgresFixture.textAsAdmin(DATABASE, "SELECT coalesce(string_agg(c.relname, ', ' ORDER BY c.relname),'') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace"
        + " WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relrowsecurity"
        + " AND public.company_resource_module(c.relname) IS NOT NULL AND public.company_resource_module(c.relname)<>'Admin'"
        + " AND (SELECT count(*) FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname"
        + " AND p.policyname IN ('company_module_read','company_module_insert','company_module_update','company_module_delete') AND p.permissive='RESTRICTIVE')<>4");
    assertThat(moduleTablesWithoutPolicies).as("module tables missing restrictive activation policies").isEmpty();
    String unmappedRelations = PostgresFixture.textAsAdmin(DATABASE, "SELECT coalesce(string_agg(c.relname, ', ' ORDER BY c.relname),'') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace"
        + " WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relrowsecurity AND public.company_resource_module(c.relname) IS NULL"
        + " AND c.relname NOT IN ('company_setup','erp_alerts','erp_authorization_audit','erp_permission_catalog','erp_permissions',"
        + " 'erp_role_permissions','erp_roles','erp_system_role_permissions','erp_system_roles','languages','licenses',"
        + " 'notification_preferences','profiles','supported_locales','tenant_invitations','tenant_languages','tenant_modules','tenants','user_role_assignments')");
    assertThat(unmappedRelations).as("unmapped RLS business tables require a company module: " + unmappedRelations).isEmpty();
    // V328 (Production) et V340/V342 (Stocks) redéfinissent la même fonction : la dernière appliquée doit garder chaque branche.
    String productionElsewhere = PostgresFixture.textAsAdmin(DATABASE, "SELECT coalesce(string_agg(c.relname || '=' || coalesce(public.company_resource_module(c.relname),'NULL'), ', ' ORDER BY c.relname),'')"
        + " FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p')"
        + " AND c.relname ~ '^(production_|core_site)' AND public.company_resource_module(c.relname) IS DISTINCT FROM 'Production'");
    assertThat(productionElsewhere).as("production tables must belong to the Production module: " + productionElsewhere).isEmpty();
    assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT public.company_resource_module('bin_transfers') || ',' || public.company_resource_module('code_structures') || ',' || public.company_resource_module('sites')"))
        .isEqualTo("Inventory,Admin,Inventory");
    assertThat(PostgresFixture.textAsAdmin(DATABASE,
        "SELECT has_schema_privilege('authenticated','qerp_module_internal','USAGE')::text")).isEqualTo("false");
    assertThat(PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace"
        + " WHERE n.nspname='qerp_module_internal' AND has_function_privilege('authenticated',p.oid,'EXECUTE')")).isZero();
    assertThat(PostgresFixture.countAsAdmin(DATABASE,"SELECT count(*) FROM pg_proc p"
        + " WHERE p.oid='public.require_consolidated_company_modules(uuid[],boolean)'::regprocedure"
        + " AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')"))
        .as("the financial/operational source precondition is owner-only").isEqualTo(1);
    assertThat(PostgresFixture.countAsAdmin(DATABASE,"SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace"
        + " WHERE n.nspname='public' AND c.relkind='v' AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(c.reloptions,'{}'::text[])) o(value)"
        + " WHERE o.value IN ('security_invoker=true','security_invoker=on'))"))
        .as("public views must execute with caller RLS").isZero();
    for (String rpc : new String[]{"inventory_campaign", "save_hr_employee", "create_sales_order", "request_document_edition",
        "request_purchase_order_edition", "get_consolidated_cfo_kpis", "get_consolidated_cfo_trends"}) {
      assertThat(PostgresFixture.countAsAdmin(DATABASE,
          "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'"
              + " AND p.proname='" + rpc + "' AND p.prosrc LIKE '%company_module_guard%'"))
          .as(rpc).isGreaterThan(0);
    }
    assertThat(PostgresFixture.textAsAdmin(DATABASE,"SELECT coalesce(string_agg(p.oid::regprocedure::text,', '),'')"
        + " FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prosecdef AND p.prokind='f'"
        + " AND p.prorettype NOT IN ('trigger'::regtype,'event_trigger'::regtype) AND has_function_privilege('authenticated',p.oid,'EXECUTE')"
        + " AND p.prosrc NOT LIKE '%company_module_guard%' AND p.prosrc NOT LIKE '%require_company_module%' AND p.proname NOT IN ("
        + " 'company_setup_state','company_module_active','get_user_tenant_id','get_accessible_tenants','is_tenant_admin','my_access',"
        + " 'has_role','has_permission','has_crm_perm','has_hr_perm','has_inventory_perm','has_procurement_perm','has_sales_perm','has_treasury_perm',"
        + " 'legacy_has_role','legacy_has_crm_perm','legacy_has_hr_perm','legacy_has_inventory_perm','legacy_has_procurement_perm','legacy_has_sales_perm','legacy_has_treasury_perm',"
        + " 'tenant_has_any_role','module_role_held','module_role_tenant','module_role_set','caller_tenant_matches','language_allowed','set_erp_role_permissions',"
        + " 'create_tenant_for_user','join_tenant','create_tenant_invitation','revoke_tenant_invitation',"
        + " 'set_company_identity','set_company_language_settings','set_my_language_preferences','my_language_context',"
        + " 'save_company_setup_step','finish_company_setup','preview_module_activation','activate_module_group','deactivate_company_module',"
        // V680 : autorisations, sans module métier ; administrateur et société vérifiés dans chaque fonction.
        + " 'member_emails','set_member_name',"
        // V701 : accès au compte, avant tout module ; identité, droit et société vérifiés dans chaque fonction.
        + " 'mfa_status','mfa_generate_recovery_codes','mfa_use_recovery_code','mfa_disable','mfa_admin_reset','security_settings','set_mfa_policy',"
        // V702 : idem.
        + " 'session_touch','account_sessions','account_close_sessions','member_suspend','member_reactivate','member_close_sessions','set_idle_timeout','set_security_alerts','security_log',"
        // V720 : idem.
        + " 'enterprise_connections','enterprise_connection_create','enterprise_connection_delete','enterprise_connection_enable','enterprise_members','sso_own','enterprise_member_release','passkey_status','passkey_rename','passkey_remove','set_passkey_policy',"
        // V413 : la sauvegarde couvre toute la société, quels que soient ses modules ; droit et société vérifiés dans chaque fonction.
        + " 'request_company_dump','request_company_load','decide_company_load','cancel_backup_request','backup_overview',"
        // V760 : aide des politiques de lecture (rôle de la société), sans donnée ; le module est contrôlé par company_module_read.
        + " 'can_read_quantities_and_costs',"
        + " 'can_access_alert_module','mark_all_erp_alerts_read','resolve_all_erp_alerts','resolve_erp_alert')"))
        .as("only explicit bootstrap/authorization and per-row alert entry points bypass the common business guard").isEmpty();
  }

  private void completeSetup() throws Exception {
    mvc.perform(put("/api/v1/company/setup/steps/2").with(jwt().jwt(b -> b.subject(user)))
        .contentType("application/json").content("{\"legal_name\":\"Company SARL\",\"address\":\"Ouagadougou\"}"))
        .andExpect(status().isOk());
    mvc.perform(put("/api/v1/company/setup/steps/3").with(jwt().jwt(b -> b.subject(user)))
        .contentType("application/json").content("{\"currency\":\"XOF\",\"language\":\"fr\",\"locale\":\"fr-BF\",\"timezone\":\"Africa/Ouagadougou\",\"languages\":[\"fr\"]}"))
        .andExpect(status().isOk());
    mvc.perform(post("/api/v1/company/setup/complete").with(jwt().jwt(b -> b.subject(user))).contentType("application/json").content("{}"))
        .andExpect(status().isOk());
  }

  private static void owner(String statement) { PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), statement); }
}
