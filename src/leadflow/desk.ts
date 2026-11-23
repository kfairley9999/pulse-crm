// Provefirst Desk: the LeadFlow MCP tools served by the Pulse Worker against Pulse's D1.
// LeadFlow's SQL targets the `leads`/`follow_ups` views from migrations/0002_provefirst_desk.sql,
// so every MCP write lands in the same opportunities, contacts and tasks the owner app shows.
// Vendored from github.com/kfairy9999/leadflow-mcp at 86ec67d (MIT, same author).
import { createMcpHandler } from '@modelcontextprotocol/server';

import { applyStageRules } from '../sales.js';
import { syncSearchIndex } from '../search.js';
import { bearerMatches, MIN_AUTH_TOKEN_LENGTH } from './auth.js';
import { systemClock } from './clock.js';
import { D1SqlDatabase, type D1LikeDatabase } from './db/d1.js';
import { LeadRepository } from './db/repository.js';
import type { FollowUpStatus, UpdateLeadInput } from './domain/types.js';
import { createLogger, parseLogLevel } from './logger.js';
import { createLeadFlowServer } from './mcp/server.js';

export interface DeskEnv {
  DB: D1LikeDatabase;
  LEADFLOW_AUTH_TOKEN?: string;
  LEADFLOW_STALE_DAYS?: string;
  LEADFLOW_LOG_LEVEL?: string;
  [key: string]: unknown;
}

type Ref = { type: string; id: string };

/** Adds the owner app's side effects (stage rules, search index) to MCP writes. */
export class DeskRepository extends LeadRepository {
  constructor(
    private readonly env: DeskEnv,
    private readonly pulseDb: D1LikeDatabase,
  ) {
    super(new D1SqlDatabase(pulseDb));
  }

  private async index(refs: Ref[]): Promise<void> {
    // No-op unless Pulse's optional hybrid search is configured; never fails the MCP write.
    try {
      await syncSearchIndex(this.env, this.pulseDb, { upsert: refs });
    } catch {
      /* syncSearchIndex already logs */
    }
  }

  private async contactOf(leadId: string): Promise<string | null> {
    const row = await this.pulseDb
      .prepare('SELECT contact_id FROM opportunities WHERE id = ?')
      .bind(leadId)
      .first<{ contact_id: string }>();
    return row?.contact_id ?? null;
  }

  override async createLead(...args: Parameters<LeadRepository['createLead']>) {
    const result = await super.createLead(...args);
    const contactId = await this.contactOf(result.lead.id);
    await this.index([
      { type: 'deal', id: result.lead.id },
      ...(contactId ? [{ type: 'contact', id: contactId }] : []),
    ]);
    return result;
  }

  override async updateLead(id: string, patch: UpdateLeadInput, now: Date) {
    const before = await this.getLead(id);
    const after = await super.updateLead(id, patch, now);
    const refs: Ref[] = [{ type: 'deal', id }];
    if (before && before.stage !== after.stage) {
      const opportunity = await this.pulseDb
        .prepare('SELECT * FROM opportunities WHERE id = ?')
        .bind(id)
        .first<Record<string, unknown>>();
      if (opportunity) {
        const { taskIds } = await applyStageRules(this.pulseDb, opportunity);
        for (const taskId of taskIds as string[]) refs.push({ type: 'task', id: taskId });
      }
    }
    await this.index(refs);
    return after;
  }

  override async scheduleFollowUp(...args: Parameters<LeadRepository['scheduleFollowUp']>) {
    const result = await super.scheduleFollowUp(...args);
    await this.index([{ type: 'task', id: result.followUp.id }]);
    return result;
  }

  override async setFollowUpStatus(id: string, status: FollowUpStatus, now: Date) {
    const result = await super.setFollowUpStatus(id, status, now);
    await this.index([{ type: 'task', id }]);
    return result;
  }
}

const NO_STORE = { 'cache-control': 'no-store' };

export function authorizeDesk(request: Request, token: string | undefined): Response | null {
  if (!token || token.trim().length < MIN_AUTH_TOKEN_LENGTH) {
    return Response.json(
      { error: 'The AI desk is off until the LEADFLOW_AUTH_TOKEN secret (16+ characters) is set.' },
      { status: 503, headers: NO_STORE },
    );
  }
  if (!bearerMatches(request.headers.get('authorization'), token.trim())) {
    return Response.json(
      { error: 'unauthorized' },
      { status: 401, headers: { ...NO_STORE, 'www-authenticate': 'Bearer' } },
    );
  }
  return null;
}

/** POST/GET/DELETE /mcp — Streamable HTTP, bearer token required. Never seeds data. */
export async function handleDeskMcp(request: Request, env: DeskEnv, db: D1LikeDatabase): Promise<Response> {
  const denied = authorizeDesk(request, env.LEADFLOW_AUTH_TOKEN);
  if (denied) return denied;
  const logger = createLogger({ level: safeLevel(env.LEADFLOW_LOG_LEVEL) });
  const repository = new DeskRepository(env, db);
  const handler = createMcpHandler(() =>
    createLeadFlowServer({
      repository,
      logger,
      clock: systemClock,
      staleAfterDays: staleDays(env.LEADFLOW_STALE_DAYS),
    }),
  );
  return handler.fetch(request);
}

function safeLevel(value: string | undefined) {
  try {
    return parseLogLevel(value);
  } catch {
    return 'info' as const;
  }
}

export function staleDays(value: string | undefined): number {
  if (value === undefined || !/^\d+$/.test(value.trim())) return 7;
  const parsed = Number(value);
  return parsed >= 1 && parsed <= 90 ? parsed : 7;
}
