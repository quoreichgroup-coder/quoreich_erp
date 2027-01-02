-- A. Régularisations comptabilisées qui ont pu annuler des variables (constat 1)
SELECT r.tenant_id, r.period, r.id AS regularisation, e.matricule, c.code_snapshot, c.amount
  FROM payroll_runs r JOIN payroll_component_lines c ON c.run_id = r.id JOIN employees e ON e.id = c.employee_id
 WHERE r.run_kind = 'regularization' AND r.status = 'posted' AND c.amount < 0
   AND EXISTS (SELECT 1 FROM payroll_run_variables v JOIN payroll_runs o ON o.id = v.run_id JOIN hr_payroll_components k ON k.id = v.component_id
                WHERE o.tenant_id = r.tenant_id AND o.period = r.period AND o.id <> r.id AND v.employee_id = c.employee_id AND v.status = 'approved' AND k.code = c.code_snapshot);
-- B. Temps encore attachés à un cycle contrepassé (constat 2) : vérifier qu'ils n'ont pas été ressaisis avant de les libérer
SELECT t.tenant_id, t.id, e.matricule, t.start_date, t.end_date, r.period FROM hr_time_requests t
  JOIN payroll_runs r ON r.id = t.payroll_run_id AND r.status = 'reversed' JOIN employees e ON e.id = t.employee_id;
-- C. Régularisations comptabilisées après la contrepassation de leur cycle (constat 3)
SELECT r.tenant_id, r.id, r.period FROM payroll_runs r JOIN payroll_runs o ON o.id = r.regularizes_run_id
 WHERE r.status = 'posted' AND o.status = 'reversed';
