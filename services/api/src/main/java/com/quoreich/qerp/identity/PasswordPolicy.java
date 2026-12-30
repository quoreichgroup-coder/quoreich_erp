package com.quoreich.qerp.identity;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Règle des nouveaux mots de passe (V700) : une longueur minimale et un refus des mots de passe devinables, sans
 * exiger majuscules ni symboles (NIST SP 800-63B-4). La même règle est appliquée à l'écran par
 * {@code src/lib/password-policy.ts} : mots courants dans {@code password-policy.json}, cas de référence communs dans
 * {@code password-policy-cases.json}, rejoués par les tests des deux côtés.
 */
final class PasswordPolicy {

  private static final List<String> COMMON = new ArrayList<>();
  /** bcrypt ne lit que 72 octets : au-delà, la fin du mot de passe serait ignorée. */
  private static final int MAX_BYTES;

  static {
    try (InputStream in = new ClassPathResource("password-policy.json").getInputStream()) {
      JsonNode rules = new ObjectMapper().readTree(in);
      MAX_BYTES = rules.get("maxBytes").asInt();
      for (JsonNode w : rules.get("commonWords")) COMMON.add(w.asString());
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  private PasswordPolicy() {}

  /** Motif du refus ({@code too_short}, {@code too_long}, {@code contains_email}, {@code too_common}), ou null. */
  static String refusal(String password, String email, int minLength) {
    if (password.codePointCount(0, password.length()) < minLength) return "too_short";
    if (password.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) return "too_long";
    String lower = password.toLowerCase(Locale.ROOT);
    String local = email == null ? "" : email.trim().toLowerCase(Locale.ROOT).split("@", 2)[0];
    if (local.length() >= 4 && lower.contains(local)) return "contains_email";
    if (repeats(lower) || sequence(lower)) return "too_common";
    // Chiffres seuls (dates, numéros de téléphone), ou uniquement des mots courants habillés de chiffres et symboles.
    String base = Normalizer.normalize(lower, Normalizer.Form.NFD).replaceAll("\\p{M}", "");
    if (base.codePoints().noneMatch(Character::isLetter)) return "too_common";
    if (!base.matches("[\\x00-\\x7f]*")) return null;
    // Les chiffres et symboles de fin sont une année ou un numéro ; ailleurs ils déguisent des lettres (« p@ssw0rd »).
    String stem = base.replaceAll("[^a-z]+$", "").replace('@', 'a').replace('0', 'o').replace('1', 'i').replace('3', 'e')
        .replace('$', 's').replace('5', 's').replaceAll("[^a-z]", "");
    return onlyCommonWords(base.replaceAll("[^a-z]", "")) || onlyCommonWords(stem) ? "too_common" : null;
  }

  private static boolean repeats(String s) {
    for (int unit = 1; unit <= 4; unit++) {
      String u = s.substring(0, unit);
      if (u.repeat(s.length() / unit + 1).startsWith(s)) return true;
    }
    return false;
  }

  /** Suite de caractères voisins (« abcdef… », « 987654… »). */
  private static boolean sequence(String s) {
    int up = 0;
    int down = 0;
    for (int i = 1; i < s.length(); i++) {
      int d = s.charAt(i) - s.charAt(i - 1);
      if (d == 1) up++;
      if (d == -1) down++;
    }
    return Math.max(up, down) >= s.length() - 2;
  }

  /** Vrai si le texte (non vide) se découpe entièrement en mots courants. */
  private static boolean onlyCommonWords(String s) {
    if (s.isEmpty()) return false;
    boolean[] ok = new boolean[s.length() + 1];
    ok[0] = true;
    for (int i = 0; i < s.length(); i++) {
      if (!ok[i]) continue;
      for (String w : COMMON) if (s.startsWith(w, i)) ok[i + w.length()] = true;
    }
    return ok[s.length()];
  }
}
