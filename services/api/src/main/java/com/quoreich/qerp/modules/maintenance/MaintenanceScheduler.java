package com.quoreich.qerp.modules.maintenance;

import com.quoreich.qerp.tenant.TenantContextHolder;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Calcul préventif automatique sur site (V401, audit maintenance M-04 ; mandat FC-05-P0-05). Toutes les
 * {@code qerp.maintenance.scheduler-delay-ms} (une heure par défaut), {@code qerp_jobs.eam_scheduling_tick()} lance le
 * calcul des plans pour chaque société dont le module Maintenance est actif et qui n'a pas désactivé
 * {@code auto_scheduling}, et purge les réponses idempotentes anciennes (M-22). Le calcul est idempotent : un appel
 * déjà fait n'est jamais refait. Dans le nuage, la même fonction est lancée par pg_cron.
 */
@Component
@ConditionalOnProperty(name = "qerp.maintenance.scheduler-enabled", havingValue = "true", matchIfMissing = true)
public class MaintenanceScheduler {

  @Configuration(proxyBeanMethods = false)
  @EnableScheduling
  @ConditionalOnProperty(name = "qerp.maintenance.scheduler-enabled", havingValue = "true", matchIfMissing = true)
  static class Activation {}

  private static final Logger log = LoggerFactory.getLogger(MaintenanceScheduler.class);

  private final JdbcTemplate jdbc;
  private final TransactionTemplate tx;

  public MaintenanceScheduler(JdbcTemplate jdbc, TransactionTemplate tx) {
    this.jdbc = jdbc;
    this.tx = tx;
  }

  @Scheduled(initialDelayString = "${qerp.maintenance.scheduler-initial-delay-ms:120000}",
      fixedDelayString = "${qerp.maintenance.scheduler-delay-ms:3600000}")
  public void tick() {
    run();
  }

  /** Lance un passage ; renvoie le nombre d'ordres préventifs créés. Hors transaction Spring, rien ne serait validé. */
  public int run() {
    TenantContextHolder.clear();
    try {
      Integer created = tx.execute(status -> jdbc.query("SELECT * FROM qerp_jobs.eam_scheduling_tick()", rs -> {
        int total = 0;
        while (rs.next()) {
          int calls = rs.getInt("calls");
          int failures = rs.getInt("failures");
          total += calls;
          if (calls > 0 || failures > 0) {
            log.info("Calcul préventif, société {} : {} ordre(s) créé(s), {} plan(s) en échec", rs.getObject("tenant_id"), calls, failures);
          }
        }
        return total;
      }));
      return created == null ? 0 : created;
    } catch (RuntimeException e) {
      log.warn("Calcul préventif automatique non abouti : {}", e.getMessage());
      return 0;
    }
  }
}
