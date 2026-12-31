package com.quoreich.qerp.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class TotpTest {

  /** Secret des vecteurs de la RFC 6238, annexe B. */
  private static final byte[] RFC = "12345678901234567890".getBytes(StandardCharsets.US_ASCII);

  @Test
  @DisplayName("vecteurs de la RFC 6238 (six derniers chiffres) et de la RFC 4648")
  void vecteurs() {
    assertThat(Totp.code(RFC, 59 / 30)).isEqualTo("287082");
    assertThat(Totp.code(RFC, 1111111109L / 30)).isEqualTo("081804");
    assertThat(Totp.code(RFC, 2000000000L / 30)).isEqualTo("279037");
    assertThat(Totp.code(RFC, 20000000000L / 30)).isEqualTo("353130");
    assertThat(Totp.base32(RFC)).isEqualTo("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    assertThat(Totp.base32("foob".getBytes(StandardCharsets.US_ASCII))).isEqualTo("MZXW6YQ");
  }

  @Test
  @DisplayName("un intervalle de tolérance, pas deux ; toute autre saisie est refusée")
  void fenetre() {
    long t = 1_900_000_015L;
    long step = t / 30;
    for (long s = step - 1; s <= step + 1; s++) assertThat(Totp.matchingStep(RFC, Totp.code(RFC, s), t)).isEqualTo(s);
    assertThat(Totp.matchingStep(RFC, Totp.code(RFC, step - 2), t)).isEqualTo(-1);
    assertThat(Totp.matchingStep(RFC, Totp.code(RFC, step + 2), t)).isEqualTo(-1);
    for (String s : new String[] {null, "", "12345", "1234567", "abcdef", "١٢٣٤٥٦"}) assertThat(Totp.matchingStep(RFC, s, t)).isEqualTo(-1);
  }

  @Test
  @DisplayName("secret chiffré : illisible avec une autre clé ou recopié sur un autre facteur ; clé conservée")
  void chiffrement(@TempDir Path dossier) {
    byte[] cle = Totp.loadOrCreateKey(dossier.resolve("a/mfa.key").toString());
    assertThat(Totp.loadOrCreateKey(dossier.resolve("a/mfa.key").toString())).isEqualTo(cle);
    UUID facteur = UUID.randomUUID();
    String scelle = Totp.encrypt(cle, facteur, RFC);
    assertThat(Totp.decrypt(cle, facteur, scelle)).isEqualTo(RFC);
    assertThat(Totp.encrypt(cle, facteur, RFC)).as("jamais deux fois le même chiffré").isNotEqualTo(scelle);
    assertThatThrownBy(() -> Totp.decrypt(cle, UUID.randomUUID(), scelle)).isInstanceOf(IllegalStateException.class);
    assertThatThrownBy(() -> Totp.decrypt(Totp.loadOrCreateKey(dossier.resolve("b.key").toString()), facteur, scelle)).isInstanceOf(IllegalStateException.class);
  }
}
