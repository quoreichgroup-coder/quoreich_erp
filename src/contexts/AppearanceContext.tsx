import type { ReactNode } from "react";
import { ThemeProvider } from "next-themes";

const STORAGE_KEY = "qerp-theme";

/** Thème posé avant le premier affichage : next-themes ne l'applique qu'après, et la page passait du clair au sombre sous les yeux. */
export function applyInitialTheme(): void {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    const theme = stored === "light" || stored === "dark" ? stored : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    document.documentElement.classList.add(theme);
    document.documentElement.style.colorScheme = theme;
  } catch { /* stockage refusé : next-themes appliquera le thème de l'appareil */ }
}

/** Thème clair, sombre ou de l'appareil, gardé sur cet appareil. */
export function AppearanceProvider({ children }: { children: ReactNode }) {
  // Application monopage : le script anti-flash de next-themes n'est jamais exécuté côté client, mais React 19
  // signale toute balise <script> rendue. Un type non JavaScript en fait un bloc de données, sans avertissement.
  return <ThemeProvider attribute="class" storageKey={STORAGE_KEY} defaultTheme="system" enableSystem disableTransitionOnChange
    scriptProps={{ type: "application/json" }}>{children}</ThemeProvider>;
}
