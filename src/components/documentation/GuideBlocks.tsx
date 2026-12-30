import { useId } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { GuideBlock } from "./content";

const CELL = "p-3 text-left align-top";

function Screens({ rows }: { rows: Extract<GuideBlock, { type: "screens" }>["rows"] }) {
  const { t } = useTranslation("guide");
  return (
    <>
      {/* Téléphone : une carte par écran, la troisième colonne du tableau y serait coupée. */}
      <ul className="space-y-2 sm:hidden" aria-label={t("page.screens")}>
        {rows.map((row) => (
          <li key={row.path} className="rounded-lg border p-3">
            <p className="font-medium">{row.name}</p>
            <code className="mt-1 inline-block break-all rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{row.path}</code>
            <p className="mt-1 text-muted-foreground">{row.desc}</p>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-hidden rounded-lg border sm:block">
        <Table aria-label={t("page.screens")} className="w-full text-sm">
          <thead>
            <tr className="bg-muted/50">
              {[t("page.screen"), t("page.address"), t("page.content")].map((title) => (
                <th key={title} scope="col" className={cn(CELL, "font-medium")}>{title}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((row) => (
              <tr key={row.path}>
                <td className={cn(CELL, "font-medium")}>{row.name}</td>
                <td className={CELL}><code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{row.path}</code></td>
                <td className={cn(CELL, "text-muted-foreground")}>{row.desc}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </>
  );
}

function Block({ block, label }: { block: GuideBlock; label: string }) {
  switch (block.type) {
    case "p":
      return <p className="leading-relaxed text-muted-foreground">{block.text}</p>;
    case "list":
      return (
        <ul className="ml-5 list-disc space-y-1 text-muted-foreground">
          {block.items.map((item) => <li key={item}>{item}</li>)}
        </ul>
      );
    case "steps":
      return (
        <ol className="ml-5 list-decimal space-y-1 text-muted-foreground">
          {block.items.map((item) => <li key={item}>{item}</li>)}
        </ol>
      );
    case "table":
      return (
        <div className="overflow-hidden rounded-lg border">
          <Table aria-label={label} className="w-full text-sm">
            <thead>
              <tr className="bg-muted/50">
                {block.head.map((title) => <th key={title} scope="col" className={cn(CELL, "font-medium")}>{title}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y">
              {block.rows.map(([first, ...others]) => (
                <tr key={first}>
                  <td className={cn(CELL, "font-medium")}>{first}</td>
                  {others.map((cell) => <td key={cell} className={cn(CELL, "text-muted-foreground")}>{cell}</td>)}
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      );
    case "screens":
      return <Screens rows={block.rows} />;
    case "faq":
      return (
        <dl className="space-y-3">
          {block.items.map(({ q, a }) => (
            <div key={q} className="rounded-lg border p-4">
              <dt className="mb-1 text-sm font-medium">{q}</dt>
              <dd className="text-sm text-muted-foreground">{a}</dd>
            </div>
          ))}
        </dl>
      );
  }
}

export const GuideBlocks = ({ blocks, label }: { blocks: GuideBlock[]; label: string }) => (
  <>{blocks.map((block, index) => <Block key={index} block={block} label={label} />)}</>
);

/** Sous-partie repliable : l'état ouvert est tenu par la page (sommaire, « Tout déplier »). */
export function GuideTopicPanel({ id, title, blocks, open, onToggle }: {
  id: string; title: string; blocks: GuideBlock[]; open: boolean; onToggle: () => void;
}) {
  const panelId = `${useId()}-panel`;
  return (
    <div id={id} className="scroll-mt-20 rounded-lg border bg-card">
      <h3 className="text-base font-semibold">
        <Button
          type="button"
          variant="ghost"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className="flex h-auto w-full items-center justify-between gap-3 whitespace-normal rounded-lg px-4 py-3 text-left text-base font-semibold"
        >
          <span>{title}</span>
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />
        </Button>
      </h3>
      {open && <div id={panelId} className="space-y-3 border-t px-4 py-3"><GuideBlocks blocks={blocks} label={title} /></div>}
    </div>
  );
}
