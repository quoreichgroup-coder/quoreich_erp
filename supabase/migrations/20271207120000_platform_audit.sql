-- V816 : corrections de l'audit du socle.
-- 1. Numérotation : changer la remise à zéro d'une série ne fait plus repartir à 1 des numéros déjà émis.
-- 2. Un préfixe qui contient MM, YY ou # n'est plus déformé (jeton PREFIX remplacé en dernier).
-- 3. Sections analytiques d'une pièce : réponse vide pour la pièce d'une autre société.
-- 4. Historique Flyway fermé au rôle applicatif ; fonctions sans usage anonyme fermées à anon.
-- 5. Prévision de trésorerie assistée : chiffres calculés par la base (ai_cashflow_inputs).

-- Premier numéro libre d'une période. Il couvre les périodes qu'elle contient (annuel vers jamais) et la période plus
-- large qui la contient (jamais vers annuel), tant qu'aucune période antérieure n'a déjà pris la suite de celle-ci.
CREATE FUNCTION public.numbering_floor(_tenant uuid, _doc_type text, _period text)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  WITH c AS (SELECT period, next_number FROM public.document_counters WHERE tenant_id = _tenant AND doc_type = _doc_type)
  SELECT GREATEST(
    (SELECT max(c.next_number) FROM c
      WHERE _period = 'ALL' OR c.period = _period OR (length(_period) = 4 AND c.period LIKE _period || '-%')),
    (SELECT max(g.next_number) FROM c g
      WHERE ((g.period = 'ALL' AND _period <> 'ALL') OR (length(_period) = 7 AND g.period = left(_period, 4)))
        AND NOT EXISTS (SELECT 1 FROM c a
          WHERE a.period <> 'ALL' AND a.period <> g.period AND a.period < _period
            AND (g.period = 'ALL' OR left(a.period, 4) = g.period) AND a.next_number >= g.next_number)),
    (SELECT s.next_number FROM public.ar_numbering_series s
      WHERE s.tenant_id = _tenant AND s.doc_type = _doc_type AND NOT EXISTS (SELECT 1 FROM c)),
    1)
$function$;
REVOKE ALL ON FUNCTION public.numbering_floor(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.numbering_floor(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.next_document_number(_tenant uuid, _doc_type text, _date date)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _serie public.ar_numbering_series%ROWTYPE;
  _period text;
  _n integer;
  _out text;
  _width integer;
BEGIN
  SELECT * INTO _serie FROM public.ar_numbering_series
   WHERE tenant_id = _tenant AND doc_type = _doc_type
   FOR UPDATE;
  IF NOT FOUND THEN
    -- Une série absente est créée depuis le catalogue (format par défaut du type) ; deux créations
    -- concurrentes se rejoignent sur l'index unique (tenant_id, doc_type).
    INSERT INTO public.ar_numbering_series (tenant_id, doc_type, prefix, format, next_number, reset_frequency)
    SELECT _tenant, t.code, t.default_prefix, t.default_format, 1, t.default_reset
      FROM public.numbering_document_types t WHERE t.code = _doc_type
    ON CONFLICT (tenant_id, doc_type) DO NOTHING;
    SELECT * INTO _serie FROM public.ar_numbering_series
     WHERE tenant_id = _tenant AND doc_type = _doc_type
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Aucune série de numérotation « % » pour la société', _doc_type
        USING ERRCODE = 'QG001', HINT = 'Définir la série dans Paramètres → Numérotation des pièces.';
    END IF;
  END IF;

  _period := CASE _serie.reset_frequency
               WHEN 'yearly' THEN to_char(_date, 'YYYY')
               WHEN 'monthly' THEN to_char(_date, 'YYYY-MM')
               ELSE 'ALL' END;

  INSERT INTO public.document_counters (tenant_id, doc_type, period, next_number)
  VALUES (_tenant, _doc_type, _period, public.numbering_floor(_tenant, _doc_type, _period))
  ON CONFLICT (tenant_id, doc_type, period)
    DO UPDATE SET next_number = GREATEST(document_counters.next_number, EXCLUDED.next_number);

  UPDATE public.document_counters SET next_number = next_number + 1
   WHERE tenant_id = _tenant AND doc_type = _doc_type AND period = _period
   RETURNING next_number - 1 INTO _n;

  _out := replace(_serie.format, 'YYYY', to_char(_date, 'YYYY'));
  _out := replace(_out, 'YY', to_char(_date, 'YY'));
  _out := replace(_out, 'MM', to_char(_date, 'MM'));
  _width := length(substring(_out from '#+'));
  IF _width IS NULL THEN
    _out := _out || _n::text;
  ELSE
    _out := regexp_replace(_out, '#+', lpad(_n::text, GREATEST(_width, length(_n::text)), '0'));
  END IF;
  -- Le préfixe en dernier : son texte n'est jamais lu comme un jeton (COMM, YY, #).
  RETURN replace(_out, 'PREFIX', rtrim(_serie.prefix, '-'));
END;
$function$;

-- Devis, commandes et livraisons : même règle quand la série change de remise à zéro.
SELECT qerp_module_internal.patch_function('public.next_sales_document_number(uuid,text,date)'::regprocedure,
  $old$    GREATEST(_series.next_number, COALESCE(_legacy_max, 0) + 1, 1))
  ON CONFLICT (tenant_id, doc_type, period) DO NOTHING;$old$,
  $new$    GREATEST(_series.next_number, COALESCE(_legacy_max, 0) + 1, public.numbering_floor(_tenant, 'sales:' || _doc_type, _period)))
  ON CONFLICT (tenant_id, doc_type, period)
    DO UPDATE SET next_number = GREATEST(document_counters.next_number, public.numbering_floor(_tenant, 'sales:' || _doc_type, _period));$new$);

-- Aperçu : même règle que l'attribution, pour la remise à zéro en cours et pour celles que l'écran propose.
CREATE OR REPLACE VIEW public.numbering_registry WITH (security_invoker = true) AS
  SELECT r.doc_type, r.module, r.label, r.sort_order, r.series_id, r.configured, r.prefix, r.format, r.reset_frequency,
    public.numbering_floor(r.tenant, r.doc_type, CASE r.reset_frequency
      WHEN 'yearly' THEN to_char(CURRENT_DATE, 'YYYY') WHEN 'monthly' THEN to_char(CURRENT_DATE, 'YYYY-MM') ELSE 'ALL' END) AS next_number,
    jsonb_build_object(
      'never', public.numbering_floor(r.tenant, r.doc_type, 'ALL'),
      'yearly', public.numbering_floor(r.tenant, r.doc_type, to_char(CURRENT_DATE, 'YYYY')),
      'monthly', public.numbering_floor(r.tenant, r.doc_type, to_char(CURRENT_DATE, 'YYYY-MM'))) AS next_by_reset
  FROM (SELECT t.code AS doc_type, t.module, t.label, t.sort_order, s.id AS series_id, s.id IS NOT NULL AS configured,
      COALESCE(s.prefix, t.default_prefix) AS prefix, COALESCE(s.format, t.default_format) AS format,
      COALESCE(s.reset_frequency, t.default_reset) AS reset_frequency, u.tenant
    FROM (SELECT public.get_user_tenant_id(auth.uid()) AS tenant) u
    CROSS JOIN public.numbering_document_types t
    LEFT JOIN public.ar_numbering_series s ON s.doc_type = t.code AND s.tenant_id = u.tenant) r;

-- Sans utilisateur (déclencheur, reprise), la fonction appelante a déjà fixé la société : le contrôle budgétaire en dépend.
CREATE OR REPLACE FUNCTION public.document_all_values(_kind text, _doc uuid)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NOT NULL AND NOT public.caller_tenant_matches(CASE _kind
      WHEN 'PR' THEN (SELECT d.tenant_id FROM public.purchase_requisitions d WHERE d.id = _doc)
      WHEN 'PO' THEN (SELECT d.tenant_id FROM public.purchase_orders d WHERE d.id = _doc)
      WHEN 'AP' THEN (SELECT d.tenant_id FROM public.ap_invoices d WHERE d.id = _doc) END) THEN
    RETURN '{}';
  END IF;
  RETURN qerp_module_internal.document_all_values($1, $2);
END
$function$;

CREATE OR REPLACE FUNCTION public.line_effective_analytics(_kind text, _line uuid)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NOT NULL AND NOT public.caller_tenant_matches(CASE _kind
      WHEN 'PR' THEN (SELECT d.tenant_id FROM public.requisition_lines l JOIN public.purchase_requisitions d ON d.id = l.requisition_id WHERE l.id = _line)
      WHEN 'PO' THEN (SELECT d.tenant_id FROM public.po_lines l JOIN public.purchase_orders d ON d.id = l.po_id WHERE l.id = _line)
      WHEN 'AP' THEN (SELECT d.tenant_id FROM public.ap_invoice_lines l JOIN public.ap_invoices d ON d.id = l.invoice_id WHERE l.id = _line) END) THEN
    RETURN '{}';
  END IF;
  RETURN qerp_module_internal.line_effective_analytics($1, $2);
END
$function$;

-- Table de Flyway, tenue par le rôle propriétaire ; elle n'existe pas dans le nuage.
DO $do$
BEGIN
  IF to_regclass('public.flyway_schema_history') IS NOT NULL THEN
    REVOKE ALL ON public.flyway_schema_history FROM PUBLIC, authenticated, anon;
  END IF;
END
$do$;

REVOKE EXECUTE ON FUNCTION public.analytic_value_scope(uuid), public.caller_tenant_matches(uuid),
  public.compute_payroll_line(uuid), public.fiscal_module_label(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.analytic_value_scope(uuid), public.caller_tenant_matches(uuid),
  public.compute_payroll_line(uuid), public.fiscal_module_label(text) TO authenticated, service_role;

-- Prévision de trésorerie assistée : mêmes chiffres sur site et dans le nuage. Factures émises ou approuvées et encore
-- dues, sans limite de lignes ; trésorerie dans la devise de la société, les autres devises à part. Lecture sous la RLS.
CREATE FUNCTION public.ai_cashflow_inputs(_tenant uuid, _horizons integer[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  WITH base AS (SELECT currency FROM public.tenants WHERE id = _tenant),
  due AS (
    SELECT 'ar' AS side, due_date, total - COALESCE(amount_paid, 0) AS amount FROM public.ar_invoices
     WHERE tenant_id = _tenant AND status NOT IN ('draft', 'paid', 'cancelled') AND total > COALESCE(amount_paid, 0)
    UNION ALL
    SELECT 'ap', due_date, total - COALESCE(amount_paid, 0) FROM public.ap_invoices
     WHERE tenant_id = _tenant AND approval_status = 'approved' AND status NOT IN ('draft', 'paid', 'cancelled') AND total > COALESCE(amount_paid, 0)),
  cash AS (SELECT a.currency, sum(a.balance) AS balance FROM public.bank_accounts a
     WHERE a.tenant_id = _tenant AND a.is_active GROUP BY a.currency)
  SELECT jsonb_build_object(
    'currency', (SELECT currency FROM base),
    'cash_on_hand', COALESCE((SELECT balance FROM cash WHERE currency = (SELECT currency FROM base)), 0),
    'cash_other_currencies', COALESCE((SELECT jsonb_object_agg(currency, balance) FROM cash
      WHERE currency IS DISTINCT FROM (SELECT currency FROM base)), '{}'),
    'ar_open_total', COALESCE((SELECT sum(amount) FROM due WHERE side = 'ar'), 0),
    'ap_open_total', COALESCE((SELECT sum(amount) FROM due WHERE side = 'ap'), 0),
    'open_ar_count', (SELECT count(*) FROM due WHERE side = 'ar'),
    'open_ap_count', (SELECT count(*) FROM due WHERE side = 'ap'),
    'horizons', to_jsonb(_horizons),
    'buckets', COALESCE((SELECT jsonb_object_agg(d || 'j', jsonb_build_object(
        'ar', COALESCE((SELECT sum(amount) FROM due WHERE side = 'ar' AND due_date <= CURRENT_DATE + d), 0),
        'ap', COALESCE((SELECT sum(amount) FROM due WHERE side = 'ap' AND due_date <= CURRENT_DATE + d), 0)))
      FROM unnest(_horizons) AS d), '{}'))
$function$;
REVOKE ALL ON FUNCTION public.ai_cashflow_inputs(uuid, integer[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ai_cashflow_inputs(uuid, integer[]) TO authenticated, service_role;
