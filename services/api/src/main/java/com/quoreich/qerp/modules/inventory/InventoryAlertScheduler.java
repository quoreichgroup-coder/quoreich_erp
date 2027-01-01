package com.quoreich.qerp.modules.inventory;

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
 * Alertes de stock sur site (V743) : toutes les dix minutes, {@code qerp_jobs.inventory_alert_tick()} ouvre les alertes
 * nouvelles et ferme celles dont la cause a disparu. Dans le nuage, la même fonction est lancée par pg_cron.
 */
@Component
@ConditionalOnProperty(name = "qerp.inventory.alerts-enabled", havingValue = "true", matchIfMissing = true)
public class InventoryAlertScheduler {

  @Configuration(proxyBeanMethods = false)
  @EnableScheduling
  @ConditionalOnProperty(name = "qerp.inventory.alerts-enabled", havingValue = "true", matchIfMissing = true)
  static class Activation {}

  private static final Logger log = LoggerFactory.getLogger(InventoryAlertScheduler.class);

  private final JdbcTemplate jdbc;
  private final TransactionTemplate tx;

  public InventoryAlertScheduler(JdbcTemplate jdbc, TransactionTemplate tx) {
    this.jdbc = jdbc;
    this.tx = tx;
  }

  @Scheduled(initialDelayString = "${qerp.inventory.alerts-initial-delay-ms:120000}", fixedDelayString = "${qerp.inventory.alerts-delay-ms:600000}")
  public void tick() {
    TenantContextHolder.clear();
    try {
      // Hors transaction Spring, rien ne serait validé.
      tx.executeWithoutResult(status -> jdbc.query("SELECT * FROM qerp_jobs.inventory_alert_tick()", rs -> {
        if (rs.getInt("opened") > 0 || rs.getInt("closed") > 0) {
          log.info("Alertes de stock, société {} : {} ouverte(s), {} fermée(s)", rs.getObject("tenant_id"), rs.getInt("opened"), rs.getInt("closed"));
        }
      }));
    } catch (RuntimeException e) {
      log.warn("Alertes de stock non calculées : {}", e.getMessage());
    }
  }
}
