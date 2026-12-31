# User guide — General ledger

This guide follows the accountant's real work, in order:
1. set up the company;
2. take over the opening balances;
3. enter and check entries;
4. match open items;
5. close the month;
6. file the VAT return;
7. produce the statements;
8. close the fiscal year.

Each step says **where to click**, **who can do it** and **what the system checks**.

French version: [guide-utilisateur-grand-livre.md](guide-utilisateur-grand-livre.md). Technical reference (IT team, in French): [48-grand-livre-scope-freeze-audit.md](../audit-erp/48-grand-livre-scope-freeze-audit.md), sections 9 to 20.

> **Remember.**
> - The ledger is never corrected by deleting: a posted entry is **reversed**.
> - The database makes every check, on screen and through the on-premise API alike.
> - Rules are company settings, each with its own right, and each can be switched off. None is hard-coded.
> - No VAT rate is pre-filled.

The screen language is chosen in **Settings → Languages** (French or English). Every general ledger screen is translated.

*Version of 20 December 2026: lots GL-1 to GL-9 (V360 to V369, PRs #69, #71 and #73), not merged and not deployed to the cloud on that date.*

---

## 1. The module's screens

Menu **Accounting and finance → General ledger**:

| Menu entry | Address | Tabs |
|---|---|---|
| Dashboard | `/journal` | Recent entries, piece and journal, entry form. |
| Transactions | `/journal/transactions` | Subledgers · Manual entries · Reversals · Matching · Recurring entries and reversals |
| Master data | `/journal/master-data` | Chart of accounts, chart quality check, chart export and import. |
| Charts and frameworks | `/journal/charts` | Frameworks · Quality rules · Import · Mappings · Migration |
| Reports | `/journal/reporting` | Trial balance · General ledger · Income statement · Balance sheet · SYSCOHADA statements (line items) · Notes to the financial statements · VAT return |
| Control | `/journal/control` | Anomalies · Ledger reconciliation · Integrity · Audit trail · Monthly close · Periods · Entry simulator |
| Settings | `/journal/settings` | Posting · Controls · Journals and numbering · Fiscal calendar · Balance takeover · Currency · Printing |

Each tab has its own address (`?tab=…`), which can be bookmarked.

Every list and statement exports to **CSV, Excel or PDF**. The screens work on a phone as well as on a large screen.

---

## 2. Who does what: rights

Rights are granted in **Settings → Roles and permissions**. Column "Default": system roles that hold the right from company creation. A custom role holds only the rights ticked for it.

| Right | What it allows | Default |
|---|---|---|
| `accounting.chart` | Create and edit accounts. | admin, accountant |
| `accounting.chart_admin` | Account attributes, company journals, routing sources to journals. | admin |
| `accounting.import` / `accounting.import_validate` | Prepare / validate an import (chart of accounts, balance takeover). | admin, accountant / **admin only** |
| `accounting.approve_entry` | Approve manual entries (when approval is on). | admin, accountant |
| `accounting.lettering` | Match and unmatch. | admin, accountant |
| `accounting.recurring` | Create recurring entries and reversals, and generate them. | admin, accountant |
| `accounting.transfer` | Configure how modules transfer to the ledger. | admin, accountant |
| `accounting.controls` | Control settings, anomaly review, takeover reconciliation. | admin, accountant, compliance auditor |
| `accounting.vat` | Prepare, freeze and cancel VAT returns. | admin, accountant |
| `accounting.annex` | Write the notes to the financial statements. | admin, accountant |
| `accounting.export` | Export the chart of accounts. | admin, accountant, compliance auditor |
| `periods.close` / `periods.reopen` | Close a period or a fiscal year / reopen a period. | **admin only** |
| `periods.reopen_year` | Reopen a closed fiscal year (exceptional). | **admin only** |
| `ar.opening_import` | Take over open customer invoices. | admin, accountant |

**Segregation of duties**, enforced by the database, admin included:
- the author of a manual entry does not approve it;
- the person who prepares a balance takeover does not validate it ("second person" setting, on by default). Since only admin validates by default, an accountant prepares and admin validates;
- unmatching and reopening a period need a reason, kept with its author.

---

## 3. Set up the company (once)

Follow this order.

0. **Create the company and activate the modules** — the creation wizard (name, legal name, address, language, formats,
   time zone) ends with « Terminer la configuration ». A new company has no active module: the administrator activates
   *General Ledger* in *Administration → Module management* (`/admin/modules`). Also activate *Treasury* and *Inventory Management*,
   even if you do not use them: closing a period requires them today (see § 7). Also activate *Reporting Centre*: the
   SYSCOHADA statements (balance sheet, income statement, cash-flow statement) and the annex notes depend on it.
   The accountant joins the company with an invitation code (*Settings → Roles and permissions → Invitations*).
1. **Framework and chart of accounts** — *Charts and frameworks → Frameworks*.
   - The starting chart is applied in *Settings → Posting*, box "Référentiel comptable" (not translated yet): choose revised SYSCOHADA, then apply. Only admin can do it. It never replaces an account already set.
   - *Number length* (same screen, 3 to 13 characters or free; 8 proposed to a new company): type `2442`, QERP saves `24420000`.
   - Chart already in use: "Complete the numbers of an existing chart" simulates and lists the issues, then a second person applies it. No entry is created.
   - *Master data*, account panel: "Create sub-account" proposes the next free number (`24420001`).
   - An analytic rule targets the start of a number: write `605`, not `60500000`.
   - Your own chart is imported in the *Import* tab: Excel or CSV, columns recognised automatically. A second person validates.
   - *Master data* flags accounts outside the chart, misclassified or duplicated.
2. **Fiscal calendar** — *Settings → Fiscal calendar*.
   - Create the fiscal year and open it. The months are generated.
   - The first year lasts 1 to 18 months; the next ones last 12 months, with no gap.
3. **Posting accounts** — *Settings → Posting*.
   - Each role (customers 411, suppliers 401, sales, purchases, VAT, bank…) points to a company account.
   - A role without an active account **refuses** the module's operation and names the missing account. Nothing is skipped silently.
4. **Journals** — *Settings → Journals and numbering*.
   - The reference journals are VT, AC, BQ, PA and OD.
   - You can create your own journals (e.g. BQ2 for a second bank) and route a source to them, for example receipts to BQ2.
   - Each journal has its own numbering `CODE-YYYY-NNNNNN`, with no gap.
   - A used journal can be deactivated but not deleted.
5. **Controls** — *Settings → Controls*.
   - Approval of manual entries: off by default, with an optional threshold.
   - Anomaly thresholds.
   - Whether the close cockpit blocks: on by default.

---

## 4. Take over the opening balances

*Settings → Balance takeover.* Rights: `accounting.import` to prepare, `accounting.import_validate` to validate.

1. Download the **Template (balance-sheet accounts)**: it is pre-filled with your balance-sheet accounts.
2. Fill in Account, Label, Debit and Credit, or a signed balance.
3. Choose the **balance date**: the **day before** the first fiscal year opened in QUOREICH, e.g. 31/12/2025 for a year opened on 01/01/2026.
4. Import the file, then click **Prepare the takeover**. Each line is checked (unknown account, inactive account, income or expense account, unreadable amount). The balance must be even.
5. **Another person** clicks **Validate**.
   - The system posts **one** entry `AN-YYYYMMDD` in journal OD.
   - It counts in no period flow, only in balances.

**Wrong takeover.** On the validated takeover, click **Reverse** and give a reason (right `accounting.import_validate`).
- The reversal is dated the same day as the takeover: no fiscal year is touched.
- The takeover becomes "cancelled".
- Prepare and validate a new takeover.

**Reconciliation with the supplier debts taken over (V369).** The card under the takeover compares, payables account by payables account:
- account 401 as taken over in the ledger;
- the total of the supplier invoices taken over in *Accounts payable → Debt takeover*, at the same date or the next day.

The setting "Check at validation" (right `accounting.controls`) has three values:

| Value | Effect |
|---|---|
| **Warn** (default) | Validation goes through and shows the gap. |
| **Block validation** | "Validate" stays greyed out while a gap exists. |
| **Off** | No check. |

Debt batches dated otherwise are listed: correct one of the two takeovers.

The takeover screen proposes the balance takeover date itself. It refuses any other date than that one or the next day (company setting, on by default).

**Customer receivables (V543).** *Accounts receivable → Transactions → Opening receivables* (right `ar.opening_import`).
- The file holds one line per unpaid invoice: customer, number, dates, amount due.
- One line in error refuses the whole file; the faulty lines are listed.
- Invoices keep their original number. No entry is posted: account 411 comes from the balance takeover.
- The same reconciliation card compares 411 with the invoices taken over.
- The batch can be cancelled as long as no invoice is settled.

---

## 5. Enter and check entries

### Manual entry

*Dashboard → New entry*, or *Transactions → Manual entries*.

- Enter the date, the description and the lines. One column appears per active analytic axis.
- The entry is saved in **one operation**. A double click or a network cut creates no duplicate: the system returns the entry already created, with no error message.
- Possible refusals, with the database's message:
  - unbalanced entry;
  - closed period;
  - account inactive, a heading, or reserved for automatic entries;
  - required analytic section missing.
- **If approval is on**, the entry becomes "to approve". Another person holding `accounting.approve_entry` approves it, which posts it, or rejects it with a reason. A rejected entry becomes an editable draft again.

**Import entries**: Transactions → "Entry import" (right `accounting.import`). The file accepts two optional columns:
- **Journal**: journal code; empty = OD. One piece carries one journal.
- **Analytic section**: section code, or `AXIS/CODE` when the code exists on several axes; separate several sections with `|`.

### Module entries

Sales, purchasing, treasury, stock, payroll and fixed assets post their own entries.

- *Transactions → Subledgers* lists them by journal.
- A module can be set to **transfer on demand** (*Settings → Posting*, right `accounting.transfer`). Its entries then wait in a batch until the transfer.

### Correct

Open the entry and click **Reverse**. From *Manual entries*, you can also select several entries, with a reason.

- The reversal is dated today.
- The original entry keeps its number and becomes "reversed".
- *Reversals* lists the entries corrected this way.

### Recurring entries, provisions, accruals, prepaid expenses

*Transactions → Recurring entries and reversals* (right `accounting.recurring`).

1. Create a **template**: lines, frequency (once, monthly, quarterly, yearly), day, start, end, automatic reversal.
2. Choose a date and click **Simulate**: the list of entries to generate appears, nothing is written.
3. Click **Generate**: all or nothing, no duplicate even if you run it again.
4. Reversals are posted on the 1st of the next month.

### Pieces

A piece opens from any statement (link to the entry). It can be printed and accepts attachments.

---

## 6. Match open items

*Transactions → Matching* (right `accounting.lettering`).

An account can be matched if it carries the "Reconcilable" attribute or a role with open items: customers, suppliers, advances, accruals, expense reports, salaries.

1. Choose the account. The unmatched lines appear.
2. Tick at least one debit and one credit, then click **Match the selection**.
   - **Full** match if debit = credit: upper-case code (AA, AB…).
   - **Partial** match otherwise: lower-case code, the remainder is shown.
3. **Proposals**: debits and credits of the same amount, oldest first. "Match all proposals" handles them in one go.
4. **Unmatch**: choose the group and give a mandatory reason. The history is kept.

**Position as at** shows the open items at any past date.

Limit: an entry line does not carry the third party. Check the third party before matching a proposal.

---

## 7. Close the month

*Control → Monthly close.*

> **Prerequisite.** **Close the period** closes the modules in order: Sales, Purchasing, Inventory, Receivables,
> Payables, Treasury, Fixed assets, Payroll, then the general ledger. The *Treasury* and *Inventory Management* modules
> must be active, otherwise the database refuses (« activez le module … »).

For the chosen period, 7 checks are **computed**, never ticked by hand:
1. subledger modules closed;
2. transfers to the ledger done;
3. no draft and no entry awaiting approval;
4. anomalies reviewed;
5. audit trail integrity;
6. subledger reconciliation;
7. balanced trial balance.

- **Blocking** (critical anomaly, failed integrity, unbalanced trial balance): the close is refused.
- **Warning**: click **Justify the exceptions** (right `periods.close`, text required), then **Close the general ledger**. A justification serves one close only.
- Depending on the modules, two more checks appear: receipts not invoiced and import costs not allocated (ignore, inform, warn or block, in the Procurement settings).
- Each close keeps a **snapshot** of the checks, with the justification, the author and the time (*Close evidence*).

Enforced order: subledger modules first, the ledger last.

Reopening needs `periods.reopen` and a reason. It is done from the fiscal calendar.

---

## 8. File the VAT return

*Reports → VAT return* (right `accounting.vat`).

1. Choose the period, by default the previous month. The system computes from the documents, per VAT code:
   - output VAT (customer invoices and credit notes);
   - input VAT (supplier invoices and credit notes, expense reports);
   - credit carried forward;
   - VAT due or credit to carry forward.
2. **Reconciliation with the ledger**: the VAT accounts are compared with the return. Entries not explained by a document are listed, for example a manual adjustment.
3. Click **Freeze the return**, or **Freeze and post the settlement** when the settlement entry is on. If a gap exists, a justification is required.
   - The frozen return is archived with its SHA-256 fingerprint.
   - Freezing posts the **settlement** entry: DR 4431 / CR 4452, balance to 4441 (VAT due) or 4449 (credit). A company setting can switch this entry off.
4. **Check** recomputes and compares with the archive. **Cancel** needs a reason; only the latest return can be cancelled, and its settlement is reversed.

**VAT on receipt (V544).** In *Settings → VAT codes*, a code can be "on receipt", with a holding account. The invoice's VAT waits there; each settlement moves its share to output or input VAT, and the return of the settlement's month includes it. The "VAT on receipt still pending" card lists the invoices concerned. A code's basis is frozen once used.

Limits:
- VAT on an advance is not computed when it is received;
- expense reports, treasury lines and invoices taken over at opening: VAT at invoice only;
- no electronic filing;
- the official form and accounts 4441 / 4449 must be validated by your chartered accountant.

---

## 9. Produce the statements

*Reports*, each in CSV, Excel or PDF:

| Statement | Content |
|---|---|
| **Trial balance** | Six columns: opening, movements, closing. |
| **General ledger** | Per account, with the balance brought forward. |
| **Income statement, Balance sheet** | SYSCOHADA format. A line item opens into accounts, an account into entries, an entry into its piece. |
| **SYSCOHADA statements (line items)** | Income statement, balance sheet and cash-flow statement, with its controls. |
| **Notes to the financial statements** | Computed tables and written comments (right `accounting.annex`). |

*Control* completes the statements:
- **Anomalies** to review;
- **Ledger reconciliation**: customers, suppliers and other subledgers compared with the ledger;
- **Integrity**: SHA-256 chain of the audit trail;
- **Audit trail**;
- **Entry simulator**.

---

## 10. Close the fiscal year

*Settings → Fiscal calendar.*

1. Every period of every module must be closed. No draft may remain in the year.
2. **Closing preview** shows revenue, expenses, the result, periods still open, drafts and missing roles.
3. **Close the fiscal year**: afterwards, only an exceptional reopening allows a correction.
   - An entry `CLO-<year>` clears the income and expense accounts to 131 (profit) or 139 (loss).
   - No opening entry: balance-sheet balances carry forward by themselves.
4. **Opening balances statement**: printed for the next year.
5. **Reopen the fiscal year** (right `periods.reopen_year`, reason required), for an error found after the close:
   - only the last closed year can be reopened, by another person than the one who closed it (setting, on by default);
   - the result entry is reversed; months stay closed, and each one is then reopened with its own reason;
   - the new close is numbered `CLO-<year>-2`.

The Treasury and Inventory modules must be active to close.

---

## 11. Frequent error messages

| Code | Meaning | What to do |
|---|---|---|
| QG001 | Posting account missing or inactive. | *Settings → Posting*, set the named role. |
| QG003 | Period closed for this module. | Date in an open period, or have the period reopened (reason). |
| QG043 | Approval by the author refused. | Have another person approve. |
| QG044 | Balance takeover refused: date, balance, second person or blocking reconciliation. | Read the message, correct the file or the debt takeover. |
| QG045 | Matching refused. | One account, debit and credit, reconcilable account. |
| QG046 | Monthly close refused. | Fix the blocking check, or justify the warning. |
| QG047 | Invalid recurring template. | Balance the template, choose active, postable accounts. |
| QG048 | Journal refused: code taken, or journal still used by a routing. | Change the code, or remove the routing. |
| QG049 | VAT return refused. | Period ended, no overlap; justification if a gap exists. |
