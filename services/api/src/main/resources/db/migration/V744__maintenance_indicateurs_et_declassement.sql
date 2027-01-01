-- V744 : Maintenance, indicateurs de la société calculés sur les totaux, panne comptée une fois, déclassement (audit 86 : M4, M15, S-17).

-- Une moyenne de moyennes donnait le même poids à une machine en panne une fois et à une machine en panne neuf fois.
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_reliability(uuid,jsonb,boolean)'::regprocedure,v.old,v.new) FROM (VALUES
  ('AS mttr
','AS mttr,
          sum(extract(epoch FROM breakdown_end-breakdown_start)/3600.0) FILTER (WHERE breakdown_end IS NOT NULL) AS repair_hours
'),
  ('''mttr_hours'',CASE','''repaired'',coalesce(a.repaired,0),''repair_hours'',round(coalesce(a.repair_hours,0),2),''mttr_hours'',CASE')) v(old,new);
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_kpis(uuid,jsonb,boolean)'::regprocedure,v.old,v.new) FROM (VALUES
  ('(SELECT round(avg((x->>''mttr_hours'')::numeric),2) FROM jsonb_array_elements(_rel->''equipment'') x WHERE x->>''mttr_hours'' IS NOT NULL)',
   '(SELECT round(sum((x->>''repair_hours'')::numeric)/nullif(sum((x->>''repaired'')::numeric),0),2) FROM jsonb_array_elements(_rel->''equipment'') x)'),
  ('(SELECT round(avg((x->>''mtbf_hours'')::numeric),2) FROM jsonb_array_elements(_rel->''equipment'') x WHERE x->>''mtbf_hours'' IS NOT NULL)',
   '(SELECT round(sum((x->>''operating_hours'')::numeric-(x->>''operating_downtime_hours'')::numeric)/nullif(sum((x->>''failures'')::numeric),0),2)
      FROM jsonb_array_elements(_rel->''equipment'') x WHERE x->>''mtbf_hours'' IS NOT NULL)')) v(old,new);
-- Tendances : une panne longue se compte au mois de son début ; ses heures restent dans chaque mois.
SELECT qerp_module_internal.patch_function(p.oid::regprocedure,'''failures'',_k->''failures'',',
  '''failures'',(SELECT count(*) FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.breakdown AND n.status<>''rejected'' AND n.breakdown_start::date BETWEEN _m AND _end),')
FROM pg_proc p WHERE p.pronamespace='qerp_module_internal'::regnamespace AND p.prosrc LIKE '%''failures'',_k->''failures'',%';

-- Un équipement remis à quelqu'un se rend avant d'être déclassé.
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_decommission(uuid,jsonb)'::regprocedure,
  '  PERFORM qerp_module_internal.eam_before_decommission(_tenant,_o.equipment_id);',
  '  SELECT coalesce(h.holder->>''name'',''une personne'') INTO _open FROM public.inventory_equipment e JOIN public.inventory_equipment_events h ON h.id=e.custody_event_id
    WHERE e.tenant_id=_tenant AND e.id=_o.equipment_id;
  IF FOUND THEN RAISE EXCEPTION ''Équipement encore remis à % : enregistrez son retour avant le déclassement'',_open USING ERRCODE=''QG050''; END IF;
  PERFORM qerp_module_internal.eam_before_decommission(_tenant,_o.equipment_id);');
