-- V535 : la ligne d'écriture porte la société de son écriture, pour que la règle de lecture ne relise plus l'écriture
-- à chaque ligne (deux lectures d'index par ligne : 1,3 million de blocs pour la balance de 100 000 écritures).
-- La colonne ne s'appelle pas tenant_id : les fonctions qui joignent journal_lines à une autre table lisent tenant_id sans
-- préfixe, et deviendraient ambiguës. Elle est calculée, jamais saisie : toute valeur envoyée est remplacée.
ALTER TABLE public.journal_lines ADD COLUMN entry_tenant_id uuid;
COMMENT ON COLUMN public.journal_lines.entry_tenant_id IS 'Société de l''écriture, recopiée par la base (V535). Sert à la règle de lecture ; ne jamais la saisir.';

-- Les lignes comptabilisées sont protégées contre toute modification ; seule cette colonne est remplie ici.
ALTER TABLE public.journal_lines DISABLE TRIGGER USER;
UPDATE public.journal_lines l SET entry_tenant_id = e.tenant_id FROM public.journal_entries e WHERE e.id = l.entry_id;
ALTER TABLE public.journal_lines ENABLE TRIGGER USER;
ALTER TABLE public.journal_lines ALTER COLUMN entry_tenant_id SET NOT NULL;

CREATE FUNCTION public.set_journal_line_tenant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Écriture introuvable : la clé étrangère refuse la ligne ; sous restauration, la ligne peut précéder son écriture.
  NEW.entry_tenant_id := COALESCE((SELECT e.tenant_id FROM public.journal_entries e WHERE e.id = NEW.entry_id), NEW.entry_tenant_id);
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.set_journal_line_tenant() FROM PUBLIC, anon, authenticated;
-- « aa » : avant les autres contrôles. ALWAYS : une restauration de société (session_replication_role = replica) la calcule aussi.
CREATE TRIGGER trg_aa_journal_line_tenant BEFORE INSERT OR UPDATE OF entry_id, entry_tenant_id ON public.journal_lines
  FOR EACH ROW EXECUTE FUNCTION public.set_journal_line_tenant();
ALTER TABLE public.journal_lines ENABLE ALWAYS TRIGGER trg_aa_journal_line_tenant;

-- Une écriture ne change pas de société : la copie portée par ses lignes reste donc exacte.
CREATE FUNCTION public.guard_journal_entry_tenant() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'Une écriture ne change pas de société.' USING ERRCODE = 'QG017';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.guard_journal_entry_tenant() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_journal_entry_tenant BEFORE UPDATE OF tenant_id ON public.journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.guard_journal_entry_tenant();

ALTER POLICY jl_select_tenant ON public.journal_lines
  USING (entry_tenant_id = (SELECT public.get_user_tenant_id(auth.uid())));
