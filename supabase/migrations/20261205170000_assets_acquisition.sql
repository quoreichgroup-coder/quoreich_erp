-- Le montant HT de la ligne AP est déjà converti au cours figé de la facture (V124).
-- Le passage au grand livre peut laisser la pièce d'origine en attente ou regroupée (V162/V165).
ALTER TABLE public.assets
  ALTER COLUMN depreciation_method DROP DEFAULT,
  ALTER COLUMN useful_life_months DROP DEFAULT,
  ADD COLUMN source_ap_invoice_line_id uuid REFERENCES public.ap_invoice_lines(id),
  ADD COLUMN source_ap_journal_entry_id uuid REFERENCES public.journal_entries(id),
  ADD CONSTRAINT assets_acquisition_source_pair CHECK (
    (source_ap_invoice_line_id IS NULL) = (source_ap_journal_entry_id IS NULL)
  );
CREATE UNIQUE INDEX assets_acquisition_one_per_line ON public.assets (source_ap_invoice_line_id)
  WHERE source_ap_invoice_line_id IS NOT NULL;
CREATE INDEX assets_acquisition_source_entry ON public.assets (source_ap_journal_entry_id)
  WHERE source_ap_journal_entry_id IS NOT NULL;

CREATE TABLE public.asset_acquisition_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL,
  asset_code text NOT NULL,
  source_ap_invoice_line_id uuid NOT NULL,
  source_ap_journal_entry_id uuid NOT NULL,
  acquisition_cost numeric NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('created', 'depreciated', 'cancelled')),
  reason text,
  actor_id uuid,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((event_type IN ('created', 'depreciated') AND reason IS NULL)
     OR (event_type = 'cancelled' AND reason IS NOT NULL AND length(btrim(reason)) > 0)),
  CHECK (event_type = 'depreciated' OR actor_id IS NOT NULL),
  UNIQUE (asset_id, event_type)
);
ALTER TABLE public.asset_acquisition_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY asset_acquisition_events_read ON public.asset_acquisition_events FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid())
    AND public.company_module_active('FixedAssets')
    AND public.has_permission(auth.uid(), 'assets.manage')
    AND public.can_access_alert_module('AP'));
REVOKE ALL ON public.asset_acquisition_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.asset_acquisition_events TO authenticated;

-- Ce déclencheur s'exécute avant trg_guard_asset, qui valide et valorise la fiche.
CREATE FUNCTION public.prepare_asset_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  _category public.asset_categories%ROWTYPE;
  _next integer;
BEGIN
  -- Les codes choisis par l'utilisateur partagent le verrou des codes automatiques.
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.asset_code:' || NEW.tenant_id::text, 0));
  IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
  IF NEW.opening_accumulated > 0 AND NEW.opening_date IS NULL THEN
    RAISE EXCEPTION 'Date d’arrêté de la reprise requise pour un cumul d’ouverture positif' USING ERRCODE = 'QG025';
  END IF;

  IF NEW.category_id IS NOT NULL THEN
    SELECT c.* INTO _category FROM public.asset_categories c
    WHERE c.id = NEW.category_id AND c.tenant_id = NEW.tenant_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Catégorie d''immobilisation introuvable dans la société courante' USING ERRCODE = 'QG025';
    END IF;
  END IF;
  NEW.depreciation_method := COALESCE(NEW.depreciation_method, _category.depreciation_method, 'straight_line');
  NEW.useful_life_months := COALESCE(NEW.useful_life_months, _category.useful_life_years * 12, 60);
  IF NULLIF(btrim(NEW.asset_code), '') IS NULL THEN
    LOOP
      INSERT INTO public.document_counters AS c (tenant_id, doc_type, period, next_number)
      VALUES (NEW.tenant_id, 'asset', 'ALL', 2)
      ON CONFLICT (tenant_id, doc_type, period) DO UPDATE SET next_number = c.next_number + 1
      RETURNING c.next_number - 1 INTO _next;
      NEW.asset_code := 'IMM-' || lpad(_next::text, greatest(6, length(_next::text)), '0');
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM public.assets a WHERE a.tenant_id = NEW.tenant_id AND a.asset_code = NEW.asset_code
      );
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_asset_prepare_insert
  BEFORE INSERT OR UPDATE OF asset_code, tenant_id ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.prepare_asset_insert();

CREATE FUNCTION public.guard_asset_acquisition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.source_ap_invoice_line_id IS NOT NULL AND current_user IN ('authenticated', 'anon', 'qerp_api') THEN
      RAISE EXCEPTION 'Utilisez l''annulation de la création depuis la facture pour conserver sa trace.' USING ERRCODE = 'QG025';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.source_ap_invoice_line_id IS NOT NULL AND current_user IN ('authenticated', 'anon', 'qerp_api') THEN
      RAISE EXCEPTION 'Utilisez la création depuis une facture fournisseur pour renseigner la source.' USING ERRCODE = 'QG025';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.source_ap_invoice_line_id, NEW.source_ap_journal_entry_id)
       IS DISTINCT FROM (OLD.source_ap_invoice_line_id, OLD.source_ap_journal_entry_id)
     OR (OLD.source_ap_invoice_line_id IS NOT NULL
       AND (NEW.tenant_id, NEW.asset_code, NEW.name, NEW.category_id, NEW.acquisition_date, NEW.acquisition_cost, NEW.opening_accumulated, NEW.opening_date)
           IS DISTINCT FROM
           (OLD.tenant_id, OLD.asset_code, OLD.name, OLD.category_id, OLD.acquisition_date, OLD.acquisition_cost, OLD.opening_accumulated, OLD.opening_date)) THEN
    RAISE EXCEPTION 'Le code, le libellé, la catégorie, le coût et la date issus de la facture sont figés. Annulez la création pour corriger l''acquisition.' USING ERRCODE = 'QG025';
  END IF;
  IF OLD.source_ap_invoice_line_id IS NOT NULL AND NEW.in_service_date IS NOT NULL
     AND (NOT isfinite(NEW.in_service_date) OR NEW.in_service_date < NEW.acquisition_date) THEN
    RAISE EXCEPTION 'La mise en service doit être à la date d''acquisition ou après.' USING ERRCODE = 'QG025';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_asset_guard_acquisition BEFORE INSERT OR UPDATE OR DELETE ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.guard_asset_acquisition();

CREATE FUNCTION public.guard_asset_acquisition_category() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.gl_asset_account_id IS DISTINCT FROM OLD.gl_asset_account_id AND EXISTS (
    SELECT 1 FROM public.assets a
     WHERE a.category_id = OLD.id AND a.tenant_id = OLD.tenant_id AND a.source_ap_invoice_line_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Ce compte d''immobilisation est utilisé par des acquisitions issues de factures fournisseurs.' USING ERRCODE = 'QG025';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_asset_acquisition_category
  BEFORE UPDATE OF gl_asset_account_id ON public.asset_categories
  FOR EACH ROW EXECUTE FUNCTION public.guard_asset_acquisition_category();

CREATE FUNCTION public.guard_asset_acquisition_invoice_line() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW IS DISTINCT FROM OLD AND EXISTS (
    SELECT 1 FROM public.assets a WHERE a.source_ap_invoice_line_id = OLD.id AND a.tenant_id = OLD.tenant_id
  ) THEN
    RAISE EXCEPTION 'Cette ligne est la source d''une immobilisation et ne peut plus être modifiée.' USING ERRCODE = 'QG025';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_asset_acquisition_invoice_line
  BEFORE UPDATE ON public.ap_invoice_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_asset_acquisition_invoice_line();

CREATE FUNCTION public.require_asset_acquisition_access() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('FixedAssets');
  IF _tenant IS NULL OR public.has_permission(auth.uid(), 'assets.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : assets.manage est requis pour créer une immobilisation.' USING ERRCODE = '42501';
  END IF;
  IF public.can_access_alert_module('AP') IS NOT TRUE THEN
    RAISE EXCEPTION 'Accès aux factures fournisseurs requis dans la société courante.' USING ERRCODE = '42501';
  END IF;
  RETURN _tenant;
END $$;

CREATE FUNCTION public.asset_acquisition_candidates(_tenant uuid, _line uuid DEFAULT NULL)
RETURNS TABLE (
  line_id uuid, invoice_id uuid, invoice_number text, invoice_date date, supplier_name text, line_no integer,
  description text, quantity numeric, account_id uuid, account_code text, acquisition_cost numeric,
  currency text, journal_entry_id uuid
)
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT l.id, i.id, i.invoice_number, i.invoice_date, s.name, l.line_no,
         l.description, l.quantity, g.id, g.code, l.net_amount, t.currency, j.id
  FROM public.ap_invoice_lines l
  JOIN public.ap_invoices i ON i.id = l.invoice_id AND i.tenant_id = l.tenant_id
  JOIN public.tenants t ON t.id = i.tenant_id
  JOIN public.suppliers s ON s.id = i.supplier_id AND s.tenant_id = i.tenant_id
  JOIN public.gl_accounts g ON g.id = l.expense_account_id AND g.tenant_id = l.tenant_id
  JOIN public.journal_entries j ON j.id = i.journal_entry_id AND j.tenant_id = i.tenant_id
  WHERE l.tenant_id = _tenant AND (_line IS NULL OR l.id = _line)
    AND i.approval_status = 'approved' AND i.status IN ('approved', 'open', 'posted', 'partially_paid', 'paid', 'overdue')
    AND isfinite(i.invoice_date)
    AND l.net_amount > 0 AND l.grni_cleared = 0 AND t.currency ~ '^[A-Z]{3}$'
    AND (i.currency IS NULL OR (i.exchange_rate > 0 AND l.fx_net_amount > 0 AND l.net_amount = round(l.fx_net_amount * i.exchange_rate, 2)))
    AND g.is_active AND NOT g.is_header AND g.code ~ '^2[0-7]'
    AND j.source = 'ap_invoice' AND j.entry_date = i.invoice_date
    AND (j.status = 'posted' OR (j.status = 'consolidated' AND EXISTS (
      SELECT 1 FROM public.gl_transfer_links x JOIN public.journal_entries cj
        ON cj.id = x.consolidated_entry_id AND cj.tenant_id = x.tenant_id
      WHERE x.source_entry_id = j.id AND x.tenant_id = j.tenant_id
        AND x.reversal_entry_id IS NULL AND cj.status = 'posted'
    )))
    -- Le journal AP regroupe les lignes par compte et ventilation. Vérifier tout le débit
    -- du compte avant d'attribuer une partie de ce débit à la ligne choisie.
    AND (
      SELECT sum(jl.debit)
      FROM public.journal_lines jl WHERE jl.entry_id = j.id AND jl.account_id = g.id AND jl.credit = 0
    ) = (
      SELECT sum(al.net_amount - al.grni_cleared)
      FROM public.ap_invoice_lines al WHERE al.invoice_id = i.id AND al.tenant_id = i.tenant_id AND al.expense_account_id = g.id
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.journal_lines jl WHERE jl.entry_id = j.id AND jl.account_id = g.id AND jl.credit <> 0
    );
$$;

CREATE FUNCTION public.list_asset_acquisition_sources() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE _tenant uuid := public.require_asset_acquisition_access();
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(to_jsonb(src) - 'journal_entry_id' ORDER BY src.invoice_date DESC, src.invoice_number, src.line_no, src.line_id)
    FROM public.asset_acquisition_candidates(_tenant) src
    WHERE NOT EXISTS (SELECT 1 FROM public.assets a WHERE a.source_ap_invoice_line_id = src.line_id)
  ), '[]'::jsonb);
END $$;

CREATE FUNCTION public.create_asset_from_ap_line(_line uuid, _category uuid, _in_service_date date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  _tenant uuid := public.require_asset_acquisition_access();
  _src record;
  _entry uuid;
  _asset public.assets%ROWTYPE;
  _settings public.asset_categories%ROWTYPE;
  _service_date date;
BEGIN
  IF _line IS NULL THEN RAISE EXCEPTION 'Sélectionnez une ligne de facture.' USING ERRCODE = '22023'; END IF;
  -- Même verrou que la contre-passation et le transfert V165, avant toute vérification de la pièce.
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || _tenant::text, 0));
  SELECT j.id INTO _entry FROM public.ap_invoice_lines l
  JOIN public.ap_invoices i ON i.id = l.invoice_id AND i.tenant_id = l.tenant_id AND i.approval_status = 'approved'
  JOIN public.journal_entries j ON j.id = i.journal_entry_id AND j.tenant_id = i.tenant_id
  WHERE l.tenant_id = _tenant AND l.id = _line FOR SHARE OF l, j;
  -- Un administrateur peut aussi mettre à jour le grand livre directement.
  PERFORM cj.id FROM public.gl_transfer_links x JOIN public.journal_entries cj
    ON cj.id = x.consolidated_entry_id AND cj.tenant_id = x.tenant_id
  WHERE x.source_entry_id = _entry AND x.tenant_id = _tenant FOR SHARE OF x, cj;
  SELECT src.* INTO _src FROM public.asset_acquisition_candidates(_tenant, _line) src;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ligne de facture indisponible : vérifiez que son débit d''immobilisation est comptabilisé au grand livre.' USING ERRCODE = 'QG025';
  END IF;
  _service_date := COALESCE(_in_service_date, _src.invoice_date);
  IF NOT isfinite(_service_date) OR _service_date < _src.invoice_date THEN
    RAISE EXCEPTION 'La mise en service doit être à la date d''acquisition ou après.' USING ERRCODE = 'QG025';
  END IF;
  SELECT a.* INTO _asset FROM public.assets a
  WHERE a.tenant_id = _tenant AND a.source_ap_invoice_line_id = _line;
  IF FOUND THEN
    IF (_asset.category_id, _asset.in_service_date) IS DISTINCT FROM (_category, _service_date) THEN
      RAISE EXCEPTION 'Cette ligne est déjà utilisée par l''immobilisation %.', _asset.asset_code USING ERRCODE = 'QG025';
    END IF;
    RETURN jsonb_build_object('id', _asset.id, 'asset_code', _asset.asset_code);
  END IF;

  SELECT c.* INTO _settings FROM public.asset_categories c
  JOIN public.gl_accounts d ON d.id = c.gl_depreciation_account_id AND d.tenant_id = c.tenant_id
  JOIN public.gl_accounts e ON e.id = c.gl_expense_account_id AND e.tenant_id = c.tenant_id
  WHERE c.id = _category AND c.tenant_id = _tenant AND c.gl_asset_account_id = _src.account_id
    AND c.useful_life_years > 0 AND c.depreciation_method IN ('straight_line', 'declining_balance')
    AND d.is_active AND NOT d.is_header AND d.code ~ '^28'
    AND e.is_active AND NOT e.is_header AND e.code ~ '^68'
  FOR SHARE OF c;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Catégorie incompatible : utilisez le compte % et des paramètres d''amortissement valides.', _src.account_code USING ERRCODE = 'QG025';
  END IF;

  INSERT INTO public.assets (
    tenant_id, name, category_id, acquisition_date, in_service_date, acquisition_cost, created_by,
    source_ap_invoice_line_id, source_ap_journal_entry_id
  ) VALUES (
    _tenant, _src.description, _settings.id, _src.invoice_date, _service_date, _src.acquisition_cost, auth.uid(),
    _line, _src.journal_entry_id
  ) RETURNING * INTO _asset;
  INSERT INTO public.asset_acquisition_events (
    tenant_id, asset_id, asset_code, source_ap_invoice_line_id, source_ap_journal_entry_id, acquisition_cost, event_type, actor_id
  ) VALUES (_tenant, _asset.id, _asset.asset_code, _line, _src.journal_entry_id, _asset.acquisition_cost, 'created', auth.uid());
  RETURN jsonb_build_object('id', _asset.id, 'asset_code', _asset.asset_code);
END $$;

CREATE FUNCTION public.cancel_asset_acquisition(_asset uuid, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  _tenant uuid := public.require_asset_acquisition_access();
  _reason_text text := btrim(_reason, E' \t\r\n');
  _row public.assets%ROWTYPE;
BEGIN
  IF _reason_text IS NULL OR _reason_text = '' THEN
    RAISE EXCEPTION 'Motif d''annulation obligatoire.' USING ERRCODE = '22023';
  END IF;
  SELECT a.* INTO _row FROM public.assets a
  WHERE a.id = _asset AND a.tenant_id = _tenant AND a.source_ap_invoice_line_id IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Création depuis une facture introuvable dans la société courante.' USING ERRCODE = 'QG025';
  END IF;
  IF _row.status <> 'active' OR EXISTS (
    SELECT 1 FROM public.depreciation_entries d WHERE d.asset_id = _row.id
  ) OR EXISTS (
    SELECT 1 FROM public.asset_acquisition_events e WHERE e.asset_id = _row.id AND e.event_type = 'depreciated'
  ) OR EXISTS (
    SELECT 1 FROM public.asset_disposals d WHERE d.asset_id = _row.id
  ) OR EXISTS (
    SELECT 1 FROM public.inventory_equipment e WHERE e.asset_id = _row.id
  ) THEN
    RAISE EXCEPTION 'Annulation impossible : une dotation, une cession ou un équipement utilise cette immobilisation.' USING ERRCODE = 'QG025';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.document_attachments d
    WHERE d.tenant_id = _tenant AND d.doc_type = 'asset' AND d.doc_id = _row.id AND d.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Annulation impossible : retirez d''abord la pièce jointe de cette immobilisation.' USING ERRCODE = 'QG025';
  END IF;

  INSERT INTO public.asset_acquisition_events (
    tenant_id, asset_id, asset_code, source_ap_invoice_line_id, source_ap_journal_entry_id,
    acquisition_cost, event_type, reason, actor_id
  ) VALUES (
    _tenant, _row.id, _row.asset_code, _row.source_ap_invoice_line_id, _row.source_ap_journal_entry_id,
    _row.acquisition_cost, 'cancelled', _reason_text, auth.uid()
  );
  DELETE FROM public.assets a WHERE a.id = _row.id AND a.tenant_id = _tenant;
  RETURN jsonb_build_object('id', _row.id, 'asset_code', _row.asset_code);
END $$;

-- Une pièce jointe est polymorphe et n'a pas la protection d'une clé étrangère.
CREATE FUNCTION public.lock_asset_attachment_target() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM a.id FROM public.assets a WHERE a.id = NEW.doc_id AND a.tenant_id = NEW.tenant_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Immobilisation introuvable pour la pièce jointe.' USING ERRCODE = 'QG035';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_lock_asset_attachment_target
  BEFORE INSERT OR UPDATE OF doc_id, doc_type, tenant_id, deleted_at ON public.document_attachments
  FOR EACH ROW WHEN (NEW.doc_type = 'asset' AND NEW.deleted_at IS NULL)
  EXECUTE FUNCTION public.lock_asset_attachment_target();

-- La contre-passation retire les lignes de dotation (V75) mais l'acquisition a déjà été utilisée.
CREATE FUNCTION public.record_asset_acquisition_depreciation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.asset_acquisition_events (
    tenant_id, asset_id, asset_code, source_ap_invoice_line_id, source_ap_journal_entry_id, acquisition_cost, event_type, actor_id
  )
  SELECT a.tenant_id, a.id, a.asset_code, a.source_ap_invoice_line_id, a.source_ap_journal_entry_id,
         a.acquisition_cost, 'depreciated', auth.uid()
  FROM public.assets a WHERE a.id = NEW.asset_id AND a.source_ap_invoice_line_id IS NOT NULL
  ON CONFLICT (asset_id, event_type) DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_record_asset_acquisition_depreciation AFTER INSERT ON public.depreciation_entries
  FOR EACH ROW EXECUTE FUNCTION public.record_asset_acquisition_depreciation();

CREATE FUNCTION public.guard_asset_acquisition_journal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.assets a WHERE a.source_ap_journal_entry_id = OLD.id AND a.tenant_id = OLD.tenant_id
  ) OR EXISTS (
    SELECT 1 FROM public.gl_transfer_links x JOIN public.assets a
      ON a.source_ap_journal_entry_id = x.source_entry_id AND a.tenant_id = x.tenant_id
    WHERE x.consolidated_entry_id = OLD.id AND x.tenant_id = OLD.tenant_id
  ) THEN
    RAISE EXCEPTION 'Cette pièce est liée à une immobilisation. Annulez d''abord la création depuis la facture si elle est encore inutilisée.' USING ERRCODE = 'QG025';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_asset_acquisition_journal
  BEFORE UPDATE OF status ON public.journal_entries
  FOR EACH ROW WHEN (OLD.status = 'posted' AND NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION public.guard_asset_acquisition_journal();

CREATE FUNCTION public.guard_asset_acquisition_transfer_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.assets a WHERE a.source_ap_journal_entry_id = NEW.source_entry_id AND a.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Cette pièce regroupée est liée à une immobilisation. Annulez d''abord la création depuis la facture si elle est encore inutilisée.' USING ERRCODE = 'QG025';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_asset_acquisition_transfer_reversal
  BEFORE UPDATE OF reversal_entry_id ON public.gl_transfer_links
  FOR EACH ROW WHEN (OLD.reversal_entry_id IS NULL AND NEW.reversal_entry_id IS NOT NULL)
  EXECUTE FUNCTION public.guard_asset_acquisition_transfer_reversal();

REVOKE ALL ON FUNCTION public.prepare_asset_insert(), public.guard_asset_acquisition(),
  public.guard_asset_acquisition_category(), public.require_asset_acquisition_access(),
  public.asset_acquisition_candidates(uuid, uuid), public.guard_asset_acquisition_journal(),
  public.guard_asset_acquisition_transfer_reversal(), public.record_asset_acquisition_depreciation(),
  public.guard_asset_acquisition_invoice_line(), public.lock_asset_attachment_target()
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_asset_acquisition_sources(), public.create_asset_from_ap_line(uuid, uuid, date),
  public.cancel_asset_acquisition(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_asset_acquisition_sources(),
  public.create_asset_from_ap_line(uuid, uuid, date), public.cancel_asset_acquisition(uuid, text) TO authenticated;

-- Champ calculé PostgREST et même lecture Java : état GL effectif de l'acquisition.
-- Argument non nommé pour ne pas exposer une RPC supplémentaire. La ligne reçue
-- n'est jamais une autorité : relire l'id dans la société courante et contrôler AP.
CREATE FUNCTION public.asset_source_posting(public.assets) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _result jsonb;
BEGIN
  IF _tenant IS NULL OR public.can_access_alert_module('FixedAssets') IS NOT TRUE
     OR public.can_access_alert_module('AP') IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT jsonb_build_object(
      'journal_entry_id', COALESCE(c.id, j.id),
      'piece_number', COALESCE(c.piece_number, c.entry_number, j.piece_number, j.entry_number),
      'status', COALESCE(c.status, j.status)) INTO _result
    FROM public.assets a
    JOIN public.journal_entries j ON j.id = a.source_ap_journal_entry_id AND j.tenant_id = a.tenant_id
    LEFT JOIN public.gl_transfer_links l ON l.source_entry_id = j.id AND l.tenant_id = a.tenant_id AND l.reversal_entry_id IS NULL
    LEFT JOIN public.journal_entries c ON c.id = l.consolidated_entry_id AND c.tenant_id = a.tenant_id AND c.status = 'posted'
   WHERE a.id = ($1).id AND a.tenant_id = _tenant
   ORDER BY c.entry_date DESC NULLS LAST, c.id LIMIT 1;
  RETURN _result;
END $$;
REVOKE ALL ON FUNCTION public.asset_source_posting(public.assets) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_source_posting(public.assets) TO authenticated;
NOTIFY pgrst, 'reload schema';
