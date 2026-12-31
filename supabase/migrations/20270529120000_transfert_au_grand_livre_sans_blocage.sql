-- V630 — audit 76, lot A : le transfert au grand livre suit les pièces, sans blocage ni écriture oubliée.
--   P1 : la contre-passation d'un en-cours de production attend le transfert comme l'en-cours lui-même.
--   J1 : une section fermée après l'approbation ne bloque plus le transfert de tout le module (décision D4, audit 62).
--   J3 : un avoir reprend les sections de sa facture, même si le projet a été clôturé entre-temps (décision E9).
--   M1 : une écriture de main-d'œuvre se corrige dans la Maintenance, plus depuis le grand livre.

INSERT INTO public.gl_transfer_sources(source, module_code) VALUES ('production_wip_reversal', 'PRODUCTION');

-- Une écriture en attente a été contrôlée quand la pièce a été validée : trg_enforce_analytics passe avant
-- trg_zzz_defer_gl_transfer. L'écriture regroupée du transfert ne reprend que des écritures déjà contrôlées.
SELECT qerp_module_internal.patch_function('public.enforce_analytics()',
$o$  IF TG_OP = 'UPDATE' AND OLD.status = 'posted' THEN RETURN NEW; END IF;$o$,
$n$  IF TG_OP = 'UPDATE' AND OLD.status IN ('posted', 'pending') THEN RETURN NEW; END IF;
  IF current_setting('qerp.gl_transfer', true) = 'on' THEN RETURN NEW; END IF;$n$);

SELECT qerp_module_internal.patch_function('public.enforce_analytics()',
$o$  WHERE l.entry_id = NEW.id
    AND (NOT v.is_active OR NOT a.is_active$o$,
$n$  WHERE l.entry_id = NEW.id
    AND NEW.source NOT IN ('ap_credit_note', 'ar_credit_note')
    AND (NOT v.is_active OR NOT a.is_active$n$);

SELECT qerp_module_internal.patch_function('qerp_module_internal.journal_entry_document(uuid)',
$o$      ('stock_writedown_runs', 'journal_entry_id',$o$,
$n$      ('eam_confirmations', 'labour_entry_id', 'un temps de main-d''œuvre (Maintenance : annulez le temps sur l''ordre)'),
      ('eam_work_orders', 'labour_entry_id', 'la clôture financière d''un ordre de travail (Maintenance)'),
      ('stock_writedown_runs', 'journal_entry_id',$n$);

-- Le registre cherche la pièce par son écriture : sans index, chaque contre-passation lirait tous les temps.
CREATE INDEX IF NOT EXISTS eam_confirmations_labour_entry ON public.eam_confirmations(labour_entry_id) WHERE labour_entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS eam_work_orders_labour_entry ON public.eam_work_orders(labour_entry_id) WHERE labour_entry_id IS NOT NULL;
