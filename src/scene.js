import {
  PIPELINE_STAGES,
  STAGE_WEIGHTS,
  ownerCalendarDate,
} from "./shared.js";
import { concurrent, fullContactName, statement } from "./d1.js";

function safeParseTags(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function inferDealKind(row, index = 0) {
  const haystack = [
    row.title,
    row.company,
    row.notes,
    Array.isArray(row.tags) ? row.tags.join(" ") : row.tags,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (/\b(pool|spa|pebble|swim|hot tub|heater|remodel|deck)\b/.test(haystack)) {
    return "pool";
  }
  if (/\b(turf|lawn|grass|putting|landscap|yard|drainage|courtyard|sod)\b/.test(haystack)) {
    return "turf";
  }
  if (/\b(acord|coi|insurance|agency|policy|coverage|e&o|workers.?comp|liability|auto|fleet|cyber)\b/.test(haystack)) {
    return "office";
  }
  if (/\b(van|truck|service|dispatch|plumb|hvac|repair|install|maintenance)\b/.test(haystack)) {
    return "van";
  }
  const cycle = ["house", "van", "pool", "turf", "office"];
  return cycle[index % cycle.length];
}

function taskDueDay(task) {
  if (typeof task.due_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(task.due_date)) {
    return task.due_date;
  }
  if (task.due_at) {
    return ownerCalendarDate(task.due_at);
  }
  return null;
}

export async function buildSceneData(db, instant = new Date()) {
  const today = ownerCalendarDate(instant);
  const [opportunities, openTasks, interactions, contactNotes] = await concurrent(
    db,
    [
      statement(
        db,
        `SELECT o.id, o.title, o.contact_id, o.stage, o.value_cents, o.position,
                o.expected_close_date, o.notes, o.source, o.urgency, o.created_at, o.updated_at,
                c.first_name, c.last_name, c.email, c.phone, c.company, c.city, c.tags
         FROM opportunities o
         JOIN contacts c ON c.id = o.contact_id
         ORDER BY o.stage, o.position, o.updated_at DESC`,
      ),
      statement(
        db,
        `SELECT t.id, t.title, t.contact_id, t.opportunity_id, t.due_date, t.due_at,
                t.priority, t.status, t.notes, t.created_at
         FROM tasks t
         WHERE t.status = 'Open' AND t.cancelled_at IS NULL
         ORDER BY CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END,
                  t.due_date ASC,
                  CASE t.priority WHEN 'High' THEN 0 WHEN 'Medium' THEN 1 ELSE 2 END,
                  t.created_at DESC`,
      ),
      statement(
        db,
        `SELECT i.id, i.lead_id, i.channel, i.direction, i.summary, i.occurred_at
         FROM interactions i
         ORDER BY i.occurred_at DESC
         LIMIT 300`,
      ),
      statement(
        db,
        `SELECT n.id, n.contact_id, n.body, n.author, n.created_at
         FROM contact_notes n
         ORDER BY n.created_at DESC
         LIMIT 150`,
      ),
    ],
  );

  const tasksByOpp = new Map();
  const tasksByContactUnscoped = new Map();
  for (const task of openTasks) {
    if (task.opportunity_id) {
      const list = tasksByOpp.get(task.opportunity_id) || [];
      list.push(task);
      tasksByOpp.set(task.opportunity_id, list);
    } else if (task.contact_id) {
      const list = tasksByContactUnscoped.get(task.contact_id) || [];
      list.push(task);
      tasksByContactUnscoped.set(task.contact_id, list);
    }
  }

  const interactionsByLead = new Map();
  for (const item of interactions) {
    const list = interactionsByLead.get(item.lead_id) || [];
    list.push({
      id: item.id,
      channel: item.channel,
      direction: item.direction,
      summary: item.summary,
      occurredAt: item.occurred_at,
      sourceKind: "interaction",
    });
    interactionsByLead.set(item.lead_id, list);
  }

  const notesByContact = new Map();
  for (const note of contactNotes) {
    const list = notesByContact.get(note.contact_id) || [];
    list.push({
      id: note.id,
      channel: "note",
      direction: "internal",
      summary: note.body,
      author: note.author,
      occurredAt: note.created_at,
      sourceKind: "note",
    });
    notesByContact.set(note.contact_id, list);
  }

  const deals = opportunities.map((row, index) => {
    const directTasks = tasksByOpp.get(row.id) || [];
    const fallbackTasks = directTasks.length
      ? []
      : tasksByContactUnscoped.get(row.contact_id) || [];
    const dealTasks = directTasks.length ? directTasks : fallbackTasks;
    const nextTask = dealTasks[0] || null;
    const nextDueDay = nextTask ? taskDueDay(nextTask) : null;
    const followUpDue = dealTasks.some((task) => {
      const due = taskDueDay(task);
      return Boolean(due && today && due <= today);
    });

    const leadInteractions = interactionsByLead.get(row.id) || [];
    const fallbackNotes =
      leadInteractions.length < 5 ? notesByContact.get(row.contact_id) || [] : [];
    const recentInteractions = [...leadInteractions, ...fallbackNotes]
      .sort((a, b) => String(b.occurredAt).localeCompare(String(a.occurredAt)))
      .slice(0, 5);

    return {
      id: row.id,
      title: row.title,
      stage: row.stage,
      value: row.value_cents / 100,
      valueCents: row.value_cents,
      position: row.position,
      expectedCloseDate: row.expected_close_date || null,
      notes: row.notes || null,
      source: row.source || "other",
      urgency: row.urgency || "normal",
      kind: inferDealKind(row, index),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      contact: {
        id: row.contact_id,
        name: fullContactName(row),
        email: row.email || null,
        phone: row.phone || null,
        company: row.company || null,
        city: row.city || null,
        tags: safeParseTags(row.tags),
      },
      nextFollowUp: nextTask
        ? {
            id: nextTask.id,
            reason: nextTask.title,
            dueDate: nextDueDay,
            dueAt: nextTask.due_at || null,
            priority: nextTask.priority || "Medium",
            isDueToday: Boolean(nextDueDay && today && nextDueDay === today),
            isOverdue: Boolean(nextDueDay && today && nextDueDay < today),
            isDue: Boolean(nextDueDay && today && nextDueDay <= today),
          }
        : null,
      followUpDue,
      openFollowUpsCount: dealTasks.length,
      recentInteractions,
    };
  });

  const stageMap = Object.fromEntries(
    PIPELINE_STAGES.map((stage) => [
      stage,
      {
        stage,
        count: 0,
        valueCents: 0,
        weightedCents: 0,
        dueCount: 0,
      },
    ]),
  );

  for (const deal of deals) {
    const bucket = stageMap[deal.stage];
    if (!bucket) continue;
    bucket.count += 1;
    bucket.valueCents += deal.valueCents;
    bucket.weightedCents += Math.round(
      deal.valueCents * (STAGE_WEIGHTS[deal.stage] ?? 0),
    );
    if (deal.followUpDue) bucket.dueCount += 1;
  }

  const stages = PIPELINE_STAGES.map((stage) => ({
    stage,
    count: stageMap[stage].count,
    value: stageMap[stage].valueCents / 100,
    weightedValue: stageMap[stage].weightedCents / 100,
    dueCount: stageMap[stage].dueCount,
  }));

  const openDeals = deals.filter((d) => d.stage !== "Won" && d.stage !== "Lost");
  const wonDeals = deals.filter((d) => d.stage === "Won");
  const lostDeals = deals.filter((d) => d.stage === "Lost");

  let dueTodayCount = 0;
  let overdueCount = 0;
  for (const task of openTasks) {
    const day = taskDueDay(task);
    if (!day || !today) continue;
    if (day === today) dueTodayCount += 1;
    else if (day < today) overdueCount += 1;
  }

  const closedCount = wonDeals.length + lostDeals.length;
  const openPipelineCents = openDeals.reduce((sum, d) => sum + d.valueCents, 0);
  const weightedPipelineCents = openDeals.reduce(
    (sum, d) => sum + Math.round(d.valueCents * (STAGE_WEIGHTS[d.stage] ?? 0)),
    0,
  );
  const wonCents = wonDeals.reduce((sum, d) => sum + d.valueCents, 0);
  const lostCents = lostDeals.reduce((sum, d) => sum + d.valueCents, 0);

  return {
    summary: {
      totalDeals: deals.length,
      openDealsCount: openDeals.length,
      openPipelineValue: openPipelineCents / 100,
      weightedPipelineValue: weightedPipelineCents / 100,
      wonValue: wonCents / 100,
      lostValue: lostCents / 100,
      wonCount: wonDeals.length,
      lostCount: lostDeals.length,
      winRate: closedCount
        ? Math.round((wonDeals.length / closedCount) * 100)
        : null,
      dueToday: dueTodayCount,
      overdue: overdueCount,
      dueNow: dueTodayCount + overdueCount,
      dealsWithDueFollowUp: deals.filter((d) => d.followUpDue).length,
      today,
      generatedAt: instant.toISOString(),
    },
    stages,
    deals,
  };
}
