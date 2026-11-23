// Provefirst Desk end-to-end: the LeadFlow MCP tools (/mcp) and the Pulse owner app (/api)
// read and write the same D1 rows through migrations/0002_provefirst_desk.sql.
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:workers";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { deriveCredential } from "../../src/auth/password.js";
import worker from "../../src/worker.js";

const ORIGIN = "https://pulse.test";

async function api(path, options = {}, auth = {}) {
  const headers = new Headers({
    Origin: ORIGIN,
    "CF-Connecting-IP": "127.0.0.1",
    Accept: "application/json",
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...auth,
  });
  const response = await worker.fetch(
    new Request(`${ORIGIN}/api${path}`, {
      method: options.method || (options.body ? "POST" : "GET"),
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    }),
    env,
  );
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : {} };
}

async function owner() {
  const response = await worker.fetch(
    new Request(`${ORIGIN}/api/auth/setup`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "CF-Connecting-IP": "127.0.0.1",
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        email: "owner@example.test",
        ...(await deriveCredential("Correct Horse Battery Staple!")),
        setupToken: env.SETUP_TOKEN,
      }),
    }),
    env,
  );
  expect(response.status).toBe(201);
  const raw = response.headers.getSetCookie();
  const csrf = raw.find((c) => c.startsWith("__Host-pulse_csrf="))?.split(";")[0].slice("__Host-pulse_csrf=".length) || "";
  const auth = { Cookie: raw.map((c) => c.split(";")[0]).join("; "), "X-CSRF-Token": decodeURIComponent(csrf) };
  return (path, options) => api(path, options, auth);
}

async function desk(token = env.LEADFLOW_AUTH_TOKEN) {
  const transport = new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
    fetch: (input, init) => {
      const request = new Request(input, init);
      request.headers.set("Authorization", `Bearer ${token}`);
      return worker.fetch(request, env);
    },
  });
  const client = new Client({ name: "desk-test", version: "0.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(transport);
  return client;
}

async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(`${name} failed: ${JSON.stringify(result.structuredContent ?? result.content)}`);
  return result.structuredContent;
}

describe("Provefirst Desk: MCP and the Pulse owner app share one D1", () => {
  it("refuses /mcp without the bearer token and lists all 11 tools with it", async () => {
    const bare = await worker.fetch(new Request(`${ORIGIN}/mcp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }), env);
    expect(bare.status).toBe(401);
    const wrong = await worker.fetch(
      new Request(`${ORIGIN}/mcp`, { method: "POST", headers: { Authorization: "Bearer wrong-token-0123456789" }, body: "{}" }),
      env,
    );
    expect(wrong.status).toBe(401);
    const off = await worker.fetch(
      new Request(`${ORIGIN}/mcp`, { method: "POST", headers: { Authorization: "Bearer anything-long-enough" }, body: "{}" }),
      { ...env, LEADFLOW_AUTH_TOKEN: undefined },
    );
    expect(off.status).toBe(503);
    const client = await desk();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "create_lead", "export_leads_csv", "get_lead", "list_due_follow_ups", "log_interaction", "pipeline_summary",
      "schedule_follow_up", "score_lead", "search_leads", "set_follow_up_status", "update_lead",
    ]);
    // Never seeds: a fresh desk database has no leads.
    expect((await call(client, "search_leads", {})).leads).toHaveLength(0);
    await client.close();
  });

  it("a lead created through an MCP tool appears in the Pulse owner app", async () => {
    const pulse = await owner();
    const client = await desk();
    const { lead } = await call(client, "create_lead", {
      contactName: "Marina Cho",
      phone: "555-0101",
      email: "Marina.Cho@example.test",
      service: "Tankless water heater install",
      source: "website",
      stage: "qualified",
      estimatedValueCents: 480000,
      urgency: "high",
      city: "Pasadena",
    });
    expect(lead.stage).toBe("qualified");

    const board = await pulse("/opportunities");
    expect(board.status).toBe(200);
    expect(board.body.stages.Qualified.map((o) => o.id)).toEqual([lead.id]);
    expect(board.body.stages.Qualified[0]).toMatchObject({ title: "Tankless water heater install", value: 4800, source: "website", urgency: "high" });
    const contacts = await pulse("/contacts");
    expect(contacts.body.contacts.find((c) => c.email === "marina.cho@example.test")).toMatchObject({ first_name: "Marina", last_name: "Cho", phone: "555-0101" });

    const due = "2026-12-01T17:30:00.000Z";
    const { followUp } = await call(client, "schedule_follow_up", { leadId: lead.id, dueAt: due, reason: "Send install quote" });
    await call(client, "log_interaction", { leadId: lead.id, channel: "call", direction: "outbound", summary: "Left a voicemail about the quote" });
    const tasks = await pulse("/tasks");
    expect(tasks.body.tasks.find((t) => t.id === followUp.id)).toMatchObject({ title: "Send install quote", status: "Open", due_date: "2026-12-01", opportunity_id: lead.id });

    const dashboard = await pulse("/dashboard");
    expect(dashboard.body.metrics.openPipeline).toBe(4800);
    expect(dashboard.body.metrics.weightedPipeline).toBe(1920);
    const summaries = dashboard.body.activity.map((a) => a.summary).join("\n");
    expect(summaries).toContain("AI desk created Tankless water heater install in Qualified");
    expect(summaries).toContain("AI desk scheduled follow-up Send install quote");
    expect(summaries).toContain("AI desk logged outbound call");

    // An MCP stage move keeps Pulse's board revision honest and lands at the end of the column.
    const before = await env.DB.prepare("SELECT revision FROM board_state WHERE id=1").first();
    // Logging and scheduling touch the lead (as in LeadFlow), so read the fresh concurrency token.
    const fresh = (await call(client, "get_lead", { leadId: lead.id })).lead;
    await call(client, "update_lead", { leadId: lead.id, stage: "proposal", expectedUpdatedAt: fresh.updatedAt });
    const after = await env.DB.prepare("SELECT revision FROM board_state WHERE id=1").first();
    expect(after.revision).toBeGreaterThan(before.revision);
    expect((await pulse("/opportunities")).body.stages.Proposal.map((o) => o.id)).toEqual([lead.id]);

    // Completing in MCP completes the Pulse task.
    await call(client, "set_follow_up_status", { followUpId: followUp.id, status: "done" });
    expect((await pulse("/tasks")).body.tasks.find((t) => t.id === followUp.id).status).toBe("Completed");
    await client.close();
  });

  it("a lead created in the Pulse owner app appears in MCP search_leads and get_lead", async () => {
    const pulse = await owner();
    const contact = await pulse("/contacts", { body: { first_name: "Dev", last_name: "Patel", email: "dev@example.test", phone: "555-0199" } });
    expect(contact.status).toBe(201);
    const created = await pulse("/opportunities", {
      body: { title: "Panel upgrade", contact_id: contact.body.contact.id, stage: "Booked", value: 2500 },
    });
    expect(created.status).toBe(201);
    // "Booked" is accepted as an alias for the reconciled stage.
    expect(created.body.opportunity.stage).toBe("Qualified");
    const oid = created.body.opportunity.id;
    const task = await pulse("/tasks", { body: { title: "Confirm site visit", contact_id: contact.body.contact.id, due_date: "2026-12-03" } });
    expect(task.status).toBe(201);
    await env.DB.prepare("UPDATE tasks SET opportunity_id=? WHERE id=?").bind(oid, task.body.task.id).run();

    const client = await desk();
    const found = await call(client, "search_leads", { text: "panel" });
    expect(found.leads).toHaveLength(1);
    expect(found.leads[0].lead).toMatchObject({ id: oid, contactName: "Dev Patel", stage: "qualified", estimatedValueCents: 250000, email: "dev@example.test" });
    const detail = await call(client, "get_lead", { leadId: oid });
    expect(JSON.stringify(detail)).toContain("Confirm site visit");
    const due = await call(client, "list_due_follow_ups", { asOf: "2026-12-04T00:00:00.000Z" });
    expect(JSON.stringify(due)).toContain("Confirm site visit");
    const summary = await call(client, "pipeline_summary", {});
    expect(JSON.stringify(summary)).toMatch(/qualified/);

    // A Pulse stage move is what MCP reads next.
    const moved = await pulse(`/opportunities/${oid}`, { method: "PATCH", body: { stage: "Won" } });
    expect(moved.status).toBe(200);
    expect((await call(client, "get_lead", { leadId: oid })).lead.stage).toBe("won");
    await client.close();
  });

  it("MCP stage moves run the owner's saved stage rules", async () => {
    const pulse = await owner();
    expect((await pulse("/stage-rules", { body: { stage: "Qualified", title: "Book the estimate visit", dueInDays: 1 } })).status).toBe(201);
    const client = await desk();
    const { lead } = await call(client, "create_lead", { contactName: "Rosa Diaz", service: "Roof leak", source: "phone" });
    await call(client, "update_lead", { leadId: lead.id, stage: "qualified" });
    const tasks = (await pulse("/tasks")).body.tasks.filter((t) => t.title === "Book the estimate visit");
    expect(tasks).toHaveLength(1);
    expect(tasks[0].opportunity_id).toBe(lead.id);
    // ...and the rule's task is a follow-up the desk can see.
    expect(JSON.stringify(await call(client, "get_lead", { leadId: lead.id }))).toContain("Book the estimate visit");
    await client.close();
  });

  it("stale MCP writes are rejected after a Pulse edit", async () => {
    const pulse = await owner();
    const client = await desk();
    const { lead } = await call(client, "create_lead", { contactName: "Lee Wong", service: "Drain clearing", source: "referral" });
    await new Promise((r) => setTimeout(r, 5));
    expect((await pulse(`/opportunities/${lead.id}`, { method: "PATCH", body: { value: 300 } })).status).toBe(200);
    const result = await client.callTool({ name: "update_lead", arguments: { leadId: lead.id, notes: "x", expectedUpdatedAt: lead.updatedAt } });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.structuredContent)).toContain("CONFLICT");
    await client.close();
  });
});
