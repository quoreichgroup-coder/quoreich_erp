package com.quoreich.qerp.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Base64;
import java.util.HexFormat;
import org.junit.jupiter.api.Test;

/** Lecture du numéro de compte Windows dans un ticket (V750), sur des octets construits selon MS-PAC et la RFC 4120. */
class TicketPacTest {

  private static byte[] pac(int userId) {
    ByteBuffer b = ByteBuffer.allocate(40 + 200).order(ByteOrder.LITTLE_ENDIAN);
    b.putInt(2).putInt(0);
    b.putInt(10).putInt(8).putLong(40);
    b.putInt(1).putInt(192).putLong(48);
    b.putInt(48 + 120, userId);
    return b.array();
  }

  private static byte[] der(int tag, byte[]... parts) {
    ByteArrayOutputStream content = new ByteArrayOutputStream();
    for (byte[] p : parts) content.writeBytes(p);
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    out.write(tag);
    if (content.size() < 128) out.write(content.size());
    else {
      out.write(0x82);
      out.write(content.size() >> 8);
      out.write(content.size());
    }
    out.writeBytes(content.toByteArray());
    return out.toByteArray();
  }

  private static byte[] entry(int type, byte[] data) {
    return der(0x30, der(0xA0, der(0x02, new byte[] {(byte) (type >> 8), (byte) type})), der(0xA1, der(0x04, data)));
  }

  @Test
  void litLeNumeroDuCompte() {
    byte[] list = der(0x30, entry(141, new byte[] {1}), entry(128, pac(1105)));
    assertThat(TicketPac.find(1, list)).hasSize(1).first().satisfies(p -> assertThat(TicketPac.userId(p)).isEqualTo(1105));
    assertThat(TicketPac.find(1, der(0x30, entry(128, pac(1)), entry(1, der(0x30, entry(128, pac(2))))))).as("PAC ajouté par le demandeur").hasSize(2);
    assertThat(TicketPac.find(141, list)).isEmpty();
    assertThat(TicketPac.lastOf(new byte[] {1, 1, 0, 0, 0, 0, 0, 5, 0x51, 4, 0, 0})).isEqualTo(1105);
  }

  @Test
  void refuseDesOctetsIncoherents() {
    assertThatThrownBy(() -> TicketPac.find(1, new byte[] {0x30, 5, 1})).isInstanceOf(RuntimeException.class);
    assertThatThrownBy(() -> TicketPac.userId(new byte[] {1, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0})).isInstanceOf(RuntimeException.class);
  }

  /** PAC d'un vrai contrôleur de domaine Samba 4.19 créé pour l'essai puis détruit, et clé AES 256 de son service. */
  private static final byte[] REEL = Base64.getDecoder().decode(
      "CAAAAAAAAAABAAAAAAIAAIgAAAAAAAAADQAAAAAAAACIAgAAAAAAAAoAAAAQAAAAiAIAAAAAAAAMAAAAeAAAAJgCAAAAAAAABgAAABAAAAAQAwAAAAAAAAcAAAAQAAAAIAMAAAAAAAAQAAAAEAAAAD"
          + "ADAAAAAAAAEwAAABAAAABAAwAAAAAAAAEQCADMzMzM8AEAAAAAAAAAAAIA9EJfOeSZ3QH/////////f/////////9/jIfbqeOZ3QGMR0XUrJrdAYwHNZ/kut0BBgAGAAQAAgAUABQACAACAAAAAAAM"
          + "AAIAAAAAABAAAgAAAAAAFAACAAAAAAAYAAIAAwAAAFAEAAABAgAAAwAAABwAAgAgAAAAAAAAAAAAAAAAAAAAAAAAAAYACAAgAAIADgAQACQAAgAoAAIAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAA"
          + "AAAAAAAAAAAAAAAAAAAAIAAAAsAAIAAAAAAAAAAAAAAAAAAwAAAAAAAAADAAAAYQB3AGEAAAAKAAAAAAAAAAoAAABBAHcAYQAgAEQAaQBhAGwAbABvAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
          + "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMAAAABAgAABwAAAFQEAAAHAAAAVQQAAAcAAAAEAAAAAAAAAAMAAABEAEMAMQAAAAgAAAAAAAAABwAAAEUAWABFAE0AUABMAEUAAAAEAAAAAQQAAAAAAAUVAA"
          + "AAvc9gwjN+3NWSCCd2AgAAADAAAgAHAAAANAACAAcAAAABAAAAAQEAAAAAABIBAAAABQAAAAEFAAAAAAAFFQAAAAAAAAAAAAAAAAAAAPEBAAAAAAAAACEROeSZ3QEGAGEAdwBhAB4AGAAWADgAAgAA"
          + "AAYAUAAcAFYAAAAAAGEAdwBhAEAAZQB4AGUAbQBwAGwAZQAuAGwAYQBuAAAARQBYAEUATQBQAEwARQAuAEwAQQBOAAAAYQB3AGEAAQUAAAAAAAUVAAAAvc9gwjN+3NWSCCd2UAQAAAAAAAAAABAAAA"
          + "CmvWng6oqEtJflvT8QAAAANmANpTjxQ6N+ZPA+EAAAAFpM4zVG/K74It2DJxAAAACeuI0k+UNgVaLcw2A=");
  private static final byte[] CLE = Base64.getDecoder().decode("SvEidulqN0KfwX3Msc/V7vvvWw8/v9wg1ghac40qvsc=");

  @Test
  void verifieLaSignatureDuControleurDeDomaine() {
    assertThat(TicketPac.userId(REEL)).isEqualTo(1104);
    assertThat(TicketPac.signed(REEL, CLE)).isTrue();
    byte[] modifie = REEL.clone();
    for (int i = 0; i < modifie.length - 1; i++) {
      // Numéro 1104 remplacé par 500, le compte Administrator.
      if ((modifie[i] & 0xFF) == 0x50 && modifie[i + 1] == 4) {
        modifie[i] = (byte) 0xF4;
        modifie[i + 1] = 1;
      }
    }
    assertThat(TicketPac.signed(modifie, CLE)).isFalse();
    assertThat(TicketPac.signed(REEL, new byte[32])).isFalse();
    assertThat(TicketPac.signed(pac(1105), CLE)).as("sans signature").isFalse();
  }

  @Test
  void etalementDeLaRfc3961() {
    assertThat(HexFormat.of().formatHex(TicketPac.nFold("012345".getBytes(), 8))).isEqualTo("be072631276b1955");
    assertThat(HexFormat.of().formatHex(TicketPac.nFold("kerberos".getBytes(), 16))).isEqualTo("6b65726265726f737b9b5b2b93132b93");
  }
}
