import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useCompleteCompanySetup, useSaveCompanySetupStep, useSavedCompanyLogo, type CompanySetup, type CompanySetupStep } from "@/hooks/use-company-setup";
import { useLanguageContext } from "@/hooks/use-language";
import { isSupportedLanguage } from "@/i18n";
import { isSupportedLocale, validTimeZone } from "@/lib/locale-format";
import { CompanyLogoField } from "@/components/CompanyLogoField";

const TIME_ZONE_KIND = "timeZone" as const;

type SetupDraft = {
  name: string; legal_name: string; address: string; phone: string; email: string; rccm: string;
  tax_id: string; bank_details: string; currency: string; language: string; locale: string;
  timezone: string; languages: string[]; confirmed: boolean;
};

function draftFrom(setup?: CompanySetup): SetupDraft {
  return {
    name: setup?.company.name ?? "", legal_name: setup?.company.legal_name ?? "",
    address: setup?.company.address ?? "", phone: setup?.company.phone ?? "", email: setup?.company.email ?? "",
    rccm: setup?.company.rccm ?? "", tax_id: setup?.company.tax_id ?? "", bank_details: setup?.company.bank_details ?? "",
    currency: setup?.company.currency ?? "", language: setup?.regional.language ?? "",
    locale: setup?.regional.locale ?? "", timezone: setup?.regional.timezone ?? "",
    languages: setup?.regional.languages ?? [], confirmed: Boolean(setup?.is_admin),
  };
}

/** Browser reference data avoids querying business modules before the company is active. */
function referenceValues(key: "currency" | "timeZone"): string[] {
  try {
    const international = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
    return international.supportedValuesOf?.(key) ?? [];
  } catch { return []; }
}

type Props = {
  setup?: CompanySetup;
  onCreate?: (name: string) => Promise<void>;
  onComplete?: () => void;
  onBack?: () => void;
  creating?: boolean;
};

export function CompanySetupWizard({ setup, onCreate, onComplete, onBack, creating = false }: Props) {
  const { t } = useTranslation("setup");
  const save = useSaveCompanySetupStep();
  const complete = useCompleteCompanySetup();
  const languageContext = useLanguageContext();
  const [step, setStep] = useState<CompanySetupStep>(setup?.step ?? 1);
  const [savedSetup, setSavedSetup] = useState(setup);
  const [editingSummary, setEditingSummary] = useState(false);
  const [busy, setBusy] = useState(false);
  // Logo (V331) choisi dans cette session : envoyé avec l'étape 2 seulement s'il a changé ; sinon le logo
  // déjà enregistré est conservé (save_company_setup_step part de la ligne tenants complète).
  const [logo, setLogo] = useState<string | null>(null);
  const [logoChanged, setLogoChanged] = useState(false);
  // Le logo déjà enregistré s'affiche quand on revient à l'étape 2 ; il ne remplace jamais un choix en cours.
  const savedLogo = useSavedCompanyLogo(setup?.tenant_id);
  useEffect(() => { if (!logoChanged) setLogo(savedLogo); }, [savedLogo, logoChanged]);
  const [created, setCreated] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const tenant = useRef(setup?.tenant_id);
  const initializedLanguages = useRef<string | undefined>(undefined);
  const heading = useRef<HTMLParagraphElement>(null);
  const form = useForm<SetupDraft>({ defaultValues: draftFrom(setup) });
  const timezoneList = useId();
  const languagesId = useId();
  const pending = busy || creating || save.isPending || complete.isPending || (created && !setup);

  useEffect(() => {
    if (!setup) return;
    setSavedSetup(setup);
    // A server refresh must never replace an administrator's unsaved input.
    if (tenant.current !== setup.tenant_id) {
      tenant.current = setup.tenant_id;
      form.reset(draftFrom(setup));
      setStep(setup.step);
      setEditingSummary(false);
      setError("");
    }
  }, [setup, form]);

  useEffect(() => { heading.current?.focus(); }, [step, setup?.tenant_id, setup?.is_admin]);

  // Company administrators can expand the company's list from the global active catalogue.
  // allowed_languages is the user's effective list and would prevent that expansion.
  const languageChoices = useMemo(() => (languageContext.data?.languages ?? []).filter(l => isSupportedLanguage(l.code)), [languageContext.data]);
  const allowedLanguages = languageChoices.map(l => l.code);
  const localeChoices = (languageContext.data?.locales ?? []).filter(l => isSupportedLocale(l.code));
  const currencyChoices = [...new Set([...(setup?.company.currency ? [setup.company.currency] : []), ...referenceValues("currency")])].sort();
  const regionalUnavailable = !languageContext.data || languageContext.isError;

  useEffect(() => {
    // In the existing language settings, an empty stored list means all active languages.
    // Initialize that effective value once; clearing checkboxes intentionally remains a draft.
    if (!setup || languageChoices.length === 0 || initializedLanguages.current === setup.tenant_id) return;
    initializedLanguages.current = setup.tenant_id;
    if (setup.regional.languages.length === 0 && !form.getFieldState("languages").isDirty) {
      form.setValue("languages", languageChoices.map(language => language.code));
    }
  }, [setup, languageChoices, form]);

  function edit(nextStep: CompanySetupStep) {
    form.clearErrors(); setError(""); setEditingSummary(true); setStep(nextStep);
  }

  function validate(values: SetupDraft): boolean {
    let valid = true;
    const invalid = (field: keyof SetupDraft, key: string) => {
      form.setError(field, { type: "validate", message: t(key) }, { shouldFocus: valid });
      valid = false;
    };
    if (step === 1) {
      if (!values.name.trim()) invalid("name", "validation.name");
      if (!values.confirmed) invalid("confirmed", "validation.confirmation");
    }
    if (step === 2) {
      if (!values.legal_name.trim()) invalid("legal_name", "validation.legal_name");
      if (!values.address.trim()) invalid("address", "validation.address");
      if (values.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) invalid("email", "validation.email");
    }
    if (step === 3) {
      if (!currencyChoices.includes(values.currency)) invalid("currency", "validation.currency");
      if (!allowedLanguages.includes(values.language as "fr" | "en")) invalid("language", "validation.language");
      if (!localeChoices.some(l => l.code === values.locale)) invalid("locale", "validation.locale");
      if (!validTimeZone(values.timezone.trim())) invalid("timezone", "validation.timezone");
      if (!values.languages.includes(values.language) || values.languages.some(l => !allowedLanguages.includes(l as "fr" | "en"))) invalid("languages", "validation.languages");
    }
    return valid;
  }

  async function submit(values: SetupDraft) {
    if (lock.current || pending || !validate(values)) return;
    if (step === 3 && regionalUnavailable) { setError(t("errors.references")); return; }
    lock.current = true; setBusy(true); setError("");
    try {
      if (step === 1 && !setup) {
        if (!onCreate) throw new Error("Company creation is unavailable");
        await onCreate(values.name.trim());
        setCreated(true);
        return;
      }
      let payload: Record<string, unknown>;
      if (step === 1) payload = { name: values.name.trim() };
      else if (step === 2) payload = {
        ...Object.fromEntries(
          ["legal_name", "address", "phone", "email", "rccm", "tax_id", "bank_details"].map(key => [key, String(values[key as keyof SetupDraft]).trim()]),
        ),
        ...(logoChanged ? { logo: logo ?? "" } : {}),
      };
      else payload = {
        currency: values.currency, language: values.language, locale: values.locale,
        timezone: values.timezone.trim(), languages: values.languages,
      };
      const saved = await save.mutateAsync({ step, values: payload });
      if (step === 2) setLogoChanged(false);
      const savedValues = draftFrom(saved);
      if (step === 3 && savedValues.languages.length === 0) savedValues.languages = languageChoices.map(language => language.code);
      const committedFields: (keyof SetupDraft)[] = step === 1 ? ["name"] : step === 2
        ? ["legal_name", "address", "phone", "email", "rccm", "tax_id", "bank_details"]
        : ["currency", "language", "locale", "timezone", "languages"];
      // An explicit save adopts the server's normalization for this step only.
      // Drafts in other steps are kept until those steps are saved in turn.
      for (const name of committedFields) form.resetField(name, { defaultValue: savedValues[name] });
      setSavedSetup(saved);
      setStep(editingSummary ? 4 : Math.min(step + 1, 4) as CompanySetupStep);
      setEditingSummary(false);
    } catch {
      setError(t("errors.save"));
    } finally { lock.current = false; setBusy(false); }
  }

  async function finish() {
    if (lock.current || pending) return;
    lock.current = true; setBusy(true); setError("");
    try {
      const saved = await complete.mutateAsync();
      setSavedSetup(saved);
      onComplete?.();
    } catch { setError(t("errors.complete")); }
    finally { lock.current = false; setBusy(false); }
  }

  function field(name: "name" | "legal_name" | "address" | "phone" | "email" | "rccm" | "tax_id" | "bank_details" | "timezone", options?: { multiline?: boolean; required?: boolean }) {
    return <FormField key={name} control={form.control} name={name} render={({ field: input }) => (
      <FormItem className="flex flex-col gap-2" data-invalid={Boolean(form.formState.errors[name])}>
        <FormLabel>{t(`fields.${name}`)}{options?.required ? " *" : ""}</FormLabel>
        <FormControl>{options?.multiline
          ? <Textarea {...input} disabled={pending} />
          : <Input {...input} type={name === "email" ? "email" : name === "phone" ? "tel" : "text"} list={name === "timezone" ? timezoneList : undefined} disabled={pending} />}</FormControl>
        <FormMessage />
      </FormItem>
    )} />;
  }

  function select(name: "currency" | "language" | "locale", options: { code: string; label: string }[]) {
    return <FormField key={name} control={form.control} name={name} render={({ field: input }) => (
      <FormItem className="flex flex-col gap-2" data-invalid={Boolean(form.formState.errors[name])}>
        <FormLabel>{t(`fields.${name}`)} *</FormLabel>
        <Select value={input.value} onValueChange={input.onChange} disabled={pending || regionalUnavailable}>
          <FormControl><SelectTrigger><SelectValue placeholder={t("actions.choose")} /></SelectTrigger></FormControl>
          <SelectContent><SelectGroup>{options.map(option => <SelectItem key={option.code} value={option.code}>{option.label}</SelectItem>)}</SelectGroup></SelectContent>
        </Select>
        <FormMessage />
      </FormItem>
    )} />;
  }

  if (setup && !setup.is_admin) return <Card>
    <CardHeader><CardTitle ref={heading} tabIndex={-1}>{t("waiting.title")}</CardTitle><CardDescription>{setup.company.name}</CardDescription></CardHeader>
    <CardContent><Alert role="status"><AlertDescription>{t("waiting.description")}</AlertDescription></Alert></CardContent>
  </Card>;

  const summary = savedSetup ?? setup;
  return <div className="flex flex-col gap-6">
    <p className="text-sm text-muted-foreground" role="status">{t("progress", { step, total: 4 })}</p>
    <ol aria-label={t("steps_label")} className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
      {([1, 2, 3, 4] as const).map(number => <li key={number} aria-current={step === number ? "step" : undefined} className="flex items-start gap-2">
        <span className="text-muted-foreground">{number}.</span><span>{t(`steps.${number}.label`)}</span>
      </li>)}
    </ol>
    <Form {...form}>
      <form noValidate onSubmit={form.handleSubmit(submit)}>
        <Card aria-busy={pending}>
          <CardHeader>
            <CardTitle ref={heading} tabIndex={-1}>{t(`steps.${step}.title`)}</CardTitle>
            <CardDescription>{t(`steps.${step}.description`)}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
            {step === 1 && <>
              {field("name", { required: true })}
              <FormField control={form.control} name="confirmed" render={({ field: input }) => <FormItem className="flex flex-col gap-2">
                <div className="flex items-start gap-3"><FormControl><Checkbox ref={input.ref} checked={input.value} onCheckedChange={value => input.onChange(value === true)} onBlur={input.onBlur} disabled={pending} /></FormControl><FormLabel>{t("admin_confirmation")}</FormLabel></div>
                <FormMessage />
              </FormItem>} />
            </>}
            {step === 2 && <>
              <p className="text-sm text-muted-foreground">{t("company_name", { name: setup?.company.name })}</p>
              <div className="grid gap-4 sm:grid-cols-2">{field("legal_name", { required: true })}{field("address", { required: true })}{field("phone")}{field("email")}{field("rccm")}{field("tax_id")}</div>
              {field("bank_details", { multiline: true })}
              <CompanyLogoField value={logo} disabled={pending} onChange={(v) => { setLogo(v); setLogoChanged(true); }} />
              <p className="text-sm text-muted-foreground">{t("optional_details")}</p>
            </>}
            {step === 3 && <>
              {regionalUnavailable && <Alert variant="destructive"><AlertTitle>{t("errors.references")}</AlertTitle><AlertDescription><Button type="button" variant="outline" onClick={() => void languageContext.refetch()} disabled={languageContext.isFetching}>{t("actions.retry")}</Button></AlertDescription></Alert>}
              <div className="grid gap-4 sm:grid-cols-2">
                {select("currency", currencyChoices.map(code => ({ code, label: code })))}
                {select("language", languageChoices)}
                {select("locale", localeChoices)}
                {field("timezone", { required: true })}
              </div>
              <datalist id={timezoneList}>{referenceValues(TIME_ZONE_KIND).map(zone => <option key={zone} value={zone} />)}</datalist>
              <p className="text-sm text-muted-foreground">{t("regional_help")}</p>
              <FormField control={form.control} name="languages" render={({ field: input }) => <FormItem className="flex flex-col gap-2">
                <fieldset disabled={pending || regionalUnavailable} className="flex flex-col gap-3">
                  <legend className="mb-3 text-sm font-medium">{t("fields.languages")}</legend>
                  <div className="flex flex-wrap gap-4">{languageChoices.map(language => <div key={language.code} className="flex min-h-11 items-center gap-2">
                    <Checkbox id={`${languagesId}-${language.code}`} checked={input.value.includes(language.code)} onCheckedChange={checked => input.onChange(checked === true ? [...input.value, language.code] : input.value.filter(code => code !== language.code))} />
                    <Label htmlFor={`${languagesId}-${language.code}`} lang={language.code}>{language.label}</Label>
                  </div>)}</div>
                </fieldset><FormMessage />
              </FormItem>} />
            </>}
            {step === 4 && summary && <>
              <dl className="grid gap-4 sm:grid-cols-2">
                {(["name", "legal_name", "address", "phone", "email", "rccm", "tax_id", "bank_details", "currency"] as const).map(key => <div key={key} className="min-w-0"><dt className="text-sm text-muted-foreground">{t(`fields.${key}`)}</dt><dd className="whitespace-pre-wrap break-words">{summary.company[key] || t("not_provided")}</dd></div>)}
                {(["language", "locale", "timezone"] as const).map(key => <div key={key}><dt className="text-sm text-muted-foreground">{t(`fields.${key}`)}</dt><dd>{summary.regional[key] || t("not_provided")}</dd></div>)}
                <div><dt className="text-sm text-muted-foreground">{t("fields.languages")}</dt><dd>{summary.regional.languages.join(", ")}</dd></div>
              </dl>
              <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={() => edit(1)} disabled={pending}>{t("actions.edit_company")}</Button><Button type="button" variant="outline" onClick={() => edit(2)} disabled={pending}>{t("actions.edit_identity")}</Button><Button type="button" variant="outline" onClick={() => edit(3)} disabled={pending}>{t("actions.edit_regional")}</Button></div>
              <Alert role="note"><AlertDescription>{t("minimal_core")}</AlertDescription></Alert>
            </>}
          </CardContent>
          <CardFooter className="flex flex-col-reverse items-stretch gap-3 sm:flex-row sm:justify-between">
            {step < 4 && <>
              {(editingSummary || step > 1 || onBack) && <Button type="button" variant="outline" disabled={pending} onClick={() => {
                form.clearErrors(); setError("");
                if (editingSummary) { setStep(4); setEditingSummary(false); }
                else if (step > 1) setStep((step - 1) as CompanySetupStep);
                else onBack?.();
              }}>{t(editingSummary ? "actions.back_summary" : "actions.back")}</Button>}
              <Button type="submit" disabled={pending || (step === 3 && regionalUnavailable)}>
                {pending && <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden="true" />}
                {t(step === 1 && !setup ? "actions.create" : "actions.save")}
              </Button>
            </>}
            {step === 4 && <Button type="button" onClick={() => void finish()} disabled={pending}>
              {pending && <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden="true" />}{t("actions.complete")}
            </Button>}
          </CardFooter>
        </Card>
      </form>
    </Form>
  </div>;
}
