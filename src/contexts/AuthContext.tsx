import { createContext, useContext, useEffect, useRef, useState, ReactNode } from "react";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useNavigate } from "react-router-dom";
import { queryClient } from "@/lib/query-client";

interface AuthContextType {
  session: Session | null;
  user: User | null;
  loading: boolean;
  /** `signedIn` is true when the server opened a session at signup (no email confirmation, e.g. on-premise). */
  signUp: (email: string, password: string, fullName: string) => Promise<{ error: any; signedIn: boolean }>;
  signIn: (email: string, password: string) => Promise<{ error: any }>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<{ error: any }>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const previousUserId = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    let authEventSeen = false;
    const applySession = (next: Session | null, signedOut = false) => {
      if (!active) return;
      const nextId = next?.user.id ?? null;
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
        applySession(session, _event === "SIGNED_OUT");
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

  const signUp = async (email: string, password: string, fullName: string) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { full_name: fullName },
        emailRedirectTo: window.location.origin,
      },
    });
    return { error, signedIn: !error && Boolean(data?.session) };
  };

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error };
  };

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  const resetPassword = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    return { error };
  };

  return (
    <AuthContext.Provider value={{ session, user, loading, signUp, signIn, signOut, resetPassword }}>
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
