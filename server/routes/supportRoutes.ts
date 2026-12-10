import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db';
import { requireAuth } from '../middleware/authMiddleware';

export const supportRouter = Router();

supportRouter.get('/tickets', requireAuth, (req, res) => {
  const db = getDb();
  const tickets = db
    .prepare(
      `SELECT t.*, o.order_number
       FROM support_tickets t
       LEFT JOIN orders o ON o.id = t.order_id
       WHERE t.user_id = ?
       ORDER BY t.created_at DESC`,
    )
    .all(req.authUser!.id);
  res.json({ tickets });
});

const createTicketSchema = z.object({
  orderId: z.coerce.number().int().positive().nullable().optional(),
  subject: z.string().trim().min(4).max(160),
  message: z.string().trim().min(10).max(4000),
});

supportRouter.post('/tickets', requireAuth, (req, res) => {
  const parsed = createTicketSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid support request.' });
    return;
  }

  const db = getDb();
  if (parsed.data.orderId) {
    const owned = db
      .prepare('SELECT id FROM orders WHERE id = ? AND user_id = ?')
      .get(parsed.data.orderId, req.authUser!.id);
    if (!owned) {
      res.status(403).json({ error: 'Selected order does not belong to your account.' });
      return;
    }
  }

  const ticketNumber = `TKT-${crypto.randomInt(100000, 999999)}`;
  const info = db
    .prepare(
      `INSERT INTO support_tickets (ticket_number, user_id, order_id, subject, message, status)
       VALUES (?, ?, ?, ?, ?, 'open')`,
    )
    .run(ticketNumber, req.authUser!.id, parsed.data.orderId || null, parsed.data.subject, parsed.data.message);

  const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(Number(info.lastInsertRowid));
  res.status(201).json({ ticket });
});
