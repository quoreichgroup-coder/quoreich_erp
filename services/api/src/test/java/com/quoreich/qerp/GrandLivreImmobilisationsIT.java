package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * V454 / V455 — Grand livre + Immobilisations (audit 59) : concordance du registre avec les comptes 2x et 28x à une
 * date, contrôle des dotations à la clôture (réglable), contre-passation d'un calcul soumise à la période, cession
 * encaissée par un mouvement de trésorerie, annulation d'une cession, comptes de catégorie figés après usage, comptes
 * d'immobilisations réservés au module.
 */
@SpringBootTest
class GrandLivreImmobilisationsIT {

  private static final String DATABASE = "qerp_it_gl_immobilisations";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String LECTEUR = "aaaaaaaa-0454-0000-0000-000000000454";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @Test
  @DisplayName("concordance à une date, dotations à la clôture, cession en banque et annulation, comptes figés et réservés")
  void registreEtGrandLivre() throws SQLException {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    owner("INSERT INTO auth.users (id) VALUES ('" + LECTEUR + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + LECTEUR + "', '" + A + "', 'Lecteur') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '2441', 'Matériel de bureau', 'asset'),"
        + " ('" + A + "', '2451', 'Matériel de transport', 'asset'), ('" + A + "', '2844', 'Amortissements du matériel et mobilier', 'asset'),"
        + " ('" + A + "', '6813', 'Dotations aux amortissements des immobilisations corporelles', 'expense'),"
        + " ('" + A + "', '1010', 'Capital social', 'equity') ON CONFLICT (tenant_id, code) DO NOTHING");
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, LECTEUR, "viewer", A);
    asUser(ADMIN, "INSERT INTO bank_accounts (tenant_id, name, bank_name, account_type, currency, gl_account_id) VALUES ('" + A
        + "', 'Banque principale', 'BOA', 'bank', 'XOF', '" + compte("521") + "') RETURNING id::text");

    // Société sans catégorie ni fiche (BETA) : aucune ligne Immobilisations, les autres lignes sont inchangées.
    PostgresFixture.grantRoles(DATABASE, PostgresFixture.BETA_USER, "admin", PostgresFixture.BETA_TENANT);
    assertThat(asUser(PostgresFixture.BETA_USER, "SELECT count(*)::text FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area LIKE 'FA_%'"))
        .isEqualTo("0");

    String cat = asUser(ADMIN, "INSERT INTO asset_categories (tenant_id, name, depreciation_method, useful_life_years, gl_asset_account_id, gl_depreciation_account_id, gl_expense_account_id)"
        + " VALUES ('" + A + "', 'Matériel de bureau', 'straight_line', 5, '" + compte("2441") + "', '" + compte("2844") + "', '" + compte("6813") + "') RETURNING id::text");
    assertThat(fa("FA_GROSS", "DATE '2040-01-31'")).as("catégorie sans fiche").isEqualTo("0.00/0.00 pass");

    // Fiche créée à la main : le registre porte 1 200 000, le grand livre rien tant que l'écriture de reprise manque.
    String a = immo(cat, "IMM-A", "2040-01-01");
    assertThat(fa("FA_GROSS", "DATE '2040-01-31'")).isEqualTo("1200000.00/0.00 warning");
    assertThat(asUser(ADMIN, "SELECT detail FROM gl_subledger_reconciliation(DATE '2040-01-31') WHERE area = 'FA_GROSS'"))
        .contains("2441").contains("reprise");
    ecritureManuelle("2040-01-01", "2441", "1010", 1200000);
    assertThat(fa("FA_GROSS", "DATE '2040-01-31'")).isEqualTo("1200000.00/1200000.00 pass");
    assertThat(fa("FA_GROSS", "DATE '2039-12-31'")).as("avant l'acquisition : ni registre ni grand livre").isEqualTo("0.00/0.00 pass");

    // Dotation de janvier, datée du 31 : la concordance reconstitue le cumul à la date demandée.
    asUser(ADMIN, "SELECT run_depreciation('2040-01')::text");
    assertThat(fa("FA_DEPR", "DATE '2040-01-31'")).isEqualTo("20000.00/20000.00 pass");
    assertThat(fa("FA_DEPR", "DATE '2040-01-30'")).as("la veille de l'écriture").isEqualTo("0.00/0.00 pass");
    assertThat(asUser(LECTEUR, "SELECT count(*)::text FROM gl_subledger_reconciliation(DATE '2040-01-31') WHERE area LIKE 'FA_%'"))
        .as("un lecteur du grand livre sans droit sur les immobilisations lit la concordance sans erreur").isEqualTo("2");
    assertThat(asUser(LECTEUR, "SELECT string_agg(DISTINCT status, ',') FROM gl_subledger_reconciliation(DATE '2040-01-31') WHERE area LIKE 'FA_%'"))
        .as("V634 : montants du registre réservés").isEqualTo("info");
    assertThat(asUser(LECTEUR, "SELECT count(amount) || '/' || (count(*) > 0) FROM asset_register_accounts(DATE '2040-01-31')")).isEqualTo("0/true");

    // Clôture : février sans dotation. Avertissement par défaut, bloquant ou désactivé selon le réglage de la société.
    assertThat(etape("2040-02")).isEqualTo("warning false 1");
    assertThat(etape("2040-01")).isEqualTo("pass false 0");
    assertThat(asUser(ADMIN, "SELECT string_agg(asset_code, ',') FROM asset_depreciation_gaps('2040-02')")).isEqualTo("IMM-A");
    reglage("depreciation_close_control", "'block'");
    assertThat(etape("2040-02")).isEqualTo("fail true 1");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT set_period_status('2040-02', 'ASSETS', 'closed')::text"))
        .hasMessageContaining("sans dotation");
    reglage("depreciation_close_control", "'off'");
    assertThat(asUser(ADMIN, "SELECT count(*)::text FROM gl_close_checklist('2040-02') WHERE code = 'ASSET_DEPRECIATION'")).isEqualTo("0");
    reglage("depreciation_close_control", "'warning'");

    // Contre-passation du dernier calcul : refusée quand la période Immobilisations est close.
    asUser(ADMIN, "SELECT set_period_status('2040-01', 'ASSETS', 'closed')::text");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT reverse_last_depreciation('Erreur')::text")).hasMessageContaining("clôturée");
    asUser(ADMIN, "SELECT set_period_status('2040-01', 'ASSETS', 'open', 'Suite du test')::text");

    // Cession encaissée en banque : le prix passe par 485 puis par un mouvement de trésorerie sur le compte choisi.
    asUser(ADMIN, "SELECT run_depreciation('2040-02')::text");
    String banque = texte("SELECT id::text FROM bank_accounts WHERE tenant_id = '" + A + "' AND name = 'Banque principale'");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT dispose_asset('" + a + "', '2040-03-10', 'sale', 1000000, 'bank')::text"))
        .hasMessageContaining("compte de trésorerie");
    asUser(ADMIN, "SELECT dispose_asset('" + a + "', '2040-03-10', 'sale', 1000000, 'bank', 'Vente', '" + banque + "')::text");
    String cession = texte("SELECT id::text FROM asset_disposals WHERE asset_id = '" + a + "'");
    assertThat(texte("SELECT string_agg(g.code || ':' || (l.debit - l.credit)::bigint, ' ' ORDER BY g.code) FROM journal_lines l"
        + " JOIN gl_accounts g ON g.id = l.account_id WHERE l.entry_id = (SELECT journal_entry_id FROM asset_disposals WHERE id = '" + cession + "') AND g.code IN ('485', '521', '822')"))
        .as("l'écriture de cession ne touche pas la banque").isEqualTo("485:1000000 822:-1000000");
    assertThat(texte("SELECT sum(amount)::bigint::text FROM bank_transactions WHERE bank_account_id = '" + banque + "'")).isEqualTo("1000000");
    assertThat(asUser(ADMIN, "SELECT status FROM gl_subledger_reconciliation(DATE '2040-03-31') WHERE area = 'TRE'")).isEqualTo("pass");
    assertThat(fa("FA_GROSS", "DATE '2040-03-31'")).as("le bien cédé sort du registre et du compte 2441").isEqualTo("0.00/0.00 pass");
    assertThat(fa("FA_DEPR", "DATE '2040-03-31'")).isEqualTo("0.00/0.00 pass");
    assertThat(fa("FA_GROSS", "DATE '2040-02-29'")).as("à une date antérieure à la cession").isEqualTo("1200000.00/1200000.00 pass");
    assertThat(fa("FA_DEPR", "DATE '2040-02-29'")).isEqualTo("40000.00/40000.00 pass");

    // Annulation de la cession : motif exigé, écriture contre-passée, mouvement de trésorerie repris, fiche de nouveau active.
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT cancel_asset_disposal('" + cession + "', ' ')::text")).hasMessageContaining("Motif");
    assertThatThrownBy(() -> asUser(LECTEUR, "SELECT cancel_asset_disposal('" + cession + "', 'x')::text")).hasMessageContaining("Droit insuffisant");
    asUser(ADMIN, "SELECT cancel_asset_disposal('" + cession + "', 'Vente annulée par l''acheteur')::text");
    assertThat(texte("SELECT status || ' ' || accumulated_depreciation::bigint || ' ' || COALESCE(disposal_date::text, '-') FROM assets WHERE id = '" + a + "'"))
        .isEqualTo("active 40000 -");
    assertThat(texte("SELECT count(*)::text FROM asset_disposals WHERE asset_id = '" + a + "'")).isEqualTo("0");
    assertThat(texte("SELECT reason FROM asset_disposal_cancellations WHERE asset_id = '" + a + "'")).isEqualTo("Vente annulée par l'acheteur");
    assertThat(texte("SELECT sum(amount)::bigint::text FROM bank_transactions WHERE bank_account_id = '" + banque + "'")).isEqualTo("0");
    // L'annulation a la forme d'une annulation de trésorerie : le mouvement opposé désigne l'original, qui ne
    // s'annule donc pas une seconde fois depuis la Trésorerie.
    assertThat(texte("SELECT count(*)::text FROM bank_transactions WHERE bank_account_id = '" + banque + "' AND reversal_of IS NOT NULL")).isEqualTo("1");
    String encaissement = texte("SELECT id::text FROM bank_transactions WHERE bank_account_id = '" + banque + "' AND reversal_of IS NULL AND amount > 0");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT reverse_treasury_movement('" + encaissement + "', NULL, 'Doublon')::text"))
        .hasMessageContaining("déjà annulé");
    assertThat(fa("FA_GROSS", "DATE '2040-03-31'")).isEqualTo("1200000.00/1200000.00 pass");
    assertThat(fa("FA_DEPR", "DATE '2040-03-31'")).isEqualTo("40000.00/40000.00 pass");
    assertThat(asUser(ADMIN, "SELECT status FROM gl_subledger_reconciliation(DATE '2040-03-31') WHERE area = 'TRE'")).isEqualTo("pass");

    // Une cession suivie d'un calcul postérieur ne s'annule plus : la fiche aurait un mois sans dotation.
    String b = immo(cat, "IMM-B", "2040-03-01");
    ecritureManuelle("2040-03-01", "2441", "1010", 1200000);
    asUser(ADMIN, "SELECT dispose_asset('" + a + "', '2040-03-10', 'sale', 900000, 'receivable')::text");
    asUser(ADMIN, "SELECT run_depreciation('2040-03')::text");
    String cession2 = texte("SELECT id::text FROM asset_disposals WHERE asset_id = '" + a + "'");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT cancel_asset_disposal('" + cession2 + "', 'Trop tard')::text"))
        .hasMessageContaining("2040-03");
    assertThat(fa("FA_GROSS", "DATE '2040-03-31'")).isEqualTo("1200000.00/1200000.00 pass");
    assertThat(b).isNotNull();

    // Comptes de catégorie figés dès qu'une fiche de la catégorie a une écriture ; libres sinon.
    assertThatThrownBy(() -> asUser(ADMIN, "UPDATE asset_categories SET gl_asset_account_id = '" + compte("2451") + "' WHERE id = '" + cat + "' RETURNING id::text"))
        .hasMessageContaining("figés");
    asUser(ADMIN, "UPDATE asset_categories SET name = 'Matériel de bureau et informatique' WHERE id = '" + cat + "' RETURNING id::text");
    String libre = asUser(ADMIN, "INSERT INTO asset_categories (tenant_id, name, depreciation_method, useful_life_years, gl_asset_account_id, gl_depreciation_account_id, gl_expense_account_id)"
        + " VALUES ('" + A + "', 'Véhicules', 'straight_line', 4, '" + compte("2441") + "', '" + compte("2844") + "', '" + compte("6813") + "') RETURNING id::text");
    asUser(ADMIN, "UPDATE asset_categories SET gl_asset_account_id = '" + compte("2451") + "' WHERE id = '" + libre + "' RETURNING id::text");

    // Comptes d'immobilisations réservés au module : réglage désactivé par défaut ; activé, l'écriture manuelle est refusée.
    ecritureManuelle("2040-03-15", "2441", "1010", 1);
    ecritureManuelle("2040-03-15", "1010", "2441", 1);
    reglage("reserve_gl_accounts", "true");
    assertThatThrownBy(() -> ecritureManuelle("2040-03-16", "2441", "1010", 1)).hasStackTraceContaining("réservé");
    assertThatThrownBy(() -> ecritureManuelle("2040-03-16", "1010", "2844", 1)).hasStackTraceContaining("réservé");
    ecritureManuelle("2040-03-16", "6813", "1010", 1);
    asUser(ADMIN, "SELECT run_depreciation('2040-04')::text");
  }

  // ─── Outils ───

  private static String compte(String code) {
    return texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '" + code + "'");
  }

  private static String immo(String categorie, String code, String miseEnService) throws SQLException {
    return asUser(ADMIN, "SELECT public.create_asset(jsonb_build_object('asset_code','" + code + "','name','Immobilisation " + code
        + "','category_id','" + categorie + "','acquisition_date','" + miseEnService + "','acquisition_cost',1200000,'salvage_value',0,"
        + "'useful_life_months',60,'depreciation_method','straight_line','opening_accumulated',0,'opening_date',NULL))->>'id'");
  }

  private static String fa(String area, String date) throws SQLException {
    return asUser(ADMIN, "SELECT subledger::numeric(18,2) || '/' || ledger::numeric(18,2) || ' ' || status FROM gl_subledger_reconciliation("
        + date + ") WHERE area = '" + area + "'");
  }

  private static String etape(String periode) throws SQLException {
    return asUser(ADMIN, "SELECT status || ' ' || blocking || ' ' || issues FROM gl_close_checklist('" + periode + "') WHERE code = 'ASSET_DEPRECIATION'");
  }

  private static void reglage(String colonne, String valeur) throws SQLException {
    asUser(ADMIN, "INSERT INTO asset_settings (tenant_id, " + colonne + ") VALUES ('" + A + "', " + valeur + ")"
        + " ON CONFLICT (tenant_id) DO UPDATE SET " + colonne + " = EXCLUDED." + colonne + " RETURNING tenant_id::text");
  }

  /** Écriture manuelle comptabilisée (propriétaire de la base) : brouillon, deux lignes, puis comptabilisation. */
  private static void ecritureManuelle(String date, String debit, String credit, int montant) {
    String e = java.util.UUID.randomUUID().toString();
    owner("INSERT INTO journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('" + e + "', '" + A
        + "', 'JE-IT-" + e.substring(0, 8) + "', '" + date + "', 'Écriture de test', 'manual', 'draft', '" + ADMIN + "');"
        + "INSERT INTO journal_lines (entry_id, account_id, debit, credit) VALUES ('" + e + "', '" + compte(debit) + "', " + montant + ", 0), ('"
        + e + "', '" + compte(credit) + "', 0, " + montant + ");"
        + "UPDATE journal_entries SET status = 'posted' WHERE id = '" + e + "'");
  }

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
