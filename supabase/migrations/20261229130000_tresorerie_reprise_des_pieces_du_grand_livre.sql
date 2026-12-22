-- GL + Trésorerie, suite (audit 53, constat T6).
--
-- Un règlement passé avant la création du compte de trésorerie est comptabilisé sur le compte général du rôle, sans
-- mouvement : le solde de banque l'ignorait pour toujours, l'ouverture étant figée dès le premier mouvement.
--   1. treasury_opening_proposal : solde du grand livre à la date d'ouverture, proposé à la création du compte.
--   2. adopt_ledger_entries : crée les mouvements manquants des pièces déjà au grand livre (droit treasury.manage_accounts).
-- Aucune écriture n'est créée ni modifiée ; aucune donnée existante n'est touchée par cette migration.

-- « ledger » : pièce reprise du grand livre qui n'est ni un règlement, ni un acompte, ni une saisie manuelle.
ALTER TABLE public.bank_transactions DROP CONSTRAINT bank_transactions_source_check;
ALTER TABLE public.bank_transactions ADD CONSTRAINT bank_transactions_source_check
  CHECK (source IN ('manual', 'payment', 'advance', 'refund', 'transfer', 'statement', 'expense', 'payroll', 'ledger'));

-- SECURITY INVOKER : RLS de l'appelant. Mêmes écritures que treasury_reconciliation_gaps.
CREATE FUNCTION public.treasury_opening_proposal(_gl_account uuid, _date date) RETURNS numeric
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE(SUM(l.debit - l.credit), 0)
    FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id
   WHERE l.account_id = _gl_account AND je.tenant_id = public.get_user_tenant_id(auth.uid()) AND je.entry_date <= _date
     AND je.status IN ('posted', 'reversed', 'consolidated', 'pending')
     AND NOT EXISTS (SELECT 1 FROM public.gl_transfer_links k WHERE k.consolidated_entry_id = je.id)
$$;
REVOKE ALL ON FUNCTION public.treasury_opening_proposal(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.treasury_opening_proposal(uuid, date) TO authenticated;

CREATE FUNCTION qerp_module_internal.adopt_ledger_entries(_account uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _b public.bank_accounts%ROWTYPE; _e record; _p public.payments%ROWTYPE; _o public.bank_transactions%ROWTYPE; _source text; _id uuid; _n integer := 0;
BEGIN
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'treasury.manage_accounts') THEN
    RAISE EXCEPTION 'Droit requis : gérer les comptes de trésorerie (treasury.manage_accounts)' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _b FROM public.bank_accounts WHERE id = _account AND tenant_id = _tenant FOR UPDATE;
  IF _b.id IS NULL THEN RAISE EXCEPTION 'Compte de trésorerie introuvable' USING ERRCODE = 'QG023'; END IF;
  IF _b.currency IS DISTINCT FROM (SELECT t.currency FROM public.tenants t WHERE t.id = _tenant) THEN
    RAISE EXCEPTION 'Compte en devise : ses pièces ne se reprennent pas du grand livre, tenu dans la monnaie de la société' USING ERRCODE = 'QG023';
  END IF;
  -- Une contre-passation se rattache au mouvement de son écriture d'origine : elle passe après.
  FOR _e IN
    SELECT je.id, je.entry_date, je.entry_number, je.description, je.source, SUM(l.debit - l.credit) AS montant
      FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id
     WHERE l.account_id = _b.gl_account_id AND je.tenant_id = _tenant AND je.status IN ('posted', 'reversed', 'consolidated', 'pending')
       AND NOT EXISTS (SELECT 1 FROM public.gl_transfer_links k WHERE k.consolidated_entry_id = je.id)
       AND NOT EXISTS (SELECT 1 FROM public.bank_transactions t WHERE t.journal_entry_id = je.id AND t.bank_account_id = _b.id)
       -- Un solde d'ouverture saisi couvre déjà les pièces antérieures : ne pas les compter deux fois.
       AND (_b.opening_balance = 0 OR je.entry_date > _b.opening_date OR je.created_at > _b.created_at)
     GROUP BY je.id HAVING round(SUM(l.debit - l.credit), 2) <> 0
     ORDER BY (je.source = 'reversal'), je.entry_date, je.created_at, je.id
  LOOP
    _p := NULL; _o := NULL;
    SELECT * INTO _p FROM public.payments WHERE journal_entry_id = _e.id AND tenant_id = _tenant ORDER BY id LIMIT 1;
    IF _e.source = 'reversal' THEN
      SELECT t.* INTO _o FROM public.bank_transactions t JOIN public.journal_entries o ON o.id = t.journal_entry_id
       WHERE t.bank_account_id = _b.id AND t.amount = -_e.montant AND t.reversal_of IS NULL AND starts_with(_e.entry_number, 'REV-' || o.entry_number || '-')
         AND NOT EXISTS (SELECT 1 FROM public.bank_transactions r WHERE r.reversal_of = t.id)
       ORDER BY t.id LIMIT 1;
    END IF;
    _source := CASE WHEN _p.id IS NOT NULL THEN 'payment' WHEN _o.id IS NOT NULL THEN _o.source
                    WHEN _e.source IN ('ar_advance', 'ap_advance') THEN 'advance' WHEN _e.source = 'ar_refund' THEN 'refund'
                    WHEN _e.source LIKE 'expense%' THEN 'expense' WHEN _e.source LIKE 'payroll%' THEN 'payroll'
                    WHEN _e.source IN ('manual', 'treasury') THEN 'manual' ELSE 'ledger' END;
    _id := public.record_treasury_line(_tenant, _b.id, _e.entry_date, _e.montant, _source, COALESCE(NULLIF(btrim(_e.description), ''), _e.entry_number),
                                       _p.reference, _e.id, _p.id);
    IF _o.id IS NOT NULL THEN UPDATE public.bank_transactions SET reversal_of = _o.id WHERE id = _id; END IF;
    -- Le règlement garde son compte : son annulation passera par le même.
    UPDATE public.payments SET bank_account_id = _b.id WHERE journal_entry_id = _e.id AND tenant_id = _tenant AND bank_account_id IS NULL;
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.adopt_ledger_entries(uuid) FROM PUBLIC;

CREATE FUNCTION public.adopt_ledger_entries(_account uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Treasury'); RETURN qerp_module_internal.adopt_ledger_entries($1); END $$;
REVOKE ALL ON FUNCTION public.adopt_ledger_entries(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adopt_ledger_entries(uuid) TO authenticated;
