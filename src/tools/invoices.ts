import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type Ctx, G, tool, page, paging, nodes, clean, preview, confirmField, extraField, dateRange, range } from "./helpers";

const STATUSES = ["draft", "awaiting_payment", "paid", "past_due", "bad_debt", "sent_not_due", "voided"] as const;

const LIST = G`query ListInvoices($first: Int, $after: String, $searchTerm: String, $filter: InvoiceFilterAttributes) {
  invoices(first: $first, after: $after, searchTerm: $searchTerm, filter: $filter) {
    nodes { id invoiceNumber subject invoiceStatus issuedDate dueDate
      amounts { total invoiceBalance paymentsTotal } client { id name email phone } }
    pageInfo { hasNextPage endCursor } totalCount } }`;

const GET = G`query GetInvoice($id: EncodedId!) {
  invoice(id: $id) {
    id invoiceNumber subject message invoiceStatus issuedDate dueDate receivedDate createdAt jobberWebUri clientHubUri dateViewedInClientHub
    amounts { subtotal discountAmount taxAmount total paymentsTotal tipsTotal invoiceBalance depositAmount }
    client { id name email phone } salesperson { id name { full } }
    lineItems(first: 100) { nodes { id name description quantity unitPrice totalPrice taxable date } }
    jobs(first: 10) { nodes { id jobNumber title } }
    paymentRecords(first: 25) { nodes { id amount entryDate adjustmentType tipAmount jobberPaymentPaymentMethod } }
    notes(first: 10) { nodes { ... on InvoiceNote { id message createdAt } } }
  } }`;

const CREATE = G`mutation CreateInvoice($input: InvoiceCreateInput!) {
  invoiceCreate(input: $input) { invoice { id invoiceNumber invoiceStatus jobberWebUri amounts { total } dueDate } userErrors { message path } } }`;
const EDIT = G`mutation EditInvoice($invoiceId: EncodedId!, $input: InvoiceEditInput!) {
  invoiceEdit(invoiceId: $invoiceId, input: $input) { invoice { id invoiceNumber subject dueDate amounts { total } } userErrors { message path } } }`;
const MARK_SENT = G`mutation MarkInvoiceSent($id: EncodedId!) {
  invoiceMarkAsSent(id: $id) { invoice { id invoiceNumber invoiceStatus } userErrors { message path } } }`;
const CLOSE = G`mutation CloseInvoice($id: EncodedId!, $input: InvoiceCloseInput!) {
  invoiceClose(id: $id, input: $input) { invoice { id invoiceNumber invoiceStatus receivedDate } userErrors { message path } } }`;
const REOPEN = G`mutation ReopenInvoice($id: EncodedId!) { invoiceReopen(id: $id) { invoice { id invoiceNumber invoiceStatus } userErrors { message path } } }`;
const UNBAD = G`mutation UnmarkBadDebt($id: EncodedId!) { invoiceUnmarkBadDebt(id: $id) { invoice { id invoiceNumber invoiceStatus } userErrors { message path } } }`;
const NOTE = G`mutation InvoiceNote($invoiceId: EncodedId!, $input: InvoiceCreateNoteInput!) {
  invoiceCreateNote(invoiceId: $invoiceId, input: $input) { invoiceNote { id message } userErrors { message path } } }`;
const SUMMARY = G`query InvoiceSummary($id: EncodedId!) {
  invoice(id: $id) { id invoiceNumber subject invoiceStatus amounts { total invoiceBalance } client { name } } }`;
const JOB_FOR_INVOICE = G`query JobForInvoice($id: EncodedId!) {
  job(id: $id) { id title client { id } property { id }
    lineItems(first: 100) { nodes { id name description quantity unitPrice taxable category linkedProductOrService { id } } } } }`;

const PAYMENTS = G`query ListPayments($first: Int, $after: String, $filter: PaymentRecordFilterAttributes) {
  paymentRecords(first: $first, after: $after, filter: $filter) {
    nodes { id amount entryDate paymentType adjustmentType details client { id name } invoice { id invoiceNumber } }
    pageInfo { hasNextPage endCursor } } }`;

const OUTSTANDING = G`query Outstanding($first: Int, $after: String, $filter: InvoiceFilterAttributes) {
  invoices(first: $first, after: $after, filter: $filter) {
    nodes { id invoiceNumber subject invoiceStatus issuedDate dueDate amounts { total invoiceBalance } client { id name email phone } }
    pageInfo { hasNextPage endCursor } } }`;

// Invoices closed as paid without a payment keep their balance. Largest balance first, so we can stop at the first zero.
const PAID_WITH_BALANCE = G`query PaidWithBalance($first: Int, $after: String) {
  invoices(first: $first, after: $after, filter: { status: paid }, sort: [{ key: INVOICE_BALANCE, direction: DESCENDING }]) {
    nodes { id invoiceNumber subject invoiceStatus issuedDate receivedDate amounts { total invoiceBalance paymentsTotal } client { id name email phone } }
    pageInfo { hasNextPage endCursor } } }`;

const lineItem = z.object({
  name: z.string(),
  description: z.string().optional(),
  quantity: z.number().default(1),
  unitPrice: z.number(),
  taxable: z.boolean().optional(),
  category: z.enum(["SERVICE", "PRODUCT"]).optional(),
  date: z.string().optional().describe("Service date, ISO"),
  productOrServiceId: z.string().optional(),
  jobLineItemId: z.string().optional(),
});

export function registerInvoices(server: McpServer, ctx: Ctx) {
  tool(server, ctx, {
    name: "jobber_list_invoices",
    title: "List invoices",
    description: "Lists invoices. Filter by status (past_due, awaiting_payment, paid, draft...), client, or issue/due dates.",
    kind: "read",
    input: { status: z.enum(STATUSES).optional(), clientId: z.string().optional(), searchTerm: z.string().optional(), dueDate: dateRange, issuedDate: dateRange, ...paging },
    run: async ({ status, clientId, searchTerm, dueDate, issuedDate, first, after }) => {
      const filter = clean({ status, clientId, dueDate: range(dueDate), issuedDate: range(issuedDate) });
      return page((await ctx.q(LIST, { first, after, searchTerm, filter: Object.keys(filter).length ? filter : undefined })).invoices);
    },
  });

  tool(server, ctx, {
    name: "jobber_get_invoice",
    title: "Invoice details",
    description: "One invoice with line items, payments received, balance, linked jobs and notes.",
    kind: "read",
    input: { invoiceId: z.string() },
    run: async ({ invoiceId }) => {
      const i = (await ctx.q(GET, { id: invoiceId })).invoice;
      if (!i) return "No invoice with that id.";
      return { ...i, lineItems: nodes(i.lineItems), jobs: nodes(i.jobs), payments: nodes(i.paymentRecords), paymentRecords: undefined, notes: nodes(i.notes) };
    },
  });

  tool(server, ctx, {
    name: "jobber_outstanding_invoices",
    title: "Who owes money (A/R aging)",
    description:
      "All unpaid invoices (past due + awaiting payment) with balance and days overdue, grouped into aging buckets. Use for collections and 'who owes me'. Also returns markedPaidWithBalance: invoices marked paid that still carry a balance, usually because no payment was recorded. They are NOT in totalOutstanding; report them separately and ask whether the money came in.",
    kind: "read",
    input: { maxInvoices: z.number().int().min(1).max(500).default(200) },
    run: async ({ maxInvoices }) => {
      const all: any[] = [];
      for (const status of ["past_due", "awaiting_payment", "sent_not_due"]) {
        let after: string | undefined;
        do {
          const p = page((await ctx.q(OUTSTANDING, { first: 50, after, filter: { status } })).invoices);
          all.push(...p.items);
          after = p.nextCursor;
        } while (after && all.length < maxInvoices);
      }
      const today = Date.now();
      const rows = all
        .filter((i) => (i.amounts?.invoiceBalance ?? 0) > 0)
        .map((i) => {
          const days = i.dueDate ? Math.floor((today - Date.parse(i.dueDate)) / 86400000) : 0;
          return { ...i, balance: i.amounts.invoiceBalance, daysOverdue: Math.max(0, days) };
        })
        .sort((a, b) => b.daysOverdue - a.daysOverdue);
      const bucket = (r: any) => (r.daysOverdue === 0 ? "current" : r.daysOverdue <= 30 ? "1-30" : r.daysOverdue <= 60 ? "31-60" : r.daysOverdue <= 90 ? "61-90" : "90+");
      const buckets: Record<string, { count: number; total: number }> = {};
      for (const r of rows) {
        const b = (buckets[bucket(r)] ??= { count: 0, total: 0 });
        b.count++;
        b.total = Math.round((b.total + r.balance) * 100) / 100;
      }
      const paid: any[] = [];
      let after: string | undefined;
      let more = false;
      do {
        const p = page((await ctx.q(PAID_WITH_BALANCE, { first: 50, after })).invoices);
        const open = p.items.filter((i: any) => (i.amounts?.invoiceBalance ?? 0) > 0);
        paid.push(...open);
        more = open.length === p.items.length && !!p.nextCursor;
        after = more ? p.nextCursor : undefined;
      } while (after && paid.length < maxInvoices);
      const sum = (list: any[]) => Math.round(list.reduce((s, i) => s + i.amounts.invoiceBalance, 0) * 100) / 100;
      return {
        totalOutstanding: sum(rows),
        buckets,
        invoices: rows.slice(0, maxInvoices),
        markedPaidWithBalance: {
          count: paid.length,
          total: sum(paid),
          incomplete: more || undefined,
          invoices: paid.slice(0, maxInvoices).map((i) => ({ ...i, balance: i.amounts.invoiceBalance })),
        },
      };
    },
  });

  tool(server, ctx, {
    name: "jobber_create_invoice",
    title: "Create invoice",
    description:
      "Creates an invoice. Easiest: pass jobId and the job's line items are copied over. Or pass clientId with your own lineItems. It's saved as a draft for the user to send from Jobber (the API can't email invoices).",
    kind: "write",
    input: {
      jobId: z.string().optional().describe("Invoice this job (copies its line items unless you pass lineItems)"),
      clientId: z.string().optional().describe("Required when there's no jobId"),
      lineItems: z.array(lineItem).optional(),
      subject: z.string().optional(),
      message: z.string().optional().describe("Message to the client on the invoice"),
      dueInDays: z.number().int().optional().describe("Net days, e.g. 30. Default 30."),
      dueDate: z.string().optional().describe("Specific due date (ISO) instead of dueInDays"),
      taxRateId: z.string().optional(),
      taxCalculation: z.enum(["EXCLUSIVE", "INCLUSIVE"]).default("EXCLUSIVE"),
      visitIds: z.array(z.string()).optional().describe("For visit-based billing: only these visits"),
      ...extraField,
    },
    run: async ({ jobId, clientId, lineItems, subject, message, dueInDays, dueDate, taxRateId, taxCalculation, visitIds, extra }) => {
      let items = lineItems?.map((l) => clean(l));
      let cid = clientId;
      if (jobId) {
        const job = (await ctx.q(JOB_FOR_INVOICE, { id: jobId })).job;
        if (!job) throw new Error("No job with that id.");
        cid ??= job.client.id;
        subject ??= job.title ?? undefined;
        if (!items?.length && !visitIds?.length)
          items = nodes(job.lineItems).map((l: any) =>
            clean({ name: l.name, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, taxable: l.taxable, category: l.category, jobLineItemId: l.id, productOrServiceId: l.linkedProductOrService?.id }),
          );
      }
      if (!cid) throw new Error("Pass jobId or clientId.");
      const input: any = clean({
        clientId: cid,
        jobIds: jobId ? [jobId] : undefined,
        visitIds,
        subject,
        message,
        lineItems: items ?? [],
        dueDetails: dueDate ? { dueDate } : { invoiceNet: dueInDays ?? 30 },
        tax: clean({ taxRateId, taxCalculationMethod: taxCalculation }),
        ...extra,
      });
      return { created: true, invoice: (await ctx.q(CREATE, { input })).invoiceCreate.invoice, note: "Saved as a draft. Review and send it from Jobber." };
    },
  });

  tool(server, ctx, {
    name: "jobber_update_invoice",
    title: "Update invoice",
    description: "Edits an invoice's subject, message, due terms, invoice number, discount or tax.",
    kind: "write",
    input: {
      invoiceId: z.string(),
      subject: z.string().optional(),
      message: z.string().optional(),
      dueInDays: z.number().int().optional(),
      dueDate: z.string().optional(),
      invoiceNumber: z.string().optional(),
      taxRateId: z.string().optional(),
      discount: z.object({ discountRate: z.number(), discountType: z.enum(["Percent", "Unit"]) }).optional(),
      ...extraField,
    },
    run: async ({ invoiceId, dueInDays, dueDate, extra, ...f }) => {
      const dueDetails = dueDate ? { dueDate } : dueInDays !== undefined ? { invoiceNet: dueInDays } : undefined;
      return (await ctx.q(EDIT, { invoiceId, input: { ...clean({ ...f, dueDetails }), ...extra } })).invoiceEdit.invoice;
    },
  });

  tool(server, ctx, {
    name: "jobber_mark_invoice_sent",
    title: "Mark invoice as sent",
    description: "Changes a draft invoice's status to sent, for when the user sent it outside Jobber. It does not email the client.",
    kind: "write",
    input: { invoiceId: z.string() },
    run: async ({ invoiceId }) => (await ctx.q(MARK_SENT, { id: invoiceId })).invoiceMarkAsSent.invoice,
  });

  tool(server, ctx, {
    name: "jobber_close_invoice",
    title: "Close, reopen or write off invoice",
    description:
      "MARK_RECEIVED closes an invoice as paid (status becomes paid) but does NOT record a payment, so the balance and payment reports don't change; to record the actual payment, the user does it in Jobber. BAD_DEBT writes it off. reopen / unmark_bad_debt undo those. Affects the books, so it needs confirmation.",
    kind: "destructive",
    input: {
      invoiceId: z.string(),
      action: z.enum(["MARK_RECEIVED", "BAD_DEBT", "reopen", "unmark_bad_debt"]),
      receivedOn: z.string().optional().describe("YYYY-MM-DD for MARK_RECEIVED; defaults to today"),
      ...confirmField,
    },
    run: async ({ invoiceId, action, receivedOn, confirm }) => {
      if (!confirm) return preview(`Invoice: ${action}`, (await ctx.q(SUMMARY, { id: invoiceId })).invoice);
      if (action === "reopen") return (await ctx.q(REOPEN, { id: invoiceId })).invoiceReopen.invoice;
      if (action === "unmark_bad_debt") return (await ctx.q(UNBAD, { id: invoiceId })).invoiceUnmarkBadDebt.invoice;
      return (await ctx.q(CLOSE, { id: invoiceId, input: clean({ closeOption: action, receivedOn }) })).invoiceClose.invoice;
    },
  });

  tool(server, ctx, {
    name: "jobber_add_invoice_note",
    title: "Add note to invoice",
    description: "Adds an internal note to an invoice (e.g. 'called, promised to pay Friday').",
    kind: "write",
    input: { invoiceId: z.string(), message: z.string() },
    run: async ({ invoiceId, message }) => (await ctx.q(NOTE, { invoiceId, input: { message } })).invoiceCreateNote.invoiceNote,
  });

  tool(server, ctx, {
    name: "jobber_list_payments",
    title: "List payments",
    description: "Payments, deposits and refunds received, filtered by client, date or payment type. Read-only: the API can't record or take payments.",
    kind: "read",
    input: {
      clientId: z.string().optional(),
      entryDate: dateRange,
      paymentType: z.enum(["CASH", "CHEQUE", "CREDIT_CARD", "BANK_TRANSFER", "MONEY_ORDER", "OTHER", "ZELLE", "CASH_APP", "PAYPAL", "VENMO", "E_TRANSFER", "ACH_BANK_PAYMENT", "JOBBER_PAYMENTS", "EPAYMENT", "CONSUMER_FINANCING"]).optional(),
      adjustmentType: z.enum(["PAYMENT", "DEPOSIT", "REFUND", "INVOICE", "CORRECTION", "INITIAL_BALANCE", "FAILED_ACH_PAYMENT", "BAD_DEBT", "VOIDED"]).optional(),
      ...paging,
    },
    run: async ({ clientId, entryDate, paymentType, adjustmentType, first, after }) => {
      const filter = clean({ clientId, entryDate: range(entryDate), paymentType, adjustmentType });
      return page((await ctx.q(PAYMENTS, { first, after, filter: Object.keys(filter).length ? filter : undefined })).paymentRecords);
    },
  });
}
