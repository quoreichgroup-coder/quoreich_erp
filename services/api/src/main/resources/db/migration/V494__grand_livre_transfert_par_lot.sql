-- V494 : passage au grand livre d'un lot, de plusieurs lots ou d'écritures choisies (audit 66, L2), et
-- comptabilisation groupée des écritures manuelles en brouillon.
-- Le transfert lui-même ne change pas : execute_gl_transfer donne les pièces, les lots et les regroupements. Seul le
-- choix des écritures est nouveau ; sans choix, la simulation et le transfert par module rendent ce qu'ils rendaient.

-- ─── Candidats et simulation, limités aux écritures choisies (NULL = toutes) ───
-- Le regroupement est calculé sur la seule sélection : des écritures qui se compensent dans le module entier
-- peuvent ne pas se compenser dans la sélection, et l'inverse.
CREATE FUNCTION qerp_module_internal.gl_transfer_candidates(_tenant uuid, _module text, _to date, _entries uuid[])
 RETURNS TABLE(entry_id uuid, grouped boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$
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
     AND (_entries IS NULL OR j.id=ANY(_entries))
 ), nets AS (
   SELECT e.journal_code,e.period,e.source_key,l.account_id,l.cost_center,l.department,l.project,
     coalesce((SELECT string_agg(x.axis_id::text||':'||x.value_id::text,',' ORDER BY x.axis_id) FROM public.journal_line_analytics x WHERE x.line_id=l.id),'') AS akey,
     sum(l.debit-l.credit) AS net
   FROM e JOIN public.journal_lines l ON l.entry_id=e.id WHERE e.can_group
   GROUP BY e.journal_code,e.period,e.source_key,l.account_id,l.cost_center,l.department,l.project,akey
 ) SELECT e.id,e.can_group AND EXISTS(SELECT 1 FROM nets n WHERE n.journal_code=e.journal_code
   AND n.period=e.period AND n.source_key=e.source_key AND round(n.net,2)<>0) FROM e
$function$;

CREATE OR REPLACE FUNCTION public.gl_transfer_candidates(_tenant uuid, _module text, _to date)
 RETURNS TABLE(entry_id uuid, grouped boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$ SELECT c.entry_id, c.grouped FROM qerp_module_internal.gl_transfer_candidates(_tenant,_module,_to,NULL) c $function$;

-- Corps de gl_transfer_snapshot (V165) ; les droits et le module actif sont contrôlés par les fonctions publiques.
CREATE FUNCTION qerp_module_internal.gl_transfer_snapshot(t uuid, _module text, _to date, _entries uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE cfg jsonb; entries jsonb; rows jsonb; candidates jsonb;
BEGIN
  IF _to IS NULL OR NOT isfinite(_to) THEN RAISE EXCEPTION 'Date limite invalide' USING ERRCODE='22023'; END IF;
  cfg:=public.gl_transfer_configuration(_module);
  SELECT coalesce(jsonb_agg(to_jsonb(e) || jsonb_build_object('lines',(
    SELECT coalesce(jsonb_agg(to_jsonb(l) || jsonb_build_object('analytics',(
      SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.axis_id),'[]'::jsonb) FROM public.journal_line_analytics a WHERE a.line_id=l.id)) ORDER BY l.id),'[]'::jsonb)
      FROM public.journal_lines l WHERE l.entry_id=e.id)) ORDER BY e.entry_date,e.created_at,e.id),'[]'::jsonb) INTO entries
  FROM public.journal_entries e JOIN public.gl_transfer_sources s ON s.source=e.source
  WHERE e.tenant_id=t AND e.status='pending' AND e.entry_date<=_to AND s.module_code=_module AND (_entries IS NULL OR e.id=ANY(_entries));
  WITH e AS (
    SELECT j.*,c.grouped FROM qerp_module_internal.gl_transfer_candidates(t,_module,_to,_entries) c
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
  SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.entry_id),'[]'::jsonb) INTO candidates FROM qerp_module_internal.gl_transfer_candidates(t,_module,_to,_entries) c;
  RETURN jsonb_build_object('module_code',_module,'to',_to,'settings',cfg,'candidates',candidates,'entry_count',jsonb_array_length(entries),
    'token',md5(jsonb_build_array(t,_module,_to,cfg,entries,rows,candidates)::text),'rows',rows);
END $function$;

CREATE OR REPLACE FUNCTION public.gl_transfer_snapshot(_module text, _to date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE t uuid:=public.require_gl_transfer_access(_module);
BEGIN /* company_module_guard */
  RETURN qerp_module_internal.gl_transfer_snapshot(t,_module,_to,NULL);
END $function$;

-- ─── Une sélection : écritures choisies, et écritures en attente des lots choisis ───
-- Le module de chaque écriture vient de son origine : un lot de banque réunit encaissements, règlements et trésorerie.
CREATE FUNCTION qerp_module_internal.gl_transfer_selection(t uuid, _entries uuid[], _batches uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE ids uuid[]; m record; parts jsonb:='[]'::jsonb; older jsonb; s jsonb;
BEGIN
  SELECT array_agg(j.id ORDER BY j.id) INTO ids
    FROM public.journal_entries j JOIN public.gl_transfer_sources s ON s.source=j.source
   WHERE j.tenant_id=t AND j.status='pending' AND (j.id=ANY(coalesce(_entries,'{}')) OR j.batch_id=ANY(coalesce(_batches,'{}')));
  -- Une écriture choisie qui n'attend plus (transférée, annulée, autre société) : la sélection affichée est périmée.
  IF EXISTS (SELECT 1 FROM unnest(_entries) x WHERE x IS NULL OR x<>ALL(coalesce(ids,'{}'))) THEN
    RAISE EXCEPTION 'Une écriture choisie n''est plus en attente de transfert. Rafraîchissez la liste.' USING ERRCODE='QG040'; END IF;
  IF ids IS NULL THEN RAISE EXCEPTION 'Aucune écriture en attente de transfert dans cette sélection' USING ERRCODE='QG040'; END IF;
  FOR m IN SELECT s.module_code AS code, array_agg(j.id ORDER BY j.id) AS ids, max(j.entry_date) AS last_date
             FROM public.journal_entries j JOIN public.gl_transfer_sources s ON s.source=j.source
            WHERE j.id=ANY(ids) GROUP BY s.module_code ORDER BY min(j.entry_date), s.module_code LOOP
    PERFORM public.require_gl_transfer_access(m.code);
    parts:=parts||jsonb_build_array(qerp_module_internal.gl_transfer_snapshot(t,m.code,m.last_date,m.ids));
  END LOOP;
  -- Écritures plus anciennes du même journal et de la même année laissées en attente : elles recevront un numéro de
  -- pièce plus grand, sans trou. L'écran le dit avant la confirmation.
  SELECT jsonb_build_object('count',count(*),'oldest',min(p.entry_date)) INTO older FROM public.journal_entries p
   WHERE p.tenant_id=t AND p.status='pending' AND p.id<>ALL(ids) AND EXISTS (SELECT 1 FROM public.journal_entries c
     WHERE c.id=ANY(ids) AND c.journal_code=p.journal_code AND extract(year FROM c.entry_date)=extract(year FROM p.entry_date) AND c.entry_date>p.entry_date);
  SELECT jsonb_build_object('to',max(p.value->>'to'),'entry_count',cardinality(ids),'modules',jsonb_agg(p.value->'module_code' ORDER BY p.ordinality),
           'token',md5(string_agg(p.value->>'token','|' ORDER BY p.ordinality)),
           'rows',(SELECT coalesce(jsonb_agg(r.value ORDER BY q.ordinality,r.ordinality),'[]'::jsonb) FROM jsonb_array_elements(parts) WITH ORDINALITY q,
                     jsonb_array_elements(q.value->'rows') WITH ORDINALITY r))
    INTO s FROM jsonb_array_elements(parts) WITH ORDINALITY p;
  RETURN s||jsonb_build_object('older',older,'parts',parts);
END $function$;

CREATE FUNCTION public.gl_transfer_selection_snapshot(_entries uuid[] DEFAULT NULL, _batches uuid[] DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid());
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('GL');
  IF t IS NULL OR NOT public.has_permission(auth.uid(),'accounting.transfer') THEN
    RAISE EXCEPTION 'Droit requis : passage au grand livre (accounting.transfer)' USING ERRCODE='42501'; END IF;
  RETURN qerp_module_internal.gl_transfer_selection(t,_entries,_batches)-'parts';
END $function$;

-- Tout ou rien : une période close ou un module inactif refuse l'ensemble, et rien n'est transféré.
CREATE FUNCTION public.transfer_gl_selection(_token text, _entries uuid[] DEFAULT NULL, _batches uuid[] DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); s jsonb; p jsonb; r jsonb; posted int:=0; grouped int:=0; cons int:=0; batches jsonb:='[]'::jsonb;
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('GL');
  IF t IS NULL OR NOT public.has_permission(auth.uid(),'accounting.transfer') THEN
    RAISE EXCEPTION 'Droit requis : passage au grand livre (accounting.transfer)' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || t::text,0));
  s:=qerp_module_internal.gl_transfer_selection(t,_entries,_batches);
  IF _token IS NULL OR _token IS DISTINCT FROM s->>'token' THEN
    RAISE EXCEPTION 'Les écritures ou les réglages ont changé. Relancez la simulation avant de confirmer.' USING ERRCODE='QG040'; END IF;
  FOR p IN SELECT value FROM jsonb_array_elements(s->'parts') LOOP
    r:=qerp_module_internal.execute_gl_transfer(p->>'module_code',(p->>'to')::date,p->'candidates');
    posted:=posted+(r->>'posted')::int; grouped:=grouped+(r->>'grouped')::int; cons:=cons+(r->>'consolidated_entries')::int;
    batches:=batches||(r->'batches');
  END LOOP;
  RETURN jsonb_build_object('posted',posted,'grouped',grouped,'consolidated_entries',cons,
    'batches',(SELECT coalesce(jsonb_agg(DISTINCT value),'[]'::jsonb) FROM jsonb_array_elements(batches)));
END $function$;

-- ─── Écritures manuelles en brouillon : comptabiliser une sélection ───
-- Même geste que « Comptabiliser » à la saisie : au-dessus du seuil d'approbation, l'écriture est soumise à une autre
-- personne au lieu d'être comptabilisée. Un refus métier laisse son écriture en brouillon et n'arrête pas les autres.
-- Exécutée avec les droits de l'appelant : la garde d'approbation (V361) et la RLS restent actives.
CREATE FUNCTION public.post_manual_journal_entries(_entries uuid[], _simulate boolean DEFAULT false)
 RETURNS TABLE(entry_id uuid, entry_number text, outcome text, code text, message text)
 LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$ /* company_module_guard : company_module_active */
DECLARE _i record; _tenant uuid := public.get_user_tenant_id(auth.uid()); _seen int := 0;
BEGIN
  IF public.company_module_active('GL') IS NOT TRUE THEN
    RAISE EXCEPTION 'module_inactive: activez le module Grand livre dans la société courante' USING ERRCODE = '42501';
  END IF;
  IF _tenant IS NULL OR NOT (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)) THEN
    RAISE EXCEPTION 'Droit requis : saisie des écritures (administrateur ou comptable)' USING ERRCODE = '42501';
  END IF;
  FOR _i IN SELECT e.id, e.entry_number AS n, e.source AS src, e.status AS st FROM public.journal_entries e
             WHERE e.tenant_id = _tenant AND e.id = ANY (_entries) ORDER BY e.entry_date, e.created_at, e.id FOR UPDATE LOOP
    _seen := _seen + 1;
    entry_id := _i.id; entry_number := _i.n; outcome := 'refused'; code := NULL; message := NULL;
    BEGIN
      IF _i.src <> 'manual' OR _i.st <> 'draft' THEN
        RAISE EXCEPTION 'Écriture % : seul un brouillon d''écriture manuelle se comptabilise ici', _i.n USING ERRCODE = 'QG043';
      END IF;
      IF public.manual_entry_needs_approval(_i.id) THEN
        PERFORM public.submit_journal_entry(_i.id);
        outcome := 'submitted';
      ELSE
        UPDATE public.journal_entries e SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE e.id = _i.id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Comptabilisation refusée : droit insuffisant' USING ERRCODE = '42501'; END IF;
        outcome := 'posted';
      END IF;
      IF _simulate THEN RAISE EXCEPTION 'simulation' USING ERRCODE = 'QG07S'; END IF;
    EXCEPTION WHEN OTHERS THEN
      IF SQLSTATE = 'QG07S' THEN NULL;
      ELSIF SQLSTATE LIKE 'QG%' OR SQLSTATE = 'P0001' OR left(SQLSTATE, 2) IN ('22', '23') THEN
        outcome := 'refused'; code := SQLSTATE; message := SQLERRM;
      ELSE RAISE;
      END IF;
    END;
    RETURN NEXT;
  END LOOP;
  IF _seen = 0 OR _seen <> (SELECT count(DISTINCT x) FROM unnest(_entries) x) THEN
    RAISE EXCEPTION 'Écriture introuvable dans la société' USING ERRCODE = 'QG043';
  END IF;
END $function$;

REVOKE ALL ON FUNCTION qerp_module_internal.gl_transfer_candidates(uuid, text, date, uuid[]), qerp_module_internal.gl_transfer_snapshot(uuid, text, date, uuid[]),
  qerp_module_internal.gl_transfer_selection(uuid, uuid[], uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.gl_transfer_selection_snapshot(uuid[], uuid[]), public.transfer_gl_selection(text, uuid[], uuid[]),
  public.post_manual_journal_entries(uuid[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_transfer_selection_snapshot(uuid[], uuid[]), public.transfer_gl_selection(text, uuid[], uuid[]),
  public.post_manual_journal_entries(uuid[], boolean) TO authenticated;
