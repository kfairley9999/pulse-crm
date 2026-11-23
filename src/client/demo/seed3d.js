// Fictional Provefirst Desk sample data for /demo-3d: pool, turf, landscaping, and
// independent insurance agency deals across all six stages with follow-ups and interactions.
import { ownerCalendarDate } from "../../shared.js";

const BASE_DAY = Date.UTC(2026, 10, 6);
function ownerShiftFor(now = new Date()) {
  const laDay = ownerCalendarDate(now);
  if (!laDay) return 0;
  const [y, m, d] = laDay.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - BASE_DAY) / 86_400_000);
}

const shiftDate = (value, days) => {
  if (!value) return value;
  const date = new Date(/T/.test(value) ? value : `${value}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return /T/.test(value) ? date.toISOString() : date.toISOString().slice(0, 10);
};

export function seed3dStatements(db, days = ownerShiftFor()) {
  const d = (value) => shiftDate(value, days);
  const uuid = () => crypto.randomUUID();
  const out = [];

  const contacts = [
    ["Marcus", "Rivera", "marcus@riverahome.example", "+1 626 555 0104", "Rivera Residence", "Homeowner", "Pasadena", ["pool", "high-priority"], "2026-11-01T16:15:00.000Z"],
    ["Elena", "Vance", "elena@vancebuild.example", "+1 818 555 0119", "Vance Construction", "Operations Manager", "Glendale", ["insurance", "coi"], "2026-10-28T18:00:00.000Z"],
    ["Hannah", "Cho", "hannah@chohome.example", "+1 818 555 0127", "Cho Family", "Homeowner", "Burbank", ["turf", "front-yard"], "2026-11-04T15:30:00.000Z"],
    ["Devon", "Brooks", "devon@brooksestate.example", "+1 818 555 0135", "Brooks Estate", "Property Owner", "Calabasas", ["turf", "putting-green"], "2026-10-29T20:10:00.000Z"],
    ["Carlos", "Mendez", "carlos@mendezland.example", "+1 310 555 0142", "Mendez Landscaping LLC", "Owner", "Santa Monica", ["insurance", "fleet"], "2026-10-25T17:20:00.000Z"],
    ["Priya", "Nair", "priya@nairhome.example", "+1 310 555 0158", "Nair Home", "Homeowner", "Torrance", ["pool", "remodel"], "2026-10-22T19:00:00.000Z"],
    ["Diane", "Mercer", "diane@oakridgehoa.example", "+1 949 555 0161", "Oakridge HOA", "Board President", "Irvine", ["turf", "commercial"], "2026-10-20T16:40:00.000Z"],
    ["Rachel", "Kim", "rachel@harborcrest.example", "+1 562 555 0173", "Harbor Crest Insurance", "Principal Agent", "Long Beach", ["insurance", "agency"], "2026-10-19T14:50:00.000Z"],
    ["Jordan", "Blake", "jordan@blakemalibu.example", "+1 310 555 0186", "Blake Residence", "Homeowner", "Malibu", ["pool", "luxury"], "2026-10-16T21:00:00.000Z"],
    ["Tessa", "Grant", "tessa@granthome.example", "+1 818 555 0190", "Grant Yard", "Homeowner", "Studio City", ["turf", "drainage"], "2026-10-12T18:10:00.000Z"],
    ["Leo", "Navarro", "leo@sunlineturf.example", "+1 714 555 0195", "Sunline Turf Care", "Fleet Director", "Anaheim", ["insurance", "commercial-auto"], "2026-10-10T15:05:00.000Z"],
    ["Claire", "Bennett", "claire@bennetthome.example", "+1 818 555 0199", "Bennett Home", "Homeowner", "Encino", ["pool", "automation"], "2026-10-08T17:45:00.000Z"],
    ["Victor", "Cruz", "victor@cruzprop.example", "+1 626 555 0148", "Cruz Properties", "Portfolio Lead", "Pasadena", ["turf", "courtyard"], "2026-10-05T16:00:00.000Z"],
  ];

  const cIds = contacts.map(() => uuid());
  contacts.forEach(([first, last, email, phone, company, job, city, tags, created], i) => {
    out.push(
      db.prepare(
        "INSERT INTO contacts(id,first_name,last_name,email,phone,company,job_title,city,tags,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      ).bind(cIds[i], first, last, email, phone, company, job, city, JSON.stringify(tags), d(created), d(created)),
    );
  });

  const opps = [
    ["Backyard saltwater pool & spa build", 0, "New Lead", 6850000, 0, "2026-12-18", "Homeowner sent yard dimensions via web form.", "website", "high", "2026-11-05T18:30:00.000Z"],
    ["Commercial P&C + Workers' Comp renewal", 1, "New Lead", 1420000, 1, "2026-11-30", "Needs 4 subcontractor ACORD 25 certificates verified before renewal.", "phone", "high", "2026-11-05T19:15:00.000Z"],
    ["Front-yard drought-tolerant turf swap", 2, "New Lead", 940000, 2, "2026-12-10", "Stopped by showroom for pet-friendly turf samples.", "walk_in", "normal", "2026-11-06T16:20:00.000Z"],
    ["Resort-style turf & putting green", 3, "Contacted", 2480000, 0, "2026-12-04", "Sent 3-hole putting green turf preview.", "referral", "normal", "2026-11-04T17:10:00.000Z"],
    ["Contractor COI & GL fleet policy", 4, "Contacted", 1160000, 1, "2026-11-28", "Reviewing 6 crew trucks and umbrella endorsements.", "phone", "high", "2026-11-04T20:45:00.000Z"],
    ["Pebble-finish pool remodel & heater", 5, "Qualified", 3200000, 0, "2026-11-26", "Site measured; equipment pad upgrade confirmed.", "website", "high", "2026-11-03T18:00:00.000Z"],
    ["HOA 18,000 sq ft common-area turf", 6, "Qualified", 5400000, 1, "2026-12-12", "Board approved synthetic turf spec; final bid walk scheduled.", "referral", "normal", "2026-11-02T21:30:00.000Z"],
    ["Multi-carrier agency E&O + cyber bundle", 7, "Proposal", 1890000, 0, "2026-11-22", "Comparing two deductible tiers with managing partner.", "referral", "high", "2026-11-04T15:00:00.000Z"],
    ["Zero-edge lap pool & travertine deck", 8, "Proposal", 9200000, 1, "2026-11-29", "Delivered 3D backyard render and structural quote.", "website", "normal", "2026-11-03T22:15:00.000Z"],
    ["Synthetic turf + drainage overhaul", 9, "Won", 1650000, 0, "2026-11-04", "Deposit cleared; install crew booked for Tuesday.", "referral", "normal", "2026-11-04T19:00:00.000Z"],
    ["3-truck commercial auto + ACORD 25 pack", 10, "Won", 1340000, 1, "2026-11-03", "Policy bound and certificates issued automatically.", "phone", "high", "2026-11-03T17:30:00.000Z"],
    ["Pool resurfacing & automation controller", 11, "Won", 2100000, 2, "2026-11-01", "Signed contract; tile selection finalized.", "website", "normal", "2026-11-01T18:20:00.000Z"],
    ["Apartment courtyard turf conversion", 12, "Lost", 1950000, 0, "2026-11-02", "Deferred to Q2 capital budget.", "other", "low", "2026-11-02T16:10:00.000Z"],
  ];

  const oIds = opps.map(() => uuid());
  opps.forEach(([title, ci, stage, cents, pos, close, notes, source, urgency, created], i) => {
    out.push(
      db.prepare(
        "INSERT INTO opportunities(id,title,contact_id,stage,value_cents,position,expected_close_date,notes,source,urgency,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      ).bind(oIds[i], title, cIds[ci], stage, cents, pos, d(close), notes, source, urgency, d(created), d(created)),
    );
  });

  // Follow-ups linked to opportunities (base date 2026-11-06 shifts to today!)
  const tasks = [
    ["Call Marcus with pool excavation window", 0, "2026-11-06", "2026-11-06T18:00:00.000Z", "High", "Open", "2026-11-05T18:45:00.000Z"],
    ["Verify Elena's 4 sub ACORD 25 certs", 1, "2026-11-05", "2026-11-05T17:00:00.000Z", "High", "Open", "2026-11-05T19:20:00.000Z"],
    ["Text Hannah turf swatch photos", 2, "2026-11-08", "2026-11-08T17:00:00.000Z", "Medium", "Open", "2026-11-06T16:30:00.000Z"],
    ["Confirm Devon's backyard walkthrough", 3, "2026-11-06", "2026-11-06T20:00:00.000Z", "Medium", "Open", "2026-11-04T17:30:00.000Z"],
    ["Send Carlos updated fleet quote", 4, "2026-11-07", "2026-11-07T17:00:00.000Z", "High", "Open", "2026-11-04T21:00:00.000Z"],
    ["Send Priya pebble & heater spec sheet", 5, "2026-11-06", "2026-11-06T19:00:00.000Z", "High", "Open", "2026-11-03T18:30:00.000Z"],
    ["Prepare Oakridge HOA board packet", 6, "2026-11-09", "2026-11-09T17:00:00.000Z", "Medium", "Open", "2026-11-02T21:45:00.000Z"],
    ["Follow up with Rachel on E&O proposal", 7, "2026-11-06", "2026-11-06T21:00:00.000Z", "High", "Open", "2026-11-04T15:15:00.000Z"],
    ["Check Jordan's travertine stone choice", 8, "2026-11-08", "2026-11-08T18:00:00.000Z", "Medium", "Open", "2026-11-03T22:30:00.000Z"],
    ["Complete Tessa pre-install checklist", 9, "2026-11-04", "2026-11-04T17:00:00.000Z", "Low", "Completed", "2026-11-04T19:15:00.000Z"],
  ];

  tasks.forEach(([title, oi, dueDate, dueAt, priority, status, created]) => {
    const ci = opps[oi][1];
    out.push(
      db.prepare(
        "INSERT INTO tasks(id,title,contact_id,opportunity_id,due_date,due_at,priority,status,notes,completed_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      ).bind(
        uuid(),
        title,
        cIds[ci],
        oIds[oi],
        d(dueDate),
        d(dueAt),
        priority,
        status,
        null,
        status === "Completed" ? d(created) : null,
        d(created),
        d(created),
      ),
    );
  });

  const interactions = [
    [0, "note", "inbound", "Submitted yard photos & 16x32 saltwater pool inquiry.", "2026-11-05T18:30:00.000Z"],
    [0, "sms", "outbound", "AI desk sent Pasadena site-visit booking link.", "2026-11-05T18:36:00.000Z"],
    [1, "call", "inbound", "Called regarding urgent contractor GL & workers' comp renewal.", "2026-11-05T19:15:00.000Z"],
    [1, "email", "outbound", "Requested prior loss runs and 4 subcontractor COIs.", "2026-11-05T19:40:00.000Z"],
    [2, "visit", "inbound", "Walked showroom; picked Coastal Rye 85oz turf sample.", "2026-11-06T16:20:00.000Z"],
    [3, "sms", "outbound", "Sent AI turf preview mockup of Calabasas backyard putting green.", "2026-11-04T18:00:00.000Z"],
    [4, "call", "inbound", "Confirmed 6 crew pickups and trailer VIN schedule.", "2026-11-04T20:45:00.000Z"],
    [5, "visit", "outbound", "Completed Torrance backyard laser measurement & plumbing check.", "2026-11-03T18:00:00.000Z"],
    [5, "email", "outbound", "Sent Tahoe Blue pebble finish & Pentair heat pump quote.", "2026-11-04T14:20:00.000Z"],
    [6, "email", "inbound", "HOA board confirmed 18,000 sq ft common area turf spec.", "2026-11-02T21:30:00.000Z"],
    [7, "call", "outbound", "Walked Harbor Crest partners through E&O + cyber limits.", "2026-11-05T16:10:00.000Z"],
    [8, "email", "outbound", "Delivered zero-edge lap pool proposal & 3D render.", "2026-11-03T22:15:00.000Z"],
    [9, "call", "inbound", "Signed turf + French drain agreement and paid 30% deposit.", "2026-11-04T19:00:00.000Z"],
    [10, "email", "outbound", "Issued bound policy docs and 3 ACORD 25 certificates.", "2026-11-03T17:30:00.000Z"],
    [11, "sms", "inbound", "Confirmed iridescent waterline tile choice for Encino pool.", "2026-11-01T18:20:00.000Z"],
    [12, "email", "inbound", "Board paused courtyard turf project until Q2 budget cycle.", "2026-11-02T16:10:00.000Z"],
  ];

  interactions.forEach(([oi, channel, direction, summary, occurredAt]) => {
    out.push(
      db.prepare(
        "INSERT INTO interactions(id,lead_id,channel,direction,summary,occurred_at) VALUES(?,?,?,?,?,?)",
      ).bind(uuid(), oIds[oi], channel, direction, summary, d(occurredAt)),
    );
  });

  const activities = [
    ["opportunity", "Won Synthetic turf + drainage overhaul · $16,500", 9, "2026-11-04T19:00:00.000Z"],
    ["opportunity", "Won 3-truck commercial auto + ACORD 25 pack · $13,400", 10, "2026-11-03T17:30:00.000Z"],
    ["task", "Follow-up due today: Call Marcus with pool excavation window", 0, "2026-11-06T15:00:00.000Z"],
    ["opportunity", "Moved Multi-carrier agency E&O + cyber bundle to Proposal", 7, "2026-11-04T15:00:00.000Z"],
  ];
  activities.forEach(([kind, summary, ci, created]) => {
    out.push(
      db.prepare(
        "INSERT INTO activities(id,kind,summary,contact_id,created_at) VALUES(?,?,?,?,?)",
      ).bind(uuid(), kind, summary, cIds[ci], d(created)),
    );
  });

  return out;
}
