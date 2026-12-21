import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type Ctx, G, tool, page, paging, nodes, clean, preview, confirmField, extraField, dateRange, range, accountTimezone } from "./helpers";

const PRODUCTS = G`query Products($first: Int, $after: String, $searchTerm: String, $filter: ProductsFilterInput) {
  products(first: $first, after: $after, searchTerm: $searchTerm, filter: $filter) {
    nodes { id name description category defaultUnitCost internalUnitCost markup taxable visible durationMinutes }
    pageInfo { hasNextPage endCursor } totalCount } }`;
const PRODUCT_CREATE = G`mutation CreateProduct($input: ProductsAndServicesInput!) {
  productsAndServicesCreate(input: $input) { productOrService { id name defaultUnitCost category } userErrors { message path } } }`;
const PRODUCT_EDIT = G`mutation EditProduct($productOrServiceId: EncodedId!, $input: ProductsAndServicesEditInput!) {
  productsAndServicesEdit(productOrServiceId: $productOrServiceId, input: $input) { productOrService { id name defaultUnitCost visible } userErrors { message path } } }`;

const USERS = G`query Team($first: Int, $after: String, $filter: UsersFilterAttributes) {
  users(first: $first, after: $after, filter: $filter) {
    nodes { id name { full } email { raw } phone { friendly } status isAccountOwner isAccountAdmin lastLoginAt assignedColor }
    pageInfo { hasNextPage endCursor } } }`;

const TIMESHEETS = G`query Timesheets($first: Int, $after: String, $filter: TimeSheetEntriesFilterAttributes) {
  timeSheetEntries(first: $first, after: $after, filter: $filter, sort: [{ field: START_AT, direction: DESCENDING }]) {
    nodes { id startAt endAt finalDuration ticking approved payable note label labourRate
      user { id name { full } } job { id jobNumber title } client { id name } }
    pageInfo { hasNextPage endCursor } } }`;

const EXPENSES = G`query Expenses($first: Int, $after: String, $searchTerm: String, $filter: ExpenseFilterAttributes) {
  expenses(first: $first, after: $after, searchTerm: $searchTerm, filter: $filter, sort: [{ key: DATE, direction: DESCENDING }]) {
    nodes { id title description date total enteredBy { name { full } } paidBy { name { full } } reimbursableTo { id name { full } } linkedJob { id jobNumber title } }
    pageInfo { hasNextPage endCursor } } }`;
const EXPENSE_CREATE = G`mutation CreateExpense($input: ExpenseCreateInput!) {
  expenseCreate(input: $input) { expense { id title total date linkedJob { id jobNumber } } userErrors { message path } } }`;
const EXPENSE_EDIT = G`mutation EditExpense($expenseId: EncodedId!, $input: ExpenseEditInput!) {
  expenseEdit(expenseId: $expenseId, input: $input) { expense { id title total date } userErrors { message path } } }`;
const EXPENSE_DELETE = G`mutation DeleteExpense($expenseId: EncodedId!) {
  expenseDelete(expenseId: $expenseId) { deletedExpense { id } userErrors { message path } } }`;
const EXPENSE_ONE = G`query ExpenseSummary($id: EncodedId!) { expense(id: $id) { id title total date } }`;

const TAX = G`query TaxRates($first: Int, $after: String) {
  taxRates(first: $first, after: $after) { nodes { id label tax default } pageInfo { hasNextPage endCursor } } }`;

const SNAPSHOT = G`query Snapshot($since: ISO8601DateTime!) {
  newRequests: requests(first: 1, filter: { createdAt: { after: $since } }) { totalCount }
  openRequests: requests(first: 1, filter: { status: new }) { totalCount }
  quotesAwaiting: quotes(first: 1, filter: { status: awaiting_response }) { totalCount }
  quotesChangesRequested: quotes(first: 1, filter: { status: changes_requested }) { totalCount }
  quotesApproved: quotes(first: 1, filter: { status: approved }) { totalCount }
  jobsLate: jobs(first: 1, filter: { status: late }) { totalCount }
  jobsActionRequired: jobs(first: 1, filter: { status: action_required }) { totalCount }
  visitsToday: visits(first: 1, filter: { status: TODAY }) { totalCount }
  visitsLate: visits(first: 1, filter: { status: LATE }) { totalCount }
  invoicesPastDue: invoices(first: 1, filter: { status: past_due }) { totalCount }
  invoicesAwaiting: invoices(first: 1, filter: { status: awaiting_payment }) { totalCount }
  invoicesDraft: invoices(first: 1, filter: { status: draft }) { totalCount }
  newClients: clients(first: 1, filter: { createdAt: { after: $since } }) { totalCount }
}`;

// Jobber keeps a job in "requires invoicing" with $0 left to bill, so count by the uninvoiced amount.
const TO_INVOICE = G`query JobsToInvoice($after: String) {
  jobs(first: 100, after: $after, filter: { status: requires_invoicing }) {
    nodes { uninvoicedTotal } pageInfo { hasNextPage endCursor } } }`;
const PAID_WITH_BALANCE = G`query SnapshotPaidWithBalance {
  invoices(first: 50, filter: { status: paid }, sort: [{ key: INVOICE_BALANCE, direction: DESCENDING }]) {
    nodes { amounts { invoiceBalance } } } }`;
const MAX_JOB_PAGES = 5;

export function registerBusiness(server: McpServer, ctx: Ctx) {
  tool(server, ctx, {
    name: "jobber_business_snapshot",
    title: "Business snapshot",
    description:
      "Counts of what needs attention: new/open requests, quotes awaiting response or approved, jobs to invoice or late, today's and late visits, past-due and unpaid invoices, new clients. Good start for a daily brief. jobsToInvoice counts only jobs with money left to bill; jobsFlaggedNothingToBill are ones Jobber still flags but show $0 left. invoicesPaidWithBalance are marked paid but still carry a balance (counts up to 50).",
    kind: "read",
    input: { sinceDays: z.number().int().min(1).max(365).default(7).describe("Window for 'new' counts") },
    run: async ({ sinceDays }) => {
      const since = new Date(Date.now() - sinceDays * 86400000).toISOString();
      const d = await ctx.q(SNAPSHOT, { since });
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(d)) out[k] = (v as any)?.totalCount ?? 0;

      let jobsToInvoice = 0;
      let jobsFlaggedNothingToBill = 0;
      let after: string | undefined;
      let pages = 0;
      do {
        const p = page((await ctx.q(TO_INVOICE, { after })).jobs);
        for (const j of p.items as any[]) (j.uninvoicedTotal ?? 0) > 0 ? jobsToInvoice++ : jobsFlaggedNothingToBill++;
        after = p.nextCursor;
      } while (after && ++pages < MAX_JOB_PAGES);
      out.jobsToInvoice = jobsToInvoice;
      out.jobsFlaggedNothingToBill = jobsFlaggedNothingToBill;
      out.invoicesPaidWithBalance = nodes((await ctx.q(PAID_WITH_BALANCE)).invoices).filter((i: any) => (i.amounts?.invoiceBalance ?? 0) > 0).length;

      return { account: ctx.props.accountName, jobCountIncomplete: after ? true : undefined, timezone: await accountTimezone(ctx), newSinceDays: sinceDays, counts: out };
    },
  });

  tool(server, ctx, {
    name: "jobber_list_products",
    title: "Price list (products & services)",
    description: "Searches the account's saved products and services with default prices. Use to price quotes and jobs consistently.",
    kind: "read",
    input: { searchTerm: z.string().optional(), category: z.enum(["Product", "Service"]).optional(), ...paging },
    run: async ({ searchTerm, category, first, after }) =>
      page((await ctx.q(PRODUCTS, { first, after, searchTerm, filter: category ? { category: [category] } : undefined })).products),
  });

  tool(server, ctx, {
    name: "jobber_save_product",
    title: "Add or edit price-list item",
    description: "Creates a product/service on the price list, or edits one (pass productId). Hide an item with visible:false.",
    kind: "write",
    input: {
      productId: z.string().optional().describe("Leave out to create a new item"),
      name: z.string().optional(),
      description: z.string().optional(),
      price: z.number().optional().describe("Default unit price"),
      internalUnitCost: z.number().optional(),
      markup: z.number().optional(),
      taxable: z.boolean().optional(),
      category: z.enum(["SERVICE", "PRODUCT"]).optional().describe("Only when creating"),
      durationMinutes: z.number().int().optional(),
      visible: z.boolean().optional().describe("Only when editing"),
    },
    run: async ({ productId, price, category, visible, ...f }) => {
      if (productId) {
        return (await ctx.q(PRODUCT_EDIT, { productOrServiceId: productId, input: clean({ ...f, defaultUnitCost: price, visible }) })).productsAndServicesEdit.productOrService;
      }
      if (!f.name || price === undefined) throw new Error("A new item needs a name and a price.");
      return (await ctx.q(PRODUCT_CREATE, { input: clean({ ...f, defaultUnitCost: price, category }) })).productsAndServicesCreate.productOrService;
    },
  });

  tool(server, ctx, {
    name: "jobber_list_team",
    title: "Team members",
    description: "Lists the account's users (team members) with ids for assigning visits, assessments and tasks.",
    kind: "read",
    input: { includeDeactivated: z.boolean().default(false), ...paging },
    run: async ({ includeDeactivated, first, after }) =>
      page((await ctx.q(USERS, { first, after, filter: { status: includeDeactivated ? "DEACTIVATED" : "ACTIVATED" } })).users),
  });

  tool(server, ctx, {
    name: "jobber_list_timesheets",
    title: "Timesheets",
    description:
      "Time-tracking entries, newest first, filtered by team member, dates, approved or payable. Durations are in seconds. (Plans: Connect, Grow, Plus.)",
    kind: "read",
    input: {
      userId: z.string().optional(),
      startAt: dateRange,
      approved: z.boolean().optional(),
      payable: z.boolean().optional(),
      runningOnly: z.boolean().optional().describe("Only timers that are running now"),
      ...paging,
    },
    run: async ({ userId, startAt, approved, payable, runningOnly, first, after }) => {
      const filter = clean({ assignedTo: userId, startAt: range(startAt), isApproved: approved, isPayable: payable, ticking: runningOnly });
      const p = page((await ctx.q(TIMESHEETS, { first, after, filter: Object.keys(filter).length ? filter : undefined })).timeSheetEntries);
      const hours = p.items.reduce((s: number, e: any) => s + (e.finalDuration ?? 0), 0) / 3600;
      return { ...p, totalHoursThisPage: Math.round(hours * 100) / 100 };
    },
  });

  tool(server, ctx, {
    name: "jobber_list_expenses",
    title: "Expenses",
    description: "Lists expenses, newest first, filtered by date or reimbursement status. (Plans: Connect, Grow, Plus.)",
    kind: "read",
    input: {
      searchTerm: z.string().optional(),
      date: dateRange,
      paymentStatus: z.enum(["PENDING_REIMBURSEMENT", "PAID"]).optional(),
      ...paging,
    },
    run: async ({ searchTerm, date, paymentStatus, first, after }) => {
      const filter = clean({ date: range(date), paymentStatus });
      return page((await ctx.q(EXPENSES, { first, after, searchTerm, filter: Object.keys(filter).length ? filter : undefined })).expenses);
    },
  });

  tool(server, ctx, {
    name: "jobber_save_expense",
    title: "Log or edit expense",
    description: "Logs an expense (optionally against a job, for job costing), or edits one (pass expenseId).",
    kind: "write",
    input: {
      expenseId: z.string().optional(),
      title: z.string().optional(),
      description: z.string().optional(),
      date: z.string().optional().describe("ISO date the expense happened; defaults to today for new ones"),
      total: z.number().optional(),
      linkedJobId: z.string().optional(),
      reimbursableToId: z.string().optional().describe("Team member to reimburse"),
      receiptUrl: z.string().optional(),
      ...extraField,
    },
    run: async ({ expenseId, extra, date, ...f }) => {
      if (expenseId) return (await ctx.q(EXPENSE_EDIT, { expenseId, input: { ...clean({ ...f, date }), ...extra } })).expenseEdit.expense;
      if (!f.title) throw new Error("A new expense needs a title.");
      const d = date ? (date.length === 10 ? `${date}T12:00:00Z` : date) : new Date().toISOString();
      return (await ctx.q(EXPENSE_CREATE, { input: { ...clean({ ...f, date: d }), ...extra } })).expenseCreate.expense;
    },
  });

  tool(server, ctx, {
    name: "jobber_delete_expense",
    title: "Delete expense",
    description: "Deletes an expense. Needs the user's confirmation.",
    kind: "destructive",
    input: { expenseId: z.string(), ...confirmField },
    run: async ({ expenseId, confirm }) => {
      if (!confirm) return preview("Delete expense permanently", (await ctx.q(EXPENSE_ONE, { id: expenseId })).expense);
      return (await ctx.q(EXPENSE_DELETE, { expenseId })).expenseDelete;
    },
  });

  tool(server, ctx, {
    name: "jobber_list_tax_rates",
    title: "Tax rates",
    description: "Lists the account's tax rates (ids for quotes and invoices).",
    kind: "read",
    input: { ...paging },
    run: async (a) => page((await ctx.q(TAX, a)).taxRates),
  });
}
