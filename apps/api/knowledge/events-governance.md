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
- Withdrawn: an authorized user took the event out of the calendar and forecast inputs. The event record and history remain available to authorized users.
- Private (bank only): the bank kept the event for itself; it is not reviewed or shared, and other banks and the operator do not see it.
Events declared by hand by the operator are published directly. Declarations prepared by the AI always go through human review.

## Approval (operator)
The operator opens Events, then the Approvals tab, checks the declaration and its estimated effect on the forecast, and clicks Approve event or Reject (a reason is required). An approved event triggers a forecast update. The AI assistant cannot approve or reject events.

## History and traceability
Event lifecycle changes record the actor, time, status changes and available comments. Open an event to see its history. SATIM roles can see the network Audit log and bank admins can see their own bank's entries.

## Timing check (is there a quieter date or time?)

When declaring an event, bank admins and the operator can ask whether a nearby window would be quieter: the **Check timing** button in the Declare event form, or a question in the Ask AI chat ("is there a better date for this?").

- The platform compares the chosen window with the same duration moved up to 3 days earlier or later, and, for events of 12 hours or less, with morning, afternoon and evening starts on the same day.
- For each window it runs the forecast model twice, with and without the event, and counts the **expected volume peak hours** on the event's channels (plus 2 hours on each side). It also names other events in that window, such as a payday or a match.
- Up to 2 windows are suggested, only when they are clearly quieter: at least 2 fewer peak hours and at least a quarter fewer. Otherwise it says the chosen window is already among the quietest nearby.
- It is a **hypothetical estimate**: nothing is saved, no forecast run is stored and no alert is raised. It is only useful when the date is flexible; many campaigns (AADL deadlines, salary days) have fixed dates.
- Choosing a suggestion only changes the dates in the form. The user still reviews and submits the event, and bank events still go to operator approval.
- The result names the main reasons the forecast model gives for the chosen window's peaks (for example payday payouts, or the weekday and time of day), and says whether the forecast model or the built-in fallback engine produced it. If the model is too slow or drops out partway, the check says it is unavailable instead of mixing results.

## Peak risk of a saved event

In the Ask AI chat, the operator (or a bank admin, for their own bank's events) can ask about a saved event: "what is the peak risk of the AADL event?" or "is this pending event risky?". The assistant runs the same what-if as the timing check on the event's dates and answers with the expected volume peak hours the event is estimated to add, the total on its channels, the main reasons and any clearly quieter nearby window. It is a hypothetical estimate: nothing is saved, and it never approves or rejects. The operator still decides in Events → Approvals and can share a quieter window with the declaring bank.
- Timing checks use the trained model when served and report when the built-in fallback engine produced the result.
