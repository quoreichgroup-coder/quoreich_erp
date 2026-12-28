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
4. **Confirm** the minutes, yield and scrap of each operation.
5. **Receive into stock** the finished product, in one or more receipts, at the planned unit cost.
6. **Technically complete**, then **Close**. The variance between the actual cost and the received value goes to stock for the part still on hand. The rest stays in expenses.

Cancelling requires a reason. It is refused once a component has been issued or an operation confirmed.

## Availability at release

The check follows **Inventory → Settings → Processing → Availability check**: off, warn or block.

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
- An order closed with a variance may cause the period's inventory closing to be refused. The fix is planned in lot 2.
