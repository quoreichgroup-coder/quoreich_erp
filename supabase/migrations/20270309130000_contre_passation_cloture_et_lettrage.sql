-- V539 : règles de clôture, de contre-passation et de lettrage du grand livre.

-- 1. Contre-passer à une date ouverte une écriture d'un mois clos. La contre-passation est contrôlée à sa propre date ; l'origine
--    garde sa date, ses montants et sa place dans les soldes du mois clos : seul son état dit qu'elle a été contre-passée.
CREATE OR REPLACE FUNCTION public.enforce_period_lock()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Only check when the entry is or becomes posted
  IF NEW.status NOT IN ('posted','reversed') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'posted' AND NEW.status = 'reversed' AND NEW.entry_date = OLD.entry_date THEN RETURN NEW; END IF;
  PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.entry_date, 'GL');
  RETURN NEW;
END; $function$;

-- 2. Clôture annuelle : un compte de gestion mouvementé puis désactivé ou bloqué doit quand même être soldé.
CREATE OR REPLACE FUNCTION public.guard_journal_line_account()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _a record;
  _source text;
BEGIN
  -- Seule la clôture annuelle écrit cette origine (guard_journal_entry_draft la refuse à la saisie).
  IF current_user NOT IN ('authenticated', 'anon', 'qerp_api')
     AND EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.id = NEW.entry_id AND e.source = 'year_end_result') THEN
    RETURN NEW;
  END IF;
  SELECT code, is_active, is_header, posting_mode INTO _a FROM public.gl_accounts WHERE id = NEW.account_id;
  IF _a.is_header THEN
    RAISE EXCEPTION 'Compte % : compte de regroupement, non imputable (choisir un sous-compte)', _a.code USING ERRCODE = 'QG019';
  END IF;
  IF NOT _a.is_active THEN
    RAISE EXCEPTION 'Compte % inactif : imputation refusée', _a.code USING ERRCODE = 'QG019';
  END IF;
  IF _a.posting_mode = 'blocked' THEN
    RAISE EXCEPTION 'Compte % : imputation bloquée par son paramétrage', _a.code USING ERRCODE = 'QG019';
  END IF;
  IF _a.posting_mode = 'automatic_only' THEN
    SELECT source INTO _source FROM public.journal_entries WHERE id = NEW.entry_id;
    IF _source = 'manual' THEN
      RAISE EXCEPTION 'Compte % : compte collectif, alimenté par les pièces (factures, règlements) et non par une écriture manuelle', _a.code
        USING ERRCODE = 'QG019', HINT = 'Passer par la pièce du module concerné, ou changer le mode d''imputation du compte.';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

-- 3. Lettrage : une écriture contre-passée et sa contre-passation se lettrent ensemble ; elles restaient ouvertes sans fin.
CREATE OR REPLACE FUNCTION public.letter_gl_lines(_line_ids uuid[], _note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _ids uuid[];
  _found integer; _accounts integer; _account uuid;
  _debit numeric; _credit numeric; _date date;
  _bad text;
  _n integer; _code text; _kind text;
  _row public.gl_letterings;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.lettering') THEN
    RAISE EXCEPTION 'Droit requis : lettrer (accounting.lettering)' USING ERRCODE = '42501';
  END IF;
  SELECT array_agg(DISTINCT x) INTO _ids FROM unnest(_line_ids) x WHERE x IS NOT NULL;
  IF coalesce(cardinality(_ids), 0) < 2 THEN
    RAISE EXCEPTION 'Choisissez au moins deux lignes à lettrer' USING ERRCODE = 'QG045';
  END IF;
  PERFORM 1 FROM public.journal_lines WHERE id = ANY(_ids) FOR UPDATE;
  SELECT count(*), count(DISTINCT l.account_id), min(l.account_id::text)::uuid,
         coalesce(sum(l.debit), 0), coalesce(sum(l.credit), 0), max(e.entry_date)
    INTO _found, _accounts, _account, _debit, _credit, _date
    FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
   WHERE l.id = ANY(_ids) AND e.tenant_id = _tenant AND e.status IN ('posted', 'reversed');
  IF _found <> cardinality(_ids) THEN
    RAISE EXCEPTION 'Lignes introuvables dans votre société ou écriture non comptabilisée' USING ERRCODE = 'QG045';
  END IF;
  IF _accounts <> 1 THEN
    RAISE EXCEPTION 'Un lettrage porte sur un seul compte' USING ERRCODE = 'QG045';
  END IF;
  IF NOT public.gl_account_letterable(_account) THEN
    RAISE EXCEPTION 'Compte non lettrable : cochez « Lettrable » dans la fiche du compte' USING ERRCODE = 'QG045';
  END IF;
  IF _debit = 0 OR _credit = 0 THEN
    RAISE EXCEPTION 'Un lettrage rapproche au moins un débit et un crédit' USING ERRCODE = 'QG045';
  END IF;
  -- Une ligne déjà lettrée n'entre que si elle appartient à un lettrage partiel manuel repris en entier.
  SELECT string_agg(DISTINCT l.lettering_code, ', ') INTO _bad
    FROM public.journal_lines l
   WHERE l.id = ANY(_ids) AND l.lettering_code IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.gl_letterings g
        WHERE g.tenant_id = _tenant AND g.code = l.lettering_code AND g.kind = 'partial' AND g.ended_on IS NULL
          AND NOT EXISTS (SELECT 1 FROM public.gl_lettering_lines m WHERE m.lettering_id = g.id AND NOT (m.line_id = ANY(_ids))));
  IF _bad IS NOT NULL THEN
    RAISE EXCEPTION 'Lignes déjà lettrées (%) : délettrez d''abord, ou reprenez toutes les lignes du lettrage partiel', _bad
      USING ERRCODE = 'QG045';
  END IF;

  INSERT INTO public.ar_lettering_counters (tenant_id) VALUES (_tenant) ON CONFLICT DO NOTHING;
  UPDATE public.ar_lettering_counters SET next_number = next_number + 1 WHERE tenant_id = _tenant RETURNING next_number - 1 INTO _n;
  _kind := CASE WHEN _debit = _credit THEN 'full' ELSE 'partial' END;
  _code := CASE WHEN _kind = 'full' THEN public.lettering_code_of(_n) ELSE lower(public.lettering_code_of(_n)) END;

  INSERT INTO public.gl_letterings (tenant_id, account_id, code, kind, lettered_on, debit_total, credit_total, note, created_by)
  VALUES (_tenant, _account, _code, _kind, _date, _debit, _credit, nullif(btrim(_note), ''), auth.uid())
  RETURNING * INTO _row;
  -- Lettrages partiels absorbés : terminés à la date du nouveau groupe, composition gardée.
  UPDATE public.gl_letterings g SET ended_on = _date, end_reason = 'merged', merged_into = _row.id
    FROM public.journal_lines l
   WHERE l.id = ANY(_ids) AND g.tenant_id = _tenant AND g.code = l.lettering_code AND g.ended_on IS NULL AND g.id <> _row.id;
  INSERT INTO public.gl_lettering_lines (lettering_id, line_id, tenant_id) SELECT _row.id, x, _tenant FROM unnest(_ids) x;
  UPDATE public.journal_lines SET lettering_code = _code WHERE id = ANY(_ids);
  RETURN to_jsonb(_row);
END $function$;
CREATE OR REPLACE FUNCTION public.gl_lettering_proposals(_account_id uuid)
 RETURNS TABLE(debit_line_id uuid, credit_line_id uuid, amount numeric, debit_date date, credit_date date, debit_piece text, credit_piece text, debit_label text, credit_label text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH open_lines AS (
    SELECT l.id, l.debit, l.credit, e.entry_date, e.piece_number, coalesce(l.description, e.description) AS label
      FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
     WHERE l.account_id = _account_id AND l.lettering_code IS NULL AND e.status IN ('posted', 'reversed')
       AND e.tenant_id = public.get_user_tenant_id(auth.uid())
  ), d AS (
    SELECT *, row_number() OVER (PARTITION BY debit ORDER BY entry_date, id) AS k FROM open_lines WHERE debit > 0 AND credit = 0
  ), c AS (
    SELECT *, row_number() OVER (PARTITION BY credit ORDER BY entry_date, id) AS k FROM open_lines WHERE credit > 0 AND debit = 0
  )
  SELECT d.id, c.id, d.debit, d.entry_date, c.entry_date, d.piece_number, c.piece_number, d.label, c.label
    FROM d JOIN c ON c.credit = d.debit AND c.k = d.k
   ORDER BY least(d.entry_date, c.entry_date), d.debit
$function$;

-- 4. Abonnements : une extourne dont le mois est clos est signalée en attente, au lieu d'annuler toute l'exécution.
CREATE OR REPLACE FUNCTION public.run_gl_recurring_entries(_up_to date DEFAULT CURRENT_DATE, _simulate boolean DEFAULT true)
 RETURNS TABLE(template_id uuid, code text, run_date date, action text, entry_id uuid, piece_number text, amount numeric, message text)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _t public.gl_recurring_entries;
  _d date;
  _amount numeric;
  _entry jsonb;
  _r record;
  _rev uuid;
BEGIN
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.recurring') THEN
    RAISE EXCEPTION 'Droit requis : écritures d''abonnement (accounting.recurring)' USING ERRCODE = '42501';
  END IF;
  IF _up_to IS NULL THEN RAISE EXCEPTION 'Date limite obligatoire' USING ERRCODE = '22023'; END IF;

  -- 1. Générations dues.
  FOR _t IN SELECT * FROM public.gl_recurring_entries t
             WHERE t.tenant_id = _tenant AND t.active AND t.next_run_date IS NOT NULL AND t.next_run_date <= _up_to
             ORDER BY t.next_run_date, t.code FOR UPDATE LOOP
    SELECT sum(coalesce((l->>'debit')::numeric, 0)) INTO _amount FROM jsonb_array_elements(_t.lines) l;
    _d := _t.next_run_date;
    WHILE _d IS NOT NULL AND _d <= _up_to AND (_t.end_date IS NULL OR _d <= _t.end_date) LOOP
      IF _simulate THEN
        RETURN QUERY SELECT _t.id, _t.code, _d, 'generate'::text, NULL::uuid, NULL::text, _amount, _t.description;
        IF _t.auto_reverse AND (date_trunc('month', _d) + interval '1 month')::date <= _up_to THEN
          RETURN QUERY SELECT _t.id, _t.code, (date_trunc('month', _d) + interval '1 month')::date, 'reverse'::text, NULL::uuid, NULL::text, _amount,
            'Extourne automatique ' || _t.code;
        END IF;
      ELSE
        _entry := public.create_journal_entry(
          jsonb_build_object('entry_number', 'ABO-' || _t.code || '-' || to_char(_d, 'YYYYMMDD'), 'entry_date', _d,
                             'description', _t.description),
          _t.lines, true, md5(_t.id::text || ':' || _d::text)::uuid);
        PERFORM public.gl_recurring_record_run(_t.id, _d, (_entry->>'id')::uuid);
        RETURN QUERY SELECT _t.id, _t.code, _d, 'generate'::text, (_entry->>'id')::uuid, _entry->>'piece_number', _amount,
          CASE WHEN _entry->>'status' = 'posted' THEN 'Comptabilisée' ELSE 'Soumise à approbation' END;
      END IF;
      _d := public.gl_recurring_after(_t.frequency, _t.day_of_month, _d);
    END LOOP;
  END LOOP;

  -- 2. Extournes dues des exécutions enregistrées.
  FOR _r IN SELECT g.id, g.template_id, g.reverse_on, g.entry_id, t.code, e.status, e.piece_number,
                   (SELECT sum(l.debit) FROM public.journal_lines l WHERE l.entry_id = g.entry_id) AS total
              FROM public.gl_recurring_runs g
              JOIN public.gl_recurring_entries t ON t.id = g.template_id
              JOIN public.journal_entries e ON e.id = g.entry_id
             WHERE g.tenant_id = _tenant AND g.reversal_entry_id IS NULL AND g.reverse_on IS NOT NULL AND g.reverse_on <= _up_to
             ORDER BY g.reverse_on, t.code LOOP
    IF _r.status <> 'posted' THEN
      RETURN QUERY SELECT _r.template_id, _r.code, _r.reverse_on, 'waiting'::text, _r.entry_id, _r.piece_number, _r.total,
        'Extourne en attente : l''écriture n''est pas comptabilisée'::text;
    ELSIF _simulate THEN
      RETURN QUERY SELECT _r.template_id, _r.code, _r.reverse_on, 'reverse'::text, _r.entry_id, _r.piece_number, _r.total,
        'Extourne automatique ' || _r.code;
    ELSE
      BEGIN
        _rev := public.gl_recurring_reverse_run(_r.id);
      EXCEPTION WHEN SQLSTATE 'QG003' THEN
        RETURN QUERY SELECT _r.template_id, _r.code, _r.reverse_on, 'waiting'::text, _r.entry_id, _r.piece_number, _r.total,
          'Extourne en attente : ' || SQLERRM;
        CONTINUE;
      END;
      RETURN QUERY SELECT _r.template_id, _r.code, _r.reverse_on, 'reverse'::text, _rev,
        (SELECT e.piece_number FROM public.journal_entries e WHERE e.id = _rev), _r.total, 'Extourne automatique ' || _r.code;
    END IF;
  END LOOP;
END $function$;
--    Prolonger ou raccourcir un abonnement recalcule sa prochaine échéance.
CREATE OR REPLACE FUNCTION public.guard_gl_recurring_entry()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  _line jsonb;
  _debit numeric := 0; _credit numeric := 0;
  _d numeric; _c numeric;
  _acc public.gl_accounts;
  _last date;
BEGIN
  IF jsonb_typeof(NEW.lines) IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.lines) < 2 THEN
    RAISE EXCEPTION 'Un modèle comporte au moins deux lignes' USING ERRCODE = 'QG047';
  END IF;
  FOR _line IN SELECT value FROM jsonb_array_elements(NEW.lines) LOOP
    BEGIN
      _d := coalesce((_line->>'debit')::numeric, 0); _c := coalesce((_line->>'credit')::numeric, 0);
      SELECT * INTO _acc FROM public.gl_accounts WHERE id = (_line->>'account_id')::uuid AND tenant_id = NEW.tenant_id;
    EXCEPTION WHEN invalid_text_representation OR data_exception THEN
      RAISE EXCEPTION 'Ligne illisible dans le modèle %', NEW.code USING ERRCODE = 'QG047';
    END;
    IF _acc.id IS NULL THEN RAISE EXCEPTION 'Compte inconnu dans le modèle %', NEW.code USING ERRCODE = 'QG047'; END IF;
    IF NOT _acc.is_active OR _acc.is_header OR _acc.posting_mode <> 'manual' THEN
      RAISE EXCEPTION 'Le compte % n''accepte pas la saisie (inactif, de regroupement ou réservé aux écritures automatiques)', _acc.code
        USING ERRCODE = 'QG047';
    END IF;
    IF _d < 0 OR _c < 0 OR (_d > 0 AND _c > 0) OR (_d = 0 AND _c = 0) THEN
      RAISE EXCEPTION 'Chaque ligne porte un débit ou un crédit positif (compte %)', _acc.code USING ERRCODE = 'QG047';
    END IF;
    _debit := _debit + _d; _credit := _credit + _c;
  END LOOP;
  IF _debit <> _credit THEN
    RAISE EXCEPTION 'Modèle % déséquilibré : débit %, crédit %', NEW.code, _debit, _credit USING ERRCODE = 'QG047';
  END IF;

  NEW.updated_at := now();
  IF TG_OP = 'INSERT' OR NEW.frequency IS DISTINCT FROM OLD.frequency OR NEW.day_of_month IS DISTINCT FROM OLD.day_of_month
     OR NEW.start_date IS DISTINCT FROM OLD.start_date OR NEW.end_date IS DISTINCT FROM OLD.end_date THEN
    SELECT max(run_date) INTO _last FROM public.gl_recurring_runs WHERE template_id = NEW.id;
    NEW.next_run_date := CASE
      WHEN _last IS NULL THEN public.gl_recurring_first(NEW.frequency, NEW.day_of_month, NEW.start_date)
      ELSE public.gl_recurring_after(NEW.frequency, NEW.day_of_month, _last) END;
    IF NEW.next_run_date > NEW.end_date THEN NEW.next_run_date := NULL; END IF;
  ELSIF TG_OP = 'UPDATE' AND NEW.next_run_date IS DISTINCT FROM OLD.next_run_date
        AND current_setting('qerp.gl_recurring', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'La prochaine échéance est calculée, elle ne se saisit pas' USING ERRCODE = 'QG047';
  END IF;
  RETURN NEW;
END $function$;

-- 5. Réévaluation : une provision contre-passée au grand livre n'est pas reprise une seconde fois ; si c'est sa reprise qui a été
--    contre-passée, la provision est de nouveau à reprendre.
CREATE OR REPLACE FUNCTION qerp_module_internal.post_fx_revaluation(_date date, _reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run uuid := gen_random_uuid();
  _entry uuid := gen_random_uuid();
  _rev uuid;
  _prov uuid;
  _prev public.fx_revaluation_runs%ROWTYPE;
  _prev_rev uuid;
  _missing text;
  _gains numeric; _losses numeric;
  _items jsonb;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'currency.revaluation') THEN
    RAISE EXCEPTION 'Droit insuffisant : réévaluer les créances et dettes en devise' USING ERRCODE = '42501';
  END IF;
  IF _date IS NULL THEN RAISE EXCEPTION 'Date de réévaluation obligatoire' USING ERRCODE = 'QG030'; END IF;
  IF NULLIF(btrim(_reason), '') IS NULL THEN RAISE EXCEPTION 'Motif obligatoire (ex. : clôture de l''exercice)' USING ERRCODE = 'QG030'; END IF;
  IF EXISTS (SELECT 1 FROM public.fx_revaluation_runs WHERE tenant_id = _tenant AND revaluation_date = _date) THEN
    RAISE EXCEPTION 'Une réévaluation existe déjà au %', to_char(_date, 'DD/MM/YYYY') USING ERRCODE = 'QG030';
  END IF;
  DROP TABLE IF EXISTS _fx_items;
  CREATE TEMP TABLE _fx_items ON COMMIT DROP AS SELECT * FROM public.fx_revaluation_items(_date);
  SELECT string_agg(DISTINCT currency, ', ') INTO _missing FROM _fx_items WHERE closing_rate IS NULL;
  IF _missing IS NOT NULL THEN
    RAISE EXCEPTION 'Cours de clôture manquant au % pour : % (Paramètres → Devises et cours)', to_char(_date, 'DD/MM/YYYY'), _missing USING ERRCODE = 'QG030';
  END IF;
  SELECT COALESCE(sum(difference) FILTER (WHERE difference > 0), 0), COALESCE(-sum(difference) FILTER (WHERE difference < 0), 0),
         COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.kind, i.invoice_number), '[]')
    INTO _gains, _losses, _items FROM _fx_items i;

  -- Reprise de la provision de la réévaluation précédente, avant d'en constituer une nouvelle.
  SELECT * INTO _prev FROM public.fx_revaluation_runs
   WHERE tenant_id = _tenant AND revaluation_date < _date AND provision_amount > 0
     AND EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.id = provision_entry_id AND e.status <> 'reversed' AND e.status <> 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.id = provision_reversal_entry_id AND e.status NOT IN ('reversed', 'cancelled'))
   ORDER BY revaluation_date DESC LIMIT 1;
  IF _prev.id IS NOT NULL THEN
    _prev_rev := public.post_two_line_entry(_tenant, _date, 'fx_revaluation', 'Reprise de la provision pour pertes de change du ' || to_char(_prev.revaluation_date, 'DD/MM/YYYY'),
      public.require_posting_account(_tenant, 'FX_PROVISION'), public.require_posting_account(_tenant, 'FX_PROVISION_INCOME'), _prev.provision_amount);
    UPDATE public.fx_revaluation_runs SET provision_reversal_entry_id = _prev_rev WHERE id = _prev.id;
  END IF;

  IF _gains = 0 AND _losses = 0 THEN
    INSERT INTO public.fx_revaluation_runs (id, tenant_id, revaluation_date, reason, gains, losses, items, created_by)
    VALUES (_run, _tenant, _date, btrim(_reason), 0, 0, _items, auth.uid());
    RETURN _run;
  END IF;

  INSERT INTO public.journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_entry, _tenant, 'REV-' || to_char(_date, 'YYYYMMDD') || '-' || substr(_entry::text, 1, 8), _date,
          'Réévaluation des créances et dettes en devise au ' || to_char(_date, 'DD/MM/YYYY') || ' — ' || btrim(_reason),
          'fx_revaluation', 'draft', auth.uid());
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
  SELECT _entry, x.account_id, sum(x.debit), sum(x.credit), min(x.label)
    FROM (
      SELECT CASE WHEN i.difference < 0 THEN public.require_posting_account(_tenant, 'FX_TRANSLATION_ASSET')
                  ELSE public.require_posting_account(_tenant, CASE i.kind WHEN 'ar' THEN 'AR_RECEIVABLE' ELSE 'AP_PAYABLE' END,
                         CASE i.kind WHEN 'ar' THEN public.customer_account_set(i.party_id) ELSE public.supplier_account_set(i.party_id) END) END AS account_id,
             abs(i.difference) AS debit, 0::numeric AS credit,
             CASE WHEN i.difference < 0 THEN 'Perte latente de change' ELSE 'Gain latent de change' END AS label, 'D' AS side
        FROM _fx_items i WHERE i.difference <> 0
      UNION ALL
      SELECT CASE WHEN i.difference > 0 THEN public.require_posting_account(_tenant, 'FX_TRANSLATION_LIABILITY')
                  ELSE public.require_posting_account(_tenant, CASE i.kind WHEN 'ar' THEN 'AR_RECEIVABLE' ELSE 'AP_PAYABLE' END,
                         CASE i.kind WHEN 'ar' THEN public.customer_account_set(i.party_id) ELSE public.supplier_account_set(i.party_id) END) END,
             0, abs(i.difference),
             CASE WHEN i.difference > 0 THEN 'Gain latent de change' ELSE 'Perte latente de change' END, 'C'
        FROM _fx_items i WHERE i.difference <> 0) x
   GROUP BY x.account_id, x.side;
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
  -- Contre-passation à l'ouverture : les pièces gardent leur valeur d'origine, l'écart réel naîtra au règlement.
  _rev := qerp_module_internal.reverse_journal_entry(_entry, _date + 1, 'Contre-passation à l''ouverture de la réévaluation du ' || to_char(_date, 'DD/MM/YYYY'));

  IF _losses > 0 THEN
    _prov := public.post_two_line_entry(_tenant, _date, 'fx_revaluation', 'Provision pour pertes de change au ' || to_char(_date, 'DD/MM/YYYY'),
      public.require_posting_account(_tenant, 'FX_PROVISION_EXPENSE'), public.require_posting_account(_tenant, 'FX_PROVISION'), _losses);
  END IF;

  INSERT INTO public.fx_revaluation_runs (id, tenant_id, revaluation_date, reason, gains, losses, items, entry_id, reversal_entry_id,
                                         provision_entry_id, provision_amount, created_by)
  VALUES (_run, _tenant, _date, btrim(_reason), _gains, _losses, _items, _entry, _rev, _prov, _losses, auth.uid());
  RETURN _run;
END $function$;

-- 6. Clôture mensuelle : une justification ne vaut que pour les exceptions qu'elle a vues.
CREATE OR REPLACE FUNCTION public.gl_period_close_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _checklist jsonb;
  _strict boolean;
  _blocking text; _warnings text;
  _justification public.gl_close_evidence;
BEGIN
  IF NEW.module <> 'GL' OR NEW.status <> 'closed' OR (TG_OP = 'UPDATE' AND OLD.status = 'closed') THEN RETURN NEW; END IF;
  -- Chemins système (migration, maintenance) : pas d'utilisateur de la société, pas de cockpit.
  IF public.get_user_tenant_id(auth.uid()) IS DISTINCT FROM NEW.tenant_id THEN RETURN NEW; END IF;
  -- L'upsert de fiscal_period_set déclenche BEFORE INSERT puis, en cas de conflit, BEFORE UPDATE :
  -- la ligne existe déjà, c'est le déclenchement UPDATE (avec l'ancien statut) qui contrôle.
  IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.period_locks l WHERE l.tenant_id = NEW.tenant_id
       AND l.period = NEW.period AND l.module = NEW.module) THEN RETURN NEW; END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.seq), '[]'::jsonb),
         string_agg(c.label, ' ; ' ORDER BY c.seq) FILTER (WHERE c.blocking),
         string_agg(c.label, ' ; ' ORDER BY c.seq) FILTER (WHERE c.status = 'warning' OR (c.status = 'fail' AND NOT c.blocking))
    INTO _checklist, _blocking, _warnings
    FROM public.gl_close_checklist(NEW.period) c;
  _strict := (public.gl_control_setting()).close_checklist_blocking;

  IF _strict THEN
    IF _blocking IS NOT NULL THEN
      RAISE EXCEPTION 'Clôture de % refusée : %', NEW.period, _blocking USING ERRCODE = 'QG046';
    END IF;
    IF _warnings IS NOT NULL THEN
      SELECT * INTO _justification FROM public.gl_close_evidence j
       WHERE j.tenant_id = NEW.tenant_id AND j.period = NEW.period AND j.kind = 'justification'
         AND NOT EXISTS (SELECT 1 FROM public.gl_close_evidence c WHERE c.justification_id = j.id)
         AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(_checklist) n
                          WHERE n->>'status' IN ('warning', 'fail')
                            AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j.checklist) o
                                             WHERE o->>'code' = n->>'code' AND o->>'status' IN ('warning', 'fail')))
       ORDER BY j.created_at DESC LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Exceptions à justifier avant de clôturer % : %', NEW.period, _warnings USING ERRCODE = 'QG046';
      END IF;
    END IF;
  END IF;

  INSERT INTO public.gl_close_evidence (tenant_id, period, kind, checklist, justification, justification_id, created_by)
  VALUES (NEW.tenant_id, NEW.period, 'closing', _checklist, _justification.justification, _justification.id, auth.uid());
  RETURN NEW;
END $function$;
