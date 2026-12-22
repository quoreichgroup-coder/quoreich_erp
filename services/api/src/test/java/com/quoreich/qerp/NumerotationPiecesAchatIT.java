package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

/**
 * V370 (ST-20, ST-21) — demandes, commandes et réceptions d'achat numérotées par la base dans la série de chaque
 * société : numéro envoyé ignoré, séries indépendantes entre sociétés, numéro attribué non modifiable (QG058).
 */
class NumerotationPiecesAchatIT {
  private static final String DB = "qerp_it_numerotation_achats";

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @Test
  @DisplayName("chaque société a sa série ; le numéro du client est ignoré ; un numéro attribué ne change pas")
  void numerotation() {
    String year = observe("SELECT extract(year FROM CURRENT_DATE)::int::text");
    String[] a = company(), b = company();
    String prA = insertPr(a), prA2 = insertPr(a), prB = insertPr(b);
    assertThat(observe("SELECT pr_number FROM purchase_requisitions WHERE id = '" + prA + "'")).isEqualTo("PR-" + year + "-00001");
    assertThat(observe("SELECT pr_number FROM purchase_requisitions WHERE id = '" + prA2 + "'")).isEqualTo("PR-" + year + "-00002");
    assertThat(observe("SELECT pr_number FROM purchase_requisitions WHERE id = '" + prB + "'"))
        .as("la série de B ne dépend pas de A").isEqualTo("PR-" + year + "-00001");

    String poA = insertPo(a);
    assertThat(observe("SELECT po_number FROM purchase_orders WHERE id = '" + poA + "'")).isEqualTo("PO-" + year + "-00001");
    String gr = uuid();
    execute("INSERT INTO goods_receipts(id,tenant_id,gr_number,po_id,received_by,status) VALUES ('" + gr + "','" + a[0]
        + "','GR-NAVIGATEUR-123456','" + poA + "','" + a[1] + "','pending')");
    assertThat(observe("SELECT gr_number FROM goods_receipts WHERE id = '" + gr + "'")).isEqualTo("GR-" + year + "-00001");

    assertRefusal("QG058", () -> execute("UPDATE purchase_orders SET po_number = 'PO-AUTRE' WHERE id = '" + poA + "'"));
    assertRefusal("QG058", () -> execute("UPDATE goods_receipts SET gr_number = 'GR-AUTRE' WHERE id = '" + gr + "'"));
    execute("UPDATE purchase_requisitions SET description = 'Modifiée' WHERE id = '" + prA + "'");
    assertThat(observe("SELECT pr_number FROM purchase_requisitions WHERE id = '" + prA + "'"))
        .as("une autre modification garde le numéro").isEqualTo("PR-" + year + "-00001");
    assertThat(observe("SELECT count(*) FROM ar_numbering_series WHERE tenant_id = '" + a[0]
        + "' AND doc_type IN ('purchase_requisition','purchase_order','goods_receipt')")).isEqualTo("3");
  }

  // ─── Outils ───

  /** Société de test avec son administrateur et un fournisseur : {société, utilisateur, fournisseur}. */
  private static String[] company() {
    String tenant = uuid(), admin = uuid(), supplier = uuid();
    execute("INSERT INTO tenants(id,name) VALUES ('" + tenant + "','Achats " + tenant.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, tenant);
    execute("INSERT INTO auth.users(id) VALUES ('" + admin + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + admin + "','" + tenant + "','Acheteur');"
        + "INSERT INTO suppliers(id,tenant_id,name,currency) VALUES ('" + supplier + "','" + tenant + "','Fournisseur','XOF')");
    return new String[] {tenant, admin, supplier};
  }

  private static String insertPr(String[] c) {
    String id = uuid();
    execute("INSERT INTO purchase_requisitions(id,tenant_id,pr_number,requested_by,description) VALUES ('" + id + "','" + c[0]
        + "','PR-CLIENT','" + c[1] + "','Besoin')");
    return id;
  }

  private static String insertPo(String[] c) {
    String id = uuid();
    execute("INSERT INTO purchase_orders(id,tenant_id,po_number,supplier_id,created_by,supply_type) VALUES ('" + id + "','" + c[0]
        + "','PO-CLIENT','" + c[2] + "','" + c[1] + "','local')");
    return id;
  }

  /** PostgresFixture.execute enveloppe l'erreur : on cherche l'état SQL dans la chaîne des causes. */
  private static void assertRefusal(String state, Runnable action) {
    assertThatThrownBy(action::run).satisfies(error -> {
      Throwable t = error;
      while (t != null && !(t instanceof SQLException)) t = t.getCause();
      assertThat(t).as("erreur SQL attendue").isNotNull();
      assertThat(((SQLException) t).getSQLState()).isEqualTo(state);
    });
  }


  private static void execute(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String observe(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static String uuid() { return UUID.randomUUID().toString(); }
}
