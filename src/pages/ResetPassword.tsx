import { useTranslation } from "react-i18next";
import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { AuthShell } from "@/components/AuthShell";
import { PasswordInput } from "@/components/PasswordInput";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardDescription } from "@/components/ui/card";
import { toast } from "sonner";

export default function ResetPassword() {
  const { t } = useTranslation("common");
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [isRecovery, setIsRecovery] = useState(false);

  useEffect(() => {
    // Check for recovery token in URL hash
    const hash = window.location.hash;
    if (hash.includes("type=recovery")) {
      setIsRecovery(true);
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        setIsRecovery(true);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      toast.error(t("password.mismatch"));
      return;
    }
    if (password.length < 6) {
      toast.error(t("password.too_short"));
      return;
    }
    setLoading(true);
    const { error } = await supabase.auth.updateUser({ password });
    setLoading(false);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success(t("password.updated"));
      navigate("/");
    }
  };

  if (!isRecovery) {
    return (
      <AuthShell>
        <Card><CardHeader>
          <h1 className="text-xl font-semibold">{t("password.link_unavailable")}</h1>
          <CardDescription>{t("password.link_invalid")}</CardDescription>
        </CardHeader><CardContent>
          <Button variant="outline" onClick={() => navigate("/login")} className="h-auto min-h-11 w-full whitespace-normal py-2">
            {t("password.back_to_sign_in")}
          </Button>
        </CardContent></Card>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <Card><CardHeader className="p-6 sm:p-8">
        <h1 className="text-2xl font-semibold">{t("password.new")}</h1>
        <CardDescription>{t("password.new_hint")}</CardDescription>
      </CardHeader><CardContent className="px-6 pb-6 sm:px-8 sm:pb-8">
          <form onSubmit={handleReset} aria-label={t("password.new")} aria-busy={loading}>
            <fieldset disabled={loading} className="grid min-w-0 gap-5">
              <legend className="sr-only">{t("password.new")}</legend>
              <div className="grid gap-2">
                <Label htmlFor="reset-password">{t("password.new")}</Label>
                <PasswordInput id="reset-password" name="password" autoComplete="new-password" minLength={6} value={password} onChange={e => setPassword(e.target.value)} required />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="reset-confirm">{t("password.confirm")}</Label>
                <PasswordInput id="reset-confirm" name="confirm-password" autoComplete="new-password" minLength={6} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} required />
              </div>
            <Button type="submit" className="h-auto min-h-12 w-full whitespace-normal py-3" disabled={loading}>
              {loading ? t("password.updating") : t("password.update")}
            </Button>
            </fieldset>
          </form>
      </CardContent></Card>
    </AuthShell>
  );
}
