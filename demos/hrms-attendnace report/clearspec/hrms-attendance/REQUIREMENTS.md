# Requirements: HRMS attendance rebuild (bulk entry, approvals, reports)

Status: Draft · Type: UI · Date: 2026-12-01 · Phases: 1 · Modules: none

## 1. Overview

The current bulk entry, attendance approval and attendance report screens grew piece by piece and do not share one model. Employees log time, approvers decide on it, and reports read it, but nothing guarantees that reports only show decided data. The rebuild makes one chain: log (draft) → submit → approve → report.

Restate:
- Outcome: employees log weekly time in a Tempo-style board; a manager or admin approves whole weeks; reports and Excel exports read approved attendance only.
- User: employees (log), managers (people they report to), admin/HR (everything).
- Why now: the three parts drifted apart and cannot be trusted together.
- Success: (to confirm)
- Constraint: every permission is enforced on the server; no data is lost on reject, failed save or half-finished approval.
- Out of scope: (to confirm)

## 2. Context

- Repo: empty project folder. No existing stack or design system to reuse.
- Prior art:
  - Tempo Timesheets · submit a period, reviewer approves or rejects, rejected goes back to the user to edit and resubmit; approved periods lock and can be reopened by a reviewer · take the weekly submit and reopen ideas · [Tempo approvals](https://help.tempo.io/timesheets/latest/timesheet-approvals). Reports in Tempo are not reliably approved-only, which is the gap this rebuild closes.
  - Harvest · weekly approval locks time; only admins can unlock an approved week · [Harvest](https://support.getharvest.com/hc/en-us/articles/360048181832).
  - ClickTime · one approver per employee, approved can be undone, only rejected or open sheets are editable · [ClickTime](https://support.clicktime.com/hc/en-us/articles/115002507226).
  - SAP SuccessFactors · balances checked only at request time, so a balance can go negative at approval · [SAP](https://userapps.support.sap.com/sap/support/knowledge/en/2561366).
- Hard problems in this domain: two approvers acting at once; employee resubmits while approver is reviewing; leave or comp-off balance changed between submit and approve; reporting line changes with weeks pending; correcting a week after it is approved; migration of in-flight data.

## 3. Users and roles

| Role | Who | Can | Cannot |
|---|---|---|---|
| Employee | any staff member | log, save, submit own time; see own attendance and submission status | approve anything, including own; see others' hours |
| Manager | whoever people report to (not a separate role) | approve or reject weeks of direct reports; see them in reports | decide weeks of non-reports |
| Admin / HR | HR staff | decide any pending week; handle people without a manager and managers' own weeks; full reports and exports; settings; override attendance (logged) | |

## Decisions

| ID | Decision | Answer | Provenance | Why |
|---|---|---|---|---|
| D-1 | Core chain | log → approve → report; reports show approved only | own | stated in brief |
