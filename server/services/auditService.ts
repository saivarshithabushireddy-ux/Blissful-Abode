import type { Request } from 'express';
import { db, newId } from '../db/sqlite.ts';
import { logCloudWatchEvent } from '../adapters/aws/cloudwatchLogger.ts';

export interface AuditInput {
  actorId?: string | null;
  actorEmail?: string | null;
  actorRole?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome: 'SUCCESS' | 'DENIED' | 'FAILURE';
  req?: Request;
  details?: Record<string, unknown>;
}

export function getClientIp(req?: Request): string {
  if (!req) return 'internal';
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function recordAuditLog(input: AuditInput): void {
  const id = newId('aud');
  const createdAt = new Date().toISOString();
  const ip = getClientIp(input.req);
  const ua = (input.req?.headers['user-agent'] || 'unknown').toString().slice(0, 240);
  const detailsJson = JSON.stringify(input.details || {});

  try {
    db.prepare(`
      INSERT INTO audit_logs (
        id, actor_id, actor_email, actor_role, action, resource_type,
        resource_id, outcome, ip_address, user_agent, details_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      input.actorId ?? null,
      input.actorEmail ?? null,
      input.actorRole ?? null,
      input.action,
      input.resourceType,
      input.resourceId ?? null,
      input.outcome,
      ip,
      ua,
      detailsJson,
      createdAt
    );
  } catch (err) {
    console.error('Failed to persist audit log:', err);
  }

  logCloudWatchEvent(input.outcome === 'DENIED' ? 'SECURITY' : 'INFO', input.action, {
    actorId: input.actorId,
    actorRole: input.actorRole,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    outcome: input.outcome,
    ip,
  });
}
