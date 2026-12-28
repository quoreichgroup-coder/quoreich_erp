-- V538 : verrous et intangibilité du grand livre. Trois défauts reproduits à deux connexions, un quatrième en accès direct.

-- 1. Une écriture comptabilisée ne change d'état que par les fonctions de contre-passation ou de transfert. Avant, le droit de
--    saisie suffisait, en accès direct, pour la passer à « annulée » : elle quittait les soldes sans contre-passation.
CREATE OR REPLACE FUNCTION public.protect_posted_entry()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE _transfer boolean := COALESCE(current_setting('qerp.gl_transfer', true) = 'on', false)
  AND current_user NOT IN ('authenticated','anon','qerp_api');
BEGIN
  IF TG_OP = 'DELETE' AND OLD.status IN ('posted', 'reversed', 'cancelled', 'pending', 'consolidated') THEN
    RAISE EXCEPTION 'Écriture % : une écriture comptabilisée ou en attente de transfert ne se supprime pas (contre-passation)', OLD.piece_number;
  END IF;
  -- Transfert (V161) : seule la fonction de transfert fait évoluer une écriture en attente.
  IF TG_OP = 'UPDATE' AND OLD.status = 'cancelled' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Une écriture annulée est intangible' USING ERRCODE='QG040';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'pending' THEN
    IF NOT _transfer OR NEW.status NOT IN ('posted', 'consolidated', 'cancelled') THEN
      RAISE EXCEPTION 'Écriture % : une écriture en attente de transfert ne change que par le passage au grand livre', OLD.piece_number
        USING ERRCODE = 'QG040';
    END IF;
    IF (NEW.tenant_id, NEW.entry_number, NEW.entry_date, NEW.description, NEW.source, NEW.journal_code, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM (OLD.tenant_id, OLD.entry_number, OLD.entry_date, OLD.description, OLD.source, OLD.journal_code, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'Écriture % : une écriture en attente est intangible', OLD.piece_number;
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('posted', 'reversed', 'cancelled', 'consolidated') THEN
    IF NEW.status IS DISTINCT FROM OLD.status AND current_user IN ('authenticated', 'anon', 'qerp_api') THEN
      RAISE EXCEPTION 'Écriture % : une écriture comptabilisée s''annule par une contre-passation', OLD.piece_number USING ERRCODE = 'QG040';
    END IF;
    IF NEW.status NOT IN ('posted', 'reversed', 'cancelled', 'consolidated') OR (OLD.status = 'consolidated' AND NEW.status <> 'consolidated') THEN
      RAISE EXCEPTION 'Écriture % : une écriture comptabilisée ne peut être que contre-passée ou annulée', OLD.piece_number;
    END IF;
    IF (NEW.tenant_id, NEW.entry_number, NEW.entry_date, NEW.description, NEW.source, NEW.journal_code, NEW.batch_id,
        NEW.piece_number, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM
       (OLD.tenant_id, OLD.entry_number, OLD.entry_date, OLD.description, OLD.source, OLD.journal_code, OLD.batch_id,
        OLD.piece_number, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'Écriture % : une écriture comptabilisée est intangible (seul son statut évolue)', OLD.piece_number;
    END IF;
  END IF;
  -- Journal, lot et numéro de pièce sont attribués à l'insertion et ne se modifient jamais (sauf au transfert).
  IF TG_OP = 'UPDATE' AND NOT _transfer AND (NEW.journal_code, NEW.batch_id, NEW.piece_number) IS DISTINCT FROM (OLD.journal_code, OLD.batch_id, OLD.piece_number) THEN
    RAISE EXCEPTION 'Écriture % : journal, lot et numéro de pièce ne se modifient pas', OLD.piece_number;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $function$;

-- 2. Même ordre de verrous partout : numérotation puis piste d'audit. Corriger puis comptabiliser un brouillon prenait l'ordre
--    inverse et pouvait s'interbloquer avec toute autre écriture de la société (40P01).
CREATE OR REPLACE FUNCTION public.number_manual_journal_entry()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.revision := OLD.revision + (OLD.status = 'draft')::int;
  IF OLD.source <> 'manual' OR OLD.status <> 'draft' THEN RETURN NEW; END IF;
  -- Même verrou que l'attribution à l'insertion et que le transfert : une seule suite par société, prise avant la piste d'audit.
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || NEW.tenant_id::text, 0));
  IF NEW.entry_date IS DISTINCT FROM OLD.entry_date THEN
    IF OLD.piece_number NOT LIKE 'BR-%' AND date_trunc('year', NEW.entry_date) <> date_trunc('year', OLD.entry_date) THEN
      RAISE EXCEPTION 'Écriture % : son numéro appartient à l''année %, la date ne change pas d''année', OLD.piece_number, extract(year FROM OLD.entry_date)
        USING ERRCODE = 'QG071';
    END IF;
    NEW.batch_id := public.period_batch(NEW.tenant_id, NEW.journal_code, NEW.entry_date);
  END IF;
  IF NEW.status = 'posted' AND OLD.piece_number LIKE 'BR-%' THEN
    NEW.piece_number := public.next_piece_number(NEW.tenant_id, NEW.journal_code, NEW.entry_date);
  END IF;
  RETURN NEW;
END $function$;

-- 3. Toucher aux lignes d'un brouillon attend la fin d'une comptabilisation en cours, et réciproquement : une ligne ajoutée
--    pendant la comptabilisation donnait une écriture comptabilisée déséquilibrée.
CREATE FUNCTION public.lock_draft_entry_of_line() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM 1 FROM public.journal_entries e
   WHERE e.id IN (CASE WHEN TG_OP <> 'INSERT' THEN OLD.entry_id END, CASE WHEN TG_OP <> 'DELETE' THEN NEW.entry_id END)
     AND e.status IN ('draft', 'validated') ORDER BY e.id FOR NO KEY UPDATE;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE EXECUTE ON FUNCTION public.lock_draft_entry_of_line() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_ab_lock_draft_entry BEFORE INSERT OR UPDATE OR DELETE ON public.journal_lines
  FOR EACH ROW EXECUTE FUNCTION public.lock_draft_entry_of_line();

-- 4. Deux imports du même fichier validés au même instant : le second attend le premier, puis voit ses pièces et est refusé.
CREATE OR REPLACE FUNCTION public.gl_entry_import_claim(_import_id uuid)
 RETURNS gl_entry_imports
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.gl_entry_imports;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.import_validate') THEN
    RAISE EXCEPTION 'Droit requis : valider un import (accounting.import_validate)' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || _tenant::text, 0));
  SELECT * INTO _run FROM public.gl_entry_imports WHERE id = _import_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Import introuvable dans votre société' USING ERRCODE = '42501'; END IF;
  IF _run.status <> 'prepared' THEN RAISE EXCEPTION 'Seul un import préparé se valide' USING ERRCODE = 'QG060'; END IF;
  IF (public.chart_import_setting(_tenant)).require_second_person AND _run.created_by = auth.uid() THEN
    RAISE EXCEPTION 'L''import se valide par une autre personne que celle qui l''a préparé' USING ERRCODE = 'QG060';
  END IF;
  IF _run.blocking IS NOT NULL THEN RAISE EXCEPTION 'Import non validable : %', _run.blocking USING ERRCODE = 'QG060'; END IF;
  -- Deux imports du même fichier préparés avant toute validation : le second est refusé ici.
  IF EXISTS (SELECT 1 FROM public.gl_entry_import_rows r JOIN public.journal_entries e ON e.tenant_id = _tenant AND e.entry_number = r.piece
              WHERE r.import_id = _import_id AND r.status = 'ok') THEN
    RAISE EXCEPTION 'Une pièce de l''import est déjà présente au journal (fichier déjà importé ?)' USING ERRCODE = 'QG060';
  END IF;
  RETURN _run;
END $function$;

-- 5. Piste d'audit : l'événement nomme la personne qui agit, quelle que soit l'origine de l'écriture (avant : son créateur).
CREATE OR REPLACE FUNCTION public.log_journal_entry_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _action text;
  _details text;
  _batch_id text;
  _prev text;
  _seq bigint;
  _at timestamptz := clock_timestamp();
  _snapshot jsonb;
  _debit numeric;
  _credit numeric;
  _e public.journal_entries%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN _e := OLD; ELSE _e := NEW; END IF;
  IF TG_OP = 'DELETE' THEN
    _action := 'Deleted';
    _details := 'Draft entry deleted: ' || OLD.entry_number || COALESCE(' — ' || OLD.description, '');
  ELSIF TG_OP = 'INSERT' THEN
    _action := 'Created';
    _details := 'Journal entry created: ' || NEW.entry_number || COALESCE(' — ' || NEW.description, '');
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.status <> NEW.status THEN
      CASE NEW.status
        WHEN 'posted' THEN _action := 'Posted'; _details := 'Posted to GL by ' || COALESCE(NEW.posted_by::text, 'System');
        WHEN 'validated' THEN _action := 'Approved'; _details := 'Approved for posting';
        WHEN 'rejected' THEN _action := 'Rejected'; _details := 'Entry rejected';
        WHEN 'cancelled' THEN _action := 'Cancelled'; _details := 'Entry cancelled';
        WHEN 'reversed' THEN _action := 'Reversed'; _details := 'Entry reversed — compensating entry created';
        ELSE _action := 'Updated'; _details := 'Status changed from ' || OLD.status || ' to ' || NEW.status;
      END CASE;
    ELSE
      _action := 'Updated';
      _details := 'Entry modified: ' || NEW.entry_number;
    END IF;
  END IF;

  _batch_id := 'GLB-' || UPPER(COALESCE(
    CASE _e.source
      WHEN 'ar_receipt' THEN 'AR'
      WHEN 'ar_invoice' THEN 'AR'
      WHEN 'ap_payment' THEN 'AP'
      WHEN 'ap_invoice' THEN 'AP'
      WHEN 'manual' THEN 'GL'
      ELSE UPPER(LEFT(_e.source, 4))
    END, 'GL')) || '-' || to_char(_e.entry_date, 'YYYYMMDD');

  SELECT COALESCE(sum(l.debit), 0), COALESCE(sum(l.credit), 0) INTO _debit, _credit
    FROM public.journal_lines l WHERE l.entry_id = _e.id;
  _snapshot := jsonb_build_object('entry_number', _e.entry_number, 'piece_number', _e.piece_number, 'journal_code', _e.journal_code,
    'entry_date', _e.entry_date, 'status', _e.status, 'source', _e.source, 'description', _e.description,
    'total_debit', _debit, 'total_credit', _credit);

  -- V538 : la personne qui agit, et non celle qui a créé l'écriture ; V496 : les lignes d'un brouillon manuel.
  _e.created_by := COALESCE(auth.uid(), _e.created_by);
  IF _e.source = 'manual' THEN
    IF TG_OP = 'DELETE' THEN
      _snapshot := _snapshot || COALESCE(nullif(current_setting('qerp.gl_deleted_entry', true), '')::jsonb -> _e.id::text, '{}'::jsonb);
    ELSIF TG_OP = 'UPDATE' AND _e.status = 'draft' THEN
      _snapshot := _snapshot || public.journal_entry_lines_trace(_e.id);
    END IF;
  END IF;

  -- Une chaîne par société : verrou transactionnel le temps de lire le dernier maillon et d'ajouter le nouveau.
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_audit:' || _e.tenant_id::text, 0));
  SELECT a.hash INTO _prev FROM public.gl_audit_logs a WHERE a.tenant_id = _e.tenant_id ORDER BY a.seq DESC LIMIT 1;
  _prev := COALESCE(_prev, repeat('0', 64));
  _seq := nextval(pg_get_serial_sequence('public.gl_audit_logs', 'seq'));

  INSERT INTO public.gl_audit_logs (seq, tenant_id, batch_id, entry_id, action, user_name, details, snapshot, created_at, hash, prev_hash, hash_version)
  OVERRIDING SYSTEM VALUE
  VALUES (_seq, _e.tenant_id, _batch_id, _e.id, _action, COALESCE(_e.created_by::text, 'System'), _details, _snapshot, _at,
          public.gl_audit_hash(_e.tenant_id, _seq, _batch_id, _e.id, _action, COALESCE(_e.created_by::text, 'System'), _details, _snapshot, _at, _prev),
          _prev, 2);
  RETURN COALESCE(NEW, OLD);
END;
$function$;

-- 6. Une ligne saisie porte un débit ou un crédit positif : même règle que l'import et les abonnements. Un brouillon peut garder
--    des lignes à zéro.
CREATE OR REPLACE FUNCTION public.replace_journal_entry_lines(_entry uuid, _lines jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$ /* company_module_guard : company_module_active */
DECLARE _line jsonb; _line_id uuid;
BEGIN
  IF public.company_module_active('GL') IS NOT TRUE THEN
    RAISE EXCEPTION 'module_inactive: activez le module Grand livre dans la société courante' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.journal_lines WHERE entry_id = _entry;
  FOR _line IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    IF coalesce((_line->>'debit')::numeric, 0) < 0 OR coalesce((_line->>'credit')::numeric, 0) < 0
       OR (coalesce((_line->>'debit')::numeric, 0) > 0 AND coalesce((_line->>'credit')::numeric, 0) > 0) THEN
      RAISE EXCEPTION 'Chaque ligne porte un débit ou un crédit positif, jamais les deux' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.journal_lines (entry_id, account_id, description, debit, credit, cost_center, department, project)
    VALUES (_entry, (_line->>'account_id')::uuid, nullif(btrim(_line->>'description'), ''),
            coalesce((_line->>'debit')::numeric, 0), coalesce((_line->>'credit')::numeric, 0),
            nullif(btrim(_line->>'cost_center'), ''), nullif(btrim(_line->>'department'), ''), nullif(btrim(_line->>'project'), ''))
    RETURNING id INTO _line_id;
    IF jsonb_typeof(_line->'analytics') = 'object' THEN
      INSERT INTO public.journal_line_analytics (line_id, axis_id, value_id)
      SELECT _line_id, a.key::uuid, a.value::uuid
        FROM jsonb_each_text(_line->'analytics') AS a(key, value)
       WHERE nullif(btrim(a.value), '') IS NOT NULL;
    END IF;
  END LOOP;
END $function$;

-- 7. Une section analytique d'une autre société ne livre plus sa descendance.
CREATE OR REPLACE FUNCTION public.analytic_value_scope(_value uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('GL');
  -- Sans utilisateur (déclencheur, reprise), la fonction appelante a déjà fixé la société : le contrôle budgétaire en dépend.
  IF auth.uid() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.analytic_values v WHERE v.id = _value AND v.tenant_id = public.get_user_tenant_id(auth.uid())) THEN
    RETURN '{}';
  END IF;
  RETURN qerp_module_internal.analytic_value_scope($1);
END $$;
