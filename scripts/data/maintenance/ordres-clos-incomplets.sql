-- Rapport en LECTURE SEULE : ordres clôturés avant V435 alors qu'une opération n'avait pas de confirmation finale,
-- ou qu'un contrôle de checklist était resté sans réponse. Rien n'est rouvert ni corrigé : la décision est humaine.
-- Usage : psql -v ON_ERROR_STOP=1 -v societe=<uuid> -f scripts/data/maintenance/ordres-clos-incomplets.sql
BEGIN TRANSACTION READ ONLY;
WITH ouvertes AS (
  SELECT o.tenant_id, o.work_order_id, array_agg(o.seq ORDER BY o.seq) AS operations
    FROM public.eam_work_order_operations o
   WHERE o.tenant_id = :'societe'::uuid
     AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations c
       WHERE c.tenant_id = o.tenant_id AND c.work_order_id = o.work_order_id AND c.is_final AND c.reversal_of IS NULL
         AND (c.operation_id = o.id OR c.operation_id IS NULL)
         AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id = c.tenant_id AND r.reversal_of = c.id))
   GROUP BY 1, 2),
controles AS (
  SELECT k.tenant_id, o.work_order_id, count(*) AS sans_reponse
    FROM public.eam_work_order_checks k JOIN public.eam_work_order_operations o ON o.tenant_id = k.tenant_id AND o.id = k.operation_id
   WHERE k.tenant_id = :'societe'::uuid AND k.result IS NULL GROUP BY 1, 2)
SELECT w.number AS ordre, w.order_type AS type, w.closed_at::date AS cloture_le, w.financially_closed_at::date AS cloture_financiere,
       u.operations AS operations_non_terminees, coalesce(k.sans_reponse, 0) AS controles_sans_reponse
  FROM public.eam_work_orders w
  LEFT JOIN ouvertes u ON u.tenant_id = w.tenant_id AND u.work_order_id = w.id
  LEFT JOIN controles k ON k.tenant_id = w.tenant_id AND k.work_order_id = w.id
 WHERE w.tenant_id = :'societe'::uuid AND w.status = 'technically_closed' AND (u.work_order_id IS NOT NULL OR k.work_order_id IS NOT NULL)
 ORDER BY w.closed_at;
ROLLBACK;
