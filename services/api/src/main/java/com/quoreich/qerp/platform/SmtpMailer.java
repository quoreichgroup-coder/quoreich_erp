package com.quoreich.qerp.platform;

import jakarta.mail.AuthenticationFailedException;
import jakarta.mail.MessagingException;
import jakarta.mail.SendFailedException;
import jakarta.mail.internet.AddressException;
import jakarta.mail.internet.InternetAddress;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Component;

/** Serveur de courriel de l'installation (QERP_SMTP_*) : relances clients et bons de commande partent par lui. */
@Component
public class SmtpMailer {
  /** {@code pdf} absent : message seul. {@code fromName} : nom montré à côté de l'adresse d'expédition commune. */
  public record Mail(String to, String copy, String replyTo, String fromName, String subject, String text, String fileName, byte[] pdf) {
    public Mail(String to, String subject, String text) { this(to, null, null, null, subject, text, null, null); }
  }

  private final String host;
  private final int port;
  private final String username;
  private final String password;
  private final String from;
  private final boolean startTls;

  SmtpMailer(@Value("${qerp.smtp.host:}") String host, @Value("${qerp.smtp.port:587}") int port,
      @Value("${qerp.smtp.username:}") String username, @Value("${qerp.smtp.password:}") String password,
      @Value("${qerp.smtp.from:}") String from, @Value("${qerp.smtp.starttls:true}") boolean startTls) {
    this.host = host;
    this.port = port;
    this.username = username;
    this.password = password;
    this.from = from;
    this.startTls = startTls;
  }

  public boolean configured() {
    if (host.isBlank() || port <= 0 || port > 65535 || from.isBlank() || username.isBlank() != password.isBlank()) return false;
    try {
      address(from);
      return true;
    } catch (AddressException e) {
      return false;
    }
  }

  public boolean probe() {
    try {
      sender().testConnection();
      return true;
    } catch (Exception e) {
      return false;
    }
  }

  public void send(Mail mail) throws Exception {
    JavaMailSenderImpl sender = sender();
    var message = sender.createMimeMessage();
    var helper = new MimeMessageHelper(message, mail.pdf() != null, "UTF-8");
    if (mail.fromName() == null) helper.setFrom(from);
    else helper.setFrom(from, mail.fromName());
    helper.setTo(address(mail.to()));
    if (mail.copy() != null) helper.setCc(address(mail.copy()));
    if (mail.replyTo() != null) helper.setReplyTo(address(mail.replyTo()));
    helper.setSubject(mail.subject());
    helper.setText(mail.text(), false);
    if (mail.pdf() != null) {
      helper.addAttachment(mail.fileName(), new ByteArrayResource(mail.pdf()), "application/pdf");
      // Base64 imposé : en texte brut, les fins de ligne du PDF seraient réécrites et son empreinte changerait.
      var parts = helper.getRootMimeMultipart();
      parts.getBodyPart(parts.getCount() - 1).setHeader("Content-Transfer-Encoding", "base64");
    }
    sender.send(message);
  }

  /** Vrai seulement si le message n'a certainement pas été accepté : adresse, connexion, identifiants ou destinataire refusés. */
  public static boolean certainlyNotSent(Throwable error) {
    if (error instanceof AddressException || error instanceof MailAuthenticationException) return true;
    if (error instanceof org.springframework.mail.MailSendException failure) {
      for (Exception cause : failure.getMessageExceptions()) if (certainlyNotSent(cause)) return true;
    }
    for (Throwable e = error; e != null; e = e.getCause()) {
      if (e instanceof AuthenticationFailedException || e instanceof java.net.ConnectException || e instanceof java.net.UnknownHostException) return true;
      // Réponse chiffrée du serveur (« 552 message trop volumineux ») : refus certain. Coupure sans réponse : incertain.
      if (e instanceof SendFailedException refused && refused.getMessage() != null && refused.getMessage().matches("(?s)[45]\\d\\d[ -].*")) return true;
      if (e instanceof SendFailedException refused && isEmpty(refused.getValidSentAddresses()) && !isEmpty(refused.getInvalidAddresses())) return true;
      if (e instanceof MessagingException m && m.getNextException() != null && m.getNextException() != e && certainlyNotSent(m.getNextException())) return true;
    }
    return false;
  }

  private static boolean isEmpty(Object[] values) { return values == null || values.length == 0; }

  private static InternetAddress address(String value) throws AddressException {
    var address = new InternetAddress(value, true);
    address.validate();
    return address;
  }

  private JavaMailSenderImpl sender() {
    JavaMailSenderImpl sender = new JavaMailSenderImpl();
    sender.setHost(host);
    sender.setPort(port);
    sender.setUsername(username);
    sender.setPassword(password);
    sender.setDefaultEncoding("UTF-8");
    var properties = sender.getJavaMailProperties();
    properties.put("mail.smtp.auth", Boolean.toString(!username.isBlank()));
    // 465 : chiffré dès la connexion ; ailleurs, STARTTLS.
    properties.put("mail.smtp.ssl.enable", Boolean.toString(port == 465));
    properties.put("mail.smtp.starttls.enable", Boolean.toString(startTls && port != 465));
    properties.put("mail.smtp.starttls.required", Boolean.toString(startTls && port != 465));
    properties.put("mail.smtp.connectiontimeout", "5000");
    properties.put("mail.smtp.timeout", "10000");
    properties.put("mail.smtp.writetimeout", "30000");
    return sender;
  }
}
