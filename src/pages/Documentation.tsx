import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Book, ChevronRight, ChevronsDownUp, ChevronsUpDown, Search } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { GuideBlocks, GuideTopicPanel } from "@/components/documentation/GuideBlocks";
import { filterSections, sectionOf, type GuideSection } from "@/components/documentation/content";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

const Documentation = () => {
  const { t } = useTranslation("guide");
  const sections = useMemo(() => t("sections", { returnObjects: true }) as unknown as GuideSection[], [t]);
  const [activeSection, setActiveSection] = useState("introduction");
  const [search, setSearch] = useState("");
  const [openSections, setOpenSections] = useState<string[]>(["introduction"]);
  const [openSubs, setOpenSubs] = useState<Set<string>>(new Set());
  const sectionRefs = useRef<Map<string, HTMLElement>>(new Map());
  const pendingScroll = useRef<string | null>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => entries.forEach((entry) => { if (entry.isIntersecting) setActiveSection(entry.target.id); }),
      { rootMargin: "-20% 0px -60% 0px", threshold: 0.1 },
    );
    sectionRefs.current.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);

  // Le contenu d'une section repliée n'est pas rendu : on défile une fois la section (et la sous-partie) ouverte.
  useEffect(() => {
    const id = pendingScroll.current;
    if (!id) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
      pendingScroll.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [openSections, openSubs]);

  const goTo = (id: string) => {
    const section = sectionOf(sections, id);
    if (!section) return;
    pendingScroll.current = id;
    setOpenSections((current) => (current.includes(section) ? [...current] : [...current, section]));
    if (id !== section) setOpenSubs((current) => new Set(current).add(id));
  };

  const toggleSub = (id: string) => setOpenSubs((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const expandAll = () => {
    setOpenSections(sections.map((section) => section.id));
    setOpenSubs(new Set(sections.flatMap((section) => section.children.map((child) => child.id))));
  };
  const collapseAll = () => { setOpenSections([]); setOpenSubs(new Set()); };

  const shownSections = filterSections(sections, search);

  return (
    <PageShell>
      <PageHeader title={t("page.title")} description={t("page.description")} />
      <div className="flex gap-8 max-w-7xl mx-auto">
        {/* ── Sommaire (écrans larges) ── */}
        <aside className="hidden lg:block w-72 flex-shrink-0" aria-label={t("page.toc_label")}>
          <div className="sticky top-6">
            <div className="flex items-center gap-2 mb-4">
              <Book className="h-5 w-5 text-primary" aria-hidden="true" />
              <h2 className="font-semibold text-lg">{t("page.toc")}</h2>
            </div>
            <ScrollArea className="h-[calc(100vh-12rem)]">
              <nav className="space-y-0.5 pr-2">
                {shownSections.map((section) => (
                  <div key={section.id}>
                    <Button
                      variant="ghost"
                      onClick={() => goTo(section.id)}
                      className={cn(
                        "w-full justify-start text-left text-sm px-3 py-1.5 h-auto whitespace-normal rounded-md transition-colors flex items-center gap-1.5",
                        activeSection === section.id
                          ? "bg-primary/10 text-primary font-medium"
                          : "text-muted-foreground hover:text-foreground hover:bg-muted/50",
                      )}
                    >
                      <ChevronRight className={cn("h-3 w-3 shrink-0 transition-transform", openSections.includes(section.id) && "rotate-90")} aria-hidden="true" />
                      {section.title}
                    </Button>
                    {openSections.includes(section.id) && section.tocChildren.length > 0 && (
                      <div className="ml-5 space-y-0.5 mt-0.5">
                        {section.tocChildren.map((child) => (
                          <Button
                            variant="ghost"
                            key={child.id}
                            onClick={() => goTo(child.id)}
                            className={cn(
                              "w-full justify-start text-left text-xs px-2.5 py-1 h-auto whitespace-normal rounded transition-colors",
                              openSubs.has(child.id) ? "text-primary font-medium" : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {child.title}
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </nav>
            </ScrollArea>
            <p className="text-xs text-muted-foreground mt-4 pt-4 border-t">{t("page.footer")}</p>
          </div>
        </aside>

        {/* ── Contenu : une section par module, repliable ── */}
        <article className="flex-1 min-w-0 pb-24">
          <div className="sticky top-0 z-10 -mx-1 mb-4 flex flex-wrap items-center gap-2 bg-background/95 px-1 py-2 backdrop-blur">
            <div className="relative flex-1 min-w-[12rem]">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <Input
                aria-label={t("page.search")}
                placeholder={t("page.search_placeholder")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8 h-9 text-sm"
              />
            </div>
            <Button type="button" variant="outline" size="sm" onClick={expandAll}>
              <ChevronsUpDown className="h-4 w-4 mr-1.5" aria-hidden="true" /> {t("page.expand_all")}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={collapseAll}>
              <ChevronsDownUp className="h-4 w-4 mr-1.5" aria-hidden="true" /> {t("page.collapse_all")}
            </Button>
          </div>

          {shownSections.length === 0 && (
            <p className="text-sm text-muted-foreground py-8 text-center">{t("page.no_match", { search })}</p>
          )}

          <Accordion type="multiple" value={openSections} onValueChange={setOpenSections} className="space-y-3">
            {shownSections.map((section) => (
              <AccordionItem
                key={section.id}
                value={section.id}
                id={section.id}
                ref={(el: HTMLDivElement | null) => { if (el) sectionRefs.current.set(section.id, el); }}
                className="scroll-mt-20 rounded-xl border bg-card px-4 shadow-sm"
              >
                <AccordionTrigger className="text-left text-lg font-semibold hover:no-underline">
                  {`${section.number}. ${section.title}`}
                </AccordionTrigger>
                <AccordionContent className="space-y-4 text-sm">
                  <GuideBlocks blocks={section.blocks} label={section.title} />
                  {section.children.map((child, index) => (
                    <GuideTopicPanel
                      key={child.id}
                      id={child.id}
                      title={`${section.number}.${index + 1} ${child.title}`}
                      blocks={child.blocks}
                      open={openSubs.has(child.id)}
                      onToggle={() => toggleSub(child.id)}
                    />
                  ))}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </article>
      </div>
    </PageShell>
  );
};

export default Documentation;
