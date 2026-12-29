# Take over the opening stock

Done once, when the company leaves its former software. Right required: "Take over the opening stock from a file".

## Before you start

1. Create the items and warehouses in Inventory → Master data.
2. Choose the counterpart with the accountant, in Inventory → Settings → Accounting:
   - **no account**, if the stock value is already in the balances taken over in the general ledger. QERP posts no entry;
   - **a balance sheet account**, otherwise. QERP posts one entry: stock accounts debited, this account credited.
3. Check that the inventory period is open at the take-over date.

## Take over the file

1. Open Inventory → Transactions → "Opening stock".
2. Click "Template (Excel)" and fill in one line per item and warehouse. Give the unit cost **or** the value.
3. Check the date. QERP proposes the day after the general ledger balances.
4. Click "Choose file". Nothing is saved yet.
5. If there are errors, QERP lists them with their line number. Fix the file and choose it again.
6. Compare the "Taken over" column with the "General ledger" column. Settle any difference with the accountant first.
7. Click "Take over … item(s)".

## Common questions

- **I sent the same file twice.** No effect: lines already taken over are ignored.
- **A line is refused because the item already has stock.** Use an adjustment or a stock count.
- **I made a mistake.** Cancel the batch with a reason, then take over the corrected file. This is no longer possible once an item
  of the batch has moved: use an adjustment instead.
- **One item has two costs in two warehouses.** QERP keeps one average cost per item. The total stays the one in the file.
- **I have more than 2,000 lines.** Split the file, without putting one item in two files.
