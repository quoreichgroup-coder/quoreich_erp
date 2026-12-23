-- V454 : grand livre et immobilisations (audit 59), lectures et contrôles.
--
-- IM-1 : aucune concordance entre le registre des immobilisations et le grand livre. Deux lignes s'ajoutent à la
--   concordance des livres : valeur brute (registre / comptes 2x des catégories) et amortissements cumulés
--   (registre / comptes 28x), comparées compte par compte, à la date demandée. Le registre est reconstitué à cette
--   date : une fiche compte à partir de son acquisition (ou de sa reprise) et jusqu'à sa cession ; son cumul est la
--   reprise plus les dotations dont l'écriture est datée au plus de la date. Comme SAP ABST2 et le rapport de
--   rapprochement de Sage 300.
-- IM-2 : une période se clôturait sans dotation. Le cockpit de clôture gagne l'étape « Dotations aux amortissements » ;
--   son niveau est un réglage de la société (asset_settings.depreciation_close_control : off, info, warning, block ;
--   avertissement par défaut). En « block », la clôture de la période Immobilisations est refusée.
-- IM-3 : la contre-passation du dernier calcul ignorait la clôture de la période Immobilisations.
-- IM-4 : l'écriture de reclassement d'une acquisition et l'annulation d'une cession (V455) sont reconnues comme
--   écritures de pièce (V425) : elles ne se contre-passent pas depuis le grand livre.
-- Le registre n'est pas lisible directement par les utilisateurs (V206) : la concordance passe par une lecture
-- SECURITY DEFINER limitée à la société de l'appelant, qui ne rend que des totaux par compte général.

-- ─── 1. Réglages ───
ALTER TABLE public.asset_settings
  ADD COLUMN depreciation_close_control text NOT NULL DEFAULT 'warning'
    CONSTRAINT asset_settings_depreciation_close_control_check CHECK (depreciation_close_control IN ('off', 'info', 'warning', 'block')),
  ADD COLUMN reserve_gl_accounts boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.asset_settings.depreciation_close_control IS
  'Mois sans dotation à la clôture : off = non contrôlé, info = signalé, warning = avertissement, block = clôture refusée.';
COMMENT ON COLUMN public.asset_settings.reserve_gl_accounts IS
  'Comptes d''immobilisations et d''amortissements des catégories réservés au module : écriture manuelle refusée.';

CREATE OR REPLACE FUNCTION public.asset_setting(_tenant uuid)
 RETURNS asset_settings
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT s FROM public.asset_settings s WHERE s.tenant_id = _tenant),
                  ROW(_tenant, 1.5, 2, 2.5, true, now(), 'warning', false)::public.asset_settings)
$function$;

-- ─── 2. Registre à une date, par compte général ───
CREATE FUNCTION public.asset_register_accounts(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(kind text, account_id uuid, code text, amount numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
/* company_module_guard : lecture filtrée par company_module_active('FixedAssets') ci-dessous ; module inactif = aucune ligne */
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id WHERE public.company_module_active('FixedAssets')),
  reg AS (
    SELECT a.category_id, a.acquisition_cost AS gross,
           a.opening_accumulated + COALESCE((
             SELECT SUM(e.amount) FROM public.depreciation_entries e LEFT JOIN public.journal_entries j ON j.id = e.journal_entry_id
              WHERE e.asset_id = a.id
                AND COALESCE(j.entry_date, (e.period_date + interval '1 month - 1 day')::date) <= _as_of), 0) AS accumulated
      FROM public.assets a, t
     WHERE a.tenant_id = t.id
       AND COALESCE(a.opening_date, a.acquisition_date) <= _as_of
       AND NOT (a.status = 'disposed' AND a.disposal_date <= _as_of)
  )
  SELECT 'gross'::text, c.gl_asset_account_id, g.code, COALESCE(SUM(r.gross), 0)
    FROM public.asset_categories c JOIN public.gl_accounts g ON g.id = c.gl_asset_account_id
    LEFT JOIN reg r ON r.category_id = c.id, t
   WHERE c.tenant_id = t.id GROUP BY c.gl_asset_account_id, g.code
  UNION ALL
  SELECT 'depreciation'::text, c.gl_depreciation_account_id, g.code, COALESCE(SUM(r.accumulated), 0)
    FROM public.asset_categories c JOIN public.gl_accounts g ON g.id = c.gl_depreciation_account_id
    LEFT JOIN reg r ON r.category_id = c.id, t
   WHERE c.tenant_id = t.id GROUP BY c.gl_depreciation_account_id, g.code
$function$;
REVOKE ALL ON FUNCTION public.asset_register_accounts(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_register_accounts(date) TO authenticated;

-- ─── 3. Concordance des livres : lignes Immobilisations ───
CREATE OR REPLACE FUNCTION public.gl_subledger_reconciliation(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(area text, label text, subledger numeric, ledger numeric, difference numeric, status text, detail text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $$
  SELECT * FROM public.gl_subledger_reconciliation_ledgers(_as_of)
  UNION ALL
  SELECT 'SALES', 'Ventes : livraisons non facturées (produits à rattacher à la période)',
         v.amount, 0::numeric, v.amount,
         CASE WHEN v.amount = 0 THEN 'pass' ELSE m.mode END,
         CASE WHEN v.amount = 0 THEN 'Toutes les livraisons validées à cette date sont facturées.'
              ELSE format('%s livraison(s) validée(s) sans facture émise à cette date : le coût est sorti du stock, le produit n''est pas au grand livre. Détail dans Ventes → Contrôle.', v.n) END
    FROM (SELECT COALESCE(SUM(x.amount), 0) AS amount, count(*) AS n FROM public.sales_delivered_not_invoiced(_as_of) x) v,
         (SELECT COALESCE((SELECT st.uninvoiced_delivery_control FROM public.sales_settings st
                            WHERE st.tenant_id = public.get_user_tenant_id(auth.uid())), 'info') AS mode) m,
         public.gl_control_setting() s
   WHERE m.mode <> 'off' AND NOT ('RECON_SALES' = ANY (s.disabled_checks))
  UNION ALL
  SELECT f.area, f.label, round(f.subledger, 2), round(f.ledger, 2), round(f.subledger - f.ledger, 2),
         CASE WHEN f.gaps = 0 THEN 'pass' WHEN f.gaps_after_pending = 0 THEN 'pending' ELSE 'warning' END,
         CASE WHEN f.gaps = 0 THEN 'Registre et comptes des catégories concordent, compte par compte.'
              ELSE 'Écart sur ' || f.accounts || '. Causes possibles : fiche créée ou reprise sans écriture de reprise au grand livre, '
                   || 'facture passée au compte d''immobilisation et non encore immobilisée, écriture manuelle sur le compte.' END
           || CASE WHEN f.pending <> 0 THEN format(' Dont %s en attente de transfert au grand livre.', round(f.pending, 2)) ELSE '' END
    FROM (
      SELECT CASE x.kind WHEN 'gross' THEN 'FA_GROSS' ELSE 'FA_DEPR' END AS area,
             CASE x.kind WHEN 'gross' THEN 'Immobilisations : valeur brute du registre / comptes d''immobilisations des catégories'
                         ELSE 'Immobilisations : amortissements cumulés du registre / comptes d''amortissements des catégories' END AS label,
             SUM(x.amount) AS subledger, SUM(x.ledger) AS ledger, SUM(x.pending) AS pending,
             count(*) FILTER (WHERE abs(round(x.amount - x.ledger, 2)) > x.tolerance) AS gaps,
             count(*) FILTER (WHERE abs(round(x.amount - x.ledger - x.pending, 2)) > x.tolerance) AS gaps_after_pending,
             string_agg(format('%s (registre %s, grand livre %s)', x.code, round(x.amount, 2), round(x.ledger, 2)), ' ; ' ORDER BY x.code)
               FILTER (WHERE abs(round(x.amount - x.ledger, 2)) > x.tolerance) AS accounts
        FROM (
          SELECT r.kind, r.code, r.amount, s.subledger_tolerance AS tolerance,
                 CASE r.kind WHEN 'gross' THEN 1 ELSE -1 END * COALESCE((
                   SELECT SUM(l.debit - l.credit) FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id
                    WHERE l.account_id = r.account_id AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of), 0) AS ledger,
                 CASE r.kind WHEN 'gross' THEN 1 ELSE -1 END * COALESCE((
                   SELECT SUM(l.debit - l.credit) FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id
                    WHERE l.account_id = r.account_id AND je.status = 'pending' AND je.entry_date <= _as_of), 0) AS pending
            FROM public.asset_register_accounts(_as_of) r, public.gl_control_setting() s
           WHERE NOT (('RECON_' || CASE r.kind WHEN 'gross' THEN 'FA_GROSS' ELSE 'FA_DEPR' END) = ANY (s.disabled_checks))
        ) x
       GROUP BY x.kind
    ) f
$$;

-- ─── 4. Mois sans dotation ───
CREATE FUNCTION qerp_module_internal.asset_depreciation_gaps(_tenant uuid, _period text)
 RETURNS TABLE(asset_id uuid, asset_code text, name text, category text, in_service_date date, remaining numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT a.id, a.asset_code, a.name, c.name, a.in_service_date, d.remaining
    FROM public.assets a LEFT JOIN public.asset_categories c ON c.id = a.category_id
    CROSS JOIN LATERAL (SELECT to_date(_period || '-01', 'YYYY-MM-DD') AS d_from) p
    CROSS JOIN LATERAL (SELECT a.acquisition_cost - a.salvage_value - a.opening_accumulated - COALESCE((
        SELECT SUM(e.amount) FROM public.depreciation_entries e WHERE e.asset_id = a.id AND e.period_date < p.d_from), 0) AS remaining) d
   WHERE a.tenant_id = _tenant
     AND a.in_service_date <= (p.d_from + interval '1 month - 1 day')::date
     AND NOT (a.status = 'disposed' AND a.disposal_date <= (p.d_from + interval '1 month - 1 day')::date)
     AND (a.opening_date IS NULL OR a.opening_date < p.d_from)
     AND d.remaining > 0
     AND NOT EXISTS (SELECT 1 FROM public.depreciation_entries e WHERE e.asset_id = a.id AND e.period_date = p.d_from)
   ORDER BY a.asset_code
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.asset_depreciation_gaps(uuid, text) FROM PUBLIC;

CREATE FUNCTION public.asset_depreciation_gaps(_period text)
 RETURNS TABLE(asset_id uuid, asset_code text, name text, category text, in_service_date date, control text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
/* company_module_guard : lecture filtrée par company_module_active('FixedAssets') ci-dessous ; module inactif = aucune ligne */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT public.company_module_active('FixedAssets') THEN RETURN; END IF;
  IF _period IS NULL OR _period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Période invalide : % (format AAAA-MM)', _period USING ERRCODE = '22023';
  END IF;
  RETURN QUERY SELECT g.asset_id, g.asset_code, g.name, g.category, g.in_service_date,
                      (public.asset_setting(_tenant)).depreciation_close_control
                 FROM qerp_module_internal.asset_depreciation_gaps(_tenant, _period) g;
END $function$;
REVOKE ALL ON FUNCTION public.asset_depreciation_gaps(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_depreciation_gaps(text) TO authenticated;

-- Niveau du contrôle pour la société de l'appelant (le cockpit de clôture ne lit pas asset_setting, réservée, V101).
CREATE FUNCTION public.asset_depreciation_close_control()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
/* company_module_guard : rend NULL quand le module Immobilisations est inactif */
  SELECT CASE WHEN public.company_module_active('FixedAssets')
              THEN (public.asset_setting(public.get_user_tenant_id(auth.uid()))).depreciation_close_control END
$function$;
REVOKE ALL ON FUNCTION public.asset_depreciation_close_control() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_depreciation_close_control() TO authenticated;

-- En « block », la période Immobilisations ne se clôture pas tant qu'une fiche amortissable n'a pas sa dotation.
CREATE FUNCTION public.guard_asset_period_close() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _n bigint; _codes text;
BEGIN
  IF NEW.module <> 'ASSETS' OR NEW.status <> 'closed' OR NEW.period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'closed' THEN RETURN NEW; END IF;
  IF (public.asset_setting(NEW.tenant_id)).depreciation_close_control <> 'block' THEN RETURN NEW; END IF;
  SELECT count(*), string_agg(g.asset_code, ', ') INTO _n, _codes FROM qerp_module_internal.asset_depreciation_gaps(NEW.tenant_id, NEW.period) g;
  IF _n > 0 THEN
    RAISE EXCEPTION 'Période % : % immobilisation(s) sans dotation (%). Calculez les amortissements avant de clôturer.', NEW.period, _n, left(_codes, 300)
      USING ERRCODE = 'QG025';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.guard_asset_period_close() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_asset_depreciation_before_close BEFORE INSERT OR UPDATE ON public.period_locks
  FOR EACH ROW EXECUTE FUNCTION public.guard_asset_period_close();

-- ─── 5. Cockpit de clôture : étape « Dotations aux amortissements » ───
CREATE OR REPLACE FUNCTION public.gl_close_checklist(_period text)
 RETURNS TABLE(seq integer, code text, label text, status text, blocking boolean, issues bigint, detail text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _from date; _to date;
  _strict boolean := (public.gl_control_setting()).close_checklist_blocking;
  _txt text; _n bigint; _m bigint; _d numeric; _c numeric; _mode text;
BEGIN
  IF _tenant IS NULL THEN RETURN; END IF;
  IF _period IS NULL OR _period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Période invalide : % (format AAAA-MM)', _period USING ERRCODE = '22023';
  END IF;
  _from := to_date(_period || '-01', 'YYYY-MM-DD');
  _to := (_from + interval '1 month - 1 day')::date;

  -- 1. Ordre de clôture (V33) : tous les modules auxiliaires d'abord.
  SELECT string_agg(m.label, ', ' ORDER BY m.sort_order), count(*) INTO _txt, _n
    FROM public.fiscal_modules m
   WHERE NOT m.is_ledger
     AND NOT EXISTS (SELECT 1 FROM public.period_locks l WHERE l.tenant_id = _tenant AND l.period = _period
                       AND l.module = m.code AND l.status = 'closed');
  RETURN QUERY SELECT 1, 'SUBLEDGERS'::text, 'Modules auxiliaires clôturés'::text,
    CASE WHEN _n > 0 THEN 'fail' ELSE 'pass' END, _n > 0, _n,
    coalesce('Encore ouverts : ' || _txt, 'Tous les modules auxiliaires sont clôturés.');

  -- 2. Passages au grand livre en attente (V162).
  SELECT count(*) INTO _n FROM public.journal_entries
   WHERE tenant_id = _tenant AND entry_date BETWEEN _from AND _to AND status = 'pending';
  RETURN QUERY SELECT 2, 'GL_TRANSFER'::text, 'Passages au grand livre effectués'::text,
    CASE WHEN _n > 0 THEN 'fail' ELSE 'pass' END, _n > 0, _n,
    CASE WHEN _n > 0 THEN format('%s écriture(s) attendent leur lot de passage', _n) ELSE 'Aucune écriture en attente.' END;

  -- 3. Brouillons, dont écritures soumises à approbation (V361).
  SELECT count(*), count(*) FILTER (WHERE approval_status = 'submitted') INTO _n, _m FROM public.journal_entries
   WHERE tenant_id = _tenant AND entry_date BETWEEN _from AND _to AND status IN ('draft', 'validated');
  RETURN QUERY SELECT 3, 'DRAFTS'::text, 'Aucune écriture en brouillon ni à approuver'::text,
    CASE WHEN _n > 0 THEN 'fail' ELSE 'pass' END, _n > 0, _n,
    CASE WHEN _n > 0 THEN format('%s brouillon(s), dont %s à approuver : comptabilisez-les, rejetez-les ou supprimez-les', _n, _m)
         ELSE 'Aucun brouillon dans la période.' END;

  -- 4. Anomalies de la période non examinées (V106).
  SELECT count(*) FILTER (WHERE f.severity = 'critical'), count(*) FILTER (WHERE f.severity = 'warning') INTO _n, _m
    FROM public.gl_control_findings(_from, _to) f WHERE NOT f.reviewed;
  RETURN QUERY SELECT 4, 'ANOMALIES'::text, 'Anomalies de la période examinées'::text,
    CASE WHEN _n > 0 THEN 'fail' WHEN _m > 0 THEN 'warning' ELSE 'pass' END, _n > 0 AND _strict, _n + _m,
    CASE WHEN _n + _m > 0 THEN format('%s critique(s), %s avertissement(s) non examiné(s) : examinez-les dans Contrôle → Anomalies', _n, _m)
         ELSE 'Toutes les anomalies sont examinées.' END;

  -- 5. Intégrité du grand livre (V120 : chaîne d'audit, équilibre, numérotation…).
  SELECT count(*) FILTER (WHERE i.status = 'fail' AND i.issues > 0), count(*) FILTER (WHERE i.status = 'warning' AND i.issues > 0),
         string_agg(i.label, ' ; ') FILTER (WHERE i.status IN ('fail', 'warning') AND i.issues > 0)
    INTO _n, _m, _txt FROM public.gl_integrity_checks() i;
  RETURN QUERY SELECT 5, 'INTEGRITY'::text, 'Intégrité du grand livre'::text,
    CASE WHEN _n > 0 THEN 'fail' WHEN _m > 0 THEN 'warning' ELSE 'pass' END, _n > 0 AND _strict, _n + _m,
    coalesce('À traiter : ' || _txt, 'Tous les contrôles d''intégrité sont satisfaits.');

  -- 6. Concordance auxiliaires / grand livre à la fin de la période (V162).
  SELECT count(*) FILTER (WHERE r.status = 'warning'), string_agg(r.label, ' ; ') FILTER (WHERE r.status = 'warning')
    INTO _n, _txt FROM public.gl_subledger_reconciliation(_to) r;
  RETURN QUERY SELECT 6, 'RECONCILIATION'::text, format('Concordance des auxiliaires au %s', to_char(_to, 'DD/MM/YYYY')),
    CASE WHEN _n > 0 THEN 'warning' ELSE 'pass' END, false, _n,
    coalesce('Écart sur : ' || _txt, 'Auxiliaires et grand livre concordent.');

  -- 7. Balance de la période.
  SELECT coalesce(sum(l.debit), 0), coalesce(sum(l.credit), 0) INTO _d, _c
    FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
   WHERE e.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status IN ('posted', 'reversed');
  RETURN QUERY SELECT 7, 'BALANCE'::text, 'Balance de la période équilibrée'::text,
    CASE WHEN _d <> _c THEN 'fail' ELSE 'pass' END, _d <> _c AND _strict, CASE WHEN _d <> _c THEN 1::bigint ELSE 0::bigint END,
    format('Débit %s, crédit %s', _d, _c);

  -- 8. Dotations aux amortissements du mois (V454) : niveau réglé par la société, étape absente si « off » ou module inactif.
  _mode := public.asset_depreciation_close_control();
  IF _mode IS NOT NULL AND _mode <> 'off' THEN
    SELECT count(*), string_agg(g.asset_code, ', ' ORDER BY g.asset_code) INTO _n, _txt FROM public.asset_depreciation_gaps(_period) g;
    RETURN QUERY SELECT 8, 'ASSET_DEPRECIATION'::text, 'Dotations aux amortissements calculées'::text,
      CASE WHEN _n = 0 THEN 'pass' WHEN _mode = 'block' THEN 'fail' WHEN _mode = 'info' THEN 'info' ELSE 'warning' END,
      _n > 0 AND _mode = 'block', _n,
      CASE WHEN _n > 0 THEN format('%s immobilisation(s) amortissable(s) sans dotation ce mois : %s. Immobilisations → Transactions : calculer les amortissements.', _n, left(_txt, 300))
           ELSE 'Toutes les immobilisations amortissables ont leur dotation du mois.' END;
  END IF;
END $function$;


-- ─── 6. Contre-passation du dernier calcul : période Immobilisations ouverte ───
CREATE OR REPLACE FUNCTION qerp_module_internal.reverse_last_depreciation(_reason text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _r public.depreciation_runs%ROWTYPE;
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'assets.depreciate') THEN
    RAISE EXCEPTION 'Droit insuffisant : calculer les amortissements' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(btrim(_reason), '') = '' THEN RAISE EXCEPTION 'Motif obligatoire' USING ERRCODE = 'QG025'; END IF;
  SELECT * INTO _r FROM public.depreciation_runs WHERE tenant_id = _tenant AND status = 'posted' ORDER BY period DESC LIMIT 1 FOR UPDATE;
  IF _r.id IS NULL THEN RAISE EXCEPTION 'Aucun calcul d''amortissement à contre-passer' USING ERRCODE = 'QG025'; END IF;
  IF EXISTS (SELECT 1 FROM public.depreciation_entries e JOIN public.assets a ON a.id = e.asset_id WHERE e.run_id = _r.id AND a.status = 'disposed') THEN
    RAISE EXCEPTION 'Une immobilisation du calcul a été cédée depuis : contre-passation refusée' USING ERRCODE = 'QG025';
  END IF;
  -- V454 : la période Immobilisations du calcul doit être ouverte (la suppression des dotations n'était pas contrôlée).
  PERFORM public.assert_fiscal_period_open(_tenant, (to_date(_r.period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date, 'ASSETS');
  PERFORM qerp_module_internal.reverse_journal_entry(_r.journal_entry_id, (to_date(_r.period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date, btrim(_reason));
  DELETE FROM public.depreciation_entries WHERE run_id = _r.id;
  UPDATE public.depreciation_runs SET status = 'reversed', reversal_reason = btrim(_reason) WHERE id = _r.id;
  RETURN _r.period;
END $function$;

-- ─── 7. Pièces de module qui citent une écriture ───
CREATE OR REPLACE FUNCTION qerp_module_internal.journal_entry_document(_entry uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _ref record; _found boolean;
BEGIN
  FOR _ref IN SELECT * FROM (VALUES
      ('ar_invoices', 'journal_entry_id', 'une facture client (Comptes clients : émettre un avoir)'),
      ('ar_credit_notes', 'journal_entry_id', 'un avoir client (Comptes clients)'),
      ('ar_customer_advances', 'journal_entry_id', 'un acompte client (Comptes clients)'),
      ('ar_customer_refunds', 'journal_entry_id', 'un remboursement client (Comptes clients)'),
      ('ap_invoices', 'journal_entry_id', 'une facture fournisseur (Comptes fournisseurs : établir un avoir)'),
      ('ap_credit_notes', 'journal_entry_id', 'un avoir fournisseur (Comptes fournisseurs)'),
      ('ap_supplier_advances', 'journal_entry_id', 'une avance fournisseur (Comptes fournisseurs)'),
      ('payments', 'journal_entry_id', 'un règlement (annuler le règlement dans son module)'),
      ('stock_movements', 'journal_entry_id', 'un mouvement de stock (Stocks)'),
      ('grni_ledger', 'journal_entry_id', 'une réception non facturée (Approvisionnement)'),
      ('import_file_transfers', 'journal_entry_id', 'un transfert de dossier d''import (Approvisionnement)'),
      ('import_files', 'allocation_entry_id', 'une répartition de frais d''approche (Approvisionnement : dossier d''import)'),
      ('payroll_runs', 'journal_entry_id', 'une paie (Ressources humaines)'),
      ('payroll_payment_lines', 'journal_entry_id', 'un paiement de paie (Ressources humaines)'),
      ('payroll_salary_advances', 'journal_entry_id', 'une avance sur salaire (Ressources humaines)'),
      ('depreciation_runs', 'journal_entry_id', 'un calcul d''amortissements (Immobilisations)'),
      ('depreciation_entries', 'journal_entry_id', 'un amortissement (Immobilisations)'),
      ('asset_disposals', 'journal_entry_id', 'une cession d''immobilisation (Immobilisations)'),
      ('assets', 'source_reclass_entry_id', 'le reclassement d''une acquisition d''immobilisation (Immobilisations : annuler l''acquisition)'),
      ('asset_disposal_cancellations', 'journal_entry_id', 'une cession d''immobilisation annulée (Immobilisations)'),
      ('asset_disposal_cancellations', 'reversal_entry_id', 'l''annulation d''une cession d''immobilisation (Immobilisations)'),
      ('expense_reports', 'journal_entry_id', 'une note de frais (Notes de frais)'),
      ('expense_reports', 'payment_journal_entry_id', 'le paiement d''une note de frais (Notes de frais)'),
      ('expense_advances', 'journal_entry_id', 'une avance de frais (Notes de frais)'),
      ('expense_advance_movements', 'journal_entry_id', 'une avance de frais (Notes de frais)'),
      ('project_costs', 'journal_entry_id', 'un coût de projet (Projets)')
    ) AS v(tbl, col, label)
  LOOP
    -- Une table absente (module non installé sur cette base) est ignorée, jamais une erreur.
    CONTINUE WHEN to_regclass('public.' || _ref.tbl) IS NULL;
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE %I = $1)', _ref.tbl, _ref.col) INTO _found USING _entry;
    IF _found THEN RETURN _ref.label; END IF;
  END LOOP;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.journal_entry_document(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION qerp_module_internal.reverse_last_depreciation(text) FROM PUBLIC;
