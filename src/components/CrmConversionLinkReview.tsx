import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { moduleRpc } from "@/api/rpc";
import { Button } from "@/components/ui/button";
import { useMyAccess } from "@/hooks/use-my-access";
import { appConfirm } from "@/lib/app-dialogs";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

export function CrmConversionLinkReview({ opportunityId, quoteId }: { opportunityId: string; quoteId: string }) {
  useTranslation("crm");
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
      toast.success(tr("crm:link.saved"));
    },
    onError: (error: Error) => toast.error(error.message),
  });

  async function resolve(confirm: boolean) {
    const prompt = confirm
      ? tr("crm:link.confirm_prompt")
      : tr("crm:link.remove_prompt");
    if (await appConfirm(prompt)) review.mutate(confirm);
  }

  return <div className="space-y-2 text-xs">
    <p>{tr("crm:link.intro")}</p>
    {access?.roles.includes("admin") && <>
      <p className="break-all">{tr("crm:link.reference", { opportunity: opportunityId, quote: quoteId })}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => resolve(true)}>{tr("crm:link.confirm")}</Button>
        <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => resolve(false)}>{tr("crm:link.remove")}</Button>
      </div>
    </>}
  </div>;
}
