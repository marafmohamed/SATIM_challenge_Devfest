---
title: Roles, workspaces and bank isolation
topic: access
---
The prototype has three roles and two simulated member banks (Bank A and Bank B). Switch accounts with the workspace switcher at the top of the console.

## Operator (SATIM)
The central administrator and operations team (operator@satim.demo). Sees the consolidated network view: all banks' forecasts and alerts, the master calendar, the approval queue and the audit log. Approves or rejects events declared by banks, manages alert thresholds, and can declare network events, which are published directly when the operator submits them by hand.

## Bank admin
A member bank's administrator (ops@bank-a.demo, ops@bank-b.demo). Works in the Bank space: the bank's own forecasts, alerts and events plus the shared network calendar. Declares upcoming events for the bank, follows their approval status, and can keep an event private to the bank.

## Bank user (read-only)
A member bank's viewer (viewer@bank-a.demo, viewer@bank-b.demo). Same Bank space and data as the bank admin, but read-only: cannot declare events or change anything.

## Bank isolation
Each bank only sees its own events, its own bank-specific forecasts and alerts, and approved events of the shared network calendar. Bank A never sees Bank B's private or pending declarations or bank-specific volumes, and the reverse. The operator sees all banks but not events a bank kept private. The same rules apply to the AI assistant, which acts only with the signed-in user's permissions.

## Bank space
Bank roles use the Bank space pages: overview, forecasts, events and alerts, scoped to their bank. The audit log is only for the operator.
