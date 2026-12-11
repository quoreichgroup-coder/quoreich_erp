package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.DriverManager;
import java.sql.SQLException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest
class AssetsPlanIT {

  private static final String DATABASE = "qerp_it_assets_plan";
  private static final String TENANT = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String CATEGORY = "aaaaaaaa-8181-0000-0000-000000000001";
  private static final ObjectMapper JSON = new ObjectMapper();

  @DynamicPropertySource
  static void database(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void configure() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, TENANT);
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", TENANT);
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), """
        INSERT INTO public.gl_accounts (tenant_id, code, name, account_type)
        VALUES ('%1$s', '2441', 'Equipment', 'asset'), ('%1$s', '2844', 'Depreciation', 'asset'),
               ('%1$s', '6813', 'Depreciation expense', 'expense')
        ON CONFLICT (tenant_id, code) DO NOTHING;
        INSERT INTO public.asset_categories (id, tenant_id, name, gl_asset_account_id, gl_depreciation_account_id, gl_expense_account_id)
        VALUES ('%2$s', '%1$s', 'V181 equipment',
                (SELECT g.id FROM public.gl_accounts g WHERE g.tenant_id = '%1$s' AND g.code = '2441'),
                (SELECT g.id FROM public.gl_accounts g WHERE g.tenant_id = '%1$s' AND g.code = '2844'),
                (SELECT g.id FROM public.gl_accounts g WHERE g.tenant_id = '%1$s' AND g.code = '6813'))
        ON CONFLICT (id) DO NOTHING;
        """.formatted(TENANT, CATEGORY));
  }

  @Test
  void reusesLocationsAndChangesOnlyIdentificationWithoutFinancialWrites() throws SQLException {
    String asset = asset("LOCATION-REUSE", "1200", "0", 12, "straight_line", "2046-01-01", "0", "NULL");
    JsonNode updated = JSON.readTree(query("SELECT set_asset_location('%s', '  Atelier test  ', '%s')::text".formatted(asset, TENANT)));
    assertThat(updated.path("location").asString()).isEqualTo("Atelier test");
    JsonNode locations = JSON.readTree(query("SELECT list_asset_locations()::text"));
    assertThat(locations.path("tenant_id").asString()).isEqualTo(TENANT);
    assertThat(locations.path("locations").toString()).contains("Atelier test");
    assertThat(query("SELECT (a.acquisition_cost = 1200 AND a.net_book_value = 1200 AND a.accumulated_depreciation = 0 AND NOT EXISTS (SELECT 1 FROM depreciation_entries d WHERE d.asset_id = a.id))::text FROM assets a WHERE a.id = '%s'".formatted(asset))).isEqualTo("true");
    assertThatThrownBy(() -> query("SELECT set_asset_location('%s', 'Elsewhere', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')::text".formatted(asset)))
        .isInstanceOfSatisfying(SQLException.class, failure -> assertThat(failure.getSQLState()).isEqualTo("42501"));
    assertThatThrownBy(() -> query("SELECT set_asset_location('%s', repeat('x', 161), '%s')::text".formatted(asset, TENANT)))
        .isInstanceOfSatisfying(SQLException.class, failure -> assertThat(failure.getSQLState()).isEqualTo("QG025"));
    query("SELECT set_asset_location('%s', ' ', '%s')::text".formatted(asset, TENANT));
    assertThat(query("SELECT (location IS NULL)::text FROM assets WHERE id = '%s'".formatted(asset))).isEqualTo("true");
  }

  @Test
  void preservesTheEquipmentMovementWorkflowAndDisposedAssetFreeze() throws SQLException {
    String asset = asset("LOCATION-MANAGED", "1200", "0", 12, "straight_line", "2046-02-01", "0", "NULL");
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), """
        INSERT INTO public.inventory_equipment (id, tenant_id, code, name, origin, asset_id, condition, version, created_at, updated_at)
        VALUES (gen_random_uuid(), '%s', 'LOCATION-MANAGED', 'Equipment location test', 'capitalized', '%s', 'serviceable', 1, now(), now());
        """.formatted(TENANT, asset));
    assertThat(JSON.readTree(query("SELECT list_asset_locations()::text")).path("managed_asset_ids").toString()).contains(asset);
    assertThatThrownBy(() -> query("SELECT set_asset_location('%s', 'Elsewhere', '%s')::text".formatted(asset, TENANT)))
        .hasMessageContaining("mouvement de matériel");
    assertThatThrownBy(() -> query("UPDATE public.assets SET location = 'Contournement direct' WHERE id = '%s' RETURNING id::text".formatted(asset)))
        .hasMessageContaining("mouvement de matériel");
    String disposed = asset("LOCATION-DISPOSED", "1200", "0", 12, "straight_line", "2046-03-01", "0", "NULL");
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "UPDATE public.assets SET status = 'disposed' WHERE id = '%s'".formatted(disposed));
    assertThatThrownBy(() -> query("SELECT set_asset_location('%s', 'Elsewhere', '%s')::text".formatted(disposed, TENANT)))
        .hasMessageContaining("fiche est figée");
  }

  @Test
  void reconstructsMonthlyBalancesWhenDepreciationWasPostedOutOfOrder() throws SQLException {
    String asset = asset("PLAN-OUT-OF-ORDER", "1200", "0", 12, "straight_line", "2039-12-01", "200", "'2039-12-31'");
    query("SELECT run_depreciation('2040-02')::text");
    query("SELECT run_depreciation('2040-01')::text");

    JsonNode rows = plan(asset);
    assertRow(rows.get(0), "2040-01", "posted", 1000, 100, 300, 900);
    assertRow(rows.get(1), "2040-02", "posted", 900, 100, 400, 800);
    assertRow(rows.get(2), "2040-03", "forecast", 800, 100, 500, 700);

    assertThat(query("""
        SELECT string_agg(e.net_book_value::text, ', ' ORDER BY e.period_date)
        FROM public.depreciation_entries e WHERE e.asset_id = '%s'
        """.formatted(asset))).as("instantanés conservés lors du calcul initial de février, projection chronologique recalculée ci-dessus")
        .isEqualTo("800.00, 1100.00");
  }

  @Test
  void capsBackdatedChargeAtTheRemainingDepreciableAmount() throws SQLException {
    String asset = asset("PLAN-BACKDATED-CAP", "110.01", "100", 120, "straight_line", "2043-01-01", "9.92", "'2043-12-31'");
    query("SELECT run_depreciation('2044-02')::text");
    assertThat(query("SELECT a.net_book_value::text FROM public.assets a WHERE a.id = '" + asset + "'")).isEqualTo("100.01");

    query("SELECT run_depreciation('2044-01')::text");

    assertThat(query("SELECT a.status || ' / ' || a.net_book_value FROM public.assets a WHERE a.id = '" + asset + "'"))
        .isEqualTo("fully_depreciated / 100.00");
    JsonNode rows = plan(asset);
    assertThat(rows.size()).isEqualTo(2);
    assertRow(rows.get(0), "2044-01", "posted", 100.09, 0.01, 9.93, 100.08);
    assertRow(rows.get(1), "2044-02", "posted", 100.08, 0.08, 10.01, 100);
  }

  @Test
  void settlesRoundedLinearBaseAfterTheNominalLifeEvenWithZeroFirstMonth() throws SQLException {
    String asset = asset("PLAN-ROUNDED-LINEAR", "10000", "9990", 120, "straight_line", "2043-01-31", "0", "NULL");

    JsonNode rows = plan(asset);
    assertThat(rows.size()).isEqualTo(126);
    assertRow(rows.get(0), "2043-01", "forecast", 10000, 0, 0, 10000);
    assertRow(rows.get(1), "2043-02", "forecast", 10000, 0.08, 0.08, 9999.92);
    assertRow(rows.get(125), "2053-06", "forecast", 9990.08, 0.08, 10, 9990);
  }

  @Test
  void rejectsLinearPlanWhenEvenAFullMonthRoundsToZero() throws SQLException {
    String asset = asset("PLAN-ZERO-LINEAR", "0.01", "0", 12, "straight_line", "2043-01-01", "0", "NULL");

    assertThatThrownBy(() -> plan(asset)).hasMessageContaining("mois complet").isInstanceOfSatisfying(SQLException.class,
        failure -> assertThat(failure.getSQLState()).isEqualTo("QG025"));
  }

  @Test
  void allowsEarlyZeroChargesInDecliningBalancePlan() throws SQLException {
    String asset = asset("PLAN-TINY-DECLINING", "0.01", "0", 12, "declining_balance", "2043-01-01", "0", "NULL");

    JsonNode rows = plan(asset);
    assertThat(rows.size()).isEqualTo(11);
    assertRow(rows.get(0), "2043-01", "forecast", 0.01, 0, 0, 0.01);
    assertRow(rows.get(10), "2043-11", "forecast", 0.01, 0.01, 0.01, 0);
  }

  @Test
  void leavesHistoryUnavailableForLegacyOpeningBalanceWithoutDate() throws SQLException {
    String asset = asset("PLAN-UNDATED-LEGACY", "1200", "0", 12, "straight_line", "2045-01-01", "0", "NULL");
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), """
        UPDATE public.assets SET opening_accumulated = 200, accumulated_depreciation = 200, opening_date = NULL WHERE id = '%s'
        """.formatted(asset));

    JsonNode report = JSON.readTree(query("SELECT get_asset_reporting('2045-01-01', '2045-01-31')::text")).get(0);
    assertThat(report.path("accumulated").isNull()).isTrue();
    assertThat(report.path("net_book_value").isNull()).isTrue();
    assertThatThrownBy(() -> plan(asset)).hasMessageContaining("Date d’arrêté de la reprise requise")
        .isInstanceOfSatisfying(SQLException.class, failure -> assertThat(failure.getSQLState()).isEqualTo("QG025"));

    assertThat(query("""
        SELECT (a.opening_accumulated = 200 AND a.opening_date IS NULL AND a.net_book_value = 1000
                AND NOT EXISTS (SELECT 1 FROM public.depreciation_entries e WHERE e.asset_id = a.id))::text
        FROM public.assets a WHERE a.id = '%s'
        """.formatted(asset))).isEqualTo("true");
  }

  @Test
  void rejectsNewOpeningBalanceWithoutDate() throws SQLException {
    assertThatThrownBy(() -> asset("PLAN-UNDATED-NEW", "1200", "0", 12, "straight_line", "2045-01-01", "200", "NULL"))
        .hasMessageContaining("Date d’arrêté de la reprise requise")
        .isInstanceOfSatisfying(SQLException.class, failure -> assertThat(failure.getSQLState()).isEqualTo("QG025"));
    assertThat(query("SELECT count(*)::text FROM public.assets a WHERE a.asset_code = 'PLAN-UNDATED-NEW'")).isEqualTo("0");
  }

  private static void assertRow(JsonNode row, String period, String origin, double opening, double charge, double accumulated, double closing) {
    assertThat(row.path("period").asString()).isEqualTo(period);
    assertThat(row.path("origin").asString()).isEqualTo(origin);
    assertThat(row.path("openingNBV").asDouble()).isEqualTo(opening);
    assertThat(row.path("depreciationCharge").asDouble()).isEqualTo(charge);
    assertThat(row.path("accumulatedDep").asDouble()).isEqualTo(accumulated);
    assertThat(row.path("closingNBV").asDouble()).isEqualTo(closing);
  }

  private static String asset(String code, String cost, String salvage, int life, String method, String inService,
                              String openingAccumulated, String openingDate) throws SQLException {
    return query("""
        INSERT INTO public.assets (tenant_id, asset_code, name, category_id, acquisition_date, in_service_date, acquisition_cost,
                                   salvage_value, useful_life_months, depreciation_method, opening_accumulated, opening_date, created_by)
        VALUES ('%1$s', '%2$s', '%2$s', '%3$s', '%4$s', '%4$s', %5$s, %6$s, %7$d, '%8$s', %9$s, %10$s, auth.uid())
        RETURNING id::text
        """.formatted(TENANT, code, CATEGORY, inService, cost, salvage, life, method, openingAccumulated, openingDate));
  }

  private static JsonNode plan(String asset) throws SQLException {
    return JSON.readTree(query("SELECT get_asset_depreciation_plan('" + asset + "')::text"));
  }

  private static String query(String sql) throws SQLException {
    // These legacy scenarios issue direct fixture DML/observations against finance tables.
    // Privileged SQL observation is covered separately by AssetSensitiveReadsIT using qerp_api.
    try (var connection = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)) {
      connection.setAutoCommit(false);
      try (var claims = connection.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + ADMIN + "\",\"role\":\"authenticated\"}");
        claims.execute();
      }
      try (var statement = connection.createStatement(); var rows = statement.executeQuery(sql)) {
        String result = rows.next() ? rows.getString(1) : null;
        connection.commit();
        return result;
      }
    }
  }
}
