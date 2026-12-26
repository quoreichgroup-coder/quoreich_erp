-- V496 — Corriger ou supprimer un brouillon d'écriture manuelle (audit 66 § 6.7, accord du propriétaire du 26/12/2026 sur B1 à B5).
-- Le numéro de pièce d'une écriture manuelle est attribué à la comptabilisation, comme le numéro d'une facture client à son
-- émission : supprimer un brouillon ne laisse plus de trou. Les écritures des livres auxiliaires ne changent pas.

ALTER TABLE public.journal_entries ADD COLUMN revision integer NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.journal_entries.revision IS 'Compte les modifications du brouillon (V496) : une correction faite sur une version dépassée est refusée';

-- B1 : numéro provisoire à la saisie.
SELECT qerp_module_internal.patch_function('public.assign_journal_batch()',
$o$  ELSE
    NEW.piece_number := public.next_piece_number(NEW.tenant_id, NEW.journal_code, NEW.entry_date);$o$,
$n$  ELSIF NEW.source = 'manual' AND NEW.status = 'draft' THEN
    -- V496 : numéro définitif à la comptabilisation (number_manual_journal_entry).
    NEW.piece_number := 'BR-' || NEW.journal_code || '-' || upper(substr(replace(NEW.id::text, '-', ''), 1, 8));
  ELSE
    NEW.piece_number := public.next_piece_number(NEW.tenant_id, NEW.journal_code, NEW.entry_date);$n$);

-- Numéro définitif, lot du mois et révision. Le nom place ce déclencheur après les contrôles de comptabilisation et après
-- protect_posted_entry, qui refuse toujours un numéro ou un lot envoyé par l'appelant.
CREATE FUNCTION public.number_manual_journal_entry() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  NEW.revision := OLD.revision + (OLD.status = 'draft')::int;
  IF OLD.source <> 'manual' OR OLD.status <> 'draft' THEN RETURN NEW; END IF;
  IF NEW.entry_date IS DISTINCT FROM OLD.entry_date THEN
    IF OLD.piece_number NOT LIKE 'BR-%' AND date_trunc('year', NEW.entry_date) <> date_trunc('year', OLD.entry_date) THEN
      RAISE EXCEPTION 'Écriture % : son numéro appartient à l''année %, la date ne change pas d''année', OLD.piece_number, extract(year FROM OLD.entry_date)
        USING ERRCODE = 'QG071';
    END IF;
    NEW.batch_id := public.period_batch(NEW.tenant_id, NEW.journal_code, NEW.entry_date);
  END IF;
  IF NEW.status = 'posted' AND OLD.piece_number LIKE 'BR-%' THEN
    -- Même verrou que l'attribution à l'insertion et que le transfert : une seule suite par société.
    PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || NEW.tenant_id::text, 0));
    NEW.piece_number := public.next_piece_number(NEW.tenant_id, NEW.journal_code, NEW.entry_date);
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.number_manual_journal_entry() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_zw_number_manual_journal_entry BEFORE UPDATE ON public.journal_entries FOR EACH ROW EXECUTE FUNCTION public.number_manual_journal_entry();

-- B2, B5 : vaut aussi pour une écriture directe. Volontairement sans SECURITY DEFINER : elle regarde le rôle de l'appelant.
CREATE FUNCTION public.guard_journal_entry_draft() RETURNS trigger
 LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
DECLARE _app boolean := current_user IN ('authenticated', 'anon', 'qerp_api');
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF _app AND (NEW.source <> 'manual' OR NEW.status <> 'draft') THEN
      RAISE EXCEPTION 'Une écriture saisie est un brouillon d''origine manuelle ; celles des modules viennent de leurs pièces' USING ERRCODE = 'QG071';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF _app AND (NEW.source, NEW.entry_number, NEW.created_by, NEW.created_at) IS DISTINCT FROM (OLD.source, OLD.entry_number, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'Écriture % : son origine, sa référence et son auteur ne se modifient pas', OLD.piece_number USING ERRCODE = 'QG071';
    END IF;
    RETURN NEW;
  END IF;
  IF _app AND (OLD.source <> 'manual' OR OLD.piece_number NOT LIKE 'BR-%') THEN
    RAISE EXCEPTION 'Écriture % : elle porte déjà un numéro de pièce, sa suppression laisserait un trou. Modifiez-la.', OLD.piece_number USING ERRCODE = 'QG071';
  END IF;
  -- Les lignes partent en cascade avant la piste d'audit : on garde ici ce qui est supprimé, par écriture, car une même
  -- commande peut en supprimer plusieurs.
  IF OLD.source = 'manual' THEN
    PERFORM set_config('qerp.gl_deleted_entry', (COALESCE(nullif(current_setting('qerp.gl_deleted_entry', true), '')::jsonb, '{}'::jsonb)
      || jsonb_build_object(OLD.id::text, public.journal_entry_lines_trace(OLD.id)))::text, true);
  END IF;
  RETURN OLD;
END $function$;

-- B4 : la piste garde les lignes d'un brouillon modifié ou supprimé.
CREATE FUNCTION public.journal_entry_lines_trace(_entry uuid) RETURNS jsonb
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('total_debit', COALESCE(sum(l.debit), 0), 'total_credit', COALESCE(sum(l.credit), 0),
    'lines', COALESCE(jsonb_agg(jsonb_build_object('account', a.code, 'debit', l.debit, 'credit', l.credit, 'description', l.description) ORDER BY a.code, l.id), '[]'::jsonb))
    FROM public.journal_lines l LEFT JOIN public.gl_accounts a ON a.id = l.account_id WHERE l.entry_id = _entry
$function$;
REVOKE ALL ON FUNCTION public.guard_journal_entry_draft() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.journal_entry_lines_trace(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.journal_entry_lines_trace(uuid) TO authenticated;
CREATE TRIGGER trg_guard_journal_entry_draft BEFORE INSERT OR UPDATE OR DELETE ON public.journal_entries FOR EACH ROW EXECUTE FUNCTION public.guard_journal_entry_draft();

SELECT qerp_module_internal.patch_function('public.log_journal_entry_audit()',
$o$  -- Une chaîne par société : verrou transactionnel$o$,
$n$  -- V496 : pour une écriture manuelle, la personne qui agit (et non celle qui l'a créée) et les lignes du brouillon.
  IF _e.source = 'manual' THEN
    _e.created_by := COALESCE(auth.uid(), _e.created_by);
    IF TG_OP = 'DELETE' THEN
      _snapshot := _snapshot || COALESCE(nullif(current_setting('qerp.gl_deleted_entry', true), '')::jsonb -> _e.id::text, '{}'::jsonb);
    ELSIF TG_OP = 'UPDATE' AND _e.status = 'draft' THEN
      _snapshot := _snapshot || public.journal_entry_lines_trace(_e.id);
    END IF;
  END IF;

  -- Une chaîne par société : verrou transactionnel$n$);

-- B4, B5 : le comptable aussi, dans les limites des gardes ci-dessus et de protect_posted_*.
ALTER POLICY je_delete_admin ON public.journal_entries USING (tenant_id = public.get_user_tenant_id(auth.uid())
  AND (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)));
ALTER POLICY jl_delete_admin ON public.journal_lines USING (EXISTS (SELECT 1 FROM public.journal_entries je
    WHERE je.id = journal_lines.entry_id AND je.tenant_id = public.get_user_tenant_id(auth.uid()))
  AND (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)));

-- ─── Lignes : même code à la création et à la correction ───
CREATE FUNCTION public.replace_journal_entry_lines(_entry uuid, _lines jsonb) RETURNS void
 LANGUAGE plpgsql SET search_path TO 'public'
AS $function$ /* company_module_guard : company_module_active */
DECLARE _line jsonb; _line_id uuid;
BEGIN
  IF public.company_module_active('GL') IS NOT TRUE THEN
    RAISE EXCEPTION 'module_inactive: activez le module Grand livre dans la société courante' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.journal_lines WHERE entry_id = _entry;
  FOR _line IN SELECT value FROM jsonb_array_elements(_lines) LOOP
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

SELECT qerp_module_internal.patch_function('public.create_journal_entry(jsonb,jsonb,boolean,uuid)',
$o$  FOR _line IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, description, debit, credit, cost_center, department, project)
    VALUES (_id, (_line->>'account_id')::uuid, nullif(btrim(_line->>'description'), ''),
            coalesce((_line->>'debit')::numeric, 0), coalesce((_line->>'credit')::numeric, 0),
            nullif(btrim(_line->>'cost_center'), ''), nullif(btrim(_line->>'department'), ''), nullif(btrim(_line->>'project'), ''))
    RETURNING id INTO _line_id;
    IF jsonb_typeof(_line->'analytics') = 'object' THEN
      INSERT INTO public.journal_line_analytics (line_id, axis_id, value_id)
      SELECT _line_id, a.key::uuid, a.value::uuid
        FROM jsonb_each_text(_line->'analytics') AS a(key, value)
       WHERE nullif(btrim(a.value), '') IS NOT NULL;
    END IF;
  END LOOP;$o$,
$n$  PERFORM public.replace_journal_entry_lines(_id, _lines);$n$);

-- ─── B3 : corriger, supprimer ───
-- Exécutées avec les droits de l'appelant : comptes réservés, sections, société et approbation se contrôlent comme à la saisie.
CREATE FUNCTION public.lock_journal_entry_draft(_id uuid) RETURNS public.journal_entries
 LANGUAGE plpgsql SET search_path TO 'public'
AS $function$ /* company_module_guard : company_module_active */
DECLARE _e public.journal_entries;
BEGIN
  IF public.company_module_active('GL') IS NOT TRUE THEN
    RAISE EXCEPTION 'module_inactive: activez le module Grand livre dans la société courante' USING ERRCODE = '42501';
  END IF;
  IF auth.uid() IS NULL OR NOT (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)) THEN
    RAISE EXCEPTION 'Droit requis : saisie des écritures (administrateur ou comptable)' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _e FROM public.journal_entries WHERE id = _id AND tenant_id = public.get_user_tenant_id(auth.uid()) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Écriture introuvable dans votre société' USING ERRCODE = 'QG071'; END IF;
  IF _e.source <> 'manual' THEN
    RAISE EXCEPTION 'Écriture % : elle vient d''un module, corrigez sa pièce d''origine', _e.piece_number USING ERRCODE = 'QG071';
  END IF;
  IF _e.status <> 'draft' THEN
    RAISE EXCEPTION 'Écriture % déjà comptabilisée : contre-passez-la', _e.piece_number USING ERRCODE = 'QG071';
  END IF;
  IF _e.approval_status IS NOT DISTINCT FROM 'submitted' THEN
    RAISE EXCEPTION 'Écriture % soumise à approbation : elle se corrige après un rejet', _e.piece_number USING ERRCODE = 'QG071';
  END IF;
  RETURN _e;
END $function$;

CREATE FUNCTION public.update_journal_entry(_id uuid, _entry jsonb, _lines jsonb, _revision integer, _post boolean DEFAULT false) RETURNS jsonb
 LANGUAGE plpgsql SET search_path TO 'public'
AS $function$ /* company_module_guard : company_module_active */
DECLARE _e public.journal_entries; _r record;
BEGIN
  _e := public.lock_journal_entry_draft(_id);
  IF _revision IS DISTINCT FROM _e.revision THEN
    RAISE EXCEPTION 'Écriture % modifiée entre-temps : rouvrez-la avant de la corriger', _e.piece_number USING ERRCODE = 'QG071';
  END IF;
  IF jsonb_typeof(_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(_lines) < 2 THEN
    RAISE EXCEPTION 'Une écriture comporte au moins deux lignes' USING ERRCODE = '22023';
  END IF;
  PERFORM public.replace_journal_entry_lines(_id, _lines);
  UPDATE public.journal_entries
     SET entry_date = coalesce((_entry->>'entry_date')::date, entry_date),
         description = nullif(btrim(_entry->>'description'), ''),
         entry_batch_id = nullif(_entry->>'entry_batch_id', '')::uuid
   WHERE id = _id;
  IF _post THEN
    SELECT * INTO _r FROM public.post_manual_journal_entries(ARRAY[_id]);
    IF _r.outcome = 'refused' THEN RAISE EXCEPTION '%', _r.message USING ERRCODE = _r.code; END IF;
  END IF;
  SELECT * INTO _e FROM public.journal_entries WHERE id = _id;
  RETURN to_jsonb(_e);
END $function$;

CREATE FUNCTION public.delete_journal_entry(_id uuid) RETURNS void
 LANGUAGE plpgsql SET search_path TO 'public'
AS $function$ /* company_module_guard : company_module_active */
DECLARE _e public.journal_entries;
BEGIN
  _e := public.lock_journal_entry_draft(_id);
  DELETE FROM public.journal_entries WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Suppression refusée : droit insuffisant' USING ERRCODE = '42501'; END IF;
EXCEPTION WHEN foreign_key_violation THEN
  RAISE EXCEPTION 'Écriture % : elle est liée à un import, un abonnement ou une autre pièce, modifiez-la au lieu de la supprimer', _e.piece_number USING ERRCODE = 'QG071';
END $function$;

REVOKE ALL ON FUNCTION public.replace_journal_entry_lines(uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lock_journal_entry_draft(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_journal_entry(uuid, jsonb, jsonb, integer, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_journal_entry(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_journal_entry_lines(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lock_journal_entry_draft(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_journal_entry(uuid, jsonb, jsonb, integer, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_journal_entry(uuid) TO authenticated;
