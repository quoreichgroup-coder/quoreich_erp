# Post the stock closing entries

These entries start from a stock month that is already closed. Nothing is recorded until you confirm.
Screen: Inventory → Control → “Stock closing entries”. Required permission: “Post stock closing entries” (administrator only by default).
To give it to the accountant, create a custom role with this permission: it also opens read access to the Inventory module.

## Before you start

1. Finish the month's movements, then close the stock period.
2. Keep the general ledger period open: it closes last.

## Periodic inventory: the change in inventory

Under perpetual inventory, every movement already has its entry, so this part is hidden.

1. Choose the closed month, usually the last one of the fiscal year.
2. Check the opening stock (ledger) and the closing stock, account by account.
3. Click “Post the stock entry”.

Example: opening stock 9,800,000, closing stock 1,250,000.

| Account | Debit | Credit |
|---|---|---|
| 603 Change in inventory | 9,800,000 | |
| 311 Goods | | 9,800,000 |
| 311 Goods | 1,250,000 | |
| 603 Change in inventory | | 1,250,000 |

A note appears if a movement changed after the stock close. Check it before you confirm.

In Inventory → Settings → Accounting, choose what the year-end close does without this entry: ignore, warn (default) or refuse.

## Inventory write-down

An item loses value when its possible selling price falls below its book value.

1. Once, with your accountant: Settings → Posting, choose the write-down, expense and reversal accounts. QUOREICH suggests no number.
2. Enter the realisable value per unit of the items and the reason, then “Save values”.
3. Check the expense and the reversal, then “Post the adjustment”.

Example: 200 drums at 4,000, realisable at 3,500. Write-down: 100,000. If the offer rises to 3,800, the write-down becomes 40,000 and
60,000 is reversed.

- An entered value stays valid at the next closes. Clear the field to remove it.
- When an item leaves the stock, its write-down is reversed at the next adjustment.
- The stock value does not change: only the write-down account moves.
- The company can start from the selling price less a percentage of costs (Settings → Accounting). An entered value takes priority.
  A price in another currency is not used.
- Export the report to Excel, CSV or PDF for the closing file.

## Common questions

- **“Close the stock first” message.** The chosen month is not closed in Inventory.
- **Missing account.** Choose the three accounts in step 1.
- **I entered a wrong value.** Correct it and post a new adjustment: only the difference is recorded.
- **The ledger holds an unknown write-down.** It comes from a manual entry or other software. Clear it with a manual entry, otherwise it adds up.
