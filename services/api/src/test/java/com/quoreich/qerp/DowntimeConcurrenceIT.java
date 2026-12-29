package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V433 : déclarations simultanées, avec deux vraies connexions et des transactions enregistrées (base à part). */
@SpringBootTest
class DowntimeConcurrenceIT {
  private static final String DB = "qerp_it_downtime_concurrence";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String S1 = "aaaa0433-0000-0000-0000-000000000001";
  private static final String W1 = "aaaa0433-0000-0000-0000-000000000011";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  /** Deux sessions sur le même point : la seconde attend la première, puis voit son arrêt et est refusée. */
  @Test void twoPeopleCannotStopTheSamePointTwice() throws Exception {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A);
    String url = PostgresFixture.urlOf(DB);
    String qui = "SELECT set_config('request.jwt.claim.sub','" + ADMIN + "',%s);";
    PostgresFixture.execute(url, "BEGIN;" + String.format(qui, "true")
        + "INSERT INTO tenant_modules(tenant_id,module_name,status) SELECT '" + A + "',m,'active' FROM unnest(ARRAY['Downtime','Production','Maintenance']) m"
        + " ON CONFLICT (tenant_id,module_name) DO UPDATE SET status='active';"
        + "INSERT INTO core_sites(id,tenant_id,code,name,timezone,created_by) VALUES ('" + S1 + "','" + A + "','S1','Usine','Africa/Ouagadougou','" + ADMIN + "');"
        + "INSERT INTO eam_work_centers(id,tenant_id,code,name) VALUES ('" + W1 + "','" + A + "','DT-W1','Concassage');"
        + "INSERT INTO production_work_center_bindings(tenant_id,site_id,work_center_id,source_snapshot,created_by,updated_by) VALUES"
        + " ('" + A + "','" + S1 + "','" + W1 + "','{}','" + ADMIN + "','" + ADMIN + "');"
        + "SELECT downtime_master('save_line','{\"expected_tenant\":\"" + A + "\",\"code\":\"L1\",\"name\":\"Ligne\",\"site_id\":\"" + S1 + "\"}');"
        + "SELECT downtime_master('save_point',jsonb_build_object('expected_tenant','" + A + "','code','P1','name','Concasseur','line_id',(SELECT id FROM downtime_lines WHERE code='L1'),"
        + "'work_center_id','" + W1 + "','bottleneck',true,'valid_from','2026-01-01')); COMMIT;");
    String action = "SELECT downtime_stop('%s',jsonb_build_object('expected_tenant','" + A + "','request_key',gen_random_uuid(),'point_id',(SELECT id FROM downtime_points WHERE code='P1'),'started','%s','ended',%s))";
    seconde(url, qui, String.format(action, "declare", "2026-03-02T08:00", "'2026-03-02T10:00'"), String.format(action, "declare", "2026-03-02T09:00", "'2026-03-02T11:00'"), "couvre déjà");
    seconde(url, qui, String.format(action, "declare", "2026-03-03T08:00", "NULL"), String.format(action, "confirm_running", "", "NULL"), "confirmez d'abord sa reprise");
    assertThat(PostgresFixture.countAsAdmin(DB, "SELECT count(*) FROM downtime_stops")).isEqualTo(2);
    // V563 : approbation et geste sur le même quart, dans les deux ordres. Chacun voit ce que l'autre vient d'enregistrer.
    PostgresFixture.execute(url, "BEGIN;" + String.format(qui, "true")
        + "SELECT downtime_master('save_shift',jsonb_build_object('expected_tenant','" + A + "','code','J','name','Jour','site_id','" + S1 + "','start_time','08:00','end_time','18:00','valid_from','2026-01-01'));"
        + "SELECT downtime_master('save_settings','{\"expected_tenant\":\"" + A + "\",\"version\":0,\"minor_stop_minutes\":10,\"include_minor_stops\":false,\"line_rule\":\"any_bottleneck\",\"reason_required\":false,"
        + "\"approval_second_person\":false,\"approval_requires_proof\":false}');"
        + "SELECT downtime_shift('submit'," + releve("0", "NULL") + "); COMMIT;");
    String approuver = "SELECT downtime_shift('approve'," + releve("1", "(downtime_shift('detail'," + releve("1", "NULL") + ")->'sheet'->>'seen')") + ")";
    seconde(url, qui, String.format(action, "declare", "2026-03-02T14:00", "'2026-03-02T15:00'"), approuver, "changé depuis son affichage");
    seconde(url, qui, approuver, approuver, "rechargez la page");
    PostgresFixture.execute(url, "BEGIN;" + String.format(qui, "true") + "SELECT downtime_shift('reopen'," + releve("2", "NULL") + "||'{\"reason\":\"Essai\"}');SELECT downtime_shift('submit'," + releve("3", "NULL") + "); COMMIT;");
    seconde(url, qui, approuver.replace("'version',1", "'version',4"), String.format(action, "declare", "2026-03-02T16:00", "'2026-03-02T17:00'"), "faites-le rouvrir");
    assertThat(PostgresFixture.countAsAdmin(DB, "SELECT count(*) FROM downtime_shift_revisions")).isEqualTo(2);
    // V566 : deux publications, puis une réouverture suivie d'une publication. La seconde lit toujours ce que la première a enregistré.
    String portee = "jsonb_build_object('expected_tenant','" + A + "','site_id','" + S1 + "','from','2026-03-02','to','2026-03-02')";
    String publier = "SELECT downtime_official('publish'," + portee + "||jsonb_build_object('version',%s,'reason','Essai','seen',downtime_official('preview'," + portee + ")->'seen'))";
    seconde(url, qui, String.format(publier, "0"), String.format(publier, "0"), "publié entre-temps");
    seconde(url, qui, "SELECT downtime_shift('reopen'," + releve("5", "NULL") + "||'{\"reason\":\"Essai\"}')", String.format(publier, "1"), "ne sont pas approuvés");
    assertThat(PostgresFixture.countAsAdmin(DB, "SELECT count(*) FROM downtime_report_versions")).isEqualTo(1);
  }

  private static String releve(String version, String vu) {
    return "jsonb_build_object('expected_tenant','" + A + "','line_id',(SELECT id FROM downtime_lines WHERE code='L1'),'shift_id',(SELECT id FROM downtime_shifts WHERE code='J'),'day','2026-03-02','version'," + version + ",'seen'," + vu + ")";
  }

  private static void seconde(String url, String qui, String premiere, String autre, String refus) throws Exception {
    try (Connection a = DriverManager.getConnection(url, PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD); Connection b = DriverManager.getConnection(url, PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
        var sa = a.createStatement(); var sb = b.createStatement()) {
      sa.execute(String.format(qui, "false")); sb.execute(String.format(qui, "false"));
      a.setAutoCommit(false);
      sa.execute(premiere);
      CompletableFuture<Void> attente = CompletableFuture.runAsync(() -> { try { sb.execute(autre); } catch (SQLException e) { throw new IllegalStateException(e.getMessage(), e); } });
      assertThatThrownBy(() -> attente.get(1500, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
      a.commit();
      assertThatThrownBy(() -> attente.get(20, TimeUnit.SECONDS)).hasMessageContaining(refus);
    }
  }
}
