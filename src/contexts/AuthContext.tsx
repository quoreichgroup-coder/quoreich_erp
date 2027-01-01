import { createContext, useContext, useEffect, useRef, useState, ReactNode } from "react";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { queryClient } from "@/lib/query-client";
import { isApiEnabled } from "@/api/client";
import { i18n } from "@/i18n";
import { consumeRecoveryLink, isRecoverySession, linkRecoveryToken, mustChangePassword, recoveryUser, setRecoveryUser } from "@/lib/auth-link";

interface AuthContextType {
  session: Session | null;
  user: User | null;
  loading: boolean;
  /** `signedIn` is true when the server opened a session at signup (no email confirmation, e.g. on-premise). */
  signUp: (email: string, password: string, fullName: string, invitationCode?: string) => Promise<{ error: any; signedIn: boolean }>;
  signIn: (email: string, password: string) => Promise<{ error: any }>;
  /** Toutes les sessions du compte par défaut ; `local` : cet appareil seulement. */
  signOut: (scope?: "global" | "local") => Promise<void>;
  /** Vrai après un lien « mot de passe oublié » : un nouveau mot de passe doit être choisi avant toute autre page. */
  recovery: boolean;
  /** Vrai pour une session ouverte avec un mot de passe provisoire (sur site) : le serveur refuse tout le reste. */
  mustChangePassword: boolean;
  /** `current` est obligatoire, sauf après un lien « mot de passe oublié ». Ferme les autres sessions du compte. */
  changePassword: (password: string, current?: string) => Promise<{ error: any }>;
  resetPassword: (email: string) => Promise<{ error: any }>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [recovery, setRecovery] = useState(false);
  const previousUserId = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    let authEventSeen = false;
    const applySession = (next: Session | null, event?: string) => {
      if (!active) return;
      const nextId = next?.user.id ?? null;
      const signedOut = event === "SIGNED_OUT";
      if (nextId && (event === "PASSWORD_RECOVERY" || (linkRecoveryToken() !== null && next?.access_token === linkRecoveryToken()))) setRecoveryUser(nextId);
      if (signedOut) setRecoveryUser(null);
      setRecovery(nextId !== null && (recoveryUser() === nextId || isRecoverySession(next?.access_token)));
      // A direct sign-in can replace an account without emitting SIGNED_OUT.
      // Tenant and business caches must never survive that identity change.
      if (signedOut || previousUserId.current !== nextId) queryClient.clear();
      previousUserId.current = nextId;
      setSession(next); setUser(next?.user ?? null); setLoading(false);
    };
    // Set up auth state listener FIRST
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        authEventSeen = true;
        applySession(session, _event);
      }
    );

    // THEN check current session
    supabase.auth.getSession().then(({ data: { session } }) => {
      // A slow initial read must not restore an older account after a newer
      // sign-in/out event has already been applied.
      if (!authEventSeen) applySession(session);
    });

    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  const signUp = async (email: string, password: string, fullName: string, invitationCode?: string) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { full_name: fullName, language: i18n.language, ...(invitationCode ? { invitation_code: invitationCode } : {}) },
        emailRedirectTo: window.location.origin,
      },
    });
    return { error, signedIn: !error && Boolean(data?.session) };
  };

  const signIn = async (email: string, password: string) => {
    setRecoveryUser(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error };
  };

  const signOut = async (scope: "global" | "local" = "global") => {
    await supabase.auth.signOut({ scope });
  };

  const changePassword = async (password: string, current?: string) => {
    if (current !== undefined && !isApiEnabled()) {
      // Nuage : selon les réglages du projet, Supabase peut ne pas vérifier le mot de passe actuel. On le vérifie ici.
      // Dans un client à part : se reconnecter ici ferait perdre à la session le second facteur déjà donné.
      const { error } = await (await import("@/lib/check-password")).checkPassword(user?.email ?? "", current);
      if (error) return { error: error.code === "invalid_credentials" ? { code: "current_password_invalid" } : error };
    }
    const { error } = await supabase.auth.updateUser(current === undefined ? { password } : { password, current_password: current });
    if (error) return { error };
    consumeRecoveryLink();
    setRecoveryUser(null);
    setRecovery(false);
    // Sur site, le serveur a fermé les autres sessions ; le nouveau jeton lève la limite du mot de passe provisoire.
    if (isApiEnabled()) await supabase.auth.refreshSession();
    else await supabase.auth.signOut({ scope: "others" });
    return { error: null };
  };

  const resetPassword = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    return { error };
  };

  return (
    <AuthContext.Provider value={{ session, user, loading, recovery, mustChangePassword: mustChangePassword(session?.access_token), signUp, signIn, signOut, resetPassword, changePassword }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}

/** Session courante, ou `null` hors AuthProvider (composants partagés utilisables sans session). */
export function useOptionalAuth() {
  return useContext(AuthContext) ?? null;
}
