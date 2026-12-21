import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  type Ctx, G, tool, page, paging, nodes, clean, preview, confirmField, extraField, dateRange, range, lineItemSchema,
} from "./helpers";

const STATUSES = ["draft", "awaiting_response", "archived", "approved", "converted", "changes_requested"] as const;

const LIST = G`query ListQuotes($first: Int, $after: String, $searchTerm: String, $filter: QuoteFilterAttributes) {
  quotes(first: $first, after: $after, searchTerm: $searchTerm, filter: $filter) {
    nodes { id quoteNumber title quoteStatus createdAt sentAt transitionedAt
      amounts { subtotal total depositAmount }
      client { id name } property { id address { street city } } }
    pageInfo { hasNextPage endCursor } totalCount } }`;

const GET = G`query GetQuote($id: EncodedId!) {
  quote(id: $id) {
    id quoteNumber title message quoteStatus createdAt sentAt transitionedAt clientHubUri clientHubViewedAt jobberWebUri contractDisclaimer
    amounts { subtotal discountAmount taxAmount total depositAmount outstandingDepositAmount }
    client { id name email phone } property { id address { street city province postalCode } }
    request { id title } salesperson { id name { full } }
    lineItems(first: 100) { nodes { id name description quantity unitPrice unitCost totalPrice taxable optional textOnly linkedProductOrService { id name } } }
    jobs(first: 5) { nodes { id jobNumber jobStatus } }
    notes(first: 10) { nodes { ... on QuoteNote { id message createdAt } } }
  } }`;

const CREATE = G`mutation CreateQuote($attributes: QuoteCreateAttributes!) {
  quoteCreate(attributes: $attributes) { quote { id quoteNumber quoteStatus jobberWebUri amounts { total } } userErrors { message path } } }`;
const EDIT = G`mutation EditQuote($quoteId: EncodedId!, $attributes: QuoteEditAttributes!) {
  quoteEdit(quoteId: $quoteId, attributes: $attributes) { quote { id title quoteStatus amounts { total } } userErrors { message path } } }`;
const ADD_LINES = G`mutation AddQuoteLines($quoteId: EncodedId!, $lineItems: [QuoteCreateLineItemAttributes!]!) {
  quoteCreateLineItems(quoteId: $quoteId, lineItems: $lineItems) { createdLineItems { id name } quote { id amounts { total } } userErrors { message path } } }`;
const EDIT_LINES = G`mutation EditQuoteLines($quoteId: EncodedId!, $lineItems: [QuoteEditLineItemAttributes!]!) {
  quoteEditLineItems(quoteId: $quoteId, lineItems: $lineItems) { modifiedLineItems { id name } quote { id amounts { total } } userErrors { message path } } }`;
const DEL_LINES = G`mutation DeleteQuoteLines($quoteId: EncodedId!, $lineItemIds: [EncodedId!]!) {
  quoteDeleteLineItems(quoteId: $quoteId, lineItemIds: $lineItemIds) { deletedLineItems { id } quote { id amounts { total } } userErrors { message path } } }`;
const ARCHIVE = G`mutation ArchiveQuote($id: EncodedId!) { quoteArchive(id: $id) { quote { id quoteStatus } userErrors { message path } } }`;
const NOTE = G`mutation QuoteNote($quoteId: EncodedId!, $input: QuoteCreateNoteInput!) {
  quoteCreateNote(quoteId: $quoteId, input: $input) { quoteNote { id message } userErrors { message path } } }`;
const SUMMARY = G`query QuoteSummary($id: EncodedId!) { quote(id: $id) { id quoteNumber title quoteStatus amounts { total } client { name } } }`;
const TEMPLATES = G`query QuoteTemplates($first: Int, $after: String) {
  quoteTemplates(first: $first, after: $after) { nodes { id name jobDescription message } pageInfo { hasNextPage endCursor } } }`;

const modifier = z.object({ rate: z.number(), type: z.enum(["Percent", "Unit"]).describe("Percent, or Unit = fixed amount") });

export function registerQuotes(server: McpServer, ctx: Ctx) {
  tool(server, ctx, {
    name: "jobber_list_quotes",
    title: "List quotes",
    description: "Lists quotes. Filter by status (e.g. awaiting_response for follow-ups), client or dates.",
    kind: "read",
    input: { status: z.enum(STATUSES).optional(), clientId: z.string().optional(), searchTerm: z.string().optional(), sentAt: dateRange, createdAt: dateRange, ...paging },
    run: async ({ status, clientId, searchTerm, sentAt, createdAt, first, after }) => {
      const filter = clean({ status, clientId, sentAt: range(sentAt), createdAt: range(createdAt) });
      return page((await ctx.q(LIST, { first, after, searchTerm, filter: Object.keys(filter).length ? filter : undefined })).quotes);
    },
  });

  tool(server, ctx, {
    name: "jobber_get_quote",
    title: "Quote details",
    description: "One quote with line items, totals, client, linked request/jobs and notes.",
    kind: "read",
    input: { quoteId: z.string() },
    run: async ({ quoteId }) => {
      const q = (await ctx.q(GET, { id: quoteId })).quote;
      if (!q) return "No quote with that id.";
      return { ...q, lineItems: nodes(q.lineItems), jobs: nodes(q.jobs), notes: nodes(q.notes) };
    },
  });

  tool(server, ctx, {
    name: "jobber_create_quote",
    title: "Create quote",
    description:
      "Creates a quote for a client's property with line items. It's saved as a draft for the user to review and send from Jobber; Jobber's API cannot email quotes. Use jobber_list_products to price from the price list.",
    kind: "write",
    input: {
      clientId: z.string(),
      propertyId: z.string().describe("Required by Jobber. See jobber_get_client → properties."),
      requestId: z.string().optional().describe("Link to the request this quote answers"),
      title: z.string().optional(),
      message: z.string().optional().describe("Message to the client shown on the quote"),
      lineItems: z.array(lineItemSchema).min(1),
      discount: modifier.optional(),
      deposit: modifier.optional(),
      taxRateId: z.string().optional().describe("From jobber_list_tax_rates; leave out to use the property's rate"),
      salespersonId: z.string().optional(),
      quoteTemplateId: z.string().optional(),
      markAwaitingResponse: z
        .boolean()
        .default(false)
        .describe("Set status to 'awaiting response' (as if sent) instead of draft. Only when the user says they've sent it themselves."),
      ...extraField,
    },
    run: async ({ markAwaitingResponse, extra, taxRateId, ...f }) => {
      const attributes: any = {
        ...clean(f),
        taxRateId,
        inheritPropertyTaxRate: taxRateId ? undefined : true,
        lineItems: f.lineItems.map((li) => clean(li)),
        transitionQuoteTo: markAwaitingResponse ? "AWAITING_RESPONSE" : undefined,
        ...extra,
      };
      const q = (await ctx.q(CREATE, { attributes: clean(attributes) })).quoteCreate.quote;
      return { created: true, quote: q, note: "Saved in Jobber. Open the link to review and send it to the client." };
    },
  });

  tool(server, ctx, {
    name: "jobber_update_quote",
    title: "Update quote",
    description:
      "Edits a quote: title, message, discount, deposit, tax; and adds, edits or removes line items (line item ids come from jobber_get_quote).",
    kind: "write",
    input: {
      quoteId: z.string(),
      title: z.string().optional(),
      message: z.string().optional(),
      discount: modifier.optional().describe("Set rate 0 to remove"),
      deposit: modifier.optional().describe("Set rate 0 to remove"),
      taxRateId: z.string().optional(),
      addLineItems: z.array(lineItemSchema).optional(),
      editLineItems: z
        .array(z.object({ lineItemId: z.string(), name: z.string().optional(), description: z.string().optional(), quantity: z.number().optional(), unitPrice: z.number().optional(), unitCost: z.number().optional(), taxable: z.boolean().optional() }))
        .optional(),
      removeLineItemIds: z.array(z.string()).optional(),
      ...extraField,
    },
    run: async ({ quoteId, addLineItems, editLineItems, removeLineItemIds, extra, ...f }) => {
      const out: any = {};
      const attrs = { ...clean(f), ...extra };
      if (Object.keys(attrs).length) out.quote = (await ctx.q(EDIT, { quoteId, attributes: attrs })).quoteEdit.quote;
      if (addLineItems?.length) out.added = (await ctx.q(ADD_LINES, { quoteId, lineItems: addLineItems.map((l) => clean(l)) })).quoteCreateLineItems;
      if (editLineItems?.length) out.edited = (await ctx.q(EDIT_LINES, { quoteId, lineItems: editLineItems.map((l) => clean(l)) })).quoteEditLineItems;
      if (removeLineItemIds?.length) out.removed = (await ctx.q(DEL_LINES, { quoteId, lineItemIds: removeLineItemIds })).quoteDeleteLineItems;
      if (!Object.keys(out).length) return "Nothing to change.";
      return out;
    },
  });

  tool(server, ctx, {
    name: "jobber_archive_quote",
    title: "Archive quote",
    description: "Archives a quote (e.g. the client declined). Needs the user's confirmation.",
    kind: "destructive",
    input: { quoteId: z.string(), ...confirmField },
    run: async ({ quoteId, confirm }) => {
      if (!confirm) return preview("Archive quote", (await ctx.q(SUMMARY, { id: quoteId })).quote);
      return (await ctx.q(ARCHIVE, { id: quoteId })).quoteArchive.quote;
    },
  });

  tool(server, ctx, {
    name: "jobber_add_quote_note",
    title: "Add note to quote",
    description: "Adds an internal note to a quote.",
    kind: "write",
    input: { quoteId: z.string(), message: z.string() },
    run: async ({ quoteId, message }) => (await ctx.q(NOTE, { quoteId, input: { message } })).quoteCreateNote.quoteNote,
  });

  tool(server, ctx, {
    name: "jobber_list_quote_templates",
    title: "List quote templates",
    description: "Lists the account's saved quote templates.",
    kind: "read",
    input: { ...paging },
    run: async (a) => page((await ctx.q(TEMPLATES, a)).quoteTemplates),
  });
}
