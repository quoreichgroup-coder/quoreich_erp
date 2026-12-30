# General ledger tutorial: a complete fiscal year on a synthetic case

French version: [tutoriel-grand-livre.md](tutoriel-grand-livre.md).

This tutorial follows a fictitious company, from the day it is created to the opening of its second fiscal year. Each step is
played automatically by the Playwright journey `tests/e2e/tutoriel/grand-livre.spec.ts`. The journey also captures the screen
at each step. The detailed user guide is `user-guide-general-ledger.en.md`.

## 1. The case

| Item | Value |
|---|---|
| Company | "Tutoriel GL &lt;timestamp&gt;", XOF, time zone Africa/Ouagadougou |
| Users | an administrator (creates the company, validates, closes) and an accountant (enters), invited by code |
| Framework | revised SYSCOHADA, applied by the administrator |
| Fiscal year | 2025, 12 months, open |
| Takeover | trial balance of the former software at 31/12/2024 |

Numbers are written short. The company uses 8 characters (length proposed at creation): `521` is saved as `52100000`.
See the [account numbering tutorial](tutorial-account-numbering.en.md).

Opening trial balance taken over (CSV file, separator `;`):

| Account | Name | Debit | Credit |
|---|---|---:|---:|
| 521 | Banques (banks) | 5,000,000 | |
| 571 | Caisse (cash) | 1,500,000 | |
| 101 | Capital social (share capital) | | 5,000,000 |
| 401 | Fournisseurs (suppliers) | | 1,500,000 |

Journal entries of fiscal year 2025, entered by the accountant:

| Date | Description | Debit | Credit | Amount |
|---|---|---|---|---:|
| 31/01/2025 | Loyer de janvier 2025 (rent for January 2025) | 6222 | 521 | 300,000 |
| 10/02/2025 | Règlement fournisseur repris (payment of the supplier balance taken over) | 401 | 521 | 1,500,000 |
| 20/02/2025 | Vente au comptant (cash sale) | 521 | 701 | 2,000,000 |

Invoices and VAT (code `TVA18`, 18%, created by the administrator; no legal rate is pre-filled):

| Date | Document | Third party | Net | VAT | Total incl. VAT |
|---|---|---|---:|---:|---:|
| 15/03/2025 | customer invoice, issued | Client Tutoriel | 1,000,000 | 180,000 | 1,180,000 |
| 10/04/2025 | supplier invoice `FF-<timestamp>`, approved | Fournisseur Tutoriel | 400,000 | 72,000 | 472,000 |

Treasury: account "Banque Tutoriel" (521) opened at 30/04/2025 with 5,200,000 (balance of 521 at that date, without an
entry). Receipt of the customer invoice on 15/05/2025 (reference `ENC-…`), payment of the supplier invoice on
20/05/2025 (`REG-…`). May statement: opening balance 5,200,000, customer deposit + 1,180,000, supplier cheque − 472,000,
account maintenance fees − 5,000 (account 631, created at step 4), closing balance 5,903,000.

Stock: item "Marchandise" (goods) in the main warehouse "MAIN", receipt of 100 units at 1,000 on 30/06/2025 (perpetual inventory, by default).

## 2. The steps

| Step | Who | Screen | What happens | Expected result |
|---|---|---|---|---|
| 1 | Administrator | `/login`, `/onboarding`, creation wizard, `/admin/modules` | Sign-up, creation of the company (4 steps), activation of General Ledger, Accounts Receivable, Accounts Payable, Treasury, Inventory Management, Reporting Centre | The modules are active |
| 2 | Administrator, then accountant | `/settings?tab=roles` → Invitations; `/onboarding` → "Join a company" | Invitation code for the « Comptable » (Accountant) role | The accountant enters the company |
| 3 | Administrator | General ledger settings → Posting, then Fiscal calendar | SYSCOHADA framework applied; fiscal year 2025 created and opened | Twelve open periods |
| 4 | Accountant, then administrator | Master data → "Add an account"; Settings → Balance takeover | Accounts 101, 6222 and 631 created; takeover prepared by the accountant, validated by the administrator | Entry `AN-20241231` posted; warning « le 401 repris ne concorde pas avec les dettes fournisseurs reprises (écart 1 500 000) » (the 401 balance taken over does not match the supplier debts taken over, difference 1,500,000) |
| 5 | Accountant | Entries → "New entry" | Three balanced entries, posted | Documents `OD-2025-000001` to `000003` |
| 6 | Administrator and accountant | `/settings?tab=tax`; Accounts payable → Settings; `/customers`, `/suppliers`; Accounts receivable and Accounts payable → Transactions; General ledger → Reports → "VAT return" | Code TVA18 created; "Purchase order required" set to "Optional" (company without the Procurement module); third parties created; customer invoice issued; supplier invoice entered and submitted by the accountant, approved by the administrator; March-April return prepared then frozen | Output VAT 180,000, input VAT 72,000, VAT due 108,000; return frozen, settlement posted to 4441 |
| 7 | Accountant | Transactions → Matching, account 401 | Automatic proposal accepted | Full matching: 1,500,000 taken over against 1,500,000 paid |
| 8 | Administrator | Treasury → Master data; Accounts receivable → "Customer receipt"; Accounts payable → "Supplier payment"; Treasury → Control | Bank account created; customer invoice received, supplier invoice paid; May statement imported: two lines matched on their own by the reference, fees posted to 631 from the line; bank reconciliation computed and validated | Bank account balance 5,903,000 = statement balance |
| 9 | Administrator | Inventory → Master data → "New item"; Inventory → Transactions → "Stock adjustment" | Item created (code assigned by the series, unit and main warehouse supplied when the company was created); receipt of 100 units at 1,000 on 30/06/2025, reason required | Perpetual inventory: entry DR 311 / CR 6031 of 100,000 |
| 10 | Administrator | Control → Anomalies; Fiscal calendar; Control → Monthly close | Three "Entered and posted by the same person" anomalies reviewed; each month: "Close the period"; if the cockpit finds a non-blocking difference (January: 401 taken over without detailed debts; January to April: the bank account only exists from 30/04; January to May: the stock only comes in on 30/06), the general ledger is refused (QG046), the difference is justified in Control → Monthly close, then the general ledger is closed | Twelve closed periods; close evidence recorded (justification from January to April) |
| 11 | Administrator | Fiscal calendar | Closing preview, close of 2025, creation and opening of 2026, opening balances statement | Result 2,395,000 (profit: 2,000,000 + 1,000,000 − 300,000 − 400,000 − 5,000 + stock variation 100,000); opening balances as in the table below |
| 12 | Administrator | General ledger → Reports → "SYSCOHADA statements (line items)" | Income statement 2025, balance sheet at 31/12/2025, cash-flow statement 2025 | Revenue (XB) 3,000,000, net result (XI) 2,395,000; cash assets (BT) 7,403,000, total assets (BZ) 7,503,000, result (CJ) 2,395,000, total liabilities (DZ) 7,503,000; opening cash (ZA) 6,500,000, closing cash (ZH) 7,403,000 = balance-sheet cash (ZK), controls at zero |
| 13 | Administrator | Accounts receivable → Transactions → "Posting"; Accounts payable → Transactions → "Posting" | General ledger batches fed by the subledgers | `LOT-VT-2025-03` (document `VT-2025-000001`), `LOT-BQ-2025-05` (`BQ-2025-000001` → `000003`), `LOT-AC-2025-04` (`AC-2025-000001`), all "Period closed" |
| 14 | Accountant, then administrator | General ledger settings → Controls: turn on approval; General ledger → Transactions → "To approve" | Three entries of January 2026 submitted by the accountant; two approved together, one rejected with a reason | The author cannot decide; two entries "Posted", the third stays a draft; approval is then turned off |
| 15 | Administrator | Every general ledger screen and tab | Display check from 360 to 1280 px | No overflow, cut text or overlap |

Expected opening balances at 01/01/2026 (checked by the journey on the response the screen receives):

| Account | Debit | Credit |
|---|---:|---:|
| 521 Banks (5,200,000 + 1,180,000 − 472,000 − 5,000) | 5,903,000 | |
| 571 Cash | 1,500,000 | |
| 311 Goods | 100,000 | |
| 101 Share capital | | 5,000,000 |
| 4441 State, VAT due (March-April settlement) | | 108,000 |
| 131 Net result: profit | | 2,395,000 |
| 411 Customers, 401 Suppliers, 4431 / 4452 VAT | cleared | cleared |
| **Total** | **7,503,000** | **7,503,000** |

## 3. Replay the tutorial

The tutorial runs on premise: browser → Java API → local PostgreSQL. It does not touch the cloud.

```bash
# 1. Isolated stack (ports 8190 for the API, 54533 for the database)
export QERP_WEB_PORT=8183 QERP_API_PORT=8190 QERP_DEV_DB_PORT=54533
docker compose -p qerp-tuto -f infra/compose.dev.yml -f tests/e2e/tutoriel/compose.tutoriel.yml up -d --build --wait postgres gotenberg api

# 2. Journey (Playwright starts the front end on 8183)
E2E_TUTORIEL=1 E2E_SUR_SITE_PORT=8183 E2E_API_URL=http://localhost:8190 \
  npx playwright test -c playwright.sur-site.config.ts --project tutoriel-grand-livre

# 3. Screenshots of each step
npx playwright show-report
```

**Reset.** Each run creates a new company and two new accounts, with the timestamp as suffix
(`TUTO_RUN` to set it). Nothing needs cleaning between two runs. To start again from an empty database:

```bash
docker compose -p qerp-tuto -f infra/compose.dev.yml -f tests/e2e/tutoriel/compose.tutoriel.yml down -v
```

## 4. Issues found by the tutorial

| # | Finding | Effect | Follow-up |
|---|---|---|---|
| A1 | "Close the period" requires the **Treasury** and **Inventory Management** modules to be active (`module_inactive`), whereas the Fixed assets and Payroll periods close without their module. | A company without these two modules can close neither a month nor the fiscal year. | **Owner's decision (20/12/2026): activate both modules**, without changing the code. The tutorial and the guide state them as a prerequisite. |
| A2 | After sign-up on premise, the screen showed "Check your email" although the account could already be used. | Misleading message, not blocking. | **Fixed**: when the server opens the session at sign-up (on premise), the screen goes straight into the application; the cloud keeps the confirmation message. The tutorial no longer signs in again. |
| A3 | The fiscal calendar (closes, preview, opening balances) was not translated into English. | French labels in the English interface. | **Fixed**: screen translated; the French labels are unchanged. |
| A4 | Without the **Reporting Centre** module, the "SYSCOHADA statements (line items)" tab showed « Modèle d'état inconnu : CR_SYSCOHADA » (unknown statement layout): the statement layouts are hidden by the module's access rule. | Misleading message; the statements, notes to the financial statements and management balances (SIG) are unavailable. | **Fixed**: the three tabs show "The “Reporting Centre” module is not active", with the activation link for the administrator. The module remains a prerequisite (the tutorial activates it). |
| A5 | The batch table (the modules' "Posting" tab) kept headers and a status in English: "Batch ID", "Entries", "Created By", "Posted". | Screen partly untranslated. | **Fixed**: headers, statuses and actions in French (« N° de lot », « Comptabilisé »). |

## 5. What the tutorial does not cover yet

- Payroll: deliberately left out of the case. QUOREICH pre-fills no legal rate; a tutorial would have to invent
  contribution rates and a tax scale, which a reader could take for real values. The journey
  `tests/e2e/parcours/95-rh-paie.spec.ts` covers payroll end to end (rules confirmed, employee, payslip approved by
  a second person, posting to the PAYROLL_* roles).
- Chart mappings: covered by their integration tests and their module journey, not yet
  chained into this case.
- Cloud mode (Supabase): **not verified**, pending a deployment that only the owner can authorise.
