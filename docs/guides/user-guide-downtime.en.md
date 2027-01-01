# User guide: Downtime

The module shows when a machine ran, when it stopped, and why. Indicators are **provisional**; only a published report is **official**.

## Who does what

| Role | Can do |
|---|---|
| Opérateur (operator) | Confirm running, report a stop, record the restart and the reason |
| Chef de quart (shift lead) | Also: correct stop times, withdraw a wrong check, approve or return a shift |
| Responsable des arrêts (downtime manager) | Also: lines, stop points, reasons, shifts and rules; reopen an approved shift; publish or withdraw an official report |

Assign these roles in Settings → Roles and permissions. Telling Maintenance needs no extra role. Opening the notification or the order needs a Maintenance role.

## Set up (once)

In **Downtime → Master data**, in this order:

1. **Lines**: for example "Primary crushing", on one site.
2. **Stop points**: the machine you follow, its work center and its equipment. Tick the bottleneck box if stopping it stops the line.
3. **Reasons**: click "Suggest a starting list", then adapt it. Tick the breakdown box for machine failures.
4. **Shifts**: site hours and breaks.

"Valid from" suggests today. A past date is allowed: past shifts without a check will count as "without proof".

## Every shift

1. **Downtime → Control**: at the start of the shift, click "Confirm running" on each running machine.
2. The machine stops: click "Report a stop". Leave the restart empty if it is still stopped.
3. It restarts: open the stop, enter the restart time and the reason.

**Forgotten check?** Click "Checks", enter the observed time and the reason. **Wrong check?** The shift lead withdraws it with a reason.

## Find and handle stops

- The **dashboard** shows "To do": open stops, stops without a reason or with a duration to check, shifts to submit or approve, reports to revise. Each line opens the right list.
- In **Transactions**, click Open, To qualify, Duration to check, Closed or Cancelled. Search covers the number, line, point, equipment, notification and remark.
- Click a column title to sort or filter.
- **Several stops at once**: tick them, then set a reason, cancel or export. A stop that already has a reason is never overwritten.
- The page address keeps the view and the open stop: copy it to share it with a colleague.
- Started entries are protected: the screen asks before losing them.

Exporting needs the "export downtime" right. Every reader can print a document.

## Correct a stop

Open the stop, then "Correct the times". A reason is required. The old times stay in the history.

## Duration to check

A closed stop longer than 24 h is flagged: the restart may have been forgotten.

- The time is wrong: correct it.
- The duration is right: the shift lead clicks "Accept the duration" and gives the reason. The person who reported the stop cannot accept it.

A duration to check blocks the official report, never the shift approval.

## Tell Maintenance

**A notification tells Maintenance. It never starts any work**: they decide to qualify it, reject it or create an order.

When the reason is a breakdown, the class of the machine decides:

| Class of the machine | At first |
|---|---|
| A · High | The notification leaves by itself after 10 minutes of stop (checked every 10 minutes) |
| B · Medium | The screen suggests it |
| C · Low | No notification |
| Not classified | The screen suggests it |

- **Tell them now**: tick the box when you report the stop, or use the button in the stop.
- **A notification already exists**: an open breakdown on the same machine is reused. Otherwise, link it in the notification tab.
- **The machine restarts**: the "breakdown is over" box is ticked. Untick it if the machine runs but is still faulty. When several stops share the notification, the breakdown ends with the last one.
- **False alarm**: withdraw the notification with a reason. It does not come back for this stop. For a stop declared by someone else, you need the correction right.
- **Restart entered by mistake**: undo the restart with a reason. The stop and the breakdown reopen.
- **Corrected times**: the notification follows, as long as Maintenance has not handled it.

**Control → Gaps with Maintenance** names what the stop and its notification do not say the same way, and what to do. It also names the machines without a class.

**Settings → Maintenance notifications** changes the rule of each class, the waiting time and the tolerances. The class is set in Maintenance: equipment sheet → "Assess criticality".

**Cancel a stop**: each person cancels their own. The shift lead cancels those of others.

## Read availability

| Display | Meaning |
|---|---|
| 92.5 % | All the shift time is proven |
| between 82 % and 91 % | Part of it is not proven: counted as stopped, then as running |
| Not calculable | No proof at all |

Example: a 600 min shift, 60 min stopped, 60 min without proof. At worst 480 / 600 = 80 %, at best 540 / 600 = 90 %.

**Downtime → Reports** has four tabs: by point, by line, causes, by day. Click a figure to see its rows. Exports: Excel, CSV and PDF.

## Line availability

A line is measured by its **bottlenecks**. Two bottlenecks stopped at the same time count once.

Example: a 600 min shift. The screen stops from 14:00 to 15:00, the crusher from 14:30 to 15:30. The line stops 90 min, not 120: 510 / 600 = 85 %.

**Settings → Calculation → Stop of a line with several bottlenecks**:

- "One stopped bottleneck stops the line" (default): machines in series.
- "The line stops when all its bottlenecks are stopped": machines in parallel. In the example, 30 min.

**A line without a bottleneck is "Not calculable".** Control and the dashboard name it. Tick a bottleneck in Master data → Stop points.

The approved shift and the official report keep the line figure of their day.

## OEE (machine effectiveness)

OEE combines three rates. They come from stops and from Production confirmations.

| Rate | Calculation | Example |
|---|---|---|
| Availability | run time / required time | 420 / 480 min = 87.5% |
| Performance | planned time of all parts / run time | 350 / 420 min = 83.33% |
| Quality | planned time of good parts / planned time of all parts | 332.5 / 350 min = 95% |
| **OEE** | planned time of good parts / required time | 332.5 / 480 min = **69.27%** |

**Turn on**: Settings → Calculation → "Calculate OEE" (off at first). In Production → Settings, also make confirmation times mandatory.

**Enter**: in the production order, confirm good parts and scrap, with the start and end of the work.

**Read**: Reports, by point, by line and by day. The dashboard shows the OEE of the lines.

When there is no rate, the screen says why. **Control → OEE** lists what to correct:

| Message | What to do |
|---|---|
| Unproven time | Record that the machine runs at the start of the shift |
| N confirmations without times | Reverse the confirmation in its order, then enter it again with its times |
| No planned rate | Enter a run time in the routing |
| No parts confirmed | Confirm the order |
| Work outside shifts | Check the times, or the shift. These parts are counted in no shift |
| Work centre shared by several points | Give each machine its own work centre |
| Several bottlenecks | Read OEE by point |
| Performance above 100% | Check the planned rate. The rate stays on screen |

A confirmation that spans two shifts is shared by duration. Setup declared as a stop lowers Availability; not declared, it lowers Performance.

**OEE stays provisional.** It is in neither the approved shift nor the official report, because a confirmation can change after approval. During a shift, it looks low until parts are confirmed.

## Stops planned by Maintenance

Maintenance plans a shutdown and groups orders in it. If an order is on the equipment of a point, the shutdown appears in **Transactions → Planned stops**.

Nothing is recorded automatically. Click "Confirm the stop", then enter the actual time.

| Status | Meaning |
|---|---|
| Upcoming | The planned day is not over |
| To confirm | The day is over and no stop was reported |
| Another stop on these days | A stop already exists: open it before you confirm |
| Confirmed | The actual stop is linked to the plan |

A planned stop that did not happen is settled in Maintenance: they cancel their plan. You need access to Maintenance to see this list.

## Hand over and approve the shift

**Downtime → Transactions → Shifts** lists the shifts, their status and what is left to do.

1. **At the end of the shift**, open it, write the notes, click "Submit the shift". Before the end, "Save the notes" is enough.
2. **The next team** opens the shift and clicks "Acknowledge".
3. **The shift lead** clicks "Approve", or "Return" with a reason.

Tick several shifts to submit or acknowledge them together. Approval is done one shift at a time: it must have been read.

An approved shift keeps its figures and stops. To change them, the downtime manager clicks "Reopen" with a reason. Each approval stays readable under "Version shown".

A stop still open at the end of the shift is restarted as usual: only its part in the approved shift is frozen.

**Settings → Approval and publication** sets three rules: someone else approves (on by default), full proof is required (on), the acknowledgement is required (off).

Provisional indicators are recalculated, even for an approved shift.

## Be told by the bell

The bell, at the top of the screen, announces three delays:

| Alert | When | Closes when |
|---|---|---|
| Stop still open | 8 hours after the start, except a scheduled stop | the restart is recorded |
| Shift record to approve | 4 hours after submission | the shift is approved or returned |
| Handover not received | 4 hours after submission | the next team acknowledges, or the shift is approved |

"Open" leads to the stop or the shift. The check runs every ten minutes. "Resolve" removes the alert for the whole company without handling the delay: it does not come back for the same case.

**Settings → Alerts** changes both delays. An empty delay switches the alert off.

## Publish an official report

**Downtime → Reports → Official reports.** The report adds up the approved shifts of a site, or of a single line.

1. Click "Prepare a report". The previous month is suggested.
2. Read "To settle before publishing". Each link opens the shift or the stop.
3. Check the figures, then click "Publish the report".

The period must be over, one year at most. All shifts must be approved and no duration left to check.

- **A published report never changes**, even if a reason, a rule or a machine changes later.
- **To revise**: a shift of the report was reopened. Once that shift is approved, click "Prepare a new version" and give the reason. The number stays the same, the old version stays readable.
- **Withdraw**: for a report published by mistake. It stays readable, its number is never reused.
- **Time without proof**: the report shows "Not calculable". An official report does not estimate.

**Settings → Approval and publication** sets the duration to check (24 h by default, empty: no check) and can require someone other than the shift approver to publish.

## Move a machine to another line, or change a bottleneck

Edit the point, then the date "Change valid from". Nothing changes before that date.

## A line without shifts

**Control** names the tracked lines that have had no shift for seven days. Without shifts, no availability is calculated. Add a shift in Master data.

## Common messages

Refusal messages come from the database and are in French.

| Message | What to do |
|---|---|
| L'arrêt … couvre déjà une partie de cette période | Another stop covers this time: correct it, or your times |
| Le point a été constaté en marche le … | The machine was seen running: check the time, or have the check withdrawn |
| L'avis … déclare déjà une panne pendant cet arrêt | Link that notification |
| Les quarts ont changé depuis l'aperçu | The shifts changed since the preview: read it again, then publish |
| Des quarts ont été approuvés avant la mise à jour | Have these shifts reopened, then approved again |
| Saisie tardive refusée | Late entry refused: the limit is in Settings → Data entry |
