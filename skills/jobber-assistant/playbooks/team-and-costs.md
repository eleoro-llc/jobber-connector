# Team, timesheets, expenses and job costs

Timesheets and expenses need Jobber's Connect, Grow or Plus plan. If a tool returns nothing or a permission error, say the plan might not include it.

## Hours

- `jobber_list_timesheets` with `userId` and `startAt` range. Durations are in seconds; show hours to one decimal.
- Weekly hours per person: page through the week and total by user. Flag timers still running (`ticking`) and entries not approved.

## Expenses

- Log one: `jobber_save_expense` (title, total, date; `linkedJobId` to count it against a job; `reimbursableToId` if a crew member paid).
- Review: `jobber_list_expenses` by date range or `paymentStatus: PENDING_REIMBURSEMENT`.
- Receipts in chat: read the vendor, date and total from the photo, confirm with the user, then log it.
- Delete: `jobber_delete_expense` (preview, then confirm).

## Job profitability

- `jobber_get_job` returns `jobCosting` (revenue, cost, profit, profit %), along with line items and visits.
- Low margin? Look at the line items' unit cost versus price, and at expenses and time logged to the job.

## Team list

- `jobber_list_team` gives names, ids, emails and roles. You need the ids to assign visits.
