import type { Request } from 'express';
import { getDb } from './db';

export type SecurityAuditSeverity = 'info' | 'warning' | 'high' | 'critical';

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|signature|hash|authorization|cookie|credential|apikey|api_key|passcode|utr/i;

function sanitizeDetails(raw: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!raw) return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k).slice(0, 64);
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      clean[key] = '[REDACTED]';
      continue;
    }
    if (v === null || v === undefined) {
      clean[key] = null;
    } else if (typeof v === 'string') {
      clean[key] = v.slice(0, 300);
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      clean[key] = v;
    } else {
      clean[key] = String(v).slice(0, 200);
    }
  }
  return clean;
}

export function extractClientIp(req?: Request): string {
  if (!req) return '';
  const xff = req.headers['x-forwarded-for'];
  const firstXff = (Array.isArray(xff) ? xff[0] : xff || '').split(',')[0].trim();
  return (firstXff || req.ip || req.socket?.remoteAddress || '').slice(0, 96);
}

export function recordSecurityAuditEvent(params: {
  eventType: string;
  severity?: SecurityAuditSeverity;
  req?: Request;
  actorUserId?: number | null;
  actorEmail?: string;
  actorRole?: string;
  targetType?: string;
  targetId?: string | number;
  details?: Record<string, unknown>;
}): void {
  try {
    const db = getDb();
    const actorUserId = params.actorUserId ?? params.req?.authUser?.id ?? null;
    const actorEmail = (params.actorEmail ?? params.req?.authUser?.email ?? '').toLowerCase().slice(0, 180);
    const actorRole = (params.actorRole ?? params.req?.authUser?.role ?? '').slice(0, 32);
    const ipAddress = extractClientIp(params.req);
    const userAgent = String(params.req?.headers['user-agent'] || '').slice(0, 240);
    const safeDetails = JSON.stringify(sanitizeDetails(params.details));

    db.prepare(
      `INSERT INTO security_audit_logs (
         event_type, severity, actor_user_id, actor_email, actor_role,
         target_type, target_id, ip_address, user_agent, details_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      params.eventType.slice(0, 80),
      params.severity || 'info',
      actorUserId,
      actorEmail,
      actorRole,
      String(params.targetType || '').slice(0, 48),
      String(params.targetId ?? '').slice(0, 80),
      ipAddress,
      userAgent,
      safeDetails,
    );
  } catch {
    // Audit log writes must never crash request handling or leak internals
  }
}
