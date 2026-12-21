import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  type Ctx, G, tool, page, paging, nodes, clean, preview, confirmField, addressSchema, extraField, dateRange, range,
} from "./helpers";

const phoneSchema = z.object({
  number: z.string(),
  description: z.enum(["MAIN", "WORK", "MOBILE", "HOME", "FAX", "OTHER"]).optional(),
  primary: z.boolean().optional(),
  smsAllowed: z.boolean().optional(),
});
const emailSchema = z.object({
  address: z.string(),
  description: z.enum(["MAIN", "WORK", "PERSONAL", "OTHER"]).optional(),
  primary: z.boolean().optional(),
});

const SEARCH = G`query SearchClients($first: Int, $after: String, $searchTerm: String, $filter: ClientFilterAttributes) {
  clients(first: $first, after: $after, searchTerm: $searchTerm, filter: $filter) {
    nodes { id name companyName isCompany isLead isArchived email phone balance
      billingAddress { street city province postalCode }
      tags(first: 10) { nodes { label } } }
    pageInfo { hasNextPage endCursor } totalCount } }`;

const GET = G`query GetClient($id: EncodedId!) {
  client(id: $id) {
    id name title firstName lastName companyName isCompany isLead isArchived balance createdAt jobberWebUri
    receivesReminders receivesFollowUps receivesQuoteFollowUps receivesInvoiceFollowUps receivesReviewRequests
    phones { id number description primary smsAllowed }
    emails { id address description primary }
    billingAddress { street1 street2 city province postalCode country }
    tags(first: 50) { nodes { label } }
    clientProperties(first: 20) { nodes { id name address { street1 street2 city province postalCode country } } }
    requests(first: 5) { nodes { id title requestStatus createdAt } }
    quotes(first: 5) { nodes { id quoteNumber title quoteStatus amounts { total } } }
    jobs(first: 5) { nodes { id jobNumber title jobStatus total } }
    invoices(first: 5) { nodes { id invoiceNumber subject invoiceStatus amounts { total invoiceBalance } dueDate } }
    notes(first: 10) { nodes { ... on ClientNote { id message pinned createdAt } } }
  } }`;

const SIMILAR = G`query SimilarClients($name: String, $companyName: String, $emails: [String!]) {
  similarClients(name: $name, companyName: $companyName, emails: $emails, first: 10) {
    nodes { id name companyName email phone isArchived } } }`;

const CREATE = G`mutation CreateClient($input: ClientCreateInput!) {
  clientCreate(input: $input) { client { id name jobberWebUri clientProperties(first: 5) { nodes { id } } } userErrors { message path } } }`;

const EDIT = G`mutation EditClient($clientId: EncodedId!, $input: ClientEditInput!) {
  clientEdit(clientId: $clientId, input: $input) { client { id name tags(first: 50) { nodes { label } } } userErrors { message path } } }`;

const ARCHIVE = G`mutation ArchiveClient($clientId: EncodedId!) {
  clientArchive(clientId: $clientId) { client { id name isArchived } userErrors { message path } } }`;
const UNARCHIVE = G`mutation UnarchiveClient($clientId: EncodedId!) {
  clientUnarchive(clientId: $clientId) { client { id name isArchived } userErrors { message path } } }`;

const NOTE = G`mutation ClientNote($clientId: EncodedId!, $input: ClientCreateNoteInput!) {
  clientCreateNote(clientId: $clientId, input: $input) { clientNote { id message pinned } userErrors { message path } } }`;

const PROP_CREATE = G`mutation CreateProperty($clientId: EncodedId!, $input: PropertyCreateInput!) {
  propertyCreate(clientId: $clientId, input: $input) { properties { id name address { street city province postalCode } } userErrors { message path } } }`;

const PROP_EDIT = G`mutation EditProperty($propertyId: EncodedId!, $input: PropertyEditInput!) {
  propertyEdit(propertyId: $propertyId, input: $input) { property { id name address { street city province postalCode } } userErrors { message path } } }`;

const PROPS = G`query SearchProperties($first: Int, $after: String, $searchTerm: String) {
  properties(first: $first, after: $after, searchTerm: $searchTerm) {
    nodes { id name address { street city province postalCode } client { id name } }
    pageInfo { hasNextPage endCursor } } }`;

export function registerClients(server: McpServer, ctx: Ctx) {
  tool(server, ctx, {
    name: "jobber_search_clients",
    title: "Search clients",
    description: "Finds clients by name, email, phone, address or company, with optional filters. Returns ids for the other tools.",
    kind: "read",
    input: {
      searchTerm: z.string().optional().describe("Text to search for"),
      isLead: z.boolean().optional().describe("true = only leads, false = only active clients"),
      isArchived: z.boolean().optional(),
      tags: z.array(z.string()).optional().describe("Only clients with these tags"),
      createdAt: dateRange,
      ...paging,
    },
    run: async ({ searchTerm, isLead, isArchived, tags, createdAt, first, after }) => {
      const filter = clean({ isLead, isArchived, tags, createdAt: range(createdAt) });
      const d = await ctx.q(SEARCH, { first, after, searchTerm, filter: Object.keys(filter).length ? filter : undefined });
      const p = page(d.clients);
      return { ...p, items: p.items.map((c: any) => ({ ...c, tags: nodes(c.tags).map((t: any) => t.label) })) };
    },
  });

  tool(server, ctx, {
    name: "jobber_get_client",
    title: "Client details",
    description: "Everything about one client: contact info, properties, tags, balance, notes, and their latest requests, quotes, jobs and invoices.",
    kind: "read",
    input: { clientId: z.string() },
    run: async ({ clientId }) => {
      const c = (await ctx.q(GET, { id: clientId })).client;
      if (!c) return "No client with that id.";
      return {
        ...c,
        tags: nodes(c.tags).map((t: any) => t.label),
        properties: nodes(c.clientProperties), clientProperties: undefined,
        requests: nodes(c.requests), quotes: nodes(c.quotes), jobs: nodes(c.jobs), invoices: nodes(c.invoices), notes: nodes(c.notes),
      };
    },
  });

  tool(server, ctx, {
    name: "jobber_find_duplicate_clients",
    title: "Check for duplicate clients",
    description: "Before creating a client, checks whether someone similar already exists (by name, company or email).",
    kind: "read",
    input: { name: z.string().optional(), companyName: z.string().optional(), emails: z.array(z.string()).optional() },
    run: async (a) => nodes((await ctx.q(SIMILAR, a)).similarClients),
  });

  tool(server, ctx, {
    name: "jobber_create_client",
    title: "Create client",
    description:
      "Adds a new client (person or company), optionally with phones, emails, billing address, a service property and tags. Check jobber_find_duplicate_clients first.",
    kind: "write",
    input: {
      firstName: z.string().optional(),
      lastName: z.string().optional(),
      companyName: z.string().optional(),
      isCompany: z.boolean().optional().describe("Use the company name as the main name"),
      title: z.enum(["MR", "MS", "MRS", "MISS", "DR"]).optional(),
      phones: z.array(phoneSchema).optional(),
      emails: z.array(emailSchema).optional(),
      billingAddress: addressSchema.optional(),
      propertyAddress: addressSchema.optional().describe("Service address. Leave out if it's the same as billing; Jobber can use billing."),
      tags: z.array(z.string()).optional(),
      leadSource: z.string().optional().describe("How they found the business, e.g. 'Google', 'Referral'"),
      ...extraField,
    },
    run: async ({ tags, propertyAddress, leadSource, extra, ...f }) => {
      if (!f.firstName && !f.lastName && !f.companyName) throw new Error("Give a first/last name or a company name.");
      const input: any = clean({
        ...f,
        properties: propertyAddress ? [{ address: propertyAddress }] : undefined,
        sourceAttribution: leadSource ? { sourceText: leadSource } : undefined,
        ...extra,
      });
      const r = await ctx.q(CREATE, { input });
      const client = r.clientCreate.client;
      if (tags?.length) await ctx.q(EDIT, { clientId: client.id, input: { tagsToAdd: tags } });
      return { created: true, client: { id: client.id, name: client.name, url: client.jobberWebUri, propertyIds: nodes(client.clientProperties).map((p: any) => p.id) }, tags };
    },
  });

  tool(server, ctx, {
    name: "jobber_update_client",
    title: "Update client",
    description:
      "Changes a client's name, contact details, billing address, tags or notification preferences. To change a phone/email, delete the old id and add the new one, or use extra.phonesToEdit.",
    kind: "write",
    input: {
      clientId: z.string(),
      firstName: z.string().optional(),
      lastName: z.string().optional(),
      companyName: z.string().optional(),
      isCompany: z.boolean().optional(),
      phonesToAdd: z.array(phoneSchema).optional(),
      phonesToDelete: z.array(z.string()).optional().describe("Phone ids from jobber_get_client"),
      emailsToAdd: z.array(emailSchema).optional(),
      emailsToDelete: z.array(z.string()).optional().describe("Email ids from jobber_get_client"),
      tagsToAdd: z.array(z.string()).optional(),
      tagsToDelete: z.array(z.string()).optional(),
      billingAddress: addressSchema.optional(),
      receivesReminders: z.boolean().optional(),
      receivesFollowUps: z.boolean().optional(),
      receivesQuoteFollowUps: z.boolean().optional(),
      receivesInvoiceFollowUps: z.boolean().optional(),
      receivesReviewRequests: z.boolean().optional(),
      ...extraField,
    },
    run: async ({ clientId, extra, ...f }) => {
      const r = await ctx.q(EDIT, { clientId, input: { ...clean(f), ...extra } });
      const c = r.clientEdit.client;
      return { updated: true, client: { ...c, tags: nodes(c.tags).map((t: any) => t.label) } };
    },
  });

  tool(server, ctx, {
    name: "jobber_archive_client",
    title: "Archive or restore client",
    description: "Archives a client (hides them from active lists) or restores an archived client. Needs the user's confirmation.",
    kind: "destructive",
    input: { clientId: z.string(), restore: z.boolean().default(false).describe("true = unarchive"), ...confirmField },
    run: async ({ clientId, restore, confirm }) => {
      if (!confirm) {
        const c = (await ctx.q(SEARCH_ONE, { id: clientId })).client;
        return preview(restore ? "Restore (unarchive) client" : "Archive client", c);
      }
      const r = await ctx.q(restore ? UNARCHIVE : ARCHIVE, { clientId });
      return (restore ? r.clientUnarchive : r.clientArchive).client;
    },
  });

  tool(server, ctx, {
    name: "jobber_add_client_note",
    title: "Add note to client",
    description: "Adds an internal note to a client (customers don't see notes). Can also link it to their quotes, jobs, invoices or requests.",
    kind: "write",
    input: {
      clientId: z.string(),
      message: z.string(),
      pinned: z.boolean().optional(),
      linkTo: z.array(z.enum(["quotes", "jobs", "invoices", "requests"])).optional(),
    },
    run: async ({ clientId, message, pinned, linkTo }) => {
      const linkedTo = linkTo?.length ? Object.fromEntries(linkTo.map((k) => [k, true])) : undefined;
      return (await ctx.q(NOTE, { clientId, input: clean({ message, pinned, linkedTo }) })).clientCreateNote.clientNote;
    },
  });

  tool(server, ctx, {
    name: "jobber_search_properties",
    title: "Search properties",
    description: "Finds service properties (addresses) by street, city or client name.",
    kind: "read",
    input: { searchTerm: z.string().optional(), ...paging },
    run: async (a) => page((await ctx.q(PROPS, a)).properties),
  });

  tool(server, ctx, {
    name: "jobber_add_property",
    title: "Add property to client",
    description: "Adds a service address to an existing client.",
    kind: "write",
    input: { clientId: z.string(), address: addressSchema, name: z.string().optional().describe("Optional label, e.g. 'Lake house'") },
    run: async ({ clientId, address, name }) =>
      (await ctx.q(PROP_CREATE, { clientId, input: { properties: [clean({ address, name })] } })).propertyCreate.properties,
  });

  tool(server, ctx, {
    name: "jobber_update_property",
    title: "Update property",
    description: "Changes a property's address or label.",
    kind: "write",
    input: { propertyId: z.string(), address: addressSchema.optional(), name: z.string().optional(), ...extraField },
    run: async ({ propertyId, address, name, extra }) =>
      (await ctx.q(PROP_EDIT, { propertyId, input: { ...clean({ address, name }), ...extra } })).propertyEdit.property,
  });
}

const SEARCH_ONE = G`query ClientSummary($id: EncodedId!) { client(id: $id) { id name companyName isArchived balance email } }`;
