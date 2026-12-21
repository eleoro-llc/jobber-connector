// End-to-end test: drives every tool through MCP against a real (test) Jobber account.
// Usage: node scripts/e2e.mjs <base-url> <tokenfile>
// Creates records prefixed "ZZ Test" and archives/closes them at the end.
import fs from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [base, tokFile] = process.argv.slice(2);
const { access_token } = JSON.parse(fs.readFileSync(tokFile, "utf8"));
const mcp = new Client({ name: "e2e", version: "1" });
await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${access_token}` } } }));

const results = [];
const used = new Set();
async function call(name, args = {}, { expectError = false } = {}) {
  used.add(name);
  const t0 = Date.now();
  const r = await mcp.callTool({ name, arguments: args });
  const text = r.content.map((c) => c.text).join("\n");
  const ok = expectError ? !!r.isError : !r.isError;
  results.push({ name, ok, ms: Date.now() - t0, note: ok ? "" : text.slice(0, 400) });
  console.log(`${ok ? "PASS" : "FAIL"} ${name} (${Date.now() - t0}ms)${ok ? "" : "\n     " + text.slice(0, 400)}`);
  try { return JSON.parse(text); } catch { return text; }
}
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const stamp = Date.now().toString().slice(-5);

// --- account & reference data
await call("jobber_account");
await call("jobber_business_snapshot", { sinceDays: 30 });
const team = await call("jobber_list_team");
const me = team.items?.[0]?.id;
await call("jobber_list_tax_rates");
await call("jobber_schema_search", { keyword: "invoice" });
await call("jobber_schema_search", { type: "ClientCreateInput" });
await call("jobber_graphql", { query: "{ clients(first: 2) { nodes { id name } } }" });
await call("jobber_graphql", { query: "mutation { clientArchive(clientId: \"x\") { userErrors { message } } }" }, { expectError: true });

// --- price list
const prod = await call("jobber_save_product", { name: `ZZ Test Lawn Mowing ${stamp}`, price: 55, category: "SERVICE", description: "Weekly mow", taxable: false });
await call("jobber_save_product", { productId: prod?.id, price: 60 });
await call("jobber_list_products", { searchTerm: "ZZ Test" });

// --- clients
await call("jobber_find_duplicate_clients", { name: `ZZ Test Henderson ${stamp}` });
const created = await call("jobber_create_client", {
  firstName: "ZZ Test", lastName: `Henderson ${stamp}`,
  phones: [{ number: "555-010-1234", description: "MOBILE", primary: true, smsAllowed: false }],
  emails: [{ address: `zz.test.${stamp}@example.com`, primary: true }],
  billingAddress: { street1: "12 Oak St", city: "Raleigh", province: "NC", postalCode: "27601", country: "US" },
  propertyAddress: { street1: "12 Oak St", city: "Raleigh", province: "NC", postalCode: "27601", country: "US" },
  tags: ["zz-test"], leadSource: "Google",
});
const clientId = created?.client?.id;
let propertyId = created?.client?.propertyIds?.[0];
const c = await call("jobber_get_client", { clientId });
propertyId ??= c?.properties?.[0]?.id;
await call("jobber_update_client", { clientId, tagsToAdd: ["spring-cleanup"], receivesReviewRequests: false });
await call("jobber_add_client_note", { clientId, message: "ZZ Test note: gate code 1234", pinned: true });
const prop2 = await call("jobber_add_property", { clientId, address: { street1: "99 Lake Rd", city: "Cary", province: "NC", postalCode: "27511" }, name: "Lake house" });
await call("jobber_update_property", { propertyId: prop2?.[0]?.id, name: "Lake house (back gate)" });
await call("jobber_search_properties", { searchTerm: "Lake Rd" });
await call("jobber_search_clients", { searchTerm: `Henderson ${stamp}` });
await call("jobber_search_clients", { tags: ["zz-test"], first: 5 });

// --- request & assessment
const req = await call("jobber_create_request", {
  clientId, propertyId, title: "ZZ Test spring cleanup", details: "Wants beds edged and mulched", leadSource: "Google",
  assessment: { date: day(1), startTime: "10:00", endTime: "11:00", instructions: "Walk the yard", assignTo: me ? [me] : undefined },
});
const requestId = req?.request?.id;
await call("jobber_add_request_note", { requestId, message: "Prefers mornings" });
const reqd = await call("jobber_get_request", { requestId });
const assessmentId = reqd?.assessment?.id;
await call("jobber_update_request", { requestId, title: "ZZ Test spring cleanup (front + back)" });
await call("jobber_schedule_assessment", { assessmentId, date: day(2), startTime: "09:00", endTime: "09:30" });
await call("jobber_complete_assessment", { assessmentId, action: "complete" });
await call("jobber_list_requests", { clientId });

// --- quote
const q = await call("jobber_create_quote", {
  clientId, propertyId, requestId, title: "ZZ Test spring cleanup", message: "Thanks for having us out!",
  lineItems: [
    { name: "Bed edging", quantity: 1, unitPrice: 150 },
    { name: "Mulch (yards)", quantity: 4, unitPrice: 65, category: "PRODUCT" },
    { name: prod?.name ?? "Mowing", quantity: 1, unitPrice: 60, productOrServiceId: prod?.id },
  ],
});
const quoteId = q?.quote?.id;
const qd = await call("jobber_get_quote", { quoteId });
await call("jobber_update_quote", {
  quoteId, message: "Updated message",
  addLineItems: [{ name: "Haul away debris", quantity: 1, unitPrice: 40 }],
  editLineItems: [{ lineItemId: qd?.lineItems?.[1]?.id, quantity: 5 }],
  removeLineItemIds: [qd?.lineItems?.[2]?.id],
});
await call("jobber_add_quote_note", { quoteId, message: "Client asked about weekly service" });
await call("jobber_list_quotes", { clientId });
await call("jobber_list_quote_templates");

// --- job from quote
const j = await call("jobber_create_job", {
  propertyId, quoteId, title: "ZZ Test spring cleanup", instructions: "Back gate code 1234",
  startDate: day(3), startTime: "08:00", endTime: "12:00", assignTo: me ? [me] : undefined,
  lineItems: [{ name: "Bed edging", quantity: 1, unitPrice: 150 }],
});
const jobId = j?.job?.id;
const jd = await call("jobber_get_job", { jobId });
await call("jobber_update_job", { jobId, instructions: "Back gate code 1234, dog in yard", addLineItems: [{ name: "Extra mulch", quantity: 1, unitPrice: 65 }] });
await call("jobber_add_job_note", { jobId, message: "Bring the edger" });
const v = await call("jobber_create_visit", { jobId, date: day(4), startTime: "13:00", endTime: "15:00", title: "Follow-up touch up", assignTo: me ? [me] : undefined });
const visitId = v?.[0]?.id ?? jd?.visits?.[0]?.id;
await call("jobber_reschedule_visit", { visitId, date: day(5), startTime: "14:00", endTime: "16:00" });
if (me) await call("jobber_assign_visit", { visitId, userIds: [me] });
await call("jobber_update_visit", { visitId, instructions: "Touch up beds", complete: true });
await call("jobber_list_visits", { startAt: { after: day(0), before: day(10) } });
await call("jobber_get_schedule", { fromDate: day(0), toDate: day(7) });
await call("jobber_list_jobs", { clientId });
await call("jobber_list_jobs", { status: "upcoming", first: 5 });

// --- invoice
const inv = await call("jobber_create_invoice", { jobId, message: "Thank you!", dueInDays: 15 });
const invoiceId = inv?.invoice?.id;
await call("jobber_get_invoice", { invoiceId });
await call("jobber_update_invoice", { invoiceId, subject: "ZZ Test spring cleanup invoice", dueInDays: 30 });
await call("jobber_mark_invoice_sent", { invoiceId });
await call("jobber_add_invoice_note", { invoiceId, message: "Called, will pay Friday" });
await call("jobber_outstanding_invoices", { maxInvoices: 50 });
await call("jobber_list_invoices", { clientId });
const pv = await call("jobber_close_invoice", { invoiceId, action: "MARK_RECEIVED" });
if (!pv?.preview) results.push({ name: "preview-guard close_invoice", ok: false, note: "no preview" });
await call("jobber_close_invoice", { invoiceId, action: "MARK_RECEIVED", confirm: true });
await call("jobber_list_payments", { first: 5 });

// --- manual invoice (no job)
await call("jobber_create_invoice", { clientId, lineItems: [{ name: "ZZ Test consult", quantity: 1, unitPrice: 75 }], subject: "ZZ Test consult" });

// --- expenses, timesheets, tasks, events
const ex = await call("jobber_save_expense", { title: "ZZ Test mulch purchase", total: 120.5, linkedJobId: jobId, date: day(0) });
await call("jobber_save_expense", { expenseId: ex?.id, total: 125 });
await call("jobber_list_expenses", { searchTerm: "ZZ Test" });
await call("jobber_delete_expense", { expenseId: ex?.id });
await call("jobber_delete_expense", { expenseId: ex?.id, confirm: true });
await call("jobber_list_timesheets", { first: 5 });
await call("jobber_create_task", { title: "ZZ Test call back Henderson", clientId, startAt: `${day(1)}T15:00:00Z`, assignTo: me ? [me] : undefined });
await call("jobber_create_event", { title: "ZZ Test team meeting", startAt: `${day(2)}T13:00:00Z`, endAt: `${day(2)}T14:00:00Z` });

// --- cleanup (also exercises the destructive tools)
await call("jobber_close_job", { jobId });
await call("jobber_close_job", { jobId, confirm: true, incompleteVisits: "DESTROY_ALL" });
await call("jobber_close_job", { jobId, reopen: true });
await call("jobber_close_job", { jobId, confirm: true, incompleteVisits: "DESTROY_ALL" });
await call("jobber_delete_visits", { visitIds: [visitId] });
await call("jobber_archive_quote", { quoteId });
// Jobber refuses to archive converted requests and clients with open invoices/tasks (business rules),
// so archive a fresh lead + request that have neither.
const lead = await call("jobber_create_client", { firstName: "ZZ Test", lastName: `Archive ${stamp}` });
const leadReq = await call("jobber_create_request", { clientId: lead?.client?.id, title: "ZZ Test lost lead" });
await call("jobber_archive_request", { requestId: leadReq?.request?.id });
await call("jobber_archive_request", { requestId: leadReq?.request?.id, confirm: true });
await call("jobber_archive_request", { requestId: leadReq?.request?.id, restore: true, confirm: true });
await call("jobber_archive_request", { requestId: leadReq?.request?.id, confirm: true });
await call("jobber_save_product", { productId: prod?.id, visible: false });
await call("jobber_archive_client", { clientId: lead?.client?.id });
await call("jobber_archive_client", { clientId: lead?.client?.id, confirm: true });
await call("jobber_archive_client", { clientId: lead?.client?.id, restore: true, confirm: true });
await call("jobber_archive_client", { clientId: lead?.client?.id, confirm: true });
// The main test client keeps an open draft invoice + task, so Jobber must refuse to archive it:
await call("jobber_archive_client", { clientId, confirm: true }, { expectError: true });

const { tools } = await mcp.listTools();
const untested = tools.map((t) => t.name).filter((n) => !used.has(n));
const fails = results.filter((r) => !r.ok);
console.log(`\n${results.length - fails.length}/${results.length} calls passed; ${tools.length - untested.length}/${tools.length} tools exercised`);
if (untested.length) console.log("Untested:", untested.join(", "));
fs.writeFileSync(tokFile.replace(/[^/]+$/, "e2e-results.json"), JSON.stringify({ results, untested }, null, 1));
await mcp.close();
