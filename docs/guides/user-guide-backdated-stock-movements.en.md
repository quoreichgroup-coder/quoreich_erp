# Inventory: backdated movements

A backdated movement is dated before the item's latest movement or cost change. Example: a delivery of 28 November, entered on 3 December.

## Choose the rule
Open **Inventory → Settings → Processing**, then **Backdated movements**. The right "Edit inventory settings" is required.

- **Accepted** (default): the movement is recorded on its own date.
- **Refused**: the date must be that of the item's latest movement or cost change, or later.

## What QERP does when you accept
- The issue takes the average cost of the day it is entered, not that of its date.
- Costs and entries already posted do not change.
- The quantity and value of the month of its date go down, if that month is still open.
- The monthly closing succeeds: it follows the order in which movements were entered.

Average cost example: 10 bags at 10,000 in November, 10 bags at 20,000 in December. A sale of 4 bags dated 28 November, entered in December, is issued at 15,000. The stock at the end of November is worth 100,000 − 60,000 = 40,000 for 6 bags.

## What is still refused
- A date in a closed month.
- An issue that makes the quantity of a past month-end negative.
- An issue that makes the value of a past month-end negative, when the cost has risen sharply since.

In these cases, choose a later date. If negative stock is allowed, the entry is saved, but the month cannot be closed while its month-end stock is negative.
