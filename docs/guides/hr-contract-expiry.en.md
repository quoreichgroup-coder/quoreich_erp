# HR contracts and end dates

French version: [rh-contrats-echeances.md](rh-contrats-echeances.md).

In Employees, open **Contracts and end dates**. The register is documentary: recording a contract changes neither the employee's exit date nor their payroll calculation. Employment changes remain dated movements subject to approval.

1. Choose the employee: the hire date pre-fills the start; correct it according to the signed document.
2. Enter the end date if there is one. Empty means no documented end date; no legal duration is inferred.
3. Choose, if available, a supporting document already added to the attachments of the employee file. The server checks the company and the employee. A document linked to the history can no longer be deleted or replaced.
4. Save: the reference is assigned by the server numbering; the contract type comes from the HR status approved at the start date, never from the client.
5. To correct or record an amendment, use **Revise this contract** and enter a reason. The previous line is kept; only one successor revision is allowed. A new revision starts from the latest line.

In **HR / Payroll settings → Contracts and end dates**, set the number of days before the end date at which lines are flagged "To watch". Empty turns off the advance reminder; expired lines stay visible. No email is sent automatically.

The register can be filtered by employee and exported with the existing Excel, CSV and PDF buttons. The usual export right is still required. The file, the end dates and the supporting documents require the appropriate HR rights; the API always checks the rights and the company again. A documentary record is not a legal validation.

The `hr_employee_contract` series uses the existing numbering mechanism. Past contracts are not rebuilt automatically from the current employee record: missing documents must be recorded explicitly with their dates and supporting documents.
