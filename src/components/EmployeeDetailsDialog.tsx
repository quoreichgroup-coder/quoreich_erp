import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { dateFr } from "@/lib/document-pdf";
import { maskAmount, type HrPerms } from "@/lib/hr-roles";
import { paymentMethodLabel } from "@/lib/payroll-payment";
import type { Employee } from "@/hooks/use-hr-data";
import { tr } from "@/i18n";

const K = "hr:employee_details";

/**
 * D-01 (gel HRP-FREEZE-001) : fiche du salarié en lecture seule, ouverte depuis l'annuaire.
 * Elle n'affiche que ce que l'annuaire a déjà reçu : montants et coordonnées bancaires restent masqués
 * sans le droit sensible, comme dans le tableau. La modification passe toujours par « Modifier » et les mouvements datés.
 */
export function EmployeeDetailsDialog({ employee, perms, labelOf, statusLabel, onOpenChange }: {
  employee: Employee | null;
  perms: HrPerms;
  labelOf: (kind: "job_title" | "department" | "contract_type", code: string | null | undefined) => string | null | undefined;
  statusLabel: (status: string) => string;
  onOpenChange: (open: boolean) => void;
}) {
  const none = tr(`${K}.non_renseigne`);
  const text = (value: string | number | null | undefined) => (value == null || value === "" ? none : String(value));
  const sections: Array<{ title: string; rows: Array<[string, string]> }> = employee ? [
    { title: tr(`${K}.identite`), rows: [
      [tr(`${K}.matricule`), employee.matricule],
      [tr(`${K}.nom`), `${employee.first_name} ${employee.last_name}`],
      [tr(`${K}.email`), text(employee.email)],
      [tr(`${K}.telephone`), text(employee.phone)],
    ] },
    { title: tr(`${K}.emploi`), rows: [
      [tr(`${K}.poste`), text(labelOf("job_title", employee.job_title))],
      [tr(`${K}.departement`), text(labelOf("department", employee.department))],
      [tr(`${K}.contrat`), text(labelOf("contract_type", employee.contract_type))],
      [tr(`${K}.embauche`), employee.hire_date ? dateFr(employee.hire_date) : none],
      [tr(`${K}.sortie`), employee.end_date ? dateFr(employee.end_date) : none],
      [tr(`${K}.categorie`), text(employee.payroll_category)],
      [tr(`${K}.charges_famille`), text(employee.tax_dependents)],
    ] },
    { title: tr(`${K}.paie`), rows: [
      [tr(`${K}.salaire_base`), String(maskAmount(perms, employee.base_salary == null ? none : Number(employee.base_salary)))],
      [tr(`${K}.devise`), text(employee.currency)],
      [tr(`${K}.mode_reglement`), maskAmount(perms, employee.payment_method ? paymentMethodLabel(employee.payment_method) : none)],
      [tr(`${K}.banque`), String(maskAmount(perms, employee.bank_account ?? none))],
    ] },
  ] : [];

  return <Dialog open={!!employee} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle className="flex flex-wrap items-center gap-2 break-words">
          {tr(`${K}.titre`)}{employee && <>{" "}· {employee.first_name} {employee.last_name}
            <Badge variant="outline" className="text-[10px]">{statusLabel(employee.status)}</Badge></>}
        </DialogTitle>
        <DialogDescription>{tr(`${K}.description`)}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-3 sm:grid-cols-2">
        {sections.map((section) => <section key={section.title} aria-label={section.title} className="rounded-md border border-border p-3 sm:last:col-span-2">
          <h3 className="mb-2 text-xs font-semibold uppercase text-muted-foreground">{section.title}</h3>
          <dl className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
            {section.rows.map(([label, value]) => <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words font-medium">{value}</dd>
            </div>)}
          </dl>
        </section>)}
      </div>
    </DialogContent>
  </Dialog>;
}
