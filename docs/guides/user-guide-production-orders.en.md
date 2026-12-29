# User guide: production orders

French version: [guide-utilisateur-ordres-de-fabrication.md](guide-utilisateur-ordres-de-fabrication.md). Refusals sent by the database are in French.

## Permissions

| Action | Permission |
|---|---|
| View orders | any Production permission |
| Create, edit, convert, release, cancel | `production.order` |
| Report production, issue, return, confirm, receive, cancel a receipt | `production.execute` |
| Technical completion and its cancellation, closing, work in progress | `production.close` |
| Export lists | `production.export` |

Three standard roles exist. Assign them in **Settings → Roles and permissions**.

| Role | Can | Cannot |
|---|---|---|
| Production operator (« Opérateur de production ») | view, report production | create, close, export |
| Production planner (« Planificateur de production ») | prepare technical records, create and release orders, publish the plan, export | approve, report, close |
| Production manager (« Responsable de production ») | the full cycle, including approval and closing | change the settings |

Settings stay with the administrator.

## The dashboard

- Each figure opens the list of the same rows: to release, in progress, late, missing components, to close, records to approve.
- **Work in progress to date** also tells whether the last finished month is posted.
- **Late orders** gives the delay in days and opens each order.
- The chart compares orders finished on time and late over six months. An order without a required date is not judged.

## The Transactions tabs

**Orders**, **Planning** (forecasts, master schedule, conversion), **Approvals** and **Posting** (work in progress and transfer to the general ledger).

## Finish a simple order in two steps

1. Open the order in **Production → Transactions → Orders**, then **Release**.
2. **Report production.** The remaining quantity, planned minutes, component issue and product receipt are proposed. Change what differs, then **Save production**.

Everything is saved together. If one part is refused, nothing is saved. The button stays blocked when a component is missing, and the screen names that component.

For a partial production, reduce the yield. A report finishes every operation. To report in several steps, use **Confirm an operation**.

## The list and the order panel

- **To do**, **To close**, **Late** and **Missing components** filter the list. The search covers the number and the item.
- Select several created orders to **Release** them together. The export takes the selected orders, otherwise the whole filtered list.
- One click opens the order beside the list. The next step is the first button. Other actions are under **More actions**. On a phone, these buttons stay at the bottom of the screen.
- **PDF preview** and **Export** give the shop-floor sheet, with empty boxes for what is not entered yet.
- The **Attachments** tab takes drawings and photos. A closed or cancelled order no longer allows free deletion.

## Full cycle

1. **Create.** Use **Production → Transactions → Orders → New order**, or **Planning → Master schedule conversion** to convert one or more requirements.
2. **Release.** Hourly rates and the planned cost are frozen. Components not yet issued are reserved for the order.
   Before the release, **Edit** changes the quantity, dates and warehouses.
3. **Issue all** takes the rest of each component. **Issue components** lets you correct the quantities and choose a batch.
4. **Confirm an operation**: the minutes, yield and scrap of each operation. With automatic consumption, the last operation issues the components of both yield and scrap. Example: 90 good and 10 scrapped issue the components of 100 pieces.
5. **Receive into stock** the finished product, in one or more receipts, at the planned unit cost.
   **Cancel receipt**, in the Movements tab, takes the product out again with a reason.
6. **Technical completion**, then **Close**. Before closing, **Cancel technical completion** releases the order again, with a reason. The variance between the actual cost and the received value goes to stock for this order's parts still on hand, in every warehouse. The rest stays in expenses.

The closing date cannot be earlier than the order's last fact, or the product's last stock movement.

Cancelling requires a reason. It is refused once a component has been issued or an operation confirmed.

## Availability at release

The check follows **Inventory → Settings → Processing → Availability check**: off, warn or block.

## Replenishment

A released order counts in projected stock. An order that is only created does not.

- Components still to issue are reserved in the issue warehouse.
- The quantity still to receive is expected in the receipt warehouse, less confirmed scrap. It is late once the end date has passed.
- **Inventory → Master data → Replenishment** shows how much of the expected quantity is in production.
- **Technical completion** or cancellation removes the order from the calculation.
- Do not reserve the components of a released order by hand: they would count twice.

**Procurement → Settings → Controls and follow-up** can turn this calculation off. It is on by default. QERP does not propose production orders yet.

## Component without average cost

A component never received with a price counts as 0. The order shows it before the release. Receive it into stock with its price, then release.

**Production → Settings → Component without average cost at release** sets the rule: do not check, warn (default) or block the release.

- **Released despite the warning.** The planned cost stays frozen. The product enters stock undervalued until the order is closed.
- **Component issued at a cost of 0.** The actual cost is undervalued too. The order shows it, even once closed.

## Entry checks

- **Working hours.** Tick **Enter start and end times** to place the work in time, in site time. Minutes are calculated, and you can take out a break. Only the minutes count in the cost.
  **Production → Settings → Require start and end times** makes them mandatory. It is off by default. A confirmation saved without hours cannot be completed: reverse it, then enter it again.
- **Date.** A future date is refused. A month whose Inventory is closed is refused, even for minutes only.
- **Quantity.** An operation cannot process more than the good parts of the previous one. The last one cannot exceed the order and its tolerance.
- **Reversal.** Start with the last operation. It also cancels the components issued and the product received by that confirmation.
- **Automatic receipt.** **Production → Settings → Automatic receipt of the finished product** pre-selects the receipt at the final confirmation. It is off by default.

**Production → Settings** groups the rules in cards. Each card asks for a reason and saves on its own. Leaving the page with unsaved input asks for confirmation.

**Production → Settings** lets you accept future dates and turn off the quantity check.

## Month end

1. Close the completed orders.
2. In the **Posting** tab, choose the month, then post it. The entry is dated on the last day and reversed the next day.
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

- A released order cannot be edited.
- The list shows the 500 most recent orders and says so. Use the search to find an older order.
