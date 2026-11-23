-- Provefirst Desk: one schema for the Pulse owner app and the LeadFlow MCP tools.
-- Applied by Wrangler/the D1 migration API on top of 0001_initial.sql, never from a request.
--
-- Canonical storage stays in Pulse's tables:
--   lead       = opportunities row + its contacts row (lead id = opportunity id)
--   follow-up  = tasks row with opportunity_id set
--   interaction = interactions row (new table, keyed to the opportunity)
-- LeadFlow's SQL reads and writes the `leads` and `follow_ups` VIEWS below; INSTEAD OF
-- triggers translate those writes into Pulse rows, bump the pipeline revision so Pulse's
-- compare-and-swap board writes see the change, and add an activity entry for the owner app.
--
-- Stage reconciliation: Pulse "Booked" becomes "Qualified", the same third stage LeadFlow
-- calls `qualified`. Mapping: New Lead=new, Contacted=contacted, Qualified=qualified,
-- Proposal=proposal, Won=won, Lost=lost.
PRAGMA defer_foreign_keys = on;

CREATE TABLE opportunities_desk (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE RESTRICT,
 stage TEXT NOT NULL CHECK(stage IN ('New Lead','Contacted','Qualified','Proposal','Won','Lost')),
 value_cents INTEGER NOT NULL DEFAULT 0 CHECK(value_cents >= 0),
 position INTEGER NOT NULL DEFAULT 0 CHECK(position >= 0), expected_close_date TEXT, notes TEXT,
 source TEXT NOT NULL DEFAULT 'other' CHECK(source IN ('referral','website','phone','walk_in','other')),
 urgency TEXT NOT NULL DEFAULT 'normal' CHECK(urgency IN ('low','normal','high')),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
INSERT INTO opportunities_desk(id,title,contact_id,stage,value_cents,position,expected_close_date,notes,created_at,updated_at)
 SELECT id,title,contact_id,CASE stage WHEN 'Booked' THEN 'Qualified' ELSE stage END,
  value_cents,position,expected_close_date,notes,created_at,updated_at FROM opportunities;
DROP TABLE opportunities;
ALTER TABLE opportunities_desk RENAME TO opportunities;
CREATE INDEX idx_opportunities_stage ON opportunities(stage,position);
CREATE INDEX idx_opportunities_contact ON opportunities(contact_id);
CREATE INDEX idx_opportunities_updated ON opportunities(updated_at DESC);

-- Saved stage rules (Pulse sales workspace JSON) follow the rename.
UPDATE app_metadata SET value=replace(value,'"stage":"Booked"','"stage":"Qualified"') WHERE key='sales_workspace';

ALTER TABLE contacts ADD COLUMN city TEXT;
ALTER TABLE tasks ADD COLUMN opportunity_id TEXT REFERENCES opportunities(id) ON DELETE CASCADE;
ALTER TABLE tasks ADD COLUMN due_at TEXT;
ALTER TABLE tasks ADD COLUMN cancelled_at TEXT;
CREATE INDEX idx_tasks_opportunity ON tasks(opportunity_id,status);

CREATE TABLE interactions (
 id TEXT PRIMARY KEY,
 lead_id TEXT NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
 channel TEXT NOT NULL CHECK(channel IN ('call','email','sms','visit','note')),
 direction TEXT NOT NULL CHECK(direction IN ('inbound','outbound')),
 summary TEXT NOT NULL,
 occurred_at TEXT NOT NULL
);
CREATE INDEX idx_interactions_lead_time ON interactions(lead_id,occurred_at);

CREATE TABLE idempotency_keys (
 scope TEXT NOT NULL, idempotency_key TEXT NOT NULL, request_hash TEXT NOT NULL,
 resource_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(scope,idempotency_key)
);

CREATE VIEW leads AS SELECT
 o.id AS id,
 TRIM(c.first_name || CASE WHEN c.last_name<>'' THEN ' ' || c.last_name ELSE '' END) AS contact_name,
 c.phone AS phone, c.email AS email, o.title AS service, o.source AS source,
 CASE o.stage WHEN 'New Lead' THEN 'new' WHEN 'Contacted' THEN 'contacted' WHEN 'Qualified' THEN 'qualified'
  WHEN 'Proposal' THEN 'proposal' WHEN 'Won' THEN 'won' ELSE 'lost' END AS stage,
 o.value_cents AS estimated_value_cents, o.urgency AS urgency, c.city AS city, o.notes AS notes,
 o.created_at AS created_at, o.updated_at AS updated_at, o.contact_id AS contact_id
FROM opportunities o JOIN contacts c ON c.id=o.contact_id;

CREATE TRIGGER leads_insert INSTEAD OF INSERT ON leads BEGIN
 -- Reuse the contact with the same email; otherwise create one. Pulse stores emails lowercased.
 UPDATE contacts SET phone=COALESCE(phone,NEW.phone), city=COALESCE(city,NEW.city), updated_at=NEW.updated_at
  WHERE NEW.email IS NOT NULL AND email=lower(NEW.email);
 INSERT INTO contacts(id,first_name,last_name,email,phone,city,tags,created_at,updated_at)
  SELECT 'ct_' || NEW.id,
   CASE WHEN instr(trim(NEW.contact_name),' ')>0 THEN substr(trim(NEW.contact_name),1,instr(trim(NEW.contact_name),' ')-1) ELSE trim(NEW.contact_name) END,
   CASE WHEN instr(trim(NEW.contact_name),' ')>0 THEN trim(substr(trim(NEW.contact_name),instr(trim(NEW.contact_name),' ')+1)) ELSE '' END,
   lower(NEW.email), NEW.phone, NEW.city, '[]', NEW.created_at, NEW.updated_at
  WHERE NEW.email IS NULL OR NOT EXISTS(SELECT 1 FROM contacts WHERE email=lower(NEW.email));
 INSERT INTO opportunities(id,title,contact_id,stage,value_cents,position,notes,source,urgency,created_at,updated_at)
  VALUES(NEW.id, NEW.service,
   COALESCE((SELECT id FROM contacts WHERE NEW.email IS NOT NULL AND email=lower(NEW.email)), 'ct_' || NEW.id),
   CASE NEW.stage WHEN 'new' THEN 'New Lead' WHEN 'contacted' THEN 'Contacted' WHEN 'qualified' THEN 'Qualified'
    WHEN 'proposal' THEN 'Proposal' WHEN 'won' THEN 'Won' WHEN 'lost' THEN 'Lost' END,
   NEW.estimated_value_cents,
   (SELECT COUNT(*) FROM opportunities WHERE stage=CASE NEW.stage WHEN 'new' THEN 'New Lead' WHEN 'contacted' THEN 'Contacted'
    WHEN 'qualified' THEN 'Qualified' WHEN 'proposal' THEN 'Proposal' WHEN 'won' THEN 'Won' WHEN 'lost' THEN 'Lost' END),
   NEW.notes, NEW.source, NEW.urgency, NEW.created_at, NEW.updated_at);
 UPDATE board_state SET revision=revision+1, claim='', updated_at=NEW.updated_at WHERE id=1;
 INSERT INTO activities(id,kind,summary,contact_id,created_at)
  SELECT 'act_' || lower(hex(randomblob(16))), 'opportunity',
   'AI desk created ' || NEW.service || ' in ' || o.stage, o.contact_id, NEW.created_at
  FROM opportunities o WHERE o.id=NEW.id;
END;

CREATE TRIGGER leads_update INSTEAD OF UPDATE ON leads BEGIN
 UPDATE contacts SET
   first_name=CASE WHEN instr(trim(NEW.contact_name),' ')>0 THEN substr(trim(NEW.contact_name),1,instr(trim(NEW.contact_name),' ')-1) ELSE trim(NEW.contact_name) END,
   last_name=CASE WHEN instr(trim(NEW.contact_name),' ')>0 THEN trim(substr(trim(NEW.contact_name),instr(trim(NEW.contact_name),' ')+1)) ELSE '' END,
   phone=NEW.phone, email=lower(NEW.email), city=NEW.city, updated_at=NEW.updated_at
  WHERE id=OLD.contact_id AND (NEW.contact_name IS NOT OLD.contact_name OR NEW.phone IS NOT OLD.phone
   OR NEW.email IS NOT OLD.email OR NEW.city IS NOT OLD.city);
 UPDATE opportunities SET
   title=NEW.service, source=NEW.source, urgency=NEW.urgency, value_cents=NEW.estimated_value_cents,
   notes=NEW.notes, updated_at=NEW.updated_at,
   position=CASE WHEN NEW.stage IS OLD.stage THEN position ELSE (SELECT COUNT(*) FROM opportunities WHERE stage=
    CASE NEW.stage WHEN 'new' THEN 'New Lead' WHEN 'contacted' THEN 'Contacted' WHEN 'qualified' THEN 'Qualified'
     WHEN 'proposal' THEN 'Proposal' WHEN 'won' THEN 'Won' WHEN 'lost' THEN 'Lost' END) END,
   stage=CASE NEW.stage WHEN 'new' THEN 'New Lead' WHEN 'contacted' THEN 'Contacted' WHEN 'qualified' THEN 'Qualified'
    WHEN 'proposal' THEN 'Proposal' WHEN 'won' THEN 'Won' WHEN 'lost' THEN 'Lost' END
  WHERE id=OLD.id;
 -- A business change invalidates Pulse's board snapshot; a bare updated_at touch does not.
 UPDATE board_state SET revision=revision+1, claim='', updated_at=NEW.updated_at WHERE id=1
  AND (NEW.stage IS NOT OLD.stage OR NEW.service IS NOT OLD.service OR NEW.estimated_value_cents IS NOT OLD.estimated_value_cents
   OR NEW.notes IS NOT OLD.notes OR NEW.source IS NOT OLD.source OR NEW.urgency IS NOT OLD.urgency);
 INSERT INTO activities(id,kind,summary,contact_id,created_at)
  SELECT 'act_' || lower(hex(randomblob(16))), 'opportunity',
   CASE WHEN NEW.stage IS NOT OLD.stage THEN 'AI desk moved ' || NEW.service || ' to ' || o.stage
    ELSE 'AI desk updated ' || NEW.service END,
   o.contact_id, NEW.updated_at
  FROM opportunities o WHERE o.id=OLD.id
   AND (NEW.stage IS NOT OLD.stage OR NEW.service IS NOT OLD.service OR NEW.estimated_value_cents IS NOT OLD.estimated_value_cents
    OR NEW.notes IS NOT OLD.notes OR NEW.source IS NOT OLD.source OR NEW.urgency IS NOT OLD.urgency
    OR NEW.contact_name IS NOT OLD.contact_name OR NEW.phone IS NOT OLD.phone OR NEW.email IS NOT OLD.email OR NEW.city IS NOT OLD.city);
END;

CREATE VIEW follow_ups AS SELECT
 t.id AS id, t.opportunity_id AS lead_id,
 -- Pulse-only edits keep a calendar date; treat it as 9:00 AM PST (17:00 UTC) that day.
 COALESCE(t.due_at, CASE WHEN t.due_date IS NOT NULL THEN t.due_date || 'T17:00:00.000Z' END, t.created_at) AS due_at,
 t.title AS reason,
 CASE WHEN t.cancelled_at IS NOT NULL THEN 'cancelled' WHEN t.status='Completed' THEN 'done' ELSE 'scheduled' END AS status,
 t.created_at AS created_at, t.due_date AS due_date
FROM tasks t WHERE t.opportunity_id IS NOT NULL;

CREATE TRIGGER follow_ups_insert INSTEAD OF INSERT ON follow_ups BEGIN
 INSERT INTO tasks(id,title,contact_id,opportunity_id,due_date,due_at,priority,status,notes,completed_at,cancelled_at,created_at,updated_at)
  VALUES(NEW.id, NEW.reason, (SELECT contact_id FROM opportunities WHERE id=NEW.lead_id), NEW.lead_id,
   COALESCE(NEW.due_date, substr(NEW.due_at,1,10)), NEW.due_at, 'Medium',
   CASE WHEN NEW.status='scheduled' THEN 'Open' ELSE 'Completed' END, NULL,
   CASE WHEN NEW.status='scheduled' THEN NULL ELSE NEW.created_at END,
   CASE WHEN NEW.status='cancelled' THEN NEW.created_at END, NEW.created_at, NEW.created_at);
 INSERT INTO activities(id,kind,summary,contact_id,created_at)
  SELECT 'act_' || lower(hex(randomblob(16))), 'task', 'AI desk scheduled follow-up ' || NEW.reason,
   (SELECT contact_id FROM opportunities WHERE id=NEW.lead_id), NEW.created_at;
END;

CREATE TRIGGER follow_ups_update INSTEAD OF UPDATE ON follow_ups BEGIN
 UPDATE tasks SET
   title=NEW.reason,
   due_at=CASE WHEN NEW.due_at IS OLD.due_at THEN due_at ELSE NEW.due_at END,
   status=CASE WHEN NEW.status='scheduled' THEN 'Open' ELSE 'Completed' END,
   completed_at=CASE WHEN NEW.status='scheduled' THEN NULL ELSE COALESCE(completed_at, strftime('%Y-%m-%dT%H:%M:%fZ','now')) END,
   cancelled_at=CASE WHEN NEW.status='cancelled' THEN COALESCE(cancelled_at, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ELSE NULL END,
   updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE id=OLD.id;
 INSERT INTO activities(id,kind,summary,contact_id,created_at)
  SELECT 'act_' || lower(hex(randomblob(16))), 'task',
   'AI desk marked follow-up ' || NEW.reason || ' ' || NEW.status, t.contact_id, strftime('%Y-%m-%dT%H:%M:%fZ','now')
  FROM tasks t WHERE t.id=OLD.id AND NEW.status IS NOT OLD.status;
END;

CREATE TRIGGER interactions_activity AFTER INSERT ON interactions BEGIN
 INSERT INTO activities(id,kind,summary,contact_id,created_at)
  SELECT 'act_' || lower(hex(randomblob(16))), 'note',
   'AI desk logged ' || NEW.direction || ' ' || NEW.channel || ': ' || substr(NEW.summary,1,140),
   o.contact_id, NEW.occurred_at
  FROM opportunities o WHERE o.id=NEW.lead_id;
END;

INSERT INTO schema_migrations(version,applied_at) VALUES(4,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
