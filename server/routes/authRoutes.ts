import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { recordSecurityAuditEvent } from '../auditLog';
import { getDb } from '../db';
import { requireAuth } from '../middleware/authMiddleware';
import { isDesignatedOwnerEmail, OWNER_EMAIL } from '../ownerPolicy';
import { emitNewUserToAdmins } from '../realtimeEvents';
import {
  createCsrfToken,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  isUnproxiedLoopbackRequest,
  validatePasswordStrength,
  verifyPassword,
} from '../security';

export const authRouter = Router();

function serializeSafeAuthUser(user: {
  id: number;
  email: string;
  role: string;
  full_name: string;
  terms_accepted?: number;
  terms_accepted_at?: string | null;
  terms_version?: string;
  created_at?: string;
}) {
  const isOwner = user.role === 'admin' && isDesignatedOwnerEmail(user.email);
  return {
    ...user,
    role: isOwner ? ('admin' as const) : ('customer' as const),
    isOwner,
    email: isOwner ? '' : user.email,
    full_name: isOwner ? 'Storefront Owner' : user.full_name,
  };
}

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;
const CUSTOMER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ADMIN_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts from this network. Please wait 15 minutes.' },
});

const registerRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many registration attempts. Please try again later.' },
});

const resetRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many password reset requests. Please wait 15 minutes.' },
});

const bootstrapRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many owner bootstrap attempts. Please wait 15 minutes.' },
});

function setSessionCookie(res: any, token: string, ttlMs: number = CUSTOMER_SESSION_TTL_MS): void {
  res.cookie('pm_session', token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
    maxAge: ttlMs,
  });
}

function issueUserSession(
  userId: number,
  role: 'customer' | 'admin' = 'customer',
): { rawToken: string; expiresAt: string; ttlMs: number } {
  const db = getDb();
  const ttlMs = role === 'admin' ? ADMIN_SESSION_TTL_MS : CUSTOMER_SESSION_TTL_MS;
  const rawToken = generateOpaqueToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  // Prune expired sessions opportunistically
  db.prepare("DELETE FROM auth_sessions WHERE datetime(expires_at) <= datetime('now')").run();
  db.prepare('INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    tokenHash,
    userId,
    expiresAt,
  );
  return { rawToken, expiresAt, ttlMs };
}

authRouter.get('/csrf', (_req, res) => {
  const csrfToken = createCsrfToken('pm-csrf');
  res.cookie('pm_csrf', csrfToken, {
    httpOnly: false,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
    maxAge: 24 * 60 * 60 * 1000,
  });
  res.json({ csrfToken });
});

const CURRENT_TERMS_VERSION = '2026-11-v1';

const registerSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
  fullName: z.string().trim().min(2).max(100),
  phone: z.string().trim().max(24).optional().default(''),
  organization: z.string().trim().max(120).optional().default(''),
  termsAccepted: z.literal(true, {
    message: 'You must read and accept the Project Market Terms & Conditions to register.',
  }),
  termsVersion: z.string().trim().max(40).optional().default(CURRENT_TERMS_VERSION),
});

authRouter.post('/register', registerRateLimiter, (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration details.' });
    return;
  }

  const strength = validatePasswordStrength(parsed.data.password);
  if (!strength.valid) {
    res.status(400).json({ error: strength.reason || 'Please choose a stronger password.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  if (isDesignatedOwnerEmail(email)) {
    recordSecurityAuditEvent({
      eventType: 'owner_email_registration_blocked',
      severity: 'high',
      req,
      actorEmail: email,
    });
    res.status(403).json({
      error: 'This email is reserved exclusively for the Storefront Owner. Sign in or claim ownership via the Owner Console.',
    });
    return;
  }
  const db = getDb();

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const passwordHash = hashPassword(parsed.data.password);
  const acceptedVersion = parsed.data.termsVersion || CURRENT_TERMS_VERSION;
  db.exec('BEGIN IMMEDIATE;');
  let userId: number;
  try {
    const info = db
      .prepare(
        `INSERT INTO users (email, password_hash, role, full_name, terms_accepted, terms_accepted_at, terms_version)
         VALUES (?, ?, 'customer', ?, 1, datetime('now'), ?)`,
      )
      .run(email, passwordHash, parsed.data.fullName, acceptedVersion);
    userId = Number(info.lastInsertRowid);
    db.prepare(
      'INSERT INTO customer_profiles (user_id, phone, organization) VALUES (?, ?, ?)',
    ).run(userId, parsed.data.phone, parsed.data.organization);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const { rawToken, ttlMs } = issueUserSession(userId, 'customer');
  setSessionCookie(res, rawToken, ttlMs);

  const user = db
    .prepare(
      'SELECT id, email, role, full_name, terms_accepted, terms_accepted_at, terms_version, created_at FROM users WHERE id = ?',
    )
    .get(userId) as {
    id: number;
    email: string;
    role: string;
    full_name: string;
    terms_accepted: number;
    terms_accepted_at: string | null;
    terms_version: string;
    created_at: string;
  };
  const profile = db.prepare('SELECT * FROM customer_profiles WHERE user_id = ?').get(userId);

  emitNewUserToAdmins({
    userId,
    fullName: user.full_name,
    email: user.email,
    phone: parsed.data.phone,
    organization: parsed.data.organization,
    createdAt: user.created_at,
  });

  recordSecurityAuditEvent({
    eventType: 'auth_customer_registered',
    severity: 'info',
    req,
    actorUserId: userId,
    actorEmail: user.email,
    actorRole: 'customer',
  });

  res.status(201).json({ user: serializeSafeAuthUser(user), profile, token: rawToken });
});

const loginSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(128),
  ownerOnly: z.boolean().optional().default(false),
});

authRouter.post('/login', loginRateLimiter, (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid email and password.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  if (parsed.data.ownerOnly && !isDesignatedOwnerEmail(email)) {
    recordSecurityAuditEvent({
      eventType: 'owner_login_unauthorized_email',
      severity: 'high',
      req,
      actorEmail: email,
    });
    res.status(403).json({
      error: 'Access denied. Only the authorized storefront owner can log in as admin.',
    });
    return;
  }

  const db = getDb();
  const userRow = db
    .prepare(
      `SELECT id, email, password_hash, role, full_name, is_active,
              failed_login_attempts, locked_until
       FROM users WHERE lower(email) = ?`,
    )
    .get(email) as
    | {
        id: number;
        email: string;
        password_hash: string;
        role: 'customer' | 'admin';
        full_name: string;
        is_active: number;
        failed_login_attempts: number;
        locked_until: string | null;
      }
    | undefined;

  if (userRow?.locked_until) {
    const lockedUntilMs = Date.parse(userRow.locked_until.endsWith('Z') ? userRow.locked_until : `${userRow.locked_until}Z`);
    if (Number.isFinite(lockedUntilMs) && lockedUntilMs > Date.now()) {
      const waitMinutes = Math.max(1, Math.ceil((lockedUntilMs - Date.now()) / 60_000));
      recordSecurityAuditEvent({
        eventType: 'auth_login_locked',
        severity: 'warning',
        req,
        actorUserId: userRow.id,
        actorEmail: userRow.email,
        actorRole: userRow.role,
      });
      res.status(429).json({
        error: `Account temporarily locked due to repeated failed sign-in attempts. Try again in ${waitMinutes} minute${waitMinutes === 1 ? '' : 's'}.`,
      });
      return;
    }
  }

  if (!userRow || !verifyPassword(parsed.data.password, userRow.password_hash)) {
    if (userRow) {
      const nextAttempts = Number(userRow.failed_login_attempts || 0) + 1;
      const shouldLock = nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS;
      if (shouldLock) {
        db.prepare(
          `UPDATE users
           SET failed_login_attempts = ?,
               last_failed_login_at = datetime('now'),
               locked_until = datetime('now', '+${LOCKOUT_MINUTES} minutes'),
               updated_at = datetime('now')
           WHERE id = ?`,
        ).run(nextAttempts, userRow.id);
        recordSecurityAuditEvent({
          eventType: 'auth_account_locked',
          severity: 'high',
          req,
          actorUserId: userRow.id,
          actorEmail: userRow.email,
          actorRole: userRow.role,
          details: { failedAttempts: nextAttempts, lockoutMinutes: LOCKOUT_MINUTES },
        });
      } else {
        db.prepare(
          `UPDATE users
           SET failed_login_attempts = ?,
               last_failed_login_at = datetime('now'),
               updated_at = datetime('now')
           WHERE id = ?`,
        ).run(nextAttempts, userRow.id);
        recordSecurityAuditEvent({
          eventType: 'auth_login_failed',
          severity: 'warning',
          req,
          actorUserId: userRow.id,
          actorEmail: userRow.email,
          actorRole: userRow.role,
          details: { failedAttempts: nextAttempts },
        });
      }
    } else {
      recordSecurityAuditEvent({
        eventType: 'auth_login_failed_unknown_email',
        severity: 'warning',
        req,
        actorEmail: email,
      });
    }
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  if (!userRow.is_active) {
    res.status(403).json({ error: 'This account has been deactivated. Contact support.' });
    return;
  }

  if (userRow.role === 'admin' && !isDesignatedOwnerEmail(userRow.email)) {
    db.prepare("UPDATE users SET role = 'customer', updated_at = datetime('now') WHERE id = ?").run(userRow.id);
    recordSecurityAuditEvent({
      eventType: 'admin_role_stripped_non_owner',
      severity: 'critical',
      req,
      actorUserId: userRow.id,
      actorEmail: userRow.email,
    });
    res.status(403).json({
      error: 'Administrator access is restricted exclusively to the authorized storefront owner.',
    });
    return;
  }

  if (parsed.data.ownerOnly && (userRow.role !== 'admin' || !isDesignatedOwnerEmail(userRow.email))) {
    recordSecurityAuditEvent({
      eventType: 'owner_login_rejected_customer_role',
      severity: 'high',
      req,
      actorUserId: userRow.id,
      actorEmail: userRow.email,
      actorRole: userRow.role,
    });
    res.status(403).json({
      error: 'Only the authorized storefront owner can access the Owner Console.',
    });
    return;
  }

  db.prepare(
    `UPDATE users
     SET failed_login_attempts = 0,
         locked_until = NULL,
         last_failed_login_at = NULL
     WHERE id = ?`,
  ).run(userRow.id);

  const effectiveRole: 'customer' | 'admin' =
    userRow.role === 'admin' && isDesignatedOwnerEmail(userRow.email) ? 'admin' : 'customer';

  const { rawToken, ttlMs } = issueUserSession(userRow.id, effectiveRole);
  setSessionCookie(res, rawToken, ttlMs);

  recordSecurityAuditEvent({
    eventType: effectiveRole === 'admin' ? 'auth_owner_login_success' : 'auth_customer_login_success',
    severity: 'info',
    req,
    actorUserId: userRow.id,
    actorEmail: userRow.email,
    actorRole: effectiveRole,
  });

  const profile = db.prepare('SELECT * FROM customer_profiles WHERE user_id = ?').get(userRow.id);
  res.json({
    user: serializeSafeAuthUser({
      id: userRow.id,
      email: userRow.email,
      role: effectiveRole,
      full_name: userRow.full_name,
    }),
    profile: profile || null,
    token: rawToken,
  });
});

authRouter.post('/logout', (req, res) => {
  const db = getDb();
  if (req.sessionTokenHash) {
    db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(req.sessionTokenHash);
  }
  res.clearCookie('pm_session', { path: '/', secure: true, sameSite: 'none', partitioned: true });
  res.json({ ok: true });
});

authRouter.post('/logout-all', requireAuth, (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(req.authUser!.id);
  res.clearCookie('pm_session', { path: '/', secure: true, sameSite: 'none', partitioned: true });
  recordSecurityAuditEvent({
    eventType: 'auth_logout_all_sessions',
    severity: 'info',
    req,
    actorUserId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
  });
  res.json({ ok: true });
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
});

authRouter.post('/change-password', requireAuth, (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password change payload.' });
    return;
  }

  const strength = validatePasswordStrength(parsed.data.newPassword);
  if (!strength.valid) {
    res.status(400).json({ error: strength.reason || 'New password is too weak.' });
    return;
  }

  const db = getDb();
  const userRow = db
    .prepare('SELECT id, password_hash, role, email FROM users WHERE id = ?')
    .get(req.authUser!.id) as { id: number; password_hash: string; role: 'customer' | 'admin'; email: string } | undefined;

  if (!userRow || !verifyPassword(parsed.data.currentPassword, userRow.password_hash)) {
    recordSecurityAuditEvent({
      eventType: 'auth_change_password_failed',
      severity: 'warning',
      req,
    });
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }

  const nextHash = hashPassword(parsed.data.newPassword);
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(
      nextHash,
      userRow.id,
    );
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(userRow.id);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const effectiveRole: 'customer' | 'admin' =
    userRow.role === 'admin' && isDesignatedOwnerEmail(userRow.email) ? 'admin' : 'customer';
  const { rawToken, ttlMs } = issueUserSession(userRow.id, effectiveRole);
  setSessionCookie(res, rawToken, ttlMs);

  recordSecurityAuditEvent({
    eventType: 'auth_password_changed',
    severity: 'info',
    req,
  });

  res.json({ ok: true, token: rawToken });
});

authRouter.get('/me', (req, res) => {
  const db = getDb();
  const adminCount = db
    .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'admin' AND lower(email) = ?")
    .get(OWNER_EMAIL) as {
    cnt: number;
  };
  if (!req.authUser) {
    res.json({
      user: null,
      profile: null,
      adminNeedsSetup: adminCount.cnt === 0 && !process.env.ADMIN_PASSCODE?.trim(),
    });
    return;
  }

  const profile = db.prepare('SELECT * FROM customer_profiles WHERE user_id = ?').get(req.authUser.id);
  res.json({
    user: serializeSafeAuthUser(req.authUser),
    profile: profile || null,
    adminNeedsSetup: adminCount.cnt === 0 && !process.env.ADMIN_PASSCODE?.trim(),
  });
});

const profileUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  phone: z.string().trim().max(24).optional().default(''),
  organization: z.string().trim().max(120).optional().default(''),
  academicLevel: z.string().trim().max(80).optional().default(''),
  preferredCitationStyle: z.string().trim().max(40).optional().default('IEEE'),
  billingState: z.string().trim().max(80).optional().default(''),
});

authRouter.patch('/profile', requireAuth, (req, res) => {
  const parsed = profileUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile fields.' });
    return;
  }

  const db = getDb();
  const userId = req.authUser!.id;
  db.prepare("UPDATE users SET full_name = ?, updated_at = datetime('now') WHERE id = ?").run(
    parsed.data.fullName,
    userId,
  );
  db.prepare(
    `INSERT INTO customer_profiles (user_id, phone, organization, academic_level, preferred_citation_style, billing_state, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET
       phone = excluded.phone,
       organization = excluded.organization,
       academic_level = excluded.academic_level,
       preferred_citation_style = excluded.preferred_citation_style,
       billing_state = excluded.billing_state,
       updated_at = datetime('now')`,
  ).run(
    userId,
    parsed.data.phone,
    parsed.data.organization,
    parsed.data.academicLevel,
    parsed.data.preferredCitationStyle,
    parsed.data.billingState,
  );

  const user = db.prepare('SELECT id, email, role, full_name FROM users WHERE id = ?').get(userId) as {
    id: number;
    email: string;
    role: string;
    full_name: string;
  };
  const profile = db.prepare('SELECT * FROM customer_profiles WHERE user_id = ?').get(userId);
  res.json({ user: serializeSafeAuthUser(user), profile });
});

const forgotSchema = z.object({
  email: z.string().trim().email().max(160),
});

authRouter.post('/forgot-password', resetRateLimiter, (req, res) => {
  const parsed = forgotSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const db = getDb();
  const user = db.prepare('SELECT id, role FROM users WHERE email = ?').get(email) as
    | { id: number; role: 'customer' | 'admin' }
    | undefined;

  let previewResetToken: string | undefined;
  // Never expose or bypass owner admin access via self-service reset tokens
  if (user && user.role !== 'admin') {
    const rawToken = generateOpaqueToken().slice(0, 24);
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    db.prepare(
      "UPDATE users SET reset_token_hash = ?, reset_token_expires_at = ?, updated_at = datetime('now') WHERE id = ?",
    ).run(tokenHash, expiresAt, user.id);

    recordSecurityAuditEvent({
      eventType: 'auth_password_reset_requested',
      severity: 'info',
      req,
      actorUserId: user.id,
      actorEmail: email,
      actorRole: user.role,
    });

    if (process.env.NODE_ENV !== 'production' && isUnproxiedLoopbackRequest(req)) {
      previewResetToken = rawToken;
    }
  }

  res.json({
    message: 'If a customer account exists for that email, a password reset token has been generated (valid for 30 minutes).',
    ...(previewResetToken ? { previewResetToken } : {}),
  });
});

const resetSchema = z.object({
  email: z.string().trim().email().max(160),
  token: z.string().trim().min(8).max(128),
  newPassword: z.string().min(8).max(128),
});

authRouter.post('/reset-password', resetRateLimiter, (req, res) => {
  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reset parameters.' });
    return;
  }

  const strength = validatePasswordStrength(parsed.data.newPassword);
  if (!strength.valid) {
    res.status(400).json({ error: strength.reason || 'Please choose a stronger password.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const tokenHash = hashToken(parsed.data.token);
  const db = getDb();

  const user = db
    .prepare(
      `SELECT id FROM users
       WHERE email = ? AND role != 'admin' AND reset_token_hash = ? AND datetime(reset_token_expires_at) > datetime('now')`,
    )
    .get(email, tokenHash) as { id: number } | undefined;

  if (!user) {
    recordSecurityAuditEvent({
      eventType: 'auth_password_reset_failed',
      severity: 'warning',
      req,
      actorEmail: email,
    });
    res.status(400).json({ error: 'Invalid or expired password reset token.' });
    return;
  }

  const newHash = hashPassword(parsed.data.newPassword);
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `UPDATE users
       SET password_hash = ?,
           reset_token_hash = NULL,
           reset_token_expires_at = NULL,
           failed_login_attempts = 0,
           locked_until = NULL,
           updated_at = datetime('now')
       WHERE id = ?`,
    ).run(newHash, user.id);
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(user.id);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  recordSecurityAuditEvent({
    eventType: 'auth_password_reset_completed',
    severity: 'info',
    req,
    actorUserId: user.id,
    actorEmail: email,
    actorRole: 'customer',
  });

  res.json({ message: 'Password updated successfully. You can now sign in with your new password.' });
});

// One-time Storefront Owner bootstrap when ADMIN_PASSCODE is not configured
const bootstrapSchema = z.object({
  email: z.string().trim().email().max(160),
  fullName: z.string().trim().min(2).max(100),
  password: z.string().min(8).max(128),
});

authRouter.post('/admin-bootstrap', bootstrapRateLimiter, (req, res) => {
  if (process.env.ADMIN_PASSCODE?.trim()) {
    res.status(403).json({ error: 'Admin account is already managed via environment configuration.' });
    return;
  }

  const parsed = bootstrapSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid owner details.' });
    return;
  }

  const strength = validatePasswordStrength(parsed.data.password);
  if (!strength.valid) {
    res.status(400).json({ error: strength.reason || 'Please choose a stronger owner password.' });
    return;
  }

  const db = getDb();
  const email = parsed.data.email.toLowerCase();
  if (!isDesignatedOwnerEmail(email)) {
    recordSecurityAuditEvent({
      eventType: 'owner_bootstrap_unauthorized_email',
      severity: 'critical',
      req,
      actorEmail: email,
    });
    res.status(403).json({
      error: 'Only the designated storefront owner can claim the Owner Console.',
    });
    return;
  }
  const passwordHash = hashPassword(parsed.data.password);

  db.exec('BEGIN IMMEDIATE;');
  let adminId: number;
  try {
    const existingAdmin = db.prepare("SELECT id FROM users WHERE role = 'admin'").get();
    if (existingAdmin) {
      db.exec('ROLLBACK;');
      res.status(409).json({ error: 'Storefront owner account has already been claimed.' });
      return;
    }

    const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: number } | undefined;
    if (existingUser) {
      db.exec('ROLLBACK;');
      res.status(409).json({ error: 'That email is already registered as a customer account.' });
      return;
    }

    const info = db
      .prepare(
        `INSERT INTO users (email, password_hash, role, full_name, terms_accepted, terms_accepted_at, terms_version)
         VALUES (?, ?, 'admin', ?, 1, datetime('now'), ?)`,
      )
      .run(email, passwordHash, parsed.data.fullName, CURRENT_TERMS_VERSION);
    adminId = Number(info.lastInsertRowid);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const { rawToken, ttlMs } = issueUserSession(adminId, 'admin');
  setSessionCookie(res, rawToken, ttlMs);

  recordSecurityAuditEvent({
    eventType: 'owner_bootstrap_completed',
    severity: 'high',
    req,
    actorUserId: adminId,
    actorEmail: email,
    actorRole: 'admin',
  });

  const user = db.prepare('SELECT id, email, role, full_name FROM users WHERE id = ?').get(adminId) as {
    id: number;
    email: string;
    role: string;
    full_name: string;
  };
  res.status(201).json({ user: serializeSafeAuthUser(user), token: rawToken });
});
