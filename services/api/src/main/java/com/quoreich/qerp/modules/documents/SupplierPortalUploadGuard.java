package com.quoreich.qerp.modules.documents;

import com.quoreich.qerp.platform.ApiRefusal;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.util.UriUtils;

/** Dépôt de facture : session et taille annoncée vérifiées avant de lire le fichier, que Spring recevrait sinon en entier d'un inconnu. */
@Component
class SupplierPortalUploadGuard extends OncePerRequestFilter {
  private static final long ENVELOPE = 65_536;

  private final SupplierPortalService portal;

  SupplierPortalUploadGuard(SupplierPortalService portal) {
    this.portal = portal;
  }

  /** Chemin décodé, comme le routage de Spring : une lettre encodée ne contourne pas la vérification. */
  @Override
  protected boolean shouldNotFilter(HttpServletRequest request) {
    return !"POST".equals(request.getMethod())
        || !UriUtils.decode(request.getRequestURI(), StandardCharsets.UTF_8).endsWith("/api/v1/supplier-portal/invoice");
  }

  @Override
  protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain) throws ServletException, IOException {
    long limit;
    try {
      limit = portal.maxFileBytes(request.getHeader("X-Portal-Session")) + ENVELOPE;
    } catch (RuntimeException e) {
      // Seul un vrai refus de session renvoie au code : une panne de la base laisse la session et la saisie du fournisseur.
      if (e instanceof ApiRefusal refusal && refusal.status() == 401) refuse(response, 401, "session_expired");
      else refuse(response, 503, "unavailable");
      return;
    }
    if (request.getContentLengthLong() > limit) refuse(response, 422, "file_too_large");
    else chain.doFilter(request, response);
  }

  private static void refuse(HttpServletResponse response, int status, String key) throws IOException {
    response.setStatus(status);
    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
    response.getWriter().write("{\"error\":\"" + key + "\"}");
  }
}
