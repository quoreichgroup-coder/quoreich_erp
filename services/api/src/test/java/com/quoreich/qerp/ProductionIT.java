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
    assertThat(scenarios().toList()).hasSize(19).contains("production-closing.sql", "production-controls.sql", "production-bom-qualification.sql", "production-settings.sql", "production-orders.sql",
        "production-routing-supersede.sql");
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
