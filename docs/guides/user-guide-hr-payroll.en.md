# User guide — HR and payroll

This guide follows the real work, in order: set up the company, create employees, manage leave, prepare and pay payroll, handle an exit. Each step says **where to click**, **who can do it** and **what the system checks**. French version: [guide-utilisateur-rh-paie.md](guide-utilisateur-rh-paie.md). Technical reference (IT team, in French): [45-rh-paie-reference-technique.md](../audit-erp/45-rh-paie-reference-technique.md).

> **Remember.** QUOREICH contains no pre-filled legal rate. Contribution rates, tax bands, public holidays and exit indemnities are entered by the company, with their official source, then **validated by another person**. Until they are validated, no payroll or final settlement can be calculated.

Choose the screen language in **Settings → Languages** (French or English). The whole HR and payroll module is translated.

*Updated on 19 December 2026: read-only employee details, lists with search and pages, reference data in one table, company logo and payment method on the payslip.*

---

## 1. The module's screens

Menu **HR and payroll** (sidebar):

| Menu entry | Address | What the screen is for |
|---|---|---|
| Dashboard | `/hr` | Headcount, payroll cost, runs to process, alerts. |
| Transactions → Payroll entry | `/hr/transactions` | Create a payroll run and follow the runs in progress. |
| Transactions → Payroll runs | `/hr/payroll` | Full list of runs, filters, export, open a run. |
| Transactions → Time and absences | `/hr/time` | Leave, absence and overtime requests; balances; public holidays. |
| Transactions → Salary payment | `/hr/payments` | Payment batches, bank file, bank returns, advances. |
| Master data | `/hr/employees` | Employee records, import, movements, contracts. |
| Reports | `/hr/reporting` | Payroll register, payroll by department, Excel / PDF exports. |
| Control | `/hr/control` | Entry balance, runs to check. |
| My HR space | `/hr/me` | The employee requests leave and sees their balances. |
| Settings | `/hr/settings` | All the company's rules (see section 3). |

Amounts (salaries, bank details) are **hidden** for people without the "View sensitive HR data" right.

The module's lists (employees, leave requests, balances, time types, self-service accounts, reference data) have a **search** box and show **15 rows per page**. Every screen works on a phone as on a large screen, and with the keyboard (Tab key).

---

## 2. Who does what: roles and rights

Rights are granted in **Settings → Roles and permissions**. A system role cannot be changed. For a special need, create a custom role from the rights catalogue.

The system enforces **segregation of duties**:
- the person who prepares a run cannot approve it;
- the person who enters a rule cannot validate it;
- the person who submits a movement, a variable or a leave request cannot approve it.

### HR system roles

| Role | For whom | What it can do |
|---|---|---|
| HR clerk (`hr_clerk`) | HR assistant | Create and edit employees, submit movements, enter leave, **create a payroll run**, view payroll (amounts hidden). |
| HR approver (`hr_approver`) | HR manager | Approve movements, leave and payroll runs; **approve payment batches**; see amounts. |
| Payroll officer (`payroll_officer`) | Payroll accountant | Execute payroll, manage pay and bank details, **prepare salary payment batches**, see amounts. |
| HR auditor (`hr_auditor`) | Internal control | View everything, amounts included; audit payroll; export. No changes. |
| HR administrator (`hr_admin`) | HR director | All HR rights, including settings and rule validation. |
| All roles | Every employee | Self-service: their own leave and balances. |

### HR rights catalogue

| Right | Label | Default roles |
|---|---|---|
| `hr.view_employees` | View employee records | admin, hr_admin, hr_approver, hr_auditor, hr_clerk, payroll_officer |
| `hr.manage_employees` | Manage employees | admin, hr_admin, hr_clerk |
| `hr.view_sensitive` | View sensitive HR data (amounts, bank) | admin, hr_admin, hr_approver, hr_auditor, payroll_officer |
| `hr.manage_bank_details` | Manage bank details | admin, hr_admin, payroll_officer |
| `hr.manage_compensation` | Manage pay | admin, hr_admin, payroll_officer |
| `hr.create_employee_movement` | Submit an HR movement | admin, hr_admin, hr_clerk |
| `hr.approve_employee_movement` | Approve an HR movement | admin, hr_admin, hr_approver |
| `hr.view_employee_history` | View HR history | all HR roles |
| `hr.time_request` | Enter absences, leave and hours | admin, hr_admin, hr_clerk |
| `hr.time_approve` | Approve absences, leave and hours | admin, hr_admin, hr_approver |
| `hr.time_settings` | Set up absences, leave and hours | admin, hr_admin |
| `hr.self_service` | Employee self-service | all roles |
| `hr.create_payroll_run` | Create a payroll run | admin, hr_admin, hr_clerk |
| `hr.run_payroll` | Calculate payroll | admin, hr_admin |
| `hr.approve_payroll_run` | Approve a payroll run | admin, hr_admin, hr_approver |
| `hr.execute_payroll` | Execute (post) payroll | admin, hr_admin, payroll_officer |
| `hr.reverse_payroll` | Reverse a posted run | admin, hr_admin |
| `hr.view_payroll` | View payroll | all HR roles |
| `hr.audit_payroll` | Audit payroll | admin, hr_admin, hr_auditor |
| `hr.payroll_payment` | Prepare and issue salary transfers | admin, hr_admin, payroll_officer |
| `hr.payroll_payment_approve` | Approve salary transfers | admin, hr_approver |
| `hr.payroll_settings` | Change payroll settings | admin, hr_admin |
| `hr.payroll_rules_validate` | Validate legal payroll rules | admin, hr_admin |
| `hr.manage_payroll_components` | Set up pay components | admin, hr_admin |
| `hr.manage_movement_settings` | Set up movement types and reasons | admin, hr_admin |
| `hr.manage_employee_number_settings` | Set up employee numbering | admin, hr_admin |
| `hr.export` | Export HR data | admin, hr_admin, hr_approver, hr_auditor, payroll_officer |

> **Change of 17 December 2026 (migration V329).** The HR clerk can now create a payroll run as the screen offers (the database used to refuse it). The payroll officer prepares salary payment batches. The HR clerk no longer sees amounts: this was already the database rule, the screen now shows it too.

---

## 3. Set up the company (once, then at every change in the law)

Open **HR and payroll → Settings**. Do the tabs in this order.

### 3.0 Before you start: company identity and logo
The payslip carries the company's identity and logo. Open **Settings → Company** (`/settings?tab=company`); the company setup wizard offers the same field.
- **Logo (PNG or JPEG, 290 KB max)**: printed at the top of every document, payslips included. "Remove logo" removes it; without a new choice, the saved logo is kept.
- An empty identity field prints as « à renseigner » ("to be filled in").

### 3.1 Reference data and movements
Create the company's lists: **contract types**, **departments**, **job titles**, **payroll categories**, **movement types** (hire, promotion, exit…) and **reasons**. The employee form only offers these values.

All values are in **one table**, "HR referential values": label, referential, code, order, bulk action, status.
- **Displayed referential** filters the table on one list; the **Search (code, label)** box finds a value.
- **New value**: choose the referential, then enter code, label and order.
- **Edit** (on the row): label, order and bulk action can change. The code and referential cannot change after creation: deactivate the value and create another one.
- **Deactivate** / **Reactivate**: an unused value is deactivated; it cannot be deleted once in use.

### 3.2 Employee numbers
Choose the employee number format (prefix, number of digits). The system assigns the number when the employee is created.

### 3.3 Payroll rules (scales by country)
1. Enter the **country** (e.g. BF), the **currency** (e.g. XOF), the **employee and employer contributions** (%) with any ceilings, and the **effective date**.
2. Choose the **proration for hires and exits**: calendar days of the month, or 30-day month.
3. Enter the **progressive tax bands** (upper limit, marginal rate). Leave the last limit empty ("no limit").
4. Give the **official source** (authority, text, article or official address).
5. **Save the rules**, then have someone with the "Validate legal payroll rules" right click **Confirm the scales**.

Any change clears the confirmation. Each calculated run keeps a snapshot of the rules it used: a later change does not alter an already calculated run.

In the same tab, the **starting month of annual totals** sets the start of the year for payslip totals (January = calendar year).

### 3.4 Pay components
A pay component is a payslip item: bonus, allowance, deduction, employer charge.
- **Kind**: earning, deduction or employer charge.
- **Calculation**: fixed amount, % of a base, quantity × rate, banded scale, or formula. For "quantity × rate": amount = quantity × unit rate. The quantity comes from the month's payroll (an approved variable or time carried to payroll); example: 8 hours × 2,000 = 16,000.
- **Calculation base**: base salary, or a composite base ("Calculation bases" tab).
- **Taxable**, **subject to employee / employer contribution**, **exemption** (% or ceiling), **prorated** by attendance.
- **GL account**: optional. Empty, the posting role's account applies.
- **Effective dates**: a component changes value through a new date; the old one stays in the history ("History" button).

Formulas: variables `BASE`, `GROSS`, `QTY`, `RATE`, `DAYS_PRESENT`, `DAYS_TOTAL`, `RATIO`, `DEPENDENTS`, `SENIORITY_MONTHS`, another component as `[code]`, functions `MIN`, `MAX`, `ROUND`, `FLOOR`, `CEIL`, `ABS`, `IF`. **Test the formula** computes an example before saving. Example: `ROUND(BASE / 173.33 * 1.25 * QTY, 0)` for overtime paid at +25%.

**Payroll templates** group components to assign at once to a group of employees.

### 3.5 Posting
Choose the payroll accounts: salaries (661), employer charges (664), staff — salaries due (422), social security bodies (431), State — income tax (447). The numbers are those of the proposed SYSCOHADA chart; your accountant may change them. A missing account blocks posting with a message naming it.

### 3.6 Salary advances
Enable advances or not. Set the ceiling and the number of repayment months if the company applies them.

### 3.7 Employee exits
Final settlement rules (see section 8): unused leave indemnity, severance by seniority bands, reasons that give entitlement, source. Validation by another person is required.

### 3.8 Contracts and end dates
Number of days before a contract's end date to flag it "To watch". Empty = no reminder.

### 3.9 Time and absences (in the Time and absences screen)
**Types and setup** tab: one type per absence (e.g. "Paid leave", "Unpaid absence", "Overtime").
- **Unit**: day or hour; **day count**: working days (Monday-Friday) or calendar days.
- Linked **pay component**: the absence or hours reach payroll through this component. "None" = no effect on payroll.
- **Track a balance**, **accrual per month**, **automatic accrual from** (date), **prorated by days present**, **negative balance allowed**.
- **Count public holidays in the duration** or not.
- **Open to self-service**: the employee can request it.
- **Approval**: by the leave manager (HR right), by the employee's designated approver, or no approval.

**Public holidays** tab: enter fixed-date holidays once (recurring) and religious holidays on their date each year, with the source.

---

## 4. Create and follow employees

**HR and payroll → Master data**.

1. **New employee**: contract, first name, last name, email, phone, department, job title, hire date, **salary currency**, **base salary**, payment method (transfer, cheque, cash, mobile money) and bank account. The employee number is assigned on save.
2. **Import CSV**: load a file; the system simulates the import and lists errors line by line. Nothing is written until you confirm.
3. **CSV update**: changes several existing records at once.
4. **Employee file**: attachments (contract, ID, diplomas).
5. **Components** (row button): bonuses or deductions specific to this employee, with effective dates.
6. **Details** (row button): the complete record, **read-only**, in three blocks: identity, employment, pay (base salary, currency, payment method, bank details). Salary and bank stay hidden without the "View sensitive HR data" right. To change it, use "Edit" or a dated movement.

The employee list is searched by employee number, name or department and shows 15 per page.

### HR movements (dated changes)
A promotion, a change of salary or department, a suspension, an exit or a reinstatement is done through a **movement** ("Movements" button):
1. Choose the type, the reason, the **effective date** and the new values.
2. **Submit for approval**.
3. Another person approves it or rejects it with a reason.

The record shows the state at today's date; the history remains available. A month's payroll uses the state valid during that month.

### Contracts and end dates
**Contracts and end dates** button: register of signed contracts (start, end date, supporting document). It has no effect on payroll. **Revise this contract** for an amendment, with a reason.

---

## 5. Leave, absences and overtime

**HR and payroll → Transactions → Time and absences.**

### The employee requests (self-service)
In **My HR space**: choose the type, the dates (from / to), the number of days (empty = automatic count) or hours, the reason, then **Send the request**. The employee sees their balances and the state of their requests. They can cancel a pending request.

For this to work, HR links the employee's user account to their record: **Self-service accounts** tab ("Manage employees" right), with the designated approver.

### HR enters or decides
**Requests** tab: enter for an employee, then **Approve** or **Reject** (reason required for a rejection or a cancellation).

A request covers **a single month**. Leave spanning two months is entered as two requests.

### Balances
**Leave balances** tab: accrued, taken, balance by employee and type.
- **Accrue the month's leave** (month YYYY-MM): adds the monthly accrual of the relevant types.
- **Adjust the balance**: manual correction (+ or −) with a reason, logged.

### Into payroll
An approved request is brought into the month's payroll run with the run's **Bring in approved time** button. It then shows "sent to payroll" and the run number.

---

## 6. Run the month's payroll

### 6.1 Create the run
**Transactions → Payroll entry → New run**: period (YYYY-MM) and pay date. Right: "Create a payroll run". The creator is recorded: they will not be able to approve this run.

### 6.2 Prepare
Open the run (**Open** button in Payroll runs). Tabs: Details, Lines, Variables, Entry preview, Audit.

1. **Bring in approved time**: the month's leave, absences, hours.
2. **Variables**: one-off items of the month (exceptional bonus, deduction) per employee and component, as an amount or a quantity. Entered on screen or imported from Excel/CSV (template provided). Each variable is **submitted** then **approved by another person**. Pending variables block the calculation.
3. **Generate the lines**: the system calculates each active employee. A suspended, inactive employee, or one who left before the period, is not paid.

### 6.3 Check
- **Lines** tab: gross, contributions, tax, net, employer charges per employee. The detail by component opens on each line; the payslip prints as PDF.
- **The PDF payslip** carries the company's logo and identity, the period, the payment date, the currency, the employee's **payment method** ("not filled in" when missing), a **reference** `BUL-<period>-<employee number>-<run>` and page numbers "X / Y". A same-month adjustment payslip therefore has another reference.
- **Entry preview** tab: the SYSCOHADA journal entry that will be posted. Debit = credit is required. An unconfigured account is flagged.
- **Pre-check**: required before approval. It blocks if a source changed since the calculation (employee, component, variable, time). Recalculate then.
- The analytic total per employee must equal gross + employer charges.

### 6.4 Approve then post
1. **Approve**: by someone other than the creator and the person who generated the lines ("Approve a payroll run" right).
2. **Post** ("Execute payroll" right): the entry goes to the payroll journal (PA). A posted run can no longer be changed.
3. A mistake after posting is corrected by **Reverse** (reversing entry, "Reverse" right) or by an **adjustment run**: create it, generate its lines, it calculates the difference.

### 6.5 Reports
**Reports**: payroll register by period and currency, month and year-to-date totals, payroll by department, monthly trend. Excel, PDF and Print buttons. **Control**: debit / credit balance of every run.

The register counts **posted** runs only. When it is empty, the screen says how many runs of the period are not posted yet: post them (6.4), then come back to the report.

---

## 7. Pay the salaries

**Transactions → Salary payment.**

### 7.1 Once: your bank's file format
**Bank file formats** tab. No format is assumed: describe the one your bank gives you.
- code, label, bank, version;
- separator (semicolon, comma, vertical bar, tab), encoding, date format, decimal separator, number of decimals, header row;
- **columns in file order**: employee number, beneficiary name, account, amount, currency, date, batch reference, label, company name, company account, period, or a fixed value.

Check the first file with the bank before any real transfer.

### 7.2 Every month: the payment batch
1. **Prepare the batch** ("Prepare and issue salary transfers" right): posted run, payment method, paying treasury account, file format for a transfer, reference. A batch contains only the employees paid by that method.
2. **Approve the batch**: by another person ("Approve salary transfers" right).
3. **Transfer**: **Generate and download the file**, then send it to the bank. The file keeps its SHA-256 fingerprint; **Reissue the file** gives exactly the same file.
4. **Bank return**: for each line, Paid or Rejected (with a reason), return date, then **Save the returns**. **Mark all paid** when the bank executed everything.
5. Cheque, cash, mobile money: payments are entered at approval, without a file.

A confirmed payment posts the entry and the treasury movement together, and clears the "Staff — salaries due" account. A rejected line remains due: it is paid in a new batch. **Balances due by employee** tab: what remains to pay.

**Overpayment.** A negative regularisation leaves an amount to recover. When the next batch is prepared, the screen reports it and proposes a deduction from the salary. Reduce it, or enter 0 to pay the full salary: the rest is proposed in the following batch. No extra entry is needed.

**Currency.** Payroll rules are kept in the company's currency. Another currency is refused at validation and at posting.

### 7.3 Salary advances
**Salary advances** tab: create the request (employee, amount, reason), approve it (another person), **Pay** it (treasury account, date). To recover it, choose a **draft run** and the amount, then **Propose the deduction**: the deduction enters the run and remains subject to approval by another person. An advance payment is cancelled with a reason: a reversing entry is posted.

The beneficiary neither approves nor pays their own advance. A paid advance is cancelled by someone other than the payer, as long as the bank movement is not reconciled. The first rule can be lifted in **Settings → Payroll rules**.

---

## 8. Employee exit (final settlement)

### 8.1 Once: the exit rules
**Settings → Employee exits**:
- **Unused leave indemnity**: component used (or "None"); **days per month** (divisor of the base salary); method: **salary maintenance** (daily rate) or **most favourable** of maintenance and one-tenth, with the one-tenth reference period (months); paid leave type at exit.
- **Severance**: component; base (number of months of pay); **seniority bands** (from, up to, rate per year as % of the base); **minimum seniority** for entitlement (empty = no threshold; below it, no severance, and the preview says so); **counting of years**: pro rata of days (default), in completed months, or in completed years only.
- **Exit reasons** that give entitlement (none ticked = all).
- **Source of the rules** (law, agreement, article) and applicable date.
- **Validate the rules**: by someone other than the author. Without validation, no settlement is calculated.

> The number of days per month and the severance rates are **company decisions**, to be taken with your legal or social adviser. The software does not invent them.

#### Legal references and procedure (Burkina Faso, checked on 19/12/2026)

- **Labour Code**: law no. 013-2026/ALP of 6 May 2026, promulgated by decree no. 2026-0613/PF of 25 May 2026. It repeals law no. 028-2008/AN (art. 440) and keeps earlier collective agreements in force (art. 439).
- **Severance pay**: the law refers to collective agreements (art. 81); no severance for gross misconduct. The interprofessional collective agreement of 9 July 1974 (art. 35) is reported to give 25 % of the average monthly gross pay per year for the first 5 years, 30 % from the 6th to the 10th, 40 % after that, after at least one year of service: **confirm against the official text** before entering it.
- **Days per month**: no article read sets the divisor. Paid leave is counted in calendar days (2.5 days per month, art. 180).

Procedure:
1. The legal or social adviser confirms the applicable text (the company's collective agreement, sector or interprofessional).
2. **Payroll rules** (§3.3): choose the proration (calendar days or 30-day month).
3. **Employee exit**: enter the **days per month** following the same rule, the component and the base, then the bands. Example **to be validated**: 0 → 5 years: 25 %; 5 → 10: 30 %; 10 → (empty): 40 %.
4. Tick the reasons that give entitlement (not gross misconduct or resignation). Enter the source, for example "Law 013-2026/ALP art. 81; CCI 09/07/1974 art. 35", and the effective date.
5. Have another person validate, then check two sample settlements calculated by hand.

A new law is handled by a new dated entry, never by a software change. Open points are tracked in the [post-MVP backlog](../impove/MVP_PAI_ET_RH/HRP_POST_MVP_BACKLOG.md).

### 8.2 The exit
1. Exit **movement**: reason, effective date, exit date. Approval by another person.
2. In the last month's run, **Final settlement** panel: choose the employee who left and the reason. The system shows seniority, base salary, daily rate, remaining leave days, the detail by band and the amounts, from the validated rules. The severance may be entered (empty = calculated amount).
3. The amounts become **payroll variables**, to be approved by another person. Generate the lines, check, approve, post, then pay like a normal run.
4. The employee who left is paid for their period of presence (prorated), then is no longer included in later runs.

---

## 9. Frequently asked questions

**The "Approve" button is greyed out.** You are the author (of the run, variable, movement, rule), or you lack the approval right. Ask another authorised person.

**"Blocking pre-check".** Data changed since the calculation. Regenerate the lines, then run the pre-check again.

**"Payroll accounts not configured".** Open Settings → Posting and choose the missing accounts named in the message.

**Amounts show "Hidden".** You lack the "View sensitive HR data" right.

**A leave request does not appear in payroll.** It must be approved, in the run's month, of a type linked to a component; then click "Bring in approved time" in the run.

**The payroll register is empty.** It counts posted runs only. The message under the table gives the number of runs of the period still waiting to be posted.

**The logo does not appear on the payslip.** Load it in Settings → Company (PNG or JPEG, 290 KB max), then print the payslip again.

**I want to correct the code of a reference value.** The code does not change after creation. Deactivate the value, create a new one and choose it on the records concerned.

**Payroll calculates nothing.** Check that the payroll rules are confirmed (Settings → Payroll rules) and that employees are active with a salary and a currency.

---

## 10. Acceptance before going live

Use the [HR / Payroll business acceptance sheet](rh-mvp-reception-metier.md): two complete runs, with reference payslips validated by an authorised person and sourced rules. QUOREICH's automated tests use fictitious rates; they prove the software works, not legal compliance.
