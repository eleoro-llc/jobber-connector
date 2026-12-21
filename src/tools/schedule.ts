import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  type Ctx, G, tool, page, paging, nodes, clean, preview, confirmField, dateRange, range, scheduleFields, localDT, accountTimezone,
} from "./helpers";

const SCHEDULE = G`query Schedule($first: Int, $after: String, $filter: ScheduledItemsFilterAttributes!) {
  scheduledItems(first: $first, after: $after, filter: $filter) {
    nodes { __typename id title startAt endAt allDay
      ... on Visit { isComplete visitStatus client { id name } property { address { street city } } job { id jobNumber } assignedUsers(first: 10) { nodes { name { full } } } }
      ... on Assessment { isComplete client { id name } assessmentProperty: property { address { street city } } request { id } assignedUsers(first: 10) { nodes { name { full } } } }
      ... on Task { isComplete taskClient: client { id name } }
      ... on Event { description }
    }
    pageInfo { hasNextPage endCursor } } }`;

const VISITS = G`query ListVisits($first: Int, $after: String, $filter: VisitFilterAttributes) {
  visits(first: $first, after: $after, filter: $filter, sort: [{ key: START_AT, direction: ASCENDING }]) {
    nodes { id title startAt endAt isComplete visitStatus instructions
      client { id name } property { address { street city } } job { id jobNumber title }
      assignedUsers(first: 10) { nodes { id name { full } } } invoice { id invoiceNumber } }
    pageInfo { hasNextPage endCursor } totalCount } }`;

const VISIT_CREATE = G`mutation CreateVisit($jobId: EncodedId!, $input: VisitCreateInput!) {
  visitCreate(jobId: $jobId, input: $input) { createdVisits { id title startAt endAt } userErrors { message path } } }`;
const VISIT_SCHED = G`mutation RescheduleVisit($id: EncodedId!, $input: VisitEditScheduleInput!) {
  visitEditSchedule(id: $id, input: $input) { visit { id startAt endAt } userErrors { message path } } }`;
const VISIT_ASSIGN = G`mutation AssignVisit($visitId: EncodedId!, $input: VisitEditAssignedUsersInput!) {
  visitEditAssignedUsers(visitId: $visitId, input: $input) { visit { id assignedUsers(first: 10) { nodes { id name { full } } } } userErrors { message path } } }`;
const VISIT_EDIT = G`mutation EditVisit($id: EncodedId!, $attributes: VisitEditAttributes!) {
  visitEdit(id: $id, attributes: $attributes) { visit { id title instructions } userErrors { message path } } }`;
const VISIT_COMPLETE = G`mutation CompleteVisit($visitId: EncodedId!, $input: VisitCompleteInput) {
  visitComplete(visitId: $visitId, input: $input) { visit { id isComplete completedAt } userErrors { message path } } }`;
const VISIT_UNCOMPLETE = G`mutation UncompleteVisit($visitId: EncodedId!) {
  visitUncomplete(visitId: $visitId) { visit { id isComplete } userErrors { message path } } }`;
const VISIT_DELETE = G`mutation DeleteVisits($visitIds: [EncodedId!]!) {
  visitDelete(visitIds: $visitIds) { visits { id } userErrors { message path } } }`;
const VISIT_SUMMARY = G`query VisitSummary($id: EncodedId!) {
  visit(id: $id) { id title startAt endAt isComplete client { name } job { jobNumber } } }`;

const TASK_CREATE = G`mutation CreateTask($input: TaskCreateInput!, $clientId: EncodedId, $propertyId: EncodedId, $quoteId: EncodedId, $requestId: EncodedId) {
  taskCreate(input: $input, clientId: $clientId, propertyId: $propertyId, quoteId: $quoteId, requestId: $requestId) { task { id title startAt } userErrors { message path } } }`;
const EVENT_CREATE = G`mutation CreateEvent($input: EventCreateInput!) {
  eventCreate(input: $input) { event { id title startAt endAt } userErrors { message path } } }`;

/** Turns a local date+time in a timezone into an absolute ISO timestamp. */
function zonedISO(date: string, time: string | undefined, tz: string, endOfDay = false): string {
  const t = time ? (time.length === 5 ? `${time}:00` : time) : endOfDay ? "23:59:59" : "00:00:00";
  const guess = new Date(`${date}T${t}Z`);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(guess)
    .reduce((a: any, p) => ((a[p.type] = p.value), a), {});
  const asIfUTC = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return new Date(guess.getTime() - (asIfUTC - guess.getTime())).toISOString();
}

export function registerSchedule(server: McpServer, ctx: Ctx) {
  tool(server, ctx, {
    name: "jobber_get_schedule",
    title: "Schedule / calendar",
    description:
      "Everything on the calendar between two days: visits, assessments, tasks and events, in time order. Use for 'what's on today/this week', or one team member's day.",
    kind: "read",
    input: {
      fromDate: z.string().describe("YYYY-MM-DD"),
      toDate: z.string().optional().describe("YYYY-MM-DD, inclusive. Defaults to fromDate."),
      types: z.array(z.enum(["VISIT", "ASSESSMENT", "BASIC_TASK", "EVENT"])).optional().describe("Default: all"),
      assignedTo: z.array(z.string()).optional().describe("Only items for these user ids"),
      includeUnassigned: z.boolean().optional(),
      timezone: z.string().optional(),
      ...paging,
    },
    run: async ({ fromDate, toDate, types, assignedTo, includeUnassigned, timezone, first, after }) => {
      const tz = timezone || (await accountTimezone(ctx));
      const occursWithin = { startAt: zonedISO(fromDate, undefined, tz), endAt: zonedISO(toDate ?? fromDate, undefined, tz, true) };
      const kinds = types?.length ? types : [undefined];
      const all: any[] = [];
      let more = false;
      for (const k of kinds) {
        const d = await ctx.q(SCHEDULE, { first, after, filter: clean({ occursWithin, scheduleItemType: k, assignedTo, includeUnassigned }) });
        const p = page(d.scheduledItems);
        all.push(...p.items);
        more ||= p.hasNextPage;
      }
      all.sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)));
      return {
        timezone: tz,
        items: all.map(({ taskClient, assessmentProperty, ...i }) => ({ ...i, client: i.client ?? taskClient, property: i.property ?? assessmentProperty, type: i.__typename, __typename: undefined, assignedUsers: i.assignedUsers ? nodes(i.assignedUsers).map((u: any) => u.name.full) : undefined })),
        hasMore: more,
      };
    },
  });

  tool(server, ctx, {
    name: "jobber_list_visits",
    title: "List visits",
    description: "Lists job visits with filters: status (LATE, TODAY, UPCOMING, UNSCHEDULED, COMPLETED, ACTIVE), dates, assigned user, invoiced or not.",
    kind: "read",
    input: {
      status: z.enum(["ACTIVE", "COMPLETED", "LATE", "TODAY", "UNSCHEDULED", "UPCOMING"]).optional(),
      startAt: dateRange,
      completedAt: dateRange,
      assignedTo: z.string().optional(),
      invoiceStatus: z.enum(["INVOICED_ONLY", "UNINVOICED_ONLY"]).optional(),
      ...paging,
    },
    run: async ({ status, startAt, completedAt, assignedTo, invoiceStatus, first, after }) => {
      const filter = clean({ status, startAt: range(startAt), completedAt: range(completedAt), assignedTo, invoiceStatus });
      const p = page((await ctx.q(VISITS, { first, after, filter: Object.keys(filter).length ? filter : undefined })).visits);
      return { ...p, items: p.items.map((v: any) => ({ ...v, assignedUsers: nodes(v.assignedUsers) })) };
    },
  });

  tool(server, ctx, {
    name: "jobber_create_visit",
    title: "Add visit to job",
    description: "Adds a visit to an existing job, optionally assigned to team members.",
    kind: "write",
    input: {
      jobId: z.string(),
      title: z.string().optional(),
      instructions: z.string().optional(),
      assignTo: z.array(z.string()).optional(),
      notifyTeam: z.boolean().optional(),
      ...scheduleFields,
    },
    run: async ({ jobId, title, instructions, assignTo, notifyTeam, date, startTime, endTime, endDate, timezone }) => {
      const schedule = clean({
        startAt: await localDT(ctx, date, startTime, timezone),
        endAt: endTime || endDate ? await localDT(ctx, endDate ?? date, endTime, timezone) : undefined,
        teamMemberIdsToAssign: assignTo,
        notifyTeam,
      });
      return (await ctx.q(VISIT_CREATE, { jobId, input: { visits: [clean({ title, instructions, schedule })] } })).visitCreate.createdVisits;
    },
  });

  tool(server, ctx, {
    name: "jobber_reschedule_visit",
    title: "Reschedule visit",
    description: "Moves a visit to a new day/time. Tell the user if the client should be told; Jobber's API doesn't notify them.",
    kind: "write",
    input: { visitId: z.string(), ...scheduleFields },
    run: async ({ visitId, date, startTime, endTime, endDate, timezone }) =>
      (await ctx.q(VISIT_SCHED, {
        id: visitId,
        input: clean({
          startAt: await localDT(ctx, date, startTime, timezone),
          endAt: endTime || endDate ? await localDT(ctx, endDate ?? date, endTime, timezone) : undefined,
        }),
      })).visitEditSchedule.visit,
  });

  tool(server, ctx, {
    name: "jobber_assign_visit",
    title: "Assign team to visit",
    description: "Sets who is assigned to a visit (replaces the current list). User ids from jobber_list_team.",
    kind: "write",
    input: { visitId: z.string(), userIds: z.array(z.string()) },
    run: async ({ visitId, userIds }) => {
      const v = (await ctx.q(VISIT_ASSIGN, { visitId, input: { assignedUserIds: userIds } })).visitEditAssignedUsers.visit;
      return { ...v, assignedUsers: nodes(v.assignedUsers) };
    },
  });

  tool(server, ctx, {
    name: "jobber_update_visit",
    title: "Update visit details",
    description: "Changes a visit's title or instructions, or marks it complete / not complete.",
    kind: "write",
    input: {
      visitId: z.string(),
      title: z.string().optional(),
      instructions: z.string().optional(),
      complete: z.boolean().optional().describe("true = mark complete, false = mark not complete"),
      completedAt: z.string().optional().describe("ISO time it was completed; defaults to now"),
    },
    run: async ({ visitId, title, instructions, complete, completedAt }) => {
      const out: any = {};
      if (title !== undefined || instructions !== undefined)
        out.visit = (await ctx.q(VISIT_EDIT, { id: visitId, attributes: clean({ title, instructions }) })).visitEdit.visit;
      if (complete === true) out.completed = (await ctx.q(VISIT_COMPLETE, { visitId, input: clean({ completedAt }) })).visitComplete.visit;
      if (complete === false) out.uncompleted = (await ctx.q(VISIT_UNCOMPLETE, { visitId })).visitUncomplete.visit;
      return Object.keys(out).length ? out : "Nothing to change.";
    },
  });

  tool(server, ctx, {
    name: "jobber_delete_visits",
    title: "Delete visits",
    description: "Deletes one or more visits. Can't be undone, so it needs the user's confirmation.",
    kind: "destructive",
    input: { visitIds: z.array(z.string()).min(1), ...confirmField },
    run: async ({ visitIds, confirm }) => {
      if (!confirm) {
        const items = [];
        for (const id of visitIds.slice(0, 20)) items.push((await ctx.q(VISIT_SUMMARY, { id })).visit);
        return preview(`Delete ${visitIds.length} visit(s) permanently`, items);
      }
      return (await ctx.q(VISIT_DELETE, { visitIds })).visitDelete;
    },
  });

  tool(server, ctx, {
    name: "jobber_create_task",
    title: "Create task",
    description: "Creates a to-do/task on the calendar, optionally linked to a client, property, quote or request, and assigned to team members.",
    kind: "write",
    input: {
      title: z.string(),
      instructions: z.string().optional(),
      startAt: z.string().optional().describe("ISO date-time"),
      endAt: z.string().optional(),
      allDay: z.boolean().optional(),
      assignTo: z.array(z.string()).optional(),
      clientId: z.string().optional(),
      propertyId: z.string().optional(),
      quoteId: z.string().optional(),
      requestId: z.string().optional(),
    },
    run: async ({ title, instructions, startAt, endAt, allDay, assignTo, ...links }) =>
      (await ctx.q(TASK_CREATE, { input: clean({ title, instructions, startAt, endAt, allDay, assignedTo: assignTo }), ...clean(links) })).taskCreate.task,
  });

  tool(server, ctx, {
    name: "jobber_create_event",
    title: "Create calendar event",
    description: "Adds a calendar event that isn't client work (e.g. team meeting, vehicle service, day off).",
    kind: "write",
    input: {
      title: z.string(),
      description: z.string().optional(),
      startAt: z.string().describe("ISO date-time"),
      endAt: z.string().optional(),
      allDay: z.boolean().optional(),
      recurrence: z.string().optional().describe("iCal RRULE"),
    },
    run: async ({ recurrence, ...f }) => (await ctx.q(EVENT_CREATE, { input: clean({ ...f, recurrenceRule: recurrence }) })).eventCreate.event,
  });
}
