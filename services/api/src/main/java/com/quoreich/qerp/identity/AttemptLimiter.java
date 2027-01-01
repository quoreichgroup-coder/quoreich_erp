package com.quoreich.qerp.identity;

import java.time.Clock;
import java.util.HashMap;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * Limite de tentatives par clé (adresse IP, compte vu d'une adresse…) sur une fenêtre fixe. En mémoire : l'API sur site
 * est une seule instance, et un redémarrage remet simplement les compteurs à zéro ; le verrou de compte, lui, est en
 * base (V114). La tentative est comptée AVANT la vérification du mot de passe, pour qu'une rafale simultanée ne passe pas.
 */
@Component
class AttemptLimiter {

  private static final int MAX_KEYS = 50_000;

  private record Window(int count, long endsAt) {}

  private final Map<String, Window> windows = new HashMap<>();
  private final Clock clock;

  AttemptLimiter() {
    this(Clock.systemUTC());
  }

  AttemptLimiter(Clock clock) {
    this.clock = clock;
  }

  /** Adresse du visiteur pour une limite. En IPv6, le réseau /64 : un seul abonné y dispose de milliards d'adresses. */
  static String source(String ip) {
    if (ip == null || ip.indexOf(':') < 0) return String.valueOf(ip);
    try {
      byte[] b = java.net.InetAddress.ofLiteral(ip).getAddress();
      return b.length == 16 ? java.util.HexFormat.of().formatHex(b, 0, 8) : ip;
    } catch (IllegalArgumentException e) {
      return ip;
    }
  }

  /** Compte une tentative. Renvoie 0 si elle est admise, sinon le nombre de secondes à attendre. */
  synchronized long acquire(String key, int max, int minutes) {
    long now = clock.millis();
    Window w = windows.get(key);
    if (w == null || w.endsAt() <= now) {
      if (windows.size() >= MAX_KEYS) windows.values().removeIf(x -> x.endsAt() <= now);
      // Mémoire bornée même sous une attaque à adresses multiples : on refuse les nouvelles clés plutôt que d'oublier les anciennes.
      if (w == null && windows.size() >= MAX_KEYS) return 60;
      windows.put(key, new Window(1, now + minutes * 60_000L));
      return 0;
    }
    if (w.count() >= max) return Math.max(1, (w.endsAt() - now + 999) / 1000);
    windows.put(key, new Window(w.count() + 1, w.endsAt()));
    return 0;
  }

  /** Comme {@link #acquire}, mais la fenêtre repart à chaque tentative admise : jamais plus de {@code max} sans une pause complète. */
  synchronized long acquireSliding(String key, int max, int minutes) {
    long wait = acquire(key, max, minutes);
    if (wait == 0) windows.computeIfPresent(key, (k, w) -> new Window(w.count(), clock.millis() + minutes * 60_000L));
    return wait;
  }

  /** Une tentative réussie ne compte pas. */
  synchronized void release(String key) {
    windows.computeIfPresent(key, (k, w) -> w.count() <= 1 ? null : new Window(w.count() - 1, w.endsAt()));
  }

  synchronized void reset(String key) {
    windows.remove(key);
  }
}
