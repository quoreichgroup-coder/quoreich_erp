-- V459 : les listes de la paie portent le numéro de la pièce comptable (audit 60, constats d'écran 19 et 20).
--
-- Un utilisateur de la paie n'a pas toujours le droit de lire le grand livre : il voyait l'identifiant brut de
-- l'écriture, ou rien. Les trois fonctions de lecture ci-dessous rendent désormais le numéro de pièce, tel que le
-- grand livre l'affiche, sans ouvrir aucun autre accès. Chaque fonction est retouchée par remplacement contrôlé :
-- le point d'ancrage doit exister une seule fois, dans une seule fonction, sinon la migration s'arrête.
DO $$
DECLARE
  _p record;
  _oids oid[];
  _def text;
BEGIN
  FOR _p IN SELECT * FROM (VALUES
    -- Cycles : pièce et état de l'écriture de paie, pièce de la contrepassation.
    ('list_payroll_runs',
     ',r.reversal_entry_id',
     ',r.reversal_entry_id,'
       || '(SELECT e.piece_number FROM public.journal_entries e WHERE e.id=r.journal_entry_id AND e.tenant_id=r.tenant_id) AS entry_piece,'
       || '(SELECT e.status FROM public.journal_entries e WHERE e.id=r.journal_entry_id AND e.tenant_id=r.tenant_id) AS entry_status,'
       || '(SELECT e.piece_number FROM public.journal_entries e WHERE e.id=r.reversal_entry_id AND e.tenant_id=r.tenant_id) AS reversal_piece'),
    -- Lots de paiement : pièce du règlement de chaque ligne payée, et présence du mouvement de trésorerie.
    ('list_payroll_payment_batches',
     '''result_date'',l.result_date)',
     '''result_date'',l.result_date,'
       || '''entry_piece'',(SELECT e.piece_number FROM public.journal_entries e WHERE e.id=l.journal_entry_id AND e.tenant_id=_tenant),'
       || '''treasury_recorded'',l.bank_transaction_id IS NOT NULL)'),
    -- Avances sur salaire : pièce du versement et pièce de son annulation.
    ('payroll_salary_advance_list',
     'a.reversed_at,a.reversal_reason,a.reversal_entry_id,',
     'a.reversed_at,a.reversal_reason,a.reversal_entry_id,'
       || '(SELECT j.piece_number FROM public.journal_entries j WHERE j.id=a.journal_entry_id AND j.tenant_id=a.tenant_id) AS entry_piece,'
       || '(SELECT j.piece_number FROM public.journal_entries j WHERE j.id=a.reversal_entry_id AND j.tenant_id=a.tenant_id) AS reversal_piece,')
  ) AS t(fn, anchor, replacement) LOOP
    SELECT array_agg(p.oid) INTO _oids
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('public', 'qerp_module_internal') AND p.proname = _p.fn
       AND position(_p.anchor IN p.prosrc) > 0;
    IF COALESCE(array_length(_oids, 1), 0) <> 1 THEN
      RAISE EXCEPTION 'V459 : la fonction % est introuvable ou ambiguë (% définition(s) avec le point d''ancrage)',
        _p.fn, COALESCE(array_length(_oids, 1), 0);
    END IF;
    _def := pg_get_functiondef(_oids[1]);
    IF (length(_def) - length(replace(_def, _p.anchor, ''))) / length(_p.anchor) <> 1 THEN
      RAISE EXCEPTION 'V459 : point d''ancrage présent plusieurs fois dans %', _p.fn;
    END IF;
    EXECUTE replace(_def, _p.anchor, _p.replacement);
  END LOOP;
END $$;
