package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@SpringBootTest
class AssetSensitiveReadsIT {
  private static final String DATABASE = "qerp_it_asset_sensitive";
  private static final String TENANT = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String VIEWER = "aaaaaaaa-7575-0000-0000-000000000206";

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void fixture() throws SQLException {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, TENANT);
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE),
        "INSERT INTO auth.users (id) VALUES ('" + VIEWER + "') ON CONFLICT DO NOTHING;"
            + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + VIEWER + "', '" + TENANT + "', 'Lecteur actifs') ON CONFLICT (id) DO NOTHING;"
            + "INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + TENANT + "', '2441', 'Matériel', 'asset'),"
            + " ('" + TENANT + "', '2844', 'Amortissement matériel', 'asset'), ('" + TENANT + "', '6813', 'Dotations', 'expense')"
            + " ON CONFLICT (tenant_id, code) DO NOTHING;"
            + "INSERT INTO asset_categories (tenant_id, name, depreciation_method, useful_life_years, gl_asset_account_id, gl_depreciation_account_id, gl_expense_account_id)"
            + " SELECT '" + TENANT + "', 'Test confidentialité', 'straight_line', 5, a.id, d.id, e.id FROM gl_accounts a, gl_accounts d, gl_accounts e"
            + " WHERE a.tenant_id='" + TENANT + "' AND a.code='2441' AND d.tenant_id='" + TENANT + "' AND d.code='2844' AND e.tenant_id='" + TENANT + "' AND e.code='6813'"
            + " AND NOT EXISTS (SELECT 1 FROM asset_categories x WHERE x.tenant_id='" + TENANT + "' AND x.name='Test confidentialité')"
            + " ON CONFLICT DO NOTHING;");
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", TENANT, VIEWER, "viewer", TENANT);
    asUser(ADMIN, "SELECT public.create_asset(jsonb_build_object('asset_code','SEC-206',"
        + "'name','Actif test confidentialité','category_id',c.id,'acquisition_date','2040-01-01',"
        + "'acquisition_cost',100000,'opening_accumulated',10000,'opening_date','2040-12-31'))::text"
        + " FROM public.asset_categories c WHERE c.name='Test confidentialité'"
        + " AND NOT EXISTS (SELECT 1 FROM public.asset_read_view WHERE asset_code='SEC-206')");
  }

  @Test
  @DisplayName("le registre renvoie des montants nuls sans assets.view_sensitive et la table brute reste inaccessible")
  void masksAmountsAtTheDatabaseBoundary() throws SQLException {
    assertThat(asUser(VIEWER, "SELECT (acquisition_cost IS NULL)::text || ':' || (net_book_value IS NULL)::text FROM asset_read_view WHERE asset_code='SEC-206'"))
        .isEqualTo("true:true");
    assertThat(asUser(ADMIN, "SELECT (acquisition_cost=100000)::text || ':' || (net_book_value=90000)::text FROM asset_read_view WHERE asset_code='SEC-206'"))
        .isEqualTo("true:true");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT acquisition_cost FROM assets WHERE asset_code='SEC-206'"))
        .hasMessageContaining("permission denied");
  }

  private static String asUser(String user, String sql) throws SQLException {
    try (Connection connection = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      connection.setAutoCommit(false);
      try (PreparedStatement claims = connection.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + user + "\",\"role\":\"authenticated\"}");
        claims.execute();
      }
      try (Statement statement = connection.createStatement(); ResultSet rows = statement.executeQuery(sql)) {
        String value = rows.next() ? rows.getString(1) : null;
        connection.commit();
        return value;
      } catch (SQLException exception) {
        connection.rollback();
        throw exception;
      }
    }
  }
}
