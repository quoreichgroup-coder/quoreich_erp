-- Maintenance après MVP, lot E1 (22/12/2026) : tendances mensuelles pour les graphiques.
-- Lecture seule : une fonction ajoutée au registre des lectures, sans table, colonne ni donnée modifiée.
-- Règles :
--  * chaque mois reprend exactement les indicateurs de période de l'écran Indicateurs (eam_read_kpis sur le mois) ;
--  * le carnet d'ordres est reconstruit à la fin du mois (création, clôture technique, annulation) : nombre d'ordres
--    seulement, car les heures prévues et les dates planifiées d'hier ne sont pas conservées ;
--  * les coûts sont rattachés au mois des travaux (décision D-A) : heures au jour des travaux au taux figé,
--    pièces à la date du mouvement de stock, prestations à la date de la facture fournisseur approuvée ;
--  * un indicateur inconnu reste null (jamais 0) ; le mois en cours est signalé partiel ; les heures sans taux sont
--    comptées à part au lieu d'être valorisées à zéro.

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_trends(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _months integer; _today date:=CURRENT_DATE; _m date; _end date; _k jsonb; _rows jsonb:='[]'::jsonb;
  _labour numeric; _missing numeric; _parts numeric; _services numeric; _i integer;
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

    -- Main-d'œuvre : taux figé sur la confirmation, sinon taux du poste de l'opération ; contre-passations comprises (heures signées).
    SELECT coalesce(sum(c.hours*coalesce(c.hourly_rate,wc.hourly_rate)),0),
           coalesce(sum(c.hours) FILTER (WHERE coalesce(c.hourly_rate,wc.hourly_rate) IS NULL),0)
      INTO _labour,_missing
      FROM public.eam_confirmations c
      LEFT JOIN public.eam_work_order_operations o ON o.tenant_id=c.tenant_id AND o.id=c.operation_id
      LEFT JOIN public.eam_work_centers wc ON wc.tenant_id=o.tenant_id AND wc.id=o.work_center_id
     WHERE c.tenant_id=_tenant AND c.work_date BETWEEN _m AND _end;

    -- Pièces : sorties moins retours, à la date et au coût du mouvement de stock.
    SELECT coalesce(sum(-s.quantity*s.unit_cost),0) INTO _parts
      FROM public.stock_movements s
     WHERE s.tenant_id=_tenant AND s.reference_type='eam_work_order'
       AND s.movement_type IN ('maintenance_issue','maintenance_return') AND s.movement_date BETWEEN _m AND _end;

    -- Prestations : factures fournisseur approuvées des demandes d'achat de prestation des ordres.
    SELECT coalesce(sum(il.net_amount),0) INTO _services
      FROM public.eam_order_requisitions x
      JOIN public.po_lines pl ON pl.requisition_line_id=x.requisition_line_id
      JOIN public.purchase_orders po ON po.id=pl.po_id AND po.tenant_id=_tenant AND po.status NOT IN ('cancelled','rejected')
      JOIN public.ap_invoice_lines il ON il.po_line_id=pl.id
      JOIN public.ap_invoices ai ON ai.id=il.invoice_id AND ai.tenant_id=_tenant
     WHERE x.tenant_id=_tenant AND x.service_id IS NOT NULL AND ai.approval_status='approved'
       AND ai.invoice_date BETWEEN _m AND _end;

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
        'total',round(_labour+_parts+_services,2),'labour_hours_without_rate',_missing)));
  END LOOP;
  RETURN jsonb_build_object('months',_months,'today',_today,'points',_rows);
END $$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES ('read_trends','eam_read_trends',true);
