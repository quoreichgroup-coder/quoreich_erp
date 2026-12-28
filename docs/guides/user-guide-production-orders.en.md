# User guide: production orders

French version: [guide-utilisateur-ordres-de-fabrication.md](guide-utilisateur-ordres-de-fabrication.md). Refusals sent by the database are in French.

## Permissions

| Action | Permission |
|---|---|
| View orders | any Production permission |
| Create, convert, release, cancel | `production.order` |
| Issue, return, confirm, receive | `production.execute` |
| Technical completion, closing, work in progress | `production.close` |

Only the administrator has these permissions by default. For other users, create a role in **Settings → Roles and permissions**.

## Order cycle

1. **Create.** Use **Production → Transactions → Production orders → New order**, or the **Master schedule conversion** tab to convert one or more requirements.
2. **Release.** Hourly rates and the planned cost are frozen. Components not yet issued are reserved for the order.
3. **Issue** the components. Enter the quantity on each line.
4. **Confirm** the minutes, yield and scrap of each operation. With automatic consumption, the last operation issues the components of both yield and scrap. Example: 90 good and 10 scrapped issue the components of 100 pieces.
5. **Receive into stock** the finished product, in one or more receipts, at the planned unit cost.
6. **Technically complete**, then **Close**. The variance between the actual cost and the received value goes to stock for this order's parts still on hand, in every warehouse. The rest stays in expenses.

The closing date cannot be earlier than the order's last fact, or the product's last stock movement.

Cancelling requires a reason. It is refused once a component has been issued or an operation confirmed.

## Availability at release

The check follows **Inventory → Settings → Processing → Availability check**: off, warn or block.

## Component without average cost

A component never received with a price counts as 0. The order shows it before the release. Receive it into stock with its price, then release.

**Production → Settings → Component without average cost at release** sets the rule: do not check, warn (default) or block the release.

- **Released despite the warning.** The planned cost stays frozen. The product enters stock undervalued until the order is closed.
- **Component issued at a cost of 0.** The actual cost is undervalued too. The order shows it, even once closed.

## Entry checks

- **Date.** A future date is refused. A month whose Inventory is closed is refused, even for minutes only.
- **Quantity.** An operation cannot process more than the good parts of the previous one. The last one cannot exceed the order and its tolerance.
- **Reversal.** Start with the last operation.

**Production → Settings** lets you accept future dates and turn off the quantity check.

## Month end

1. Close the completed orders.
2. Under **Production orders**, choose the month in **Work in progress**, then post it. The entry is dated on the last day and reversed the next day.
3. If "To redo" appears, facts of the month have changed. **Cancel** with a reason, then post again.
4. Close Inventory, then the general ledger.

The general ledger close reports the orders to close and the work in progress that is missing or to redo. Set the level in **Production → Settings**: do not check, inform, warn or block.

## Batches

- **Issue.** "Automatic batch" takes the batch that expires first. You can choose another batch in stock.
- **Expired batch chosen.** It is refused when Inventory excludes expired batches from every issue. The other settings allow it.
- **Return.** Without a chosen batch, the component goes back to the batches issued for the order, latest expiry first.
- **Receipt.** Enter a batch number, or leave it empty for an automatic number.
- **Serial numbers.** A serial-tracked product cannot be produced yet.

**Reports → Batch traceability** shows the components of a batch, or the batches it went into.

## Lost connection

If an action fails because the network dropped, repeat the same entry. QERP recognises the request and does not count it twice. Check the order's movements before you reload the page: after a reload, the entry becomes a new request.

## Known limits

- A created order cannot be edited. Cancel it and create it again.
- The list shows the 200 most recent orders.
