-- V512 : factures non traitées à la clôture (audit 68, lot D ; décision D7 du propriétaire, 27/12/2026).
-- La préparation de clôture signale les factures clients en brouillon et les factures fournisseurs en brouillon ou en
-- attente d'approbation. Niveau réglé par société et par module, comme la paie et les notes de frais : avertir par défaut.

ALTER TABLE public.ar_general_settings ADD COLUMN close_control text NOT NULL DEFAULT 'warning' CHECK (close_control IN ('off', 'info', 'warning', 'block'));
ALTER TABLE public.ap_general_settings ADD COLUMN close_control text NOT NULL DEFAULT 'warning' CHECK (close_control IN ('off', 'info', 'warning', 'block'));
SELECT qerp_module_internal.patch_function('public.ar_setting(uuid)', $o$_s.auto_lettering := true;$o$, $n$_s.auto_lettering := true; _s.close_control := 'warning';$n$);

CREATE FUNCTION public.invoice_close_issues(_period text) RETURNS TABLE(module text, control text, issues bigint, amount numeric, detail text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
/* company_module_guard : chaque côté est lu seulement si company_module_active ; module inactif = aucune ligne */
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _to date; _sees boolean := COALESCE(public.has_permission(auth.uid(), 'accounting.controls'), false);
BEGIN
  IF _tenant IS NULL THEN RETURN; END IF;
  IF _period IS NULL OR _period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Période invalide : % (format AAAA-MM)', _period USING ERRCODE = '22023';
  END IF;
  _to := (to_date(_period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date;
  IF public.company_module_active('AR') THEN
    RETURN QUERY SELECT 'AR'::text, COALESCE((SELECT s.close_control FROM public.ar_general_settings s WHERE s.tenant_id = _tenant), 'warning'), count(*), COALESCE(sum(i.total), 0),
        CASE WHEN count(*) > 0 THEN format('%s facture(s) client en brouillon jusqu''au %s', count(*), to_char(_to, 'DD/MM/YYYY'))
          || CASE WHEN _sees OR public.has_permission(auth.uid(), 'ar.invoice') THEN ' : ' || left(string_agg(i.invoice_number, ', ' ORDER BY i.invoice_date, i.invoice_number), 300) ELSE '' END END
      FROM public.ar_invoices i WHERE i.tenant_id = _tenant AND i.status = 'draft' AND i.invoice_date <= _to;
  END IF;
  IF public.company_module_active('AP') THEN
    -- Une date comptable choisie dans un mois suivant sort la facture du mois à clôturer.
    RETURN QUERY SELECT 'AP'::text, COALESCE((SELECT s.close_control FROM public.ap_general_settings s WHERE s.tenant_id = _tenant), 'warning'), count(*), COALESCE(sum(i.total), 0),
        CASE WHEN count(*) > 0 THEN format('%s facture(s) fournisseur non comptabilisée(s) jusqu''au %s, dont %s en attente d''approbation', count(*), to_char(_to, 'DD/MM/YYYY'),
            count(*) FILTER (WHERE i.approval_status = 'submitted'))
          || CASE WHEN _sees OR public.has_permission(auth.uid(), 'ap.invoice') THEN ' : ' || left(string_agg(i.invoice_number, ', ' ORDER BY i.invoice_date, i.invoice_number), 300) ELSE '' END END
      FROM public.ap_invoices i WHERE i.tenant_id = _tenant AND i.approval_status IN ('draft', 'pending', 'submitted') AND i.journal_entry_id IS NULL
       AND i.opening_batch_id IS NULL AND i.status <> 'cancelled' AND COALESCE(i.posting_date, i.invoice_date) <= _to;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public.invoice_close_issues(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invoice_close_issues(text) TO authenticated;

SELECT qerp_module_internal.patch_function('public.gl_close_checklist(text)',
$o$           ELSE 'Les notes de frais de la période sont comptabilisées et remboursées.' END;
  END IF;$o$,
$n$           ELSE 'Les notes de frais de la période sont comptabilisées et remboursées.' END;
  END IF;

  -- 11 et 12. Factures clients et fournisseurs non traitées (V512) : niveau réglé par la société, étape absente si « off ».
  RETURN QUERY SELECT CASE x.module WHEN 'AR' THEN 11 ELSE 12 END, x.module || '_INVOICES',
      CASE x.module WHEN 'AR' THEN 'Factures clients comptabilisées' ELSE 'Factures fournisseurs approuvées et comptabilisées' END,
      CASE WHEN x.issues = 0 THEN 'pass' WHEN x.control = 'block' THEN 'fail' WHEN x.control = 'info' THEN 'info' ELSE 'warning' END,
      x.issues > 0 AND x.control = 'block', x.issues,
      CASE WHEN x.issues > 0 THEN x.detail || CASE x.module WHEN 'AR' THEN '. Comptes clients → Transactions.' ELSE '. Comptes fournisseurs → Transactions.' END
           ELSE 'Aucune facture en attente jusqu''à la fin de la période.' END
    FROM public.invoice_close_issues(_period) x WHERE x.control <> 'off';$n$);
