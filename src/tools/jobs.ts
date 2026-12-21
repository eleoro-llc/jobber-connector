import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  type Ctx, G, tool, page, paging, nodes, clean, preview, confirmField, extraField, dateRange, range, lineItemSchema,
} from "./helpers";

const STATUSES = ["requires_invoicing", "archived", "late", "today", "upcoming", "action_required", "on_hold", "unscheduled", "active", "expiring_within_30_days"] as const;

const LIST = G`query ListJobs($first: Int, $after: String, $searchTerm: String, $filter: JobFilterAttributes) {
  jobs(first: $first, after: $after, searchTerm: $searchTerm, filter: $filter) {
    nodes { id jobNumber title jobStatus jobType startAt endAt total uninvoicedTotal
      client { id name } property { id address { street city } } }
    pageInfo { hasNextPage endCursor } totalCount } }`;

const CLIENT_JOBS = G`query ClientJobs($id: EncodedId!, $first: Int, $after: String, $filter: JobFilterAttributes) {
  client(id: $id) { jobs(first: $first, after: $after, filter: $filter) {
    nodes { id jobNumber title jobStatus jobType startAt endAt total uninvoicedTotal property { id address { street city } } }
    pageInfo { hasNextPage endCursor } totalCount } } }`;

const GET = G`query GetJob($id: EncodedId!) {
  job(id: $id) {
    id jobNumber title instructions jobStatus jobType billingType startAt endAt completedAt createdAt jobberWebUri
    total invoicedTotal uninvoicedTotal
    jobCosting { totalRevenue totalCost profitAmount profitPercentage }
    client { id name } property { id address { street city province postalCode } }
    quote { id quoteNumber } request { id title } salesperson { id name { full } }
    lineItems(first: 100) { nodes { id name description quantity unitPrice unitCost totalPrice taxable } }
    visits(first: 25) { nodes { id title startAt endAt isComplete visitStatus assignedUsers(first: 10) { nodes { id name { full } } } } }
    invoices(first: 10) { nodes { id invoiceNumber invoiceStatus amounts { total invoiceBalance } } }
    notes(first: 10) { nodes { ... on JobNote { id message createdAt } } }
  } }`;

const CREATE = G`mutation CreateJob($input: JobCreateAttributes!) {
  jobCreate(input: $input) { job { id jobNumber title jobStatus jobberWebUri total } userErrors { message path } } }`;
const EDIT = G`mutation EditJob($jobId: EncodedId!, $input: JobEditInput!) {
  jobEdit(jobId: $jobId, input: $input) { job { id jobNumber title jobStatus } userErrors { message path } } }`;
const ADD_LINES = G`mutation AddJobLines($jobId: EncodedId!, $input: JobCreateLineItemsInput!) {
  jobCreateLineItems(jobId: $jobId, input: $input) { createdLineItems { id name } job { id total } userErrors { message path } } }`;
const EDIT_LINES = G`mutation EditJobLines($jobId: EncodedId!, $input: JobEditLineItemsInput!) {
  jobEditLineItems(jobId: $jobId, input: $input) { modifiedLineItems { id name } job { id total } userErrors { message path } } }`;
const DEL_LINES = G`mutation DeleteJobLines($jobId: EncodedId!, $input: JobDeleteLineItemsInput!) {
  jobDeleteLineItems(jobId: $jobId, input: $input) { deletedLineItems { id } job { id total } userErrors { message path } } }`;
const CLOSE = G`mutation CloseJob($jobId: EncodedId!, $input: JobCloseInput!) {
  jobClose(jobId: $jobId, input: $input) { job { id jobNumber jobStatus completedAt } userErrors { message path } } }`;
const REOPEN = G`mutation ReopenJob($jobId: EncodedId!) { jobReopen(jobId: $jobId) { job { id jobNumber jobStatus } userErrors { message path } } }`;
const NOTE = G`mutation JobNote($jobId: EncodedId!, $input: JobCreateNoteInput!) {
  jobCreateNote(jobId: $jobId, input: $input) { jobNote { id message } userErrors { message path } } }`;
const QUOTE_LINES = G`query QuoteLinesForJob($id: EncodedId!) {
  quote(id: $id) { id quoteStatus property { id }
    lineItems(first: 100) { nodes { id name description quantity unitPrice unitCost taxable category optional textOnly linkedProductOrService { id } } } } }`;

const SUMMARY = G`query JobSummary($id: EncodedId!) {
  job(id: $id) { id jobNumber title jobStatus total uninvoicedTotal client { name } visits(first: 50) { nodes { id startAt isComplete } } } }`;

export function registerJobs(server: McpServer, ctx: Ctx) {
  tool(server, ctx, {
    name: "jobber_list_jobs",
    title: "List jobs",
    description: "Lists jobs. Filter by status (e.g. requires_invoicing, late, today), client, or dates.",
    kind: "read",
    input: {
      status: z.enum(STATUSES).optional(),
      clientId: z.string().optional(),
      searchTerm: z.string().optional(),
      startAt: dateRange,
      completedAt: dateRange,
      visitsAssignedToUserId: z.string().optional(),
      ...paging,
    },
    run: async ({ status, clientId, searchTerm, startAt, completedAt, visitsAssignedToUserId, first, after }) => {
      const filter = clean({ status, startAt: range(startAt), completedAt: range(completedAt), visitsAssignedToUserId });
      const f = Object.keys(filter).length ? filter : undefined;
      if (clientId) return page((await ctx.q(CLIENT_JOBS, { id: clientId, first, after, filter: f })).client?.jobs);
      return page((await ctx.q(LIST, { first, after, searchTerm, filter: f })).jobs);
    },
  });

  tool(server, ctx, {
    name: "jobber_get_job",
    title: "Job details",
    description: "One job with line items, visits, invoices, profitability and notes.",
    kind: "read",
    input: { jobId: z.string() },
    run: async ({ jobId }) => {
      const j = (await ctx.q(GET, { id: jobId })).job;
      if (!j) return "No job with that id.";
      return {
        ...j,
        lineItems: nodes(j.lineItems),
        visits: nodes(j.visits).map((v: any) => ({ ...v, assignedUsers: nodes(v.assignedUsers) })),
        invoices: nodes(j.invoices),
        notes: nodes(j.notes),
      };
    },
  });

  tool(server, ctx, {
    name: "jobber_create_job",
    title: "Create job",
    description:
      "Creates a job at a client's property (the property decides the client). Pass quoteId to turn a quote into a job; its line items are copied unless you pass lineItems. One-off jobs: give startDate (and endDate). Recurring: give an iCal rule like 'FREQ=WEEKLY;BYDAY=MO'. Visits are created automatically unless createVisits=false.",
    kind: "write",
    input: {
      propertyId: z.string(),
      title: z.string().optional(),
      instructions: z.string().optional(),
      quoteId: z.string().optional(),
      requestId: z.string().optional(),
      startDate: z.string().optional().describe("YYYY-MM-DD. Leave out for an unscheduled job."),
      durationValue: z.number().int().optional().describe("How long the job runs, with durationUnits"),
      durationUnits: z.enum(["DAYS", "WEEKS", "MONTHS", "YEARS"]).optional(),
      startTime: z.string().optional().describe("Visit start time HH:MM"),
      endTime: z.string().optional().describe("Visit end time HH:MM"),
      recurrence: z.string().optional().describe("iCal RRULE for recurring visits, e.g. FREQ=WEEKLY;INTERVAL=2;BYDAY=TU"),
      assignTo: z.array(z.string()).optional().describe("User ids for the job and its visits"),
      createVisits: z.boolean().default(true),
      notifyTeam: z.boolean().default(false),
      invoicingType: z.enum(["FIXED_PRICE", "VISIT_BASED"]).default("FIXED_PRICE"),
      invoicingSchedule: z.enum(["ON_COMPLETION", "PERIODIC", "PER_VISIT", "NEVER"]).default("ON_COMPLETION"),
      lineItems: z.array(lineItemSchema).optional(),
      salespersonId: z.string().optional(),
      ...extraField,
    },
    run: async (a) => {
      // Jobber links the quote but doesn't copy its line items, so copy them here (skipping text-only lines).
      let lineItems = a.lineItems?.map((l) => clean(l));
      if (a.quoteId && !lineItems?.length) {
        const q = (await ctx.q(QUOTE_LINES, { id: a.quoteId })).quote;
        if (!q) throw new Error("No quote with that id.");
        lineItems = nodes(q.lineItems)
          .filter((l: any) => !l.textOnly)
          .map((l: any) =>
            clean({ name: l.name, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, unitCost: l.unitCost, taxable: l.taxable, category: l.category, quoteLineItemId: l.id, productOrServiceId: l.linkedProductOrService?.id, saveToProductsAndServices: false }),
          );
      }
      const input: any = clean({
        propertyId: a.propertyId,
        title: a.title,
        instructions: a.instructions,
        quoteId: a.quoteId,
        requestId: a.requestId,
        salespersonId: a.salespersonId,
        timeframe: a.startDate ? clean({ startAt: a.startDate, durationValue: a.durationValue, durationUnits: a.durationUnits }) : undefined,
        scheduling: clean({
          createVisits: a.createVisits,
          notifyTeam: a.notifyTeam,
          assignedTo: a.assignTo,
          startTime: a.startTime ? (a.startTime.length === 5 ? `${a.startTime}:00` : a.startTime) : undefined,
          endTime: a.endTime ? (a.endTime.length === 5 ? `${a.endTime}:00` : a.endTime) : undefined,
          recurrence: a.recurrence,
        }),
        invoicing: { invoicingType: a.invoicingType, invoicingSchedule: a.invoicingSchedule },
        lineItems,
        ...a.extra,
      });
      return { created: true, job: (await ctx.q(CREATE, { input })).jobCreate.job };
    },
  });

  tool(server, ctx, {
    name: "jobber_update_job",
    title: "Update job",
    description: "Edits a job's title, instructions, dates, salesperson, and adds/edits/removes its line items (ids from jobber_get_job).",
    kind: "write",
    input: {
      jobId: z.string(),
      title: z.string().optional(),
      instructions: z.string().optional().describe("Also updates instructions on incomplete visits"),
      salespersonId: z.string().optional(),
      addLineItems: z.array(lineItemSchema).optional(),
      editLineItems: z
        .array(z.object({ lineItemId: z.string(), name: z.string().optional(), description: z.string().optional(), quantity: z.number().optional(), unitPrice: z.number().optional(), unitCost: z.number().optional(), taxable: z.boolean().optional() }))
        .optional(),
      removeLineItemIds: z.array(z.string()).optional(),
      ...extraField,
    },
    run: async ({ jobId, addLineItems, editLineItems, removeLineItemIds, extra, ...f }) => {
      const out: any = {};
      const input = { ...clean(f), ...extra };
      if (Object.keys(input).length) out.job = (await ctx.q(EDIT, { jobId, input })).jobEdit.job;
      if (addLineItems?.length) out.added = (await ctx.q(ADD_LINES, { jobId, input: { lineItems: addLineItems.map((l) => clean(l)) } })).jobCreateLineItems;
      if (editLineItems?.length) out.edited = (await ctx.q(EDIT_LINES, { jobId, input: { lineItems: editLineItems.map((l) => clean(l)) } })).jobEditLineItems;
      if (removeLineItemIds?.length) out.removed = (await ctx.q(DEL_LINES, { jobId, input: { lineItemIds: removeLineItemIds } })).jobDeleteLineItems;
      if (!Object.keys(out).length) return "Nothing to change.";
      return out;
    },
  });

  tool(server, ctx, {
    name: "jobber_close_job",
    title: "Close or reopen job",
    description:
      "Closes (completes) a job, or reopens a closed one. Closing decides what happens to unfinished visits, so it needs the user's confirmation.",
    kind: "destructive",
    input: {
      jobId: z.string(),
      reopen: z.boolean().default(false),
      incompleteVisits: z
        .enum(["COMPLETE_PAST_DESTROY_FUTURE", "DESTROY_ALL"])
        .default("COMPLETE_PAST_DESTROY_FUTURE")
        .describe("COMPLETE_PAST_DESTROY_FUTURE: mark past visits done and delete future ones. DESTROY_ALL: delete every incomplete visit."),
      completedOn: z.string().optional().describe("YYYY-MM-DD, defaults to today"),
      ...confirmField,
    },
    run: async ({ jobId, reopen, incompleteVisits, completedOn, confirm }) => {
      if (reopen) return (await ctx.q(REOPEN, { jobId })).jobReopen.job;
      if (!confirm) {
        const j = (await ctx.q(SUMMARY, { id: jobId })).job;
        const open = nodes(j?.visits).filter((v: any) => !v.isComplete);
        return preview("Close job", { job: { ...j, visits: undefined }, incompleteVisits: open.length, whatHappensToThem: incompleteVisits });
      }
      return (await ctx.q(CLOSE, { jobId, input: clean({ modifyIncompleteVisitsBy: incompleteVisits, completedOn }) })).jobClose.job;
    },
  });

  tool(server, ctx, {
    name: "jobber_add_job_note",
    title: "Add note to job",
    description: "Adds an internal note to a job (visible to the team, not the client).",
    kind: "write",
    input: { jobId: z.string(), message: z.string(), pinned: z.boolean().optional() },
    run: async ({ jobId, message, pinned }) => (await ctx.q(NOTE, { jobId, input: clean({ message, pinned }) })).jobCreateNote.jobNote,
  });
}
