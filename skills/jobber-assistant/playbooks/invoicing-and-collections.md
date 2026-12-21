# Invoicing and collections

## Invoice finished work

1. `jobber_list_jobs` with `status: requires_invoicing`. Also `jobber_list_visits` with `status: COMPLETED`, `invoiceStatus: UNINVOICED_ONLY` for visit-billed jobs.
2. Show the list (client, job #, what, amount uninvoiced). Ask which to invoice; "all" is fine.
3. `jobber_create_invoice` with `jobId`. The job's line items are copied. Default terms are net 30 unless the user says otherwise (`dueInDays`).
4. Invoices are saved as drafts. Tell the user to review and send them in Jobber, with the links. If they sent one some other way, `jobber_mark_invoice_sent`.

One-off invoice with no job: `jobber_create_invoice` with `clientId` and `lineItems`.

## Who owes money

1. `jobber_outstanding_invoices` gives the total outstanding, aging buckets (current, 1-30, 31-60, 61-90, 90+) and every unpaid invoice with days overdue.
2. Lead with the total and the buckets, then the oldest or biggest balances. Offer a per-client roll-up.

## Reminders

- Draft a reminder per client, firmer the older it is: friendly at 1-30 days, direct at 31-60, final notice at 60+. Include invoice #, amount, due date, and how to pay (the invoice's `clientHubUri` link if present).
- The user sends them (or you draft them in their email connector, if they have one). Log each with `jobber_add_invoice_note`.

## Paid outside Jobber / write-offs

- `jobber_close_invoice` with `MARK_RECEIVED` sets the status to paid but **doesn't record a payment**: the balance and payment reports stay as they are. Usually the user should record the payment in Jobber instead, which closes the invoice properly. Explain the difference before using it.
- `BAD_DEBT` writes off an invoice. Both need a preview and then a confirmation.
- Payments received: `jobber_list_payments` (read-only).
