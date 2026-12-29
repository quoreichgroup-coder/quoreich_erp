# Invoice price variance and adjustment reasons

Screen: Inventory → Settings → Accounting. Required permission: “Edit inventory settings”.

## The invoice price differs from the order

Choose once, with your accountant, where the difference goes.

| Setting | Effect |
|---|---|
| To expense (default) | Item cost stays at the order price. |
| To the stock still on hand | The cost of items still in stock follows the invoice. The share already issued stays in expense. |

Example: 100 bags ordered and received at 5,000, 40 already issued. The invoice arrives at 5,250.

- Total variance: 25,000.
- 60 bags left: 15,000 goes to stock. Their cost becomes 5,250.
- 40 bags issued: 10,000 stays in expense.

There is nothing to enter. The entry is posted when the invoice is approved. Open the invoice: the “Price variance” part shows the variance, the
share to stock, the share to expense and the entry number.

## Adjustment reasons

1. Select “Add a reason”.
2. Enter a code and a label, for example `BREAK`, “Breakage”.
3. Choose the direction: surplus, shortage, or both.
4. Choose an account if breakage must go somewhere other than inventory variation. Agree the number with your accountant.
5. Choose an analytic value if you use analytics.

Then, in Inventory → Transactions → “Stock adjustment”, choose the reason. The screen shows the account and the analytic value that will be used. You
can choose another analytic value for this adjustment.

Three settings complete the list:

- **An adjustment must use a reason from the list**: any other adjustment is refused.
- **Reason for count variances**: applied automatically when a count is validated.
- **Reason for scrapping**: applied automatically when stock is scrapped.

## Frequent questions

- **The invoice says “Inventory month closed: kept in expense”.** That month's stock no longer changes. The invoice is posted, and the variance stays in expense.
- **“Nothing left in stock”.** Everything was already issued: the whole variance is an expense.
- **The supplier corrects the price.** Record the credit note. Stock goes back down, never below the order price.
- **I cannot find my reason.** It is inactive, or it does not apply to this direction (surplus or shortage).
- **I want to delete a reason.** Deactivate it: history keeps its name.
