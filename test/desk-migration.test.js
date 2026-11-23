// Migration 0002 (Provefirst Desk) on an existing Pulse v3 database: Booked → Qualified,
// saved stage rules follow, and the LeadFlow views/triggers write real Pulse rows.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import initSqlJs from "sql.js/dist/sql-asm.js";
import { normalizeStage, PIPELINE_STAGES } from "../src/shared.js";

const sql = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
const rows = (db, query, params = []) => {
  const st = db.prepare(query);
  st.bind(params);
  const out = [];
  while (st.step()) out.push(st.getAsObject());
  st.free();
  return out;
};

async function v3WithData() {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.exec("PRAGMA foreign_keys=ON");
  db.exec(sql("0001_initial.sql"));
  const t = "2026-11-01T00:00:00.000Z";
  db.run("INSERT INTO contacts(id,first_name,last_name,email,tags,created_at,updated_at) VALUES('c1','Ada','Lovelace','ada@example.test','[]',?,?)", [t, t]);
  db.run("INSERT INTO opportunities(id,title,contact_id,stage,value_cents,position,created_at,updated_at) VALUES('o1','Kitchen remodel','c1','Booked',900000,0,?,?)", [t, t]);
  db.run("INSERT INTO opportunities(id,title,contact_id,stage,value_cents,position,created_at,updated_at) VALUES('o2','Fence repair','c1','Contacted',120000,0,?,?)", [t, t]);
  db.run("INSERT INTO tasks(id,title,contact_id,due_date,priority,status,created_at,updated_at) VALUES('t1','Call Ada','c1','2026-11-05','High','Open',?,?)", [t, t]);
  db.run("INSERT INTO app_metadata(key,value,created_at) VALUES('sales_workspace',?,'2026-11-01T00:00:00.000Z')", [JSON.stringify({ tasks: {}, spawned: {}, rules: [{ id: "r1", stage: "Booked", title: "Send prep checklist", dueInDays: 1, priority: "Medium", enabled: false }], views: [] })]);
  return db;
}

test("0002 reconciles Booked into Qualified and keeps every existing row", async () => {
  const db = await v3WithData();
  db.exec(sql("0002_provefirst_desk.sql"));
  assert.equal(rows(db, "SELECT MAX(version) v FROM schema_migrations")[0].v, 4);
  assert.deepEqual(rows(db, "SELECT id,stage,value_cents,source,urgency FROM opportunities ORDER BY id"), [
    { id: "o1", stage: "Qualified", value_cents: 900000, source: "other", urgency: "normal" },
    { id: "o2", stage: "Contacted", value_cents: 120000, source: "other", urgency: "normal" },
  ]);
  assert.equal(rows(db, "SELECT COUNT(*) n FROM tasks")[0].n, 1);
  const workspace = JSON.parse(rows(db, "SELECT value FROM app_metadata WHERE key='sales_workspace'")[0].value);
  assert.equal(workspace.rules[0].stage, "Qualified");
  assert.throws(() => db.run("UPDATE opportunities SET stage='Booked' WHERE id='o1'"), /CHECK constraint failed/);
  assert.deepEqual(rows(db, "SELECT id,stage,contact_name,service,estimated_value_cents FROM leads ORDER BY id"), [
    { id: "o1", stage: "qualified", contact_name: "Ada Lovelace", service: "Kitchen remodel", estimated_value_cents: 900000 },
    { id: "o2", stage: "contacted", contact_name: "Ada Lovelace", service: "Fence repair", estimated_value_cents: 120000 },
  ]);
  // Pulse-only tasks are not desk follow-ups until linked to a deal.
  assert.equal(rows(db, "SELECT COUNT(*) n FROM follow_ups")[0].n, 0);
});

test("stage mapping is one-to-one and Booked stays an input alias", () => {
  assert.deepEqual(PIPELINE_STAGES, ["New Lead", "Contacted", "Qualified", "Proposal", "Won", "Lost"]);
  assert.equal(normalizeStage("Booked"), "Qualified");
  assert.equal(normalizeStage("Proposal"), "Proposal");
});

test("desk writes through the views create Pulse contacts, deals, tasks and activity", async () => {
  const db = await v3WithData();
  db.exec(sql("0002_provefirst_desk.sql"));
  const t = "2026-11-22T10:00:00.000Z";
  const insert = (id, name, email, stage) =>
    db.run(
      "INSERT INTO leads(id,contact_name,phone,email,service,source,stage,estimated_value_cents,urgency,city,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [id, name, "555-0100", email, "Water heater", "website", stage, 250000, "high", "Pasadena", null, t, t],
    );
  insert("lead_a", "Ada Lovelace", "ADA@example.test", "qualified");
  // Same email reuses the contact; new email creates one.
  assert.equal(rows(db, "SELECT contact_id FROM opportunities WHERE id='lead_a'")[0].contact_id, "c1");
  assert.equal(rows(db, "SELECT city FROM contacts WHERE id='c1'")[0].city, "Pasadena");
  insert("lead_b", "Grace Brewster Hopper", "grace@example.test", "new");
  assert.deepEqual(rows(db, "SELECT first_name,last_name FROM contacts WHERE id='ct_lead_b'")[0], { first_name: "Grace", last_name: "Brewster Hopper" });
  // Appended to the end of the target column.
  assert.deepEqual(rows(db, "SELECT id,position FROM opportunities WHERE stage='Qualified' ORDER BY position"), [{ id: "o1", position: 0 }, { id: "lead_a", position: 1 }]);
  const rev = rows(db, "SELECT revision FROM board_state")[0].revision;
  // A touch (updated_at only) does not invalidate Pulse's board; a stage move does.
  db.run("UPDATE leads SET updated_at=? WHERE id='lead_b'", ["2026-11-22T11:00:00.000Z"]);
  assert.equal(rows(db, "SELECT revision FROM board_state")[0].revision, rev);
  db.run("UPDATE leads SET stage='won', updated_at=? WHERE id='lead_b'", ["2026-11-22T12:00:00.000Z"]);
  assert.equal(rows(db, "SELECT revision FROM board_state")[0].revision, rev + 1);
  assert.equal(rows(db, "SELECT stage FROM opportunities WHERE id='lead_b'")[0].stage, "Won");

  db.run("INSERT INTO follow_ups(id,lead_id,due_at,reason,status,created_at,due_date) VALUES('fu1','lead_a','2026-11-25T01:00:00.000Z','Quote call','scheduled',?,'2026-11-24')", [t]);
  assert.deepEqual(rows(db, "SELECT contact_id,opportunity_id,due_date,status FROM tasks WHERE id='fu1'")[0], { contact_id: "c1", opportunity_id: "lead_a", due_date: "2026-11-24", status: "Open" });
  db.run("UPDATE follow_ups SET status='cancelled' WHERE id='fu1'");
  assert.equal(rows(db, "SELECT status FROM follow_ups WHERE id='fu1'")[0].status, "cancelled");
  db.run("UPDATE follow_ups SET status='scheduled' WHERE id='fu1'");
  assert.deepEqual(rows(db, "SELECT status,cancelled_at,completed_at FROM tasks WHERE id='fu1'")[0], { status: "Open", cancelled_at: null, completed_at: null });

  db.run("INSERT INTO interactions VALUES('i1','lead_a','sms','inbound','Asked for Tuesday','2026-11-22T13:00:00.000Z')");
  const summaries = rows(db, "SELECT summary FROM activities ORDER BY created_at").map((r) => r.summary);
  assert.ok(summaries.includes("AI desk created Water heater in Qualified"));
  assert.ok(summaries.includes("AI desk moved Water heater to Won"));
  assert.ok(summaries.includes("AI desk logged inbound sms: Asked for Tuesday"));
  // Deleting a deal in Pulse removes its desk follow-ups and interactions.
  db.run("DELETE FROM opportunities WHERE id='lead_a'");
  assert.equal(rows(db, "SELECT COUNT(*) n FROM tasks WHERE id='fu1'")[0].n, 0);
  assert.equal(rows(db, "SELECT COUNT(*) n FROM interactions")[0].n, 0);
});
