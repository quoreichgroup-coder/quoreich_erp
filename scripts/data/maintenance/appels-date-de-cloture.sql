-- Rapport en LECTURE SEULE : appels soldés avant V436 à la date de clôture de l'ordre, alors que les derniers travaux
-- confirmés datent d'un autre jour. Rien n'est corrigé : l'échéance suivante a pu être appelée depuis, la décision est humaine.
-- Usage : psql -v ON_ERROR_STOP=1 -v societe=<uuid> -f scripts/data/maintenance/appels-date-de-cloture.sql
BEGIN TRANSACTION READ ONLY;
SELECT p.code AS plan, p.scheduling AS mode, w.number AS ordre, coalesce(x.due_date::text, trim_scale(x.due_counter)::text) AS echeance,
       x.completed_on AS realise_enregistre, t.derniers_travaux, x.completed_on - t.derniers_travaux AS ecart_jours
  FROM public.eam_plan_calls x
  JOIN public.eam_maintenance_plans p ON p.tenant_id = x.tenant_id AND p.id = x.plan_id
  JOIN public.eam_work_orders w ON w.tenant_id = x.tenant_id AND w.id = x.work_order_id
  JOIN LATERAL (SELECT max(c.work_date) AS derniers_travaux FROM public.eam_confirmations c
    WHERE c.tenant_id = x.tenant_id AND c.work_order_id = w.id AND c.reversal_of IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id = c.tenant_id AND r.reversal_of = c.id)) t ON true
 WHERE x.tenant_id = :'societe'::uuid AND x.status = 'completed' AND t.derniers_travaux IS DISTINCT FROM x.completed_on
   AND t.derniers_travaux IS NOT NULL
 ORDER BY p.code, x.completed_on;
ROLLBACK;
