# User guide — Equipment maintenance

This guide follows the real work, in order: enable and configure the module, describe the equipment, report a problem, prepare, execute and close a work order, plan preventive maintenance, follow costs and indicators. Each step says **where to click**, **which right is required** and **what the system checks**. French version: [guide-utilisateur-maintenance.md](guide-utilisateur-maintenance.md). Technical documentation (French): [../maintenance-technique.md](../maintenance-technique.md).

> **Remember.** Nothing is pre-filled: references (symptoms, causes, reasons), calendars, task lists and accounts are entered by the company. Equipment is not created here: it comes from the register **Inventory → Master data → Equipment**. Maintenance describes it, maintains it and keeps its history.

A summary of this guide is available in the application: **Documentation** page (`/docs`), section « 13. Maintenance » (in French).

Choose the screen language in **Settings → Languages** (French or English). The whole Maintenance module is translated.

---

## 1. The module's screens

Sidebar menu **Inventory → Equipment maintenance**, laid out like every module:

| Menu entry | Address | Tabs | Purpose |
|---|---|---|---|
| Dashboard | `/maintenance` | — | Orders whose planned start has passed. |
| Transactions | `/maintenance/transactions` | Notifications, Work orders, Preventive, Planning | Every document of the module: problem reports, orders, preventive plans, schedule. `?tab=` opens a tab. |
| Master data | `/maintenance/master-data` | Functional locations, Equipment, Work centers, Classes, Task lists, Calendars | Technical structure and preparation references. |
| Reports | `/maintenance/reporting` | — | Indicators, planned and actual costs, reliability, failure Pareto, exportable list of orders. |
| Control | `/maintenance/control` | — | Late orders, untreated notifications, hour variances, segregation-of-duties state. |
| Settings | `/maintenance/settings` | — | Release, preventive, closure, posting, operating time, frozen schedule, references. |

The module must be active for the company (**Administration → Modules**). Otherwise every screen says so and no operation is accepted.

---

## 2. Who does what: rights

Rights are granted in **Settings → Roles and authorizations**. By default only the company administrator holds them all: create custom roles (technician, planner, manager) from the catalogue.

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
| `maintenance.settings` | Configure maintenance | Settings screen. |

Segregation of duties enforced by the database:
- an order's author cannot release it (setting on by default);
- a frozen schedule's author cannot approve it (when the setting requires it);
- every operation checks the right, even when called outside the screen.

---

## 3. Configure the module (Settings)

Right `maintenance.settings`. Each block is saved separately.

1. **Order release**: « An order's author cannot release it ». On by default.
2. **Preventive, closure and posting**:
   - completion checks required before technical completion;
   - default call horizon and preventive tolerance, in days;
   - post labour cost at financial closure: choose an **expense account** and an **offsetting account** (capitalised production or transfer), different from each other;
   - **account for parts consumed by orders**: empty = stock variation (default behaviour). Changing it also requires the `accounting.chart` right. An inactive or header account is refused.
3. **Availability and frozen schedule**: operating hours per working day (more than 0, at most 24), operating calendar, and « a frozen schedule must be approved by someone other than its author ».
4. **References**: symptoms, causes, damages, object parts, rejection and postponement reasons. None is pre-filled. A reference is deactivated, never deleted.

When the chart of accounts replaces an account chosen here (account replacement or chart migration), the settings follow the new account automatically. The change is recorded in the history.

---

## 4. Describe the equipment (Master data)

1. **Functional locations**: the site tree (workshop, line, station). Code, name, parent location. Excel import available.
2. **Equipment**: the list comes from the Inventory register. For each item:
   - **Describe**: functional location, parent equipment, criticality (low, medium, high), class;
   - **Sheet**: commission, install on a location, dismantle, decommission. Installations cannot overlap;
   - **History**: notifications, orders and custody movements;
   - **QR labels** (multiple selection) and **Identify**: scan or type the code to open the equipment;
   - **Import**: Excel template for locations or equipment. The template headers stay in French in both languages.
3. **Work centers**: maintenance team, headcount, hours per day, hourly rate (XOF), calendar. The hourly rate drives the labour cost.
4. **Classes**: typed characteristics (text, number, date, yes / no, list of values) inherited by the class's equipment.
5. **Task lists**: operations, planned hours, completion checks, parts. A task list is versioned: only a released version applies to an order.
6. **Calendars**: working days and dated exceptions. An exception replaces that day's hours.

---

## 5. From report to closure (Transactions)

### 5.1 Notification

Tab **Notifications**, right `maintenance.notify`. Enter the equipment, symptom, priority and description. The screen works on a phone.

The planner (`maintenance.plan`) **qualifies** it, **rejects it with a reason**, or **creates the order**. The order takes the title, priority and equipment; the notification becomes « Order created ».

### 5.2 Work order

Tab **Work orders**. Statuses: Draft → Released → In progress → Technically completed, or Cancelled (reason required).

1. **Prepare the order** (`maintenance.plan`): object, priority, planned start, operations and planned hours, planned parts with warehouse, external services. Applying a task list copies its operations, checks and parts.
2. **Request purchase**: creates a draft purchase requisition for missing parts and services not yet requested. Requires the Purchasing module and the requisition right. No duplicates.
3. **Release** (`maintenance.release`): by someone other than the author when segregation of duties is on.
4. **Execute** (`maintenance.execute`):
   - **Issue parts** from stock and **return** what was not used. Each issue creates a stock movement and, in perpetual inventory, an entry: stock credited, parts account (or stock variation) debited, with the order's analytic section;
   - **Record time** per operation or for the whole order; **reverse** a wrong time;
   - **Completion checks**: pass, or fail with a finding;
   - **Attachments** to the order (photo, report);
   - **Work finished**: final confirmation **of the chosen operation**. Each operation is finished on its own; the others stay open.
   - Operation finished with no extra time: leave the duration empty or 0 and write the reason in the note.
   - Only that operation's checks are required; technical completion verifies those of the whole order.
5. **Technical completion** (`maintenance.close`): report, cause, equipment condition (serviceable, degraded, unserviceable). It changes neither the equipment's custody nor the accounts.
6. **Financial closure** (`maintenance.financial_close`): freezes planned and actual costs. When the setting is on, it posts labour on the two chosen accounts.

Bulk actions: select several orders to release or cancel them at once. Each refusal is reported.

### 5.3 Preventive

Tab **Preventive**, right `maintenance.preventive`:
- **Strategies**: cycles (days, weeks, months, counter units) and packages;
- **Plans**: calendar-based or counter-based. For each cycle, choose the **task list**: the created order takes its operations, checks and parts. Without a task list the order is created empty and must be prepared. A task list with parts requires the **issue warehouse**;
- **Call in advance**: number of days before the due date when the order is created (empty: company setting);
- **Plan details**: click its code. It shows the next due date, the last completion, any error with "Run this plan again", and the **full call history**;
- **Edit**: name, task list, warehouse, priority, new cycles. Once the plan has been called, its start, its calculation mode and the interval of called cycles no longer change, and a called cycle can no longer be removed;
- **Suspend**: the plan creates no more orders. When resumed, only one missed due date is caught up per cycle;
- **Skip a call**: possible while the order is a draft, with a mandatory reason. The order is cancelled; a skip does not count as completed maintenance;
- **Completion date**: the day of the **last confirmed work**, not the closing day. In "from previous completion" mode, the next due date starts from that day, or from the latest counter reading up to that day;
- **Forecast**: covers 30, 90, 180 or 365 days, creates no order and uses the same calculation as the engine. "Estimated" marks an assumption;
- **Readings** (`maintenance.measure`): a counter reading can create the due preventive order, once;
- threshold **alerts**: acknowledged, converted to a notification, or dismissed.

### 5.4 Planning

Tab **Planning**:
- **Gantt** of orders; move an order with the mouse or the keyboard;
- capacity and calendar conflicts reported with their cause;
- **postponement with a reason**;
- **planned shutdowns**: group the orders that need the equipment stopped;
- **work center load**: a box reports planned hours without an active work center or without an execution day, which the load leaves out, with the orders to complete;
- **frozen schedule** (baseline): compare actual work with the approved schedule, with actual hours and working days. Approval requires `maintenance.approve_baseline`.

---

## 6. Follow up (Reports and Control)

**Reports** (`maintenance.reports`): order backlog, preventive compliance (with the number of skipped calls, left out of the rate), MTTR, MTBF, availability relative to operating time, planned and actual costs per order (parts, labour, services), Pareto of damages, causes, symptoms and object parts. An indicator without data shows « not available », never zero. Order list export (`maintenance.export`).

**Control**: late orders, untreated notifications, planned versus actual hours of closed orders, segregation-of-duties state.

---

## 7. Common messages

| Message shown (French, from the database) | Cause | What to do |
|---|---|---|
| « Droit requis : … » (right required) | Your role does not hold this right. | Ask the administrator for the right. |
| « La société active a changé : rechargez la page » | The company was changed in another tab. | Reload the page. |
| « Donnée modifiée entre-temps par un autre utilisateur » | Someone saved the same data before you. | Reload, then try again. |
| Account refused | Inactive or header account. | Choose an active postable account. |
| Release refused | You are the order's author. | Have someone else release it. |
| Technical completion refused | At least one operation without a final confirmation, or checks missing. The message names the remaining operations. | Finish every operation and enter the checks. |

Refusals from the database are not translated yet: they appear in French in both languages.

## 8. A 15-minute walkthrough

Run it in a test company with made-up data, never in a real one. You need two accounts: a planner and a second person to release orders. The times are a target for ease of use, not a pass mark.

1. **2 min.** Maintenance → Master data → Equipment. Search « broyeur » and open its record. Location, parent equipment, notifications and orders show.
2. **2 min.** Functional locations: open the site branch. The site / plant / grinding tree and its equipment are readable.
3. **2 min.** Transactions → Notifications: qualify one, then create its order. The order opens from the notification.
4. **3 min.** On the order, add at least two operations with work center and hours. The author tries to release and is refused with the reason. The second person releases.
5. **3 min.** Confirm the first operation as final, then try the technical close. It is refused because the second operation is not confirmed.
6. **2 min.** Confirm the second operation, then close technically. The order is « Technically closed »; the financial close stays separate.
7. **1 min.** Narrow the window to phone width. The main action stays visible at the bottom, nothing is cut and there is no sideways scrolling.

Write down blocking points, unclear words, useless clicks and missing fields. The French acceptance sheet (`maintenance-reception-metier.md`) has the table to fill in.
