package com.quoreich.qerp;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Objects;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** CRM, lots 1 à 3 et 6 (V620 à V622, V710 à V714) : valeurs, montants, journaux, devis en devise, affaire gagnée à la commande, isolation des sociétés. */
class CrmChaineFiableIT {
  private static final String DB = "qerp_it_crm_chaine_fiable";

  @BeforeAll
  static void migrate() throws IOException {
    PostgresFixture.configureEmptyContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD).load().migrate();
    PostgresFixture.execute(PostgresFixture.urlOf(DB), script("sales-document-fixture.sql"));
  }

  @Test
  @DisplayName("de l'affaire à la commande : règles tenues par la base, sous le rôle de l'API")
  void chaineFiable() throws IOException, SQLException {
    play("crm-chaine-fiable.sql");
  }

  @Test
  @DisplayName("listes et numéros propres à chaque société (V710, V711)")
  void parametres() throws IOException, SQLException {
    play("crm-parametres.sql");
  }

  @Test
  @DisplayName("contacts uniques, client proposé puis validé, fusion et anonymisation (V712, V713)")
  void contactsEtClients() throws IOException, SQLException {
    play("crm-contacts-clients.sql");
  }

  @Test
  @DisplayName("carte de visite de chaque membre et réglages de la société (V714)")
  void cartesDeVisite() throws IOException, SQLException {
    play("crm-cartes-visite.sql");
  }

  private static void play(String scenario) throws IOException, SQLException {
    try (var connection = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD);
         var statement = connection.createStatement()) {
      connection.setAutoCommit(false);
      statement.execute("SET LOCAL plpgsql.check_asserts=on");
      statement.execute(script(scenario));
      connection.rollback();
    }
  }

  private static String script(String file) throws IOException {
    try (var resource = Objects.requireNonNull(CrmChaineFiableIT.class.getResourceAsStream("/fixtures/" + file))) {
      return new String(resource.readAllBytes(), StandardCharsets.UTF_8);
    }
  }
}
