package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@SpringBootTest(properties = "spring.flyway.target=166")
class InventoryCatalogMigrationIT {
  private static final String DB = "qerp_it_catalog_migration";
  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) { PostgresFixture.configureEmptyContext(DB,registry); }

  @Test
  void existingAmountsHaveNoInventedCurrencyAndSymbolsRemainCaseSensitive() throws SQLException {
    String url=PostgresFixture.urlOf(DB), tenant=UUID.randomUUID().toString();
    PostgresFixture.execute(url,"INSERT INTO tenants(id,name,currency) VALUES ('" + tenant + "','Avant catalogue','USD');"
        + "INSERT INTO items(tenant_id,code,name,unit,selling_price) VALUES ('" + tenant + "','F','Petit','mW',149.75),"
        + "('" + tenant + "','G','Grand','MW',0)");
    Flyway.configure().dataSource(url,PostgresFixture.ADMIN_USER,PostgresFixture.ADMIN_PASSWORD).target("167").load().migrate();
    assertThat(PostgresFixture.textAsAdmin(DB,"SELECT string_agg(code||'/'||selling_price||'/'||coalesce(sales_price_currency,'?'),',' ORDER BY code)"
        + " FROM items WHERE tenant_id='" + tenant + "'")).isEqualTo("F/149.75/?,G/0.00/?");
    assertThat(PostgresFixture.countAsAdmin(DB,"SELECT count(DISTINCT unit_id) FROM items WHERE tenant_id='" + tenant + "'")).isEqualTo(2);
    PostgresFixture.completeCompanyFixture(DB,tenant);
    String actor=UUID.randomUUID().toString();
    PostgresFixture.execute(url,"INSERT INTO auth.users(id) VALUES ('" + actor + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + actor + "','" + tenant + "','Responsable');"
        + "INSERT INTO user_role_assignments(user_id,role_id,tenant_id) SELECT '" + actor
        + "',id,tenant_id FROM erp_roles WHERE tenant_id='" + tenant + "' AND code='admin'");
    try (var c=DriverManager.getConnection(url,PostgresFixture.API_USER,PostgresFixture.API_PASSWORD); var st=c.createStatement()) {
      c.setAutoCommit(false);
      st.execute("SELECT set_config('request.jwt.claims','{\"sub\":\"" + actor + "\",\"role\":\"authenticated\"}',true)");
      try (var rs=st.executeQuery("SELECT inventory_catalog('save_item',jsonb_build_object('id',id,'selling_price',selling_price,"
          + "'sales_price_currency','EUR'))->>'sales_price_currency' FROM items WHERE code='F'")) {
        assertThat(rs.next()).isTrue();
        assertThat(rs.getString(1)).isEqualTo("EUR");
      }
      c.commit();
    }
  }
}
