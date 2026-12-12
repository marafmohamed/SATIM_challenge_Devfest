---
title: Roles, Users management and bank isolation
topic: access
---
The platform has four roles and five simulated member banks (Bank A through Bank E). The signed-in account determines the pages, permissions and bank scope.

## SATIM admin and operator
SATIM Administrator (`SATIM_ADMIN`) and Operator (`OPERATOR`) can see the network forecast and alerts across all five banks, the shared calendar, the approval queue and the network Audit log. Both can declare network events, review bank submissions and manage alert thresholds. SATIM Administrator also has access to Users management across the network.

## Bank admin
Bank Administrator (`BANK_ADMIN`) sees their own bank's forecasts, alerts and declarations plus the shared calendar. They can declare events, keep declarations private, manage users in their own bank and open their bank-scoped Audit log.

## Bank user (read-only)
Bank User (`BANK_USER`) can view their bank's forecasts, alerts and events and the shared calendar. Event declarations, Users and Audit are available through the appropriate administrator roles.

## Bank isolation
Each bank only sees its own events, its own bank-specific forecasts and alerts, and approved events of the shared network calendar. Bank A never sees Bank B's private or pending declarations or bank-specific volumes, and the reverse. The operator sees all banks but not events a bank kept private. The same rules apply to the AI assistant, which acts only with the signed-in user's permissions.

## Users management
Open Users to search accounts and filter by role or status. SATIM admins can manage accounts across the network. Bank admins can create and manage Bank Admin and Bank User accounts within their own bank. Authorized actions include updating account details, disabling or enabling access and resetting passwords. Account changes appear in Audit.
