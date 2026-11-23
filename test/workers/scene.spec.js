import { describe, it, expect } from "vitest";
import { env } from "cloudflare:workers";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { deriveCredential } from "../../src/auth/password.js";
import { ownerCalendarDate } from "../../src/shared.js";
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
  return {
    status: response.status,
    headers: response.headers,
    body: text ? JSON.parse(text) : {},
  };
}

async function setupOwner() {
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
  const csrf =
    raw
      .find((c) => c.startsWith("__Host-pulse_csrf="))
      ?.split(";")[0]
      .slice("__Host-pulse_csrf=".length) || "";
  const auth = {
    Cookie: raw.map((c) => c.split(";")[0]).join("; "),
    "X-CSRF-Token": decodeURIComponent(csrf),
  };
  return (path, options) => api(path, options, auth);
}

async function deskClient() {
  const transport = new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
    fetch: (input, init) => {
      const request = new Request(input, init);
      request.headers.set("Authorization", `Bearer ${env.LEADFLOW_AUTH_TOKEN}`);
      return worker.fetch(request, env);
    },
  });
  const client = new Client(
    { name: "scene-test", version: "0.0.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  await client.connect(transport);
  return client;
}

async function callMcp(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) {
    throw new Error(`${name} failed: ${JSON.stringify(result.structuredContent ?? result.content)}`);
  }
  return result.structuredContent;
}

describe("GET /api/scene and public /demo-3d", () => {
  it("requires session authentication and stays read-only", async () => {
    const unauth = await api("/scene");
    expect(unauth.status).toBe(401);

    const pulse = await setupOwner();
    const empty = await pulse("/scene");
    expect(empty.status).toBe(200);
    expect(empty.headers.get("cache-control")).toBe("private, no-store");
    expect(empty.body.deals).toEqual([]);
    expect(empty.body.stages).toHaveLength(6);
    expect(empty.body.summary).toMatchObject({
      totalDeals: 0,
      openPipelineValue: 0,
      wonValue: 0,
      winRate: null,
      dueToday: 0,
    });

    const postScene = await pulse("/scene", { method: "POST", body: {} });
    expect(postScene.status).toBe(404);
  });

  it("returns live D1 deals, follow-ups due, interactions, stage totals, and win rate", async () => {
    const pulse = await setupOwner();
    const client = await deskClient();
    const today = ownerCalendarDate();

    const { lead: poolLead } = await callMcp(client, "create_lead", {
      contactName: "Marco Silva",
      phone: "555-0144",
      email: "marco.silva@example.test",
      service: "Saltwater pool remodel",
      source: "website",
      stage: "proposal",
      estimatedValueCents: 4500000,
      urgency: "high",
      city: "Pasadena",
    });

    await callMcp(client, "schedule_follow_up", {
      leadId: poolLead.id,
      dueAt: `${today}T18:00:00.000Z`,
      reason: "Confirm pebble finish quote",
    });

    await callMcp(client, "log_interaction", {
      leadId: poolLead.id,
      channel: "call",
      direction: "inbound",
      summary: "Homeowner requested timeline before Friday.",
    });

    const { lead: wonLead } = await callMcp(client, "create_lead", {
      contactName: "Claire Ortiz",
      phone: "555-0188",
      email: "claire.ortiz@example.test",
      service: "Commercial ACORD 25 agency bundle",
      source: "referral",
      stage: "won",
      estimatedValueCents: 1500000,
      urgency: "normal",
      city: "Glendale",
    });

    const { lead: lostLead } = await callMcp(client, "create_lead", {
      contactName: "Sam Park",
      phone: "555-0199",
      email: "sam.park@example.test",
      service: "Backyard synthetic turf lawn",
      source: "walk_in",
      stage: "lost",
      estimatedValueCents: 900000,
      urgency: "low",
      city: "Burbank",
    });

    await client.close();

    const scene = await pulse("/scene");
    expect(scene.status).toBe(200);
    expect(scene.body.summary).toMatchObject({
      totalDeals: 3,
      openDealsCount: 1,
      openPipelineValue: 45000,
      wonValue: 15000,
      lostValue: 9000,
      wonCount: 1,
      lostCount: 1,
      winRate: 50,
      dueToday: 1,
      dealsWithDueFollowUp: 1,
      today,
    });

    const proposalStage = scene.body.stages.find((s) => s.stage === "Proposal");
    expect(proposalStage).toMatchObject({
      count: 1,
      value: 45000,
      dueCount: 1,
    });

    const poolDeal = scene.body.deals.find((d) => d.id === poolLead.id);
    expect(poolDeal).toMatchObject({
      title: "Saltwater pool remodel",
      stage: "Proposal",
      value: 45000,
      source: "website",
      urgency: "high",
      kind: "pool",
      followUpDue: true,
      contact: {
        name: "Marco Silva",
        city: "Pasadena",
      },
      nextFollowUp: {
        reason: "Confirm pebble finish quote",
        dueDate: today,
        isDueToday: true,
        isDue: true,
      },
    });
    expect(poolDeal.recentInteractions[0]).toMatchObject({
      channel: "call",
      direction: "inbound",
      summary: "Homeowner requested timeline before Friday.",
    });

    const wonDeal = scene.body.deals.find((d) => d.id === wonLead.id);
    expect(wonDeal.kind).toBe("office");
    const lostDeal = scene.body.deals.find((d) => d.id === lostLead.id);
    expect(lostDeal.kind).toBe("turf");

    // Public /demo-3d shell must serve HTML without leaking private DB records
    const demo3d = await worker.fetch(new Request(`${ORIGIN}/demo-3d`), env);
    expect(demo3d.status).toBe(200);
    expect(demo3d.headers.get("content-type")).toContain("text/html");
    expect(demo3d.headers.get("cache-control")).toBe("private, no-store");
    expect(demo3d.headers.get("content-security-policy")).toContain("script-src 'self'");
    const html = await demo3d.text();
    expect(html).toContain('id="root"');
    expect(html).not.toContain("Marco Silva");
    expect(html).not.toContain("Saltwater pool remodel");
  });
});
