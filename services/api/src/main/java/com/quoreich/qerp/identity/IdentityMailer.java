package com.quoreich.qerp.identity;

import com.quoreich.qerp.platform.SmtpMailer;
import jakarta.annotation.PreDestroy;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Courriels du compte : mot de passe oublié, confirmation d'adresse, avis de changement. Tout part en arrière-plan : la réponse
 * de l'API a la même forme et la même durée que l'adresse soit connue ou non. Aucune adresse n'est écrite dans les journaux.
 */
@Component
public class IdentityMailer {

  private static final Logger log = LoggerFactory.getLogger(IdentityMailer.class);

  private final SmtpMailer mailer;
  private final IdentitySettings settings;
  private final IdentityStore store;
  /** File bornée : un afflux de demandes n'occupe ni la mémoire ni les connexions à la base. */
  private final ThreadPoolExecutor worker = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(500),
      r -> Thread.ofPlatform().name("qerp-courriels-compte").daemon().unstarted(r));

  IdentityMailer(SmtpMailer mailer, IdentitySettings settings, IdentityStore store) {
    this.mailer = mailer;
    this.settings = settings;
    this.store = store;
  }

  /** La messagerie et l'adresse publique sont réglées : des liens peuvent être envoyés. */
  public boolean available() {
    return !settings.publicUrl().isEmpty() && mailer.configured();
  }

  public boolean recovery() {
    return settings.emailRecovery() && available();
  }

  public boolean confirmation() {
    return settings.emailConfirmation() && available();
  }

  /** {@code purpose} : « recovery » ou « signup ». Sans effet, et sans le dire, pour une adresse qui n'y a pas droit. */
  void sendLink(String email, String purpose, String ip) {
    later(() -> {
      String token = AuthController.randomToken();
      IdentityStore.Recipient to = store.createEmailLink(email, purpose, AuthController.sha256(token), settings.emailLinkMinutes(), ip);
      if (to == null) return;
      // Dans le fragment : il n'est envoyé à aucun serveur, et un antivirus de messagerie qui ouvre le lien ne le consomme pas.
      String link = settings.publicUrl() + "/email-link#type=" + purpose + "&token_hash=" + token;
      send(to.email(), english(to.language())
          ? "recovery".equals(purpose)
              ? new Text("Reset your QERP password", "Someone asked to reset the password of your QERP account.\n\nTo choose a new one, open this link within "
                  + settings.emailLinkMinutes() + " minutes" + ":\n" + link + "\n\nIf it was not you, ignore this email: your password does not change.")
              : new Text("Confirm your email address", "To finish creating your QERP account, confirm your address with this link within "
                  + settings.emailLinkMinutes() + " minutes" + ":\n" + link + "\n\nIf it was not you, ignore this email.")
          : "recovery".equals(purpose)
              ? new Text("Réinitialiser votre mot de passe QERP", "Une réinitialisation du mot de passe de votre compte QERP a été demandée.\n\n"
                  + "Pour en choisir un nouveau, ouvrez ce lien dans les " + settings.emailLinkMinutes() + " minutes" + " :\n" + link
                  + "\n\nSi la demande ne vient pas de vous, ignorez ce message : votre mot de passe ne change pas.")
              : new Text("Confirmez votre adresse", "Pour terminer la création de votre compte QERP, confirmez votre adresse avec ce lien dans les "
                  + settings.emailLinkMinutes() + " minutes" + " :\n" + link + "\n\nSi la demande ne vient pas de vous, ignorez ce message."));
    });
  }

  /** Inscription à une adresse déjà prise : l'écran ne le dit pas, le titulaire l'apprend ici. */
  void sendAlreadyRegistered(String email) {
    later(() -> {
      IdentityStore.Login account = store.lookup(email);
      if (account == null || account.disabled()) return;
      send(account.email(), english(store.language(account.userId()))
          ? new Text("You already have a QERP account", "Someone tried to create a QERP account with your address, but you already have one.\n\nSign in here: "
              + settings.publicUrl() + "/login\nIf you forgot your password, use “Forgot password?” on that page.\n\nIf it was not you, no action is needed.")
          : new Text("Vous avez déjà un compte QERP", "Une inscription à QERP a été tentée avec votre adresse, mais vous avez déjà un compte.\n\nConnectez-vous ici : "
              + settings.publicUrl() + "/login\nSi vous avez oublié votre mot de passe, utilisez « Mot de passe oublié ? » sur cette page.\n\nSi ce n'était pas vous, vous n'avez rien à faire."));
    });
  }

  void sendPasswordChanged(UUID userId, String email) {
    if (!settings.emailNotices() || !mailer.configured()) return;
    later(() -> send(email, english(store.language(userId))
        ? new Text("Your QERP password was changed", "The password of your QERP account has just been changed, and your other devices were signed out. Your passkeys, if any, still open your account.\n\n"
            + "If it was not you, contact your company administrator right away.")
        : new Text("Votre mot de passe QERP a été changé", "Le mot de passe de votre compte QERP vient d'être changé, et vos autres appareils ont été déconnectés. Vos clés d'accès, si vous en avez, ouvrent toujours votre compte.\n\n"
            + "Si ce n'était pas vous, prévenez tout de suite l'administrateur de votre société.")));
  }

  void sendPasskeyAdded(UUID userId, String name) {
    if (!settings.emailNotices() || !mailer.configured()) return;
    later(() -> send(String.valueOf(store.account(userId).get("email")), english(store.language(userId))
        ? new Text("A passkey was added to your QERP account", "The passkey “" + name + "” was just added to your QERP account. It opens your account without a password.\n\n"
            + "If it was not you, remove it from “Account security” in QERP, change your password and contact your company administrator right away.")
        : new Text("Une clé d'accès a été ajoutée à votre compte QERP", "La clé d'accès « " + name + " » vient d'être ajoutée à votre compte QERP. Elle ouvre votre compte sans mot de passe.\n\n"
            + "Si ce n'était pas vous, retirez-la dans « Sécurité du compte », changez votre mot de passe et prévenez tout de suite l'administrateur de votre société.")));
  }

  /** Son mot de passe marche toujours : sans ce message, le membre ne saurait pas qu'un compte d'entreprise ouvre le sien (V750). */
  void sendAssociated(UUID userId, String person) {
    if (!settings.emailNotices() || !mailer.configured()) return;
    later(() -> send(String.valueOf(store.account(userId).get("email")), english(store.language(userId))
        ? new Text("Your QERP account was linked to a company account", "An administrator linked your QERP account to the company account “" + person + "”. "
            + "You can now sign in with either one.\n\nIf this is not your company account, contact your company administrator right away.")
        : new Text("Votre compte QERP a été associé à un compte d'entreprise", "Un administrateur a associé votre compte QERP au compte d'entreprise « " + person + " ». "
            + "Vous pouvez maintenant vous connecter avec l'un ou l'autre.\n\nSi ce n'est pas votre compte d'entreprise, prévenez tout de suite l'administrateur de votre société.")));
  }

  private record Text(String subject, String body) {}

  private static boolean english(String language) {
    return "en".equals(language);
  }

  private void later(Runnable task) {
    try {
      worker.execute(() -> {
        try {
          task.run();
        } catch (RuntimeException e) {
          log.error("Courriel de compte non préparé : {}", e.getClass().getSimpleName());
        }
      });
    } catch (RejectedExecutionException e) {
      log.warn("Trop de courriels de compte en attente : demande abandonnée");
    }
  }

  private void send(String to, Text text) {
    try {
      mailer.send(new SmtpMailer.Mail(to, null, null, "QERP", text.subject(), text.body() + "\n", null, null));
    } catch (Exception e) {
      // Le message d'une erreur SMTP peut contenir l'adresse : seule sa nature est journalisée.
      log.error("Courriel de compte non envoyé : {}", e.getClass().getSimpleName());
    }
  }

  @PreDestroy
  void stop() {
    worker.shutdown();
  }
}
