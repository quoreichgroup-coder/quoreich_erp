-- V572 : Smart Notes — renvoyer une sauvegarde dont la réponse s'est perdue ne crée ni doublon ni faux conflit.
--
-- Le navigateur choisit l'identifiant d'une note neuve (`id` sans `expected_version`) et signe chaque sauvegarde : `editor`,
-- tiré au sort à l'ouverture de l'éditeur, et `editor_seq`, croissant. Une version dépassée reste refusée (40001), sauf si la
-- dernière écriture vient du même éditeur, à un rang inférieur : c'est sa propre sauvegarde, dont il n'a pas eu la réponse.
-- Modifier une note qui n'existe plus répond QG091 (et non 42501) : l'écran propose alors de garder le texte.

ALTER TABLE qerp_notes.notes ADD COLUMN last_editor uuid, ADD COLUMN last_editor_seq integer;

CREATE OR REPLACE FUNCTION public.smart_note_save(_module text, _note jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := qerp_notes.context(_module); _user uuid := auth.uid(); _n qerp_notes.notes%ROWTYPE; _key text;
  _id uuid; _editor uuid; _seq integer;
BEGIN
  PERFORM public.require_company_module(_module);
  IF _note IS NULL OR jsonb_typeof(_note) <> 'object' THEN RAISE EXCEPTION 'Note invalide' USING ERRCODE = '22023'; END IF;
  FOR _key IN SELECT jsonb_object_keys(_note) LOOP
    IF _key NOT IN ('id', 'expected_version', 'title', 'body', 'checklist', 'pinned', 'editor', 'editor_seq') THEN
      RAISE EXCEPTION 'Champ inconnu : %', left(_key, 40) USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF (_note ? 'title' AND jsonb_typeof(_note -> 'title') <> 'string') OR (_note ? 'body' AND jsonb_typeof(_note -> 'body') <> 'string')
     OR (_note ? 'pinned' AND jsonb_typeof(_note -> 'pinned') <> 'boolean')
     OR char_length(coalesce(_note ->> 'title', '')) > 200 OR char_length(coalesce(_note ->> 'body', '')) > 100000 THEN
    RAISE EXCEPTION 'Note invalide : titre de 200 caractères et texte de 100 000 caractères au plus' USING ERRCODE = '22023';
  END IF;
  IF _note ? 'checklist' THEN PERFORM qerp_notes.checklist(_note -> 'checklist'); END IF;
  _id := (_note ->> 'id')::uuid;
  _editor := (_note ->> 'editor')::uuid;
  _seq := (_note ->> 'editor_seq')::integer;
  IF _id IS NOT NULL THEN
    SELECT * INTO _n FROM qerp_notes.notes n WHERE n.id = _id AND n.tenant_id = _tenant AND n.owner_id = _user FOR UPDATE;
  END IF;
  IF _n.id IS NOT NULL THEN
    -- Version dépassée : acceptée seulement si la dernière écriture vient du même éditeur, avant celle-ci (réponse perdue).
    IF _n.version IS DISTINCT FROM (_note ->> 'expected_version')::integer
       AND (_n.last_editor = _editor AND _n.last_editor_seq < _seq) IS NOT TRUE THEN
      RAISE EXCEPTION 'La note a été modifiée ailleurs : rechargez-la avant d''enregistrer' USING ERRCODE = '40001';
    END IF;
    UPDATE qerp_notes.notes n SET title = coalesce(_note ->> 'title', n.title), body = coalesce(_note ->> 'body', n.body),
           checklist = coalesce(_note -> 'checklist', n.checklist), pinned = coalesce((_note ->> 'pinned')::boolean, n.pinned),
           version = n.version + 1, updated_at = now(), last_editor = _editor, last_editor_seq = _seq
     WHERE n.id = _n.id RETURNING * INTO _n;
  ELSE
    -- Supprimée ailleurs, ou d'une autre personne : un même refus, distinct d'un droit retiré, pour proposer d'en garder le texte.
    IF _note ? 'expected_version' THEN RAISE EXCEPTION 'Note introuvable' USING ERRCODE = 'QG091'; END IF;
    IF (SELECT count(*) FROM qerp_notes.notes n WHERE n.tenant_id = _tenant AND n.owner_id = _user) >= 1000 THEN
      RAISE EXCEPTION 'Mille notes au plus : supprimez-en avant d''en créer une autre' USING ERRCODE = 'QG090';
    END IF;
    INSERT INTO qerp_notes.notes (id, tenant_id, owner_id, title, body, checklist, pinned, last_editor, last_editor_seq)
    VALUES (coalesce(_id, gen_random_uuid()), _tenant, _user, coalesce(_note ->> 'title', ''), coalesce(_note ->> 'body', ''),
            coalesce(_note -> 'checklist', '[]'::jsonb), coalesce((_note ->> 'pinned')::boolean, false), _editor, _seq)
    ON CONFLICT (id) DO NOTHING RETURNING * INTO _n;
    -- Identifiant d'une autre personne : même refus qu'une note inexistante.
    IF NOT FOUND THEN RAISE EXCEPTION 'Note introuvable' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN qerp_notes.as_json(_n);
END $$;
