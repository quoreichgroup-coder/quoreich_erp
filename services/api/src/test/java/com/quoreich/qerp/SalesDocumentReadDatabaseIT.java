package com.quoreich.qerp;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Objects;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

class SalesDocumentReadDatabaseIT {
  private static final String DB = "qerp_it_sales_document_read";

  @BeforeAll
  static void migrate() throws IOException, SQLException {
    PostgresFixture.configureEmptyContext(DB, (key, value) -> {});
    var migrations = Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
    migrations.target("171").load().migrate();
    PostgresFixture.execute(PostgresFixture.urlOf(DB), script("sales-document-fixture.sql"));
    runAsApplication(true, "sales-document-legacy.sql");
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
  }

  @Test
  void policiesAndCrossModuleConsumersUseTheApplicationRole() throws IOException, SQLException {
    runAsApplication(false, "sales-document-policy.sql", "sales-document-reads.sql");
  }

  @Test
  void historicalLinksRequireIndependentConfirmation() throws IOException, SQLException {
    runAsApplication(false, "sales-document-provenance.sql");
  }

  private static void runAsApplication(boolean persist, String... scripts) throws IOException, SQLException {
    try (var connection = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD);
         var statement = connection.createStatement()) {
      connection.setAutoCommit(false);
      statement.execute("SET LOCAL plpgsql.check_asserts=on");
      for (String file : scripts) statement.execute(script(file));
      if (persist) connection.commit();
      else connection.rollback();
    }
  }

  private static String script(String file) throws IOException {
    try (var resource = Objects.requireNonNull(SalesDocumentReadDatabaseIT.class.getResourceAsStream("/fixtures/" + file))) {
      return new String(resource.readAllBytes(), StandardCharsets.UTF_8);
    }
  }
}
