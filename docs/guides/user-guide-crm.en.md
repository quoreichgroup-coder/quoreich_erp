# User guide: CRM

## From opportunity to order

1. **CRM → Transactions → New**: name, contact, amount, currency, expected close date. The probability is suggested from the stage.
2. Drag the card from one stage to the next, or open the record to change the stage.
3. In the record, **Conversion** tab: choose the customer, check the lines and VAT, then convert to a quotation. The quotation uses the opportunity's currency.
4. Converting the quotation creates the order. When the order is confirmed, the opportunity moves to “Won”.

## Find an opportunity

- **Pipeline** shows stages as columns, **List** can be sorted and filtered. On a phone, the list opens first.
- Search by name, number, customer, contact or owner. Filter by state, stage, quotation and owner.
- Bulk actions: tick opportunities, then change the stage or owner, or archive. Only displayed rows are affected.
- The page address keeps the open opportunity: copy it to send it to a colleague.
- From the **Dashboard**, a figure or a stage opens the matching list.

## Reminders and control

- **Reminders and activities**: to do, overdue, done. Click the opportunity or contact to open it, then **Mark as done**.
- **CRM → Control**: who changed a role, a stage or an owner. **Export preview** shows the rows before the download.

## Lost, closed or archived opportunities

- Moving to “Lost” requires a reason.
- A won or lost opportunity is locked. **Reopen the opportunity** requires a reason and the conversion right. It is refused if the order is confirmed.
- An opportunity with a quotation cannot be deleted: archive it. It no longer counts in the totals.

## Amounts

- An agent sees the amount of their own opportunities. Others show “•••••”.
- Once a quotation exists, the amount and currency come from it.
- Totals are in the company currency. “Hidden amount” or “without an exchange rate” states what is not counted. To add a missing rate, use the currency settings.

## Forecast and results

“Reports” has three tabs. The owner filter applies to all three.

- **Forecast**: open opportunities by expected closing month and by owner. The weighted value takes the probability into account. “Past date” shows the opportunities whose date needs review.
- **Won and lost**: opportunities closed in the chosen period, win rate, lost reasons and results by owner.
- **By stage**: all opportunities that are not archived, stage by stage.

Click a row: the list opens on the opportunities it counts, with the same total. “Remove this filter” returns to the full list. CSV, Excel and PDF export the table on screen.

## Settings (CRM administrator)

**CRM → Settings → Sales rules**: win on order, quotation required to win, loss reason, colleagues' opportunities, quotation validity. Below, roles are assigned by choosing a member. One person cannot be both Agent and Manager.

**CRM → Settings → Company lists**: stages (with their probability), sources, loss reasons and activity types.

- Add, rename, reorder with the arrows, then **Save list**.
- A value already in use cannot be deleted: deactivate it. A deactivated stage stays visible while it still holds an opportunity.
- “Won” and “Lost” can only be renamed.
- Loss reasons are picked from the company list, with optional details.

Every opportunity gets a number, for example AFF-2026-00012. Its format is set in **Settings → Document numbering**.

## Contacts and customers

**CRM → Master data**: each contact has a sales rep and, when known, a customer. Without a customer, the contact is a prospect.

- **Same email**: one email belongs to one contact. The message names who already uses it. The rule can be turned off in **Sales rules**.
- **Duplicates**: “Show duplicates”, tick the records of the same person, then **Merge**. Choose the record to keep: it receives the opportunities and activities of the others.
- **New customer**: open the contact, **Propose as customer**, complete and send. The request appears in the **Customers to validate** tab.
- **Validate** (right to manage customer records): create the record, link to an existing customer, or reject with a reason. The contact's open opportunities receive that customer.
- **Change the sales rep**: tick the contacts, then **Assign to…**.
- **Anonymize**: erases the contact's name, details, notes and activity text. It cannot be undone. Opportunities remain: check their notes if the person is mentioned.

## Business cards

**CRM → Master data**:

- **My card**: your name, your company and, when HR entered them, your job title and phone are already there. Check, correct, save.
- **Share**: the other person scans the QR code with their phone camera and saves the contact. No Internet is needed. Attach the **Contact file (.vcf)** to a message.
- **Print**: the card shows its front and back. **PDF for the print shop**: 85 × 55 mm with bleed. **A4 PDF, 10 cards**: for your own printer, double-sided at 100%, flipped on the long edge. **Image**: to send it.
- **A contact's card**: open the record, then **QR code**. Notes are never included. Downloading needs the export right.
- **Scan a card**: camera, image of a QR code or .vcf file. The record opens prefilled: check it, then save. If the email is already known, open the existing record.
- **No camera**: it mostly works with Chrome on Android. On iPhone, ask for the .vcf file.
- **Settings** (CRM administrator): **CRM → Settings → Business cards** to offer cards or not, choose the information shown, set the company website, and pick the template (Classic, Modern, Elegant) and colour. The address and logo come from **Settings → Company**.

## Importing contacts

An email already used in the company is reported before sending: that line is not imported.


The “source” column must hold an active value of the list. An unknown source is reported line by line: correct the file or add the source in the settings.
