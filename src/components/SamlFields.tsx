import { useId, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatDate } from "@/lib/locale-format";
import { serviceMetadata, type SamlDraft, type SsoSettings } from "@/lib/sso";

/** Réglages propres à SAML (V800) : ce qu'il faut donner au fournisseur, ce qu'il donne, et l'identifiant des personnes. */
export function SamlFields({ draft, onChange, saved, entity, acs, frozen, isAdmin }: {
  draft: SamlDraft; onChange: (d: SamlDraft) => void; saved?: SsoSettings | null; entity: string; acs: string; frozen: boolean; isAdmin: boolean;
}) {
  const { t } = useTranslation("security");
  const id = useId();
  const read = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) onChange({ ...draft, metadata: await file.text() });
  };
  const download = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([serviceMetadata(entity, acs)], { type: "application/samlmetadata+xml" }));
    link.download = "qerp-saml.xml";
    link.click();
    URL.revokeObjectURL(link.href);
  };
  return <>
    <section aria-labelledby={`${id}-give`} className="grid gap-3 rounded-md border border-border bg-muted p-3 text-sm">
      <p id={`${id}-give`}>{t("sso.saml.give")}</p>
      <dl className="grid gap-2"><div><dt className="text-xs">{t("sso.saml.entity")}</dt><dd className="select-all break-all font-mono text-xs">{entity}</dd></div>
        <div><dt className="text-xs">{t("sso.saml.acs")}</dt><dd className="select-all break-all font-mono text-xs">{acs}</dd></div></dl>
      <Button type="button" variant="outline" size="sm" className="h-auto min-h-9 justify-self-start whitespace-normal py-2" onClick={download}>{t("sso.saml.download")}</Button>
    </section>
    {saved && <p className="break-words text-sm">{t("sso.saml.current", { issuer: saved.issuer, date: saved.certificates_until ? formatDate(saved.certificates_until) : "—" })}</p>}
    {!isAdmin && <p role="note" className="text-sm text-muted-foreground">{t("sso.saml.admin_only")}</p>}
    <div className="grid gap-1"><Label htmlFor={`${id}-metadata`}>{t(saved ? "sso.saml.metadata_replace" : "sso.saml.metadata")}</Label>
      <Textarea id={`${id}-metadata`} rows={5} spellCheck={false} autoComplete="off" disabled={!isAdmin} aria-describedby={`${id}-metadata-help`} className="break-all font-mono text-xs" value={draft.metadata}
        onChange={e => onChange({ ...draft, metadata: e.target.value })} required={!saved} />
      <p id={`${id}-metadata-help`} className="text-xs leading-relaxed text-muted-foreground">{t(saved ? "sso.saml.metadata_keep" : "sso.saml.metadata_help")}</p></div>
    <div className="grid gap-1"><Label htmlFor={`${id}-file`}>{t("sso.saml.file")}</Label><Input id={`${id}-file`} type="file" accept=".xml,text/xml,application/xml,application/samlmetadata+xml" disabled={!isAdmin} onChange={e => void read(e)} /></div>
    <div className="grid gap-1"><Label htmlFor={`${id}-identifier`}>{t("sso.saml.identifier")}</Label>
      <Select value={draft.identifier} disabled={frozen || !isAdmin} onValueChange={v => onChange({ ...draft, identifier: v as SamlDraft["identifier"] })}><SelectTrigger id={`${id}-identifier`} aria-describedby={`${id}-identifier-help`}><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="nameid">{t("sso.saml.identifier_nameid")}</SelectItem><SelectItem value="microsoft">{t("sso.saml.identifier_microsoft")}</SelectItem><SelectItem value="other">{t("sso.saml.identifier_other")}</SelectItem></SelectContent></Select>
      <p id={`${id}-identifier-help`} className="text-xs leading-relaxed text-muted-foreground">{t(frozen ? "sso.frozen" : "sso.saml.identifier_help")}</p></div>
    {draft.identifier === "other" && <div className="grid gap-1"><Label htmlFor={`${id}-attribute`}>{t("sso.saml.attribute")}</Label>
      <Input id={`${id}-attribute`} spellCheck={false} autoComplete="off" disabled={frozen || !isAdmin} value={draft.attribute} onChange={e => onChange({ ...draft, attribute: e.target.value })} required /></div>}
  </>;
}
