import { Router } from 'express';
import { getDb } from '../db';

export const catalogRouter = Router();

catalogRouter.get('/categories', (_req, res) => {
  const db = getDb();
  const categories = db
    .prepare(
      'SELECT id, slug, name, description, display_order, is_under_maintenance FROM categories ORDER BY display_order ASC',
    )
    .all();
  res.json({ categories });
});

catalogRouter.get('/products', (req, res) => {
  const db = getDb();
  const categorySlug = typeof req.query.category === 'string' ? req.query.category.trim() : '';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

  let sql = `
    SELECT p.*, c.slug as category_slug, c.name as category_name,
           c.is_under_maintenance as category_under_maintenance
    FROM products p
    JOIN categories c ON c.id = p.category_id
    WHERE p.is_active = 1
  `;
  const params: (string | number)[] = [];

  if (categorySlug && categorySlug !== 'all') {
    sql += ' AND c.slug = ?';
    params.push(categorySlug);
  }
  if (search) {
    sql += ' AND (LOWER(p.title) LIKE ? OR LOWER(p.subtitle) LIKE ? OR LOWER(p.description) LIKE ?)';
    const like = `%${search}%`;
    params.push(like, like, like);
  }

  sql += ' ORDER BY c.display_order ASC, p.id ASC';

  const rows = db.prepare(sql).all(...params) as Array<Record<string, any>>;
  const products = rows.map((row) => ({
    ...row,
    form_schema: JSON.parse(row.form_schema_json || '[]'),
    deliverables: JSON.parse(row.deliverables_json || '[]'),
  }));

  res.json({ products });
});

catalogRouter.get('/products/:slug', (req, res) => {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT p.*, c.slug as category_slug, c.name as category_name,
              c.is_under_maintenance as category_under_maintenance
       FROM products p
       JOIN categories c ON c.id = p.category_id
       WHERE p.slug = ? AND p.is_active = 1`,
    )
    .get(req.params.slug) as Record<string, any> | undefined;

  if (!row) {
    res.status(404).json({ error: 'Service not found.' });
    return;
  }

  res.json({
    product: {
      ...row,
      form_schema: JSON.parse(row.form_schema_json || '[]'),
      deliverables: JSON.parse(row.deliverables_json || '[]'),
    },
  });
});
