import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  type Ctx, G, tool, page, paging, nodes, clean, preview, confirmField, extraField, dateRange, range, scheduleFields, localDT,
} from "./helpers";

const STATUSES = ["new", "completed", "converted", "archived", "upcoming", "overdue", "unscheduled", "assessment_completed", "today", "needs_approval"] as const;

const LIST = G`query ListRequests($first: Int, $after: String, $searchTerm: String, $filter: RequestFilterAttributes) {
  requests(first: $first, after: $after, searchTerm: $searchTerm, filter: $filter) {
    nodes { id title requestStatus createdAt source contactName phone email
      client { id name } property { id address { street city } }
      assessment { id startAt endAt isComplete } }
    pageInfo { hasNextPage endCursor } totalCount } }`;

const GET = G`query GetRequest($id: EncodedId!) {
  request(id: $id) {
    id title requestStatus createdAt updatedAt source contactName companyName phone email jobberWebUri
    client { id name } property { id name address { street city province postalCode } }
    salesperson { id name { full } }
    assessment { id title instructions startAt endAt isComplete completedAt assignedUsers(first: 10) { nodes { id name { full } } } }
    lineItems(first: 50) { nodes { id name description quantity unitPrice totalPrice } }
    quotes(first: 10) { nodes { id quoteNumber quoteStatus amounts { total } } }
    jobs(first: 10) { nodes { id jobNumber jobStatus } }
    notes(first: 10) { nodes { ... on RequestNote { id message createdAt } } }
  } }`;

const CREATE = G`mutation CreateRequest($input: RequestCreateInput!) {
  requestCreate(input: $input) { request { id title requestStatus jobberWebUri assessment { id startAt } } userErrors { message path } } }`;
const EDIT = G`mutation EditRequest($requestId: EncodedId!, $input: RequestEditInput!) {
  requestEdit(requestId: $requestId, input: $input) { request { id title requestStatus } userErrors { message path } } }`;
const ARCHIVE = G`mutation ArchiveRequest($requestId: EncodedId!) {
  requestArchive(requestId: $requestId) { request { id requestStatus } userErrors { message path } } }`;
const UNARCHIVE = G`mutation UnarchiveRequest($requestId: EncodedId!) {
  requestUnarchive(requestId: $requestId) { request { id requestStatus } userErrors { message path } } }`;
const NOTE = G`mutation RequestNote($requestId: EncodedId!, $input: RequestCreateNoteInput!) {
  requestCreateNote(requestId: $requestId, input: $input) { requestNote { id message } userErrors { message path } } }`;
const SUMMARY = G`query RequestSummary($id: EncodedId!) { request(id: $id) { id title requestStatus client { name } } }`;

const ASSESS_CREATE = G`mutation CreateAssessment($requestId: EncodedId!, $input: AssessmentCreateInput!) {
  assessmentCreate(requestId: $requestId, input: $input) { assessment { id startAt endAt } userErrors { message path } } }`;
const ASSESS_EDIT = G`mutation EditAssessment($assessmentId: EncodedId!, $input: AssessmentEditInput!) {
  assessmentEdit(assessmentId: $assessmentId, input: $input) { assessment { id startAt endAt instructions } userErrors { message path } } }`;
const ASSESS_COMPLETE = G`mutation CompleteAssessment($assessmentId: EncodedId!) {
  assessmentComplete(assessmentId: $assessmentId) { assessment { id isComplete completedAt } userErrors { message path } } }`;
const ASSESS_UNCOMPLETE = G`mutation UncompleteAssessment($assessmentId: EncodedId!) {
  assessmentUncomplete(assessmentId: $assessmentId) { assessment { id isComplete } userErrors { message path } } }`;
const ASSESS_DELETE = G`mutation DeleteAssessment($assessmentId: EncodedId!) {
  assessmentDelete(assessmentId: $assessmentId) { deletedAssessment { id } userErrors { message path } } }`;

async function schedule(ctx: Ctx, s: { date?: string; startTime?: string; endTime?: string; endDate?: string; timezone?: string; assignTo?: string[] }) {
  if (!s.date) return clean({ teamMemberIdsToAssign: s.assignTo });
  return clean({
    startAt: await localDT(ctx, s.date, s.startTime, s.timezone),
    endAt: s.endTime || s.endDate ? await localDT(ctx, s.endDate ?? s.date, s.endTime, s.timezone) : undefined,
    teamMemberIdsToAssign: s.assignTo,
  });
}

export function registerRequests(server: McpServer, ctx: Ctx) {
  tool(server, ctx, {
    name: "jobber_list_requests",
    title: "List requests (leads)",
    description: "Lists work requests, newest activity first. Filter by status, client or dates.",
    kind: "read",
    input: {
      status: z.enum(STATUSES).optional(),
      clientId: z.string().optional(),
      searchTerm: z.string().optional(),
      createdAt: dateRange,
      ...paging,
    },
    run: async ({ status, clientId, searchTerm, createdAt, first, after }) => {
      const filter = clean({ status, clientId, createdAt: range(createdAt) });
      return page((await ctx.q(LIST, { first, after, searchTerm, filter: Object.keys(filter).length ? filter : undefined })).requests);
    },
  });

  tool(server, ctx, {
    name: "jobber_get_request",
    title: "Request details",
    description: "One request with its client, property, assessment, line items, linked quotes/jobs and notes.",
    kind: "read",
    input: { requestId: z.string() },
    run: async ({ requestId }) => {
      const r = (await ctx.q(GET, { id: requestId })).request;
      if (!r) return "No request with that id.";
      return {
        ...r,
        assessment: r.assessment ? { ...r.assessment, assignedUsers: nodes(r.assessment.assignedUsers) } : null,
        lineItems: nodes(r.lineItems), quotes: nodes(r.quotes), jobs: nodes(r.jobs), notes: nodes(r.notes),
      };
    },
  });

  tool(server, ctx, {
    name: "jobber_create_request",
    title: "Create request",
    description:
      "Logs a new work request for an existing client (create the client first if needed). Optionally books the on-site assessment at the same time.",
    kind: "write",
    input: {
      clientId: z.string(),
      propertyId: z.string().optional().describe("Defaults to the client's most recent property"),
      title: z.string().optional(),
      leadSource: z.string().optional(),
      details: z.string().optional().describe("What the client asked for. Saved as a note on the request."),
      assessment: z
        .object({ instructions: z.string().optional(), assignTo: z.array(z.string()).optional(), ...scheduleFields, date: z.string().optional() })
        .optional()
        .describe("Book an assessment (site visit). Leave out date to create it unscheduled."),
      salespersonId: z.string().optional(),
      ...extraField,
    },
    run: async ({ details, assessment, extra, ...f }) => {
      const input: any = { ...clean(f), ...extra };
      if (assessment) input.assessment = clean({ instructions: assessment.instructions, schedule: await schedule(ctx, assessment) });
      const req = (await ctx.q(CREATE, { input })).requestCreate.request;
      if (details) await ctx.q(NOTE, { requestId: req.id, input: { message: details } });
      return { created: true, request: req };
    },
  });

  tool(server, ctx, {
    name: "jobber_update_request",
    title: "Update request",
    description: "Changes a request's title, property or salesperson.",
    kind: "write",
    input: { requestId: z.string(), title: z.string().optional(), propertyId: z.string().optional(), salespersonId: z.string().optional() },
    run: async ({ requestId, ...f }) => (await ctx.q(EDIT, { requestId, input: clean(f) })).requestEdit.request,
  });

  tool(server, ctx, {
    name: "jobber_archive_request",
    title: "Archive or restore request",
    description: "Archives a request (e.g. lost lead) or restores it. Needs the user's confirmation.",
    kind: "destructive",
    input: { requestId: z.string(), restore: z.boolean().default(false), ...confirmField },
    run: async ({ requestId, restore, confirm }) => {
      if (!confirm) return preview(restore ? "Restore request" : "Archive request", (await ctx.q(SUMMARY, { id: requestId })).request);
      const r = await ctx.q(restore ? UNARCHIVE : ARCHIVE, { requestId });
      return (restore ? r.requestUnarchive : r.requestArchive).request;
    },
  });

  tool(server, ctx, {
    name: "jobber_add_request_note",
    title: "Add note to request",
    description: "Adds an internal note to a request.",
    kind: "write",
    input: { requestId: z.string(), message: z.string() },
    run: async ({ requestId, message }) => (await ctx.q(NOTE, { requestId, input: { message } })).requestCreateNote.requestNote,
  });

  tool(server, ctx, {
    name: "jobber_schedule_assessment",
    title: "Book or change an assessment",
    description:
      "Books the on-site assessment for a request, or changes an existing one's time/instructions (pass assessmentId). Assign team members with assignTo.",
    kind: "write",
    input: {
      requestId: z.string().optional().describe("For a new assessment"),
      assessmentId: z.string().optional().describe("To change an existing assessment"),
      instructions: z.string().optional(),
      assignTo: z.array(z.string()).optional().describe("User ids (jobber_list_team)"),
      ...scheduleFields,
    },
    run: async ({ requestId, assessmentId, instructions, ...s }) => {
      const sched = await schedule(ctx, s);
      if (assessmentId) {
        return (await ctx.q(ASSESS_EDIT, { assessmentId, input: clean({ instructions, schedule: sched }) })).assessmentEdit.assessment;
      }
      if (!requestId) throw new Error("Pass requestId (new) or assessmentId (existing).");
      return (await ctx.q(ASSESS_CREATE, { requestId, input: clean({ instructions, schedule: sched }) })).assessmentCreate.assessment;
    },
  });

  tool(server, ctx, {
    name: "jobber_complete_assessment",
    title: "Complete / reopen / delete assessment",
    description: "Marks an assessment complete, reopens it, or deletes it (delete needs confirmation).",
    kind: "write",
    input: { assessmentId: z.string(), action: z.enum(["complete", "reopen", "delete"]).default("complete"), ...confirmField },
    run: async ({ assessmentId, action, confirm }) => {
      if (action === "complete") return (await ctx.q(ASSESS_COMPLETE, { assessmentId })).assessmentComplete.assessment;
      if (action === "reopen") return (await ctx.q(ASSESS_UNCOMPLETE, { assessmentId })).assessmentUncomplete.assessment;
      if (!confirm) return preview("Delete assessment", { assessmentId });
      return (await ctx.q(ASSESS_DELETE, { assessmentId })).assessmentDelete;
    },
  });
}
