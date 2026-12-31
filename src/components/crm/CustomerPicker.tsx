import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { CrmCustomer } from "@/hooks/use-crm-data";

const SHOWN = 50;
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Un client de la société, cherché par son nom : la liste reste rapide avec des milliers de clients. */
export function CustomerPicker({ customers, value, onChange, id, emptyLabel, disabled }: {
  customers: CrmCustomer[];
  value: string | null;
  onChange: (id: string | null) => void;
  id: string;
  /** Si fourni, propose « aucun client » avec ce libellé. */
  emptyLabel?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation("crm");
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const found = useMemo(() => { const s = plain(search.trim()); return customers.filter((c) => plain(c.name).includes(s)); }, [customers, search]);
  const pick = (next: string | null) => { onChange(next); setOpen(false); setSearch(""); };
  const chosen = customers.find((c) => c.id === value);
  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} disabled={disabled} className="h-8 w-full justify-between px-3 text-xs font-normal max-md:text-base">
          <span className={`truncate ${chosen ? "" : "text-muted-foreground"}`}>{chosen?.name ?? (value ? "…" : emptyLabel ?? t("detail.select_customer"))}</span>
          <ChevronsUpDown aria-hidden className="ml-2 h-3 w-3 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(20rem,calc(100vw-2rem))] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput value={search} onValueChange={setSearch} placeholder={t("customer.search")} aria-label={t("customer.search")} className="h-9 text-xs" />
          <CommandList>
            {emptyLabel && !search && <CommandItem value="none" onSelect={() => pick(null)} className="text-xs">{emptyLabel}</CommandItem>}
            {found.slice(0, SHOWN).map((c) => <CommandItem key={c.id} value={c.id} onSelect={() => pick(c.id)} className="text-xs">{c.name}</CommandItem>)}
          </CommandList>
        </Command>
        <p role="status" className="px-3 py-2 text-[11px] text-muted-foreground empty:hidden">
          {found.length === 0 ? t("customer.none_found") : found.length > SHOWN ? t("customer.refine", { shown: SHOWN, n: found.length }) : ""}
        </p>
      </PopoverContent>
    </Popover>
  );
}
