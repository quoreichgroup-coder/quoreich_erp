package com.quoreich.qerp.config;

import com.quoreich.qerp.identity.IdentityConfig;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authorization.AuthenticatedAuthorizationManager;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.oauth2.server.resource.web.access.BearerTokenAccessDeniedHandler;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.security.web.access.intercept.RequestAuthorizationContext;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;

/**
 * Chaîne de sécurité de l'API.
 *
 * <h2>Réglage par défaut : tout est fermé</h2>
 * Seuls les points de santé sont ouverts. Tout le reste exige une
 * authentification, y compris les points Actuator de métriques : ils exposent la
 * topologie interne et le nom des dépendances, utiles à un attaquant et sans
 * intérêt pour un utilisateur.
 *
 * <h2>Absence de configuration Keycloak : le démarrage n'échoue pas</h2>
 * Le décodeur de jetons n'est déclaré que si {@code spring.security.oauth2.
 * resourceserver.jwt.*} est renseigné — c'est-à-dire dès qu'un émetteur Keycloak
 * est configuré. On le récupère donc par {@link ObjectProvider} plutôt que par
 * injection directe : sans lui, l'application démarre sur une chaîne qui refuse
 * tout, ce qui est le bon comportement pour un socle pas encore raccordé à
 * l'annuaire.
 */
@Configuration(proxyBeanMethods = false)
@EnableWebSecurity
public class SecurityConfig {

  @Bean
  SecurityFilterChain apiSecurityFilterChain(
      HttpSecurity http, ObjectProvider<JwtDecoder> jwtDecoders, Environment environment)
      throws Exception {

    // Le document OpenAPI et l'interface Swagger ne sont ouverts que sous le
    // profil `dev`. En production, ils resteraient une énumération complète de la
    // surface d'attaque, servie sans authentification.
    boolean posteDeDeveloppement = environment.matchesProfiles("dev");

    http
        // Aucun cookie d'authentification : le porteur est un en-tête Authorization
        // que le navigateur n'ajoute pas tout seul. Il n'y a donc pas de requête
        // forgée à travers le navigateur, et le jeton CSRF protégerait un vecteur
        // inexistant.
        // CORS avant l'authentification : une pré-requête OPTIONS ne porte pas de jeton.
        .cors(Customizer.withDefaults())
        .csrf(AbstractHttpConfigurer::disable)
        .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
        // L'API ne rend que des données : rien à afficher, à inclure ni à garder en cache (les autres en-têtes, dont HSTS en
        // HTTPS, sont ceux que Spring Security pose par défaut).
        .headers(headers -> {
          headers.referrerPolicy(policy -> policy.policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.NO_REFERRER));
          if (!posteDeDeveloppement) headers.contentSecurityPolicy(csp -> csp.policyDirectives("default-src 'none'; frame-ancestors 'none'"));
        })
        .httpBasic(AbstractHttpConfigurer::disable)
        .formLogin(AbstractHttpConfigurer::disable)
        .logout(AbstractHttpConfigurer::disable)
        .authorizeHttpRequests(
            auth -> {
              auth.requestMatchers(
                      "/health", "/actuator/health", "/actuator/health/**", "/actuator/info")
                  .permitAll();
              // Connexion sur site (identité locale) : ouvertes, protégées par la limite de tentatives et le verrou de compte.
              auth.requestMatchers(HttpMethod.POST, "/auth/v1/token", "/auth/v1/signup", "/auth/v1/recover", "/auth/v1/verify", "/auth/v1/resend", "/auth/v1/session-login",
                  "/auth/v1/sso/start", "/auth/v1/sso/finish", "/auth/v1/sso/acs/*", "/auth/v1/passkeys/start", "/auth/v1/passkeys/finish").permitAll();
              auth.requestMatchers(HttpMethod.GET, "/auth/v1/settings").permitAll();
              auth.requestMatchers(HttpMethod.GET, "/auth/v1/user").authenticated();
              auth.requestMatchers(HttpMethod.PUT, "/auth/v1/user").authenticated();
              auth.requestMatchers(HttpMethod.POST, "/auth/v1/logout").authenticated();
              // Second facteur (V701) : utilisable avec un mot de passe provisoire, dont le remplacement peut l'exiger.
              auth.requestMatchers("/auth/v1/factors", "/auth/v1/factors/**", "/api/v1/identity/mfa/**").authenticated();
              // Temps réel (V118) : la poignée de main WebSocket ne porte pas de jeton ; il arrive dans le premier
              // message et y est vérifié (RealtimeSocketHandler), faute de quoi la connexion est fermée.
              auth.requestMatchers(HttpMethod.GET, "/api/v1/realtime").permitAll();
              // Suivi par un prestataire (V134) : adresse propre à la société, le jeton aléatoire est vérifié par la base.
              auth.requestMatchers(HttpMethod.POST, "/api/v1/tracking-webhook/*").permitAll();
              // Portail fournisseur (V660) : lien personnel, code à usage unique puis session, tous vérifiés par la base.
              auth.requestMatchers(HttpMethod.POST, "/api/v1/supplier-portal/*").permitAll();
              if (posteDeDeveloppement) {
                auth.requestMatchers("/v3/api-docs", "/v3/api-docs/**", "/swagger-ui/**", "/swagger-ui.html")
                    .permitAll();
              }
              // Mot de passe provisoire (V700) : la session ne sert qu'à le remplacer (routes ci-dessus).
              auth.anyRequest().access((who, context) -> new AuthorizationDecision(
                  AUTHENTICATED.authorize(who, context).isGranted() && !passwordChangeRequired(who.get())));
            })
        // 401 et non 302 : un client d'API n'a pas de formulaire de connexion où
        // atterrir.
        .exceptionHandling(
            handling ->
                handling.authenticationEntryPoint(new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED))
                    .accessDeniedHandler(SecurityConfig::denied));

    JwtDecoder decoder = jwtDecoders.getIfAvailable();
    if (decoder != null) {
      http.oauth2ResourceServer(oauth2 -> oauth2.jwt(Customizer.withDefaults()));
    }

    return http.build();
  }

  private static final AuthenticatedAuthorizationManager<RequestAuthorizationContext> AUTHENTICATED = AuthenticatedAuthorizationManager.authenticated();
  private static final AccessDeniedHandler DEFAULT_DENIED = new BearerTokenAccessDeniedHandler();

  private static boolean passwordChangeRequired(Authentication who) {
    return who instanceof JwtAuthenticationToken t && Boolean.TRUE.equals(t.getToken().getClaims().get(IdentityConfig.PASSWORD_CHANGE));
  }

  private static void denied(HttpServletRequest request, HttpServletResponse response, AccessDeniedException e) throws IOException, ServletException {
    if (!(request.getUserPrincipal() instanceof Authentication who) || !passwordChangeRequired(who)) {
      DEFAULT_DENIED.handle(request, response, e);
      return;
    }
    response.setStatus(HttpStatus.FORBIDDEN.value());
    response.setContentType("application/json;charset=UTF-8");
    response.getWriter().write("{\"code\":\"password_change_required\",\"error\":\"Remplacez votre mot de passe provisoire pour continuer\"}");
  }
}
