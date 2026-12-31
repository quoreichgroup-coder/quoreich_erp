import { useRef, useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { BarChart3, Building2, Loader2, Users } from "lucide-react";
import { toast } from "sonner";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useCompanySetup } from "@/hooks/use-company-setup";
import { useTenantId } from "@/hooks/use-tenant";
import { CompanySetupWizard } from "@/components/CompanySetupWizard";
import { PageHeader } from "@/components/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { pendingInvitation, setPendingInvitation } from "@/lib/pending-invitation";

export default function Onboarding() {
  const { t } = useTranslation("setup");
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const client = useQueryClient();
  const tenant = useTenantId();
  const setup = useCompanySetup();
  const [mode, setMode] = useState<"choose" | "create" | "join">(() => pendingInvitation() ? "join" : "choose");
  const [joinCode, setJoinCode] = useState(pendingInvitation);
  const [loading, setLoading] = useState(false);
  const [created, setCreated] = useState(false);
  const [error, setError] = useState("");
  const joinLock = useRef(false);
  const profile = useQuery({
    queryKey: ["profile", user?.id],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<{ tenant_id: string | null } | null>("/api/v1/me");
      const { data, error: readError } = await supabase.from("profiles").select("tenant_id").eq("id", user!.id).single();
      if (readError) throw readError;
      return data;
    },
    enabled: Boolean(user),
    retry: false,
  });
  const hasTenant = Boolean(profile.data?.tenant_id || tenant.data || setup.data);

  async function refreshProfile() {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["tenant-id"] }),
      client.invalidateQueries({ queryKey: ["profile"] }),
    ]);
  }

  async function createCompany(name: string) {
    if (!user || loading || created) return;
    setLoading(true);
    try {
      if (isApiEnabled()) await apiPost("/api/v1/admin/onboarding/create", { value: name });
      else {
        const { error: createError } = await supabase.rpc("create_tenant_for_user", { _tenant_name: name });
        if (createError) throw createError;
      }
      setCreated(true);
    } finally {
      // A transport failure can arrive after the company was committed.
      // Re-read assignment before offering another creation attempt.
      try { await refreshProfile(); }
      finally { setLoading(false); }
    }
  }

  async function joinCompany(event: FormEvent) {
    event.preventDefault();
    if (!joinCode.trim() || !user || joinLock.current) return;
    joinLock.current = true; setLoading(true); setError("");
    try {
      if (isApiEnabled()) await apiPost("/api/v1/admin/onboarding/join", { value: joinCode.trim() });
      else {
        const { error: joinError } = await supabase.rpc("join_tenant", { _tenant_name: joinCode.trim() });
        if (joinError) throw joinError;
      }
      setPendingInvitation("");
      await refreshProfile();
      toast.success(t("join_success"));
      navigate("/", { replace: true });
    } catch { setError(t("errors.join")); }
    finally { joinLock.current = false; setLoading(false); }
  }

  if (setup.data?.status === "complete") return <Navigate to="/" replace />;

  const waitingForSetup = hasTenant && !setup.data;
  const readFailure = (profile.isError && !profile.data && !setup.data)
    || (hasTenant && !setup.data && (setup.isError || tenant.isError));
  const backgroundFailure = Boolean(setup.data && (setup.isError || profile.isError || tenant.isError));
  const showWizard = hasTenant || mode === "create" || created;

  return <main className="flex min-h-screen items-center justify-center bg-background p-4 sm:p-6">
    <div className={cn("flex w-full flex-col gap-6", showWizard ? "max-w-3xl" : "max-w-lg")}>
      <header className="text-center">
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-xl bg-primary"><BarChart3 className="size-7 text-primary-foreground" aria-hidden="true" /></div>
        <PageHeader title={t("welcome")} />
        <p className="mt-1 text-muted-foreground">{t("welcome_description")}</p>
      </header>

      {backgroundFailure && <Alert variant="destructive"><AlertDescription className="flex flex-col gap-3">
        {t("errors.load")}<Button type="button" variant="outline" onClick={() => void setup.refetch()}>{t("actions.retry")}</Button>
      </AlertDescription></Alert>}
      {readFailure ? <Alert variant="destructive"><AlertDescription className="flex flex-col gap-3">
        {t("errors.load")}
        <Button type="button" variant="outline" onClick={() => { void profile.refetch(); if (hasTenant) { void tenant.refetch(); void setup.refetch(); } }}>{t("actions.retry")}</Button>
      </AlertDescription></Alert> : (profile.isLoading && !setup.data) || waitingForSetup ? <p className="text-center text-muted-foreground" role="status">{t("loading")}</p>
        : showWizard ? <>
          <CompanySetupWizard setup={setup.data} onCreate={createCompany} creating={loading} onComplete={() => navigate("/", { replace: true })} onBack={!hasTenant && !created ? () => setMode("choose") : undefined} />
          {setup.data && !setup.data.is_admin && <div className="flex flex-col gap-3 sm:flex-row">
            <Button type="button" variant="outline" onClick={() => void setup.refetch()}>{t("actions.retry")}</Button>
            <Button type="button" variant="ghost" onClick={() => void signOut()}>{t("common:workspace.signOut")}</Button>
          </div>}
        </>
          : mode === "choose" ? <div className="grid gap-4">
            <Card><CardHeader><CardTitle className="flex items-center gap-3"><Building2 aria-hidden="true" />{t("create_company")}</CardTitle><CardDescription>{t("create_description")}</CardDescription></CardHeader><CardFooter><Button type="button" className="w-full" onClick={() => setMode("create")}>{t("create_company")}</Button></CardFooter></Card>
            <Card><CardHeader><CardTitle className="flex items-center gap-3"><Users aria-hidden="true" />{t("join_company")}</CardTitle><CardDescription>{t("join_description")}</CardDescription></CardHeader><CardFooter><Button type="button" variant="outline" className="w-full" onClick={() => setMode("join")}>{t("join_company")}</Button></CardFooter></Card>
          </div> : <Card>
            <CardHeader><CardTitle>{t("join_company")}</CardTitle><CardDescription>{t("join_description")}</CardDescription></CardHeader>
            <form onSubmit={joinCompany}>
              <CardContent className="flex flex-col gap-4">
                {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
                <div className="flex flex-col gap-2"><Label htmlFor="join-code">{t("join_code")} *</Label><Input id="join-code" value={joinCode} onChange={event => setJoinCode(event.target.value)} autoComplete="off" spellCheck={false} disabled={loading} autoFocus aria-describedby="join-help" /><p id="join-help" className="text-sm text-muted-foreground">{t("join_help")}</p></div>
              </CardContent>
              <CardFooter className="flex flex-col-reverse items-stretch gap-3 sm:flex-row">
                <Button type="button" variant="outline" onClick={() => { setMode("choose"); setError(""); }} disabled={loading} className="flex-1">{t("actions.back")}</Button>
                <Button type="submit" disabled={!joinCode.trim() || loading} className="flex-1">{loading && <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden="true" />}{t("actions.join")}</Button>
              </CardFooter>
            </form>
          </Card>}
    </div>
  </main>;
}
