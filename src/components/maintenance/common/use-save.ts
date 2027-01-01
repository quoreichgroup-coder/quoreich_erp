import { clearDialogError, notifyDone, notifyRefused } from "@/lib/maintenance-feedback";
import { maintenanceErrorMessage, useMaintenanceMutation } from "@/hooks/use-maintenance";

export function useSave(tenantId: string) {
  const mutation = useMaintenanceMutation(tenantId);
  return {
    busy: mutation.isPending,
    save: async (action: "save_object" | "save_location" | "attach_locations", data: Record<string, unknown>, done: string) => {
      clearDialogError();
      try {
        notifyDone(done, await mutation.mutateAsync({ action, data }));
        return true;
      } catch (error) {
        notifyRefused(maintenanceErrorMessage(error));
        return false;
      }
    },
  };
}
