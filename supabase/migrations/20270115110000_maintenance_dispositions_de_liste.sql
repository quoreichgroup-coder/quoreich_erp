-- V481 — Maintenance, gestion des travaux, lot C : dispositions nommées des listes.
--
-- Référence : audit des retours du propriétaire du 25/12/2026 (§ 8). Modèle SAP (dispositions ALV) : disposition système
-- toujours disponible, dispositions personnelles, dispositions de la société gérées par un droit dédié.
--
--   1. eam_list_layouts : colonnes affichées, ordre, largeurs, tri et filtres d'une liste. Sans propriétaire = société.
--   2. eam_list_layout_choices : disposition d'ouverture de chacun ; sans choix, celle de la société ; sinon le système.
--   3. Une disposition ne donne accès à aucune donnée : elle ne fait que présenter les lignes que la liste rend déjà.

INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
 ('maintenance.layouts','maintenance','layouts','Gérer les dispositions de liste communes à la société');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES ('admin','maintenance.layouts');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,'maintenance.layouts' FROM public.erp_roles r WHERE r.is_system AND r.code='admin'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

CREATE TABLE public.eam_list_layouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  list_id text NOT NULL CHECK (list_id ~ '^[a-z][a-z0-9-]{1,39}$'),
  name text NOT NULL CHECK (btrim(name)<>'' AND length(name)<=60),
  -- Vide : disposition de la société, visible par tous.
  owner_id uuid,
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition)='object' AND length(definition::text)<=8000),
  is_default boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  CHECK (NOT is_default OR owner_id IS NULL)
);
CREATE UNIQUE INDEX eam_list_layouts_name ON public.eam_list_layouts
  (tenant_id,list_id,coalesce(owner_id,'00000000-0000-0000-0000-000000000000'::uuid),lower(btrim(name)));
CREATE UNIQUE INDEX eam_list_layouts_default ON public.eam_list_layouts(tenant_id,list_id) WHERE is_default;

CREATE TABLE public.eam_list_layout_choices (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  list_id text NOT NULL CHECK (list_id ~ '^[a-z][a-z0-9-]{1,39}$'),
  -- Vide : la disposition système, même quand la société en propose une par défaut.
  layout_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,user_id,list_id),
  FOREIGN KEY (tenant_id,layout_id) REFERENCES public.eam_list_layouts(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX eam_list_layout_choices_layout ON public.eam_list_layout_choices(tenant_id,layout_id);

DO $$
DECLARE t text; _own text;
BEGIN
  FOREACH t IN ARRAY ARRAY['eam_list_layouts','eam_list_layout_choices'] LOOP
    -- Une disposition personnelle n'est lue que par son propriétaire, un choix que par son auteur.
    _own:=CASE t WHEN 'eam_list_layouts' THEN '(owner_id IS NULL OR owner_id = (SELECT auth.uid()))' ELSE 'user_id = (SELECT auth.uid())' END;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
    EXECUTE format('CREATE POLICY "Lecture société" ON public.%I FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND %s)',t,_own);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))',t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))',t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Maintenance''))) WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))',t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))',t);
    EXECUTE format('CREATE POLICY eam_access_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.can_access_alert_module(''Maintenance'')))',t);
  END LOOP;
END $$;

CREATE FUNCTION qerp_module_internal.eam_read_layouts(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _list text; _choice public.eam_list_layout_choices%ROWTYPE; _chosen boolean;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['list_id']);
  _list:=qerp_module_internal.eam_text(_data,'list_id',40,true);
  SELECT * INTO _choice FROM public.eam_list_layout_choices c WHERE c.tenant_id=_tenant AND c.user_id=auth.uid() AND c.list_id=_list;
  _chosen:=FOUND;
  RETURN jsonb_build_object(
    'can_publish',public.has_permission(auth.uid(),'maintenance.layouts') IS TRUE,
    'chosen',_chosen,
    'opening_id',CASE WHEN _chosen THEN _choice.layout_id
      ELSE (SELECT l.id FROM public.eam_list_layouts l WHERE l.tenant_id=_tenant AND l.list_id=_list AND l.is_default) END,
    'layouts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'public',l.owner_id IS NULL,'is_default',l.is_default,
        'version',l.version,'definition',l.definition) ORDER BY l.owner_id IS NOT NULL,lower(l.name))
      FROM public.eam_list_layouts l WHERE l.tenant_id=_tenant AND l.list_id=_list AND (l.owner_id IS NULL OR l.owner_id=auth.uid())),'[]'));
END $$;

-- Disposition que l'appelant peut modifier : la sienne, ou celle de la société avec le droit dédié.
CREATE FUNCTION qerp_module_internal.eam_layout_for_write(_tenant uuid,_data jsonb) RETURNS public.eam_list_layouts
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _l public.eam_list_layouts%ROWTYPE;
BEGIN
  SELECT * INTO _l FROM public.eam_list_layouts l WHERE l.tenant_id=_tenant AND l.id=qerp_module_internal.eam_uuid(_data,'id',true)
    AND (l.owner_id IS NULL OR l.owner_id=auth.uid()) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Disposition introuvable' USING ERRCODE='42501'; END IF;
  IF _l.owner_id IS NULL THEN PERFORM qerp_module_internal.eam_require('maintenance.layouts'); END IF;
  PERFORM qerp_module_internal.eam_version(_data,_l.version);
  RETURN _l;
END $$;

CREATE FUNCTION qerp_module_internal.eam_save_layout(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _l public.eam_list_layouts%ROWTYPE; _def jsonb:=_data->'definition'; _public boolean; _default boolean; _name text; _list text;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','list_id','name','public','is_default','definition']);
  IF _def IS NOT NULL THEN
    IF jsonb_typeof(_def)<>'object' THEN RAISE EXCEPTION 'Disposition invalide' USING ERRCODE='22023'; END IF;
    PERFORM qerp_module_internal.eam_only(_def,ARRAY['order','hidden','widths','sorts','filters']);
    IF length(_def::text)>8000 THEN RAISE EXCEPTION 'Disposition trop longue : retirez des filtres' USING ERRCODE='QG050'; END IF;
  END IF;
  IF _data ? 'id' THEN
    IF _data ? 'public' OR _data ? 'list_id' THEN
      RAISE EXCEPTION 'La liste et la portée d''une disposition ne changent pas : enregistrez-en une nouvelle' USING ERRCODE='QG050';
    END IF;
    _l:=qerp_module_internal.eam_layout_for_write(_tenant,_data);
    _public:=_l.owner_id IS NULL; _list:=_l.list_id;
  ELSE
    _list:=qerp_module_internal.eam_text(_data,'list_id',40,true);
    IF _list !~ '^[a-z][a-z0-9-]{1,39}$' THEN RAISE EXCEPTION 'Liste inconnue' USING ERRCODE='22023'; END IF;
    _public:=qerp_module_internal.eam_bool(_data,'public',false);
    IF _public THEN PERFORM qerp_module_internal.eam_require('maintenance.layouts'); END IF;
    IF _def IS NULL THEN RAISE EXCEPTION 'Champ requis : definition' USING ERRCODE='22023'; END IF;
    IF (SELECT count(*) FROM public.eam_list_layouts l WHERE l.tenant_id=_tenant AND l.list_id=_list
         AND l.owner_id IS NOT DISTINCT FROM CASE WHEN _public THEN NULL ELSE auth.uid() END)>=30 THEN
      RAISE EXCEPTION 'Trente dispositions au plus par liste : supprimez-en une' USING ERRCODE='QG050';
    END IF;
  END IF;
  _name:=qerp_module_internal.eam_text(_data,'name',60,NOT (_data ? 'id'));
  _default:=qerp_module_internal.eam_bool(_data,'is_default',coalesce(_l.is_default,false));
  IF _default AND NOT _public THEN
    RAISE EXCEPTION 'Seule une disposition de la société peut être proposée à tous' USING ERRCODE='QG050';
  END IF;
  IF _default THEN
    UPDATE public.eam_list_layouts SET is_default=false,version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND list_id=_list AND is_default AND id IS DISTINCT FROM _l.id;
  END IF;
  BEGIN
    IF _l.id IS NULL THEN
      INSERT INTO public.eam_list_layouts(tenant_id,list_id,name,owner_id,definition,is_default,updated_by)
      VALUES (_tenant,_list,_name,CASE WHEN NOT _public THEN auth.uid() END,_def,_default,auth.uid()) RETURNING * INTO _l;
    ELSE
      UPDATE public.eam_list_layouts SET name=coalesce(_name,name),definition=coalesce(_def,definition),is_default=_default,
        version=version+1,updated_by=auth.uid(),updated_at=now() WHERE tenant_id=_tenant AND id=_l.id RETURNING * INTO _l;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'Une disposition porte déjà ce nom : %',_name USING ERRCODE='QG050';
  END;
  RETURN jsonb_build_object('layout',jsonb_build_object('id',_l.id,'name',_l.name,'public',_public,'is_default',_l.is_default,
    'version',_l.version,'definition',_l.definition));
END $$;

CREATE FUNCTION qerp_module_internal.eam_delete_layout(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _l public.eam_list_layouts%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version']);
  _l:=qerp_module_internal.eam_layout_for_write(_tenant,_data);
  -- Les choix d'ouverture qui la citaient partent avec elle : la liste s'ouvre alors comme sans choix.
  DELETE FROM public.eam_list_layouts WHERE tenant_id=_tenant AND id=_l.id;
  RETURN jsonb_build_object('deleted',_l.id);
END $$;

-- Disposition d'ouverture de l'appelant ; layout_id vide = disposition système.
CREATE FUNCTION qerp_module_internal.eam_choose_layout(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _list text; _id uuid;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['list_id','layout_id']);
  _list:=qerp_module_internal.eam_text(_data,'list_id',40,true);
  IF _list !~ '^[a-z][a-z0-9-]{1,39}$' THEN RAISE EXCEPTION 'Liste inconnue' USING ERRCODE='22023'; END IF;
  _id:=qerp_module_internal.eam_uuid(_data,'layout_id');
  IF _id IS NOT NULL THEN
    PERFORM 1 FROM public.eam_list_layouts l WHERE l.tenant_id=_tenant AND l.id=_id AND l.list_id=_list
      AND (l.owner_id IS NULL OR l.owner_id=auth.uid());
    IF NOT FOUND THEN RAISE EXCEPTION 'Disposition introuvable' USING ERRCODE='42501'; END IF;
  END IF;
  INSERT INTO public.eam_list_layout_choices(tenant_id,user_id,list_id,layout_id) VALUES (_tenant,auth.uid(),_list,_id)
  ON CONFLICT (tenant_id,user_id,list_id) DO UPDATE SET layout_id=excluded.layout_id,updated_at=now();
  RETURN jsonb_build_object('opening_id',_id);
END $$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
 ('read_layouts','eam_read_layouts',true),('save_layout','eam_save_layout',false),
 ('delete_layout','eam_delete_layout',false),('choose_layout','eam_choose_layout',false);

SELECT public.install_tenant_isolation_triggers();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
