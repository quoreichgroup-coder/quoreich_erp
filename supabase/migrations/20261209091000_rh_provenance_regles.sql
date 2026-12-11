-- MVP-08: conserver la source serveur des brouillons de règles repris.
ALTER TABLE public.payroll_rule_versions
  ADD COLUMN source_kind text CHECK (source_kind IS NULL OR source_kind IN ('version','legacy_settings')),
  ADD COLUMN source_version_id uuid,
  ADD COLUMN source_snapshot jsonb;

ALTER TABLE public.payroll_rule_versions
  ADD CONSTRAINT payroll_rule_versions_source_same_tenant
  FOREIGN KEY (source_version_id,tenant_id)
  REFERENCES public.payroll_rule_versions(id,tenant_id) DEFERRABLE INITIALLY IMMEDIATE;

CREATE FUNCTION public.save_payroll_rule_version_with_source(_input jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  _tenant uuid:=public.get_user_tenant_id(auth.uid());
  _id uuid:=NULLIF(_input->>'id','')::uuid;
  _saved uuid;
  _kind text;
  _source uuid;
  _snapshot jsonb;
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(),'view_sensitive') THEN
    RAISE EXCEPTION 'Droit sensible requis pour reprendre les règles de paie' USING ERRCODE='42501';
  END IF;
  PERFORM public.require_company_module('HR');

  IF _id IS NOT NULL THEN
    SELECT source_kind,source_version_id,source_snapshot INTO _kind,_source,_snapshot
      FROM public.payroll_rule_versions WHERE id=_id AND tenant_id=_tenant AND status='draft' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Brouillon introuvable dans la société courante' USING ERRCODE='42501'; END IF;
    -- Provenance d'origine immuable lorsqu'elle a déjà été enregistrée.
    IF _kind IS NULL THEN
      _kind:=NULLIF(_input->>'source_kind','');
      _source:=NULLIF(_input->>'source_version_id','')::uuid;
    END IF;
  ELSE
    _kind:=NULLIF(_input->>'source_kind','');
    _source:=NULLIF(_input->>'source_version_id','')::uuid;
  END IF;

  IF _kind IS NULL THEN
    _source:=NULL;
    _snapshot:=NULL;
  ELSIF _kind NOT IN ('version','legacy_settings') THEN
    RAISE EXCEPTION 'Type de source invalide' USING ERRCODE='QG028';
  ELSIF _kind='version' THEN
    IF _source IS NULL OR NOT EXISTS(SELECT 1 FROM public.payroll_rule_versions WHERE id=_source AND tenant_id=_tenant) THEN
      RAISE EXCEPTION 'Version source introuvable dans la société courante' USING ERRCODE='42501';
    END IF;
    IF _snapshot IS NULL THEN
      SELECT jsonb_build_object('kind','version','version_id',v.id,'captured_at',now(),
        'definition',to_jsonb(v)-'tenant_id'-'created_by'-'validated_by'-'archived_by'-'source_snapshot'
          || jsonb_build_object('contributions',COALESCE((SELECT jsonb_agg(to_jsonb(c)-'tenant_id' ORDER BY c.sort_order,c.code)
            FROM public.payroll_contributions c WHERE c.version_id=v.id),'[]'::jsonb)))
        INTO _snapshot FROM public.payroll_rule_versions v WHERE v.id=_source AND v.tenant_id=_tenant;
    END IF;
  ELSE
    _source:=NULL;
    IF _snapshot IS NULL THEN
      _snapshot:=jsonb_build_object('kind','legacy_settings','captured_at',now(),
        'definition',public.get_hr_payroll_settings());
    END IF;
  END IF;

  _saved:=public.save_payroll_rule_version(_input - 'source_snapshot');
  UPDATE public.payroll_rule_versions SET source_kind=_kind,source_version_id=_source,source_snapshot=_snapshot
    WHERE id=_saved AND tenant_id=_tenant AND status='draft';
  IF NOT FOUND THEN RAISE EXCEPTION 'La provenance ne peut être ajoutée qu''à un brouillon' USING ERRCODE='QG028'; END IF;
  RETURN _saved;
END $$;

REVOKE ALL ON FUNCTION public.save_payroll_rule_version_with_source(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_payroll_rule_version_with_source(jsonb) TO authenticated;
