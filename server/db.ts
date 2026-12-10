import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { OWNER_EMAIL } from './ownerPolicy';
import { hashPassword } from './security';

export function resolveDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const explicitDir = env.DATA_DIR?.trim();
  if (explicitDir) {
    return path.resolve(explicitDir);
  }
  if (env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME) {
    return path.join(os.tmpdir(), 'project-market-data');
  }
  return path.resolve(process.cwd(), 'data');
}

function resolveMigrationsDir(): string {
  const cwdPath = path.resolve(process.cwd(), 'server', 'migrations');
  if (fs.existsSync(cwdPath)) {
    return cwdPath;
  }
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
}

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  const dataDir = resolveDataDir();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const dbPath = path.join(dataDir, 'project_market.db');
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA journal_mode = WAL;');
  } catch {
    db.exec('PRAGMA journal_mode = DELETE;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec('PRAGMA foreign_keys = OFF;');
  runMigrations(db);
  db.exec('PRAGMA foreign_keys = ON;');
  seedInitialCatalog(db);
  syncBuiltInCatalogState(db);
  syncDesignatedOwner(db);

  dbInstance = db;
  return db;
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const migrationsDir = resolveMigrationsDir();
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const checkStmt = db.prepare('SELECT filename FROM schema_migrations WHERE filename = ?');
  const insertStmt = db.prepare('INSERT INTO schema_migrations (filename) VALUES (?)');

  for (const file of files) {
    const existing = checkStmt.get(file) as { filename: string } | undefined;
    if (existing) continue;

    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(sql);
      insertStmt.run(file);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
}

function syncDesignatedOwner(db: DatabaseSync): void {
  // Ensure no other account holds admin privileges
  db.prepare("UPDATE users SET role = 'customer', updated_at = datetime('now') WHERE role = 'admin' AND lower(email) <> ?").run(
    OWNER_EMAIL,
  );

  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  const existing = db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(OWNER_EMAIL) as
    | { id: number }
    | undefined;

  // Only seed/reset the owner's password automatically when ADMIN_PASSCODE is explicitly set via server environment secrets
  if (!envPasscode) {
    if (existing) {
      db.prepare(
        `UPDATE users
         SET email = ?,
             is_active = 1,
             terms_accepted = 1,
             terms_accepted_at = COALESCE(terms_accepted_at, datetime('now')),
             terms_version = CASE WHEN terms_version = '' THEN '2026-11-v1' ELSE terms_version END,
             updated_at = datetime('now')
         WHERE id = ? AND role = 'admin'`,
      ).run(OWNER_EMAIL, existing.id);
    }
    return;
  }

  const passwordHash = hashPassword(envPasscode);
  if (existing) {
    db.prepare(
      `UPDATE users
       SET email = ?,
           password_hash = ?,
           role = 'admin',
           is_active = 1,
           terms_accepted = 1,
           terms_accepted_at = COALESCE(terms_accepted_at, datetime('now')),
           terms_version = CASE WHEN terms_version = '' THEN '2026-11-v1' ELSE terms_version END,
           updated_at = datetime('now')
       WHERE id = ?`,
    ).run(OWNER_EMAIL, passwordHash, existing.id);
  } else {
    db.prepare(
      `INSERT INTO users (email, password_hash, role, full_name, is_active, terms_accepted, terms_accepted_at, terms_version)
       VALUES (?, ?, 'admin', 'Storefront Owner', 1, 1, datetime('now'), '2026-11-v1')`,
    ).run(OWNER_EMAIL, passwordHash);
  }
}

const BUILTIN_FORM_SCHEMAS: Record<string, unknown[]> = {
  'academic-project-report': [
    { key: 'university', label: 'University / Institution Name', type: 'text', required: true, placeholder: 'e.g. VTU / Anna University / IIT' },
    { key: 'degree_branch', label: 'Degree & Department', type: 'text', required: true, placeholder: 'e.g. B.Tech Computer Science' },
    { key: 'report_format', label: 'Report Binding & Layout Standard', type: 'radio', required: true, options: ['University Standard Bind', 'IEEE Capstone Format', 'Department Custom Template'] },
    { key: 'submission_stage', label: 'Submission Type', type: 'select', required: true, options: ['Final Year Capstone', 'Mini Project Report', 'M.Tech / MCA Thesis', 'Internship Project Report'] },
  ],
  'edit-academic-document': [
    { key: 'sections_to_edit', label: 'Chapters / Sections / Pages to Edit', type: 'text', required: true, placeholder: 'e.g. Chapter 3 Architecture Diagram, Abstract, Pages 12–16' },
    { key: 'requested_changes', label: 'Exact Changes Needed in Your Academic Report', type: 'textarea', required: true, placeholder: 'Describe every change, correction, or addition needed in your delivered Academic Project Report.' },
    { key: 'edit_scope_type', label: 'Edit Scope Type', type: 'radio', required: true, options: ['Text / Formatting Fix', 'Diagram / Result Update', 'Chapter / Content Revision'] },
  ],
  'research-paper-formatting': [
    { key: 'target_venue', label: 'Target Conference or Journal', type: 'select', required: true, options: ['IEEE Two-Column', 'Springer LNCS', 'Elsevier Article', 'ACM SIGCONF', 'Custom University Journal'] },
    { key: 'manuscript_stage', label: 'Manuscript Stage', type: 'radio', required: true, options: ['First Submission Draft', 'Camera-Ready Final', 'Reviewer Revision Pass'] },
    { key: 'authors_affiliations', label: 'Authors & Affiliations', type: 'textarea', required: true, placeholder: 'Provide author order, emails, and department names' },
    { key: 'figure_count', label: 'Number of Figures & Tables', type: 'number', required: false, placeholder: 'e.g. 6' },
  ],
  'professional-resume': [
    { key: 'target_role', label: 'Target Role & Seniority', type: 'text', required: true, placeholder: 'e.g. Senior Backend Engineer / Product Analyst' },
    { key: 'experience_years', label: 'Years of Experience', type: 'select', required: true, options: ['Fresher / Graduate', '1–3 Years', '3–7 Years', '7+ Years Executive'] },
    { key: 'page_preference', label: 'Resume Length Preference', type: 'radio', required: true, options: ['1-Page Concise ATS', '2-Page Detailed Executive'] },
    { key: 'linkedin_github', label: 'LinkedIn / GitHub / Portfolio URLs', type: 'text', required: false, placeholder: 'Links to include in header' },
  ],
  'portfolio-pdf': [
    { key: 'discipline', label: 'Creative or Technical Discipline', type: 'text', required: true, placeholder: 'e.g. UI/UX Design, Architecture, Industrial Design' },
    { key: 'project_count', label: 'Number of Case Studies Included', type: 'number', required: true, placeholder: 'e.g. 5' },
    { key: 'orientation', label: 'Preferred Page Orientation', type: 'radio', required: true, options: ['A4 Portrait', '16:9 Landscape', 'A4 Landscape'] },
    { key: 'portfolio_tone', label: 'Portfolio Layout Direction', type: 'select', required: true, options: ['Editorial Minimal', 'Technical Case Study', 'Creative Showcase'] },
  ],
  'custom-pdf-document': [
    { key: 'document_type', label: 'Document Category', type: 'select', required: true, options: ['Investor Pitch Dossier', 'Technical Whitepaper', 'Standard Operating Procedure (SOP)', 'Product Specification Manual', 'Other Bespoke PDF'] },
    { key: 'layout_orientation', label: 'Page Orientation', type: 'radio', required: true, options: ['Portrait (A4 / Letter)', 'Landscape Widescreen (16:9)'] },
    { key: 'audience', label: 'Intended Audience', type: 'text', required: true, placeholder: 'e.g. University Admissions Committee / Venture Partners' },
    { key: 'brand_tone', label: 'Visual Tone / Color Preference', type: 'text', required: false, placeholder: 'e.g. Minimal monochrome, deep navy corporate' },
  ],
};

function syncBuiltInCatalogState(db: DatabaseSync): void {
  // Ensure the free Edit Document category exists even on pre-existing databases
  db.prepare(
    `INSERT OR IGNORE INTO categories (slug, name, description, display_order, is_under_maintenance)
     VALUES (
       'edit-document',
       'Edit Document',
       'Free document edit and update service exclusively for customers who have already paid for and received an Academic Project Report.',
       2,
       0
     )`,
  ).run();

  // Keep Academic Project Reports & Edit Document open; mark other built-in categories under maintenance
  const maintenanceUpdates: Array<{ slug: string; maintenance: number; order: number }> = [
    { slug: 'academic-project-reports', maintenance: 0, order: 1 },
    { slug: 'edit-document', maintenance: 0, order: 2 },
    { slug: 'research-papers', maintenance: 1, order: 3 },
    { slug: 'resumes-and-portfolios', maintenance: 1, order: 4 },
    { slug: 'custom-pdf-documents', maintenance: 1, order: 5 },
  ];
  const updateCatStmt = db.prepare(
    'UPDATE categories SET is_under_maintenance = ?, display_order = ? WHERE slug = ?',
  );
  for (const item of maintenanceUpdates) {
    updateCatStmt.run(item.maintenance, item.order, item.slug);
  }

  const editCat = db
    .prepare("SELECT id FROM categories WHERE slug = 'edit-document'")
    .get() as { id: number } | undefined;

  if (editCat) {
    db.prepare(
      `INSERT OR IGNORE INTO products (
        category_id, slug, title, subtitle, description, price_inr,
        turnaround_days, revision_limit, image_url, form_schema_json, deliverables_json, is_active
      ) VALUES (
        ?,
        'edit-academic-document',
        'Edit Document (Academic Report)',
        'Free change & update request for paid and received Academic Project Reports',
        'Already paid for and received your Academic Project Report and need edits or updates? Submit your delivered order reference and requested modifications completely free with zero charges.',
        0,
        2,
        2,
        '/src/assets/images/service_academic_report_1795836847659.jpg',
        ?,
        ?,
        1
      )`,
    ).run(
      editCat.id,
      JSON.stringify(BUILTIN_FORM_SCHEMAS['edit-academic-document']),
      JSON.stringify([
        'Free (₹0 · No Charges) for paid & received Academic Project Reports',
        'Manual edits applied directly to your approved Academic Project Report',
        'Owner quality check before updated PDF release',
      ]),
    );
  }

  const updateSchemaStmt = db.prepare('UPDATE products SET form_schema_json = ? WHERE slug = ?');
  for (const [slug, schema] of Object.entries(BUILTIN_FORM_SCHEMAS)) {
    updateSchemaStmt.run(JSON.stringify(schema), slug);
  }
}

function seedInitialCatalog(db: DatabaseSync): void {
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM categories').get() as { cnt: number };
  if (countRow.cnt > 0) return;

  const categories = [
    {
      slug: 'academic-project-reports',
      name: 'Academic Project Reports',
      description: 'Comprehensive B.Tech, M.Tech, MCA, and MBA project reports with architecture diagrams and citations.',
      display_order: 1,
      is_under_maintenance: 0,
    },
    {
      slug: 'edit-document',
      name: 'Edit Document',
      description: 'Free document edit and update service exclusively for customers who have already paid for and received an Academic Project Report.',
      display_order: 2,
      is_under_maintenance: 0,
    },
    {
      slug: 'research-papers',
      name: 'Research Papers',
      description: 'IEEE, Springer, and Elsevier formatted manuscripts with LaTeX-grade typography and reference verification.',
      display_order: 3,
      is_under_maintenance: 1,
    },
    {
      slug: 'resumes-and-portfolios',
      name: 'Resumes and Portfolios',
      description: 'ATS-calibrated executive resumes and visual case-study portfolio PDFs built manually by designers.',
      display_order: 4,
      is_under_maintenance: 1,
    },
    {
      slug: 'custom-pdf-documents',
      name: 'Custom PDF Documents',
      description: 'Bespoke technical whitepapers, startup pitch dossiers, SOPs, and structured specification manuals.',
      display_order: 5,
      is_under_maintenance: 1,
    },
  ];

  const insertCat = db.prepare(
    'INSERT INTO categories (slug, name, description, display_order, is_under_maintenance) VALUES (?, ?, ?, ?, ?)',
  );
  const catIds: Record<string, number> = {};
  for (const cat of categories) {
    const info = insertCat.run(
      cat.slug,
      cat.name,
      cat.description,
      cat.display_order,
      cat.is_under_maintenance,
    );
    catIds[cat.slug] = Number(info.lastInsertRowid);
  }

  const products = [
    {
      category_slug: 'academic-project-reports',
      slug: 'academic-project-report',
      title: 'Academic Project Report',
      subtitle: 'Complete university-ready engineering & capstone report',
      description:
        'Manually authored, formatted, and proofed academic project report including abstract, literature survey, system architecture, UML/ER schematics, implementation analysis, and verified bibliography.',
      price_inr: 999,
      turnaround_days: 4,
      revision_limit: 2,
      image_url: '/src/assets/images/service_academic_report_1795836847659.jpg',
      deliverables: [
        '40–60 page typeset PDF with table of contents',
        'Custom system architecture & flow diagrams',
        'University cover page & certificate templates',
        'Plagiarism-conscious original technical prose',
      ],
      form_schema: BUILTIN_FORM_SCHEMAS['academic-project-report'],
    },
    {
      category_slug: 'edit-document',
      slug: 'edit-academic-document',
      title: 'Edit Document (Academic Report)',
      subtitle: 'Free change & update request for paid and received Academic Project Reports',
      description:
        'Already paid for and received your Academic Project Report and need edits or updates? Submit your delivered order reference and requested modifications completely free with zero charges.',
      price_inr: 0,
      turnaround_days: 2,
      revision_limit: 2,
      image_url: '/src/assets/images/service_academic_report_1795836847659.jpg',
      deliverables: [
        'Free (₹0 · No Charges) for paid & received Academic Project Reports',
        'Manual edits applied directly to your approved Academic Project Report',
        'Owner quality check before updated PDF release',
      ],
      form_schema: BUILTIN_FORM_SCHEMAS['edit-academic-document'],
    },
    {
      category_slug: 'research-papers',
      slug: 'research-paper-formatting',
      title: 'Research Paper Formatting',
      subtitle: 'Journal-compliant IEEE / Springer / Elsevier manuscript PDF',
      description:
        'Meticulous manual typesetting of your draft research manuscript into publication-ready double-column or journal layout with equation numbering, vector tables, and reference normalization.',
      price_inr: 799,
      turnaround_days: 3,
      revision_limit: 2,
      image_url: '/src/assets/images/service_research_paper_1795836846809.jpg',
      deliverables: [
        'Camera-ready IEEE / Springer / Elsevier PDF',
        'High-DPI formatted charts & mathematical equations',
        'Normalized BibTeX / DOI reference section',
        'Pre-submission layout compliance checklist',
      ],
      form_schema: BUILTIN_FORM_SCHEMAS['research-paper-formatting'],
    },
    {
      category_slug: 'resumes-and-portfolios',
      slug: 'professional-resume',
      title: 'Professional Resume',
      subtitle: 'Precision-typeset ATS-clean executive CV PDF',
      description:
        'Handcrafted single- or two-page resume engineered for readability by both hiring managers and ATS parsers, featuring quantified impact framing and crisp typographic hierarchy.',
      price_inr: 299,
      turnaround_days: 2,
      revision_limit: 2,
      image_url: '/src/assets/images/service_resume_portfolio_1795836849177.jpg',
      deliverables: [
        'ATS-parseable vector PDF with selectable text',
        'Tailored bullet-point restructuring for target role',
        'Clean typographic layout with zero graphic clutter',
      ],
      form_schema: BUILTIN_FORM_SCHEMAS['professional-resume'],
    },
    {
      category_slug: 'resumes-and-portfolios',
      slug: 'portfolio-pdf',
      title: 'Portfolio PDF',
      subtitle: 'Editorial multi-project case study & visual dossier',
      description:
        'Bespoke landscape or portrait portfolio PDF curated for architects, product designers, engineers, and creative fellows—featuring case-study spreads, grids, and clickable external links.',
      price_inr: 599,
      turnaround_days: 4,
      revision_limit: 2,
      image_url: '/src/assets/images/service_resume_portfolio_1795836849177.jpg',
      deliverables: [
        '12–24 page interactive PDF with embedded links',
        'Custom grid system tailored to your discipline',
        'Compressed web-ready & print-ready exports',
      ],
      form_schema: BUILTIN_FORM_SCHEMAS['portfolio-pdf'],
    },
    {
      category_slug: 'custom-pdf-documents',
      slug: 'custom-pdf-document',
      title: 'Custom PDF Document',
      subtitle: 'Whitepapers, technical manuals, SOPs & bespoke dossiers',
      description:
        'Tailored manual PDF design and editorial preparation for whitepapers, investor memos, compliance manuals, event brochures, and specialized academic or business documentation.',
      price_inr: 499,
      turnaround_days: 3,
      revision_limit: 2,
      image_url: '/src/assets/images/service_custom_pdf_1795836849277.jpg',
      deliverables: [
        'Bespoke multi-section PDF tailored to brand palette',
        'Custom callouts, data tables & cover artwork',
        'Interactive table of contents & bookmarks',
      ],
      form_schema: BUILTIN_FORM_SCHEMAS['custom-pdf-document'],
    },
  ];

  const insertProd = db.prepare(`
    INSERT INTO products (
      category_id, slug, title, subtitle, description, price_inr,
      turnaround_days, revision_limit, image_url, form_schema_json, deliverables_json, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);

  for (const prod of products) {
    insertProd.run(
      catIds[prod.category_slug],
      prod.slug,
      prod.title,
      prod.subtitle,
      prod.description,
      prod.price_inr,
      prod.turnaround_days,
      prod.revision_limit,
      prod.image_url,
      JSON.stringify(prod.form_schema),
      JSON.stringify(prod.deliverables),
    );
  }
}
