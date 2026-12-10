-- V174 — Pièces jointes du dossier salarié et des mouvements RH (revue RH du 3 déc. 2026, référence Sage Paie & RH i7 :
-- documents du dossier du personnel). Contrats, pièces d'identité, justificatifs de mouvement sont des données
-- personnelles : ils ne se lisent qu'avec un droit RH (hr.view_sensitive, hr.manage_employees ou
-- hr.approve_employee_movement) — politique RESTRICTIVE sur document_attachments, que suivent aussi la lecture du
-- compartiment « documents » (nuage) et le téléchargement par l'API (sur site), tous deux lus sous RLS. Dépôt et
-- suppression exigent en plus hr.manage_employees (salarié) ou hr.create_employee_movement (mouvement). Un mouvement
-- décidé (approuvé ou rejeté) est une pièce validée : ses pièces jointes sont archivées.

-- Types de pièce : salarié, mouvement RH.
CREATE OR REPLACE FUNCTION public.attachment_doc_info(_doc_type text, _doc_id uuid, OUT tenant_id uuid, OUT locked boolean)
 RETURNS record
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  CASE _doc_type
    WHEN 'purchase_requisition' THEN SELECT d.tenant_id, d.status NOT IN ('draft', 'rejected') INTO tenant_id, locked FROM public.purchase_requisitions d WHERE d.id = _doc_id;
    WHEN 'purchase_order' THEN SELECT d.tenant_id, d.status NOT IN ('draft', 'rejected') INTO tenant_id, locked FROM public.purchase_orders d WHERE d.id = _doc_id;
    WHEN 'goods_receipt' THEN SELECT d.tenant_id, d.status = 'completed' INTO tenant_id, locked FROM public.goods_receipts d WHERE d.id = _doc_id;
    WHEN 'ap_invoice' THEN SELECT d.tenant_id, d.approval_status = 'approved' INTO tenant_id, locked FROM public.ap_invoices d WHERE d.id = _doc_id;
    WHEN 'ap_credit_note' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.ap_credit_notes d WHERE d.id = _doc_id;
    WHEN 'supplier_return' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.supplier_returns d WHERE d.id = _doc_id;
    WHEN 'import_file' THEN SELECT d.tenant_id, d.status IN ('allocated', 'closed') INTO tenant_id, locked FROM public.import_files d WHERE d.id = _doc_id;
    WHEN 'supplier' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.suppliers d WHERE d.id = _doc_id;
    WHEN 'customer' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.customers d WHERE d.id = _doc_id;
    WHEN 'quotation' THEN SELECT d.tenant_id, d.status <> 'draft' INTO tenant_id, locked FROM public.quotations d WHERE d.id = _doc_id;
    WHEN 'sales_order' THEN SELECT d.tenant_id, d.status <> 'draft' INTO tenant_id, locked FROM public.sales_orders d WHERE d.id = _doc_id;
    WHEN 'delivery_note' THEN SELECT d.tenant_id, d.status = 'completed' INTO tenant_id, locked FROM public.delivery_notes d WHERE d.id = _doc_id;
    WHEN 'ar_invoice' THEN SELECT d.tenant_id, d.status <> 'draft' INTO tenant_id, locked FROM public.ar_invoices d WHERE d.id = _doc_id;
    WHEN 'ar_credit_note' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.ar_credit_notes d WHERE d.id = _doc_id;
    WHEN 'customer_return' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.customer_returns d WHERE d.id = _doc_id;
    WHEN 'payment' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.payments d WHERE d.id = _doc_id;
    WHEN 'bank_statement' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.bank_statements d WHERE d.id = _doc_id;
    WHEN 'journal_entry' THEN SELECT d.tenant_id, d.status <> 'draft' INTO tenant_id, locked FROM public.journal_entries d WHERE d.id = _doc_id;
    WHEN 'asset' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.assets d WHERE d.id = _doc_id;
    WHEN 'project' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.projects d WHERE d.id = _doc_id;
    WHEN 'employee' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.employees d WHERE d.id = _doc_id;
    WHEN 'employee_movement' THEN SELECT d.tenant_id, d.status <> 'pending' INTO tenant_id, locked FROM public.employee_movements d WHERE d.id = _doc_id;
    ELSE RAISE EXCEPTION 'Type de pièce « % » sans pièces jointes', _doc_type USING ERRCODE = 'QG035';
  END CASE;
END $function$;

-- Dépôt : droit RH du type.
CREATE OR REPLACE FUNCTION qerp_module_internal.register_attachment(_doc_type text, _doc_id uuid, _storage_path text, _file_name text, _mime_type text, _size_bytes bigint, _sha256 text DEFAULT NULL::text, _category_id uuid DEFAULT NULL::uuid, _note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _t uuid := public.get_user_tenant_id(auth.uid());
  _doc_tenant uuid; _locked boolean;
  _s public.attachment_settings;
  _c public.attachment_categories%ROWTYPE;
  _id uuid;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'documents.attach') THEN
    RAISE EXCEPTION 'Droit insuffisant : joindre des fichiers aux pièces' USING ERRCODE = '42501';
  END IF;
  IF _doc_type IN ('employee', 'employee_movement') AND NOT public.has_hr_perm(auth.uid(), CASE _doc_type WHEN 'employee' THEN 'manage_employees' ELSE 'create_employee_movement' END) THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.%', CASE _doc_type WHEN 'employee' THEN 'manage_employees' ELSE 'create_employee_movement' END USING ERRCODE = '42501';
  END IF;
  SELECT i.tenant_id, i.locked INTO _doc_tenant, _locked FROM public.attachment_doc_info(_doc_type, _doc_id) i;
  IF _doc_tenant IS NULL OR _doc_tenant IS DISTINCT FROM _t THEN
    RAISE EXCEPTION 'Pièce introuvable dans la société active' USING ERRCODE = 'QG035';
  END IF;
  IF _storage_path IS NULL OR position(_t::text || '/' || _doc_type || '/' || _doc_id::text || '/' IN _storage_path) <> 1 OR _storage_path ~ '\.\.' THEN
    RAISE EXCEPTION 'Emplacement du fichier invalide' USING ERRCODE = 'QG035';
  END IF;
  _s := public.attachment_setting(_t);
  IF _size_bytes IS NULL OR _size_bytes <= 0 OR _size_bytes > _s.max_size_mb::bigint * 1024 * 1024 THEN
    RAISE EXCEPTION 'Fichier vide ou de plus de % Mo', _s.max_size_mb USING ERRCODE = 'QG035';
  END IF;
  IF NOT (lower(_mime_type) = ANY (_s.allowed_mime_types)) THEN
    RAISE EXCEPTION 'Type de fichier « % » non admis par la société (Paramètres → Pièces jointes)', _mime_type USING ERRCODE = 'QG035';
  END IF;
  IF _category_id IS NOT NULL THEN
    SELECT * INTO _c FROM public.attachment_categories WHERE id = _category_id AND tenant_id = _t AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Catégorie de pièce jointe inconnue ou inactive' USING ERRCODE = 'QG035'; END IF;
    IF _c.doc_types IS NOT NULL AND NOT (_doc_type = ANY (_c.doc_types)) THEN
      RAISE EXCEPTION 'La catégorie « % » ne s''applique pas à ce type de pièce', _c.label USING ERRCODE = 'QG035';
    END IF;
  ELSIF _s.require_category THEN
    RAISE EXCEPTION 'Choisissez la catégorie de la pièce jointe' USING ERRCODE = 'QG035';
  END IF;
  INSERT INTO public.document_attachments (tenant_id, doc_type, doc_id, category_id, file_name, mime_type, size_bytes, sha256, storage_path, note, uploaded_by)
  VALUES (_t, _doc_type, _doc_id, _category_id, left(btrim(_file_name), 200), lower(_mime_type), _size_bytes, lower(_sha256), _storage_path,
          NULLIF(btrim(COALESCE(_note, '')), ''), auth.uid())
  RETURNING id INTO _id;
  RETURN _id;
END $function$;

-- Suppression : même droit RH.
CREATE OR REPLACE FUNCTION qerp_module_internal.delete_attachment(_id uuid, _reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _t uuid := public.get_user_tenant_id(auth.uid());
  _a public.document_attachments%ROWTYPE; _locked boolean; _admin boolean := public.has_permission(auth.uid(), 'documents.delete');
BEGIN
  SELECT * INTO _a FROM public.document_attachments WHERE id = _id AND tenant_id = _t AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pièce jointe introuvable dans la société active' USING ERRCODE = 'QG035'; END IF;
  IF btrim(COALESCE(_reason, '')) = '' THEN RAISE EXCEPTION 'Indiquez le motif de la suppression' USING ERRCODE = 'QG035'; END IF;
  SELECT i.locked INTO _locked FROM public.attachment_doc_info(_a.doc_type, _a.doc_id) i;
  IF _a.doc_type IN ('employee', 'employee_movement') AND NOT public.has_hr_perm(auth.uid(), CASE _a.doc_type WHEN 'employee' THEN 'manage_employees' ELSE 'create_employee_movement' END) THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.%', CASE _a.doc_type WHEN 'employee' THEN 'manage_employees' ELSE 'create_employee_movement' END USING ERRCODE = '42501';
  END IF;
  IF NOT _admin THEN
    IF NOT (public.has_permission(auth.uid(), 'documents.attach') AND _a.uploaded_by = auth.uid()) THEN
      RAISE EXCEPTION 'Seul l''auteur du dépôt ou un titulaire du droit « supprimer une pièce jointe » la supprime' USING ERRCODE = '42501';
    END IF;
    IF COALESCE(_locked, false) AND (public.attachment_setting(_t)).lock_after_validation THEN
      RAISE EXCEPTION 'La pièce est validée : ses pièces jointes sont archivées (droit « supprimer une pièce jointe » requis)' USING ERRCODE = '42501';
    END IF;
  END IF;
  UPDATE public.document_attachments SET deleted_at = now(), deleted_by = auth.uid(), delete_reason = btrim(_reason) WHERE id = _id;
END $function$;

-- Lecture des pièces jointes RH : réservée aux droits RH (s'ajoute, en restrictif, à la lecture par la société).
CREATE POLICY "Pièces jointes RH : droit RH" ON public.document_attachments AS RESTRICTIVE FOR SELECT TO authenticated
  USING (doc_type NOT IN ('employee', 'employee_movement')
         OR public.has_hr_perm(auth.uid(), 'view_sensitive') OR public.has_hr_perm(auth.uid(), 'manage_employees')
         OR public.has_hr_perm(auth.uid(), 'approve_employee_movement'));
