package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLWarning;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

/**
 * Production (PP, audit 47 PP-3) : les scénarios SQL de scripts/schema/tests/production-*.sql tournent en CI, sur
 * une base reconstruite par Flyway. Chaque scénario lève une exception au premier écart, annonce chaque contrôle
 * réussi par « PASS … » et se termine par ROLLBACK. Ils couvrent la séparation des tâches, les cycles, l'idempotence,
 * le calcul doré 100 × (2×4 + 3×2) = 1 400, les gammes, les versions, les prévisions et le paramétrage V380.
 */
class ProductionIT {
  private static final String DB = "qerp_it_production";
  private static final Path SCENARIOS = Path.of("..", "..", "scripts", "schema", "tests");

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .outOfOrder(true).load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  static Stream<String> scenarios() throws IOException {
    try (Stream<Path> files = Files.list(SCENARIOS)) {
      return files.map(f -> f.getFileName().toString()).filter(n -> n.startsWith("production-") && n.endsWith(".sql"))
          .sorted().toList().stream();
    }
  }

  @Test
  void tousLesScenariosSontPresents() throws IOException {
    assertThat(scenarios().toList()).hasSize(24).contains("production-replenishment.sql", "production-times.sql", "production-pilotage.sql", "production-workshop.sql", "production-missing-cost.sql", "production-closing.sql", "production-controls.sql", "production-bom-qualification.sql", "production-settings.sql", "production-orders.sql",
        "production-routing-supersede.sql");
  }

  /**
   * Même jour, étapes validées une à une : entrée, clôture avec écart, puis vente. L'heure des mouvements les ordonne, ce
   * qu'un scénario en une seule transaction ne peut pas montrer.
   */
  @Test
  void clotureDeStockApresEtapesValideesLeMemeJour() throws Exception {
    String sql = Files.readString(SCENARIOS.resolve("production-closing.sql"), StandardCharsets.UTF_8)
        .replaceFirst("(?m)^BEGIN;$", "").replaceFirst("(?m)^ROLLBACK;\\s*$", "").replace("Savonnerie du Kadiogo ", "Savonnerie validée ");
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
         var s = c.createStatement()) {
      s.execute(sql);
      s.execute("CREATE TEMP TABLE ctx AS SELECT t.id AS t,i.id AS soap,w.id AS wh,v.id AS version,r.user_id AS admin,NULL::jsonb AS o FROM public.tenants t"
          + " JOIN public.items i ON i.tenant_id=t.id AND i.code='SAVON' JOIN public.warehouses w ON w.tenant_id=t.id AND w.code='PF'"
          + " JOIN public.production_versions v ON v.tenant_id=t.id JOIN public.user_role_assignments r ON r.tenant_id=t.id"
          + " JOIN public.erp_roles e ON e.id=r.role_id AND e.code='admin' WHERE t.name='Savonnerie validée CMP'");
      s.execute("SELECT set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,false) FROM ctx");
      for (String step : List.of(
          "'create',jsonb_build_object('version_id',version,'quantity','6','start_date','2026-11-10','issue_warehouse_id',wh,'receipt_warehouse_id',wh)",
          "'release',jsonb_build_object('id',o->'id','row_version',1)",
          "'issue',jsonb_build_object('id',o->'id','date','2026-11-10','lines',jsonb_build_array(jsonb_build_object('component_id',o->'components'->0->'id','quantity','8')))",
          "'confirm',jsonb_build_object('id',o->'id','operation_id',o->'operations'->0->'id','date','2026-11-10','yield_quantity','6','minutes','15','final',true)",
          "'receive',jsonb_build_object('id',o->'id','date','2026-11-10','quantity','6')",
          "'complete',jsonb_build_object('id',o->'id','row_version',o->'row_version')",
          "'close',jsonb_build_object('id',o->'id','row_version',o->'row_version','date','2026-11-10')")) {
        s.execute("UPDATE ctx SET o=pg_temp.act(t," + step + ")");
      }
      s.execute("INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason)"
          + " SELECT t,soap,'adjustment',-2,i.average_cost,wh,'2026-11-10',admin,'posted','Vente du même jour' FROM ctx JOIN public.items i ON i.id=soap");
      // V553 : vente saisie après la clôture de l'ordre et datée avant elle ; avant V553, la clôture des Stocks refusait.
      s.execute("INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason)"
          + " SELECT t,soap,'adjustment',-1,i.average_cost,wh,'2026-11-08',admin,'posted','Vente saisie en retard' FROM ctx JOIN public.items i ON i.id=soap");
      s.execute("SELECT public.close_inventory_period('2026-11')");
      try (var r = s.executeQuery("SELECT o->>'variance_to_stock',(SELECT status FROM public.period_locks l WHERE l.tenant_id=t AND l.period='2026-11' AND l.module='INVENTORY') FROM ctx")) {
        assertThat(r.next()).isTrue();
        assertThat(r.getString(1)).isEqualTo("-200.00");
        assertThat(r.getString(2)).isEqualTo("closed");
      }
    }
  }

  @ParameterizedTest(name = "{0}")
  @MethodSource("scenarios")
  void scenario(String file) throws Exception {
    String sql = Files.readString(SCENARIOS.resolve(file), StandardCharsets.UTF_8);
    List<String> notices = new ArrayList<>();
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
         var s = c.createStatement()) {
      s.execute(sql);
      for (SQLWarning w = s.getWarnings(); w != null; w = w.getNextWarning()) notices.add(w.getMessage());
    }
    assertThat(notices).as("contrôles annoncés par %s", file).anyMatch(n -> n.startsWith("PASS"));
  }
}
