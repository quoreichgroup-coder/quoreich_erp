import type { ReactNode } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";

/** Barre d'une liste : recherche à gauche, boutons ou filtres à droite. */
export function ListSearch({ value, onChange, label, children }: { value: string; onChange: (value: string) => void; label: string; children?: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 p-3">
    <div className="relative min-w-0 flex-1 basis-60">
      <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input type="search" aria-label={label} placeholder={label} className="h-11 pl-9 text-base md:h-9 md:text-sm" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
    {children}
  </div>;
}
