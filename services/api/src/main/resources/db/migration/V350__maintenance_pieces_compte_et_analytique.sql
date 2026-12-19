-- V350 : Maintenance, audit 47 (EAM-1). Les pièces sorties pour un ordre de maintenance étaient passées comme une
-- sortie de stock ordinaire (variation de stock / stock) sans la section analytique de l'ordre : le coût des pièces
-- par équipement n'existait que dans les tables de la maintenance. Décision du propriétaire (19/12/2026) : le compte
-- est sélectionnable lors du paramétrage. Vide = variation de stock (comportement antérieur), sans compte imposé.
-- La section analytique de l'ordre est portée sur la ligne de charge dans tous les cas.
ALTER TABLE public.eam_settings
  ADD COLUMN parts_consumption_account_id uuid,
  ADD FOREIGN KEY (parts_consumption_account_id,tenant_id) REFERENCES public.gl_accounts(id,tenant_id);

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_settings_of(_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce((SELECT jsonb_build_object('release_second_person',s.release_second_person,
                       'checks_required_for_final',s.checks_required_for_final,
                       'default_call_horizon_days',s.default_call_horizon_days,
                       'preventive_tolerance_days',s.preventive_tolerance_days,
                       'post_labour_cost',s.post_labour_cost,'labour_expense_account_id',s.labour_expense_account_id,
                       'labour_absorption_account_id',s.labour_absorption_account_id,
                       'availability_basis',s.availability_basis,'availability_calendar_id',s.availability_calendar_id,
                       'availability_hours_per_day',s.availability_hours_per_day,
                       'baseline_approval',s.baseline_approval,'baseline_second_person',s.baseline_second_person,
                       'parts_consumption_account_id',s.parts_consumption_account_id,'version',s.version)
                     FROM public.eam_settings s WHERE s.tenant_id=_tenant),
                  jsonb_build_object('release_second_person',true,'checks_required_for_final',true,
                    'default_call_horizon_days',14,'preventive_tolerance_days',0,'post_labour_cost',false,
                    'labour_expense_account_id',NULL,'labour_absorption_account_id',NULL,
                    'availability_basis','continuous','availability_calendar_id',NULL,'availability_hours_per_day',24,
                    'baseline_approval',false,'baseline_second_person',true,'parts_consumption_account_id',NULL,'version',0))
$$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_settings(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE s public.eam_settings%ROWTYPE; _cur jsonb:=qerp_module_internal.eam_settings_of(_tenant);
  _release boolean; _checks boolean; _horizon integer; _tolerance integer; _post boolean; _exp uuid; _abs uuid;
  _basis text; _cal uuid; _hpd numeric; _approval boolean; _second boolean; _parts uuid;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['release_second_person','checks_required_for_final','default_call_horizon_days',
    'preventive_tolerance_days','post_labour_cost','labour_expense_account_id','labour_absorption_account_id',
    'availability_basis','availability_calendar_id','availability_hours_per_day','baseline_approval','baseline_second_person',
    'parts_consumption_account_id','expected_version']);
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
  IF _horizon NOT BETWEEN 0 AND 365 OR _tolerance NOT BETWEEN 0 AND 365 THEN
    RAISE EXCEPTION 'Horizon et tolérance entre 0 et 365 jours' USING ERRCODE='QG050';
  END IF;
  IF _hpd<=0 OR _hpd>24 THEN RAISE EXCEPTION 'Heures d''ouverture par jour : plus de 0 et au plus 24' USING ERRCODE='QG050'; END IF;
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
      baseline_second_person=_second,parts_consumption_account_id=_parts,version=version+1,updated_at=now(),updated_by=auth.uid() WHERE tenant_id=_tenant;
  ELSE
    PERFORM qerp_module_internal.eam_version(_data,0);
    INSERT INTO public.eam_settings(tenant_id,release_second_person,checks_required_for_final,default_call_horizon_days,
      preventive_tolerance_days,post_labour_cost,labour_expense_account_id,labour_absorption_account_id,availability_basis,
      availability_calendar_id,availability_hours_per_day,baseline_approval,baseline_second_person,parts_consumption_account_id,updated_by)
    VALUES (_tenant,_release,_checks,_horizon,_tolerance,_post,_exp,_abs,_basis,_cal,_hpd,_approval,_second,_parts,auth.uid());
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save',_data-'expected_version');
  RETURN jsonb_build_object('settings',qerp_module_internal.eam_settings_of(_tenant));
END $$;

CREATE OR REPLACE FUNCTION public.on_stock_movement_je()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _permanent boolean;
  _stock_acc uuid; _variation_acc uuid;
  _entry_id uuid;
  _value numeric := COALESCE(NEW.total_value, 0);
  _is_in boolean := COALESCE(NEW.quantity, 0) > 0;
  _label text;
  _maint_acc uuid; _section uuid;
BEGIN
  IF NEW.journal_entry_id IS NOT NULL OR NEW.status <> 'posted' OR _value <= 0 THEN RETURN NEW; END IF;
  -- Un transfert entre dépôts ne change pas la valeur du stock de la société.
  IF NEW.movement_type LIKE 'transfer%' THEN RETURN NEW; END IF;

  SELECT auto_je_on_movement INTO _permanent FROM public.inventory_settings WHERE tenant_id = NEW.tenant_id;
  IF NOT COALESCE(_permanent, true) THEN RETURN NEW; END IF;   -- inventaire intermittent

  -- Stock d'un dépôt de consolidation ou de transit : 381 « marchandises en cours de route » (V132).
  _stock_acc := public.require_posting_account(NEW.tenant_id, public.warehouse_stock_role(NEW.warehouse_id), public.item_account_set(NEW.item_id));
  _variation_acc := public.require_posting_account(NEW.tenant_id, 'STOCK_VARIATION', public.item_account_set(NEW.item_id));

  -- V350 : pièces sorties pour un ordre de maintenance (ou rendues) : compte choisi dans le paramétrage de la
  -- maintenance (vide = variation de stock, comportement antérieur) et section analytique de l'ordre.
  IF NEW.movement_type IN ('maintenance_issue', 'maintenance_return') AND NEW.reference_type = 'eam_work_order' THEN
    SELECT s.parts_consumption_account_id INTO _maint_acc FROM public.eam_settings s WHERE s.tenant_id = NEW.tenant_id;
    IF _maint_acc IS NOT NULL THEN
      PERFORM 1 FROM public.gl_accounts a
       WHERE a.id = _maint_acc AND a.tenant_id = NEW.tenant_id AND a.is_active AND NOT COALESCE(a.is_header, false);
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Compte des pièces de maintenance inactif ou de regroupement : choisissez-en un autre dans les paramètres de la maintenance'
          USING ERRCODE = 'QG001';
      END IF;
      _variation_acc := _maint_acc;
    END IF;
    SELECT w.analytic_value_id INTO _section FROM public.eam_work_orders w
     WHERE w.id = NEW.reference_id AND w.tenant_id = NEW.tenant_id;
  END IF;

  _label := CASE NEW.movement_type
              WHEN 'receipt' THEN 'Entrée en stock — réception'
              WHEN 'customer_return' THEN 'Entrée en stock — retour client'
              WHEN 'delivery' THEN 'Sortie de stock — livraison'
              WHEN 'supplier_return' THEN 'Sortie de stock — retour fournisseur'
              WHEN 'maintenance_issue' THEN 'Sortie de stock — maintenance'
              WHEN 'maintenance_return' THEN 'Retour en stock — maintenance'
              WHEN 'adjustment' THEN CASE WHEN _is_in THEN 'Ajustement de stock (excédent)' ELSE 'Ajustement de stock (manquant)' END
              ELSE CASE WHEN _is_in THEN 'Entrée en stock' ELSE 'Sortie de stock' END || ' — ' || NEW.movement_type
            END;

  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (NEW.tenant_id, 'JE-STK-' || to_char(now(), 'YYYYMMDD') || '-' || substr(NEW.id::text, 1, 8),
          COALESCE(NEW.movement_date, CURRENT_DATE), _label, 'stock_movement', 'draft', NEW.created_by)
  RETURNING id INTO _entry_id;

  IF _is_in THEN
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_entry_id, _stock_acc, _value, 0, _label), (_entry_id, _variation_acc, 0, _value, _label);
  ELSE
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_entry_id, _variation_acc, _value, 0, _label), (_entry_id, _stock_acc, 0, _value, _label);
  END IF;

  IF _section IS NOT NULL THEN PERFORM public.impute_entry_analytics(_entry_id, ARRAY[_section]); END IF;

  UPDATE public.journal_entries SET status = 'posted', posted_by = NEW.created_by, posted_at = now() WHERE id = _entry_id;
  UPDATE public.stock_movements SET journal_entry_id = _entry_id WHERE id = NEW.id;
  RETURN NEW;
END $function$;

SELECT public.install_tenant_isolation_triggers();
