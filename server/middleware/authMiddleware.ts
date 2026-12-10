import type { NextFunction, Request, Response } from 'express';
import { recordSecurityAuditEvent } from '../auditLog';
import { getDb } from '../db';
import { isDesignatedOwnerEmail } from '../ownerPolicy';
import { hashToken } from '../security';

export interface AuthUser {
  id: number;
  email: string;
  role: 'customer' | 'admin';
  full_name: string;
  is_active: number;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
      sessionTokenHash?: string;
    }
  }
}

export function extractSessionToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && /^Bearer\s*/i.test(authHeader)) {
    const token = authHeader.replace(/^Bearer\s*/i, '').trim();
    return token || null;
  }
  const cookieToken = req.cookies?.pm_session;
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

export function resolveOptionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const rawToken = extractSessionToken(req);
  if (!rawToken) {
    next();
    return;
  }

  const tokenHash = hashToken(rawToken);
  const db = getDb();
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.role, u.full_name, u.is_active
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND datetime(s.expires_at) > datetime('now') AND u.is_active = 1`,
    )
    .get(tokenHash) as AuthUser | undefined;

  if (row) {
    req.authUser = {
      ...row,
      role: row.role === 'admin' && isDesignatedOwnerEmail(row.email) ? 'admin' : 'customer',
    };
    req.sessionTokenHash = tokenHash;
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.authUser) {
    recordSecurityAuditEvent({
      eventType: 'admin_access_unauthenticated',
      severity: 'warning',
      req,
      targetType: 'route',
      targetId: req.originalUrl,
    });
    res.status(401).json({ error: 'Administrator authentication required.' });
    return;
  }
  if (req.authUser.role !== 'admin' || !isDesignatedOwnerEmail(req.authUser.email)) {
    recordSecurityAuditEvent({
      eventType: 'admin_access_forbidden',
      severity: 'high',
      req,
      targetType: 'route',
      targetId: req.originalUrl,
      details: { reason: 'non_owner_role_or_email' },
    });
    res.status(403).json({ error: 'Forbidden: owner privileges are restricted to the authorized storefront owner.' });
    return;
  }
  next();
}
