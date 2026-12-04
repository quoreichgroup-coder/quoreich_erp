-- V165 — Stabilisation du moteur V162. Aucune réécriture des migrations appliquées.
-- Les wrappers publics V161/V163 restent en place ; seul leur moteur privé est remplacé.


CREATE OR REPLACE FUNCTION public.protect_posted_entry() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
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
END $$;

CREATE OR REPLACE FUNCTION public.assign_journal_batch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || NEW.tenant_id::text, 0));
  NEW.journal_code := public.journal_for_source(NEW.source);
  NEW.batch_id := public.period_batch(NEW.tenant_id, NEW.journal_code, NEW.entry_date);
  -- Écriture d'un module transféré à la demande : numéro provisoire, le définitif est attribué au transfert
  -- dans l'ordre chronologique (pas de trou). La fonction de transfert numérote ses propres écritures.
  IF current_setting('qerp.gl_transfer', true) IS DISTINCT FROM 'on' AND public.gl_transfer_deferred(NEW.tenant_id, NEW.source) THEN
    NEW.piece_number := 'ATT-' || NEW.journal_code || '-' || upper(substr(replace(NEW.id::text, '-', ''), 1, 12));
  ELSE
    NEW.piece_number := public.next_piece_number(NEW.tenant_id, NEW.journal_code, NEW.entry_date);
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.guard_gl_transfer_settings() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || NEW.tenant_id::text, 0));
  IF NEW.timing = 'on_post' AND (TG_OP = 'INSERT' OR OLD.timing = 'on_request')
     AND EXISTS (SELECT 1 FROM public.journal_entries e JOIN public.gl_transfer_sources s ON s.source = e.source
                  WHERE e.tenant_id = NEW.tenant_id AND s.module_code = NEW.module_code AND e.status = 'pending') THEN
    RAISE EXCEPTION 'Des écritures du module % attendent leur transfert : créez le lot avant de revenir au transfert à la validation.', NEW.module_code
      USING ERRCODE = 'QG040';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.reverse_journal_entry(_entry_id uuid, _reverse_date date DEFAULT CURRENT_DATE, _reason text DEFAULT 'Contre-passation'::text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _src public.journal_entries%ROWTYPE;
  _line public.journal_lines%ROWTYPE;
  _new_id uuid;
  _new_line uuid;
  _new_number text;
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _link public.gl_transfer_links%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || _tenant::text, 0));
  SELECT * INTO _src FROM public.journal_entries WHERE id = _entry_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Entry not found'; END IF;
  IF _src.tenant_id <> _tenant THEN RAISE EXCEPTION 'Tenant mismatch'; END IF;

  IF EXISTS(SELECT 1 FROM public.gl_transfer_links l WHERE l.consolidated_entry_id=_src.id) THEN
    RAISE EXCEPTION 'Écriture regroupée : annulez les pièces d''origine pour conserver la traçabilité et éviter une double contre-passation.' USING ERRCODE='QG040';
  END IF;

  IF _src.status = 'pending' THEN
    PERFORM set_config('qerp.gl_transfer', 'on', true);
    UPDATE public.journal_entries SET status = 'cancelled' WHERE id = _src.id;
    PERFORM set_config('qerp.gl_transfer', 'off', true);
    RETURN _src.id;
  END IF;

  IF _src.status = 'consolidated' THEN
    SELECT * INTO _link FROM public.gl_transfer_links WHERE source_entry_id = _src.id FOR UPDATE;
    IF _link.reversal_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Écriture % déjà contre-passée', _src.piece_number USING ERRCODE = 'QG040';
    END IF;
  ELSIF _src.status <> 'posted' THEN
    RAISE EXCEPTION 'Only posted entries can be reversed (status=%)', _src.status;
  END IF;

  _new_number := 'REV-' || _src.entry_number || '-' || to_char(now(),'YYYYMMDDHH24MISS');

  INSERT INTO public.journal_entries
    (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES
    (_src.tenant_id, _new_number, _reverse_date,
     'Reversal of '||_src.entry_number||' — '||COALESCE(_reason,''),
     'reversal', 'draft', auth.uid())
  RETURNING id INTO _new_id;

  FOR _line IN SELECT * FROM public.journal_lines WHERE entry_id = _src.id ORDER BY id LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description, cost_center, department, project)
    VALUES (_new_id, _line.account_id, _line.credit, _line.debit,
            'Reversal: '||COALESCE(_line.description,''), _line.cost_center, _line.department, _line.project)
    RETURNING id INTO _new_line;
    INSERT INTO public.journal_line_analytics (line_id, axis_id, value_id)
    SELECT _new_line, la.axis_id, la.value_id FROM public.journal_line_analytics la WHERE la.line_id = _line.id;
  END LOOP;

  UPDATE public.journal_entries
     SET status='posted', posted_by=auth.uid(), posted_at=now()
   WHERE id = _new_id;

  IF _src.status = 'consolidated' THEN
    -- Ses montants sont dans l'écriture regroupée : l'origine reste « regroupée », la contre-passation est tracée.
    UPDATE public.gl_transfer_links SET reversal_entry_id = _new_id WHERE source_entry_id = _src.id;
  ELSE
    UPDATE public.journal_entries SET status='reversed' WHERE id = _src.id;
  END IF;

  RETURN _new_id;
END; $$;


-- Shared private classifier: keep open items and fully neutralized groups detailed.
CREATE FUNCTION public.gl_transfer_candidates(_tenant uuid,_module text,_to date)
RETURNS TABLE(entry_id uuid,grouped boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH e AS (
   SELECT j.id,j.journal_code,to_char(j.entry_date,'YYYY-MM') AS period,
     CASE WHEN coalesce(t.consolidation,'none')='account_period_source' THEN j.source ELSE '' END AS source_key,
     coalesce(t.consolidation,'none')<>'none' AND NOT EXISTS (
       SELECT 1 FROM public.journal_lines l JOIN public.gl_accounts a ON a.id=l.account_id
       WHERE l.entry_id=j.id AND (a.reconcilable OR l.account_id IN (
         SELECT p.gl_account_id FROM public.tenant_posting_accounts p JOIN public.posting_roles r ON r.code=p.role_code WHERE p.tenant_id=_tenant AND r.open_items
         UNION SELECT p.gl_account_id FROM public.posting_account_set_lines p JOIN public.posting_roles r ON r.code=p.role_code WHERE p.tenant_id=_tenant AND r.open_items))) AS can_group
   FROM public.journal_entries j JOIN public.gl_transfer_sources s ON s.source=j.source
   LEFT JOIN public.gl_transfer_settings t ON t.tenant_id=j.tenant_id AND t.module_code=s.module_code
   WHERE j.tenant_id=_tenant AND j.status='pending' AND j.entry_date<=_to AND s.module_code=_module
 ), nets AS (
   SELECT e.journal_code,e.period,e.source_key,l.account_id,l.cost_center,l.department,l.project,
     coalesce((SELECT string_agg(x.axis_id::text||':'||x.value_id::text,',' ORDER BY x.axis_id) FROM public.journal_line_analytics x WHERE x.line_id=l.id),'') AS akey,
     sum(l.debit-l.credit) AS net
   FROM e JOIN public.journal_lines l ON l.entry_id=e.id WHERE e.can_group
   GROUP BY e.journal_code,e.period,e.source_key,l.account_id,l.cost_center,l.department,l.project,akey
 ) SELECT e.id,e.can_group AND EXISTS(SELECT 1 FROM nets n WHERE n.journal_code=e.journal_code
   AND n.period=e.period AND n.source_key=e.source_key AND round(n.net,2)<>0) FROM e
$$;
REVOKE ALL ON FUNCTION public.gl_transfer_candidates(uuid,text,date) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION qerp_module_internal.execute_gl_transfer(_module text, _to date, _candidates jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _set record;
  _e record;
  _g record;
  _new_batches jsonb := '{}'::jsonb;
  _batch uuid;
  _key text;
  _posted int := 0;
  _grouped int := 0;
  _cons int := 0;
  _cid uuid;
  _lid uuid;
  _l record;
BEGIN
  IF _tenant IS NULL THEN RAISE EXCEPTION 'No tenant'; END IF;
  IF NOT public.has_permission(auth.uid(), 'accounting.transfer') THEN
    RAISE EXCEPTION 'Droit requis : créer les lots du grand livre (accounting.transfer)' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.gl_transfer_modules WHERE code = _module) THEN
    RAISE EXCEPTION 'Module inconnu : %', _module USING ERRCODE = 'QG040';
  END IF;
  IF _to IS NULL OR NOT isfinite(_to) THEN RAISE EXCEPTION 'Date limite invalide' USING ERRCODE='22023'; END IF;
  -- Un transfert à la fois par société : numérotation chronologique sans croisement.
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || _tenant::text, 0));
  SELECT COALESCE(t.batch_mode, 'append') AS batch_mode, COALESCE(t.consolidation, 'none') AS consolidation INTO _set
    FROM (SELECT 1) x LEFT JOIN public.gl_transfer_settings t ON t.tenant_id = _tenant AND t.module_code = _module;

  PERFORM set_config('qerp.gl_transfer', 'on', true);

  DROP TABLE IF EXISTS pg_temp._gl_transfer_queue;
  CREATE TEMP TABLE _gl_transfer_queue (id uuid, entry_date date, created_at timestamptz, journal_code text, source text, open_items boolean) ON COMMIT DROP;
  INSERT INTO _gl_transfer_queue
  SELECT je.id,je.entry_date,je.created_at,je.journal_code,je.source,NOT c.grouped
  FROM jsonb_to_recordset(coalesce(_candidates,(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb)
    FROM public.gl_transfer_candidates(_tenant,_module,_to) x))) AS c(entry_id uuid,grouped boolean)
  JOIN public.journal_entries je ON je.id=c.entry_id JOIN public.gl_transfer_sources src ON src.source=je.source
  WHERE je.tenant_id=_tenant AND je.status='pending' AND je.entry_date<=_to AND src.module_code=_module
  FOR UPDATE OF je;

  FOR _e IN SELECT q.* FROM _gl_transfer_queue q LOOP
    PERFORM public.assert_fiscal_period_open(_tenant, _e.entry_date, 'GL');
  END LOOP;

  -- Lot cible : celui de la période, ou un nouveau lot par journal × période pour ce transfert.
  DROP TABLE IF EXISTS pg_temp._gl_transfer_batches;
  CREATE TEMP TABLE _gl_transfer_batches (journal_code text, period text, batch_id uuid) ON COMMIT DROP;
  TRUNCATE _gl_transfer_batches;
  FOR _g IN SELECT DISTINCT q.journal_code, to_char(q.entry_date, 'YYYY-MM') AS period, min(q.entry_date) AS d
              FROM _gl_transfer_queue q GROUP BY 1, 2 LOOP
    IF _set.batch_mode = 'new' THEN
      INSERT INTO public.journal_batches (tenant_id, journal_code, period, batch_number, seq)
      SELECT _tenant, _g.journal_code, _g.period, 'LOT-' || _g.journal_code || '-' || _g.period || '-' || lpad((COALESCE(max(b.seq), 0) + 1)::text, 2, '0'),
             COALESCE(max(b.seq), 0) + 1
        FROM public.journal_batches b WHERE b.tenant_id = _tenant AND b.journal_code = _g.journal_code AND b.period = _g.period
      RETURNING id INTO _batch;
    ELSE
      _batch := public.period_batch(_tenant, _g.journal_code, _g.d);
    END IF;
    INSERT INTO _gl_transfer_batches VALUES (_g.journal_code, _g.period, _batch);
  END LOOP;

  DROP TABLE IF EXISTS pg_temp._gl_transfer_jobs;
  CREATE TEMP TABLE _gl_transfer_jobs(id uuid,journal_code text,period text,source text,d date,n bigint,created_at timestamptz) ON COMMIT DROP;
  TRUNCATE _gl_transfer_jobs;
  INSERT INTO _gl_transfer_jobs
  SELECT q.id,q.journal_code,to_char(q.entry_date,'YYYY-MM'),q.source,q.entry_date,1,q.created_at
  FROM _gl_transfer_queue q WHERE _set.consolidation='none' OR q.open_items;
  IF _set.consolidation<>'none' THEN
    INSERT INTO _gl_transfer_jobs
    SELECT NULL,k.journal_code,k.period,min(k.source),max(k.entry_date),count(*),min(k.created_at)
    FROM (SELECT q.*,to_char(q.entry_date,'YYYY-MM') AS period,
      CASE WHEN _set.consolidation='account_period_source' THEN q.source ELSE '' END AS source_key
      FROM _gl_transfer_queue q WHERE NOT q.open_items) k
    GROUP BY k.journal_code,k.period,k.source_key;
  END IF;
  FOR _g IN SELECT j.* FROM _gl_transfer_jobs j ORDER BY j.d,j.created_at,j.id,j.source LOOP
    IF _g.id IS NOT NULL THEN
    UPDATE public.journal_entries
       SET status = 'posted', posted_at = now(), posted_by = COALESCE(posted_by, auth.uid()),
           batch_id = (SELECT b.batch_id FROM _gl_transfer_batches b WHERE b.journal_code = _g.journal_code AND b.period = to_char(_g.d, 'YYYY-MM')),
           piece_number = CASE WHEN piece_number LIKE 'ATT-%' THEN public.next_piece_number(_tenant, _g.journal_code, _g.d) ELSE piece_number END
     WHERE id = _g.id;
    _posted := _posted + 1;
    ELSE
      INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
      VALUES (_tenant, 'CONS-' || _g.journal_code || '-' || _g.period || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)), _g.d,
              format('Regroupement de %s pièce(s) — module %s, période %s', _g.n, _module, _g.period), _g.source, 'draft', auth.uid())
      RETURNING id INTO _cid;
      UPDATE public.journal_entries SET batch_id = (SELECT b.batch_id FROM _gl_transfer_batches b WHERE b.journal_code = _g.journal_code AND b.period = _g.period)
       WHERE id = _cid;
      FOR _l IN
        WITH src AS (
          SELECT q.id FROM _gl_transfer_queue q
           WHERE NOT q.open_items AND q.journal_code = _g.journal_code AND to_char(q.entry_date, 'YYYY-MM') = _g.period
             AND (_set.consolidation <> 'account_period_source' OR q.source = _g.source)
        ), li AS (
          SELECT l.id, l.account_id, l.cost_center, l.department, l.project, l.debit - l.credit AS net,
                 COALESCE((SELECT string_agg(la.axis_id::text || ':' || la.value_id::text, ',' ORDER BY la.axis_id) FROM public.journal_line_analytics la WHERE la.line_id = l.id), '') AS akey
            FROM public.journal_lines l JOIN src ON src.id = l.entry_id
        )
        SELECT li.account_id, li.cost_center, li.department, li.project, li.akey, sum(li.net) AS net, min(li.id::text)::uuid AS sample_line
          FROM li GROUP BY li.account_id, li.cost_center, li.department, li.project, li.akey HAVING round(sum(li.net), 2) <> 0
      LOOP
        INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description, cost_center, department, project)
        VALUES (_cid, _l.account_id, GREATEST(_l.net, 0), GREATEST(-_l.net, 0), format('Regroupement %s %s', _g.journal_code, _g.period), _l.cost_center, _l.department, _l.project)
        RETURNING id INTO _lid;
        INSERT INTO public.journal_line_analytics (line_id, axis_id, value_id)
        SELECT _lid, la.axis_id, la.value_id FROM public.journal_line_analytics la WHERE la.line_id = _l.sample_line;
      END LOOP;
      UPDATE public.journal_entries SET status = 'posted', posted_at = now(), posted_by = auth.uid() WHERE id = _cid;
      INSERT INTO public.gl_transfer_links (consolidated_entry_id, source_entry_id, tenant_id)
      SELECT _cid, q.id, _tenant FROM _gl_transfer_queue q
       WHERE NOT q.open_items AND q.journal_code = _g.journal_code AND to_char(q.entry_date, 'YYYY-MM') = _g.period
         AND (_set.consolidation <> 'account_period_source' OR q.source = _g.source);
      UPDATE public.journal_entries SET status = 'consolidated'
       WHERE id IN (SELECT source_entry_id FROM public.gl_transfer_links WHERE consolidated_entry_id = _cid);
      _cons := _cons + 1;
      _grouped := _grouped + _g.n;
    END IF;
  END LOOP;

  PERFORM set_config('qerp.gl_transfer', 'off', true);
  RETURN jsonb_build_object('module', _module, 'to', _to, 'posted', _posted, 'grouped', _grouped, 'consolidated_entries', _cons,
    'batches', (SELECT COALESCE(jsonb_agg(jsonb_build_object('journal', b.journal_code, 'period', b.period, 'batch', jb.batch_number)), '[]'::jsonb)
                  FROM _gl_transfer_batches b JOIN public.journal_batches jb ON jb.id = b.batch_id));
END $$;

-- All closure paths, including fiscal calendar and year close, share this guard.
CREATE FUNCTION public.guard_gl_pending_close() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.status <> 'closed' THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || NEW.tenant_id::text,0));
  IF TG_TABLE_NAME='period_locks' THEN
    IF NEW.module='GL' AND EXISTS(SELECT 1 FROM public.journal_entries e WHERE e.tenant_id=NEW.tenant_id
      AND e.status='pending' AND to_char(e.entry_date,'YYYY-MM')=NEW.period) THEN
      RAISE EXCEPTION 'Clôture refusée : des écritures attendent leur passage au grand livre.' USING ERRCODE='QG040';
    END IF;
  ELSE
    IF EXISTS(SELECT 1 FROM public.journal_entries e WHERE e.tenant_id=NEW.tenant_id AND e.status='pending'
      AND e.entry_date BETWEEN NEW.start_date AND NEW.end_date) THEN
      RAISE EXCEPTION 'Clôture refusée : des écritures attendent leur passage au grand livre.' USING ERRCODE='QG040';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_gl_pending_close BEFORE INSERT OR UPDATE OF status ON public.period_locks
FOR EACH ROW EXECUTE FUNCTION public.guard_gl_pending_close();
CREATE TRIGGER trg_gl_pending_year_close BEFORE UPDATE OF status ON public.fiscal_years
FOR EACH ROW EXECUTE FUNCTION public.guard_gl_pending_close();
REVOKE ALL ON FUNCTION public.guard_gl_pending_close() FROM PUBLIC,anon,authenticated;

-- Analytic allocations are as immutable as their pending/cancelled/consolidated parent.
DO $migration$
DECLARE d text;
BEGIN
  d:=pg_get_functiondef('public.guard_journal_line_analytics()'::regprocedure);
  IF position('''posted'', ''reversed''' IN d)=0 THEN RAISE EXCEPTION 'Unexpected analytic guard'; END IF;
  EXECUTE replace(d,'''posted'', ''reversed''','''posted'', ''reversed'', ''pending'', ''consolidated'', ''cancelled''');
END $migration$;

CREATE FUNCTION public.require_gl_transfer_access(_module text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); m text;
BEGIN
  IF t IS NULL OR NOT public.has_permission(auth.uid(),'accounting.transfer') THEN
    RAISE EXCEPTION 'Droit requis : passage au grand livre (accounting.transfer)' USING ERRCODE='42501'; END IF;
  SELECT CASE code WHEN 'PURCHASING' THEN 'Procurement' WHEN 'INVENTORY' THEN 'Inventory'
    WHEN 'TREASURY' THEN 'Treasury' WHEN 'EXPENSES' THEN 'Expenses' WHEN 'PAYROLL' THEN 'HR'
    WHEN 'ASSETS' THEN 'FixedAssets' ELSE code END INTO m FROM public.gl_transfer_modules WHERE code=_module;
  IF m IS NULL THEN RAISE EXCEPTION 'Module inconnu' USING ERRCODE='22023'; END IF;
  PERFORM public.require_company_module('GL');
  PERFORM public.require_company_module(m);
  RETURN t;
END $$;
REVOKE ALL ON FUNCTION public.require_gl_transfer_access(text) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.gl_transfer_configuration(_module text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE t uuid:=public.require_gl_transfer_access(_module); r jsonb;
BEGIN /* company_module_guard */
  SELECT jsonb_build_object('module_code',_module,'timing',coalesce(s.timing,'on_post'),
    'batch_mode',coalesce(s.batch_mode,'append'),'consolidation',coalesce(s.consolidation,'none')) INTO r
  FROM (SELECT 1) x LEFT JOIN public.gl_transfer_settings s ON s.tenant_id=t AND s.module_code=_module;
  RETURN r;
END $$;

CREATE FUNCTION public.save_gl_transfer_configuration(_module text,_values jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE t uuid:=public.require_gl_transfer_access(_module);
BEGIN /* company_module_guard */
  IF _values IS NULL OR _values->>'timing' IS NULL OR _values->>'batch_mode' IS NULL OR _values->>'consolidation' IS NULL THEN
    RAISE EXCEPTION 'Les trois réglages de transfert sont requis' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || t::text,0));
  INSERT INTO public.gl_transfer_settings(tenant_id,module_code,timing,batch_mode,consolidation)
  VALUES(t,_module,_values->>'timing',_values->>'batch_mode',_values->>'consolidation')
  ON CONFLICT(tenant_id,module_code) DO UPDATE SET timing=excluded.timing,batch_mode=excluded.batch_mode,consolidation=excluded.consolidation;
  RETURN public.gl_transfer_configuration(_module);
END $$;

-- One JSON document avoids the PostgREST set-returning row cap. Each row corresponds to a future GL line.
CREATE FUNCTION public.gl_transfer_snapshot(_module text,_to date DEFAULT current_date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE t uuid:=public.require_gl_transfer_access(_module); cfg jsonb; entries jsonb; rows jsonb; candidates jsonb;
BEGIN /* company_module_guard */
  IF _to IS NULL OR NOT isfinite(_to) THEN RAISE EXCEPTION 'Date limite invalide' USING ERRCODE='22023'; END IF;
  cfg:=public.gl_transfer_configuration(_module);
  SELECT coalesce(jsonb_agg(to_jsonb(e) || jsonb_build_object('lines',(
    SELECT coalesce(jsonb_agg(to_jsonb(l) || jsonb_build_object('analytics',(
      SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.axis_id),'[]'::jsonb) FROM public.journal_line_analytics a WHERE a.line_id=l.id)) ORDER BY l.id),'[]'::jsonb)
      FROM public.journal_lines l WHERE l.entry_id=e.id)) ORDER BY e.entry_date,e.created_at,e.id),'[]'::jsonb) INTO entries
  FROM public.journal_entries e JOIN public.gl_transfer_sources s ON s.source=e.source
  WHERE e.tenant_id=t AND e.status='pending' AND e.entry_date<=_to AND s.module_code=_module;
  WITH e AS (
    SELECT j.*,c.grouped FROM public.gl_transfer_candidates(t,_module,_to) c
    JOIN public.journal_entries j ON j.id=c.entry_id
  ), li AS (
    SELECT e.id,e.journal_code,to_char(e.entry_date,'YYYY-MM') AS period,e.grouped,
      CASE WHEN NOT e.grouped THEN e.id::text WHEN cfg->>'consolidation'='account_period_source' THEN e.source ELSE '' END AS group_key,
      l.account_id,a.code AS account_code,a.name AS account_name,l.cost_center,l.department,l.project,l.debit,l.credit,
      coalesce((SELECT jsonb_agg(jsonb_build_object('axis_id',x.axis_id,'value_id',x.value_id,
        'axis_label',a.code||' · '||a.name,'value_label',v.code||' · '||v.name) ORDER BY x.axis_id)
        FROM public.journal_line_analytics x JOIN public.analytic_axes a ON a.id=x.axis_id
        JOIN public.analytic_values v ON v.id=x.value_id WHERE x.line_id=l.id),'[]'::jsonb) AS analytics
    FROM e JOIN public.journal_lines l ON l.entry_id=e.id JOIN public.gl_accounts a ON a.id=l.account_id
  ), grouped AS (
    SELECT li.journal_code,li.period,li.grouped,li.group_key,li.account_id,li.account_code,li.account_name,
      li.cost_center,li.department,li.project,li.analytics,count(DISTINCT li.id) AS entry_count,
      CASE WHEN li.grouped THEN greatest(sum(li.debit-li.credit),0) ELSE sum(li.debit) END AS debit,
      CASE WHEN li.grouped THEN greatest(sum(li.credit-li.debit),0) ELSE sum(li.credit) END AS credit
    FROM li GROUP BY li.journal_code,li.period,li.grouped,li.group_key,li.account_id,li.account_code,li.account_name,
      li.cost_center,li.department,li.project,li.analytics
    HAVING NOT li.grouped OR round(sum(li.debit-li.credit),2)<>0
  ) SELECT coalesce(jsonb_agg(to_jsonb(g) ORDER BY g.period,g.journal_code,g.group_key,g.account_code,g.cost_center,g.department,g.project,g.analytics),'[]'::jsonb) INTO rows FROM grouped g;
  SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.entry_id),'[]'::jsonb) INTO candidates FROM public.gl_transfer_candidates(t,_module,_to) c;
  RETURN jsonb_build_object('module_code',_module,'to',_to,'settings',cfg,'candidates',candidates,'entry_count',jsonb_array_length(entries),
    'token',md5(jsonb_build_array(t,_module,_to,cfg,entries,rows,candidates)::text),'rows',rows);
END $$;

CREATE FUNCTION public.transfer_gl_snapshot(_module text,_to date,_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE t uuid:=public.require_gl_transfer_access(_module); snapshot jsonb;
BEGIN /* company_module_guard */
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || t::text,0));
  snapshot:=public.gl_transfer_snapshot(_module,_to);
  IF _token IS NULL OR _token IS DISTINCT FROM snapshot->>'token' THEN
    RAISE EXCEPTION 'Les écritures ou les réglages ont changé. Relancez la simulation avant de confirmer.' USING ERRCODE='QG040'; END IF;
  RETURN qerp_module_internal.execute_gl_transfer(_module,_to,snapshot->'candidates');
END $$;
REVOKE ALL ON FUNCTION public.gl_transfer_configuration(text),public.save_gl_transfer_configuration(text,jsonb),
  public.gl_transfer_snapshot(text,date),public.transfer_gl_snapshot(text,date,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.gl_transfer_configuration(text),public.save_gl_transfer_configuration(text,jsonb),
  public.gl_transfer_snapshot(text,date),public.transfer_gl_snapshot(text,date,text) TO authenticated;

-- Preserve the public activation wrapper, including the requested source module.
CREATE OR REPLACE FUNCTION public.create_gl_batch(_module text,_to date DEFAULT current_date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  /* company_module_guard */
  PERFORM public.require_gl_transfer_access(_module);
  RETURN qerp_module_internal.create_gl_batch(_module,_to);
END $$;

-- Settings are changed through the serialized RPC only (avoid row/advisory lock inversion).
REVOKE INSERT,UPDATE,DELETE ON public.gl_transfer_settings FROM PUBLIC,anon,authenticated;
-- Keep both old and new parents protected; INSERT cannot extend an immutable entry.
CREATE OR REPLACE FUNCTION public.protect_posted_lines() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE s text;
BEGIN
  IF TG_OP='UPDATE' AND NEW.entry_id IS DISTINCT FROM OLD.entry_id AND EXISTS(
    SELECT 1 FROM public.journal_entries e WHERE e.id=OLD.entry_id AND e.status IN ('posted','reversed','pending','consolidated','cancelled')) THEN
    RAISE EXCEPTION 'Une ligne comptable figée ne peut pas changer de pièce' USING ERRCODE='QG040';
  END IF;
  SELECT status INTO s FROM public.journal_entries WHERE id=coalesce(NEW.entry_id,OLD.entry_id);
  IF s IN ('posted','reversed','pending','consolidated','cancelled') THEN
    IF TG_OP='UPDATE' AND current_user NOT IN ('authenticated','anon','qerp_api')
      AND (NEW.entry_id,NEW.account_id,NEW.debit,NEW.credit,NEW.description,NEW.cost_center,NEW.department,NEW.project)
      IS NOT DISTINCT FROM (OLD.entry_id,OLD.account_id,OLD.debit,OLD.credit,OLD.description,OLD.cost_center,OLD.department,OLD.project) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Une ligne comptable figée ne peut pas être ajoutée, modifiée ou supprimée' USING ERRCODE='QG040';
  END IF;
  RETURN coalesce(NEW,OLD);
END $$;
DROP TRIGGER trg_protect_posted_lines ON public.journal_lines;
CREATE TRIGGER trg_protect_posted_lines BEFORE INSERT OR UPDATE OR DELETE ON public.journal_lines
FOR EACH ROW EXECUTE FUNCTION public.protect_posted_lines();

CREATE OR REPLACE FUNCTION public.guard_journal_line_analytics() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE e public.journal_entries%ROWTYPE;
BEGIN
  IF TG_OP='UPDATE' AND NEW.line_id IS DISTINCT FROM OLD.line_id AND EXISTS(
    SELECT 1 FROM public.journal_lines l JOIN public.journal_entries j ON j.id=l.entry_id
    WHERE l.id=OLD.line_id AND j.status IN ('posted','reversed','pending','consolidated','cancelled')) THEN
    RAISE EXCEPTION 'Imputation analytique figée : changement de ligne interdit' USING ERRCODE='QG002';
  END IF;
  SELECT j.* INTO e FROM public.journal_lines l JOIN public.journal_entries j ON j.id=l.entry_id WHERE l.id=coalesce(NEW.line_id,OLD.line_id);
  IF e.status IN ('posted','reversed','pending','consolidated','cancelled') THEN
    RAISE EXCEPTION 'Imputation analytique figée : contre-passer pour corriger' USING ERRCODE='QG002'; END IF;
  IF TG_OP<>'DELETE' AND NOT EXISTS(SELECT 1 FROM public.analytic_axes a WHERE a.id=NEW.axis_id AND a.tenant_id=e.tenant_id) THEN
    RAISE EXCEPTION 'Axe analytique inconnu dans la société' USING ERRCODE='23503'; END IF;
  RETURN coalesce(NEW,OLD);
END $$;

-- Legacy calls use the same engine; preview-confirmed calls supply their captured classification.
CREATE OR REPLACE FUNCTION qerp_module_internal.create_gl_batch(_module text,_to date DEFAULT current_date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN RETURN qerp_module_internal.execute_gl_transfer(_module,_to,NULL); END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.execute_gl_transfer(text,date,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Detail remains readable through caller RLS, restricted to the current company on both sides.
CREATE FUNCTION public.gl_transfer_origins(_entry_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'entry_number',e.entry_number,'piece_number',e.piece_number,
    'entry_date',e.entry_date,'description',e.description,'source',e.source,'status',e.status,
    'reversal_entry_id',x.reversal_entry_id,'lines',(
      SELECT coalesce(jsonb_agg(jsonb_build_object('account_code',a.code,'account_name',a.name,
        'debit',l.debit,'credit',l.credit,'description',l.description) ORDER BY a.code,l.id),'[]'::jsonb)
      FROM public.journal_lines l JOIN public.gl_accounts a ON a.id=l.account_id AND a.tenant_id=e.tenant_id WHERE l.entry_id=e.id))
    ORDER BY e.entry_date,e.created_at,e.id),'[]'::jsonb)
  FROM public.gl_transfer_links x JOIN public.journal_entries e ON e.id=x.source_entry_id
  JOIN public.journal_entries parent ON parent.id=x.consolidated_entry_id
  WHERE x.consolidated_entry_id=_entry_id AND x.tenant_id=public.get_user_tenant_id(auth.uid())
    AND e.tenant_id=x.tenant_id AND parent.tenant_id=x.tenant_id
$$;
REVOKE ALL ON FUNCTION public.gl_transfer_origins(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.gl_transfer_origins(uuid) TO authenticated;
