import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { moduleRpc } from "@/api/rpc";
import { Button } from "@/components/ui/button";
import { useMyAccess } from "@/hooks/use-my-access";
import { appConfirm } from "@/lib/app-dialogs";

export function CrmConversionLinkReview({ opportunityId, quoteId }: { opportunityId: string; quoteId: string }) {
  const { data: access } = useMyAccess();
  const client = useQueryClient();
  const review = useMutation({
    mutationFn: async (confirm: boolean) => {
      const { error } = await moduleRpc("crm", "review_crm_conversion_link", {
        _opportunity_id: opportunityId, _expected_quote_id: quoteId, _confirm: confirm,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      for (const key of ["crm-opportunities", "crm-opp-quote", "crm-opp-so-ids"]) {
        client.invalidateQueries({ queryKey: [key] });
      }
      toast.success("Vérification du lien enregistrée");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  async function resolve(confirm: boolean) {
    const prompt = confirm
      ? "Avez-vous vérifié dans les pièces commerciales que ce devis provient de cette opportunité ?"
      : "Retirer ce lien historique ? Le devis et ses commandes seront conservés.";
    if (await appConfirm(prompt)) review.mutate(confirm);
  }

  return <div className="space-y-2 text-xs">
    <p>Un administrateur de la société doit vérifier le lien historique avec le devis.</p>
    {access?.roles.includes("admin") && <>
      <p className="break-all">Opportunité {opportunityId} · Devis {quoteId}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => resolve(true)}>Confirmer le lien vérifié</Button>
        <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => resolve(false)}>Retirer le lien erroné</Button>
      </div>
    </>}
  </div>;
}
