-- V610 : achats et factures fournisseurs, lot 1 « contrôles ». Qui a saisi ou modifié une pièce ne l'approuve pas.
--
-- Avant : `created_by` / `requested_by` venait du navigateur. Une requête fabriquée déclarait un autre auteur, puis le vrai
-- auteur approuvait sa propre pièce. Et une personne qui portait une facture de 1 000 à 90 000 pouvait ensuite l'approuver.
-- Maintenant : la base inscrit l'utilisateur connecté comme auteur, retient ceux qui modifient la pièce (`edited_by`), et la
-- société règle la séparation : 'author_and_editors' (défaut), 'author', 'none'.

ALTER TABLE public.purchase_requisitions ADD COLUMN edited_by uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE public.purchase_orders ADD COLUMN edited_by uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE public.ap_invoices ADD COLUMN edited_by uuid[] NOT NULL DEFAULT '{}';
COMMENT ON COLUMN public.purchase_requisitions.edited_by IS 'Personnes, hors auteur, qui ont modifié la demande ou ses lignes (tenu par la base).';
COMMENT ON COLUMN public.purchase_orders.edited_by IS 'Personnes, hors auteur, qui ont modifié la commande ou ses lignes (tenu par la base).';
COMMENT ON COLUMN public.ap_invoices.edited_by IS 'Personnes, hors auteur, qui ont modifié la facture ou ses lignes (tenu par la base).';

ALTER TABLE public.procurement_settings ADD COLUMN approval_separation text NOT NULL DEFAULT 'author_and_editors'
  CONSTRAINT procurement_settings_approval_separation_ok CHECK (approval_separation IN ('author_and_editors', 'author', 'none'));
ALTER TABLE public.ap_general_settings ADD COLUMN approval_separation text NOT NULL DEFAULT 'author_and_editors'
  CONSTRAINT ap_general_settings_approval_separation_ok CHECK (approval_separation IN ('author_and_editors', 'author', 'none'));

-- procurement_setting construit ses valeurs quand la société n'a pas de ligne : une colonne oubliée y serait NULL.
SELECT qerp_module_internal.patch_function('public.procurement_setting(uuid)'::regprocedure,
  $a$_s.followup_grace_days := 0;$a$, $b$_s.approval_separation := 'author_and_editors'; _s.followup_grace_days := 0;$b$);

-- ─── En-tête : auteur inscrit par la base, modificateurs retenus ───
-- Volontairement pas SECURITY DEFINER : comme les autres gardes, elle distingue l'utilisateur du code de la base.
CREATE FUNCTION public.guard_document_author() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  _author text := TG_ARGV[0];
  _uid uuid := auth.uid();
  _ignored text[];
  _editors uuid[];
BEGIN
  IF current_user NOT IN ('authenticated', 'anon', 'qerp_api') OR _uid IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    RETURN jsonb_populate_record(NEW, jsonb_build_object(_author, _uid, 'edited_by', '[]'::jsonb));
  END IF;
  NEW := jsonb_populate_record(NEW, jsonb_build_object(_author, to_jsonb(OLD) -> _author));
  IF NOT to_jsonb(OLD) ? 'edited_by' THEN RETURN NEW; END IF;
  -- Une colonne calculée n'est pas encore connue ici : la comparer donnerait toujours une différence.
  SELECT array_agg(a.attname::text) || ARRAY['edited_by', 'status', 'updated_at', 'entry_batch_id'] INTO _ignored
    FROM pg_attribute a WHERE a.attrelid = TG_RELID AND a.attgenerated <> '';
  _ignored := COALESCE(_ignored, ARRAY['edited_by', 'status', 'updated_at', 'entry_batch_id']);
  _editors := OLD.edited_by;
  IF to_jsonb(NEW) - _ignored IS DISTINCT FROM to_jsonb(OLD) - _ignored
     AND _uid::text IS DISTINCT FROM to_jsonb(OLD) ->> _author AND NOT _uid = ANY (_editors) THEN
    _editors := _editors || _uid;
  END IF;
  NEW.edited_by := _editors;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_a0_document_author BEFORE INSERT OR UPDATE ON public.purchase_requisitions
  FOR EACH ROW EXECUTE FUNCTION public.guard_document_author('requested_by');
CREATE TRIGGER trg_a0_document_author BEFORE INSERT OR UPDATE ON public.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION public.guard_document_author('created_by');
CREATE TRIGGER trg_a0_document_author BEFORE INSERT OR UPDATE ON public.ap_invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_document_author('created_by');
CREATE TRIGGER trg_a0_document_author BEFORE INSERT OR UPDATE ON public.goods_receipts
  FOR EACH ROW EXECUTE FUNCTION public.guard_document_author('received_by');

-- ─── Lignes et sections analytiques : qui les change modifie la pièce ───
-- Arguments : table de l'en-tête, colonne de l'auteur, colonne de lien, et pour une section de ligne la table des lignes et son lien.
-- La condition WHEN est évaluée sous le rôle qui écrit : le code de la base (totaux, copies) n'est jamais un modificateur.
CREATE FUNCTION qerp_module_internal.record_document_editor() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  _uid uuid := auth.uid();
  _rows jsonb[];
  _row jsonb;
  _doc uuid;
BEGIN
  IF _uid IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN _rows := ARRAY[to_jsonb(NEW)];
  ELSIF TG_OP = 'DELETE' THEN _rows := ARRAY[to_jsonb(OLD)];
  ELSIF to_jsonb(NEW) IS NOT DISTINCT FROM to_jsonb(OLD) THEN RETURN NULL;
  ELSE _rows := ARRAY[to_jsonb(OLD), to_jsonb(NEW)];
  END IF;
  FOREACH _row IN ARRAY _rows LOOP
    _doc := (_row ->> TG_ARGV[2])::uuid;
    IF TG_NARGS > 3 THEN
      EXECUTE format('SELECT %I FROM public.%I WHERE id = $1', TG_ARGV[4], TG_ARGV[3]) INTO _doc USING _doc;
    END IF;
    EXECUTE format('UPDATE public.%I SET edited_by = edited_by || $1 WHERE id = $2 AND %I IS DISTINCT FROM $1 AND NOT $1 = ANY (edited_by)',
      TG_ARGV[0], TG_ARGV[1]) USING _uid, _doc;
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.record_document_editor() FROM PUBLIC;

CREATE TRIGGER trg_document_editor AFTER INSERT OR UPDATE OR DELETE ON public.requisition_lines FOR EACH ROW
  WHEN (current_user IN ('authenticated', 'anon', 'qerp_api'))
  EXECUTE FUNCTION qerp_module_internal.record_document_editor('purchase_requisitions', 'requested_by', 'requisition_id');
CREATE TRIGGER trg_document_editor AFTER INSERT OR UPDATE OR DELETE ON public.po_lines FOR EACH ROW
  WHEN (current_user IN ('authenticated', 'anon', 'qerp_api'))
  EXECUTE FUNCTION qerp_module_internal.record_document_editor('purchase_orders', 'created_by', 'po_id');
CREATE TRIGGER trg_document_editor AFTER INSERT OR UPDATE OR DELETE ON public.ap_invoice_lines FOR EACH ROW
  WHEN (current_user IN ('authenticated', 'anon', 'qerp_api'))
  EXECUTE FUNCTION qerp_module_internal.record_document_editor('ap_invoices', 'created_by', 'invoice_id');
CREATE TRIGGER trg_document_editor AFTER INSERT OR UPDATE OR DELETE ON public.purchase_requisition_analytics FOR EACH ROW
  WHEN (current_user IN ('authenticated', 'anon', 'qerp_api'))
  EXECUTE FUNCTION qerp_module_internal.record_document_editor('purchase_requisitions', 'requested_by', 'document_id');
CREATE TRIGGER trg_document_editor AFTER INSERT OR UPDATE OR DELETE ON public.purchase_order_analytics FOR EACH ROW
  WHEN (current_user IN ('authenticated', 'anon', 'qerp_api'))
  EXECUTE FUNCTION qerp_module_internal.record_document_editor('purchase_orders', 'created_by', 'document_id');
CREATE TRIGGER trg_document_editor AFTER INSERT OR UPDATE OR DELETE ON public.ap_invoice_analytics FOR EACH ROW
  WHEN (current_user IN ('authenticated', 'anon', 'qerp_api'))
  EXECUTE FUNCTION qerp_module_internal.record_document_editor('ap_invoices', 'created_by', 'document_id');
CREATE TRIGGER trg_document_editor AFTER INSERT OR UPDATE OR DELETE ON public.requisition_line_analytics FOR EACH ROW
  WHEN (current_user IN ('authenticated', 'anon', 'qerp_api'))
  EXECUTE FUNCTION qerp_module_internal.record_document_editor('purchase_requisitions', 'requested_by', 'line_id', 'requisition_lines', 'requisition_id');
CREATE TRIGGER trg_document_editor AFTER INSERT OR UPDATE OR DELETE ON public.po_line_analytics FOR EACH ROW
  WHEN (current_user IN ('authenticated', 'anon', 'qerp_api'))
  EXECUTE FUNCTION qerp_module_internal.record_document_editor('purchase_orders', 'created_by', 'line_id', 'po_lines', 'po_id');
CREATE TRIGGER trg_document_editor AFTER INSERT OR UPDATE OR DELETE ON public.ap_invoice_line_analytics FOR EACH ROW
  WHEN (current_user IN ('authenticated', 'anon', 'qerp_api'))
  EXECUTE FUNCTION qerp_module_internal.record_document_editor('ap_invoices', 'created_by', 'line_id', 'ap_invoice_lines', 'invoice_id');

-- ─── Réglage : administrateur de la société seulement, et tracé ───
-- Le comptable a ap.settings et ap.approve_l1 : il ne doit pas lever la règle qui le vise, puis la remettre.
ALTER TABLE public.erp_authorization_audit DROP CONSTRAINT erp_authorization_audit_action_check;
ALTER TABLE public.erp_authorization_audit ADD CONSTRAINT erp_authorization_audit_action_check CHECK (action IN ('role_created', 'role_updated',
  'role_activated', 'role_deleted', 'permission_granted', 'permission_removed', 'role_assigned', 'role_revoked', 'approval_separation_changed'));
CREATE FUNCTION public.guard_approval_separation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _old text := 'author_and_editors';
BEGIN
  IF TG_OP = 'UPDATE' THEN _old := OLD.approval_separation; END IF;
  IF NEW.approval_separation IS NOT DISTINCT FROM _old THEN RETURN NEW; END IF;
  IF public.is_tenant_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Seul l''administrateur de la société change la règle de séparation entre saisie et approbation' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.erp_authorization_audit (tenant_id, actor_id, action, role_name)
  VALUES (NEW.tenant_id, auth.uid(), 'approval_separation_changed',
    CASE TG_TABLE_NAME WHEN 'ap_general_settings' THEN 'Factures fournisseurs' ELSE 'Achats' END || ' : ' || _old || ' → ' || NEW.approval_separation);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_approval_separation() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_approval_separation BEFORE INSERT OR UPDATE ON public.procurement_settings FOR EACH ROW
  WHEN (current_user IN ('authenticated', 'anon', 'qerp_api')) EXECUTE FUNCTION public.guard_approval_separation();
CREATE TRIGGER trg_guard_approval_separation BEFORE INSERT OR UPDATE ON public.ap_general_settings FOR EACH ROW
  WHEN (current_user IN ('authenticated', 'anon', 'qerp_api')) EXECUTE FUNCTION public.guard_approval_separation();

-- ─── Décision : règle de la société ───
CREATE FUNCTION qerp_module_internal.decider_wrote_document(_kind text, _id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _author uuid; _editors uuid[]; _tenant uuid; _rule text;
BEGIN
  IF _kind = 'PR' THEN
    SELECT requested_by, edited_by, tenant_id INTO _author, _editors, _tenant FROM public.purchase_requisitions WHERE id = _id;
  ELSIF _kind = 'PO' THEN
    SELECT created_by, edited_by, tenant_id INTO _author, _editors, _tenant FROM public.purchase_orders WHERE id = _id;
  ELSIF _kind = 'AP' THEN
    SELECT created_by, edited_by, tenant_id INTO _author, _editors, _tenant FROM public.ap_invoices WHERE id = _id;
  ELSE
    RAISE EXCEPTION 'Type de pièce inconnu : %', _kind USING ERRCODE = '22023';
  END IF;
  IF _kind = 'AP' THEN
    SELECT approval_separation INTO _rule FROM public.ap_general_settings WHERE tenant_id = _tenant;
  ELSE
    _rule := (public.procurement_setting(_tenant)).approval_separation;
  END IF;
  _rule := COALESCE(_rule, 'author_and_editors');
  RETURN (_rule <> 'none' AND _author IS NOT DISTINCT FROM auth.uid())
      OR (_rule = 'author_and_editors' AND auth.uid() = ANY (_editors));
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.decider_wrote_document(text, uuid) FROM PUBLIC;

SELECT qerp_module_internal.patch_function('qerp_module_internal.approve_procurement_step(uuid,text)'::regprocedure,
  $a$IF auth.uid() = _d.creator THEN$a$, $b$IF qerp_module_internal.decider_wrote_document(_a.doc_type, _a.doc_id) THEN$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.approve_procurement_step(uuid,text)'::regprocedure,
  $a$approuver la pièce % que vous avez saisie$a$, $b$approuver la pièce % que vous avez saisie ou modifiée$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.reject_procurement_step(uuid,text)'::regprocedure,
  $a$IF auth.uid() = _d.creator THEN$a$, $b$IF qerp_module_internal.decider_wrote_document(_a.doc_type, _a.doc_id) THEN$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.reject_procurement_step(uuid,text)'::regprocedure,
  $a$décider de la pièce % que vous avez saisie$a$, $b$décider de la pièce % que vous avez saisie ou modifiée$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.ap_invoice_decide(uuid,boolean,text)'::regprocedure,
  $a$IF auth.uid() = _inv.created_by THEN$a$, $b$IF qerp_module_internal.decider_wrote_document('AP', _inv.id) THEN$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.ap_invoice_decide(uuid,boolean,text)'::regprocedure,
  $a$décider de la facture % que vous avez saisie$a$, $b$décider de la facture % que vous avez saisie ou modifiée$b$);
