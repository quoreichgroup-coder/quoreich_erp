-- V461 : Maintenance après MVP, lot E3b. Réclamation de garantie auprès du fournisseur.
-- Décisions du propriétaire (23/12/2026, D-E3b-1 à 9) : une réclamation par ordre et par garantie ; montant demandé proposé
-- depuis les coûts réels de l'ordre selon la couverture, modifiable ligne par ligne ; aucune écriture comptable depuis la
-- Maintenance (le remboursement est une information avec sa référence) ; droit propre maintenance.warranty_claim ; deuxième
-- personne pour la décision en option (désactivée par défaut) ; pièce à retourner suivie sans mouvement de stock ; délai de
-- réclamation paramétrable (vide par défaut) et liste des ordres sous garantie sans réclamation ; remboursement montré à part
-- dans les coûts, le coût brut et les coûts figés à la clôture financière ne changent pas.
-- L'avoir fournisseur sans facture d'origine reste un sujet des Achats et des Comptes fournisseurs.

INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
 ('maintenance.warranty_claim','maintenance','warranty_claim','Réclamer une garantie fournisseur et enregistrer sa décision');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES ('admin','maintenance.warranty_claim');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,'maintenance.warranty_claim' FROM public.erp_roles r WHERE r.is_system AND r.code='admin'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

ALTER TABLE public.eam_settings
  -- Vide = aucun délai suivi : aucun délai n'est imposé à la société.
  ADD COLUMN warranty_claim_days integer CHECK (warranty_claim_days BETWEEN 1 AND 3650),
  ADD COLUMN warranty_claim_second_person boolean NOT NULL DEFAULT false;

-- Une réclamation : un ordre, une garantie qui courait le jour de la panne. Le garant et la couverture sont photographiés :
-- la garantie peut être modifiée ou désactivée ensuite sans changer la réclamation.
CREATE TABLE public.eam_warranty_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  number text NOT NULL,
  work_order_id uuid NOT NULL,
  warranty_id uuid NOT NULL,
  equipment_id uuid NOT NULL,
  failure_date date NOT NULL,
  guarantor_name text NOT NULL,
  coverage text NOT NULL CHECK (coverage IN ('parts','labour','both')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','partial','refused','settled','cancelled')),
  supplier_ref text CHECK (supplier_ref IS NULL OR (btrim(supplier_ref)<>'' AND length(supplier_ref)<=100)),
  note text CHECK (note IS NULL OR length(note)<=1000),
  sent_on date,
  sent_by uuid,
  decided_on date,
  decided_by uuid,
  decision_reason text CHECK (decision_reason IS NULL OR (btrim(decision_reason)<>'' AND length(decision_reason)<=500)),
  settlement_mode text CHECK (settlement_mode IN ('credit_note','payment','replacement')),
  settlement_ref text CHECK (settlement_ref IS NULL OR (btrim(settlement_ref)<>'' AND length(settlement_ref)<=100)),
  settled_on date,
  settled_by uuid,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text CHECK (cancel_reason IS NULL OR (btrim(cancel_reason)<>'' AND length(cancel_reason)<=500)),
  created_by uuid NOT NULL,
  created_by_name text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,number),
  CHECK (status IN ('draft','cancelled') OR sent_on IS NOT NULL),
  CHECK (status NOT IN ('accepted','partial','refused','settled') OR decided_on IS NOT NULL),
  CHECK (status<>'refused' OR decision_reason IS NOT NULL),
  CHECK (status<>'settled' OR (settled_on IS NOT NULL AND settlement_mode IS NOT NULL)),
  CHECK (status<>'cancelled' OR cancel_reason IS NOT NULL),
  FOREIGN KEY (tenant_id,work_order_id) REFERENCES public.eam_work_orders(tenant_id,id),
  FOREIGN KEY (tenant_id,warranty_id) REFERENCES public.eam_warranties(tenant_id,id),
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.inventory_equipment(tenant_id,id)
);
-- Une seule réclamation vivante par ordre et par garantie. Après un refus ou une annulation, une nouvelle peut être ouverte.
CREATE UNIQUE INDEX eam_warranty_claims_one ON public.eam_warranty_claims(tenant_id,work_order_id,warranty_id)
  WHERE status NOT IN ('cancelled','refused');
CREATE INDEX eam_warranty_claims_order ON public.eam_warranty_claims(tenant_id,work_order_id);
CREATE INDEX eam_warranty_claims_warranty ON public.eam_warranty_claims(tenant_id,warranty_id);
CREATE INDEX eam_warranty_claims_equipment ON public.eam_warranty_claims(tenant_id,equipment_id);

-- Lignes demandées. source_amount garde le montant proposé depuis les coûts de l'ordre ; claimed_amount est le montant
-- demandé (modifiable) ; granted_amount est rempli par la décision du fournisseur.
CREATE TABLE public.eam_warranty_claim_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  claim_id uuid NOT NULL,
  position integer NOT NULL CHECK (position>0),
  kind text NOT NULL CHECK (kind IN ('parts','labour','services','other')),
  item_id uuid REFERENCES public.items(id),
  description text NOT NULL CHECK (btrim(description)<>'' AND length(description)<=300),
  quantity numeric CHECK (quantity IS NULL OR quantity>=0),
  source_amount numeric,
  claimed_amount numeric NOT NULL CHECK (claimed_amount>=0),
  granted_amount numeric CHECK (granted_amount IS NULL OR granted_amount>=0),
  return_required boolean NOT NULL DEFAULT false,
  return_due date,
  returned_on date,
  return_ref text CHECK (return_ref IS NULL OR (btrim(return_ref)<>'' AND length(return_ref)<=100)),
  UNIQUE (tenant_id,id),
  CHECK (granted_amount IS NULL OR granted_amount<=claimed_amount),
  CHECK (return_required OR (return_due IS NULL AND returned_on IS NULL AND return_ref IS NULL)),
  CHECK (NOT return_required OR kind='parts'),
  FOREIGN KEY (tenant_id,claim_id) REFERENCES public.eam_warranty_claims(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX eam_warranty_claim_lines_claim ON public.eam_warranty_claim_lines(tenant_id,claim_id,position);
CREATE INDEX eam_warranty_claim_lines_item ON public.eam_warranty_claim_lines(item_id) WHERE item_id IS NOT NULL;

-- Les montants d'une réclamation sont des coûts : aucune lecture directe des tables, même en lecture seule.
-- Tout passe par le répartiteur, qui vérifie le droit de réclamer ou de voir les rapports.
ALTER TABLE public.eam_warranty_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.eam_warranty_claim_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.eam_warranty_claims,public.eam_warranty_claim_lines FROM PUBLIC,anon,authenticated,service_role;
CREATE POLICY "Lecture société" ON public.eam_warranty_claims FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.eam_warranty_claims AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_insert ON public.eam_warranty_claims AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_update ON public.eam_warranty_claims AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Maintenance'))) WITH CHECK ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_delete ON public.eam_warranty_claims AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY eam_access_read ON public.eam_warranty_claims AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.can_access_alert_module('Maintenance')));
CREATE POLICY "Lecture société" ON public.eam_warranty_claim_lines FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.eam_warranty_claim_lines AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_insert ON public.eam_warranty_claim_lines AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_update ON public.eam_warranty_claim_lines AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Maintenance'))) WITH CHECK ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_delete ON public.eam_warranty_claim_lines AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY eam_access_read ON public.eam_warranty_claim_lines AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.can_access_alert_module('Maintenance')));

ALTER TABLE public.eam_events DROP CONSTRAINT IF EXISTS eam_events_object_type_check;
ALTER TABLE public.eam_events ADD CONSTRAINT eam_events_object_type_check CHECK (object_type = ANY (ARRAY['notification','work_order',
  'object','location','reference','settings','class','characteristic','work_center','task_list','installation','plan','measuring_point',
  'alert','shutdown','baseline','calendar','cost','reliability','crew','rotation','warranty','warranty_claim']));

-- Numérotation : série propre RG-AAAA-####, créée au premier usage comme celles des avis et des ordres.
-- Le registre transverse (V340) n'accepte une série que pour un type de pièce déclaré.
INSERT INTO public.numbering_document_types(code,module,label,default_prefix,default_format,default_reset,sort_order)
VALUES ('eam_warranty_claim','Maintenance','Réclamation de garantie','RG-','RG-YYYY-####','yearly',82);

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_next_number(_tenant uuid, _kind text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  INSERT INTO public.ar_numbering_series(tenant_id,doc_type,prefix,format,next_number,reset_frequency)
  SELECT _tenant,_kind,CASE _kind WHEN 'eam_notification' THEN 'AVM-' WHEN 'eam_warranty_claim' THEN 'RG-' ELSE 'OTM-' END,
         CASE _kind WHEN 'eam_notification' THEN 'AVM-YYYY-####' WHEN 'eam_warranty_claim' THEN 'RG-YYYY-####' ELSE 'OTM-YYYY-####' END,1,'yearly'
  WHERE NOT EXISTS (SELECT 1 FROM public.ar_numbering_series s WHERE s.tenant_id=_tenant AND s.doc_type=_kind);
  RETURN public.next_document_number(_tenant,_kind,CURRENT_DATE);
END $function$;

-- Jour de la panne d'un ordre : début de l'arrêt, sinon constat, sinon déclaration de l'anomalie ; sans anomalie, création de l'ordre.
CREATE FUNCTION qerp_module_internal.eam_order_failure_date(_w public.eam_work_orders) RETURNS date
 LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public' AS $function$
  SELECT coalesce((SELECT coalesce(n.breakdown_start,n.observed_at,n.reported_at)::date FROM public.eam_notifications n
                    WHERE n.tenant_id=_w.tenant_id AND n.id=_w.notification_id),_w.created_at::date)
$function$;

-- Garanties qui couraient un jour passé : dates comprises, et compteur lu au dernier relevé non annulé à ce jour
-- (sans relevé à ce jour, seul le terme en date compte). Une garantie désactivée ne se réclame pas.
CREATE FUNCTION qerp_module_internal.eam_warranties_at(_tenant uuid,_equipment uuid,_day date) RETURNS SETOF public.eam_warranties
 LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public' AS $function$
  SELECT w.* FROM public.eam_warranties w
   WHERE w.tenant_id=_tenant AND w.equipment_id=_equipment AND w.active AND _day BETWEEN w.starts_on AND w.ends_on
     AND (w.point_id IS NULL OR coalesce((SELECT coalesce(m.total_value,m.value) FROM public.eam_measurements m
            WHERE m.tenant_id=w.tenant_id AND m.point_id=w.point_id AND m.cancelled_at IS NULL AND m.reading_at::date<=_day
            ORDER BY m.reading_at DESC,m.created_at DESC LIMIT 1),0)<w.counter_limit)
   ORDER BY w.ends_on,w.id
$function$;

-- Lignes proposées depuis les coûts réels de l'ordre, selon la couverture : une ligne par pièce sortie (nette des retours
-- au magasin), une ligne de main-d'œuvre, une ligne de prestations (couverture complète seulement).
-- Les coûts figés à la clôture financière font foi pour la main-d'œuvre et les prestations.
CREATE FUNCTION qerp_module_internal.eam_claim_proposal(_w public.eam_work_orders,_coverage text) RETURNS jsonb
 LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public' AS $function$
  WITH c AS (SELECT coalesce(_w.financial_costs,qerp_module_internal.eam_order_costs(_w.tenant_id,_w.id))->'actual' AS a),
  l AS (
    SELECT 1 AS grp,row_number() OVER (ORDER BY i.code,m.id) AS n,jsonb_build_object('kind','parts','item_id',m.item_id,
        'description',left(i.code||' '||i.name,300),'quantity',m.issued_quantity-m.returned_quantity,
        'source_amount',round(m.issued_value-m.returned_value,2),'claimed_amount',round(m.issued_value-m.returned_value,2)) AS line
      FROM public.eam_work_order_materials m JOIN public.items i ON i.tenant_id=m.tenant_id AND i.id=m.item_id
     WHERE _coverage IN ('parts','both') AND m.tenant_id=_w.tenant_id AND m.work_order_id=_w.id AND round(m.issued_value-m.returned_value,2)>0
    UNION ALL
    SELECT 2,1,jsonb_build_object('kind','labour','item_id',NULL,'description','Main-d''œuvre','quantity',(c.a->>'labour_hours')::numeric,
        'source_amount',round((c.a->>'labour')::numeric,2),'claimed_amount',round((c.a->>'labour')::numeric,2))
      FROM c WHERE _coverage IN ('labour','both') AND round((c.a->>'labour')::numeric,2)>0
    UNION ALL
    SELECT 3,1,jsonb_build_object('kind','services','item_id',NULL,'description','Prestations externes','quantity',NULL,
        'source_amount',round((c.a->>'services')::numeric,2),'claimed_amount',round((c.a->>'services')::numeric,2))
      FROM c WHERE _coverage='both' AND round((c.a->>'services')::numeric,2)>0)
  SELECT coalesce(jsonb_agg(l.line ORDER BY l.grp,l.n),'[]'::jsonb) FROM l
$function$;

-- Droit de lire les réclamations : qui réclame, ou qui voit les rapports de coûts.
CREATE FUNCTION qerp_module_internal.eam_claim_reader(_tenant uuid) RETURNS void
 LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  IF NOT qerp_module_internal.eam_member_with(_tenant,auth.uid(),ARRAY['maintenance.warranty_claim','maintenance.reports']) THEN
    RAISE EXCEPTION 'Droit requis : réclamer une garantie ou voir les rapports de maintenance' USING ERRCODE='42501';
  END IF;
END $function$;

-- Une réclamation complète : en-tête, ordre, équipement, lignes, totaux, délai.
CREATE FUNCTION qerp_module_internal.eam_claim_detail(_tenant uuid,_id uuid) RETURNS jsonb
 LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public' AS $function$
  SELECT to_jsonb(c)-'tenant_id'||jsonb_build_object(
    'order_number',w.number,'order_title',w.title,'order_status',w.status,
    'equipment_code',e.code,'equipment_name',e.name,
    'warranty_kind',g.kind,'warranty_ends_on',g.ends_on,'warranty_contract_ref',g.contract_ref,
    'claimed_total',coalesce((SELECT sum(l.claimed_amount) FROM public.eam_warranty_claim_lines l WHERE l.tenant_id=c.tenant_id AND l.claim_id=c.id),0),
    'granted_total',CASE WHEN c.status IN ('accepted','partial','refused','settled') THEN
      coalesce((SELECT sum(l.granted_amount) FROM public.eam_warranty_claim_lines l WHERE l.tenant_id=c.tenant_id AND l.claim_id=c.id),0) END,
    'returns_pending',(SELECT count(*) FROM public.eam_warranty_claim_lines l WHERE l.tenant_id=c.tenant_id AND l.claim_id=c.id
       AND l.return_required AND l.returned_on IS NULL),
    'claim_deadline',CASE WHEN s.warranty_claim_days IS NOT NULL THEN c.failure_date+s.warranty_claim_days END,
    'lines',coalesce((SELECT jsonb_agg(to_jsonb(l)-'tenant_id'-'claim_id'||jsonb_build_object('item_code',i.code) ORDER BY l.position,l.id)
       FROM public.eam_warranty_claim_lines l LEFT JOIN public.items i ON i.tenant_id=l.tenant_id AND i.id=l.item_id
      WHERE l.tenant_id=c.tenant_id AND l.claim_id=c.id),'[]'::jsonb))
    FROM public.eam_warranty_claims c
    JOIN public.eam_work_orders w ON w.tenant_id=c.tenant_id AND w.id=c.work_order_id
    JOIN public.inventory_equipment e ON e.tenant_id=c.tenant_id AND e.id=c.equipment_id
    JOIN public.eam_warranties g ON g.tenant_id=c.tenant_id AND g.id=c.warranty_id
    LEFT JOIN public.eam_settings s ON s.tenant_id=c.tenant_id
   WHERE c.tenant_id=_tenant AND c.id=_id
$function$;

-- Verrouille une réclamation de la société dans un des états admis, avec contrôle de version.
CREATE FUNCTION qerp_module_internal.eam_lock_claim(_tenant uuid,_data jsonb,_states text[]) RETURNS public.eam_warranty_claims
 LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _c public.eam_warranty_claims%ROWTYPE;
BEGIN
  SELECT * INTO _c FROM public.eam_warranty_claims c WHERE c.tenant_id=_tenant AND c.id=qerp_module_internal.eam_uuid(_data,'id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Réclamation introuvable dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_c.version);
  IF NOT _c.status=ANY(_states) THEN
    RAISE EXCEPTION 'Réclamation % : action impossible dans son état actuel',_c.number USING ERRCODE='QG050';
  END IF;
  RETURN _c;
END $function$;

-- Remplace les lignes d'un brouillon. Une ligne reprise (avec son id) garde son article et son montant d'origine ;
-- une ligne sans id est une ligne libre ; une ligne absente est retirée.
CREATE FUNCTION qerp_module_internal.eam_claim_set_lines(_c public.eam_warranty_claims,_lines jsonb,_proposal boolean) RETURNS void
 LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _l jsonb; _n integer:=0; _id uuid; _kind text; _desc text; _qty numeric; _amount numeric; _ret boolean; _due date; _keep uuid[]:='{}';
BEGIN
  IF jsonb_typeof(_lines) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Lignes de la réclamation : liste attendue' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(_lines)>100 THEN RAISE EXCEPTION 'Au plus 100 lignes par réclamation' USING ERRCODE='QG050'; END IF;
  FOR _l IN SELECT * FROM jsonb_array_elements(_lines) LOOP
    _n:=_n+1;
    IF jsonb_typeof(_l) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Ligne % : objet attendu',_n USING ERRCODE='22023'; END IF;
    IF _proposal THEN
      INSERT INTO public.eam_warranty_claim_lines(tenant_id,claim_id,position,kind,item_id,description,quantity,source_amount,claimed_amount)
      VALUES (_c.tenant_id,_c.id,_n,_l->>'kind',(_l->>'item_id')::uuid,_l->>'description',(_l->>'quantity')::numeric,
        (_l->>'source_amount')::numeric,(_l->>'claimed_amount')::numeric);
      CONTINUE;
    END IF;
    PERFORM qerp_module_internal.eam_only(_l,ARRAY['id','kind','description','quantity','claimed_amount','return_required','return_due']);
    _id:=qerp_module_internal.eam_uuid(_l,'id');
    _desc:=qerp_module_internal.eam_text(_l,'description',300,true);
    _qty:=qerp_module_internal.eam_number(_l,'quantity');
    _amount:=qerp_module_internal.eam_number(_l,'claimed_amount',true);
    IF _amount<0 OR _qty<0 THEN RAISE EXCEPTION 'Ligne % : quantité et montant demandé ne sont pas négatifs',_n USING ERRCODE='QG050'; END IF;
    _ret:=qerp_module_internal.eam_bool(_l,'return_required',false);
    _due:=qerp_module_internal.eam_date(_l,'return_due',NULL);
    IF _id IS NOT NULL THEN
      SELECT l.kind INTO _kind FROM public.eam_warranty_claim_lines l WHERE l.tenant_id=_c.tenant_id AND l.claim_id=_c.id AND l.id=_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Ligne % : étrangère à cette réclamation',_n USING ERRCODE='42501'; END IF;
    ELSE
      _kind:=qerp_module_internal.eam_choice(_l,'kind',ARRAY['parts','labour','services','other'],'other');
    END IF;
    IF _ret AND _kind<>'parts' THEN RAISE EXCEPTION 'Ligne % : le retour ne concerne qu''une pièce',_n USING ERRCODE='QG050'; END IF;
    IF NOT _ret AND _due IS NOT NULL THEN RAISE EXCEPTION 'Ligne % : date limite de retour sans retour demandé',_n USING ERRCODE='QG050'; END IF;
    IF _id IS NOT NULL THEN
      UPDATE public.eam_warranty_claim_lines SET position=_n,description=_desc,quantity=_qty,claimed_amount=round(_amount,2),
        return_required=_ret,return_due=_due WHERE tenant_id=_c.tenant_id AND id=_id;
    ELSE
      INSERT INTO public.eam_warranty_claim_lines(tenant_id,claim_id,position,kind,description,quantity,claimed_amount,return_required,return_due)
      VALUES (_c.tenant_id,_c.id,_n,_kind,_desc,_qty,round(_amount,2),_ret,_due) RETURNING id INTO _id;
    END IF;
    IF _id=ANY(_keep) THEN RAISE EXCEPTION 'Ligne % : présente deux fois',_n USING ERRCODE='22023'; END IF;
    _keep:=_keep||_id;
  END LOOP;
  IF NOT _proposal THEN
    DELETE FROM public.eam_warranty_claim_lines l WHERE l.tenant_id=_c.tenant_id AND l.claim_id=_c.id AND NOT l.id=ANY(_keep);
  END IF;
END $function$;

-- Proposition pour un ordre : jour de la panne, garanties qui couraient ce jour-là, lignes proposées pour chacune.
CREATE FUNCTION qerp_module_internal.eam_read_claim_proposal(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _day date; _days integer;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.warranty_claim');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['order_id']);
  SELECT * INTO _w FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=qerp_module_internal.eam_uuid(_data,'order_id',true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre introuvable dans la société active' USING ERRCODE='42501'; END IF;
  _day:=qerp_module_internal.eam_order_failure_date(_w);
  SELECT s.warranty_claim_days INTO _days FROM public.eam_settings s WHERE s.tenant_id=_tenant;
  RETURN jsonb_build_object('order_id',_w.id,'order_number',_w.number,'order_title',_w.title,'order_status',_w.status,
    'failure_date',_day,'claim_deadline',CASE WHEN _days IS NOT NULL THEN _day+_days END,'today',current_date,
    'claimable',_w.status IN ('released','in_progress','technically_closed') AND _w.equipment_id IS NOT NULL,
    'warranties',CASE WHEN _w.equipment_id IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id',g.id,'kind',g.kind,'guarantor_name',qerp_module_internal.eam_warranty_guarantor(g),'coverage',g.coverage,
        'starts_on',g.starts_on,'ends_on',g.ends_on,'contract_ref',g.contract_ref,
        'claim_id',(SELECT c.id FROM public.eam_warranty_claims c WHERE c.tenant_id=_tenant AND c.work_order_id=_w.id AND c.warranty_id=g.id
                     AND c.status NOT IN ('cancelled','refused')),
        'lines',qerp_module_internal.eam_claim_proposal(_w,g.coverage)) ORDER BY g.ends_on,g.id)
      FROM qerp_module_internal.eam_warranties_at(_tenant,_w.equipment_id,_day) g),'[]'::jsonb) END);
END $function$;

-- Crée un brouillon (ordre et garantie ; lignes proposées si aucune n'est donnée) ou modifie un brouillon.
CREATE FUNCTION qerp_module_internal.eam_save_warranty_claim(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _c public.eam_warranty_claims%ROWTYPE; _w public.eam_work_orders%ROWTYPE; _g public.eam_warranties%ROWTYPE; _day date;
  _ref text; _note text; _new boolean:=NOT (_data ? 'id');
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.warranty_claim');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','order_id','warranty_id','supplier_ref','note','lines']);
  IF _new THEN
    SELECT * INTO _w FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=qerp_module_internal.eam_uuid(_data,'order_id',true) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ordre introuvable dans la société active' USING ERRCODE='42501'; END IF;
    IF _w.status NOT IN ('released','in_progress','technically_closed') THEN
      RAISE EXCEPTION 'Ordre % : une garantie se réclame sur un ordre libéré, en cours ou clôturé',_w.number USING ERRCODE='QG050';
    END IF;
    IF _w.equipment_id IS NULL THEN RAISE EXCEPTION 'Ordre % sans équipement : aucune garantie à réclamer',_w.number USING ERRCODE='QG050'; END IF;
    _day:=qerp_module_internal.eam_order_failure_date(_w);
    SELECT * INTO _g FROM qerp_module_internal.eam_warranties_at(_tenant,_w.equipment_id,_day) g
     WHERE g.id=qerp_module_internal.eam_uuid(_data,'warranty_id',true);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cette garantie ne couvrait pas l''équipement le jour de la panne (%)',to_char(_day,'DD/MM/YYYY') USING ERRCODE='QG050';
    END IF;
    PERFORM 1 FROM public.eam_warranty_claims c WHERE c.tenant_id=_tenant AND c.work_order_id=_w.id AND c.warranty_id=_g.id
      AND c.status NOT IN ('cancelled','refused');
    IF FOUND THEN RAISE EXCEPTION 'Une réclamation existe déjà pour l''ordre % et cette garantie',_w.number USING ERRCODE='QG050'; END IF;
    INSERT INTO public.eam_warranty_claims(tenant_id,number,work_order_id,warranty_id,equipment_id,failure_date,guarantor_name,coverage,
      supplier_ref,note,created_by,created_by_name)
    VALUES (_tenant,qerp_module_internal.eam_next_number(_tenant,'eam_warranty_claim'),_w.id,_g.id,_w.equipment_id,_day,
      qerp_module_internal.eam_warranty_guarantor(_g),_g.coverage,qerp_module_internal.eam_text(_data,'supplier_ref',100),
      qerp_module_internal.eam_text(_data,'note',1000),auth.uid(),
      qerp_module_internal.eam_actor_name())
    RETURNING * INTO _c;
    IF _data ? 'lines' THEN PERFORM qerp_module_internal.eam_claim_set_lines(_c,_data->'lines',false);
    ELSE PERFORM qerp_module_internal.eam_claim_set_lines(_c,qerp_module_internal.eam_claim_proposal(_w,_g.coverage),true);
    END IF;
  ELSE
    _c:=qerp_module_internal.eam_lock_claim(_tenant,_data,ARRAY['draft']);
    _ref:=CASE WHEN _data ? 'supplier_ref' THEN qerp_module_internal.eam_text(_data,'supplier_ref',100) ELSE _c.supplier_ref END;
    _note:=CASE WHEN _data ? 'note' THEN qerp_module_internal.eam_text(_data,'note',1000) ELSE _c.note END;
    UPDATE public.eam_warranty_claims SET supplier_ref=_ref,note=_note,version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_c.id;
    IF _data ? 'lines' THEN PERFORM qerp_module_internal.eam_claim_set_lines(_c,_data->'lines',false); END IF;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'warranty_claim',_c.id,CASE WHEN _new THEN 'create' ELSE 'update' END,
    jsonb_build_object('number',_c.number,'work_order_id',_c.work_order_id,'warranty_id',_c.warranty_id));
  RETURN jsonb_build_object('claim',qerp_module_internal.eam_claim_detail(_tenant,_c.id));
END $function$;

-- Envoi au fournisseur : au moins une ligne et un montant demandé.
CREATE FUNCTION qerp_module_internal.eam_send_warranty_claim(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _c public.eam_warranty_claims%ROWTYPE; _on date; _ref text; _total numeric;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.warranty_claim');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','sent_on','supplier_ref']);
  _c:=qerp_module_internal.eam_lock_claim(_tenant,_data,ARRAY['draft']);
  _on:=qerp_module_internal.eam_date(_data,'sent_on',current_date);
  IF _on>current_date OR _on<_c.failure_date THEN
    RAISE EXCEPTION 'Date d''envoi : entre le jour de la panne (%) et aujourd''hui',to_char(_c.failure_date,'DD/MM/YYYY') USING ERRCODE='QG050';
  END IF;
  SELECT sum(l.claimed_amount) INTO _total FROM public.eam_warranty_claim_lines l WHERE l.tenant_id=_tenant AND l.claim_id=_c.id;
  IF coalesce(_total,0)<=0 THEN RAISE EXCEPTION 'Réclamation % sans montant demandé : complétez ses lignes',_c.number USING ERRCODE='QG050'; END IF;
  _ref:=CASE WHEN _data ? 'supplier_ref' THEN qerp_module_internal.eam_text(_data,'supplier_ref',100) ELSE _c.supplier_ref END;
  UPDATE public.eam_warranty_claims SET status='sent',sent_on=_on,sent_by=auth.uid(),supplier_ref=_ref,version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_c.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'warranty_claim',_c.id,'send',jsonb_build_object('sent_on',_on,'claimed_total',_total));
  RETURN jsonb_build_object('claim',qerp_module_internal.eam_claim_detail(_tenant,_c.id));
END $function$;

-- Décision du fournisseur. Acceptée si tout le montant demandé est accordé, en partie sinon ; un refus exige son motif.
-- Si la société l'exige, celui qui enregistre la décision n'est ni l'auteur ni l'expéditeur de la réclamation.
CREATE FUNCTION qerp_module_internal.eam_decide_warranty_claim(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _c public.eam_warranty_claims%ROWTYPE; _decision text; _reason text; _on date; _l jsonb; _n integer:=0; _id uuid; _amount numeric;
  _claimed numeric; _granted numeric; _status text; _seen uuid[]:='{}';
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.warranty_claim');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','decision','reason','decided_on','lines']);
  _c:=qerp_module_internal.eam_lock_claim(_tenant,_data,ARRAY['sent']);
  IF (SELECT s.warranty_claim_second_person FROM public.eam_settings s WHERE s.tenant_id=_tenant)
     AND auth.uid() IN (_c.created_by,_c.sent_by) THEN
    RAISE EXCEPTION 'Séparation des tâches : la décision de la réclamation % est enregistrée par une autre personne',_c.number USING ERRCODE='QG050';
  END IF;
  _decision:=qerp_module_internal.eam_choice(_data,'decision',ARRAY['accept','refuse'],NULL);
  IF _decision IS NULL THEN RAISE EXCEPTION 'Décision requise : accepter ou refuser' USING ERRCODE='22023'; END IF;
  _reason:=qerp_module_internal.eam_text(_data,'reason',500);
  _on:=qerp_module_internal.eam_date(_data,'decided_on',current_date);
  IF _on>current_date OR _on<_c.sent_on THEN
    RAISE EXCEPTION 'Date de décision : entre l''envoi (%) et aujourd''hui',to_char(_c.sent_on,'DD/MM/YYYY') USING ERRCODE='QG050';
  END IF;
  IF _decision='refuse' THEN
    IF _reason IS NULL THEN RAISE EXCEPTION 'Motif du refus requis' USING ERRCODE='QG050'; END IF;
    IF _data ? 'lines' THEN RAISE EXCEPTION 'Un refus n''accorde aucun montant' USING ERRCODE='22023'; END IF;
    UPDATE public.eam_warranty_claim_lines SET granted_amount=0 WHERE tenant_id=_tenant AND claim_id=_c.id;
    _status:='refused';
  ELSE
    -- Sans détail, tout le montant demandé est accordé ; sinon chaque ligne citée reçoit son montant, les autres zéro.
    IF _data ? 'lines' THEN
      IF jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Montants accordés : liste attendue' USING ERRCODE='22023'; END IF;
      UPDATE public.eam_warranty_claim_lines SET granted_amount=0 WHERE tenant_id=_tenant AND claim_id=_c.id;
      FOR _l IN SELECT * FROM jsonb_array_elements(_data->'lines') LOOP
        _n:=_n+1;
        IF jsonb_typeof(_l) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Ligne % : objet attendu',_n USING ERRCODE='22023'; END IF;
        PERFORM qerp_module_internal.eam_only(_l,ARRAY['id','granted_amount']);
        _id:=qerp_module_internal.eam_uuid(_l,'id',true);
        _amount:=round(qerp_module_internal.eam_number(_l,'granted_amount',true),2);
        IF _id=ANY(_seen) THEN RAISE EXCEPTION 'Ligne % : présente deux fois',_n USING ERRCODE='22023'; END IF;
        _seen:=_seen||_id;
        SELECT l.claimed_amount INTO _claimed FROM public.eam_warranty_claim_lines l WHERE l.tenant_id=_tenant AND l.claim_id=_c.id AND l.id=_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Ligne % : étrangère à cette réclamation',_n USING ERRCODE='42501'; END IF;
        IF _amount<0 OR _amount>_claimed THEN
          RAISE EXCEPTION 'Ligne % : le montant accordé va de 0 au montant demandé',_n USING ERRCODE='QG050';
        END IF;
        UPDATE public.eam_warranty_claim_lines SET granted_amount=_amount WHERE tenant_id=_tenant AND id=_id;
      END LOOP;
    ELSE
      UPDATE public.eam_warranty_claim_lines SET granted_amount=claimed_amount WHERE tenant_id=_tenant AND claim_id=_c.id;
    END IF;
    SELECT sum(l.claimed_amount),sum(l.granted_amount) INTO _claimed,_granted FROM public.eam_warranty_claim_lines l
     WHERE l.tenant_id=_tenant AND l.claim_id=_c.id;
    IF coalesce(_granted,0)<=0 THEN RAISE EXCEPTION 'Aucun montant accordé : enregistrez un refus, avec son motif' USING ERRCODE='QG050'; END IF;
    _status:=CASE WHEN _granted=_claimed THEN 'accepted' ELSE 'partial' END;
  END IF;
  UPDATE public.eam_warranty_claims SET status=_status,decided_on=_on,decided_by=auth.uid(),decision_reason=_reason,
    version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_c.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'warranty_claim',_c.id,'decide',
    jsonb_build_object('status',_status,'decided_on',_on,'granted_total',coalesce(_granted,0),'reason',_reason));
  RETURN jsonb_build_object('claim',qerp_module_internal.eam_claim_detail(_tenant,_c.id));
END $function$;

-- Solde : le fournisseur a remboursé (avoir ou paiement) ou remplacé. Information et référence seulement : l'écriture
-- comptable reste aux Comptes fournisseurs ou à la Trésorerie.
CREATE FUNCTION qerp_module_internal.eam_settle_warranty_claim(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _c public.eam_warranty_claims%ROWTYPE; _mode text; _ref text; _on date;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.warranty_claim');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','mode','reference','settled_on']);
  _c:=qerp_module_internal.eam_lock_claim(_tenant,_data,ARRAY['accepted','partial']);
  _mode:=qerp_module_internal.eam_choice(_data,'mode',ARRAY['credit_note','payment','replacement'],NULL);
  IF _mode IS NULL THEN RAISE EXCEPTION 'Mode de règlement requis : avoir, paiement ou remplacement' USING ERRCODE='22023'; END IF;
  _ref:=qerp_module_internal.eam_text(_data,'reference',100);
  IF _mode<>'replacement' AND _ref IS NULL THEN
    RAISE EXCEPTION 'Référence de l''avoir ou du paiement requise' USING ERRCODE='QG050';
  END IF;
  _on:=qerp_module_internal.eam_date(_data,'settled_on',current_date);
  IF _on>current_date OR _on<_c.decided_on THEN
    RAISE EXCEPTION 'Date de solde : entre la décision (%) et aujourd''hui',to_char(_c.decided_on,'DD/MM/YYYY') USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_warranty_claims SET status='settled',settlement_mode=_mode,settlement_ref=_ref,settled_on=_on,settled_by=auth.uid(),
    version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_c.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'warranty_claim',_c.id,'settle',jsonb_build_object('mode',_mode,'reference',_ref,'settled_on',_on));
  RETURN jsonb_build_object('claim',qerp_module_internal.eam_claim_detail(_tenant,_c.id));
END $function$;

CREATE FUNCTION qerp_module_internal.eam_cancel_warranty_claim(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _c public.eam_warranty_claims%ROWTYPE; _reason text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.warranty_claim');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','reason']);
  _c:=qerp_module_internal.eam_lock_claim(_tenant,_data,ARRAY['draft','sent','accepted','partial']);
  _reason:=qerp_module_internal.eam_text(_data,'reason',500,true);
  UPDATE public.eam_warranty_claims SET status='cancelled',cancelled_at=now(),cancelled_by=auth.uid(),cancel_reason=_reason,
    version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_c.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'warranty_claim',_c.id,'cancel',jsonb_build_object('reason',_reason,'from',_c.status));
  RETURN jsonb_build_object('claim',qerp_module_internal.eam_claim_detail(_tenant,_c.id));
END $function$;

-- Pièce renvoyée au fournisseur : date et référence de transport. Aucun mouvement de stock, la pièce défaillante est déjà consommée.
CREATE FUNCTION qerp_module_internal.eam_record_claim_return(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _c public.eam_warranty_claims%ROWTYPE; _line uuid; _on date; _ref text; _required boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.warranty_claim');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','line_id','returned_on','return_ref']);
  _c:=qerp_module_internal.eam_lock_claim(_tenant,_data,ARRAY['sent','accepted','partial','refused','settled']);
  _line:=qerp_module_internal.eam_uuid(_data,'line_id',true);
  SELECT l.return_required INTO _required FROM public.eam_warranty_claim_lines l WHERE l.tenant_id=_tenant AND l.claim_id=_c.id AND l.id=_line;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ligne étrangère à cette réclamation' USING ERRCODE='42501'; END IF;
  IF NOT _required THEN RAISE EXCEPTION 'Aucun retour n''est demandé pour cette ligne' USING ERRCODE='QG050'; END IF;
  -- Date vide = retour effacé (saisie par erreur).
  _on:=qerp_module_internal.eam_date(_data,'returned_on',NULL);
  _ref:=qerp_module_internal.eam_text(_data,'return_ref',100);
  IF _on IS NULL AND _ref IS NOT NULL THEN RAISE EXCEPTION 'Référence de transport sans date de retour' USING ERRCODE='QG050'; END IF;
  IF _on>current_date OR _on<_c.failure_date THEN
    RAISE EXCEPTION 'Date de retour : entre le jour de la panne (%) et aujourd''hui',to_char(_c.failure_date,'DD/MM/YYYY') USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_warranty_claim_lines SET returned_on=_on,return_ref=_ref WHERE tenant_id=_tenant AND id=_line;
  UPDATE public.eam_warranty_claims SET version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_c.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'warranty_claim',_c.id,'return',jsonb_build_object('line_id',_line,'returned_on',_on,'return_ref',_ref));
  RETURN jsonb_build_object('claim',qerp_module_internal.eam_claim_detail(_tenant,_c.id));
END $function$;

-- Réclamations (toutes, ou celles d'un ordre ou d'un équipement) et, sans filtre d'ordre, ordres correctifs dont
-- l'équipement était sous garantie le jour de la panne et qui n'ont pas de réclamation.
CREATE FUNCTION qerp_module_internal.eam_read_warranty_claims(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _order uuid; _equipment uuid; _days integer; _second boolean; _today date:=current_date;
BEGIN
  PERFORM qerp_module_internal.eam_claim_reader(_tenant);
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['order_id','equipment_id']);
  _order:=qerp_module_internal.eam_uuid(_data,'order_id');
  _equipment:=qerp_module_internal.eam_uuid(_data,'equipment_id');
  IF _order IS NOT NULL THEN
    PERFORM 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_order;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ordre introuvable dans la société active' USING ERRCODE='42501'; END IF;
  END IF;
  IF _equipment IS NOT NULL THEN
    PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_equipment;
    IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
  END IF;
  SELECT s.warranty_claim_days,s.warranty_claim_second_person INTO _days,_second FROM public.eam_settings s WHERE s.tenant_id=_tenant;
  RETURN jsonb_build_object('today',_today,'claim_days',_days,'second_person',coalesce(_second,false),
    'can_claim',qerp_module_internal.eam_member_with(_tenant,auth.uid(),ARRAY['maintenance.warranty_claim']),
    'claims',coalesce((SELECT jsonb_agg(qerp_module_internal.eam_claim_detail(_tenant,c.id) ORDER BY c.created_at DESC,c.id)
       FROM public.eam_warranty_claims c
      WHERE c.tenant_id=_tenant AND (_order IS NULL OR c.work_order_id=_order) AND (_equipment IS NULL OR c.equipment_id=_equipment)),'[]'::jsonb),
    'unclaimed',CASE WHEN _order IS NOT NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object(
        'order_id',x.id,'order_number',x.number,'order_title',x.title,'order_status',x.status,
        'equipment_id',x.equipment_id,'equipment_code',e.code,'equipment_name',e.name,
        'failure_date',x.day,'warranty_id',g.id,'warranty_kind',g.kind,'guarantor_name',qerp_module_internal.eam_warranty_guarantor(g),
        'coverage',g.coverage,'warranty_ends_on',g.ends_on,
        'claim_deadline',CASE WHEN _days IS NOT NULL THEN x.day+_days END,
        'days_left',CASE WHEN _days IS NOT NULL THEN x.day+_days-_today END) ORDER BY x.day,x.number,g.id)
      FROM (SELECT w.*,qerp_module_internal.eam_order_failure_date(w) AS day FROM public.eam_work_orders w
             WHERE w.tenant_id=_tenant AND w.order_type='corrective' AND w.equipment_id IS NOT NULL
               AND w.status IN ('released','in_progress','technically_closed') AND (_equipment IS NULL OR w.equipment_id=_equipment)) x
      JOIN public.inventory_equipment e ON e.tenant_id=x.tenant_id AND e.id=x.equipment_id
      CROSS JOIN LATERAL qerp_module_internal.eam_warranties_at(_tenant,x.equipment_id,x.day) g
     WHERE NOT EXISTS (SELECT 1 FROM public.eam_warranty_claims c WHERE c.tenant_id=_tenant AND c.work_order_id=x.id AND c.warranty_id=g.id
                        AND c.status<>'cancelled')),'[]'::jsonb) END);
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_settings_of(_tenant uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT coalesce((SELECT jsonb_build_object('release_second_person',s.release_second_person,
                       'checks_required_for_final',s.checks_required_for_final,
                       'default_call_horizon_days',s.default_call_horizon_days,
                       'preventive_tolerance_days',s.preventive_tolerance_days,
                       'post_labour_cost',s.post_labour_cost,'labour_expense_account_id',s.labour_expense_account_id,
                       'labour_absorption_account_id',s.labour_absorption_account_id,
                       'availability_basis',s.availability_basis,'availability_calendar_id',s.availability_calendar_id,
                       'availability_hours_per_day',s.availability_hours_per_day,
                       'baseline_approval',s.baseline_approval,'baseline_second_person',s.baseline_second_person,
                       'parts_consumption_account_id',s.parts_consumption_account_id,
                       'over_issue_tolerance_pct',s.over_issue_tolerance_pct,'auto_scheduling',s.auto_scheduling,
                       'request_retention_days',s.request_retention_days,
                       'availability_includes_failure_free',s.availability_includes_failure_free,
                       'analytics_required_before_issue',s.analytics_required_before_issue,
                       'labour_posting_timing',s.labour_posting_timing,'assignee_only_confirms',s.assignee_only_confirms,
                       'hr_holidays_off',s.hr_holidays_off,'block_unavailable_assignment',s.block_unavailable_assignment,
                       'warranty_check',s.warranty_check,'warranty_alert_days',s.warranty_alert_days,
                       'warranty_claim_days',s.warranty_claim_days,'warranty_claim_second_person',s.warranty_claim_second_person,'version',s.version)
                     FROM public.eam_settings s WHERE s.tenant_id=_tenant),
                  jsonb_build_object('release_second_person',true,'checks_required_for_final',true,
                    'default_call_horizon_days',14,'preventive_tolerance_days',0,'post_labour_cost',false,
                    'labour_expense_account_id',NULL,'labour_absorption_account_id',NULL,
                    'availability_basis','continuous','availability_calendar_id',NULL,'availability_hours_per_day',24,
                    'baseline_approval',false,'baseline_second_person',true,'parts_consumption_account_id',NULL,
                    'over_issue_tolerance_pct',NULL,'auto_scheduling',true,'request_retention_days',90,
                    'availability_includes_failure_free',false,'analytics_required_before_issue',false,
                    'labour_posting_timing','confirmation','assignee_only_confirms',false,
                    'hr_holidays_off',true,'block_unavailable_assignment',false,
                    'warranty_check','warn','warranty_alert_days',NULL,
                    'warranty_claim_days',NULL,'warranty_claim_second_person',false,'version',0))
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_settings(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE s public.eam_settings%ROWTYPE; _cur jsonb:=qerp_module_internal.eam_settings_of(_tenant);
  _release boolean; _checks boolean; _horizon integer; _tolerance integer; _post boolean; _exp uuid; _abs uuid;
  _basis text; _cal uuid; _hpd numeric; _approval boolean; _second boolean; _parts uuid;
  _over numeric; _auto boolean; _retention integer; _free boolean; _analytics boolean; _timing text; _assignee boolean; _holidays boolean; _block boolean;
  _wcheck text; _wdays numeric; _cdays numeric; _csecond boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['release_second_person','checks_required_for_final','default_call_horizon_days',
    'preventive_tolerance_days','post_labour_cost','labour_expense_account_id','labour_absorption_account_id',
    'availability_basis','availability_calendar_id','availability_hours_per_day','baseline_approval','baseline_second_person',
    'parts_consumption_account_id','over_issue_tolerance_pct','auto_scheduling','request_retention_days',
    'availability_includes_failure_free','analytics_required_before_issue','labour_posting_timing','assignee_only_confirms','hr_holidays_off','block_unavailable_assignment','warranty_check','warranty_alert_days','warranty_claim_days','warranty_claim_second_person','expected_version']);
  _release:=qerp_module_internal.eam_bool(_data,'release_second_person',(_cur->>'release_second_person')::boolean);
  _checks:=qerp_module_internal.eam_bool(_data,'checks_required_for_final',(_cur->>'checks_required_for_final')::boolean);
  _horizon:=coalesce(qerp_module_internal.eam_number(_data,'default_call_horizon_days'),(_cur->>'default_call_horizon_days')::numeric);
  _tolerance:=coalesce(qerp_module_internal.eam_number(_data,'preventive_tolerance_days'),(_cur->>'preventive_tolerance_days')::numeric);
  _post:=qerp_module_internal.eam_bool(_data,'post_labour_cost',(_cur->>'post_labour_cost')::boolean);
  _exp:=qerp_module_internal.eam_postable_account(_tenant,CASE WHEN _data ? 'labour_expense_account_id'
    THEN qerp_module_internal.eam_uuid(_data,'labour_expense_account_id') ELSE (_cur->>'labour_expense_account_id')::uuid END);
  _abs:=qerp_module_internal.eam_postable_account(_tenant,CASE WHEN _data ? 'labour_absorption_account_id'
    THEN qerp_module_internal.eam_uuid(_data,'labour_absorption_account_id') ELSE (_cur->>'labour_absorption_account_id')::uuid END);
  _basis:=qerp_module_internal.eam_choice(_data,'availability_basis',ARRAY['continuous','calendar'],_cur->>'availability_basis');
  _cal:=CASE WHEN _data ? 'availability_calendar_id' THEN qerp_module_internal.eam_uuid(_data,'availability_calendar_id')
    ELSE (_cur->>'availability_calendar_id')::uuid END;
  IF _cal IS DISTINCT FROM (_cur->>'availability_calendar_id')::uuid THEN _cal:=qerp_module_internal.eam_active_calendar(_tenant,_cal); END IF;
  _hpd:=coalesce(qerp_module_internal.eam_number(_data,'availability_hours_per_day'),(_cur->>'availability_hours_per_day')::numeric);
  _approval:=qerp_module_internal.eam_bool(_data,'baseline_approval',(_cur->>'baseline_approval')::boolean);
  _second:=qerp_module_internal.eam_bool(_data,'baseline_second_person',(_cur->>'baseline_second_person')::boolean);
  _parts:=CASE WHEN _data ? 'parts_consumption_account_id' THEN qerp_module_internal.eam_uuid(_data,'parts_consumption_account_id')
    ELSE (_cur->>'parts_consumption_account_id')::uuid END;
  IF _parts IS DISTINCT FROM (_cur->>'parts_consumption_account_id')::uuid THEN
    _parts:=qerp_module_internal.eam_postable_account(_tenant,_parts);
    PERFORM qerp_module_internal.eam_require('accounting.chart');
  END IF;
  -- Clé présente et vide = sans limite ; clé absente = valeur actuelle.
  _over:=CASE WHEN _data ? 'over_issue_tolerance_pct' THEN qerp_module_internal.eam_number(_data,'over_issue_tolerance_pct')
    ELSE (_cur->>'over_issue_tolerance_pct')::numeric END;
  _auto:=qerp_module_internal.eam_bool(_data,'auto_scheduling',(_cur->>'auto_scheduling')::boolean);
  _retention:=coalesce(qerp_module_internal.eam_number(_data,'request_retention_days'),(_cur->>'request_retention_days')::numeric);
  _free:=qerp_module_internal.eam_bool(_data,'availability_includes_failure_free',(_cur->>'availability_includes_failure_free')::boolean);
  _analytics:=qerp_module_internal.eam_bool(_data,'analytics_required_before_issue',(_cur->>'analytics_required_before_issue')::boolean);
  _timing:=qerp_module_internal.eam_choice(_data,'labour_posting_timing',ARRAY['confirmation','financial_close'],_cur->>'labour_posting_timing');
  _assignee:=qerp_module_internal.eam_bool(_data,'assignee_only_confirms',(_cur->>'assignee_only_confirms')::boolean);
  _holidays:=qerp_module_internal.eam_bool(_data,'hr_holidays_off',(_cur->>'hr_holidays_off')::boolean);
  _block:=qerp_module_internal.eam_bool(_data,'block_unavailable_assignment',(_cur->>'block_unavailable_assignment')::boolean);
  _wcheck:=qerp_module_internal.eam_choice(_data,'warranty_check',ARRAY['off','warn','reason'],_cur->>'warranty_check');
  -- Clé présente et vide = aucune alerte ; clé absente = valeur actuelle.
  _wdays:=CASE WHEN _data ? 'warranty_alert_days' THEN qerp_module_internal.eam_number(_data,'warranty_alert_days')
    ELSE (_cur->>'warranty_alert_days')::numeric END;
  IF _wdays IS NOT NULL AND (_wdays<>trunc(_wdays) OR _wdays NOT BETWEEN 1 AND 3650) THEN
    RAISE EXCEPTION 'Alerte de fin de garantie : entre 1 et 3650 jours entiers (vide = aucune alerte)' USING ERRCODE='QG050';
  END IF;
  -- Clé présente et vide = aucun délai de réclamation suivi ; clé absente = valeur actuelle.
  _cdays:=CASE WHEN _data ? 'warranty_claim_days' THEN qerp_module_internal.eam_number(_data,'warranty_claim_days')
    ELSE (_cur->>'warranty_claim_days')::numeric END;
  IF _cdays IS NOT NULL AND (_cdays<>trunc(_cdays) OR _cdays NOT BETWEEN 1 AND 3650) THEN
    RAISE EXCEPTION 'Délai de réclamation de garantie : entre 1 et 3650 jours entiers (vide = aucun délai)' USING ERRCODE='QG050';
  END IF;
  _csecond:=qerp_module_internal.eam_bool(_data,'warranty_claim_second_person',(_cur->>'warranty_claim_second_person')::boolean);
  IF _horizon NOT BETWEEN 0 AND 365 OR _tolerance NOT BETWEEN 0 AND 365 THEN
    RAISE EXCEPTION 'Horizon et tolérance entre 0 et 365 jours' USING ERRCODE='QG050';
  END IF;
  IF _hpd<=0 OR _hpd>24 THEN RAISE EXCEPTION 'Heures d''ouverture par jour : plus de 0 et au plus 24' USING ERRCODE='QG050'; END IF;
  IF _over IS NOT NULL AND (_over<0 OR _over>1000) THEN
    RAISE EXCEPTION 'Tolérance de sortie entre 0 et 1000 %% (vide = sans limite)' USING ERRCODE='QG050';
  END IF;
  IF _retention NOT BETWEEN 7 AND 3650 THEN
    RAISE EXCEPTION 'Conservation des requêtes entre 7 et 3650 jours' USING ERRCODE='QG050';
  END IF;
  IF _post AND (_exp IS NULL OR _abs IS NULL OR _exp=_abs) THEN
    RAISE EXCEPTION 'Comptabilisation de la main-d''œuvre : deux comptes distincts requis (charge et production immobilisée ou transfert)'
      USING ERRCODE='QG050';
  END IF;
  IF _post THEN PERFORM qerp_module_internal.eam_require('accounting.chart'); END IF;
  SELECT * INTO s FROM public.eam_settings x WHERE x.tenant_id=_tenant FOR UPDATE;
  IF FOUND THEN
    PERFORM qerp_module_internal.eam_version(_data,s.version);
    UPDATE public.eam_settings SET release_second_person=_release,checks_required_for_final=_checks,default_call_horizon_days=_horizon,
      preventive_tolerance_days=_tolerance,post_labour_cost=_post,labour_expense_account_id=_exp,labour_absorption_account_id=_abs,
      availability_basis=_basis,availability_calendar_id=_cal,availability_hours_per_day=_hpd,baseline_approval=_approval,
      baseline_second_person=_second,parts_consumption_account_id=_parts,over_issue_tolerance_pct=_over,auto_scheduling=_auto,
      request_retention_days=_retention,availability_includes_failure_free=_free,analytics_required_before_issue=_analytics,labour_posting_timing=_timing,assignee_only_confirms=_assignee,
      hr_holidays_off=_holidays,block_unavailable_assignment=_block,warranty_check=_wcheck,warranty_alert_days=_wdays,
      warranty_claim_days=_cdays,warranty_claim_second_person=_csecond,
      version=version+1,updated_at=now(),updated_by=auth.uid() WHERE tenant_id=_tenant;
  ELSE
    PERFORM qerp_module_internal.eam_version(_data,0);
    INSERT INTO public.eam_settings(tenant_id,release_second_person,checks_required_for_final,default_call_horizon_days,
      preventive_tolerance_days,post_labour_cost,labour_expense_account_id,labour_absorption_account_id,availability_basis,
      availability_calendar_id,availability_hours_per_day,baseline_approval,baseline_second_person,parts_consumption_account_id,
      over_issue_tolerance_pct,auto_scheduling,request_retention_days,availability_includes_failure_free,analytics_required_before_issue,
      labour_posting_timing,assignee_only_confirms,hr_holidays_off,block_unavailable_assignment,warranty_check,warranty_alert_days,warranty_claim_days,warranty_claim_second_person,updated_by)
    VALUES (_tenant,_release,_checks,_horizon,_tolerance,_post,_exp,_abs,_basis,_cal,_hpd,_approval,_second,_parts,
      _over,_auto,_retention,_free,_analytics,_timing,_assignee,_holidays,_block,_wcheck,_wdays,_cdays,_csecond,auth.uid());
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save',_data-'expected_version');
  RETURN jsonb_build_object('settings',qerp_module_internal.eam_settings_of(_tenant));
END $function$;

-- Coûts par ordre : montant accordé (réclamations acceptées, en tout ou partie, ou soldées) et montant récupéré (soldées),
-- à part. Le coût réel et les coûts figés à la clôture financière ne sont pas modifiés. Le reste est celui de V269.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_costs(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _p daterange; _rows jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to']);
  _p:=qerp_module_internal.eam_period(_data);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',w.id,'number',w.number,'title',w.title,'order_type',w.order_type,'status',w.status,
      'equipment_code',e.code,'equipment_name',e.name,'analytic_value_id',w.analytic_value_id,'analytic_code',v.code,'analytic_name',v.name,
      'financially_closed_at',w.financially_closed_at,'created_at',w.created_at)
      ||coalesce(w.financial_costs,qerp_module_internal.eam_costs_with_totals(qerp_module_internal.eam_order_costs(_tenant,w.id)))
      ||jsonb_build_object('warranty_granted',r.granted,'warranty_recovered',r.recovered)
      ORDER BY w.created_at DESC),'[]') INTO _rows
    FROM public.eam_work_orders w JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
    LEFT JOIN public.analytic_values v ON v.id=w.analytic_value_id
    CROSS JOIN LATERAL (SELECT coalesce(sum(l.granted_amount),0) AS granted,
        coalesce(sum(l.granted_amount) FILTER (WHERE c.status='settled'),0) AS recovered
      FROM public.eam_warranty_claims c JOIN public.eam_warranty_claim_lines l ON l.tenant_id=c.tenant_id AND l.claim_id=c.id
     WHERE c.tenant_id=w.tenant_id AND c.work_order_id=w.id AND c.status IN ('accepted','partial','settled')) r
   WHERE w.tenant_id=_tenant AND w.status<>'cancelled' AND w.created_at::date<@_p;
  RETURN jsonb_build_object('from',lower(_p),'to',upper(_p)-1,'orders',_rows);
END $function$;

-- Tendances : montant récupéré sous garantie par mois. Le reste est celui de V440.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_trends(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _months integer; _today date:=CURRENT_DATE; _m date; _end date; _k jsonb; _rows jsonb:='[]'::jsonb;
  _labour numeric; _missing numeric; _parts numeric; _services numeric; _recovered numeric; _i integer;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['months']);
  IF _data ? 'months' AND coalesce(_data->>'months','') NOT IN ('3','6','12') THEN
    RAISE EXCEPTION 'Période de tendance : 3, 6 ou 12 mois' USING ERRCODE='22023';
  END IF;
  _months:=coalesce((_data->>'months')::integer,12);

  FOR _i IN REVERSE _months-1..0 LOOP
    _m:=(date_trunc('month',_today)-make_interval(months=>_i))::date;
    _end:=least((_m+interval '1 month')::date-1,_today);
    _k:=qerp_module_internal.eam_read_kpis(_tenant,jsonb_build_object('from',_m,'to',_end));

    -- Coûts datés, mêmes règles que eam_order_costs (écran Coûts), ordres annulés exclus comme dans eam_read_costs.
    -- Main-d'œuvre : taux figé sur la confirmation ; sinon, sans opération, le taux commun des opérations de l'ordre ;
    -- avec opération, le taux de son poste. Contre-passations comprises (heures signées).
    SELECT coalesce(sum(c.hours*r.rate),0),coalesce(sum(c.hours) FILTER (WHERE r.rate IS NULL),0) INTO _labour,_missing
      FROM public.eam_confirmations c
      JOIN public.eam_work_orders w ON w.tenant_id=c.tenant_id AND w.id=c.work_order_id AND w.status<>'cancelled'
      LEFT JOIN public.eam_work_order_operations o ON o.tenant_id=c.tenant_id AND o.id=c.operation_id
      LEFT JOIN public.eam_work_centers wc ON wc.tenant_id=o.tenant_id AND wc.id=o.work_center_id
      CROSS JOIN LATERAL (SELECT coalesce(c.hourly_rate,CASE WHEN c.operation_id IS NULL THEN (
          SELECT CASE WHEN count(*)>0 AND count(*)=count(c2.hourly_rate) AND count(DISTINCT c2.hourly_rate)=1 THEN max(c2.hourly_rate) END
            FROM public.eam_work_order_operations o2
            LEFT JOIN public.eam_work_centers c2 ON c2.tenant_id=o2.tenant_id AND c2.id=o2.work_center_id
           WHERE o2.tenant_id=c.tenant_id AND o2.work_order_id=c.work_order_id)
        ELSE wc.hourly_rate END) AS rate) r
     WHERE c.tenant_id=_tenant AND c.work_date BETWEEN _m AND _end;

    -- Pièces : sorties moins retours, à la date et au coût enregistrés par eam_move_parts (la même valeur que
    -- issued_value / returned_value de l'ordre, ligne par ligne).
    SELECT coalesce(sum(CASE i.kind WHEN 'issue' THEN 1 ELSE -1 END*round(i.quantity*i.unit_cost,4)),0) INTO _parts
      FROM public.eam_work_order_issues i
      JOIN public.eam_work_orders w ON w.tenant_id=i.tenant_id AND w.id=i.work_order_id AND w.status<>'cancelled'
     WHERE i.tenant_id=_tenant AND i.movement_date BETWEEN _m AND _end;

    -- Prestations : factures fournisseur approuvées des demandes d'achat de prestation, à la date de facture.
    SELECT coalesce(sum(il.net_amount),0) INTO _services
      FROM public.eam_order_requisitions x
      JOIN public.eam_work_orders w ON w.tenant_id=x.tenant_id AND w.id=x.work_order_id AND w.status<>'cancelled'
      JOIN public.po_lines pl ON pl.requisition_line_id=x.requisition_line_id
      JOIN public.purchase_orders po ON po.id=pl.po_id AND po.tenant_id=_tenant AND po.status NOT IN ('cancelled','rejected')
      JOIN public.ap_invoice_lines il ON il.po_line_id=pl.id
      JOIN public.ap_invoices ai ON ai.id=il.invoice_id AND ai.tenant_id=_tenant
     WHERE x.tenant_id=_tenant AND x.service_id IS NOT NULL AND ai.approval_status='approved'
       AND ai.invoice_date BETWEEN _m AND _end;

    -- Garantie : montants accordés des réclamations soldées dans le mois (date du solde). Montré à part, jamais déduit du total.
    SELECT coalesce(sum(l.granted_amount),0) INTO _recovered
      FROM public.eam_warranty_claims c JOIN public.eam_warranty_claim_lines l ON l.tenant_id=c.tenant_id AND l.claim_id=c.id
     WHERE c.tenant_id=_tenant AND c.status='settled' AND c.settled_on BETWEEN _m AND _end;

    _rows:=_rows||jsonb_build_array(jsonb_build_object(
      'month',to_char(_m,'YYYY-MM'),'from',_m,'to',_end,'partial',_end<(_m+interval '1 month')::date-1,
      'backlog_orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.created_at::date<=_end
          AND (w.closed_at IS NULL OR w.closed_at::date>_end) AND (w.cancelled_at IS NULL OR w.cancelled_at::date>_end)),
      'created_orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.created_at::date BETWEEN _m AND _end),
      'closed_orders',_k->'closed_orders',
      'preventive_compliance_pct',_k->'preventive_compliance_pct','preventive_due',_k->'preventive_due',
      'preventive_on_time',_k->'preventive_on_time','preventive_skipped',_k->'preventive_skipped',
      'preventive_hours',_k->'preventive_hours','corrective_hours',_k->'corrective_hours',
      'failures',_k->'failures','mttr_hours',_k->'mttr_hours','mtbf_hours',_k->'mtbf_hours',
      'availability_pct',_k->'availability_pct','availability_equipment_count',_k->'availability_equipment_count',
      'costs',jsonb_build_object('labour',round(_labour,2),'parts',round(_parts,2),'services',round(_services,2),
        'total',round(_labour+_parts+_services,2),'labour_hours_without_rate',_missing,
        'warranty_recovered',round(_recovered,2))));
  END LOOP;
  RETURN jsonb_build_object('months',_months,'today',_today,'points',_rows);
END $function$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
  ('read_warranty_claims','eam_read_warranty_claims',true),
  ('read_claim_proposal','eam_read_claim_proposal',true),
  ('save_warranty_claim','eam_save_warranty_claim',false),
  ('send_warranty_claim','eam_send_warranty_claim',false),
  ('decide_warranty_claim','eam_decide_warranty_claim',false),
  ('settle_warranty_claim','eam_settle_warranty_claim',false),
  ('cancel_warranty_claim','eam_cancel_warranty_claim',false),
  ('record_claim_return','eam_record_claim_return',false);

SELECT public.install_tenant_isolation_triggers();

-- Comme V436 à V460 : les fonctions internes ne sont exécutables que par le dispatcher (SECURITY DEFINER).
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
