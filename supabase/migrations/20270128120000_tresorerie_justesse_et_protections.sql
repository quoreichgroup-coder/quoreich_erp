-- V514 : trésorerie, justesse et protections (audit 69, lot A ; décisions D4, D5 et D6 du propriétaire, 27/12/2026).
-- Aucune écriture ni aucun montant existant n'est modifié.

-- ─── Droit : rouvrir un rapprochement validé ───
INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('treasury.reopen_recon', 'treasury', 'reopen_recon', 'Rouvrir le dernier rapprochement bancaire validé');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code) VALUES
  ('admin', 'treasury.reopen_recon'), ('treasury_manager', 'treasury.reopen_recon');
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT r.id, 'treasury.reopen_recon' FROM public.erp_roles r WHERE r.is_system AND r.code IN ('admin', 'treasury_manager') ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

ALTER TABLE public.treasury_settings ADD COLUMN allow_negative_cash boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.treasury_settings.allow_negative_cash IS 'Autoriser une caisse négative (V514) : non par défaut, une sortie ne dépasse pas les espèces présentes à sa date';

-- ─── Relevés, rapprochements et clôtures : écrits par les seules fonctions ───
-- Les lignes de relevé suivent en V515, avec la fonction qui les rapproche.
DROP POLICY "Import habilité" ON public.bank_statements;
DROP POLICY "Rapprochement habilité" ON public.bank_reconciliations;
DROP POLICY "tenant_treasury_closes_insert" ON public.treasury_period_closes;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.bank_statements, public.bank_reconciliations, public.treasury_period_closes FROM PUBLIC, anon, authenticated;

-- ─── D4 : contreparties refusées ───
-- NULL = compte utilisable. Un compte collectif de tiers se mouvemente par un règlement, une avance ou un remboursement ;
-- un autre compte de trésorerie, par un virement (sinon un seul des deux comptes bouge).
CREATE FUNCTION qerp_module_internal.treasury_counterpart_refusal(_tenant uuid, _account uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.bank_accounts b WHERE b.tenant_id = _tenant AND b.gl_account_id = g.id)
      THEN format('Compte %s : c''est un compte de trésorerie. Enregistrez un virement interne : les deux comptes bougeront.', g.code)
    WHEN x.side = 'AR'
      THEN format('Compte %s : compte de clients. Enregistrez un encaissement, un acompte ou un remboursement dans Comptes clients.', g.code)
    WHEN x.side = 'AP'
      THEN format('Compte %s : compte de fournisseurs. Enregistrez un règlement, une avance ou un remboursement dans Comptes fournisseurs.', g.code) END
    FROM public.gl_accounts g
    LEFT JOIN LATERAL (
      SELECT CASE WHEN r.role_code IN ('AR_RECEIVABLE', 'CUSTOMER_ADVANCE') THEN 'AR' ELSE 'AP' END AS side FROM (
        SELECT p.role_code FROM public.tenant_posting_accounts p WHERE p.tenant_id = _tenant AND p.gl_account_id = g.id
        UNION ALL
        SELECT s.role_code FROM public.posting_account_set_lines s WHERE s.tenant_id = _tenant AND s.gl_account_id = g.id
        UNION ALL
        SELECT e.role_code FROM public.framework_role_expectations e, unnest(e.prefixes) p(prefix)
         WHERE e.framework_code = public.chart_framework(_tenant) AND e.role_code IN ('AR_RECEIVABLE', 'AP_PAYABLE') AND g.code LIKE p.prefix || '%') r
       WHERE r.role_code IN ('AR_RECEIVABLE', 'CUSTOMER_ADVANCE', 'AP_PAYABLE', 'SUPPLIER_ADVANCE') LIMIT 1) x ON true
   WHERE g.id = _account AND g.tenant_id = _tenant
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.treasury_counterpart_refusal(uuid, uuid) FROM PUBLIC;

-- Comptes refusés en contrepartie : l'écran les écarte du choix et sait quel module ouvrir.
CREATE FUNCTION public.treasury_refused_counterparts() RETURNS TABLE(gl_account_id uuid, reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard : company_module_active */
  SELECT g.id, qerp_module_internal.treasury_counterpart_refusal(g.tenant_id, g.id) FROM public.gl_accounts g
   WHERE g.tenant_id = public.get_user_tenant_id(auth.uid()) AND public.company_module_active('Treasury')
     AND qerp_module_internal.treasury_counterpart_refusal(g.tenant_id, g.id) IS NOT NULL
$function$;
REVOKE ALL ON FUNCTION public.treasury_refused_counterparts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.treasury_refused_counterparts() TO authenticated;

SELECT qerp_module_internal.patch_function('qerp_module_internal.record_treasury_movement(uuid,date,numeric,uuid,text,text)',
$o$  PERFORM public.assert_fiscal_period_open(_tenant, _d, 'TREASURY');$o$,
$n$  IF qerp_module_internal.treasury_counterpart_refusal(_tenant, _c.id) IS NOT NULL THEN
    RAISE EXCEPTION '%', qerp_module_internal.treasury_counterpart_refusal(_tenant, _c.id) USING ERRCODE = 'QG023';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _d, 'TREASURY');$n$);
SELECT qerp_module_internal.patch_function('public.guard_bank_statement_rule()',
$o$  NEW.updated_at := now();$o$,
$n$  IF qerp_module_internal.treasury_counterpart_refusal(NEW.tenant_id, NEW.gl_account_id) IS NOT NULL THEN
    RAISE EXCEPTION '%', qerp_module_internal.treasury_counterpart_refusal(NEW.tenant_id, NEW.gl_account_id) USING ERRCODE = 'QG023';
  END IF;
  NEW.updated_at := now();$n$);
-- Exécuté par l'utilisateur qui enregistre la règle : la lecture des comptes refusés passe par la définition du propriétaire.
ALTER FUNCTION public.guard_bank_statement_rule() SECURITY DEFINER;

-- ─── D5 : caisse jamais négative ───
-- Contrôle au jour de la sortie et à chaque jour suivant : une sortie antidatée ne creuse pas la caisse d'un autre jour.
CREATE FUNCTION qerp_module_internal.assert_cash_available(_account uuid, _date date, _amount numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _b public.bank_accounts%ROWTYPE; _low record;
BEGIN
  IF _amount >= 0 THEN RETURN; END IF;
  SELECT * INTO _b FROM public.bank_accounts WHERE id = _account FOR UPDATE;
  IF _b.account_type <> 'cash' OR COALESCE((SELECT s.allow_negative_cash FROM public.treasury_settings s WHERE s.tenant_id = _b.tenant_id), false) THEN RETURN; END IF;
  SELECT d.day, _b.opening_balance + COALESCE((SELECT sum(t.amount) FROM public.bank_transactions t
                                                WHERE t.bank_account_id = _account AND t.transaction_date <= d.day), 0) + _amount AS solde
    INTO _low
    FROM (SELECT _date AS day UNION SELECT DISTINCT t.transaction_date FROM public.bank_transactions t WHERE t.bank_account_id = _account AND t.transaction_date > _date) d
   ORDER BY 2, 1 LIMIT 1;
  IF _low.solde < 0 THEN
    RAISE EXCEPTION 'Caisse « % » insuffisante : le solde serait de % au %', _b.name, round(_low.solde, 2), to_char(_low.day, 'DD/MM/YYYY')
      USING ERRCODE = 'QG023', HINT = 'Approvisionnez la caisse par un virement interne, ou vérifiez la date. Réglage : Trésorerie → Paramètres.';
  END IF;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.assert_cash_available(uuid, date, numeric) FROM PUBLIC;
SELECT qerp_module_internal.patch_function('public.record_treasury_line(uuid,uuid,date,numeric,text,text,text,uuid,uuid,uuid)',
$o$  INSERT INTO public.bank_transactions$o$,
$n$  PERFORM qerp_module_internal.assert_cash_available(_account, _date, _amount);
  INSERT INTO public.bank_transactions$n$);

-- ─── T20 : un règlement annulé ne passera pas en banque ───
-- Le mouvement d'annulation cite celui d'origine, sauf si la banque l'a déjà exécuté : elle passera alors aussi le retour.
CREATE FUNCTION qerp_module_internal.link_payment_reversal(_movement uuid, _reversed_payment uuid, _reason text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $function$
  UPDATE public.bank_transactions n SET reversal_of = o.id, reversal_reason = _reason
    FROM public.bank_transactions o
   WHERE n.id = _movement AND o.payment_id = _reversed_payment AND o.bank_account_id = n.bank_account_id AND o.amount = -n.amount
     AND NOT o.is_reconciled AND NOT EXISTS (SELECT 1 FROM public.bank_transactions r WHERE r.reversal_of = o.id)
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.link_payment_reversal(uuid, uuid, text) FROM PUBLIC;
SELECT qerp_module_internal.patch_function('public.payment_treasury_line()', $o$DECLARE _entry uuid;$o$, $n$DECLARE _line uuid; _entry uuid;$n$);
SELECT qerp_module_internal.patch_function('public.payment_treasury_line()', $o$  PERFORM public.record_treasury_line($o$, $n$  _line := public.record_treasury_line($n$);
SELECT qerp_module_internal.patch_function('public.payment_treasury_line()', $o$NEW.reference, _entry, NEW.id);$o$,
$n$NEW.reference, _entry, NEW.id);
  IF NEW.reversal_of IS NOT NULL THEN PERFORM qerp_module_internal.link_payment_reversal(_line, NEW.reversal_of, NEW.reversal_reason); END IF;$n$);
-- Annulations déjà enregistrées : le lien seul, quand aucun des deux mouvements n'est rapproché.
ALTER TABLE public.bank_transactions DISABLE TRIGGER USER;
SELECT qerp_module_internal.link_payment_reversal(t.id, p.reversal_of, p.reversal_reason)
  FROM public.bank_transactions t JOIN public.payments p ON p.id = t.payment_id
 WHERE p.reversal_of IS NOT NULL AND t.reversal_of IS NULL AND NOT t.is_reconciled;
ALTER TABLE public.bank_transactions ENABLE TRIGGER USER;

-- ─── T25 : continuité avec le relevé suivant, et rien avant un rapprochement validé ───
SELECT qerp_module_internal.patch_function('qerp_module_internal.import_bank_statement(uuid,text,date,date,numeric,numeric,jsonb)',
$o$  INSERT INTO public.bank_statements$o$,
$n$  _prev := NULL;
  SELECT * INTO _prev FROM public.bank_statements WHERE bank_account_id = _account AND status = 'imported' AND period_start > _period_end
   ORDER BY period_start LIMIT 1;
  IF _continuity AND _prev.id IS NOT NULL AND _prev.opening_balance <> round(_closing, 2) THEN
    RAISE EXCEPTION 'Solde final % différent du solde initial du relevé suivant (% au %)', _closing, _prev.opening_balance, _prev.period_start
      USING ERRCODE = 'QG023', HINT = 'Contrôle de continuité : paramètre de trésorerie désactivable.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bank_reconciliations r WHERE r.bank_account_id = _account AND r.status = 'validated' AND r.period_end >= _period_start) THEN
    RAISE EXCEPTION 'Un rapprochement validé couvre déjà cette période : rouvrez-le avant d''importer ce relevé' USING ERRCODE = 'QG023';
  END IF;
  INSERT INTO public.bank_statements$n$);

-- ─── D6 : rapprochement validé figé, réouverture du dernier avec motif ───
ALTER TABLE public.bank_reconciliations ADD COLUMN reopened_by uuid, ADD COLUMN reopened_at timestamptz, ADD COLUMN reopen_reason text;

CREATE FUNCTION public.reopen_bank_reconciliation(_reconciliation uuid, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard */
DECLARE _r public.bank_reconciliations%ROWTYPE;
BEGIN
  PERFORM public.require_company_module('Treasury');
  IF NOT public.has_permission(auth.uid(), 'treasury.reopen_recon') THEN
    RAISE EXCEPTION 'Droit requis : rouvrir un rapprochement bancaire (treasury.reopen_recon)' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(btrim(_reason), '') = '' THEN RAISE EXCEPTION 'Motif de réouverture obligatoire' USING ERRCODE = 'QG023'; END IF;
  SELECT * INTO _r FROM public.bank_reconciliations WHERE id = _reconciliation AND tenant_id = public.get_user_tenant_id(auth.uid()) FOR UPDATE;
  IF _r.id IS NULL OR _r.status <> 'validated' THEN RAISE EXCEPTION 'Rapprochement introuvable ou non validé' USING ERRCODE = 'QG023'; END IF;
  IF EXISTS (SELECT 1 FROM public.bank_reconciliations x WHERE x.bank_account_id = _r.bank_account_id AND x.status = 'validated' AND x.period_end > _r.period_end) THEN
    RAISE EXCEPTION 'Seul le dernier rapprochement validé du compte se rouvre : rouvrez d''abord les suivants' USING ERRCODE = 'QG023';
  END IF;
  PERFORM public.assert_fiscal_period_open(_r.tenant_id, _r.period_end, 'TREASURY');
  UPDATE public.bank_reconciliations SET status = 'draft', validated_by = NULL, validated_at = NULL,
         reopened_by = auth.uid(), reopened_at = now(), reopen_reason = btrim(_reason) WHERE id = _r.id;
  UPDATE public.bank_accounts SET last_reconciled_at = (SELECT max(x.period_end) FROM public.bank_reconciliations x
     WHERE x.bank_account_id = _r.bank_account_id AND x.status = 'validated') WHERE id = _r.bank_account_id;
  INSERT INTO public.treasury_role_audit (tenant_id, actor_id, target_user_id, role, action, comment)
  VALUES (_r.tenant_id, auth.uid(), auth.uid(), 'treasury_controller'::public.app_role, 'reconciliation_reopened',
          to_char(_r.period_end, 'DD/MM/YYYY') || ' | ' || (SELECT b.name FROM public.bank_accounts b WHERE b.id = _r.bank_account_id) || ' | ' || btrim(_reason));
END $function$;
REVOKE ALL ON FUNCTION public.reopen_bank_reconciliation(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reopen_bank_reconciliation(uuid, text) TO authenticated;

ALTER TABLE public.treasury_role_audit DROP CONSTRAINT treasury_role_audit_action_check;
ALTER TABLE public.treasury_role_audit ADD CONSTRAINT treasury_role_audit_action_check CHECK (action IN ('assign', 'revoke', 'period_close_started',
  'period_close_completed', 'period_close_failed', 'period_close_idempotent', 'export_csv', 'export_pdf', 'export_aborted', 'export_failed', 'reconciliation_reopened'));
-- La réouverture se lit dans la piste d'audit de trésorerie, avec son motif.
DO $do$ BEGIN
  EXECUTE 'CREATE OR REPLACE VIEW public.treasury_audit_trail WITH (security_invoker = true) AS ' || rtrim(btrim(pg_get_viewdef('public.treasury_audit_trail'::regclass)), ';')
    || $v$ UNION ALL SELECT a.tenant_id, a.created_at, a.actor_id, 'reconciliation'::text, 'reopened'::text, NULL::text, NULL::numeric, a.comment
             FROM public.treasury_role_audit a WHERE a.action = 'reconciliation_reopened'$v$;
END $do$;
