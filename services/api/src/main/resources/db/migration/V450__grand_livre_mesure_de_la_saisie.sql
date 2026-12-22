-- V450 : grand livre, mesure de base de la saisie (WP31, décision du propriétaire du 22/12/2026).
--
-- Automation First (D-GL-SF-001 §6) fixe des cibles candidates (95 % de génération automatique…) à valider « après
-- baseline ». Cette fonction donne la baseline : pour chaque mois et chaque journal, le nombre d'écritures par origine.
--   generated : produite par un module (facture, règlement, stock, paie, amortissement…) ;
--   recurring : écriture d'abonnement ou son extourne automatique (gl_recurring_runs) ;
--   imported  : écriture créée par l'import d'un fichier (gl_entry_import_rows) ;
--   manual    : saisie à la main ;
--   reversal  : contre-passation demandée par un utilisateur ;
--   opening   : reprise des soldes d'ouverture.
-- Exclus : brouillons, écritures en attente, pièces annulées ou fondues dans une écriture regroupée (V183 : elles passent
-- à cancelled, l'écriture regroupée est comptée), clôture de résultat (year_end_result).
-- SECURITY DEFINER pour classer les écritures importées sans le droit d'import : la société est celle de l'appelant,
-- aucune autre n'est lisible.

CREATE FUNCTION public.gl_automation_baseline(_from date, _to date)
RETURNS TABLE (month text, journal_code text, origin text, entries bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('GL');
  IF _tenant IS NULL THEN
    RAISE EXCEPTION 'Société introuvable pour l''utilisateur' USING ERRCODE = '42501';
  END IF;
  IF _from IS NULL OR _to IS NULL OR _to < _from OR _to - _from > 3660 THEN
    RAISE EXCEPTION 'Période invalide : début, fin et au plus dix ans' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT to_char(e.entry_date, 'YYYY-MM'), e.journal_code,
         CASE
           WHEN EXISTS (SELECT 1 FROM public.gl_recurring_runs r
                         WHERE r.tenant_id = _tenant AND (r.entry_id = e.id OR r.reversal_entry_id = e.id)) THEN 'recurring'
           WHEN EXISTS (SELECT 1 FROM public.gl_entry_import_rows ir WHERE ir.tenant_id = _tenant AND ir.entry_id = e.id) THEN 'imported'
           WHEN e.source = 'manual' THEN 'manual'
           WHEN e.source = 'reversal' THEN 'reversal'
           WHEN e.source = 'opening_balance' THEN 'opening'
           ELSE 'generated'
         END,
         count(*)
    FROM public.journal_entries e
   WHERE e.tenant_id = _tenant
     AND e.status IN ('posted', 'reversed')
     AND e.source <> 'year_end_result'
     AND e.entry_date BETWEEN _from AND _to
   GROUP BY 1, 2, 3
   ORDER BY 1, 2, 3;
END $$;
REVOKE ALL ON FUNCTION public.gl_automation_baseline(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_automation_baseline(date, date) TO authenticated;
