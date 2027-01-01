# Payables and general ledger tutorial

French version: [tutoriel-fournisseurs.md](tutoriel-fournisseurs.md).

For the accountant. Every step is done on screen. The amounts are examples; no legal rate is proposed.
Equivalent automated journey: `tests/e2e/parcours/152-lots-saisie-fournisseurs.spec.ts`.

## 1. Enter a batch of invoices

1. Open **Accounts payable → Transactions → Batches**, then **New batch**. Give it a clear name: "December transport".
2. **New invoice in this batch**: supplier, number, date, lines. Repeat for each invoice.
   An invoice entered elsewhere goes into the automatic batch of its month. It can change batch as long as it is not submitted.
3. **Show accounts** shows the accounts that will be debited and credited. **Batch entries** shows the whole batch and the total per account.
4. **Check batch**: nothing is recorded. Each refused invoice shows its reason.
5. **Submit batch**: the correct invoices go for approval. The others stay as drafts in the batch.

A draft or a submitted invoice changes neither the debt, nor the VAT, nor the general ledger.

## 2. Approve

Someone other than the author opens the batch, selects the invoices, then **Approve the current level**.
The entry is created at the last approval. In **General ledger → Transactions**, it quotes its entry batch.

A person who edited the invoice cannot approve it either. The administrator sets this rule in
**Settings → Approval → Who cannot approve a document**.

**Invoice submitted by mistake.** Its author selects **Recall to draft**, corrects it, then submits it again.
Approvals already given are lost. The same button exists on purchase requisitions and orders.

**Variance with the order or the receipt.** The submission is refused. Two solutions:

1. Correct the invoice.
2. Another person, authorised for the 3-way match, opens the invoice and selects **Accept the variance**. The reason is required.
   The author then submits the invoice. If the invoice is edited, the acceptance is void.

**Absent approver.** In the **Approvals** tab, select **Delegate approvals**: substitute, documents, dates, reason.
The substitute approves on behalf of the absent person, and the decision keeps both names. No other right is given: no entry, no payment.
An administrator can delegate for an approver who is already away. **Withdraw** stops the delegation at once.
The maximum duration is set in **Settings → Approval**.

**Supplier bank account.** The record only shows the last four characters. **Show** displays the full account
to people who pay or who verify bank details. **Change** always asks for the full new account.

## 3. Invoice date and posting date

- The **invoice date** sets the due date and the age of the debt.
- The **posting date** sets the period. By default, it is the invoice date.
- If the period is closed, the entry takes the first open day. The screen says so before approval.

## 4. Credit notes

| Case | Where | Effect |
|---|---|---|
| Discount or error on an invoice | Invoice panel → **Create a credit note** | Credits the accounts of the invoice, pro rata. The distribution can be changed line by line. |
| Goods sent back | Procurement → Receipts → **Return** | The stock follows, then the credit note is posted. |
| Rebate without an invoice | **Credit notes** tab → **Credit note without invoice** | Account and reason required. |

A credit note never carries a date earlier than the posting date of its invoice.

## 5. Use an advance or the balance of a credit note

- **Apply**: panel of an approved invoice of the same supplier, available credits block. The amount can be changed.
- **Refund**: **Refund** button of the credit note or the advance. The money goes into the chosen treasury account.
- A payment made before the invoice is entered as a **supplier advance**, not as a payment.

### Pay an invoice in several parts

1. **Settings → Payments → Payment terms**: create the terms, for example 30% at 0 days and 70% at 60 days.
2. Choose them on the supplier record. New invoices use them.
3. The invoice shows its instalments. A partial payment settles the oldest one first.

"30% on order" is entered as a supplier advance.

### Pay several suppliers at once

Open **Transactions → Grouped payments**.

1. **Prepare a grouped payment**: due up to, execution date, bank account.
2. Check the invoices to pay. Excluded invoices show their reason. You can exclude one, or change its amount.
3. **Submit for approval**. Another person approves or sends it back.
4. **Create the bank file**, then send it to the bank. Without a bank layout, print the transfer order and mark it as sent.
5. When the bank answers, choose **Paid** or **Rejected** for each transfer, or read its file. The entry is posted at that time.

A rejected invoice can be paid again. The file layout of each bank is set in **Settings → Payments**.

The discount is off at first. Your accountant first chooses its account and the VAT treatment.

## 6. Close the month

The general ledger close checklist reports draft invoices and those awaiting approval.
By default, it is a warning. **Settings → Unprocessed invoices at period close** lets you ignore it, inform or block.
The same setting exists on the customer side.

To leave an invoice out of the month, give it a posting date in the following month.

## 7. Check

1. **Reports → Aged payables**: the total must equal the suppliers account. Any part "waiting for transfer" is shown separately.
2. **General ledger → Control → Ledger reconciliation**: Suppliers and Supplier advances lines, zero difference expected.
3. **Reports → Withholding tax**: amounts withheld, to be declared.

## 8. Close a partly delivered order

The supplier will not deliver the rest. Open **Procurement → Transactions → Delivery follow-up**.

1. On the order, select **Close remainder**.
2. Clear the lines you still expect, if any.
3. Enter the reason, then confirm.

The remainder leaves the follow-up, the projected stock and the committed budget. What has been received can still be invoiced. The reason appears in the order details.

Does the supplier deliver after all? In **Purchase orders**, select **Reopen remainder**, then receive the goods.

Nothing was received? Cancel the order instead of closing it.

## 9. Find a document and follow an import

Open **Procurement → Transactions**.

1. Choose the tab, then type a number or a name in the search box. Accents do not matter.
2. Click the row: the document opens on the right. Copy the page address to come back to it or send it to a colleague.

For an import, open the **Import files** tab.

1. Click a counter, for example **Late** or **To clear customs**: the list shows only those files.
2. Open a file. The current step and the next action are at the top.
3. Record departure and arrival in **Tracking**, and costs in **Costs and customs**.
4. Drop the bill of lading or the invoice in **Documents**, then select **Attach**.

"Estimated" or "Planned" under a departure date means the actual departure is not recorded yet.

## 10. View a supplier

Open **Suppliers**, then click a row. The sheet opens on the right: balance due, orders, imports, invoices, payments, prices and documents.

Click a number to open the document. **Edit the record** opens the entry form.

## 11. Estimate landed cost before ordering

1. In the import purchase order, choose the supplier and enter the lines.
2. Click **Estimate landed cost**.
3. Read the cost breakdown and the landed unit cost. If the estimate is incomplete, the screen names what is missing.

The estimate is not saved. The import file calculates the actual cost later.

## 12. Follow the alerts

The bell reports a late order, a late shipment, a missing required document and an invoice to pay. Click the alert to open the document. It closes when its cause is gone.

Settings: **Procurement → Settings → Controls and follow-up**, and **Payables → Settings**. A blank delay turns the alert off.

## 13. Buy by the box, store by the piece

1. **Inventory → Master data**: open the item and add the "Box" unit with its number of pieces.
2. **Procurement → Master data**: choose the **supplier unit** and enter the price per box.
3. In the order, choose the item. The unit and the box price are filled in. The equivalent in pieces is shown.
4. On receipt, count in boxes or in pieces.
5. The invoice takes the boxes and the box price. The total matches the supplier's.

## 14. Classify an import for customs

1. Open the import file, **Costs and customs** tab.
2. Choose the category of each item. The screen names the items without one.
3. Add the estimated duties to the file. They stay estimates and never enter stock cost.
4. When the receipt arrives, choose **Enter actual** and type the total paid.

## 15. Send the order to the supplier

1. Once: **Procurement → Settings → Email**, switch sending on and give the address that receives replies.
2. Open the approved order, then **Prepare the email**. The PDF is created if it is missing.
3. Check the recipient and the text, then send.

The history stays under the order. An "uncertain" email may have left: ask the supplier before sending again.

## 16. Sign a contract with a supplier

1. **Procurement → Transactions → Contracts**, then **New contract**.
2. Choose the supplier, the period and the lines with their price. The planned quantity and the amount limit are optional.
3. **Submit**. Someone else approves it.
4. An order picks up the contract price. Beyond the contract, the order says so.
5. To change a price or quantity: **Prepare an amendment**, with a reason. It is approved in turn.

The contract sheet shows what is ordered and what is left.

## 17. Read a supplier's score

1. **Accounts payable → Master data**: open the supplier, **Evaluation** tab.
2. Each criterion says where its figure comes from. No score is given under three receipts.
3. Give your opinion from 1 to 5 if you wish.

A return now asks for its cause. Only a defect or a delivery error lowers the score.

## 18. Track a container without retyping

Once, in **Procurement → Settings → International purchasing**, connect a source: Maersk, CMA CGM, Hapag-Lloyd or ShipsGo. Each line shows where to get the access key. The key is never displayed again.

1. Open the import file, **Tracking** tab. Enter the bill of lading, or the container numbers, then **Save numbers**.
2. Click **Track automatically**. QERP picks the source from the carrier on the file.
3. Steps and the expected arrival update by themselves every six hours. **Read now** forces a read.
4. **Stop tracking** keeps the steps already received.

| Status shown | What to do |
|---|---|
| Unknown reference | Check the number. QERP tries again by itself |
| Out of credit | Top up the ShipsGo account, then restart |
| Key refused | Replace the key in the settings |
| Source unreachable | Nothing. QERP tries again by itself |

ShipsGo charges one credit per tracked bill of lading, or per container without one. Later reads are free. The option **Track every new file without a click** is off at first.

A stop in an intermediate port shows **Transshipment**: the file stays in transit.

## 19. Let the supplier answer directly

Once, in **Procurement → Settings → Supplier portal**: open the portal and check its Internet address. It must open from outside the company.

1. **Invite**: supplier record, **Portal access**, then **Invite the supplier**. The message goes to the address on the record.
2. **Ask for a price**: in the sent request, **Notify by email**. The quotation reaches the comparison by itself.
3. **Process an answer**: **Transactions → Supplier answers**. Accept, or refuse with a reason the supplier will read.
4. **Process an invoice**: **Accounts payable → Transactions → Submitted invoices**, then **Create the draft invoice**. Nothing is posted at this stage.

The supplier opens the link, gets a code by email and enters. There is no account and no password. Suppliers only see their own documents.

| Situation | What to do |
|---|---|
| Lost link | **Send the invitation again** |
| Address changed on the record | Invite again: the old link no longer works |
| End of the relationship | **Close access**: current visits stop too |

A change of bank account never goes through the portal. Call the supplier, then follow the dual control.

## 20. Set up purchasing once

| Need | Where |
|---|---|
| Customs rates confirmed by your forwarder | **Purchasing → Settings → International purchasing → Customs rates by country** |
| Allocation of freight, insurance and forwarding | same tab, **Landed cost types** |
| Last shipment number already used and transport codes | same tab, **Transport mode codes** |
| Minimum number of quotations and proposed validity | **Controls and follow-up → Requests for quotation** |
| Texts of the portal invitations | **Supplier portal → Email texts** |
| Colours of the "Supplier performance" report | **Accounts payable → Settings → General** |

A company rate replaces the reference rate. Remove it and the reference applies again.
A blank email text restores the standard text. The word `{lien}` must stay in the message.

Country, currency and Incoterm are chosen from a list. The default warehouse, the supplier's terms and the account's usual VAT code are proposed: correct only what changes.

## 21. Import costs and month end

**Settings, once**: **Procurement → Settings → Controls and follow-up**.

| Setting | At first | Effect |
|---|---|---|
| Closing: receipts not invoiced | Warn | Shows goods received whose purchase is missing from expenses |
| Closing: import costs not allocated | Warn | Shows files with invoiced costs still waiting |
| Exchange rate of foreign currency receipts | Receipt date | Value of stock and of goods received not invoiced |

Ask your accountant to confirm the chosen rate before the first foreign currency receipt.

**In an import file**, **Costs and customs** tab:

1. A cost marked **no invoice** was entered by hand. Stock will go up, but no expense exists yet.
2. When the forwarder's invoice arrives, QERP asks whether it is the same cost. **Yes, keep the invoice** replaces the manual entry. Allocation waits for your answer.
3. A credit note from the forwarder lowers the cost by itself, as long as the file is not allocated.
4. **Allocate**: the date cannot be earlier than the last receipt.
5. An invoice or credit note received later appears under **Invoices and credit notes received after allocation**. Click **Allocate the adjustment**. The share still in stock goes to cost, the rest stays in expenses.
6. Closing a file with unallocated costs asks for a reason. **Reopen the file** remains possible.

**Required section**: an invoice without the required section is refused on submission, with the line number. A receipt is never blocked: it appears in **General ledger → Control → Anomalies**.

**See the entry**: open a receipt, a return or an import file. The **Journal entries** list leads to each document.
