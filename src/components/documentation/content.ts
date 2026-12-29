/** Contenu de l'aide intégrée : catalogue `guide`, clé `sections`. Les `id` servent d'ancres et sont identiques dans toutes les langues. */
export type GuideBlock =
  | { type: "p"; text: string }
  | { type: "list" | "steps"; items: string[] }
  | { type: "table"; head: string[]; rows: string[][] }
  | { type: "screens"; rows: { path: string; name: string; desc: string }[] }
  | { type: "faq"; items: { q: string; a: string }[] };

export interface GuideTopic { id: string; title: string; blocks: GuideBlock[] }
export interface GuideSection extends GuideTopic { children: GuideTopic[] }

export const sectionOf = (sections: GuideSection[], id: string) =>
  sections.find((section) => section.id === id || section.children.some((child) => child.id === id))?.id;

/** Une section est retenue par son titre ou par celui d'une de ses sous-parties. */
export const filterSections = (sections: GuideSection[], search: string) => {
  const needle = search.trim().toLowerCase();
  const has = (title: string) => title.toLowerCase().includes(needle);
  return sections
    .map((section, index) => ({
      ...section,
      number: index + 1,
      tocChildren: has(section.title) ? section.children : section.children.filter((child) => has(child.title)),
    }))
    .filter((section) => has(section.title) || section.tocChildren.length > 0);
};
