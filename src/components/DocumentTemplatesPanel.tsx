import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { useRef, useState, type FormEvent, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  useDocumentTemplates, useInstallPurchaseOrderTemplates, usePublishDocumentTemplate, useSaveDocumentTemplate, useSetDefaultDocumentTemplate,
  type DocumentLayout, type DocumentTemplateVersion, type DocumentType, type PurchaseOrderPreset,
} from "@/hooks/use-document-editions";
import { useMyAccess } from "@/hooks/use-my-access";

const defaultLayout: DocumentLayout = { title: "Facture", intro: "", footer: "", accent_color: "#17324d", font_size: 10 };
const invoiceFieldGroups = lazyValue(() => [
  { label: tr("platform:templates.field.company"), fields: [
    ["company.name", tr("platform:templates.field.name")], ["company.legal_name", tr("platform:templates.field.legal_name")], ["company.address", tr("platform:templates.field.address")],
    ["company.phone", tr("platform:templates.field.phone")], ["company.email", tr("platform:templates.field.email")], ["company.rccm", "RCCM"],
    ["company.tax_id", tr("platform:templates.field.tax_id")], ["company.tax_regime", tr("platform:templates.field.tax_regime")],
    ["company.tax_office", tr("platform:templates.field.tax_office")], ["company.bank_details", tr("platform:templates.field.bank_details")],
  ] },
  { label: tr("platform:templates.field.customer"), fields: [
    ["customer.name", tr("platform:templates.field.name")], ["customer.address", tr("platform:templates.field.address")], ["customer.phone", tr("platform:templates.field.phone")],
    ["customer.email", tr("platform:templates.field.email")], ["customer.tax_id", tr("platform:templates.field.tax_id")],
  ] },
  { label: tr("platform:templates.field.invoice"), fields: [
    ["document.number", tr("platform:templates.field.invoice_number")], ["document.invoice_date", tr("platform:templates.field.invoice_date")],
    ["document.due_date", tr("platform:templates.field.due_date")], ["document.currency", tr("platform:templates.field.currency")], ["document.subtotal", tr("platform:templates.field.total_excl_tax")],
    ["document.tax_amount", tr("platform:templates.field.total_taxes")], ["document.total", tr("platform:templates.field.total_incl_tax")], ["document.reference", tr("platform:templates.field.edition_reference")],
  ] },
]);
const purchaseOrderFieldGroups = lazyValue(() => [
  invoiceFieldGroups[0],
  { label: tr("platform:templates.field.supplier"), fields: [
    ["supplier.name", tr("platform:templates.field.name")], ["supplier.code", tr("platform:templates.field.supplier_code")], ["supplier.address", tr("platform:templates.field.address")],
    ["supplier.phone", tr("platform:templates.field.phone")], ["supplier.email", tr("platform:templates.field.email")], ["supplier.tax_id", tr("platform:templates.field.tax_id")],
    ["supplier.contact", tr("platform:templates.field.supplier_contact")],
  ] },
  { label: tr("platform:templates.field.purchase_order"), fields: [
    ["document.number", tr("platform:templates.field.order_number")], ["document.order_date", tr("platform:templates.field.order_date")],
    ["document.expected_date", tr("platform:templates.field.expected_date")], ["document.currency", tr("platform:templates.field.currency")], ["document.subtotal", tr("platform:templates.field.subtotal")],
    ["document.tax_amount", tr("platform:templates.field.taxes")], ["document.total", tr("platform:templates.field.order_total")], ["document.reference", tr("platform:templates.field.edition_reference")],
    ["document.incoterm", tr("platform:templates.field.incoterm")], ["document.payment_terms", tr("platform:templates.field.payment_terms")],
    ["document.description", tr("platform:templates.field.description")], ["document.shipping_method", tr("platform:templates.field.shipping_method")],
    ["document.delivery_address", tr("platform:templates.field.delivery_address")], ["document.buyer_name", tr("platform:templates.field.buyer")],
    ["document.buyer_phone", tr("platform:templates.field.buyer_phone")], ["document.buyer_email", tr("platform:templates.field.buyer_email")],
    ["document.invoice_email", tr("platform:templates.field.invoice_email")], ["document.notes", tr("platform:templates.field.order_notes")],
    ["document.footer", tr("platform:templates.field.order_footer")],
  ] },
]);
type TextField = "title" | "intro" | "footer";
const selectClass = "h-10 min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type PanelDialog =
  | { kind: "edit"; id?: string; name: string; layout: DocumentLayout }
  | { kind: "preview"; version: DocumentTemplateVersion }
  | { kind: "publish"; version: DocumentTemplateVersion };

export function DocumentTemplatesPanel() {
  const { t } = useTranslation("platform");
  const { data: access } = useMyAccess();
  const allowed = access?.permissions.includes("reports.templates") ?? false;
  const [docType, setDocType] = useState<DocumentType>("ar_invoice");
  const templates = useDocumentTemplates(allowed, docType);
  const save = useSaveDocumentTemplate();
  const publish = usePublishDocumentTemplate();
  const setDefault = useSetDefaultDocumentTemplate();
  const install = useInstallPurchaseOrderTemplates();
  const [dialog, setDialog] = useState<PanelDialog | null>(null);
  const [reason, setReason] = useState("");
  const [token, setToken] = useState("");
  const [targetField, setTargetField] = useState<TextField>("intro");
  const initiator = useRef<HTMLButtonElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  if (!allowed) return null;

  const isPurchaseOrder = docType === "purchase_order";
  const fieldGroups = isPurchaseOrder ? purchaseOrderFieldGroups : invoiceFieldGroups;
  const newLayout: DocumentLayout = isPurchaseOrder
    ? { ...defaultLayout, title: "Bon de commande", doc_type: "purchase_order", preset: "standard" } : defaultLayout;
  const pending = save.isPending || publish.isPending || setDefault.isPending;
  const error = dialog?.kind === "edit" ? save.error : publish.error;
  const validLayout = dialog?.kind === "edit" && Boolean(dialog.name.trim())
    && Number.isInteger(dialog.layout.font_size) && dialog.layout.font_size >= 8 && dialog.layout.font_size <= 14;

  function open(event: MouseEvent<HTMLButtonElement>, next: PanelDialog) {
    initiator.current = event.currentTarget;
    save.reset();
    publish.reset();
    setReason("");
    setToken("");
    setTargetField("intro");
    setDialog(next);
  }

  function setLayout<K extends keyof DocumentLayout>(field: K, value: DocumentLayout[K]) {
    setDialog((current) => current?.kind === "edit"
      ? { ...current, layout: { ...current.layout, [field]: value } } : current);
  }

  function insertField() {
    if (dialog?.kind !== "edit" || !token) return;
    const previous = dialog.layout[targetField];
    setLayout(targetField, `${previous}${previous && !/\s$/.test(previous) ? " " : ""}{{${token}}}`);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || pending || !reason.trim()) return;
    const onSuccess = () => setDialog(null);
    if (dialog.kind === "edit" && validLayout) {
      save.mutate({ ...(dialog.id && { id: dialog.id }), name: dialog.name.trim(), layout: dialog.layout, reason: reason.trim() }, { onSuccess });
    } else if (dialog.kind === "publish") {
      publish.mutate({ versionId: dialog.version.id, reason: reason.trim() }, { onSuccess });
    }
  }

  return (
    <section className="flex max-w-5xl flex-col gap-4" aria-label={t("templates.title")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{t("templates.title")}</h2>
        <Button ref={newButton} size="sm" onClick={(event) => open(event, { kind: "edit", name: "", layout: newLayout })}>
          {t("templates.new")}
        </Button>
      </div>
      <ToggleGroup type="single" value={docType} variant="outline" aria-label={t("templates.document_type")} className="justify-start"
        disabled={install.isPending} onValueChange={(value) => { if (value) { setDocType(value as DocumentType); install.reset(); } }}>
        <ToggleGroupItem value="ar_invoice">{t("templates.customer_invoice")}</ToggleGroupItem>
        <ToggleGroupItem value="purchase_order">{t("templates.field.purchase_order")}</ToggleGroupItem>
      </ToggleGroup>
      {isPurchaseOrder && (
        <div className="flex flex-col items-start gap-2">
          <Button size="sm" variant="outline" disabled={install.isPending} onClick={() => install.mutate()}>
            {install.isPending ? t("templates.installing") : t("templates.install")}
          </Button>
          <p className="text-xs text-muted-foreground">{t("templates.install_help")}</p>
          {install.isSuccess && <p role="status" className="text-sm text-muted-foreground">{t("templates.installed")}</p>}
          {install.error && <p role="alert" className="text-sm text-destructive">{install.error.message}</p>}
        </div>
      )}
      {templates.isPending && <p className="text-sm text-muted-foreground">{t("templates.loading")}</p>}
      {templates.isError && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">{templates.error.message}</p>
          <Button size="sm" variant="outline" disabled={templates.isFetching} onClick={() => void templates.refetch()}>{t("common:actions.retry")}</Button>
        </div>
      )}
      {templates.data?.length === 0 && <p className="text-sm text-muted-foreground">{isPurchaseOrder ? t("templates.none_purchase_order") : t("templates.none_invoice")}</p>}
      {templates.data?.map((template) => {
        const versions = [...template.versions].sort((a, b) => b.version_no - a.version_no);
        return (
          <article key={template.id} className="rounded-md border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-medium">{template.name}</h3>
              <div className="flex flex-wrap items-center gap-2">
                {template.is_default
                  ? <span className="text-xs font-medium text-primary">{t("templates.default")}</span>
                  : template.current_version_id && <Button size="sm" variant="outline" disabled={setDefault.isPending}
                    onClick={() => setDefault.mutate({ templateId: template.id })}>{t("templates.set_default")}</Button>}
                <Button size="sm" variant="outline" onClick={(event) => open(event, {
                  kind: "edit", id: template.id, name: template.name, layout: versions[0]?.layout ?? newLayout,
                })}>{t("templates.new_version")}</Button>
              </div>
            </div>
            <ul className="mt-2 divide-y">
              {versions.map((version) => (
                <li key={version.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <div>
                    <p className="font-medium">{t("templates.version", { version_no: version.version_no })}{version.id === template.current_version_id && ` · ${t("templates.in_use")}`}</p>
                    <p className="text-xs text-muted-foreground">{version.reason}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={(event) => open(event, { kind: "preview", version })}>{t("templates.preview")}</Button>
                    <Button size="sm" variant="outline" aria-disabled={Boolean(version.published_at)}
                      className="aria-disabled:opacity-50"
                      onClick={(event) => { if (!version.published_at) open(event, { kind: "publish", version }); }}>
                      {version.published_at ? t("templates.published") : t("templates.publish")}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </article>
        );
      })}
      {setDefault.error && <p role="alert" className="text-sm text-destructive">{setDefault.error.message}</p>}
      {setDefault.isSuccess && <p role="status" className="text-sm text-muted-foreground">{isPurchaseOrder ? t("templates.default_applied_purchase_order") : t("templates.default_applied_invoice")}</p>}
      <Dialog open={dialog !== null} onOpenChange={(opened) => { if (!opened && !pending) setDialog(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" onCloseAutoFocus={(event) => {
          event.preventDefault();
          (initiator.current?.isConnected ? initiator.current : newButton.current)?.focus();
        }}>
          {dialog?.kind === "preview" ? (
            <>
              <DialogHeader>
                <DialogTitle>{t("templates.saved_preview")}</DialogTitle>
                <DialogDescription>{t("templates.preview_description", { version_no: dialog.version.version_no })}</DialogDescription>
              </DialogHeader>
              <iframe title={t("templates.preview_of_version", { version_no: dialog.version.version_no })} sandbox="" referrerPolicy="no-referrer" srcDoc={dialog.version.content_html}
                className="h-[60vh] w-full rounded-md border bg-white" />
            </>
          ) : dialog && (
            <>
              <DialogHeader>
                <DialogTitle>{dialog.kind === "publish" ? t("templates.publish_version_no", { version_no: dialog.version.version_no })
                  : dialog.id ? t("templates.new_version") : t("templates.new")}</DialogTitle>
                <DialogDescription>{dialog.kind === "publish"
                  ? t("templates.publish_help")
                  : isPurchaseOrder ? t("templates.edit_help_purchase_order")
                    : t("templates.edit_help_invoice")}</DialogDescription>
              </DialogHeader>
              <form onSubmit={submit} className="flex flex-col gap-4">
                {dialog.kind === "edit" && (
                  <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-2">
                    {isPurchaseOrder && (
                      <div className="flex flex-col gap-1.5 sm:col-span-2">
                        <Label>{t("templates.purchase_order_layout")}</Label>
                        <ToggleGroup type="single" variant="outline" value={dialog.layout.preset ?? "standard"} aria-label={t("templates.purchase_order_layout")}
                          className="justify-start" disabled={pending} onValueChange={(value) => { if (value) setLayout("preset", value as PurchaseOrderPreset); }}>
                          <ToggleGroupItem value="standard">{t("templates.layout_portrait")}</ToggleGroupItem>
                          <ToggleGroupItem value="reference-PO0004821">{t("templates.layout_landscape")}</ToggleGroupItem>
                        </ToggleGroup>
                      </div>
                    )}
                    <Label className="grid gap-1.5">{t("templates.name")}
                      <Input required value={dialog.name} onChange={(event) => setDialog({ ...dialog, name: event.target.value })} />
                    </Label>
                    <Label className="grid gap-1.5">{t("templates.document_title")}
                      <Input value={dialog.layout.title} onChange={(event) => setLayout("title", event.target.value)} />
                    </Label>
                    <Label className="grid gap-1.5">{t("templates.intro")}
                      <Textarea value={dialog.layout.intro} onChange={(event) => setLayout("intro", event.target.value)} />
                    </Label>
                    <Label className="grid gap-1.5">{t("templates.footer")}
                      <Textarea value={dialog.layout.footer} onChange={(event) => setLayout("footer", event.target.value)} />
                    </Label>
                    <Label className="grid gap-1.5">{t("templates.accent_color")}
                      <Input type="color" value={dialog.layout.accent_color} onChange={(event) => setLayout("accent_color", event.target.value)} />
                    </Label>
                    <Label className="grid gap-1.5">{t("templates.font_size")}
                      <Input type="number" min={8} max={14} step={1} required value={dialog.layout.font_size || ""}
                        onChange={(event) => setLayout("font_size", Number(event.target.value))} />
                    </Label>
                    <div className="grid items-end gap-2 sm:col-span-2 sm:grid-cols-[1fr_1fr_auto]">
                      <Label className="grid gap-1.5">{isPurchaseOrder ? t("templates.purchase_order_field") : t("templates.invoice_field")}
                        <select value={token} onChange={(event) => setToken(event.target.value)} className={selectClass}>
                          <option value="">{t("templates.choose_field")}</option>
                          {fieldGroups.map((group) => (
                            <optgroup key={group.label} label={group.label}>
                              {group.fields.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                            </optgroup>
                          ))}
                        </select>
                      </Label>
                      <Label className="grid gap-1.5">{t("templates.insert_into")}
                        <select value={targetField} onChange={(event) => setTargetField(event.target.value as TextField)} className={selectClass}>
                          <option value="title">{t("templates.document_title")}</option>
                          <option value="intro">{t("templates.intro")}</option>
                          <option value="footer">{t("templates.footer")}</option>
                        </select>
                      </Label>
                      <Button type="button" variant="outline" disabled={!token} onClick={insertField}>{t("templates.insert")}</Button>
                    </div>
                  </fieldset>
                )}
                <Label className="grid gap-1.5">{t("templates.reason")}
                  <Textarea required value={reason} disabled={pending} onChange={(event) => setReason(event.target.value)} />
                </Label>
                {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
                <DialogFooter>
                  <Button type="button" variant="outline" disabled={pending} onClick={() => setDialog(null)}>{t("common:actions.cancel")}</Button>
                  <Button type="submit" disabled={pending || !reason.trim() || (dialog.kind === "edit" && !validLayout)}>
                    {dialog.kind === "publish" ? t("templates.publish_version") : t("templates.save_version")}
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
