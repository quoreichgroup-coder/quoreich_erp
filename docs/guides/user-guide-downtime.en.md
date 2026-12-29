# User guide: Downtime

The module shows when a machine ran, when it stopped, and why. All figures are **provisional**.

## Who does what

| Role | Can do |
|---|---|
| Opérateur (operator) | Confirm running, report a stop, record the restart and the reason |
| Chef de quart (shift lead) | Also: correct stop times, withdraw a wrong check, approve or return a shift |
| Responsable des arrêts (downtime manager) | Also: lines, stop points, reasons, shifts and rules; reopen an approved shift |

Assign these roles in Settings → Roles and permissions. To create a maintenance notification, add a Maintenance role.

## Set up (once)

In **Downtime → Master data**, in this order:

1. **Lines**: for example "Primary crushing", on one site.
2. **Stop points**: the machine you follow, its work center and its equipment.
3. **Reasons**: click "Suggest a starting list", then adapt it.
4. **Shifts**: site hours and breaks.

"Valid from" suggests today. A past date is allowed: past shifts without a check will count as "without proof".

## Every shift

1. **Downtime → Control**: at the start of the shift, click "Confirm running" on each running machine.
2. The machine stops: click "Report a stop". Leave the restart empty if it is still stopped.
3. It restarts: open the stop, enter the restart time and the reason.

**Forgotten check?** Click "Checks", enter the observed time and the reason. **Wrong check?** The shift lead withdraws it with a reason.

## Find and handle stops

- The **dashboard** shows "To do": open stops, stops without a reason, shifts to submit or approve. Each line opens the right list.
- In **Transactions**, click Open, To qualify, Closed or Cancelled. Search covers the number, line, point, equipment, notification and remark.
- Click a column title to sort or filter.
- **Several stops at once**: tick them, then set a reason, cancel or export. A stop that already has a reason is never overwritten.
- The page address keeps the view and the open stop: copy it to share it with a colleague.
- Started entries are protected: the screen asks before losing them.

Exporting needs the "export downtime" right. Every reader can print a document.

## Correct a stop

Open the stop, then "Correct the times". A reason is required. The old times stay in the history.

## Tell Maintenance

In the stop, click "Create a notification". Tick **"This is a breakdown"** only if the machine broke down: the notification starts at the stop time.
Maintenance records the end of the breakdown. If a notification already exists, link it. The links open the notification and the order.

## Read availability

| Display | Meaning |
|---|---|
| 92.5 % | All the shift time is proven |
| between 82 % and 91 % | Part of it is not proven: counted as stopped, then as running |
| Not calculable | No proof at all |

Example: a 600 min shift, 60 min stopped, 60 min without proof. At worst 480 / 600 = 80 %, at best 540 / 600 = 90 %.

**Downtime → Reports** has three tabs: by point, causes, by day. Click a figure to see its rows. Exports: Excel, CSV and PDF.

## Hand over and approve the shift

**Downtime → Transactions → Shifts** lists the shifts, their status and what is left to do.

1. **At the end of the shift**, open it, write the notes, click "Submit the shift". Before the end, "Save the notes" is enough.
2. **The next team** opens the shift and clicks "Acknowledge".
3. **The shift lead** clicks "Approve", or "Return" with a reason.

Tick several shifts to submit or acknowledge them together. Approval is done one shift at a time: it must have been read.

An approved shift keeps its figures and stops. To change them, the downtime manager clicks "Reopen" with a reason. Each approval stays readable under "Version shown".

A stop still open at the end of the shift is restarted as usual: only its part in the approved shift is frozen.

**Settings → Approval** sets three rules: someone else approves (on by default), full proof is required (on), the acknowledgement is required (off).

The general report stays provisional: it is recalculated, even for an approved shift.

## Move a machine to another line

Edit the point, pick the line and the date "On the new line since". Nothing changes before that date.

## Common messages

Refusal messages come from the database and are in French.

| Message | What to do |
|---|---|
| L'arrêt … couvre déjà une partie de cette période | Another stop covers this time: correct it, or your times |
| Le point a été constaté en marche le … | The machine was seen running: check the time, or have the check withdrawn |
| L'avis … déclare déjà une panne pendant cet arrêt | Link that notification |
| Saisie tardive refusée | Late entry refused: the limit is in Settings → Data entry |
