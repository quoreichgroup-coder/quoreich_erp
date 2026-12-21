import { toast } from "sonner";
import { maintenanceErrorMessage, useMaintenanceMutation } from "@/hooks/use-maintenance";

export function useSave(tenantId: string) {
  const mutation = useMaintenanceMutation(tenantId);
  return {
    busy: mutation.isPending,
    save: async (action: "save_object" | "save_location", data: Record<string, unknown>, done: string) => {
      try {
        await mutation.mutateAsync({ action, data });
        toast.success(done);
        return true;
      } catch (error) {
        toast.error(maintenanceErrorMessage(error));
        return false;
      }
    },
  };
}
