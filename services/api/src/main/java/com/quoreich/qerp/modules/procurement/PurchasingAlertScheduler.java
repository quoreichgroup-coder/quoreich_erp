package com.quoreich.qerp.modules.procurement;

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
 * Alertes d'achat et d'échéance fournisseur sur site (V624) : toutes les dix minutes, {@code qerp_jobs.purchasing_alert_tick()} ouvre les alertes
 * nouvelles et ferme celles dont la cause a disparu. Dans le nuage, la même fonction est lancée par pg_cron.
 */
@Component
@ConditionalOnProperty(name = "qerp.purchasing.alerts-enabled", havingValue = "true", matchIfMissing = true)
public class PurchasingAlertScheduler {

  @Configuration(proxyBeanMethods = false)
  @EnableScheduling
  @ConditionalOnProperty(name = "qerp.purchasing.alerts-enabled", havingValue = "true", matchIfMissing = true)
  static class Activation {}

  private static final Logger log = LoggerFactory.getLogger(PurchasingAlertScheduler.class);

  private final JdbcTemplate jdbc;
  private final TransactionTemplate tx;

  public PurchasingAlertScheduler(JdbcTemplate jdbc, TransactionTemplate tx) {
    this.jdbc = jdbc;
    this.tx = tx;
  }

  @Scheduled(initialDelayString = "${qerp.purchasing.alerts-initial-delay-ms:90000}", fixedDelayString = "${qerp.purchasing.alerts-delay-ms:600000}")
  public void tick() {
    TenantContextHolder.clear();
    try {
      // Hors transaction Spring, rien ne serait validé.
      tx.executeWithoutResult(status -> jdbc.query("SELECT * FROM qerp_jobs.purchasing_alert_tick()", rs -> {
        if (rs.getInt("opened") > 0 || rs.getInt("closed") > 0) {
          log.info("Alertes d'achat, société {} : {} ouverte(s), {} fermée(s)", rs.getObject("tenant_id"), rs.getInt("opened"), rs.getInt("closed"));
        }
      }));
    } catch (RuntimeException e) {
      log.warn("Alertes d'achat non calculées : {}", e.getMessage());
    }
  }
}
