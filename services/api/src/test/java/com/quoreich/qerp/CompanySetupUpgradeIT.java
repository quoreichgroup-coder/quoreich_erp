package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

/** Genuine upgrade from V160: no production default is simulated by the fixture helper. */
class CompanySetupUpgradeIT {
  @Test
  void preservesExistingChoicesAndOnlyNewCompaniesStartWithoutBusinessModules() {
    String database="qerp_it_setup_upgrade";
    migrateTo160(database);
    owner(database,"INSERT INTO tenants(id,name) VALUES"
        + " ('16100000-0000-0000-0000-000000000001','Legacy without choices'),"
        + " ('16100000-0000-0000-0000-000000000002','Legacy explicit choice');"
        + "INSERT INTO tenant_modules(tenant_id,module_name,status) VALUES"
        + " ('16100000-0000-0000-0000-000000000002','Inventory Control','inactive'),"
        + " ('16100000-0000-0000-0000-000000000002','General Ledger','active')");
    flyway(database).load().migrate();
    assertThat(PostgresFixture.countAsAdmin(database,"SELECT count(*) FROM company_setup WHERE status='complete' AND step=4")).isEqualTo(2);
    assertThat(PostgresFixture.countAsAdmin(database,"SELECT count(*) FROM tenant_modules WHERE tenant_id='16100000-0000-0000-0000-000000000001' AND status='active'"))
        .isEqualTo(17);
    assertThat(PostgresFixture.textAsAdmin(database,"SELECT status FROM tenant_modules WHERE tenant_id='16100000-0000-0000-0000-000000000002' AND module_name='Inventory'"))
        .isEqualTo("inactive");
    assertThat(PostgresFixture.countAsAdmin(database,"SELECT count(*) FROM tenant_modules WHERE tenant_id='16100000-0000-0000-0000-000000000002' AND status='active'"))
        .isEqualTo(2); // Existing GL and permanent Admin; no unchosen business module appears.
    owner(database,"INSERT INTO tenants(id,name) VALUES ('16100000-0000-0000-0000-000000000003','New company after upgrade')");
    assertThat(PostgresFixture.textAsAdmin(database,"SELECT status||':'||step FROM company_setup WHERE tenant_id='16100000-0000-0000-0000-000000000003'"))
        .isEqualTo("in_progress:2");
    assertThat(PostgresFixture.countAsAdmin(database,"SELECT count(*) FROM tenant_modules WHERE tenant_id='16100000-0000-0000-0000-000000000003' AND module_name<>'Admin'"))
        .isZero();
  }

  @Test
  void conflictingAliasesFailExplicitlyWithoutChoosingOrChangingAStatus() {
    String database="qerp_it_setup_alias_conflict";
    migrateTo160(database);
    owner(database,"INSERT INTO tenants(id,name) VALUES ('16100000-0000-0000-0000-000000000004','Conflicting choices');"
        + "INSERT INTO tenant_modules(tenant_id,module_name,status) VALUES"
        + " ('16100000-0000-0000-0000-000000000004','Inventory','active'),"
        + " ('16100000-0000-0000-0000-000000000004','Inventory Control','inactive')");
    assertThatThrownBy(() -> flyway(database).load().migrate()).hasMessageContaining("Conflicting existing company module aliases");
    assertThat(PostgresFixture.countAsAdmin(database,"SELECT count(*) FROM tenant_modules WHERE tenant_id='16100000-0000-0000-0000-000000000004'"))
        .isEqualTo(2);
  }

  private static void migrateTo160(String database) {
    PostgresFixture.configureEmptyContext(database,(name,value)->{});
    flyway(database).target("160").load().migrate();
  }

  private static org.flywaydb.core.api.configuration.FluentConfiguration flyway(String database) {
    return Flyway.configure().dataSource(PostgresFixture.urlOf(database),PostgresFixture.ADMIN_USER,PostgresFixture.ADMIN_PASSWORD)
        .locations("classpath:db/migration");
  }

  private static void owner(String database,String sql) { PostgresFixture.execute(PostgresFixture.urlOf(database),sql); }
}
