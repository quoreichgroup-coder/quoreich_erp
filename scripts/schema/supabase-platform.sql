-- Réglages propres à Supabase (nuage), hors schéma métier. Rejouable sans effet.
--
-- Les migrations (Flyway sur site, jumelles Supabase) décrivent le schéma public, identique des
-- deux côtés. Ce fichier ne porte que ce que seul Supabase possède :
--   - la publication temps réel « supabase_realtime » (rafraîchissement automatique des écrans,
--     useRealtimeInvalidation et les canaux des hooks) : mêmes tables que l'ancien projet Lovable
--     Cloud (dump du 9 novembre 2026), user_roles en moins (supprimée en V32), plus les tables de
--     calendrier fiscal (V33) que les écrans de clôture affichent ;
--   - le profil créé à l'inscription (déclencheur on_auth_user_created sur auth.users, comme dans
--     l'ancien projet) : sans lui, un nouvel utilisateur n'a pas de profil, create_tenant_for_user
--     crée la société sans l'y rattacher et l'écran d'accueil boucle. Constaté le 13 nov. 2026 sur
--     le projet propre, où la reprise n'avait copié que le schéma public. Les profils manquants des
--     comptes déjà inscrits sont créés au passage.
-- Sur site, l'équivalent temps réel sera servi par l'API (SSE/WebSocket, plan de bascule), et la
-- création du profil est du ressort de l'API (pas de schéma auth complet).
--
-- Appliqué par scripts/schema/deploy-supabase.sh après les migrations.

DO $$
DECLARE
  _t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RAISE NOTICE 'Publication supabase_realtime absente : rien à faire (base hors Supabase ?)';
    RETURN;
  END IF;
  FOREACH _t IN ARRAY ARRAY[
    'ai_analysis_history', 'ap_invoices', 'ar_invoices', 'bank_accounts', 'delivery_notes', 'erp_alerts',
    'bank_reconciliations', 'bank_statement_lines', 'bank_statements', 'bank_transactions',
    'cashflow_forecasts', 'treasury_role_audit',
    'inventory_counts', 'inventory_role_audit', 'item_locations', 'journal_entries', 'payments',
    'procurement_approvals', 'procurement_match_decisions', 'quotations', 'sales_orders', 'sales_role_audit',
    'stock_movements', 'warehouses', 'period_locks', 'fiscal_years',
    'eam_notifications', 'eam_work_orders', 'eam_alerts', 'eam_permits', 'downtime_signals',
    'production_signals'
  ] LOOP
    IF to_regclass('public.' || _t) IS NULL THEN
      RAISE NOTICE 'Table public.% absente : ignorée', _t;
    ELSIF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
                        AND schemaname = 'public' AND tablename = _t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', _t);
    END IF;
  END LOOP;
END $$;

-- Lot 6 : PDF émis, conservés sans écrasement. Seul le service de rendu dépose un objet ;
-- un utilisateur ne peut lire que le PDF enregistré et prêt de sa société. Aucun droit
-- d'INSERT / UPDATE / DELETE utilisateur pour ce compartiment, même pour l'auteur.
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL OR to_regclass('public.issued_documents') IS NULL THEN
    RAISE NOTICE 'storage ou editions archivees absents : compartiment issued-documents ignore';
    RETURN;
  END IF;
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('issued-documents', 'issued-documents', false, 26214400, ARRAY['application/pdf'])
  ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;
  DROP POLICY IF EXISTS "Editions archivees : lecture" ON storage.objects;
  CREATE POLICY "Editions archivees : lecture" ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'issued-documents'
      AND (storage.foldername(name))[1] = public.get_user_tenant_id(auth.uid())::text
      AND EXISTS (SELECT 1 FROM public.issued_documents d WHERE d.storage_path = name AND d.status = 'ready'));
END $$;

DO $$
BEGIN
  IF to_regclass('auth.users') IS NULL OR to_regprocedure('public.handle_new_user()') IS NULL THEN
    RAISE NOTICE 'auth.users ou handle_new_user absent : profil à l''inscription ignoré';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'auth.users'::regclass AND tgname = 'on_auth_user_created') THEN
    CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users
      FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
  END IF;
  INSERT INTO public.profiles (id, full_name)
  SELECT u.id, COALESCE(u.raw_user_meta_data ->> 'full_name', '')
    FROM auth.users u
   WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id);
END $$;

-- Journal de sécurité (V702) : connexions et comptes, écrits par le serveur d'identité de Supabase. Les échecs de connexion ne
-- passent pas par la base : ils restent dans les journaux du projet Supabase.
DO $$
BEGIN
  IF to_regclass('auth.sessions') IS NULL OR to_regprocedure('qerp_identity.cloud_auth_event()') IS NULL THEN
    RAISE NOTICE 'auth.sessions ou qerp_identity.cloud_auth_event absent : journal des connexions ignoré';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'auth.sessions'::regclass AND tgname = 'qerp_session_opened') THEN
    CREATE TRIGGER qerp_session_opened AFTER INSERT ON auth.sessions FOR EACH ROW EXECUTE FUNCTION qerp_identity.cloud_auth_event();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'auth.sessions'::regclass AND tgname = 'qerp_session_verified') THEN
    CREATE TRIGGER qerp_session_verified AFTER UPDATE OF aal ON auth.sessions FOR EACH ROW
    WHEN (NEW.aal::text = 'aal2' AND OLD.aal::text IS DISTINCT FROM 'aal2') EXECUTE FUNCTION qerp_identity.cloud_auth_event();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'auth.users'::regclass AND tgname = 'qerp_password_changed') THEN
    CREATE TRIGGER qerp_password_changed AFTER UPDATE OF encrypted_password ON auth.users FOR EACH ROW
    WHEN (NEW.encrypted_password IS DISTINCT FROM OLD.encrypted_password) EXECUTE FUNCTION qerp_identity.cloud_auth_event();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'auth.mfa_factors'::regclass AND tgname = 'qerp_factor_enrolled') THEN
    CREATE TRIGGER qerp_factor_enrolled AFTER UPDATE OF status ON auth.mfa_factors FOR EACH ROW
    WHEN (NEW.status::text = 'verified' AND OLD.status::text IS DISTINCT FROM 'verified') EXECUTE FUNCTION qerp_identity.cloud_auth_event();
  END IF;
END $$;

-- Justificatifs des notes de frais (V112) : stockage privé du nuage. Chemin <société>/<note>/<fichier> ;
-- lecture par qui voit la note (sa RLS s'applique dans la sous-requête), dépôt par son auteur ou le droit
-- « expenses.manage », retrait seulement tant que la note est modifiable. Sur site, pas de stockage :
-- la référence du justificatif reste obligatoire au-delà du seuil.
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL OR to_regclass('public.expense_reports') IS NULL THEN
    RAISE NOTICE 'storage ou notes de frais absents : stockage des justificatifs ignoré';
    RETURN;
  END IF;
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('expense-receipts', 'expense-receipts', false, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
  ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

  DROP POLICY IF EXISTS "Justificatifs : lecture avec la note" ON storage.objects;
  DROP POLICY IF EXISTS "Justificatifs : dépôt par l'auteur" ON storage.objects;
  DROP POLICY IF EXISTS "Justificatifs : retrait tant que modifiable" ON storage.objects;
  CREATE POLICY "Justificatifs : lecture avec la note" ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'expense-receipts' AND (storage.foldername(name))[1] = public.get_user_tenant_id(auth.uid())::text
           AND EXISTS (SELECT 1 FROM public.expense_reports r WHERE r.id::text = (storage.foldername(name))[2]));
  CREATE POLICY "Justificatifs : dépôt par l'auteur" ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'expense-receipts' AND (storage.foldername(name))[1] = public.get_user_tenant_id(auth.uid())::text
           AND EXISTS (SELECT 1 FROM public.expense_reports r WHERE r.id::text = (storage.foldername(name))[2]
                        AND r.status IN ('draft', 'rejected')
                        AND (r.created_by = auth.uid() OR public.has_permission(auth.uid(), 'expenses.manage'))));
  CREATE POLICY "Justificatifs : retrait tant que modifiable" ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'expense-receipts' AND (storage.foldername(name))[1] = public.get_user_tenant_id(auth.uid())::text
           AND EXISTS (SELECT 1 FROM public.expense_reports r WHERE r.id::text = (storage.foldername(name))[2]
                        AND r.status IN ('draft', 'rejected')
                        AND (r.created_by = auth.uid() OR public.has_permission(auth.uid(), 'expenses.manage'))));
END $$;

-- Pièces jointes de toutes les pièces (V138) : compartiment privé « documents », chemin
-- <société>/<type>/<pièce>/<fichier>. Lecture : fichier enregistré dans document_attachments (lecture sous RLS, donc
-- société de l'appelant). Dépôt : droit documents.attach et pièce de la société. Aucune modification ni suppression
-- d'un fichier enregistré (archive : la suppression est tracée dans la table, le fichier reste) ; seul un dépôt orphelin
-- (enregistrement refusé) peut être retiré par son auteur. Les limites de la société (taille, types) sont appliquées par
-- register_attachment ; celles du compartiment sont le plafond technique (50 Mo).
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL OR to_regclass('public.document_attachments') IS NULL THEN
    RAISE NOTICE 'storage ou pièces jointes absents : compartiment documents ignoré';
    RETURN;
  END IF;
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('documents', 'documents', false, 52428800, NULL)
  ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = NULL;

  DROP POLICY IF EXISTS "Pièces jointes : lecture" ON storage.objects;
  DROP POLICY IF EXISTS "Pièces jointes : dépôt" ON storage.objects;
  DROP POLICY IF EXISTS "Pièces jointes : retrait d'un dépôt orphelin" ON storage.objects;
  CREATE POLICY "Pièces jointes : lecture" ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'documents' AND (storage.foldername(name))[1] = public.get_user_tenant_id(auth.uid())::text
           AND EXISTS (SELECT 1 FROM public.document_attachments a WHERE a.storage_path = name));
  -- Facture déposée sur le portail fournisseur (V660), avant décision : lecture sous la RLS de la file.
  DROP POLICY IF EXISTS "Portail fournisseur : lecture" ON storage.objects;
  IF to_regclass('public.purchase_portal_submissions') IS NOT NULL THEN
    CREATE POLICY "Portail fournisseur : lecture" ON storage.objects FOR SELECT TO authenticated
      USING (bucket_id = 'documents' AND (storage.foldername(name))[1] = public.get_user_tenant_id(auth.uid())::text
             AND EXISTS (SELECT 1 FROM public.purchase_portal_submissions p WHERE p.storage_path = name));
  END IF;
  CREATE POLICY "Pièces jointes : dépôt" ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'documents' AND (storage.foldername(name))[1] = public.get_user_tenant_id(auth.uid())::text
           AND public.has_permission(auth.uid(), 'documents.attach')
           AND public.attachment_doc_in_my_tenant((storage.foldername(name))[2], (storage.foldername(name))[3]));
  CREATE POLICY "Pièces jointes : retrait d'un dépôt orphelin" ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'documents' AND owner_id = auth.uid()::text
           AND NOT EXISTS (SELECT 1 FROM public.document_attachments a WHERE a.storage_path = name));
END $$;

-- Calcul préventif automatique de la maintenance (V401, audit M-04) : toutes les heures, à la minute 15, la même
-- fonction que l'ordonnanceur de l'API sur site. Ignoré si pg_cron n'est pas installé sur le projet, ou si V401 n'est
-- pas encore appliquée. cron.schedule remplace une tâche de même nom (rejouable).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron absent : calcul préventif automatique non planifié';
    RETURN;
  END IF;
  IF to_regprocedure('qerp_jobs.eam_scheduling_tick()') IS NULL THEN
    RAISE NOTICE 'qerp_jobs.eam_scheduling_tick absente (V401 non appliquée) : calcul préventif non planifié';
    RETURN;
  END IF;
  PERFORM cron.schedule('qerp-maintenance-preventif', '15 * * * *', 'SELECT count(*) FROM qerp_jobs.eam_scheduling_tick()');
END $$;

-- Alertes des arrêts (V601) : toutes les dix minutes, la même fonction que l'ordonnanceur de l'API sur site.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron absent : alertes des arrêts non planifiées';
  ELSIF to_regprocedure('qerp_jobs.downtime_alert_tick()') IS NULL THEN
    RAISE NOTICE 'qerp_jobs.downtime_alert_tick absente (V601 non appliquée) : alertes des arrêts non planifiées';
  ELSE
    PERFORM cron.schedule('qerp-arrets-alertes', '*/10 * * * *', 'SELECT count(*) FROM qerp_jobs.downtime_alert_tick()');
  END IF;
END $$;

-- Alertes d'achat et d'échéance fournisseur (V624) : même rythme, même fonction que l'ordonnanceur de l'API sur site.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron absent : alertes d''achat non planifiées';
  ELSIF to_regprocedure('qerp_jobs.purchasing_alert_tick()') IS NULL THEN
    RAISE NOTICE 'qerp_jobs.purchasing_alert_tick absente (V624 non appliquée) : alertes d''achat non planifiées';
  ELSE
    PERFORM cron.schedule('qerp-achats-alertes', '5-59/10 * * * *', 'SELECT count(*) FROM qerp_jobs.purchasing_alert_tick()');
  END IF;
END $$;

-- Alertes de stock (V763) : articles sous leur seuil et pièces critiques, même fonction que l'ordonnanceur de l'API sur site.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron absent : alertes de stock non planifiées';
  ELSIF to_regprocedure('qerp_jobs.inventory_alert_tick()') IS NULL THEN
    RAISE NOTICE 'qerp_jobs.inventory_alert_tick absente (V763 non appliquée) : alertes de stock non planifiées';
  ELSE
    PERFORM cron.schedule('qerp-stocks-alertes', '8-59/10 * * * *', 'SELECT count(*) FROM qerp_jobs.inventory_alert_tick()');
  END IF;
END $$;
