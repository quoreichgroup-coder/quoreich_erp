import { useState } from "react";
import { Copy, Download } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

/** Codes de secours, montrés une seule fois : on ne quitte l'écran qu'après avoir dit les avoir gardés. */
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const { t } = useTranslation("security");
  const [kept, setKept] = useState(false);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try { await navigator.clipboard.writeText(codes.join("\n")); setCopied(true); } catch { setCopied(false); }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([`${t("codes.file_title")}\n\n${codes.join("\n")}\n`], { type: "text/plain;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: t("codes.file_name") });
    a.click();
    URL.revokeObjectURL(url);
  };

  return <section aria-labelledby="mfa-codes-title" className="grid gap-4">
    <div><h2 id="mfa-codes-title" className="text-lg font-semibold">{t("codes.title")}</h2>
      <p className="text-sm leading-relaxed text-muted-foreground">{t("codes.description")}</p></div>
    <ul data-testid="mfa-recovery-codes" className="grid gap-2 rounded-md border bg-muted p-4 font-mono text-sm sm:grid-cols-2">{codes.map(c => <li key={c} className="whitespace-nowrap">{c}</li>)}</ul>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" className="min-h-11" onClick={() => void copy()}><Copy aria-hidden="true" className="mr-2 size-4" />{t("codes.copy")}</Button>
      <Button type="button" variant="outline" className="min-h-11" onClick={download}><Download aria-hidden="true" className="mr-2 size-4" />{t("codes.download")}</Button>
      <span role="status" className="self-center text-xs text-muted-foreground">{copied ? t("codes.copied") : ""}</span>
    </div>
    <div className="flex min-h-11 items-center gap-3"><Checkbox id="mfa-codes-kept" checked={kept} onCheckedChange={v => setKept(v === true)} /><Label htmlFor="mfa-codes-kept" className="leading-relaxed">{t("codes.kept")}</Label></div>
    <Button type="button" disabled={!kept} className="min-h-12" onClick={onDone}>{t("codes.continue")}</Button>
  </section>;
}
