package com.quoreich.qerp.identity;

import com.quoreich.qerp.tenant.TenantContextHolder;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Contrôle régulier des départs auprès des annuaires (V740), toutes les quinze minutes par défaut. */
@Component
@ConditionalOnProperty(name = "qerp.identity.directory-check-enabled", havingValue = "true", matchIfMissing = true)
class DirectoryCheckScheduler {

  @Configuration(proxyBeanMethods = false)
  @EnableScheduling
  @ConditionalOnProperty(name = "qerp.identity.directory-check-enabled", havingValue = "true", matchIfMissing = true)
  static class Activation {}

  private static final Logger log = LoggerFactory.getLogger(DirectoryCheckScheduler.class);

  private final EnterpriseLogin enterprise;
  private final AtomicBoolean running = new AtomicBoolean();

  DirectoryCheckScheduler(EnterpriseLogin enterprise) {
    this.enterprise = enterprise;
  }

  @Scheduled(initialDelayString = "${qerp.identity.directory-check-initial-delay-ms:60000}", fixedDelayString = "${qerp.identity.directory-check-delay-ms:900000}")
  void tick() {
    // Son propre fil : un annuaire lent ne retarde pas les autres tâches planifiées.
    if (running.compareAndSet(false, true)) Thread.ofVirtual().name("controle-annuaires").start(this::check);
  }

  private void check() {
    TenantContextHolder.clear();
    try {
      enterprise.checkMembers();
    } catch (RuntimeException e) {
      log.error("Contrôle des annuaires interrompu", e);
    } finally {
      running.set(false);
    }
  }
}
