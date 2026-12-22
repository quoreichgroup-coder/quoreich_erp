import { useEffect } from "react";
import { useTheme } from "next-themes";
import { Toaster as Sonner, toast, type ExternalToast } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme();
  // Le Toaster est chargé après le premier écran (LazyToaster). Un toast émis pendant ce chargement n'aurait pas d'abonné :
  // on le republie une fois le Toaster abonné (l'effet de l'enfant <Sonner> s'exécute avant celui-ci).
  useEffect(() => { replayPendingToasts(); }, []);

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:bg-background group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg",
          description: "group-[.toast]:text-muted-foreground",
          actionButton: "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground",
          cancelButton: "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
        },
      }}
      {...props}
    />
  );
};

/** Republie les toasts encore actifs : même identifiant, donc mis à jour et non dupliqués. */
function replayPendingToasts() {
  for (const pending of toast.getToasts()) {
    if ("dismiss" in pending) continue;
    const { title, ...rest } = pending;
    toast.message(title ?? "", rest as ExternalToast);
  }
}

export { Toaster, toast };
