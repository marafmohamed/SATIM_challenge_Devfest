---
title: Declaring events and the approval workflow
topic: events
---
## Event fields
An event has a title, a category (AADL/housing deadline, payday, Ramadan, Eid, school start, football match, ticket sales opening, national holiday, other), a start and end date and time (Algiers time), the affected payment channels (Internet, Mobile, Cards, POS, ATM), the expected impact (low, medium, high), a confidence level (confirmed, estimated, proposed), a visibility (network calendar or bank only) and a description.

## How to declare an event
1. Open Events and click New event (or Declare event in the Bank space). You can also ask the AI assistant, for example "Declare an AADL installment campaign on 19 December on internet and mobile".
2. Fill in the form, or describe the event in plain text and let the AI fill it. Missing times default to 08:00–20:00, impact to medium and confidence to estimated.
3. Check every field, change what you need, and choose the visibility.
4. Click Submit. Nothing is saved before this click, even when the AI prepared the draft.
Bank users (read-only) cannot declare events.

## Statuses
- Pending approval: a bank declared the event for the network calendar; it waits for the operator's review.
- Approved: the operator accepted it; it appears in the shared calendar and is taken into account by the forecast.
- Rejected: the operator refused it, with a mandatory comment visible in the history.
- Private (bank only): the bank kept the event for itself; it is not reviewed or shared, and other banks and the operator do not see it.
Events declared by hand by the operator are published directly. Declarations prepared by the AI always go through human review.

## Approval (operator)
The operator opens Events, then the Approvals tab, checks the declaration and its estimated effect on the forecast, and clicks Approve event or Reject (a reason is required). An approved event triggers a forecast update. The AI assistant cannot approve or reject events.

## History and traceability
Every creation, approval and rejection is recorded with who, when, the previous and new status and the comment. Open an event to see its history; the operator also sees all actions in the Audit log.
