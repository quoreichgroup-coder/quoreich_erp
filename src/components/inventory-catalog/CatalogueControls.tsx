import type { ComponentProps, FormEvent, ReactNode, RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CatalogueReference } from "@/hooks/use-inventory-catalog";

export const selectClass = "h-11 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-9 md:text-sm";

export type Choice = { value: string; label: string };
export const choices = (rows: CatalogueReference[], current?: string): Choice[] =>
  rows.filter((row) => row.active || row.id === current).map((row) => ({ value: row.id, label: `${row.code} · ${row.name}` }));

export function CatalogueField({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-1.5">
    <Label htmlFor={id}>{label}</Label>
    {children}
  </div>;
}

export function CatalogueInput({ label, id, ...props }: ComponentProps<typeof Input> & { id: string; label: string }) {
  return <CatalogueField id={id} label={label}><Input id={id} {...props} /></CatalogueField>;
}

export function CatalogueSelect({ id, label, value, options, blank, onChange, required }: {
  id: string; label: string; value: string; options: Choice[]; blank?: string; onChange: (value: string) => void; required?: boolean;
}) {
  return <CatalogueField id={id} label={label}>
    <select id={id} required={required} value={value} onChange={(event) => onChange(event.target.value)} className={selectClass}>
      {blank !== undefined && <option value="">{blank}</option>}
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </CatalogueField>;
}

export function CatalogueReadState({ pending, error, onRetry }: { pending?: boolean; error?: unknown; onRetry: () => void }) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryCatalogue" });
  if (error) return <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-2 break-words">
    {errorMessage(error)} <Button size="sm" variant="outline" onClick={onRetry}>{t("retry")}</Button>
  </AlertDescription></Alert>;
  if (pending) return <p role="status" className="p-3 text-sm text-muted-foreground">{t("loading")}</p>;
  return null;
}

export function errorMessage(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

export function CatalogueFacts({ facts }: { facts: [string, ReactNode][] }) {
  return <dl className="grid min-w-0 gap-x-6 gap-y-3 sm:grid-cols-2">
    {facts.map(([label, value]) => <div key={label} className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">{value ?? "—"}</dd>
    </div>)}
  </dl>;
}

export function CatalogueFormDialog({ title, description, pending, blocked, error, submitLabel, trigger, onClose, onSubmit, children }: {
  title: string; description: string; pending?: boolean; blocked?: boolean; error?: unknown; submitLabel?: string;
  trigger: RefObject<HTMLElement | null>; onClose: () => void; onSubmit: () => void; children: ReactNode;
}) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryCatalogue" });
  const close = () => { if (!pending) onClose(); };
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pending && !blocked) onSubmit();
  }
  return <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
    <DialogContent returnFocusRef={trigger} className="max-w-2xl">
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
      <form className="flex min-w-0 flex-col gap-4" onSubmit={submit}>
        <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2 [&_input]:min-h-11 [&_input]:md:min-h-0 [&_select]:min-h-11 [&_select]:md:min-h-0 [&_select]:text-base [&_select]:md:text-sm" disabled={pending}>{children}</fieldset>
        {error ? <Alert variant="destructive"><AlertDescription className="break-words">{errorMessage(error)}</AlertDescription></Alert> : null}
        <DialogFooter>
          <Button variant="outline" type="button" disabled={pending} onClick={close}>{t("cancel")}</Button>
          <Button type="submit" disabled={pending || blocked}>{pending ? t("saving") : (submitLabel ?? t("save"))}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

export function changedFields<T extends Record<string, string | boolean>>(current: T, initial: T): (keyof T & string)[] {
  return Object.keys(current).filter((key) => current[key] !== initial[key]);
}
