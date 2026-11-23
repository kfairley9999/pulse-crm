// Live end-to-end check for a deployed Provefirst Desk (staging by default).
// Reads secrets from an env file (never printed). Writes are tagged "desk-live-check".
// Usage: DESK_URL=https://… DESK_ENV_FILE=/path/to/file node scripts/desk-live-check.mjs [--read-only]
import { readFileSync } from "node:fs";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { deriveCredential } from "../src/auth/password.js";

const base = process.env.DESK_URL;
const secrets = Object.fromEntries(
  readFileSync(process.env.DESK_ENV_FILE, "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const readOnly = process.argv.includes("--read-only");
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: Boolean(ok), detail }); if (!ok) process.exitCode = 1; };

let cookie = "", csrf = "";
async function api(path, { method = "GET", body } = {}) {
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: { Origin: base, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie, "X-CSRF-Token": csrf } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = response.headers.getSetCookie?.() || [];
  if (set.length >= 2) {
    cookie = set.map((c) => c.split(";")[0]).join("; ");
    csrf = decodeURIComponent(set.find((c) => c.startsWith("__Host-pulse_csrf="))?.split(";")[0].slice("__Host-pulse_csrf=".length) || "");
  }
  const text = await response.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text.slice(0, 80) }; }
  return { status: response.status, body: json };
}

async function signIn() {
  const session = await api("/auth/session");
  if (session.body.setupRequired) {
    const setup = await api("/auth/setup", { method: "POST", body: { email: secrets.OWNER_EMAIL, ...(await deriveCredential(secrets.OWNER_PASSWORD)), setupToken: secrets.SETUP_TOKEN } });
    check("owner setup (staging test owner)", setup.status === 201, `status ${setup.status}`);
    return;
  }
  const challenge = await api(`/auth/challenge?email=${encodeURIComponent(secrets.OWNER_EMAIL)}`);
  const credential = await deriveCredential(secrets.OWNER_PASSWORD, challenge.body.salt);
  const login = await api("/auth/login", { method: "POST", body: { email: secrets.OWNER_EMAIL, ...credential } });
  check("owner sign-in", login.status === 200, `status ${login.status}`);
}

async function desk() {
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${secrets.LEADFLOW_AUTH_TOKEN}` } },
  });
  const client = new Client({ name: "desk-live-check", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(transport);
  return client;
}
const call = async (client, name, args) => {
  const r = await client.callTool({ name, arguments: args });
  if (r.isError) throw new Error(`${name}: ${JSON.stringify(r.structuredContent)}`);
  return r.structuredContent;
};

const health = await fetch(`${base}/api/health`);
check("GET /api/health", health.status === 200, `status ${health.status}`);
const noToken = await fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
check("/mcp without token is refused", noToken.status === 401, `status ${noToken.status}`);
const client = await desk();
const { tools } = await client.listTools();
check("MCP lists 11 tools", tools.length === 11, tools.map((t) => t.name).join(","));
const summary = await call(client, "pipeline_summary", {});
check("MCP pipeline_summary reads", summary && typeof summary === "object");

if (!readOnly) {
  await signIn();
  const stamp = Date.now();
  const { lead } = await call(client, "create_lead", {
    contactName: "Desk Check", email: `desk-live-check+${stamp}@example.test`, service: `desk-live-check MCP lead ${stamp}`,
    source: "website", stage: "qualified", estimatedValueCents: 12300, idempotencyKey: `desk-live-check-${stamp}`,
  });
  const { followUp } = await call(client, "schedule_follow_up", { leadId: lead.id, dueAt: new Date(stamp + 86400000).toISOString(), reason: `desk-live-check follow-up ${stamp}` });
  const board = await api("/opportunities");
  check("MCP lead appears in Pulse pipeline (Qualified)", board.body.stages?.Qualified?.some((o) => o.id === lead.id));
  const tasks = await api("/tasks");
  check("MCP follow-up appears in Pulse tasks", tasks.body.tasks?.some((t) => t.id === followUp.id && t.opportunity_id === lead.id));
  const dash = await api("/dashboard");
  check("Pulse dashboard shows the AI desk activity", JSON.stringify(dash.body.activity || []).includes(`desk-live-check MCP lead ${stamp}`));

  const contact = await api("/contacts", { method: "POST", body: { first_name: "Owner", last_name: "Check", email: `owner-live-check+${stamp}@example.test` } });
  const opp = await api("/opportunities", { method: "POST", body: { title: `desk-live-check Pulse deal ${stamp}`, contact_id: contact.body.contact?.id, stage: "Booked", value: 45 } });
  check("Pulse accepts legacy 'Booked' as Qualified", opp.body.opportunity?.stage === "Qualified", opp.body.opportunity?.stage || JSON.stringify(opp.body));
  const found = await call(client, "search_leads", { text: `Pulse deal ${stamp}` });
  check("Pulse deal appears in MCP search_leads (qualified)", found.leads?.[0]?.lead?.id === opp.body.opportunity?.id && found.leads[0].lead.stage === "qualified");
  const moved = await api(`/opportunities/${opp.body.opportunity.id}`, { method: "PATCH", body: { stage: "Won" } });
  const got = await call(client, "get_lead", { leadId: opp.body.opportunity.id });
  check("Pulse stage move is visible to MCP get_lead", moved.status === 200 && got.lead?.stage === "won");
  const fresh = (await call(client, "get_lead", { leadId: lead.id })).lead;
  await call(client, "update_lead", { leadId: lead.id, stage: "proposal", expectedUpdatedAt: fresh.updatedAt });
  const board2 = await api("/opportunities");
  check("MCP stage move is visible on the Pulse board", board2.body.stages?.Proposal?.some((o) => o.id === lead.id));
}
await client.close();
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : `  (${r.detail})`}`);
console.log(`${results.filter((r) => r.ok).length}/${results.length} passed`);
