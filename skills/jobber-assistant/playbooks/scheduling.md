# Scheduling

## What's on the schedule

- `jobber_get_schedule` with `fromDate` / `toDate` (YYYY-MM-DD in the account's timezone). It returns visits, assessments, tasks and events in time order.
- One person's day: get their id from `jobber_list_team`, pass `assignedTo`.
- Present it by day, then time: time, client, address, what, who. Flag unassigned items and overlaps. Group by town if the user asks about routing.
- Late or overdue work: `jobber_list_visits` with `status: LATE`.

## Booking

- Assessment for a request: `jobber_schedule_assessment` with `requestId`, date, start/end time, `assignTo`.
- Extra visit on a job: `jobber_create_visit`.
- New work: see quotes-to-jobs (`jobber_create_job`).
- Internal items: `jobber_create_task` (to-dos, call-backs), `jobber_create_event` (meetings, days off).

Before booking, check the person's schedule for that day and mention conflicts.

## Changing

- Move a visit: `jobber_reschedule_visit`. Move an assessment: `jobber_schedule_assessment` with `assessmentId`.
- Change crew: `jobber_assign_visit` (it replaces the list, so include everyone who should stay).
- Mark done or not done: `jobber_update_visit` with `complete`.
- Remove: `jobber_delete_visits` (preview, then confirm).

**Jobber's API doesn't notify the client** when you move or cancel something. Always say so, and offer to draft the message ("Hi Sam, we need to move Thursday's visit to Friday at 9...").

## Rain day / sick crew member

1. `jobber_get_schedule` for the affected day (and person).
2. Propose new slots: look at the next few days' schedules for gaps, and keep each client's time of day where you can.
3. Show the plan as a table (client, old time, new time, crew). Get one yes.
4. Reschedule each, then give the list of clients to notify, with drafted messages.
