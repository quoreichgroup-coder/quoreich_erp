# Tutorial: general ledger account numbering

French version: [tutoriel-numerotation-des-comptes.md](tutoriel-numerotation-des-comptes.md).

For the administrator and the accountant. Automated journey: `tests/e2e/tutoriel/numerotation-des-comptes.spec.ts`.

The number starts with the accounting root (`2442`). The zeros on the right leave room for subdivisions (`24420001`, `24420002`).
A department or a project does not go into the number: it is entered in the analytic axes.

## 1. New company

1. **Settings → Posting**: choose the framework. The proposed length is 8 characters; change it or choose **Free** if needed.
2. **Apply framework**: the accounts are created at the right length (`41100000`, `40100000`…).

Then type the short numbers. The account form shows the number that will be saved.
Files (chart, entries, opening balances, budget) also accept short numbers.

## 2. Company that already has a chart

In **Settings → Posting → Account numbering**:

1. Choose the new length, write the reason, then **Simulate**. Nothing is changed.
2. Correct the issues shown, then simulate again.
3. Another person opens the same screen and clicks **Apply**.

| Issue | What to do |
|---|---|
| Same number as another account (`101` and `1010`) | Deactivate or replace the duplicate account. |
| Number too long | Choose a longer length. |
| Change of line item in a statement, a note or an analytic rule | Make the account number more precise before completing it. |

The accounts, entries and balances stay the same. The old number stays in the account's history.
Heading accounts and deactivated accounts keep their number.

## 3. Create a sub-account

**General ledger → Master data**: open the account, then **Create sub-account**. QERP proposes the next free number and takes the parent's type.
Numbers ending in 0 are not proposed: they are used for headings (`24420010`).

## 4. Good to know

- A budget on `60510000` covers `60510001` and `60511000`.
- Analytic rules remain starts of numbers: write `605`, not `60500000`.
- Letters are refused by default. **Allow letters** permits `401DUP00`.
- Two accounts with the same root (`2442` and `244200`) give a warning in the chart of accounts check. It is set in **Charts and frameworks → Quality rules**.

## 5. Rights

| Right | Allows |
|---|---|
| `accounting.chart_admin` | Change the length and allow letters |
| `accounting.reclassify` | Simulate, apply or cancel a completion |
| `accounting.chart` | Create an account or a sub-account |

The second-person rule is that of the chart migration (**Charts and frameworks → Migration**).
