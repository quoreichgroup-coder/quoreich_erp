# User guide — Equipment maintenance

This guide follows the real work, in order: enable and configure the module, describe the equipment, report a problem, prepare, execute and close a work order, plan preventive maintenance, follow costs and indicators. Each step says **where to click**, **which right is required** and **what the system checks**. French version: [guide-utilisateur-maintenance.md](guide-utilisateur-maintenance.md). Technical documentation (French): [../maintenance-technique.md](../maintenance-technique.md).

> **Remember.** Nothing is pre-filled: references (symptoms, causes, reasons), calendars, task lists and accounts are entered by the company. Equipment is not created here: it comes from the register **Inventory → Master data → Equipment**. Maintenance describes it, maintains it and keeps its history.

A summary of this guide is available in the application: **Documentation** page (`/docs`), section "13. Maintenance", in French and in English.

Choose the screen language in **Settings → Languages** (French or English). The whole Maintenance module is translated.

---

## 1. The module's screens

Sidebar menu **Inventory → Equipment maintenance**, laid out like every module:

| Menu entry | Address | Tabs | Purpose |
|---|---|---|---|
| Dashboard | `/maintenance` | — | Indicators for the month, late orders and orders on hold, trends. |
| Transactions | `/maintenance/transactions` | Notifications, Work orders, Picking, Preventive, Planning, My work, Claims | Every document of the module: problem reports, orders, preventive plans, schedule, the technician's work, warranty claims. A tab only shows with the matching right. |
| Master data | `/maintenance/master-data` | Equipment, Functional locations, Work centers, Calendars, Task lists, Classes, Crews, Warranties, Critical parts | Technical structure and preparation references. |
| Reports | `/maintenance/reporting` | Costs, Work management, Reliability, Technicians, Warranties, Orders | A period, the indicators, then one subject per tab with its charts and tables. |
| Control | `/maintenance/control` | Late orders, Unhandled notifications, Hour variances, Segregation of duties | One check per tab, with its number of cases. Every list can be sorted, filtered and exported. |
| Settings | `/maintenance/settings` | Base data, Work orders, Execution and preventive, Posting, Planning and crews, Work permits, Reliability and targets, Warranties | The company's rules, in the order you set them. |

The module must be active for the company (**Administration → Module management**). Otherwise every screen says so and no operation is accepted.

**All tables work the same way.** Each header's menu sorts, filters or hides the column. Headers can be moved and resized. Long lists have a search box and pages. On a phone, a row becomes a card.

**Layout.** On the main lists, the "Layout" button keeps the columns, their order, width, sorting and filters under a name. A layout is personal, or visible to the whole company if you have the right.

**Up to date without reloading.** When a colleague changes an order, a notification or an alert, your list updates within a few seconds. Indicators and reports follow within a minute. Your own actions show at once.

**Codes.** Numbers and codes are assigned when you save, from **Settings → Document numbering**. A code typed by hand is still accepted.

---

## 2. Who does what: rights

Rights are granted in **Settings → Roles and authorizations**. Three roles are supplied: **Technicien maintenance** (technician), **Planificateur maintenance** (planner) and **Responsable maintenance** (manager). None of them changes the module settings: that right stays with the administrator, or with a role you create from the catalogue. The **Users** tab shows each person's name and email address; the pencil corrects a name, and the change is logged.

| Right | Label | Used for |
|---|---|---|
| `maintenance.notify` | Report a maintenance problem | Create a notification (desktop or phone). |
| `maintenance.plan` | Prepare work orders | Qualify notifications, create and prepare orders, schedule, request purchases. |
| `maintenance.release` | Release work orders | Make an order executable. |
| `maintenance.execute` | Execute orders (parts and time) | Issue and return parts, record and reverse time, enter completion checks. |
| `maintenance.close` | Technical completion | Technical completion after the final confirmation of every operation. |
| `maintenance.financial_close` | Financial closure | Freeze costs and post labour. |
| `maintenance.master_data` | Manage locations and technical objects | Locations, equipment description, sheet (commission, install, dismantle, decommission), import. |
| `maintenance.engineering` | Manage task lists, bills of materials, classes, work centers | Task lists, classes and characteristics, work centers, calendars, services. |
| `maintenance.preventive` | Manage preventive maintenance | Plans, strategies, preventive scheduling runs. |
| `maintenance.measure` | Enter readings | Counter and measurement readings. |
| `maintenance.approve_baseline` | Approve a frozen schedule | Approve or reject a schedule baseline. |
| `maintenance.reports` | View costs and indicators | Reports screen (costs, reliability, indicators). |
| `maintenance.export` | Export | Excel, CSV and PDF exports. |
| `maintenance.permit_issue` | Authorize work permits | Authorize, extend and close a permit; remove an absent person's lock. |
| `maintenance.settings` | Configure maintenance | Settings screen. |

Segregation of duties enforced by the database:
- an order's author cannot release it (setting on by default);
- a frozen schedule's author cannot approve it (when the setting requires it);
- the person who prepares a work permit cannot authorize it (setting on by default);
- every operation checks the right, even when called outside the screen.

---

## 3. Configure the module (Settings)

Right `maintenance.settings`. The screen has eight tabs. Each block is saved separately, and changing tabs keeps what you have started to type.

1. **Base data**: symptoms, causes, damages, object parts, rejection, postponement and waiting reasons; notification types with the order type they suggest; times per priority. A reference is deactivated, never deleted.
2. **Work orders**:
   - "An order's author cannot release it". On by default;
   - checks before release and before technical completion: for each one, do not check, warn or block;
   - number of sub-order levels, from 1 to 5. With 1, sub-orders are off.
3. **Execution and preventive**: required completion checks, call horizon and preventive tolerance, automatic preventive run, parts issue tolerance, time entry reserved for the assigned person, labour cost posting and its timing.
4. **Posting**: labour expense account and offsetting account, account for consumed parts (empty = stock variation), and transfer of entries to the general ledger. Changing an account also requires the `accounting.chart` right. An inactive or header account is refused.
5. **Planning and crews**: operating hours per working day, operating calendar, approval of a frozen schedule by someone else, public holidays and absences.
6. **Work permits**: off by default. The switch turns them on for the company and proposes five types you can change: lockout, electrical work, hot work, work at height, confined space. Each type says whether a lock is required, its maximum duration and its precautions.
7. **Reliability and targets**: the consequences that give an asset's criticality, and the targets shown on the charts. Without a target, no judgement is shown.
8. **Warranties**: alert before a warranty ends, and time allowed for a claim.

When the chart of accounts replaces an account chosen here (account replacement or chart migration), the settings follow the new account automatically. The change is recorded in the history.

---

## 4. Describe the equipment (Master data)

1. **Functional locations**: the site tree (workshop, line, station). Excel import available. Click one to open the **location sheet**: installed equipment, open notifications and orders, plans, parts of the location itself. "Structure and parts" expands the equipment and its components down to the last level.
   - **Ten levels at most**, from the site down to the smallest location. The **Level** column shows where you are. Example: Site (1) → Workshop (2) → Line (3) → Station (4). Equipment and its parts come on top.
   - With a code structure (Settings), the code gives the level and the superior location: `KOS-BRY-L1` goes under `KOS-BRY`.
   - **Set up the structure** (Settings → Numbering → Coding structures): choose a model, **Simple** (`KOS-BRO-CR001`), **Industry** (`KOS-USN-BRO-PRI-CR001`) or **Custom**, then adjust each level: name, role, content, length, separator. The preview shows the resulting code. The form is frozen with the first location created; names and rules can still change.
   - **Role of a level**: site, plant, area, system or position. It stays the same whatever name you choose. The location says where and for which function, the equipment says which machine, the bill of materials says which parts.
   - **Machine type**: under an area or a system, choosing `CR — Crusher` suggests `CR001`, then `CR002`. The list is set in the structure.
   - **Machine outside a position**: warn (default), refuse or allow. Mobile equipment is never refused. "Only one machine per position" is optional.
   - **Attach to a structure**: older locations that already follow the form join the structure without changing their code. The screen gives the reason for the others.
   - A location can never sit under itself, even by import. To **deactivate** a location, first move or deactivate what it holds.
2. **Equipment**: the list comes from the Inventory register. For each item:
   - **Describe**: functional location, parent equipment, criticality (A · High, B · Medium, C · Low; empty: not classified), class;
   - **Sheet**: commission, install on a location, dismantle, decommission. Installations cannot overlap;
   - **Assess criticality**: one answer per consequence (safety, environment, production, cost). The highest level wins. Until it is assessed, the criticality chosen by hand still applies;
   - **Replacement value**: used to compare maintenance cost with the price of new equipment;
   - **Permit required for any work** (when the company uses permits): no order on this equipment starts without this permit;
   - **History**: notifications, orders and custody movements;
   - **QR labels** (multiple selection) and **Identify**: scan or type the code to open the equipment;
   - **Import**: Excel template for locations or equipment. The template headers stay in French in both languages.
3. **Work centers**: maintenance team, headcount, hours per day, hourly rate (XOF), calendar. The hourly rate drives the labour cost.
4. **Classes**: typed characteristics (text, number, date, yes / no, list of values) inherited by the class's equipment.
5. **Task lists**: operations, planned hours, completion checks, parts. A task list is versioned: only a released version applies to an order.
6. **Calendars**: working days and dated exceptions. An exception replaces that day's hours.
7. **Crews**: each company defines its own rotations.
   - **Cycle**: pick a common cycle (7/7, 14/14, 21/21, 2/2, 5/2) or write your own. "7x12, 7x0" means 7 days at 12 h then 7 days off;
   - **Crew**: work center, cycle, then three dates. The **first day on** can be any day of the week. The **last day on** is the last day worked. The **next first day on** closes the rest period. Changing the last day keeps the length of the rest;
   - **Your own dates**: pick "Choose my own days on and off" in the cycle list, or change the proposed dates. The matching cycle is reused if it exists, otherwise created;
   - **Relay**: for two crews in 7/7 relay, keep the same lengths and shift the first day on by 7 days;
   - **Members or headcount**: name the people, or enter only the headcount. The headcount applies on days without an assigned member;
   - a work center **without a crew** follows its headcount and its working-day calendar.
   Maintenance only sees "absent", never the reason.
8. **Warranties**: cover for each asset, until a date or a counter value.
9. **Critical parts**: parts whose shortage stops critical equipment, with their available stock and threshold. The threshold comes from the replenishment rule in Inventory. A critical part below its threshold, or without one, shows in the bell.

---

## 5. From report to closure (Transactions)

### 5.1 Notification

Tab **Notifications**, right `maintenance.notify`. Enter the notification type, equipment, symptom, priority and description. The type says which fields are expected and suggests the order type. The screen works on a phone. Click a row to open the notification sheet, with its tabs (notification, operations, components, attachments, history) and printing. "Edit" opens a side panel: the sheet stays visible behind it.

The planner (`maintenance.plan`) **qualifies** it, **rejects it with a reason**, or **creates the order**. The order takes the title, priority and equipment; the notification becomes "Order created". The equipment can no longer change once the order exists.

**Priority**: suggested from the class of the machine, and from whether it is stopped or running. You can change it. The table is in Settings.

**Notification rejected by mistake**: reopen it with a reason. **Notification whose order is finished**: close it.

**Alert**: a reported breakdown shows in the planners' bell. It closes when the notification is handled.

Two shortcuts:
- **Emergency**: tick the emergency box in the report form, then "Report and launch the order". The company's checks still apply: if release is refused, the order stays a draft and the reason is shown;
- **Work already done**: a small finished job, with no parts and no cost to follow. It is recorded with its hours, without creating an order.

### 5.2 Work order

Tab **Work orders**. Statuses: Draft → Released → In progress → Technically completed, or Cancelled (reason required). An open order can also be **on hold**: the wait is added to its status.

The order sheet has a header and tabs: Operations, Components, Times, Costs and services, Relationships, Attachments, History. "Edit" opens a panel with the header, the Operations tab and the Components tab.

1. **Prepare the order** (`maintenance.plan`): object, priority, planned start, operations and planned hours, planned parts with warehouse, external services. Applying a task list copies its operations, checks and parts.
2. **Part not available**: the Components tab shows the shortage, after deducting what other released orders, sales, released production orders and Stock reservations have reserved. Blocked stock and stock in quality inspection do not count. The **Availability** column gives the state of each part: in stock, delivery on time, delivery at risk, requested, to request. The **Supply** section gives the missing quantity, the expected delivery, the purchase order and the stock of other warehouses. Two choices: **reschedule** the order to the delivery date, or **put it on hold** with the reason "Parts" and the restart date already filled in. In the order list, "Parts to follow up" shows all the orders concerned. **Settings → Work orders** says whether a shortage warns or blocks release.
   **Request purchase**: creates a draft purchase requisition for missing parts and services not yet requested. Requires the Purchasing module and the requisition right. No duplicates.
3. **Release** (`maintenance.release`): by someone other than the author when segregation of duties is on. "Release and print" prepares the job card at once. A check that blocks or warns lists what is still missing.
4. **Execute** (`maintenance.execute`):
   - **Pick list**: the storekeeper's document, see 5.3;
   - **Issue parts** from stock and **return** what was not used. Each issue creates a stock movement and, in perpetual inventory, an entry: stock credited, parts account (or stock variation) debited, with the order's analytic section;
   - **Record time** per operation or for the whole order; **reverse** a wrong time;
   - **Completion checks**: pass, or fail with a finding;
   - **Attachments** to the order (photo, report);
   - **Work finished**: final confirmation **of the chosen operation**. Each operation is finished on its own; the others stay open.
   - Operation finished with no extra time: leave the duration empty or 0 and write the reason in the note.
   - Only that operation's checks are required; technical completion verifies those of the whole order.
5. **Technical completion** (`maintenance.close`): report, cause, equipment condition (serviceable, degraded, unserviceable). It changes neither the equipment's custody nor the accounts.
6. **Financial closure** (`maintenance.financial_close`): freezes planned and actual costs. When the setting is on, it posts labour on the two chosen accounts.

7. **Sub-orders**: split a large job. The full cost counts each order once. The parent order is completed after its sub-orders.

**Put on hold** (order menu, right `maintenance.plan` or `maintenance.execute`): say why an order is not moving.
- Choose the reason (parts, equipment shutdown, contractor, labour, safety) and, if useful, the expected restart and a note. Reasons are managed in **Settings → Base data**, type "Waiting reason"; five usual reasons are created with the first wait;
- time and parts can still be recorded. Only **technical closing** waits until work resumes;
- **Resume work** ends the wait. Changing the reason starts a new one, so each reason keeps its own days;
- the order list has the **On hold** filter, the dashboard shows the number of orders, and **Reports → Work management** shows the days by reason.

**Reopen the order** (right `maintenance.close`): a technically completed order goes back to "In progress", with a reason.
- Possible until financial closing. The report is kept, and you complete it at the next closing;
- the notification closed with the order reopens only if you tick the box;
- a breakdown still open is flagged at closure: give the restart time (the rule can warn, refuse or do nothing);
- for extra work, **add an operation**. A sub-order reopens after its superior order;
- for a preventive order, the completion date is updated at the new closing. The following calls do not change.

**Logical relationships** between orders (tab **Relationships**, right `maintenance.plan`):
- **Finish → start**: the successor starts when the predecessor is finished. **Start → start**: it may start as soon as the predecessor has started. Add a lag in days if needed;
- enter the relationship in the tab, or draw it in the Gantt: drag from the circle at the end of a bar to the row of the other order;
- a relationship **blocks nothing** and **moves nothing** by itself. An order planned too early is flagged on its sheet, in the Gantt and in the conflicts;
- **Realign successors** shows the new dates before applying them. A postponement reason is asked for. An order already started does not move;
- a loop is refused.

Bulk actions: tick several orders to release, cancel or export them, or to prepare a single pick list. Each refusal is reported.

### 5.3 Pick list and parts movements

The pick list gathers the parts to take from stock, by warehouse and by bin.

1. Tab **Picking**: it lists every order that is **released or in progress** and waiting for parts, with the stock status. Click **Prepare**, or tick several orders (50 at most) then **Prepare the list**. The **Pick list** button of an order opens the same list.
2. Choose a warehouse if the parts come from several. Each line gives the bin, the quantity to pick and the stock. "Short by" marks insufficient stock.
3. **Print** the list (PDF) or export it (Excel, CSV). It has signature boxes "Picked by" and "Received by".
4. After picking, correct the issued quantity if needed, then click **Issue from stock** (`maintenance.execute`). A refused order stays on screen with its reason; the others are served.

**Unplanned issue** (consumable, forgotten spare part): tab **Picking** or the order menu, button **Unplanned issue**. Choose the open order, the warehouse, the items and quantities, then write the reason. The order carries the cost. If the item was already planned, what was still planned is served first. For workshop consumables without a specific job, open a standing order (for example "Workshop consumables, January") and issue the items to it.

To correct an issue, open **Picking**, tab **Recent issues**: the whole issue is ticked, untick what stays out. In the order, tab **Components**, part **Parts movements**, the same button ticks only the chosen line.

- **Cancel issue**: data entry mistake. The parts go back to the same bin, with the same batch, serial number and cost. One reason, required, for all ticked lines; they all go back, or none. A part that was not planned also leaves the order. If no work has started, the order goes back to "Released";
- **Return parts**: unused parts, even some of them. They keep their batch and serial number, and you choose the storage bin.

### 5.3 bis Who does the work

- **Technician and work center**: in **Master data → Crews**, the crew carries the work center and its members are HR employees, with their employee number and dates. A technician does not need a QERP account;
- **Assign**: the list shows "employee number, name, work center, hours already planned that day". Technicians of the work center come first;
- **Confirm**: the person is picked from the same list. The assigned person is proposed. Names are no longer typed;
- **Actual duration**: choose the start and end of the work, the duration and the date are filled in. Correct the duration if there was a break. Without start and end, type the duration;
- **By work center or by technician**: **Settings → Checks before release**. A work center on every operation is enough to manage by work center. Add the assigned person check, as a warning or a block, to manage by technician.

### 5.3 ter Work permits and lockout

Lockout means isolating the energy, applying a lock so that nobody can restore it, then checking that none is left. The permit is the written authorization to start. The order's **Permits** tab appears once the company has turned the feature on.

1. **Prepare a permit** (`maintenance.plan` or `maintenance.execute`): type, hazards, precautions, isolation points (breaker, valve…).
2. **Apply the lock** on each point, with its number, then **Confirm zero energy** (`maintenance.execute`).
3. **Authorize** until a given time (`maintenance.permit_issue`), by someone other than the preparer. The screen says what is still missing. **Extend** moves the end time, for example at shift handover.
4. Do the work. Without a valid permit, starting an operation or entering time is refused. Parts can still be issued to get ready.
5. **Remove the lock**: each person removes their own. A person in charge can remove an absent person's lock, with a reason.
6. **Close the permit**. The order cannot be completed or cancelled while a permit is open or a lock is still applied.

An order without a permit, on equipment that requires none, does not change. The permit can be printed for display on site, and the job card mentions it. QERP records the steps: it does not replace the check on site.

### 5.4 My work

The technician (`maintenance.execute`) sees the operations assigned to them, as **cards** or as **rows**. They start, issue parts, enter the checks and finish the operation. A filter separates work to start from work in progress. The same work can be done on a phone.

### 5.5 Preventive

Tab **Preventive**, right `maintenance.preventive`:
- **Strategies**: cycles (days, weeks, months, counter units) and packages;
- **Plans**: calendar-based or counter-based. For each cycle, choose the **task list**: the created order takes its operations, checks and parts. Without a task list the order is created empty and must be prepared. A task list with parts requires the **issue warehouse**. If the task list does not exist yet, **Create a task list** opens it without leaving the plan; it is released then selected (`maintenance.engineering`);
- **Call forecast**: before you save, the plan shows its next calls and the day each order will be created. You can also save it without scheduling it;
- **Call in advance**: when the order is created. Three choices: the company setting, a number of days before the due date, or an **elapsed share of the cycle** (80% of a 30-day cycle: day 24, leaving 6 days to prepare). The order is never created before the previous due date of the same cycle. The forecast shows the days left to prepare;
- **Wait until the previous order is done** (fixed schedule): only one open order at a time for each cycle, without changing the plan's dates;
- **Due date on a non-working day** (calendar plans): keep the date, move to the previous working day or move to the next one. Only the day of the work moves: the due date and the rhythm stay the same. Working days are those of the task list's **work center**: crews and their cycle, otherwise the center's calendar, with its special days and HR public holidays if the company uses them. A planned shutdown is not a rest day. The date stays if the task list has no work center, if the cycle is daily, or if no day is worked before the neighbouring due date. An order moved forward and done on that day counts as on time;
- **Group nearby due dates** (calendar plans with a fixed rhythm, at least two cycles): a number of days, 0 by default. When one cycle is due on the 10th and another on the 12th, a tolerance of 2 days or more creates **a single order on the 10th**. Work is brought forward, never delayed. An overdue date takes along those of the next few days. Each cycle keeps its own dates: the next due date does not move. The tolerance stays shorter than the shortest cycle (30 days at most) and cannot be combined with waiting for the previous order. The forecast and the plan history show each advanced cycle's own due date.
- **Cycles due on the same day**: a single order, with the task lists of each cycle;
- **Plan details**: click its code. It shows the next due date, the last completion, any error with "Run this plan again", and the **full call history**;
- **Edit**: name, task list, warehouse, priority, new cycles. Once the plan has been called, its start, its calculation mode and the interval of called cycles no longer change, and a called cycle can no longer be removed;
- **Suspend**: the plan creates no more orders. When resumed, only one missed due date is caught up per cycle;
- **Skip a call**: possible while the order is a draft, with a mandatory reason. The order is cancelled; a skip does not count as completed maintenance;
- **Completion date**: the day of the **last confirmed work**, not the closing day. In "from previous completion" mode, the next due date starts from that day, or from the latest counter reading up to that day;
- **Forecast**: covers 30, 90, 180 or 365 days, creates no order and uses the same calculation as the engine. "Estimated" marks an assumption;
- **Readings** (`maintenance.measure`): a counter reading can create the due preventive order, once;
- threshold **alerts**: acknowledged, converted to a notification, or dismissed.

### 5.6 Planning

Tab **Planning**:
- **Gantt** of orders; move an order with the mouse or the keyboard. The timeline shows a calendar period: week, month, quarter or half-year. "Previous period" and "Next period" add the neighbouring period and keep the current one;
- **below the Gantt**, the Resources tab gives the load and capacity of each work center per day, then of each technician when you expand the work center. The expanded work center also shows which rotation it follows. Each crew shows its periods there: blue band "Work", hatched band "Rest". A technician who is off that day carries a letter: R rest, F holiday, A absent;
- on a rest day, planned hours stay visible in red: work is planned on a person who is not there;
- the **Indicators** tab gives orders, hours, load rate and shutdowns;
- **Week**: available, planned, completed, actual and added hours per day; who works when, with overloads; what was planned and is not completed; postponement reasons. The load target is set in Settings, Reliability;
- **load table**: sorted and filtered like the others. A work center opens its load over time and the operations behind it;
- **load calculation**: **remaining** hours of open orders. Confirmed hours and completed operations no longer count. A long operation is spread over the working days of the rotation, from its planned day to the end of the order. Without its own day, it starts when the order starts. Example: 40 h for one person at 12 h per day give 12, 12, 12 and 4 h. With two people, the daily load doubles;
- what does not fit before the end of the order stays on the last working day, as an **overload**;
- orders whose end date has passed are counted separately, as **late**, until they are rescheduled;
- capacity and calendar conflicts reported with their cause;
- **postponement with a reason**;
- **planned shutdowns**: group the orders that need the equipment stopped;
- **load colours**: blue = underloaded (below 80%), green = normal (80 to 100%), red = overloaded (above 100%). The figure is always written. Each company sets the 80% floor: target "Planned weekly load, at least (%)". Common reference: plan 100% of available hours, less (65 to 75%) when emergencies are frequent;
- **orders not done in the week**: nothing moves silently. The **Week** tab lists them under "Planned and not completed". If the order end is not past, its remaining hours spread from today. If it is past, they count as "late" until a new date is set, with a postponement reason;
- **work center load**: a box reports remaining hours without an active work center, or on an order without dates, which the load leaves out, with the orders to complete;
- **frozen schedule** (baseline): compare actual work with the approved schedule, with actual hours and working days. Approval requires `maintenance.approve_baseline`.

### 5.7 Warranty claims

On equipment under warranty, create the claim from the order. The lines come from the actual costs, according to the cover, and can be changed before sending. Then follow the guarantor's answer, the amount granted and the return of the part. Stock is not affected.

---

## 6. Follow up (Reports and Control)

**Reports** (`maintenance.reports`), one tab per subject:
- **Costs**: planned and actual per order (parts, labour, services), from planned to actual, cost against replacement value;
- **Work management**: backlog in weeks of work, schedule compliance, share of planned work, days waiting by reason;
- **Reliability**: MTTR, MTBF, availability relative to operating time, equipment stopped the longest, criticality matrix, Pareto of damages, causes, symptoms and object parts;
- **Technicians**: hours recorded per person;
- **Warranties**: cover and claims;
- **Orders**: the list, exportable with `maintenance.export`.

Preventive compliance counts skipped calls separately. An indicator without data shows "not available", never zero. A target entered in the settings appears on the chart.

**Control**: late orders, untreated notifications, planned versus actual hours of closed orders, open permits with their locks (when the company uses them), segregation-of-duties state.

### 6.1 Exchanges with other modules

| Module | What Maintenance sends or reads |
|---|---|
| Inventory | Part issues, returns and cancellations at average cost; parts of released orders are reserved in the projection and in replenishment. |
| Purchasing | Draft purchase requisition from the order; purchase order dates and receipts are read for part availability. Cancelling an order does not cancel its purchase requisitions: tell Purchasing. |
| Payables | An approved service invoice moves from the order's **committed** to its **actual** cost. |
| General ledger | Issued parts and, if enabled, labour, with the order's analytic section. Reconciliation in Control. |
| HR | Employee numbers, crews, approved leave and public holidays, deducted from capacity. |
| Downtime | A breakdown reported in production creates or suggests a notification, by class of the machine. It never creates an order. The restart gives the end of the breakdown. The equipment sheet shows its latest stops. |
| Inventory | The available stock and threshold of a critical part are those of Inventory. A unit registered as equipment is not consumed as a part. |
| Production | Manufacturing operations cite the Maintenance work centers. |

**Committed**: what is still to be received (parts) or invoiced (services). Financial closing waits until committed is zero.

---

## 7. Common messages

| Message shown (French, from the database) | Cause | What to do |
|---|---|---|
| « Droit requis : … » (right required) | Your role does not hold this right. | Ask the administrator for the right. |
| « La société active a changé : rechargez la page » | The company was changed in another tab. | Reload the page. |
| « Donnée modifiée entre-temps par un autre utilisateur » | Someone saved the same data before you. | Reload, then try again. |
| Account refused | Inactive or header account. | Choose an active postable account. |
| Release refused | You are the order's author. | Have someone else release it. |
| Technical completion refused: order on hold | The wait is not ended. | Click "Resume work", then close. |
| Reopening refused | Financial closing is done, or the superior order is closed. | Create a new order, or reopen the superior order first. |
| « Travail interdit : … » (work not allowed) | The permit is missing, not authorized or expired, or a lock is already removed. | Open the order's Permits tab and complete the missing step. |
| Completion or cancellation refused: permit | A permit is open or a lock is still applied. | Remove the locks, close the permit, then try again. |
| Technical completion refused | At least one operation without a final confirmation, or checks missing. The message names the remaining operations. | Finish every operation and enter the checks. |

Refusals from the database are not translated yet: they appear in French in both languages.

## 8. A 15-minute walkthrough

Run it in a test company with made-up data, never in a real one. You need two accounts: a planner and a second person to release orders. The times are a target for ease of use, not a pass mark.

1. **2 min.** Maintenance → Master data → Equipment. Search "broyeur" and open its record. Location, parent equipment, notifications and orders show.
2. **2 min.** Functional locations: open the site branch. The site / plant / grinding tree and its equipment are readable.
3. **2 min.** Transactions → Notifications: qualify one, then create its order. The order opens from the notification.
4. **3 min.** On the order, add at least two operations with work center and hours. The author tries to release and is refused with the reason. The second person releases.
5. **3 min.** Confirm the first operation as final, then try the technical close. It is refused because the second operation is not confirmed.
6. **2 min.** Confirm the second operation, then close technically. The order is "Technically completed"; the financial close stays separate.
7. **1 min.** Narrow the window to phone width. The main action stays visible at the bottom, nothing is cut and there is no sideways scrolling.

Write down blocking points, unclear words, useless clicks and missing fields. The French acceptance sheet (`maintenance-reception-metier.md`) has the table to fill in.
