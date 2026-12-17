-- A published AR invoice already contains the receivable and sale proceeds.
-- This dedicated operation posts only depreciation and removal of the asset.
ALTER TABLE public.asset_disposals
  ADD COLUMN source_ar_invoice_id uuid REFERENCES public.ar_invoices(id),
  ADD COLUMN source_ar_invoice_line_id uuid REFERENCES public.ar_invoice_lines(id),
  ADD COLUMN source_ar_journal_entry_id uuid REFERENCES public.journal_entries(id),
  ADD CONSTRAINT asset_disposal_sale_source_complete CHECK (
    (source_ar_invoice_id IS NULL AND source_ar_invoice_line_id IS NULL AND source_ar_journal_entry_id IS NULL)
    OR (source_ar_invoice_id IS NOT NULL AND source_ar_invoice_line_id IS NOT NULL AND source_ar_journal_entry_id IS NOT NULL AND disposal_type='sale'));
CREATE UNIQUE INDEX asset_disposal_one_per_ar_line ON public.asset_disposals(source_ar_invoice_line_id)
  WHERE source_ar_invoice_line_id IS NOT NULL;

CREATE FUNCTION public.require_asset_sale_invoice_access() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('FixedAssets');
  IF _tenant IS NULL OR public.has_permission(auth.uid(),'assets.dispose') IS NOT TRUE
     OR public.has_permission(auth.uid(),'assets.view_sensitive') IS NOT TRUE
     OR public.can_access_alert_module('AR') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droits de cession, de lecture des montants et accès aux factures clients requis' USING ERRCODE='42501';
  END IF;
  RETURN _tenant;
END $$;

CREATE FUNCTION public.asset_sale_invoice_candidates(_tenant uuid,_line uuid DEFAULT NULL)
RETURNS TABLE(tenant_id uuid,line_id uuid,invoice_id uuid,invoice_number text,invoice_date date,customer_name text,
  line_no integer,description text,sale_price numeric,currency text,journal_entry_id uuid)
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT i.tenant_id,l.id,i.id,i.invoice_number,i.invoice_date,c.name,l.line_no,l.description,l.net_amount,t.currency,j.id
  FROM public.ar_invoice_lines l
  JOIN public.ar_invoices i ON i.id=l.invoice_id AND i.tenant_id=l.tenant_id
  JOIN public.customers c ON c.id=i.customer_id AND c.tenant_id=i.tenant_id
  JOIN public.tenants t ON t.id=i.tenant_id
  JOIN public.gl_accounts g ON g.id=l.revenue_account_id AND g.tenant_id=l.tenant_id
  JOIN public.journal_entries j ON j.id=i.journal_entry_id AND j.tenant_id=i.tenant_id
  WHERE i.tenant_id=_tenant AND (_line IS NULL OR l.id=_line)
    AND i.status IN ('sent','open','posted','partially_paid','paid','overdue')
    AND isfinite(i.invoice_date) AND l.quantity=1 AND l.net_amount>0
    AND g.is_active AND NOT g.is_header
    AND g.id=public.posting_account(_tenant,'DISPOSAL_PROCEEDS')
    AND (i.currency IS NULL OR (i.exchange_rate>0 AND l.fx_net_amount>0 AND l.net_amount=round(l.fx_net_amount*i.exchange_rate,2)))
    AND j.source='ar_invoice' AND j.entry_date=i.invoice_date
    AND (j.status='posted' OR (j.status='consolidated' AND EXISTS(
      SELECT 1 FROM public.gl_transfer_links x JOIN public.journal_entries cj
        ON cj.id=x.consolidated_entry_id AND cj.tenant_id=x.tenant_id
      WHERE x.source_entry_id=j.id AND x.tenant_id=j.tenant_id AND x.reversal_entry_id IS NULL AND cj.status='posted')))
    AND NOT EXISTS(SELECT 1 FROM public.ar_credit_notes n WHERE n.invoice_id=i.id AND n.tenant_id=i.tenant_id)
    AND (SELECT sum(jl.credit) FROM public.journal_lines jl WHERE jl.entry_id=j.id AND jl.account_id=g.id AND jl.debit=0)
      = (SELECT sum(al.net_amount) FROM public.ar_invoice_lines al
         WHERE al.invoice_id=i.id AND al.tenant_id=i.tenant_id
           AND coalesce(al.revenue_account_id,public.posting_account_for(i.tenant_id,'SALES_REVENUE',public.customer_account_set(i.customer_id)))=g.id)
    AND NOT EXISTS(SELECT 1 FROM public.journal_lines jl WHERE jl.entry_id=j.id AND jl.account_id=g.id AND jl.debit<>0);
$$;

CREATE FUNCTION public.list_asset_sale_invoice_sources() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _tenant uuid:=public.require_asset_sale_invoice_access();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(s)-'journal_entry_id' ORDER BY s.invoice_date DESC,s.invoice_number,s.line_no,s.line_id)
    FROM public.asset_sale_invoice_candidates(_tenant) s
    WHERE NOT EXISTS(SELECT 1 FROM public.asset_disposals d WHERE d.source_ar_invoice_line_id=s.line_id)),'[]'::jsonb);
END $$;

CREATE FUNCTION public.dispose_asset_from_ar_line(_asset uuid,_line uuid,_notes text DEFAULT NULL,_expected_tenant uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _tenant uuid:=public.require_asset_sale_invoice_access(); _src record; _invoice uuid; _source_entry uuid;
  _a public.assets%ROWTYPE; _c public.asset_categories%ROWTYPE; _existing public.asset_disposals%ROWTYPE;
  _start date; _partial numeric; _accum numeric; _nbv numeric; _entry uuid; _status text;
BEGIN
  IF _expected_tenant IS DISTINCT FROM _tenant THEN RAISE EXCEPTION 'Société sélectionnée différente' USING ERRCODE='42501'; END IF;
  -- Serialize with credit notes on the invoice, then with journal transfer/reversal.
  SELECT i.id,i.journal_entry_id INTO _invoice,_source_entry FROM public.ar_invoice_lines l
    JOIN public.ar_invoices i ON i.id=l.invoice_id AND i.tenant_id=l.tenant_id
    WHERE l.id=_line AND l.tenant_id=_tenant FOR SHARE OF i,l;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ligne de facture client inaccessible' USING ERRCODE='QG025'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:'||_tenant::text,0));
  PERFORM j.id FROM public.journal_entries j WHERE j.id=_source_entry AND j.tenant_id=_tenant FOR SHARE;
  PERFORM cj.id FROM public.gl_transfer_links x JOIN public.journal_entries cj
    ON cj.id=x.consolidated_entry_id AND cj.tenant_id=x.tenant_id
    WHERE x.source_entry_id=_source_entry AND x.tenant_id=_tenant FOR SHARE OF x,cj;
  SELECT a.* INTO _a FROM public.assets a WHERE a.id=_asset AND a.tenant_id=_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Immobilisation inaccessible' USING ERRCODE='QG025'; END IF;
  SELECT d.* INTO _existing FROM public.asset_disposals d WHERE d.asset_id=_asset AND d.tenant_id=_tenant AND d.source_ar_invoice_line_id=_line;
  IF FOUND THEN
    RETURN jsonb_build_object('asset_id',_asset,'tenant_id',_tenant,'ecriture',_existing.journal_entry_id,
      'prix',_existing.sale_price,'valeur_nette',_existing.net_book_value_at_disposal,'plus_ou_moins_value',_existing.gain_loss,'already_recorded',true);
  END IF;
  IF _a.status='disposed' THEN RAISE EXCEPTION 'Immobilisation déjà cédée' USING ERRCODE='QG025'; END IF;
  IF EXISTS(SELECT 1 FROM public.asset_disposals d WHERE d.source_ar_invoice_line_id=_line) THEN
    RAISE EXCEPTION 'Cette ligne de facture a déjà servi à une cession' USING ERRCODE='QG025';
  END IF;
  SELECT s.* INTO _src FROM public.asset_sale_invoice_candidates(_tenant,_line) s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ligne indisponible : facture passée au Grand livre, sans avoir, quantité un et compte de produit de cession requis' USING ERRCODE='QG025'; END IF;
  IF _a.in_service_date IS NULL OR _src.invoice_date<_a.in_service_date THEN
    RAISE EXCEPTION 'La facture de cession doit être postérieure à la mise en service' USING ERRCODE='QG025';
  END IF;
  _start:=date_trunc('month',_src.invoice_date)::date;
  SELECT c.* INTO _c FROM public.asset_categories c
    JOIN public.gl_accounts a ON a.id=c.gl_asset_account_id AND a.tenant_id=c.tenant_id AND a.is_active AND NOT a.is_header
    JOIN public.gl_accounts d ON d.id=c.gl_depreciation_account_id AND d.tenant_id=c.tenant_id AND d.is_active AND NOT d.is_header
    JOIN public.gl_accounts e ON e.id=c.gl_expense_account_id AND e.tenant_id=c.tenant_id AND e.is_active AND NOT e.is_header
    WHERE c.id=_a.category_id AND c.tenant_id=_tenant FOR SHARE OF c,a,d,e;
  IF NOT FOUND THEN RAISE EXCEPTION 'Catégorie et comptes actifs de sortie requis' USING ERRCODE='QG025'; END IF;
  IF EXISTS(SELECT 1 FROM public.depreciation_entries e WHERE e.asset_id=_asset AND e.period_date>=_start) THEN
    RAISE EXCEPTION 'Le mois de sortie est déjà amorti : contre-passez ce calcul avant la cession' USING ERRCODE='QG025';
  END IF;
  IF _a.net_book_value>_a.salvage_value AND greatest(
    coalesce((SELECT max(e.period_date) FROM public.depreciation_entries e WHERE e.asset_id=_asset),'0001-01-01'::date),
    coalesce(date_trunc('month',_a.opening_date)::date,'0001-01-01'::date),
    (date_trunc('month',_a.in_service_date)-interval '1 month')::date)<(_start-interval '1 month')::date THEN
    RAISE EXCEPTION 'Calculer les amortissements jusqu’au mois précédant la sortie' USING ERRCODE='QG025';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant,_src.invoice_date,'ASSETS');
  _partial:=public.asset_depreciation_amount(_a,_start,_src.invoice_date);
  _accum:=_a.accumulated_depreciation+_partial; _nbv:=_a.acquisition_cost-_accum;
  INSERT INTO public.journal_entries(tenant_id,entry_number,entry_date,description,source,status,created_by)
  VALUES(_tenant,'JE-CESS-'||substr(gen_random_uuid()::text,1,12),_src.invoice_date,
    'Sortie '||_a.asset_code||' — facture '||_src.invoice_number,'asset_disposal','draft',auth.uid()) RETURNING id INTO _entry;
  IF _partial>0 THEN
    INSERT INTO public.journal_lines(entry_id,account_id,debit,credit,description) VALUES
      (_entry,_c.gl_expense_account_id,_partial,0,'Dotation du mois de sortie'),
      (_entry,_c.gl_depreciation_account_id,0,_partial,'Dotation du mois de sortie');
    INSERT INTO public.depreciation_entries(tenant_id,asset_id,period_date,amount,accumulated,net_book_value,journal_entry_id,kind)
    VALUES(_tenant,_asset,_start,_partial,_accum,_nbv,_entry,'disposal');
  END IF;
  INSERT INTO public.journal_lines(entry_id,account_id,debit,credit,description) VALUES
    (_entry,_c.gl_depreciation_account_id,_accum,0,'Sortie : amortissements cumulés'),
    (_entry,public.require_posting_account(_tenant,'DISPOSAL_BOOK_VALUE'),_nbv,0,'Sortie : valeur nette comptable'),
    (_entry,_c.gl_asset_account_id,0,_a.acquisition_cost,'Sortie : coût acquisition');
  UPDATE public.journal_entries SET status='posted',posted_by=auth.uid(),posted_at=now() WHERE id=_entry RETURNING status INTO _status;
  INSERT INTO public.asset_disposals(tenant_id,asset_id,disposal_date,disposal_type,sale_price,net_book_value_at_disposal,gain_loss,
    journal_entry_id,notes,created_by,source_ar_invoice_id,source_ar_invoice_line_id,source_ar_journal_entry_id)
  VALUES(_tenant,_asset,_src.invoice_date,'sale',_src.sale_price,_nbv,_src.sale_price-_nbv,_entry,nullif(btrim(_notes),''),auth.uid(),_src.invoice_id,_line,_source_entry);
  UPDATE public.assets SET status='disposed',disposal_date=_src.invoice_date,disposal_amount=_src.sale_price WHERE id=_asset;
  RETURN jsonb_build_object('asset_id',_asset,'tenant_id',_tenant,'ecriture',_entry,'status',_status,
    'prix',_src.sale_price,'valeur_nette',_nbv,'plus_ou_moins_value',_src.sale_price-_nbv,'already_recorded',false);
END $$;

-- Finalized sale links cannot be edited away to bypass the document guards.
CREATE FUNCTION public.guard_asset_sale_disposal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF OLD.source_ar_invoice_line_id IS NOT NULL THEN
    RAISE EXCEPTION 'La cession liée à une facture est intangible' USING ERRCODE='QG025';
  END IF;
  RETURN coalesce(NEW,OLD);
END $$;
CREATE TRIGGER trg_asset_sale_disposal BEFORE UPDATE OR DELETE ON public.asset_disposals
  FOR EACH ROW EXECUTE FUNCTION public.guard_asset_sale_disposal();

CREATE FUNCTION public.guard_asset_sale_invoice() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM public.asset_disposals d WHERE d.source_ar_invoice_id=OLD.id AND d.tenant_id=OLD.tenant_id)
    AND (TG_OP='DELETE' OR NEW.status IN ('draft','cancelled','void') OR
      (NEW.tenant_id,NEW.invoice_number,NEW.customer_id,NEW.invoice_date,NEW.subtotal,NEW.tax_amount,NEW.total,NEW.journal_entry_id,NEW.currency,NEW.exchange_rate)
      IS DISTINCT FROM (OLD.tenant_id,OLD.invoice_number,OLD.customer_id,OLD.invoice_date,OLD.subtotal,OLD.tax_amount,OLD.total,OLD.journal_entry_id,OLD.currency,OLD.exchange_rate)) THEN
    RAISE EXCEPTION 'Facture liée à une cession : modification financière ou annulation refusée' USING ERRCODE='QG025';
  END IF;
  RETURN coalesce(NEW,OLD);
END $$;
CREATE TRIGGER trg_asset_sale_invoice BEFORE UPDATE OR DELETE ON public.ar_invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_asset_sale_invoice();

CREATE FUNCTION public.guard_asset_sale_invoice_line() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM public.asset_disposals d WHERE d.source_ar_invoice_id=OLD.invoice_id AND d.tenant_id=OLD.tenant_id)
    AND (TG_OP='DELETE' OR NEW IS DISTINCT FROM OLD) THEN
    RAISE EXCEPTION 'Lignes de facture liées à une cession : modification refusée' USING ERRCODE='QG025';
  END IF;
  RETURN coalesce(NEW,OLD);
END $$;
CREATE TRIGGER trg_asset_sale_invoice_line BEFORE UPDATE OR DELETE ON public.ar_invoice_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_asset_sale_invoice_line();

CREATE FUNCTION public.guard_asset_sale_credit_note() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM i.id FROM public.ar_invoices i WHERE i.id=NEW.invoice_id AND i.tenant_id=NEW.tenant_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.asset_disposals d WHERE d.source_ar_invoice_id=NEW.invoice_id AND d.tenant_id=NEW.tenant_id) THEN
    RAISE EXCEPTION 'Un avoir isolé sur une facture de cession liée est refusé' USING ERRCODE='QG025';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_asset_sale_credit_note BEFORE INSERT ON public.ar_credit_notes
  FOR EACH ROW EXECUTE FUNCTION public.guard_asset_sale_credit_note();

CREATE FUNCTION public.guard_asset_sale_journal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM public.asset_disposals d WHERE d.tenant_id=OLD.tenant_id
    AND (d.source_ar_journal_entry_id=OLD.id OR (d.source_ar_invoice_line_id IS NOT NULL AND d.journal_entry_id=OLD.id)))
    OR EXISTS(SELECT 1 FROM public.gl_transfer_links x JOIN public.asset_disposals d ON d.tenant_id=x.tenant_id
      AND (d.source_ar_journal_entry_id=x.source_entry_id OR (d.source_ar_invoice_line_id IS NOT NULL AND d.journal_entry_id=x.source_entry_id))
      WHERE x.consolidated_entry_id=OLD.id AND x.tenant_id=OLD.tenant_id) THEN
    RAISE EXCEPTION 'Pièce liée à une cession : contre-passation isolée refusée' USING ERRCODE='QG025';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_asset_sale_journal BEFORE UPDATE OF status ON public.journal_entries
  FOR EACH ROW WHEN (OLD.status='posted' AND NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION public.guard_asset_sale_journal();

CREATE FUNCTION public.guard_asset_sale_transfer_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM public.asset_disposals d WHERE d.tenant_id=NEW.tenant_id
    AND (d.source_ar_journal_entry_id=NEW.source_entry_id OR (d.source_ar_invoice_line_id IS NOT NULL AND d.journal_entry_id=NEW.source_entry_id))) THEN
    RAISE EXCEPTION 'Pièce regroupée liée à une cession : contre-passation isolée refusée' USING ERRCODE='QG025';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_asset_sale_transfer_reversal BEFORE UPDATE OF reversal_entry_id ON public.gl_transfer_links
  FOR EACH ROW WHEN (OLD.reversal_entry_id IS NULL AND NEW.reversal_entry_id IS NOT NULL)
  EXECUTE FUNCTION public.guard_asset_sale_transfer_reversal();

-- Covers the historical sale/scrap function as well as the new invoice circuit.
CREATE FUNCTION public.guard_asset_disposal_equipment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.status='disposed' AND OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM e.id FROM public.inventory_equipment e WHERE e.tenant_id=OLD.tenant_id AND e.asset_id=OLD.id FOR UPDATE;
    IF EXISTS(SELECT 1 FROM public.inventory_equipment e WHERE e.tenant_id=OLD.tenant_id AND e.asset_id=OLD.id AND e.custody_event_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Retour de garde du matériel requis avant la sortie de l’immobilisation' USING ERRCODE='QG025';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_asset_disposal_equipment BEFORE UPDATE OF status ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.guard_asset_disposal_equipment();

CREATE FUNCTION public.guard_equipment_disposed_asset() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF coalesce(NEW.asset_id,OLD.asset_id) IS NOT NULL THEN
    PERFORM a.id FROM public.assets a WHERE a.id IN (NEW.asset_id,OLD.asset_id) AND a.tenant_id=coalesce(NEW.tenant_id,OLD.tenant_id) FOR SHARE;
    IF EXISTS(SELECT 1 FROM public.assets a WHERE a.id IN (NEW.asset_id,OLD.asset_id) AND a.tenant_id=coalesce(NEW.tenant_id,OLD.tenant_id) AND a.status='disposed') THEN
      RAISE EXCEPTION 'Matériel lié à une immobilisation sortie : fiche figée' USING ERRCODE='QG025';
    END IF;
  END IF;
  RETURN coalesce(NEW,OLD);
END $$;
CREATE TRIGGER trg_equipment_disposed_asset BEFORE INSERT OR UPDATE OR DELETE ON public.inventory_equipment
  FOR EACH ROW EXECUTE FUNCTION public.guard_equipment_disposed_asset();

CREATE OR REPLACE VIEW public.asset_disposals_read_view WITH(security_barrier=true,security_invoker=false) AS
SELECT d.id,d.tenant_id,d.asset_id,d.disposal_date,d.disposal_type,
  CASE WHEN public.has_permission(auth.uid(),'assets.view_sensitive') THEN d.sale_price END AS sale_price,
  CASE WHEN public.has_permission(auth.uid(),'assets.view_sensitive') THEN d.net_book_value_at_disposal END AS net_book_value_at_disposal,
  CASE WHEN public.has_permission(auth.uid(),'assets.view_sensitive') THEN d.gain_loss END AS gain_loss,
  d.notes,d.journal_entry_id,d.created_by,d.created_at,
  CASE WHEN j.id IS NULL THEN NULL ELSE jsonb_build_object('piece_number',j.piece_number,'status',j.status) END AS entry,
  CASE WHEN i.id IS NOT NULL AND public.can_access_alert_module('AR') THEN
    jsonb_build_object('invoice_id',i.id,'line_id',l.id,'invoice_number',i.invoice_number,'invoice_date',i.invoice_date,'line_no',l.line_no)
  END AS source_sale
FROM public.asset_disposals d LEFT JOIN public.journal_entries j ON j.id=d.journal_entry_id AND j.tenant_id=d.tenant_id
LEFT JOIN public.ar_invoices i ON i.id=d.source_ar_invoice_id AND i.tenant_id=d.tenant_id
LEFT JOIN public.ar_invoice_lines l ON l.id=d.source_ar_invoice_line_id AND l.tenant_id=d.tenant_id
WHERE d.tenant_id=public.get_user_tenant_id(auth.uid()) AND public.company_module_active('FixedAssets') IS TRUE;

REVOKE ALL ON FUNCTION public.require_asset_sale_invoice_access(),public.asset_sale_invoice_candidates(uuid,uuid),
  public.guard_asset_sale_disposal(),public.guard_asset_sale_invoice(),public.guard_asset_sale_invoice_line(),
  public.guard_asset_sale_credit_note(),public.guard_asset_sale_journal(),public.guard_asset_sale_transfer_reversal(),
  public.guard_asset_disposal_equipment(),public.guard_equipment_disposed_asset() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.list_asset_sale_invoice_sources(),public.dispose_asset_from_ar_line(uuid,uuid,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.list_asset_sale_invoice_sources(),public.dispose_asset_from_ar_line(uuid,uuid,text,uuid) TO authenticated;
SELECT public.install_tenant_isolation_triggers() AS tables_protegees;
NOTIFY pgrst,'reload schema';


-- Activation du module Immobilisations (V161 / V163) : asset_acquisition_events (V201) et asset_movement_events
-- (V207) n'avaient pas les politiques restrictives ; une société ayant désactivé le module pouvait encore les lire
-- et les écrire (garde de CompanySetupIT).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['asset_acquisition_events','asset_movement_events'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS company_module_read ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS company_module_insert ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS company_module_update ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS company_module_delete ON public.%I', t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''FixedAssets'')))', t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''FixedAssets'')))', t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''FixedAssets''))) WITH CHECK ((SELECT public.company_module_active(''FixedAssets'')))', t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''FixedAssets'')))', t);
  END LOOP;
END $$;


-- Vues de lecture masquées (V206, V207, V209) : elles s'exécutaient avec les droits du propriétaire
-- (security_invoker = false), ce que la garde de CompanySetupIT interdit pour toute vue publique. Le masquage
-- des montants et le filtre société + module passent dans une fonction SECURITY DEFINER par vue, comme les
-- lectures de paie (V210) ; la vue garde son nom et ses colonnes et s'exécute avec les droits de l'appelant.
CREATE FUNCTION public.asset_depreciation_entries_read_view_rows() RETURNS TABLE(id uuid, tenant_id uuid, asset_id uuid, period_date date, amount numeric, accumulated numeric, net_book_value numeric, kind text, journal_entry_id uuid, asset jsonb, entry jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $body$
/* company_module_guard : lecture filtrée par company_module_active('FixedAssets') ci-dessous ; module inactif = aucune ligne */
 SELECT d.id,
    d.tenant_id,
    d.asset_id,
    d.period_date,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN d.amount
            ELSE NULL::numeric
        END AS amount,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN d.accumulated
            ELSE NULL::numeric
        END AS accumulated,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN d.net_book_value
            ELSE NULL::numeric
        END AS net_book_value,
    d.kind,
    d.journal_entry_id,
    jsonb_build_object('name', a.name, 'asset_code', a.asset_code, 'depreciation_method', a.depreciation_method) AS asset,
        CASE
            WHEN j.id IS NULL THEN NULL::jsonb
            ELSE jsonb_build_object('piece_number', j.piece_number, 'status', j.status)
        END AS entry
   FROM depreciation_entries d
     JOIN assets a ON a.id = d.asset_id AND a.tenant_id = d.tenant_id
     LEFT JOIN journal_entries j ON j.id = d.journal_entry_id AND j.tenant_id = d.tenant_id
  WHERE d.tenant_id = get_user_tenant_id(auth.uid()) AND company_module_active('FixedAssets'::text) IS TRUE
$body$;
REVOKE ALL ON FUNCTION public.asset_depreciation_entries_read_view_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_depreciation_entries_read_view_rows() TO authenticated, service_role;
CREATE OR REPLACE VIEW public.asset_depreciation_entries_read_view WITH (security_barrier = true, security_invoker = true) AS
SELECT * FROM public.asset_depreciation_entries_read_view_rows();

CREATE FUNCTION public.asset_depreciation_runs_read_view_rows() RETURNS TABLE(id uuid, tenant_id uuid, period text, journal_entry_id uuid, assets_count integer, total numeric, status text, reversal_reason text, created_by uuid, created_at timestamp with time zone)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $body$
/* company_module_guard : lecture filtrée par company_module_active('FixedAssets') ci-dessous ; module inactif = aucune ligne */
 SELECT id,
    tenant_id,
    period,
    journal_entry_id,
    assets_count,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN total
            ELSE NULL::numeric
        END AS total,
    status,
    reversal_reason,
    created_by,
    created_at
   FROM depreciation_runs r
  WHERE tenant_id = get_user_tenant_id(auth.uid()) AND company_module_active('FixedAssets'::text) IS TRUE
$body$;
REVOKE ALL ON FUNCTION public.asset_depreciation_runs_read_view_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_depreciation_runs_read_view_rows() TO authenticated, service_role;
CREATE OR REPLACE VIEW public.asset_depreciation_runs_read_view WITH (security_barrier = true, security_invoker = true) AS
SELECT * FROM public.asset_depreciation_runs_read_view_rows();

CREATE FUNCTION public.asset_disposals_read_view_rows() RETURNS TABLE(id uuid, tenant_id uuid, asset_id uuid, disposal_date date, disposal_type text, sale_price numeric, net_book_value_at_disposal numeric, gain_loss numeric, notes text, journal_entry_id uuid, created_by uuid, created_at timestamp with time zone, entry jsonb, source_sale jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $body$
/* company_module_guard : lecture filtrée par company_module_active('FixedAssets') ci-dessous ; module inactif = aucune ligne */
 SELECT d.id,
    d.tenant_id,
    d.asset_id,
    d.disposal_date,
    d.disposal_type,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN d.sale_price
            ELSE NULL::numeric
        END AS sale_price,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN d.net_book_value_at_disposal
            ELSE NULL::numeric
        END AS net_book_value_at_disposal,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN d.gain_loss
            ELSE NULL::numeric
        END AS gain_loss,
    d.notes,
    d.journal_entry_id,
    d.created_by,
    d.created_at,
        CASE
            WHEN j.id IS NULL THEN NULL::jsonb
            ELSE jsonb_build_object('piece_number', j.piece_number, 'status', j.status)
        END AS entry,
        CASE
            WHEN i.id IS NOT NULL AND can_access_alert_module('AR'::text) THEN jsonb_build_object('invoice_id', i.id, 'line_id', l.id, 'invoice_number', i.invoice_number, 'invoice_date', i.invoice_date, 'line_no', l.line_no)
            ELSE NULL::jsonb
        END AS source_sale
   FROM asset_disposals d
     LEFT JOIN journal_entries j ON j.id = d.journal_entry_id AND j.tenant_id = d.tenant_id
     LEFT JOIN ar_invoices i ON i.id = d.source_ar_invoice_id AND i.tenant_id = d.tenant_id
     LEFT JOIN ar_invoice_lines l ON l.id = d.source_ar_invoice_line_id AND l.tenant_id = d.tenant_id
  WHERE d.tenant_id = get_user_tenant_id(auth.uid()) AND company_module_active('FixedAssets'::text) IS TRUE
$body$;
REVOKE ALL ON FUNCTION public.asset_disposals_read_view_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_disposals_read_view_rows() TO authenticated, service_role;
CREATE OR REPLACE VIEW public.asset_disposals_read_view WITH (security_barrier = true, security_invoker = true) AS
SELECT * FROM public.asset_disposals_read_view_rows();

CREATE FUNCTION public.asset_kpis_view_rows() RETURNS TABLE(tenant_id uuid, active_count bigint, disposed_count bigint, gross_value numeric, accumulated numeric, net_book_value numeric, depreciation_ytd numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $body$
/* company_module_guard : lecture filtrée par company_module_active('FixedAssets') ci-dessous ; module inactif = aucune ligne */
 SELECT tenant_id,
    count(*) FILTER (WHERE status = ANY (ARRAY['active'::text, 'fully_depreciated'::text])) AS active_count,
    count(*) FILTER (WHERE status = 'disposed'::text) AS disposed_count,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN COALESCE(sum(acquisition_cost) FILTER (WHERE status = ANY (ARRAY['active'::text, 'fully_depreciated'::text])), 0::numeric)
            ELSE NULL::numeric
        END AS gross_value,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN COALESCE(sum(accumulated_depreciation) FILTER (WHERE status = ANY (ARRAY['active'::text, 'fully_depreciated'::text])), 0::numeric)
            ELSE NULL::numeric
        END AS accumulated,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN COALESCE(sum(net_book_value) FILTER (WHERE status = ANY (ARRAY['active'::text, 'fully_depreciated'::text])), 0::numeric)
            ELSE NULL::numeric
        END AS net_book_value,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN COALESCE(( SELECT sum(d.amount) AS sum
               FROM depreciation_entries d
              WHERE d.tenant_id = a.tenant_id AND d.period_date >= date_trunc('year'::text, CURRENT_DATE::timestamp with time zone)::date AND d.period_date <= CURRENT_DATE), 0::numeric)
            ELSE NULL::numeric
        END AS depreciation_ytd
   FROM assets a
  WHERE tenant_id = get_user_tenant_id(auth.uid()) AND company_module_active('FixedAssets'::text) IS TRUE
  GROUP BY tenant_id
$body$;
REVOKE ALL ON FUNCTION public.asset_kpis_view_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_kpis_view_rows() TO authenticated, service_role;
CREATE OR REPLACE VIEW public.asset_kpis_view WITH (security_barrier = true, security_invoker = true) AS
SELECT * FROM public.asset_kpis_view_rows();

CREATE FUNCTION public.asset_movement_events_read_view_rows() RETURNS TABLE(id uuid, tenant_id uuid, asset_id uuid, asset_code text, asset_name text, movement_date date, movement_type text, from_location text, to_location text, from_assigned_to text, to_assigned_to text, reason text, created_by uuid, created_at timestamp with time zone)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $body$
/* company_module_guard : lecture filtrée par company_module_active('FixedAssets') ci-dessous ; module inactif = aucune ligne */
 SELECT e.id,
    e.tenant_id,
    e.asset_id,
    a.asset_code,
    a.name AS asset_name,
    e.movement_date,
    e.movement_type,
    e.from_location,
    e.to_location,
    e.from_assigned_to,
    e.to_assigned_to,
    e.reason,
    e.created_by,
    e.created_at
   FROM asset_movement_events e
     JOIN assets a ON a.id = e.asset_id AND a.tenant_id = e.tenant_id
  WHERE e.tenant_id = get_user_tenant_id(auth.uid()) AND company_module_active('FixedAssets'::text) IS TRUE
$body$;
REVOKE ALL ON FUNCTION public.asset_movement_events_read_view_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_movement_events_read_view_rows() TO authenticated, service_role;
CREATE OR REPLACE VIEW public.asset_movement_events_read_view WITH (security_barrier = true, security_invoker = true) AS
SELECT * FROM public.asset_movement_events_read_view_rows();

CREATE FUNCTION public.asset_read_view_rows() RETURNS TABLE(id uuid, tenant_id uuid, asset_code text, name text, category_id uuid, category jsonb, acquisition_date date, acquisition_cost numeric, accumulated_depreciation numeric, net_book_value numeric, salvage_value numeric, useful_life_months integer, depreciation_method text, status text, in_service_date date, opening_accumulated numeric, opening_date date, location text, assigned_to text, warranty_expiry date, next_maintenance date, source_ap_invoice_line_id uuid, source_ap_journal_entry_id uuid, source_posting jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $body$
/* company_module_guard : lecture filtrée par company_module_active('FixedAssets') ci-dessous ; module inactif = aucune ligne */
 SELECT a.id,
    a.tenant_id,
    a.asset_code,
    a.name,
    a.category_id,
        CASE
            WHEN c.id IS NULL THEN NULL::jsonb
            ELSE jsonb_build_object('name', c.name)
        END AS category,
    a.acquisition_date,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN a.acquisition_cost
            ELSE NULL::numeric
        END AS acquisition_cost,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN a.accumulated_depreciation
            ELSE NULL::numeric
        END AS accumulated_depreciation,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN a.net_book_value
            ELSE NULL::numeric
        END AS net_book_value,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN a.salvage_value
            ELSE NULL::numeric
        END AS salvage_value,
    a.useful_life_months,
    a.depreciation_method,
    a.status,
    a.in_service_date,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN a.opening_accumulated
            ELSE NULL::numeric
        END AS opening_accumulated,
    a.opening_date,
    a.location,
    a.assigned_to,
    a.warranty_expiry,
    a.next_maintenance,
    a.source_ap_invoice_line_id,
    a.source_ap_journal_entry_id,
    asset_source_posting(a.*) AS source_posting
   FROM assets a
     LEFT JOIN asset_categories c ON c.id = a.category_id AND c.tenant_id = a.tenant_id
  WHERE a.tenant_id = get_user_tenant_id(auth.uid()) AND company_module_active('FixedAssets'::text) IS TRUE
$body$;
REVOKE ALL ON FUNCTION public.asset_read_view_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_read_view_rows() TO authenticated, service_role;
CREATE OR REPLACE VIEW public.asset_read_view WITH (security_barrier = true, security_invoker = true) AS
SELECT * FROM public.asset_read_view_rows();

CREATE FUNCTION public.fixed_assets_register_view_rows() RETURNS TABLE(tenant_id uuid, asset_id uuid, asset_code text, name text, category_name text, acquisition_date date, acquisition_cost numeric, accumulated_depreciation numeric, net_book_value numeric, salvage_value numeric, depreciation_method text, useful_life_months integer, status text, location text, assigned_to text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $body$
/* company_module_guard : lecture filtrée par company_module_active('FixedAssets') ci-dessous ; module inactif = aucune ligne */
 SELECT a.tenant_id,
    a.id AS asset_id,
    a.asset_code,
    a.name,
    c.name AS category_name,
    a.acquisition_date,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN a.acquisition_cost
            ELSE NULL::numeric
        END AS acquisition_cost,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN a.accumulated_depreciation
            ELSE NULL::numeric
        END AS accumulated_depreciation,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN a.net_book_value
            ELSE NULL::numeric
        END AS net_book_value,
        CASE
            WHEN has_permission(auth.uid(), 'assets.view_sensitive'::text) THEN a.salvage_value
            ELSE NULL::numeric
        END AS salvage_value,
    a.depreciation_method,
    a.useful_life_months,
    a.status,
    a.location,
    a.assigned_to
   FROM assets a
     LEFT JOIN asset_categories c ON c.id = a.category_id AND c.tenant_id = a.tenant_id
  WHERE a.tenant_id = get_user_tenant_id(auth.uid()) AND company_module_active('FixedAssets'::text) IS TRUE
$body$;
REVOKE ALL ON FUNCTION public.fixed_assets_register_view_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fixed_assets_register_view_rows() TO authenticated, service_role;
CREATE OR REPLACE VIEW public.fixed_assets_register_view WITH (security_barrier = true, security_invoker = true) AS
SELECT * FROM public.fixed_assets_register_view_rows();





-- Garde commune des modules (V161 / V163) : les fonctions RPC des immobilisations ajoutées par V200-V209
-- (create_asset, run_depreciation, dispose_asset...) étaient appelables par une société ayant désactivé le module.
-- Même enveloppe que V163, restreinte au module FixedAssets : le corps passe dans qerp_module_internal et la
-- fonction publique appelle require_company_module avant de le déléguer.
-- Les corps déplacés prennent le suffixe _public_body : run_depreciation a déjà son corps d'origine dans
-- qerp_module_internal.run_depreciation (V163), appelé par run_depreciation_internal ; le même nom l'aurait écrasé.
DO $migration$
DECLARE _fn record; _definition text; _module text; _call text; _body text; _guard text; _out text;
BEGIN
 FOR _fn IN SELECT p.*,pg_get_functiondef(p.oid) AS definition,pg_get_function_arguments(p.oid) AS arguments,
     pg_get_function_result(p.oid) AS result
   FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.prokind='f' AND p.prosecdef AND p.prorettype NOT IN ('trigger'::regtype,'event_trigger'::regtype)
     AND has_function_privilege('authenticated',p.oid,'EXECUTE')
     AND p.prosrc NOT LIKE '%company_module_guard%'
     AND public.company_resource_module(p.proname) = 'FixedAssets'
     AND p.proname NOT LIKE 'company_%'
     AND p.proname NOT LIKE 'has_%' AND p.proname NOT LIKE 'legacy_has_%'
     AND p.proname NOT IN ('get_user_tenant_id','get_accessible_tenants','is_tenant_admin','my_access','tenant_has_any_role',
       'set_erp_role_permissions',
       'module_role_held','module_role_tenant','module_role_set','caller_tenant_matches','language_allowed',
       'create_tenant_for_user','join_tenant','create_tenant_invitation','revoke_tenant_invitation',
       'set_company_identity','set_company_language_settings','set_my_language_preferences','my_language_context',
       'save_company_setup_step','finish_company_setup','preview_module_activation','activate_module_group','deactivate_company_module',
       'canonical_company_module','require_company_module','can_access_alert_module','mark_all_erp_alerts_read','resolve_all_erp_alerts','resolve_erp_alert')
   ORDER BY p.oid
 LOOP
   _module:=coalesce(public.company_resource_module(_fn.proname),'GL');
   _guard:=format('PERFORM public.require_company_module(%L);',_module);
   IF _fn.proname IN ('register_attachment','attachment_doc_in_my_tenant') THEN
     _guard:='PERFORM public.require_company_module(public.company_resource_module($1));';
   ELSIF _fn.proname='delete_attachment' THEN
     _guard:='PERFORM public.require_company_module((SELECT public.company_resource_module(a.doc_type) FROM public.document_attachments a WHERE a.id=$1 AND a.tenant_id=public.get_user_tenant_id(auth.uid())));';
   END IF;
   _definition:=regexp_replace(_fn.definition,'^CREATE OR REPLACE FUNCTION public\.'||_fn.proname||'\(','CREATE OR REPLACE FUNCTION qerp_module_internal.'||_fn.proname||'_public_body(');
   EXECUTE _definition;
   SELECT string_agg('$'||x.i,',' ORDER BY x.i) INTO _call FROM generate_series(1,_fn.pronargs) x(i);
   _call:=format('qerp_module_internal.%I(%s)',_fn.proname||'_public_body',coalesce(_call,''));
   IF _fn.proretset THEN _body:='RETURN QUERY SELECT * FROM '||_call||';';
   ELSIF _fn.prorettype='void'::regtype THEN _body:='PERFORM '||_call||'; RETURN;';
   ELSIF _fn.proargmodes IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(_fn.proargmodes) m WHERE m IN ('o','b')) THEN
     SELECT string_agg(quote_ident(_fn.proargnames[i]),',' ORDER BY i) INTO _out
       FROM generate_subscripts(_fn.proargmodes,1) i WHERE _fn.proargmodes[i] IN ('o','b');
     _body:='SELECT * INTO '||_out||' FROM '||_call||'; RETURN;';
   ELSE _body:='RETURN '||_call||';'; END IF;
   EXECUTE format('CREATE OR REPLACE FUNCTION public.%I(%s) RETURNS %s LANGUAGE plpgsql %s SECURITY DEFINER %s PARALLEL UNSAFE SET search_path=pg_catalog,public AS %L',
     _fn.proname,_fn.arguments,_fn.result,CASE WHEN _fn.provolatile='v' THEN 'VOLATILE' ELSE 'STABLE' END,
     CASE WHEN _fn.proisstrict THEN 'STRICT' ELSE 'CALLED ON NULL INPUT' END,
     'BEGIN /* company_module_guard */ '||_guard||' '||_body||' END;');
 END LOOP;
END $migration$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
