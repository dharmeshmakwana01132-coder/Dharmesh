import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

// Ephemeral fallback secret if none is provided in env (never hardcoded literal secrets)
const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  return process.env.SESSION_SECRET?.trim() || EPHEMERAL_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

const COMMON_WEAK_PASSWORDS = new Set([
  'password',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'admin123',
  'letmein123',
  'welcome123',
]);

export function validatePasswordStrength(password: string): { valid: boolean; reason?: string } {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    return { valid: false, reason: 'Password must be between 8 and 128 characters.' };
  }
  const trimmed = password.trim();
  if (trimmed.length < 8) {
    return { valid: false, reason: 'Password cannot consist primarily of leading or trailing spaces.' };
  }
  if (COMMON_WEAK_PASSWORDS.has(trimmed.toLowerCase())) {
    return { valid: false, reason: 'This password is too common. Choose a stronger password.' };
  }
  const uniqueChars = new Set(password).size;
  if (uniqueChars < 4) {
    return { valid: false, reason: 'Password must contain a mix of different characters.' };
  }
  const hasLetter = /[a-zA-Z]/.test(password);
  const hasDigitOrSymbol = /[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(password);
  if (!(hasLetter && hasDigitOrSymbol) && !(password.length >= 14 && uniqueChars >= 6)) {
    return {
      valid: false,
      reason: 'Password must include at least one letter and one number or symbol (or be a 14+ character passphrase).',
    };
  }
  return { valid: true };
}

export function sanitizeErrorForLog(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown error');
  return raw
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/(password|secret|token|authorization|apikey|api_key|passcode|client_secret)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .slice(0, 300);
}

export function createCsrfToken(sessionSalt: string): string {
  const nonce = crypto.randomBytes(16).toString('hex');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`${sessionSalt}:${nonce}`)
    .digest('hex');
  return `${nonce}.${sig}`;
}

export function verifyCsrfToken(token: string, sessionSalt: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [nonce, sig] = parts;
  if (!nonce || !sig) return false;
  const expected = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`${sessionSalt}:${nonce}`)
    .digest('hex');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export function sanitizeHeaderFilename(filename: string): string {
  return filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'document.pdf';
}

export function createOrderDownloadTicket(params: {
  orderId: number;
  userId: number;
  deliveryId: number;
  ttlMs?: number;
}): { ticket: string; expiresAt: string } {
  const exp = Date.now() + Math.max(15_000, params.ttlMs ?? 120_000);
  const payload = Buffer.from(
    JSON.stringify({
      oid: params.orderId,
      uid: params.userId,
      did: params.deliveryId,
      exp,
    }),
    'utf8',
  ).toString('base64url');

  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`pm-dl:${payload}`)
    .digest('base64url');

  return {
    ticket: `${payload}.${sig}`,
    expiresAt: new Date(exp).toISOString(),
  };
}

export function verifyOrderDownloadTicket(
  ticket: string,
  expectedOrderId: number,
): { valid: boolean; userId?: number; deliveryId?: number; reason?: string } {
  const clean = String(ticket || '').trim();
  const parts = clean.split('.');
  if (parts.length !== 2) {
    return { valid: false, reason: 'Malformed download ticket.' };
  }
  const [payload, sig] = parts;
  if (!payload || !sig) {
    return { valid: false, reason: 'Incomplete download ticket.' };
  }
  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`pm-dl:${payload}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: 'Invalid download ticket signature.' };
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      oid?: number;
      uid?: number;
      did?: number;
      exp?: number;
    };
    if (
      !Number.isInteger(parsed.oid) ||
      !Number.isInteger(parsed.uid) ||
      !Number.isInteger(parsed.did) ||
      !Number.isFinite(parsed.exp)
    ) {
      return { valid: false, reason: 'Invalid ticket payload.' };
    }
    if (parsed.oid !== expectedOrderId) {
      return { valid: false, reason: 'Ticket does not match requested order.' };
    }
    if (Date.now() > Number(parsed.exp)) {
      return { valid: false, reason: 'Download link expired. Please click Download again.' };
    }
    return {
      valid: true,
      userId: parsed.uid,
      deliveryId: parsed.did,
    };
  } catch {
    return { valid: false, reason: 'Could not decode download ticket.' };
  }
}

const SAFE_HOST_PATTERN = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/;

export function extractFirstHeaderHost(req: Request): string {
  const raw = req.headers['x-forwarded-host'] || req.headers.host || '';
  const first = Array.isArray(raw) ? raw[0] : raw;
  return String(first || '').split(',')[0].trim().toLowerCase();
}

export function resolveSafeAppBaseUrl(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && configured !== 'MY_APP_URL') {
    try {
      const parsed = new URL(configured);
      if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname) {
        return `${parsed.protocol}//${parsed.host}`;
      }
    } catch {
      // Fall through to validated request host
    }
  }

  const host = extractFirstHeaderHost(req);
  if (!host || !SAFE_HOST_PATTERN.test(host) || host.includes('..')) {
    throw new Error('Unable to resolve a safe application origin URL.');
  }

  const rawProto = req.headers['x-forwarded-proto'];
  const firstProto = (Array.isArray(rawProto) ? rawProto[0] : rawProto || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto = firstProto === 'https' || req.protocol === 'https' ? 'https' : 'http';
  return `${proto}://${host}`;
}

export function isUnproxiedLoopbackRequest(req: Request): boolean {
  if (req.headers['x-forwarded-for'] || req.headers['x-forwarded-host']) {
    return false;
  }
  const ip = String(req.ip || req.socket?.remoteAddress || '').toLowerCase();
  const host = String(req.hostname || '').toLowerCase();
  const isLoopbackIp = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  const isLoopbackHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  return isLoopbackIp && isLoopbackHost;
}

export function verifySameOriginAndCsrf(req: Request, res: Response, next: NextFunction): void {
  // Webhooks are authenticated via gateway HMAC/certificate verification, not browser CSRF
  if (req.path.startsWith('/webhooks/')) {
    next();
    return;
  }

  const origin = req.headers.origin;
  const host = extractFirstHeaderHost(req);
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (!host || originHost !== host) {
        res.status(403).json({ error: 'Cross-origin request rejected.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Invalid Origin header.' });
      return;
    }
  }

  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }

  // Require custom header X-Requested-With or X-CSRF-Token on all state-changing routes
  const requestedWith = req.headers['x-requested-with'];
  const csrfHeader = req.headers['x-csrf-token'];
  const csrfCookie = req.cookies?.pm_csrf;

  if (
    typeof csrfHeader === 'string' &&
    typeof csrfCookie === 'string' &&
    csrfHeader === csrfCookie &&
    verifyCsrfToken(csrfHeader, 'pm-csrf')
  ) {
    next();
    return;
  }

  // Also allow explicit non-empty Authorization: Bearer requests carrying X-Requested-With
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const bearerToken = /^Bearer\s+/i.test(authHeader) ? authHeader.replace(/^Bearer\s+/i, '').trim() : '';
  if (bearerToken.length > 0 && requestedWith === 'ProjectMarketSPA') {
    next();
    return;
  }

  res.status(403).json({ error: 'CSRF validation failed. Please refresh and try again.' });
}
