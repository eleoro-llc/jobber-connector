# Client intake

Turn an email, voicemail transcript, web form, business card or spreadsheet into clean Jobber records.

## One client

1. Pull out: first/last name or company, phones (type: mobile/home/work), emails, service address, billing address if different, what they want, how they heard about the business.
2. `jobber_find_duplicate_clients` with the name and email. Also `jobber_search_clients` with the phone number or street if you have one.
   - Match found: show it and ask whether to use it. If the new info adds a phone, email or property, offer `jobber_update_client` / `jobber_add_property`.
3. Show the user a short summary of the new client and get a yes.
4. `jobber_create_client`. Put the service address in `propertyAddress`. Add `tags` and `leadSource` when known.
5. If they asked for work: `jobber_create_request` with a short title and the request in their own words in `details`. Offer to book the assessment (see scheduling).
6. Reply with the client name, what was created and the Jobber link.

**Don't invent data.** Missing email or phone stays missing. Ask only for what's needed to proceed (a name, and an address if work is requested).

## A list of clients (import or clean-up)

1. Read the list and normalize it: split names, standardize phone formats, title-case names and streets, trim spaces, split "City, ST 12345".
2. Flag rows you can't use (no name), likely duplicates within the list, and likely duplicates already in Jobber (check each with `jobber_find_duplicate_clients`; for big lists, check a sample first and tell the user).
3. Show a summary: N ready, N skipped and why, N possible duplicates. Get one yes.
4. Create them one by one. Keep going on errors. Report created / skipped / failed, with the reason for each failure.

## Updating a client

- Phone or email change: add the new one and delete the old one by id (ids from `jobber_get_client`).
- Tags: `tagsToAdd` / `tagsToDelete`.
- Notes (gate codes, dogs, preferences): `jobber_add_client_note`, pinned if it matters on every visit.
- Lost lead or moved away: `jobber_archive_client` (preview, then confirm). Jobber refuses while the client has open invoices or upcoming tasks; explain what's blocking it.
