# Quotes to jobs

## Pricing a quote

1. Find the client and property (`jobber_get_client` → properties). If the quote answers a request, get its `requestId` too.
2. Price from the price list: `jobber_list_products` with a search term for each service. Use its price and pass `productOrServiceId`. If something isn't on the list, ask for a price; never make one up. Offer `saveToProductsAndServices: true` if it'll come up again.
3. Show the draft as a table (item, qty, unit price, line total, subtotal) with any discount or deposit. Get a yes.
4. `jobber_create_quote`. It's saved as a draft.
5. Tell the user it's ready to review and send from Jobber, with the link. Offer to write the cover message.

Changes later: `jobber_get_quote` for line ids, then `jobber_update_quote` (add/edit/remove lines, message, discount, deposit).

## Following up on quotes

1. `jobber_list_quotes` with `status: awaiting_response`, and separately `changes_requested`.
2. Sort by how long they've waited (`sentAt` or `transitionedAt`). Show client, quote #, total and days waiting.
3. Offer to draft a short, friendly follow-up for each, tailored to the job. The user sends it; the API can't.
4. Log the follow-up with `jobber_add_quote_note` ("Followed up by email on ...").
5. Client declined: `jobber_archive_quote` (preview, confirm).

## Quote approved → job

1. Confirm the start date, times, who's assigned, and whether it's one-off or recurring.
2. `jobber_create_job` with `propertyId` and `quoteId`. The quote's line items are copied over and Jobber marks the quote converted.
   - Recurring: `recurrence` as an iCal rule, e.g. weekly on Tuesdays = `FREQ=WEEKLY;BYDAY=TU`, every 2 weeks = `FREQ=WEEKLY;INTERVAL=2;BYDAY=TU`. Pair it with `durationValue` / `durationUnits` for how long the contract runs.
   - Billing: `invoicingType` FIXED_PRICE (one price) or VISIT_BASED (bill per visit); `invoicingSchedule` ON_COMPLETION, PER_VISIT or PERIODIC.
3. Report the job number, first visit date, total and link.

The quote isn't "approved" through the API; the client approves it in Jobber, or the user marks it there. A job can still be created from a quote in any status if the user says go.
