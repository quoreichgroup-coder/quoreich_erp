package com.quoreich.qerp.identity;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;

class AttemptLimiterTest {

  private static final class Horloge extends Clock {
    long millis = 1_000_000;

    @Override public ZoneId getZone() { return ZoneOffset.UTC; }
    @Override public Clock withZone(ZoneId zone) { return this; }
    @Override public Instant instant() { return Instant.ofEpochMilli(millis); }
  }

  @Test
  void refuseAuDelaDuSeuilPuisRouvreALaFinDeLaFenetre() {
    Horloge h = new Horloge();
    AttemptLimiter l = new AttemptLimiter(h);
    for (int i = 0; i < 3; i++) assertThat(l.acquire("a", 3, 15)).isZero();
    assertThat(l.acquire("a", 3, 15)).isEqualTo(900);
    assertThat(l.acquire("b", 3, 15)).as("clé indépendante").isZero();
    h.millis += 15 * 60_000;
    assertThat(l.acquire("a", 3, 15)).isZero();
  }

  @Test
  void uneReussiteNeComptePas() {
    AttemptLimiter l = new AttemptLimiter(new Horloge());
    for (int i = 0; i < 10; i++) {
      assertThat(l.acquire("a", 2, 15)).isZero();
      l.release("a");
    }
    l.acquire("a", 2, 15);
    l.acquire("a", 2, 15);
    l.reset("a");
    assertThat(l.acquire("a", 2, 15)).isZero();
  }

  @Test
  void uneSourceIpv6EstSonReseau() {
    assertThat(AttemptLimiter.source("2001:db8:1:2::1")).isEqualTo(AttemptLimiter.source("2001:db8:1:2:ffff::9")).isNotEqualTo(AttemptLimiter.source("2001:db8:1:3::1"));
    assertThat(AttemptLimiter.source("203.0.113.7")).isEqualTo("203.0.113.7");
  }
}
