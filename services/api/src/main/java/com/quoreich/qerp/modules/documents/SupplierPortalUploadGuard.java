package com.quoreich.qerp.modules.documents;

import com.quoreich.qerp.platform.ApiRefusal;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.dao.DataAccessException;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** Dépôt de facture : session et taille annoncée vérifiées avant de lire le fichier, que Spring recevrait sinon en entier d'un inconnu. */
@Component
class SupplierPortalUploadGuard extends OncePerRequestFilter {
  private static final long ENVELOPE = 65_536;

  private final SupplierPortalService portal;

  SupplierPortalUploadGuard(SupplierPortalService portal) {
    this.portal = portal;
  }

  @Override
  protected boolean shouldNotFilter(HttpServletRequest request) {
    return !"POST".equals(request.getMethod()) || !request.getRequestURI().endsWith("/api/v1/supplier-portal/invoice");
  }

  @Override
  protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain) throws ServletException, IOException {
    try {
      if (request.getContentLengthLong() > portal.maxFileBytes(request.getHeader("X-Portal-Session")) + ENVELOPE) {
        refuse(response, 422, "file_too_large");
        return;
      }
    } catch (ApiRefusal | DataAccessException e) {
      refuse(response, 401, "session_expired");
      return;
    }
    chain.doFilter(request, response);
  }

  private static void refuse(HttpServletResponse response, int status, String key) throws IOException {
    response.setStatus(status);
    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
    response.getWriter().write("{\"error\":\"" + key + "\"}");
  }
}
