import 'dotenv/config';
import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import crypto from 'node:crypto';
import { getDb } from './db';
import { requireAuth, resolveOptionalAuth } from './middleware/authMiddleware';
import { isDesignatedOwnerEmail } from './ownerPolicy';
import { registerSseClient } from './realtimeEvents';
import { adminRouter } from './routes/adminRoutes';
import { authRouter } from './routes/authRoutes';
import { catalogRouter } from './routes/catalogRoutes';
import { orderRouter } from './routes/orderRoutes';
import { handleRazorpayWebhook, paymentRouter } from './routes/paymentRoutes';
import { supportRouter } from './routes/supportRoutes';
import { sanitizeErrorForLog, verifySameOriginAndCsrf } from './security';

export function buildCspHeaderValue(isStrictProduction: boolean): string {
  const scriptSrc = isStrictProduction
    ? "script-src 'self' https://checkout.razorpay.com https://apis.google.com https://www.gstatic.com https://www.recaptcha.net https://www.google.com"
    : "script-src 'self' 'unsafe-inline' https://checkout.razorpay.com https://apis.google.com https://www.gstatic.com https://www.recaptcha.net https://www.google.com";

  const connectSrc = isStrictProduction
    ? "connect-src 'self' https://*.googleapis.com https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firebaseappcheck.googleapis.com https://api.razorpay.com https://lumberjack.razorpay.com https://checkout.razorpay.com https://*.razorpay.com https://www.recaptcha.net https://www.google.com"
    : "connect-src 'self' ws: wss: https://*.googleapis.com https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firebaseappcheck.googleapis.com https://api.razorpay.com https://lumberjack.razorpay.com https://checkout.razorpay.com https://*.razorpay.com https://www.recaptcha.net https://www.google.com";

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'self' https://aistudio.google.com https://*.aistudio.google.com https://*.googleusercontent.com",
    scriptSrc,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https://cdn.razorpay.com https://*.razorpay.com https://*.googleusercontent.com",
    connectSrc,
    "frame-src 'self' blob: https://api.razorpay.com https://checkout.razorpay.com https://*.razorpay.com https://accounts.google.com https://*.firebaseapp.com https://www.recaptcha.net https://www.google.com",
    "worker-src 'self' blob:",
    "form-action 'self'",
  ].join('; ');
}

export function createExpressApp(): Express {
  const isStrictProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);

  // Initialize SQLite database, run migrations, and seed initial catalog
  getDb();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const cspHeader = buildCspHeaderValue(isStrictProduction);

  // Security headers (preserve AI Studio preview iframe, Google Sign-In popups, and Razorpay Checkout)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(self "https://api.razorpay.com" "https://checkout.razorpay.com")',
    );
    res.setHeader('Content-Security-Policy', cspHeader);

    const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (isStrictProduction && (req.secure || forwardedProto === 'https')) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Payment webhooks MUST receive raw body for signature verification before express.json()
  const webhookLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.post(
    '/api/webhooks/razorpay',
    webhookLimiter,
    express.raw({ type: 'application/json', limit: '1mb' }),
    handleRazorpayWebhook,
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: false, limit: '2mb' }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication requests. Please wait a few minutes.' },
  });

  const orderCreateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many order submissions. Please wait before submitting another request.' },
  });

  const paymentLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many payment requests. Please wait a few minutes.' },
  });

  const supportLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many support submissions. Please wait a few minutes.' },
  });

  const adminLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many owner console requests. Please slow down.' },
  });

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 240,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.use('/api', (req, res, next) => {
    if (req.path !== '/events/stream') {
      req.setTimeout(30_000);
      res.setTimeout(30_000);
    }
    next();
  });
  app.use('/api', apiLimiter);
  app.use('/api', verifySameOriginAndCsrf);
  app.use('/api', resolveOptionalAuth);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'project-market', currency: 'INR' });
  });

  app.get('/api/events/stream', requireAuth, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(': connected\n\n');

    const cleanup = registerSseClient({
      id: crypto.randomUUID(),
      userId: req.authUser!.id,
      role:
        req.authUser!.role === 'admin' && isDesignatedOwnerEmail(req.authUser!.email)
          ? 'admin'
          : 'customer',
      res,
    });

    // Close cleanly before Vercel serverless function maxDuration so client reconnects silently
    const serverlessCycleTimer = process.env.VERCEL
      ? setTimeout(() => {
          cleanup();
          if (!res.writableEnded) {
            res.end();
          }
        }, 20_000)
      : null;

    req.on('close', () => {
      if (serverlessCycleTimer) clearTimeout(serverlessCycleTimer);
      cleanup();
    });
  });

  app.use('/api/auth', authLimiter, authRouter);
  app.use('/api/catalog', catalogRouter);
  app.post('/api/orders', orderCreateLimiter);
  app.use('/api/orders', orderRouter);
  app.use('/api/payments', paymentLimiter, paymentRouter);
  app.post('/api/support/tickets', supportLimiter);
  app.use('/api/support', supportRouter);
  app.use('/api/admin', adminLimiter, adminRouter);

  // Production-safe API error handler (handles multer upload errors & unexpected faults without stack or secret leaks)
  app.use('/api', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(400).json({ error: 'Uploaded file exceeds maximum allowed size limit.' });
        return;
      }
      if (err.code === 'LIMIT_FILE_COUNT') {
        res.status(400).json({ error: 'Too many files uploaded at once.' });
        return;
      }
      res.status(400).json({ error: 'Invalid file upload request.' });
      return;
    }

    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload exceeds allowed size limit.' });
      return;
    }

    console.error('[API Error]', sanitizeErrorForLog(err));
    res.status(500).json({
      error: isStrictProduction ? 'An internal server error occurred.' : 'Request could not be completed.',
    });
  });

  return app;
}
