-- La colonne historique existait sans FK : PostgREST ne pouvait pas exposer la pièce de cession.
-- Ne recrée aucune écriture et ne corrige aucun lien historique arbitrairement.
DO $check$ BEGIN
  IF EXISTS (
    SELECT 1 FROM public.asset_disposals d
    JOIN public.journal_entries e ON e.id = d.journal_entry_id
    WHERE e.tenant_id <> d.tenant_id
  ) THEN
    RAISE EXCEPTION 'Une cession référence une pièce d''une autre société : corriger la source avant migration';
  END IF;
END $check$;

ALTER TABLE public.asset_disposals
  ADD CONSTRAINT asset_disposals_journal_entry_id_fkey
  FOREIGN KEY (journal_entry_id) REFERENCES public.journal_entries(id) NOT VALID;
ALTER TABLE public.asset_disposals VALIDATE CONSTRAINT asset_disposals_journal_entry_id_fkey;
CREATE INDEX asset_disposals_journal_entry_id_idx ON public.asset_disposals(journal_entry_id)
  WHERE journal_entry_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
