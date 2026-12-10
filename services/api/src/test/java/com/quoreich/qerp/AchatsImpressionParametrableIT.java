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

/**
 * V160 — pièces d'achat imprimées paramétrables (mentions par pièce, libellés de signature, interrupteur) dans
 * procurement_settings et ap_general_settings, et devise d'un fournisseur par défaut = devise de la société.
 */
@SpringBootTest
class AchatsImpressionParametrableIT {

  private static final String DATABASE = "qerp_it_achats_impression";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String LECTEUR = "aaaaaaaa-0000-0000-0000-000000000160";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    owner("INSERT INTO auth.users (id) VALUES ('" + LECTEUR + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + LECTEUR + "', '" + A + "', 'Lecteur achats') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO procurement_settings (tenant_id) SELECT '" + A + "' WHERE NOT EXISTS (SELECT 1 FROM procurement_settings WHERE tenant_id = '" + A + "');"
        + "INSERT INTO ap_general_settings (tenant_id) SELECT '" + A + "' WHERE NOT EXISTS (SELECT 1 FROM ap_general_settings WHERE tenant_id = '" + A + "');"
        + "UPDATE tenants SET currency = 'XOF' WHERE id = '" + A + "'");
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, LECTEUR, "viewer", A);
  }

  @Test
  @DisplayName("Par défaut : aucune mention imposée, libellés de signature d'origine, cadres imprimés")
  void valeursParDefaut() throws SQLException {
    owner("UPDATE procurement_settings SET print_po_terms = NULL, print_signatures = DEFAULT, po_signatures = DEFAULT WHERE tenant_id = '" + A + "';"
        + "UPDATE ap_general_settings SET payment_advice_signatures = DEFAULT WHERE tenant_id = '" + A + "'");
    assertThat(asUser(ADMIN, "SELECT coalesce(print_po_terms, '∅') || ' ' || print_signatures || ' ' || array_to_string(po_signatures, '|')"
        + " FROM procurement_settings WHERE tenant_id = '" + A + "'")).isEqualTo("∅ true Émis par|Approuvé par");
    assertThat(asUser(ADMIN, "SELECT array_to_string(payment_advice_signatures, '|') FROM ap_general_settings WHERE tenant_id = '" + A + "'"))
        .isEqualTo("Établi par|Approuvé par");
  }

  @Test
  @DisplayName("Mentions et signatures : modifiables par un habilité, refusées à un lecteur, libellés contrôlés")
  void parametrage() throws SQLException {
    String lecteur;
    try {
      lecteur = asUser(LECTEUR, "UPDATE procurement_settings SET print_po_terms = 'pirate' WHERE tenant_id = '" + A + "' RETURNING tenant_id::text");
    } catch (SQLException refus) {
      lecteur = null;
    }
    assertThat(lecteur).isNull();
    assertThat(asUser(ADMIN, "UPDATE procurement_settings SET print_po_terms = 'Livraison au magasin central.', po_signatures = ARRAY['Acheteur', 'Directeur'],"
        + " print_signatures = false WHERE tenant_id = '" + A + "' RETURNING print_po_terms || ' ' || array_to_string(po_signatures, '|') || ' ' || print_signatures"))
        .isEqualTo("Livraison au magasin central. Acheteur|Directeur false");
    assertThatThrownBy(() -> asUser(ADMIN, "UPDATE procurement_settings SET po_signatures = ARRAY['a', 'b', 'c', 'd', 'e'] WHERE tenant_id = '" + A
        + "' RETURNING tenant_id::text")).hasMessageContaining("po_signatures_ok");
    assertThatThrownBy(() -> asUser(ADMIN, "UPDATE procurement_settings SET receipt_signatures = ARRAY['Réceptionné par', ' '] WHERE tenant_id = '" + A
        + "' RETURNING tenant_id::text")).hasMessageContaining("receipt_signatures_ok");
    assertThatThrownBy(() -> asUser(ADMIN, "UPDATE ap_general_settings SET print_payment_advice_terms = repeat('x', 2001) WHERE tenant_id = '" + A
        + "' RETURNING tenant_id::text")).hasMessageContaining("print_payment_advice_terms_len");
    assertThat(asUser(ADMIN, "UPDATE ap_general_settings SET credit_note_signatures = ARRAY[]::text[] WHERE tenant_id = '" + A
        + "' RETURNING cardinality(credit_note_signatures)::text")).isEqualTo("0");
  }

  @Test
  @DisplayName("Devise du fournisseur : celle de la société quand elle n'est pas saisie, jamais « XOF » en dur")
  void deviseFournisseur() throws SQLException {
    owner("UPDATE tenants SET currency = 'XAF' WHERE id = '" + A + "'");
    try {
      assertThat(asUser(ADMIN, "INSERT INTO suppliers (tenant_id, name) VALUES ('" + A + "', 'Fournisseur sans devise V160') RETURNING currency"))
          .isEqualTo("XAF");
      assertThat(asUser(ADMIN, "INSERT INTO suppliers (tenant_id, name, currency) VALUES ('" + A + "', 'Fournisseur vide V160', '') RETURNING currency"))
          .isEqualTo("XAF");
      assertThat(asUser(ADMIN, "INSERT INTO suppliers (tenant_id, name, currency) VALUES ('" + A + "', 'Fournisseur EUR V160', 'EUR') RETURNING currency"))
          .isEqualTo("EUR");
      assertThat(texte("SELECT coalesce(column_default, '∅') FROM information_schema.columns WHERE table_schema = 'public'"
          + " AND table_name = 'suppliers' AND column_name = 'currency'")).isEqualTo("∅");
    } finally {
      owner("UPDATE tenants SET currency = 'XOF' WHERE id = '" + A + "'");
    }
  }

  // ─── Outils ───

  private static String asUser(String user, String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(
            PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement claims = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + user + "\",\"role\":\"authenticated\"}");
        claims.execute();
      }
      try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
        String r = rs.next() ? rs.getString(1) : null;
        c.commit();
        return r;
      } catch (SQLException e) {
        c.rollback();
        throw e;
      }
    }
  }

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }

  private static String texte(String sql) {
    try (Connection c = DriverManager.getConnection(
            PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
        Statement st = c.createStatement();
        var rs = st.executeQuery(sql)) {
      return rs.next() ? rs.getString(1) : null;
    } catch (SQLException e) {
      throw new IllegalStateException(e);
    }
  }
}
