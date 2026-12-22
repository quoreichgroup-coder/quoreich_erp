-- V382 : Production, en-cours de fabrication à la fin de la période (audit 49, décision D-EX-3).
--
-- Pendant la période, les sorties de composants passent en charge (variation de stock) et l'entrée du
-- produit fini en stock ; aucune écriture d'en-cours n'est passée au fil de l'eau. À une date de fin de
-- période, post_wip valorise chaque ordre lancé, terminé ou clôturé après cette date :
--   en-cours = sorties − retours + activité confirmée − entrées, mouvements datés jusqu'à cette date ;
-- puis passe UNE écriture OD (DR PRODUCTION_WIP / CR PRODUCTION_WIP_VARIATION, par jeu de comptes de
-- l'article fabriqué), contre-passée le lendemain. Une seule comptabilisation par date et par société.
-- Rôles : SYSCOHADA 341 « Produits en cours » / 734 « Variations des stocks de produits en cours » ;
-- PCG 331 / 7133. Aucun compte n'est cherché par son numéro : absence de rôle = refus QG001.

-- 1. Rôles de comptabilisation.
INSERT INTO public.posting_roles (code, label, module, description, expected_prefixes) VALUES
  ('PRODUCTION_WIP', 'En-cours de production', 'STK', 'Valeur des ordres de fabrication non terminés à la fin de la période', ARRAY['34']),
  ('PRODUCTION_WIP_VARIATION', 'Variation des en-cours de production', 'STK', 'Contrepartie de l''en-cours de fin de période', ARRAY['734'])
ON CONFLICT (code) DO NOTHING;

DO $mig$
DECLARE fw text; rec record;
BEGIN
 FOR rec IN SELECT * FROM (VALUES
   ('SYSCOHADA_REVISE','PRODUCTION_WIP','341','Produits en cours','asset',ARRAY['34']),
   ('SYSCOHADA_REVISE','PRODUCTION_WIP_VARIATION','734','Variations des stocks de produits en cours','revenue',ARRAY['734']),
   ('PCG_FR','PRODUCTION_WIP','331','Produits en cours','asset',ARRAY['33']),
   ('PCG_FR','PRODUCTION_WIP_VARIATION','7133','Variation des en-cours de production de biens','revenue',ARRAY['7133'])
 ) AS v(framework, role, code, name, account_type, prefixes)
 LOOP
  fw:=rec.framework;
  CONTINUE WHEN NOT EXISTS (SELECT 1 FROM public.accounting_frameworks WHERE code=fw);
  INSERT INTO public.framework_role_expectations (framework_code, role_code, prefixes) VALUES (fw, rec.role, rec.prefixes)
  ON CONFLICT (framework_code, role_code) DO NOTHING;
  INSERT INTO public.framework_reference_accounts (framework_code, code, name, account_type) VALUES (fw, rec.code, rec.name, rec.account_type)
  ON CONFLICT (framework_code, code) DO NOTHING;
  INSERT INTO public.accounting_framework_accounts (framework_code, code, name, account_type)
  SELECT fw, rec.code, rec.name, rec.account_type
   WHERE NOT EXISTS (SELECT 1 FROM public.accounting_framework_accounts WHERE framework_code=fw AND code=rec.code);
  INSERT INTO public.accounting_framework_role_defaults (framework_code, role_code, account_code)
  SELECT fw, rec.role, rec.code
   WHERE NOT EXISTS (SELECT 1 FROM public.accounting_framework_role_defaults WHERE framework_code=fw AND role_code=rec.role);
  INSERT INTO public.gl_accounts (tenant_id, code, name, account_type)
  SELECT s.tenant_id, rec.code, rec.name, rec.account_type FROM public.tenant_accounting_settings s WHERE s.framework_code=fw
  ON CONFLICT (tenant_id, code) DO NOTHING;
  INSERT INTO public.tenant_posting_accounts (tenant_id, role_code, gl_account_id)
  SELECT s.tenant_id, rec.role, g.id FROM public.tenant_accounting_settings s
    JOIN public.gl_accounts g ON g.tenant_id=s.tenant_id AND g.code=rec.code AND g.is_active
   WHERE s.framework_code=fw
  ON CONFLICT (tenant_id, role_code) DO NOTHING;
 END LOOP;
END $mig$;
INSERT INTO public.posting_role_set_kinds (kind, role_code, control) VALUES
  ('item','PRODUCTION_WIP',true), ('item','PRODUCTION_WIP_VARIATION',false)
ON CONFLICT DO NOTHING;

-- 2. Comptabilisations d'en-cours (une par date et par société).
CREATE TABLE public.production_wip_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 wip_date date NOT NULL,
 total numeric(22,2) NOT NULL CHECK (total>=0),
 lines jsonb NOT NULL,
 entry_id uuid, reversal_entry_id uuid,
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (tenant_id,wip_date), UNIQUE (tenant_id,id),
 CHECK ((total=0)=(entry_id IS NULL)), CHECK ((entry_id IS NULL)=(reversal_entry_id IS NULL)),
 FOREIGN KEY (entry_id) REFERENCES public.journal_entries(id),
 FOREIGN KEY (reversal_entry_id) REFERENCES public.journal_entries(id)
);
ALTER TABLE public.production_wip_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.production_wip_runs FROM PUBLIC,anon,authenticated;
CREATE POLICY company_module_read ON public.production_wip_runs AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Production')));
CREATE POLICY company_module_insert ON public.production_wip_runs AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Production')));
CREATE POLICY company_module_update ON public.production_wip_runs AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Production'))) WITH CHECK ((SELECT public.company_module_active('Production')));
CREATE POLICY company_module_delete ON public.production_wip_runs AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Production')));

-- 3. Valorisation de l'en-cours à une date : uniquement des faits datés jusqu'à cette date.
CREATE FUNCTION qerp_module_internal.pp_wip_rows(_tenant uuid,_date date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 SELECT coalesce(jsonb_agg(jsonb_build_object('order_id',w.id,'number',w.number,'item_id',w.item_id,'item_code',w.item_code,
   'item_name',w.item_name,'status',w.status,'issued',w.issued,'returned',w.returned,'activity',w.activity,'received',w.received,
   'value',w.value) ORDER BY w.number),'[]'::jsonb)
 FROM (
  SELECT o.id,o.number,o.item_id,i.code AS item_code,i.name AS item_name,o.status,m.issued,m.returned,c.activity,m.received,
   round(m.issued-m.returned+c.activity-m.received,2) AS value
  FROM public.production_orders o
  JOIN public.items i ON i.tenant_id=o.tenant_id AND i.id=o.item_id
  CROSS JOIN LATERAL (SELECT
     coalesce(sum(x.value) FILTER (WHERE x.kind='issue'),0) AS issued,
     coalesce(sum(x.value) FILTER (WHERE x.kind='return'),0) AS returned,
     coalesce(sum(x.value) FILTER (WHERE x.kind='receipt'),0) AS received
    FROM public.production_order_movements x WHERE x.tenant_id=o.tenant_id AND x.order_id=o.id AND x.movement_date<=_date) m
  CROSS JOIN LATERAL (SELECT coalesce(sum(x.activity_value),0) AS activity
    FROM public.production_order_confirmations x WHERE x.tenant_id=o.tenant_id AND x.order_id=o.id AND x.confirmation_date<=_date) c
  WHERE o.tenant_id=_tenant AND o.status IN ('released','completed','closed')
    AND (o.status<>'closed' OR o.close_date>_date)
 ) w
 WHERE w.value>0
$fn$;

-- 4. Point d'entrée : les actions d'en-cours, puis la chaîne V381 inchangée.
ALTER FUNCTION public.production_order(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_order(text,jsonb) RENAME TO pp_order_before_wip_v382;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_order_before_wip_v382(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.production_order(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid();
 day date; rows jsonb; total numeric; req uuid; payload jsonb; result jsonb; prior public.production_order_requests;
 run public.production_wip_runs; entry uuid; rev uuid; pair record;
BEGIN
 IF _action IS NULL OR _action NOT IN ('wip_preview','wip_runs','wip_post') THEN
  RETURN qerp_module_internal.pp_order_before_wip_v382(_action,_data);
 END IF;
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');

 IF _action IN ('wip_preview','wip_runs') THEN
  IF NOT (coalesce(public.has_permission(actor,'production.read'),false) OR coalesce(public.has_permission(actor,'production.manage'),false)
    OR coalesce(public.has_permission(actor,'production.close'),false)) THEN
   RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501'; END IF;
  IF _action='wip_runs' THEN
   IF _data-ARRAY['expected_tenant']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
   RETURN jsonb_build_object('tenant_id',t,'rows',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'wip_date',x.wip_date,
     'total',x.total,'orders',jsonb_array_length(x.lines),'entry_id',x.entry_id,'reversal_entry_id',x.reversal_entry_id,
     'entry_piece',je.piece_number,'reversal_piece',jr.piece_number,'created_at',x.created_at,'actor_name',p.full_name)
     ORDER BY x.wip_date DESC)
    FROM public.production_wip_runs x
    LEFT JOIN public.journal_entries je ON je.id=x.entry_id LEFT JOIN public.journal_entries jr ON jr.id=x.reversal_entry_id
    LEFT JOIN public.profiles p ON p.id=x.created_by AND p.tenant_id=t
    WHERE x.tenant_id=t),'[]'::jsonb));
  END IF;
  IF _data-ARRAY['expected_tenant','date']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  day:=qerp_module_internal.pp_iso_date(_data->>'date','Date de fin de période');
  rows:=qerp_module_internal.pp_wip_rows(t,day);
  RETURN jsonb_build_object('tenant_id',t,'date',day,'rows',rows,
   'total',coalesce((SELECT sum((r->>'value')::numeric) FROM jsonb_array_elements(rows) r),0),
   'posted',EXISTS(SELECT FROM public.production_wip_runs x WHERE x.tenant_id=t AND x.wip_date=day));
 END IF;

 -- wip_post
 IF _data-ARRAY['expected_tenant','request_id','date']<>'{}'::jsonb OR _data->>'request_id' IS NULL THEN
  RAISE EXCEPTION 'Contrat de requête invalide' USING ERRCODE='22023'; END IF;
 IF public.has_permission(actor,'production.close') IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit production.close requis' USING ERRCODE='42501'; END IF;
 req:=(_data->>'request_id')::uuid; payload:=jsonb_build_object('action',_action,'data',_data-'request_id');
 PERFORM x.id FROM public.tenants x WHERE x.id=t FOR NO KEY UPDATE;
 SELECT x.* INTO prior FROM public.production_order_requests x WHERE x.tenant_id=t AND x.actor_id=actor AND x.request_id=req;
 IF FOUND THEN
  IF prior.payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Clé de requête déjà utilisée' USING ERRCODE='22023'; END IF;
  RETURN prior.response;
 END IF;
 day:=qerp_module_internal.pp_iso_date(_data->>'date','Date de fin de période');
 IF EXISTS(SELECT FROM public.production_wip_runs x WHERE x.tenant_id=t AND x.wip_date=day) THEN
  RAISE EXCEPTION 'L''en-cours du % est déjà comptabilisé',to_char(day,'DD/MM/YYYY') USING ERRCODE='23505'; END IF;
 rows:=qerp_module_internal.pp_wip_rows(t,day);
 total:=coalesce((SELECT sum((r->>'value')::numeric) FROM jsonb_array_elements(rows) r),0);
 IF total>0 THEN
  entry:=gen_random_uuid(); rev:=gen_random_uuid();
  INSERT INTO public.journal_entries(id,tenant_id,entry_number,entry_date,description,source,status,created_by)
  VALUES (entry,t,'JE-WIP-'||to_char(day,'YYYYMMDD')||'-'||substr(entry::text,1,8),day,
   'En-cours de production au '||to_char(day,'DD/MM/YYYY'),'production_wip','draft',actor),
         (rev,t,'JE-WIP-'||to_char(day+1,'YYYYMMDD')||'-'||substr(rev::text,1,8),day+1,
   'Contre-passation de l''en-cours de production du '||to_char(day,'DD/MM/YYYY'),'production_wip_reversal','draft',actor);
  -- Une ligne par compte, en résolvant les deux rôles par le jeu de comptes de chaque article fabriqué.
  FOR pair IN
   SELECT public.require_posting_account(t,'PRODUCTION_WIP',public.item_account_set((r->>'item_id')::uuid)) AS wip_acc,
          public.require_posting_account(t,'PRODUCTION_WIP_VARIATION',public.item_account_set((r->>'item_id')::uuid)) AS var_acc,
          sum((r->>'value')::numeric) AS amount
   FROM jsonb_array_elements(rows) r GROUP BY 1,2
  LOOP
   INSERT INTO public.journal_lines(entry_id,account_id,debit,credit,description) VALUES
    (entry,pair.wip_acc,pair.amount,0,'En-cours de production'),(entry,pair.var_acc,0,pair.amount,'Variation des en-cours'),
    (rev,pair.var_acc,pair.amount,0,'Contre-passation variation des en-cours'),(rev,pair.wip_acc,0,pair.amount,'Contre-passation en-cours');
  END LOOP;
  UPDATE public.journal_entries x SET status='posted',posted_by=actor,posted_at=now() WHERE x.id IN (entry,rev);
 END IF;
 INSERT INTO public.production_wip_runs(tenant_id,wip_date,total,lines,entry_id,reversal_entry_id,created_by)
 VALUES (t,day,total,rows,entry,rev,actor) RETURNING * INTO run;
 result:=jsonb_build_object('tenant_id',t,'id',run.id,'date',day,'total',total,'rows',rows,'entry_id',entry,'reversal_entry_id',rev);
 INSERT INTO public.production_order_requests(tenant_id,actor_id,request_id,payload,response) VALUES (t,actor,req,payload,result);
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.production_order(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_order(text,jsonb) TO authenticated;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
SELECT public.install_tenant_isolation_triggers();
