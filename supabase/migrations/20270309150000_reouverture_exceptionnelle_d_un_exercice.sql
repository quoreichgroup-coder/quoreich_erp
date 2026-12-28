-- V541 — Grand livre : réouverture exceptionnelle d'un exercice clos (audit docs/audit-erp/72, R1).
--
-- Références : SAP rouvre les périodes de l'exercice précédent (OB52) et recalcule le report ; SAP Business ByDesign
-- rouvre un exercice clos pour des écritures de correction. Ici les soldes de bilan sont cumulatifs (V121) : il n'y a
-- aucun à-nouveau à recalculer, seule l'écriture de détermination du résultat est à défaire.
--
-- Garde-fous : droit distinct (periods.reopen_year, administrateur par défaut), motif obligatoire, autre personne que
-- celle qui a clôturé (paramètre reopen_second_person, vrai par défaut), dernier exercice clos seulement (un exercice
-- suivant clos repose sur celui-ci). Rien n'est supprimé : l'écriture CLO- est contre-passée à la même date, avec la
-- même origine « year_end_result » pour que le compte de résultat de l'exercice reste juste ; tout est au journal du
-- calendrier. Les périodes restent closes : chacune se rouvre ensuite par la règle habituelle (periods.reopen, motif).

INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('periods.reopen_year', 'periods', 'reopen_year', 'Rouvrir un exercice clôturé (exceptionnel)');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code) VALUES ('admin', 'periods.reopen_year')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT r.id, 'periods.reopen_year' FROM public.erp_roles r WHERE r.is_system AND r.code IN ('admin')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

ALTER TABLE public.fiscal_close_settings ADD COLUMN reopen_second_person boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.fiscal_close_settings.reopen_second_person IS
  'Réouverture d''un exercice clos par une autre personne que celle qui l''a clôturé (V541)';
ALTER TABLE public.fiscal_years ADD COLUMN reopen_count integer NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.fiscal_years.reopen_count IS 'Nombre de réouvertures exceptionnelles (V541)';

ALTER TABLE public.fiscal_calendar_audit DROP CONSTRAINT fiscal_calendar_audit_action_check;
ALTER TABLE public.fiscal_calendar_audit ADD CONSTRAINT fiscal_calendar_audit_action_check
  CHECK (action IN ('fiscal_year_created', 'fiscal_year_opened', 'fiscal_year_closed', 'fiscal_year_reopened', 'period_closed', 'period_reopened'));

-- Une nouvelle clôture après réouverture porte un numéro distinct : CLO-2026, puis CLO-2026-2.
CREATE OR REPLACE FUNCTION qerp_module_internal.close_fiscal_year(_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _fy public.fiscal_years%ROWTYPE;
  _ouvertes integer;
  _post boolean;
  _result numeric;
  _entry uuid;
  _r record;
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'periods.close') THEN
    RAISE EXCEPTION 'Droit requis : gérer les exercices (periods.close)' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _fy FROM public.fiscal_years WHERE id = _id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Exercice introuvable' USING ERRCODE = '22023'; END IF;
  IF _fy.status <> 'open' THEN
    RAISE EXCEPTION 'Seul un exercice ouvert se clôture (% est %)', _fy.code, _fy.status USING ERRCODE = 'QG003';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fiscal_years WHERE tenant_id = _tenant AND start_date < _fy.start_date AND status <> 'closed') THEN
    RAISE EXCEPTION 'Clôturez d''abord les exercices antérieurs' USING ERRCODE = 'QG003';
  END IF;
  SELECT count(*) INTO _ouvertes
    FROM public.fiscal_periods p CROSS JOIN public.fiscal_modules m
   WHERE p.fiscal_year_id = _id
     AND NOT EXISTS (SELECT 1 FROM public.period_locks l WHERE l.tenant_id = _tenant AND l.period = p.code
                       AND l.module = m.code AND l.status = 'closed');
  IF _ouvertes > 0 THEN
    RAISE EXCEPTION 'L''exercice % a encore % période(s) ouverte(s), tous modules confondus', _fy.code, _ouvertes
      USING ERRCODE = 'QG003';
  END IF;
  IF EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.tenant_id = _tenant AND e.status = 'draft'
                AND e.entry_date BETWEEN _fy.start_date AND _fy.end_date) THEN
    RAISE EXCEPTION 'L''exercice % contient des écritures en brouillon : comptabilisez-les ou supprimez-les avant la clôture', _fy.code
      USING ERRCODE = 'QG003';
  END IF;

  SELECT COALESCE((SELECT s.post_result_entry FROM public.fiscal_close_settings s WHERE s.tenant_id = _tenant), true) INTO _post;
  SELECT COALESCE(-sum(balance), 0) INTO _result FROM public.fiscal_year_management_balances(_id);
  IF _post AND EXISTS (SELECT 1 FROM public.fiscal_year_management_balances(_id)) THEN
    INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
    VALUES (_tenant, 'CLO-' || _fy.code || CASE WHEN _fy.reopen_count > 0 THEN '-' || (_fy.reopen_count + 1) ELSE '' END, _fy.end_date, 'Détermination du résultat de l''exercice ' || _fy.code, 'year_end_result', 'draft', auth.uid())
    RETURNING id INTO _entry;
    FOR _r IN SELECT * FROM public.fiscal_year_management_balances(_id) LOOP
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry, _r.account_id, CASE WHEN _r.balance < 0 THEN -_r.balance ELSE 0 END, CASE WHEN _r.balance > 0 THEN _r.balance ELSE 0 END,
              'Solde du compte ' || _r.account_code || ' — clôture ' || _fy.code);
    END LOOP;
    IF _result > 0 THEN
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry, public.require_posting_account(_tenant, 'YEAR_RESULT_PROFIT'), 0, _result, 'Résultat net de l''exercice ' || _fy.code || ' : bénéfice');
    ELSIF _result < 0 THEN
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry, public.require_posting_account(_tenant, 'YEAR_RESULT_LOSS'), -_result, 0, 'Résultat net de l''exercice ' || _fy.code || ' : perte');
    END IF;
    PERFORM set_config('qerp.year_end_close', _tenant::text || ':' || _fy.end_date::text, true);
    UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
    PERFORM set_config('qerp.year_end_close', '', true);
  END IF;

  UPDATE public.fiscal_years SET status = 'closed', closed_at = now(), closed_by = auth.uid(), result_amount = _result, result_entry_id = _entry
   WHERE id = _id;
  INSERT INTO public.fiscal_calendar_audit (tenant_id, actor_id, action, fiscal_year_code, reason)
  VALUES (_tenant, auth.uid(), 'fiscal_year_closed', _fy.code,
          'Résultat ' || to_char(_result, 'FM999G999G999G990D00') || CASE WHEN _entry IS NULL THEN ' (sans écriture de détermination)' ELSE '' END);
END $function$;

CREATE FUNCTION public.reopen_fiscal_year(_id uuid, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _fy public.fiscal_years%ROWTYPE;
  _src public.journal_entries%ROWTYPE;
  _new uuid;
  _motif text := nullif(btrim(coalesce(_reason, '')), '');
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'periods.reopen_year') THEN
    RAISE EXCEPTION 'Droit requis : rouvrir un exercice clôturé (periods.reopen_year)' USING ERRCODE = '42501';
  END IF;
  IF _motif IS NULL THEN RAISE EXCEPTION 'Motif obligatoire pour rouvrir un exercice' USING ERRCODE = '22023'; END IF;
  -- Même ordre de verrous que la contre-passation : le transfert d'abord, la piste d'audit ensuite.
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || _tenant::text, 0));
  SELECT * INTO _fy FROM public.fiscal_years WHERE id = _id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Exercice introuvable' USING ERRCODE = '22023'; END IF;
  IF _fy.status <> 'closed' THEN
    RAISE EXCEPTION 'L''exercice % n''est pas clôturé', _fy.code USING ERRCODE = 'QG003';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fiscal_years WHERE tenant_id = _tenant AND start_date > _fy.start_date AND status = 'closed') THEN
    RAISE EXCEPTION 'Un exercice postérieur à % est déjà clôturé : rouvrez d''abord le plus récent', _fy.code USING ERRCODE = 'QG003';
  END IF;
  IF coalesce((SELECT s.reopen_second_person FROM public.fiscal_close_settings s WHERE s.tenant_id = _tenant), true)
     AND _fy.closed_by = auth.uid() THEN
    RAISE EXCEPTION 'L''exercice % se rouvre par une autre personne que celle qui l''a clôturé', _fy.code USING ERRCODE = 'QG003';
  END IF;

  IF _fy.result_entry_id IS NOT NULL THEN
    SELECT * INTO _src FROM public.journal_entries WHERE id = _fy.result_entry_id AND tenant_id = _tenant FOR UPDATE;
    IF _src.status = 'posted' THEN
      PERFORM set_config('qerp.year_end_close', _tenant::text || ':' || _fy.end_date::text, true);
      INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
      VALUES (_tenant, 'REV-' || _src.entry_number, _fy.end_date,
              'Réouverture de l''exercice ' || _fy.code || ' : annulation de ' || _src.piece_number || ' — ' || _motif,
              'year_end_result', 'draft', auth.uid())
      RETURNING id INTO _new;
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      SELECT _new, l.account_id, l.credit, l.debit, 'Annulation : ' || coalesce(l.description, '')
        FROM public.journal_lines l WHERE l.entry_id = _src.id ORDER BY l.id;
      UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _new;
      UPDATE public.journal_entries SET status = 'reversed' WHERE id = _src.id;
      PERFORM set_config('qerp.year_end_close', '', true);
    END IF;
  END IF;

  UPDATE public.fiscal_years
     SET status = 'open', closed_at = NULL, closed_by = NULL, result_amount = NULL, result_entry_id = NULL, reopen_count = reopen_count + 1
   WHERE id = _id;
  INSERT INTO public.fiscal_calendar_audit (tenant_id, actor_id, action, fiscal_year_code, reason, details)
  VALUES (_tenant, auth.uid(), 'fiscal_year_reopened', _fy.code, _motif,
          jsonb_build_object('closed_by', _fy.closed_by, 'closed_at', _fy.closed_at, 'result_amount', _fy.result_amount,
                             'result_entry_id', _fy.result_entry_id, 'reversal_entry_id', _new));
  RETURN jsonb_build_object('fiscal_year', _fy.code, 'reversal_entry_id', _new);
END $$;
REVOKE EXECUTE ON FUNCTION public.reopen_fiscal_year(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reopen_fiscal_year(uuid, text) TO authenticated;
