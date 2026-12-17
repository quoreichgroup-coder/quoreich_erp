-- V340 — Registre transverse des numérotations (lot CODIF-1, docs/audit-erp/45 §8, décision du propriétaire du
-- 17/12/2026 : SAP comme référence, une plage de numéros par type de pièce paramétrée au même endroit).
--
-- Le registre existe déjà : ar_numbering_series (série par société et type de pièce), document_counters (compteur
-- par période, verrouillé en transaction) et next_document_number. Treize types de pièces de sept modules
-- l'utilisent, mais la table était rangée dans le module Comptes clients (préfixe « ar_ ») : une société sans ce
-- module ne pouvait ni lire ni paramétrer la numérotation de ses ordres de maintenance ou de ses notes de frais.
-- Cette migration le rend transverse, sans renuméroter aucune pièce déjà émise :
--   1. catalogue global des types de pièces (module propriétaire, format et remise à zéro par défaut) ;
--   2. registre rangé en Administration, droit numbering.settings (ar.settings reste accepté) ;
--   3. série créée à la première utilisation depuis le catalogue, remise à zéro mensuelle ;
--   4. bons de transfert et ajustements de stock numérotés par la base.

-- ─── 1. Catalogue des types de pièces ───────────────────────────────────────────────────────────────────────
CREATE TABLE public.numbering_document_types (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  module text NOT NULL,
  label text NOT NULL CHECK (btrim(label) <> ''),
  default_prefix text NOT NULL,
  default_format text NOT NULL CHECK (default_format ~ '#'),
  default_reset text NOT NULL CHECK (default_reset IN ('never','yearly','monthly')),
  sort_order integer NOT NULL DEFAULT 100
);
COMMENT ON TABLE public.numbering_document_types IS
  'Types de pièces numérotées par le registre transverse (ar_numbering_series + document_counters). Référence globale.';

-- Formats par défaut = ceux qu'appliquait déjà chaque fonction à la première utilisation (aucun changement de
-- comportement) ; seuls les deux types de stock sont nouveaux.
INSERT INTO public.numbering_document_types(code,module,label,default_prefix,default_format,default_reset,sort_order) VALUES
  ('invoice','AR','Facture client','INV-','INV-YYYY-####','yearly',10),
  ('credit_note','AR','Avoir client','AV-','AV-YYYY-####','yearly',11),
  ('receipt','AR','Encaissement client','REC-','REC-YYYY-####','yearly',12),
  ('adjustment','AR','Ajustement de compte client','ADJ-','ADJ-YYYY-####','yearly',13),
  ('advance','AR','Acompte client','ACP-','ACP-YYYY-####','yearly',14),
  ('customer_return','Sales','Retour client','RET-','RET-YYYY-####','yearly',20),
  ('rfq','Procurement','Demande de prix','DP-','DP-YYYY-####','yearly',30),
  ('supplier_return','Procurement','Retour fournisseur','RTF-','RTF-YYYY-####','yearly',31),
  ('ap_credit_note','AP','Avoir fournisseur','AVF-','AVF-YYYY-####','yearly',40),
  ('supplier_advance','AP','Avance fournisseur','ACF-','ACF-YYYY-####','yearly',41),
  ('stock_transfer','Inventory','Bon de transfert de stock','BT-','BT-YYYY-#####','yearly',50),
  ('stock_adjustment','Inventory','Ajustement de stock','AJ-','AJ-YYYY-#####','yearly',51),
  ('expense_report','Expenses','Note de frais','NDF-','NDF-YYYY-####','yearly',60),
  ('expense_advance','Expenses','Avance sur frais','AVS-','AVS-YYYY-####','yearly',61),
  ('hr_employee_contract','HR','Contrat de travail','CTR-','CTR-YYYY-####','yearly',70),
  ('payroll_salary_advance','HR','Avance sur salaire','AVP-','AVP-YYYY-####','yearly',71),
  ('eam_notification','Maintenance','Avis de maintenance','AVM-','AVM-YYYY-####','yearly',80),
  ('eam_work_order','Maintenance','Ordre de maintenance','OTM-','OTM-YYYY-####','yearly',81);

ALTER TABLE public.numbering_document_types ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture du catalogue" ON public.numbering_document_types FOR SELECT TO authenticated USING (true);
-- Les privilèges par défaut du schéma donnent tout à authenticated : on ne laisse que la lecture.
REVOKE ALL ON public.numbering_document_types FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.numbering_document_types TO authenticated;

-- ─── 2. Registre transverse ────────────────────────────────────────────────────────────────────────────────
-- Les nouvelles séries ne peuvent viser qu'un type du catalogue ; les séries existantes ne sont pas revérifiées.
ALTER TABLE public.ar_numbering_series
  ADD CONSTRAINT ar_numbering_series_doc_type_catalog FOREIGN KEY (doc_type)
    REFERENCES public.numbering_document_types(code) NOT VALID,
  ADD CONSTRAINT ar_numbering_series_reset_frequency_check
    CHECK (reset_frequency IN ('never','yearly','monthly')) NOT VALID;
-- Une remise à zéro sans l'année (ou le mois) dans le format redonnerait le même numéro l'exercice suivant.
ALTER TABLE public.ar_numbering_series
  ADD CONSTRAINT ar_numbering_series_period_in_format CHECK (
    reset_frequency NOT IN ('yearly','monthly') OR format ~ 'YY')
    NOT VALID,
  ADD CONSTRAINT ar_numbering_series_month_in_format CHECK (
    reset_frequency <> 'monthly' OR format ~ 'MM')
    NOT VALID;
COMMENT ON TABLE public.ar_numbering_series IS
  'Registre transverse des numérotations (nom historique) : une série par société et type de pièce.';

INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
  ('numbering.settings','numbering','settings','Paramétrer la numérotation des pièces (préfixe, format, remise à zéro)');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES ('admin','numbering.settings');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,'numbering.settings' FROM public.erp_roles r WHERE r.is_system AND r.code='admin'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

DROP POLICY "Paramétrage habilité" ON public.ar_numbering_series;
CREATE POLICY "Paramétrage habilité" ON public.ar_numbering_series FOR ALL TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid())
         AND (public.has_permission(auth.uid(),'numbering.settings') OR public.has_permission(auth.uid(),'ar.settings')))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid())
         AND (public.has_permission(auth.uid(),'numbering.settings') OR public.has_permission(auth.uid(),'ar.settings')));
-- Le registre n'appartient plus au module Comptes clients : les politiques restrictives générées par V161 sautent.
DROP POLICY company_module_read ON public.ar_numbering_series;
DROP POLICY company_module_insert ON public.ar_numbering_series;
DROP POLICY company_module_update ON public.ar_numbering_series;
DROP POLICY company_module_delete ON public.ar_numbering_series;

-- Définition de V265, avec le registre et son catalogue rangés en Administration.
CREATE OR REPLACE FUNCTION public.company_resource_module(_name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT CASE
 WHEN _name ~ '^eam_' OR _name='maintenance' THEN 'Maintenance'
 WHEN _name IN ('attachment_categories','attachment_settings','document_templates','document_template_versions','document_counters','ar_numbering_series','numbering_document_types') THEN 'Admin'
 WHEN _name IN ('request_document_edition','retry_document_edition') THEN 'AR'
 WHEN _name IN ('save_document_template','publish_document_template','set_default_document_template','install_purchase_order_templates','ensure_attachment_categories') THEN 'Admin'
 WHEN _name IN ('workflow_rules','workflow_instances') THEN 'AP'
 WHEN _name IN ('pr','po','gr') THEN 'Procurement'
 WHEN _name IN ('so','dn') THEN 'Sales'
 WHEN _name ~ '(crm|opportunit|contact)' THEN 'CRM'
 WHEN _name ~ '(^|_)(hr|payroll|employee|employees|my_time|time_request)(_|$)' THEN 'HR'
 WHEN _name ~ '(budget)' THEN 'Budget'
 WHEN _name ~ '(inventory|stock|^items$|^item_|warehouse|replenishment)' THEN 'Inventory'
 WHEN _name ~ '(treasury|bank_|cashflow|settlement)' THEN 'Treasury'
 WHEN _name ~ '(asset|depreciation)' THEN 'FixedAssets'
 WHEN _name ~ '(procurement|purchase|^po_|_po$|^gr_|grni|goods_receipt|requisition|rfq|import_file|tracking|shipment|landed_cost|customs)' THEN 'Procurement'
 WHEN _name ~ '(sales|quotation|quote|delivery|^so_|^dn_|customer_return)' THEN 'Sales'
 WHEN _name ~ '(expense)' THEN 'Expenses'
 WHEN _name ~ '(project)' THEN 'ProjectAccounting'
 WHEN _name ~ '(risk)' THEN 'RiskManagement'
 WHEN _name ~ '(compliance)' THEN 'Compliance'
 WHEN _name ~ '(^ar_|_ar_|customer|dunning|receivable)' THEN 'AR'
 WHEN _name ~ '(^ap_|_ap_|supplier|payable|withholding)' THEN 'AP'
 WHEN _name ~ '(report|annex|consolidated_cfo|ai_analysis)' THEN 'Reporting'
 WHEN _name ~ '(accounting|^gl_|chart|journal|fiscal|period|analytic|tax_code|posting|framework|syscohada|^currency|^exchange_rate|^fx_|^payments?$|^mapping_|quality_rule|^import_profiles$|^import_settings$)' THEN 'GL'
 WHEN _name IN ('issued_documents','document_attachments') THEN 'Reporting'
 ELSE NULL END
$function$;

-- Vue unique du registre pour l'écran Paramètres → Numérotation des pièces (nuage et sur site) : chaque type du
-- catalogue, la série de la société (ou le défaut du catalogue si elle n'existe pas encore) et le prochain
-- numéro de la période en cours. Sous les droits de l'appelant (RLS du registre et des compteurs).
CREATE VIEW public.numbering_registry WITH (security_invoker = true) AS
SELECT t.code AS doc_type, t.module, t.label, t.sort_order,
       s.id AS series_id, (s.id IS NOT NULL) AS configured,
       coalesce(s.prefix, t.default_prefix) AS prefix,
       coalesce(s.format, t.default_format) AS format,
       coalesce(s.reset_frequency, t.default_reset) AS reset_frequency,
       coalesce(
         (SELECT c.next_number FROM public.document_counters c
           WHERE c.tenant_id = public.get_user_tenant_id(auth.uid()) AND c.doc_type = t.code
             AND c.period = CASE coalesce(s.reset_frequency, t.default_reset)
                              WHEN 'yearly' THEN to_char(CURRENT_DATE, 'YYYY')
                              WHEN 'monthly' THEN to_char(CURRENT_DATE, 'YYYY-MM') ELSE 'ALL' END),
         CASE WHEN EXISTS (SELECT 1 FROM public.document_counters c
                            WHERE c.tenant_id = public.get_user_tenant_id(auth.uid()) AND c.doc_type = t.code)
              THEN 1 ELSE coalesce(s.next_number, 1) END) AS next_number
  FROM public.numbering_document_types t
  LEFT JOIN public.ar_numbering_series s
    ON s.doc_type = t.code AND s.tenant_id = public.get_user_tenant_id(auth.uid());
GRANT SELECT ON public.numbering_registry TO authenticated;

-- ─── 3. Attribution : série créée à la première utilisation, remise à zéro mensuelle ──────────────────────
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
  VALUES (_tenant, _doc_type, _period,
          CASE WHEN EXISTS (SELECT 1 FROM public.document_counters
                            WHERE tenant_id = _tenant AND doc_type = _doc_type)
               THEN 1 ELSE GREATEST(_serie.next_number, 1) END)
  ON CONFLICT (tenant_id, doc_type, period) DO NOTHING;

  UPDATE public.document_counters SET next_number = next_number + 1
   WHERE tenant_id = _tenant AND doc_type = _doc_type AND period = _period
  RETURNING next_number - 1 INTO _n;

  _out := replace(_serie.format, 'PREFIX', rtrim(_serie.prefix, '-'));
  _out := replace(_out, 'YYYY', to_char(_date, 'YYYY'));
  _out := replace(_out, 'YY', to_char(_date, 'YY'));
  _out := replace(_out, 'MM', to_char(_date, 'MM'));
  _width := length(substring(_out from '#+'));
  IF _width IS NULL THEN
    _out := _out || _n::text;
  ELSE
    _out := regexp_replace(_out, '#+', lpad(_n::text, GREATEST(_width, length(_n::text)), '0'));
  END IF;
  RETURN _out;
END; $function$;

-- ─── 4. Pièces de stock numérotées par la base ─────────────────────────────────────────────────────────────
ALTER TABLE public.stock_movements ADD COLUMN document_number text;
CREATE INDEX stock_movements_document_number ON public.stock_movements (tenant_id, document_number)
  WHERE document_number IS NOT NULL;
COMMENT ON COLUMN public.stock_movements.document_number IS
  'Numéro de la pièce de stock (bon de transfert, ajustement), attribué par la base ; les deux lignes d''un transfert partagent le même.';

-- Un transfert reçoit un seul numéro pour ses deux lignes (la première ligne insérée le prend, la seconde le
-- reprend dans la même transaction) ; un ajustement manuel reçoit le sien. Les mouvements antérieurs ne sont
-- jamais renumérotés.
CREATE FUNCTION public.assign_stock_document_number() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $function$
BEGIN
  IF NEW.document_number IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.reference_type = 'stock_transfer' AND NEW.reference_id IS NOT NULL THEN
    SELECT m.document_number INTO NEW.document_number FROM public.stock_movements m
     WHERE m.tenant_id = NEW.tenant_id AND m.reference_type = 'stock_transfer'
       AND m.reference_id = NEW.reference_id AND m.document_number IS NOT NULL
     LIMIT 1;
    IF NEW.document_number IS NULL THEN
      NEW.document_number := public.next_document_number(NEW.tenant_id, 'stock_transfer', NEW.movement_date);
    END IF;
  ELSIF NEW.reference_type = 'adjustment' AND NEW.movement_type = 'adjustment' THEN
    NEW.document_number := public.next_document_number(NEW.tenant_id, 'stock_adjustment', NEW.movement_date);
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.assign_stock_document_number() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_stock_mov_number BEFORE INSERT ON public.stock_movements
  FOR EACH ROW EXECUTE FUNCTION public.assign_stock_document_number();
