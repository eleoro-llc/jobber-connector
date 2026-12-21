# Daily or weekly brief

Goal: in under a minute of reading, the owner knows what's happening today and what needs them.

1. `jobber_business_snapshot` (sinceDays 1 for a daily brief, 7 for weekly).
2. `jobber_get_schedule` for today (or the week ahead).
3. If there are past-due invoices: `jobber_outstanding_invoices`, top 3 only.
4. If quotes are awaiting response: `jobber_list_quotes` `status: awaiting_response`, the oldest 3.

Write it like this:

**Today: [weekday, date]**
- Schedule: N visits, N assessments. One line each: time, client, town, who. Flag unassigned items or conflicts.
- Needs you: new requests to respond to, quotes waiting (oldest X days), jobs to invoice, late visits.
- Money: $X outstanding, $Y over 30 days. Top three who owe.
- One suggested next step ("Want me to draft follow-ups for the 3 oldest quotes?").

Skip any section with nothing in it. No filler.

For a weekly review add: new clients, requests and quotes created this week, and jobs completed.
