import { formatINRFromPaise } from './orderLogic';

export const ORDER_EXPORT_HEADERS = [
  'Order #',
  'Order Status',
  'Service',
  'Category',
  'Amount (INR)',
  'Customer Full Name',
  'Email Address',
  'Student Enrollment Number',
  'Project Title',
  'Target Pages',
  'Citation Style',
  'Preferred Deadline',
  'Category Requirements',
  'Detailed Instructions',
  'Reference Files',
  'Created At',
  'Paid At',
] as const;

export const CUSTOMER_EXPORT_HEADERS = [
  'Customer ID',
  'Full Name',
  'Email Address',
  'Phone',
  'Student Enrollment Number',
  'Organization',
  'Academic Level',
  'Orders Count',
  'Total Spent (INR)',
  'Latest Order #',
  'Latest Status',
  'Registered Date',
] as const;

const DISALLOWED_MARKSHEET_KEY_PATTERN = /marksheet|mark_sheet|academic_result|grade_card|transcript/i;

export function sanitizeSpreadsheetCell(value: string | number | null | undefined): string | number {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : '';
  }
  const str = String(value);
  // Prevent formula injection when USER_ENTERED is used in Google Sheets
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function formatRequirementCustomFields(
  customFields: Record<string, unknown> | string | null | undefined,
): string {
  if (!customFields) return '';
  let parsed: Record<string, unknown> = {};
  if (typeof customFields === 'string') {
    try {
      const obj = JSON.parse(customFields);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj as Record<string, unknown>;
      }
    } catch {
      return '';
    }
  } else if (typeof customFields === 'object' && !Array.isArray(customFields)) {
    parsed = customFields;
  }

  const parts: string[] = [];
  for (const [rawKey, rawVal] of Object.entries(parsed)) {
    if (DISALLOWED_MARKSHEET_KEY_PATTERN.test(rawKey)) continue;
    const val = String(rawVal ?? '').trim();
    if (!val) continue;
    const label = rawKey
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
    parts.push(`${label}: ${val}`);
  }
  return parts.join(' | ');
}

export interface ExportableOrderInput {
  order_number: string;
  status: string;
  product_snapshot_title: string;
  category_name?: string;
  amount_paise: number;
  customer_name?: string;
  customer_email?: string;
  customer_full_name?: string;
  enrollment_number?: string;
  project_title?: string;
  target_pages?: number;
  citation_style?: string;
  deadline_date?: string;
  instructions?: string;
  custom_fields?: Record<string, unknown>;
  custom_fields_json?: string;
  attachment_filenames?: string;
  created_at?: string;
  paid_at?: string | null;
}

export interface AdminOrderDetailInput {
  order: ExportableOrderInput;
  requirements?: {
    customer_full_name?: string;
    customer_email?: string;
    enrollment_number?: string;
    project_title?: string;
    target_pages?: number;
    citation_style?: string;
    deadline_date?: string;
    instructions?: string;
    custom_fields?: Record<string, unknown>;
    custom_fields_json?: string;
  } | null;
  attachments?: Array<{ original_filename: string }>;
}

function isOrderDetailInput(
  input: ExportableOrderInput | AdminOrderDetailInput,
): input is AdminOrderDetailInput {
  return 'order' in input && typeof input.order === 'object' && input.order !== null;
}

export function normalizeOrderForExport(
  input: ExportableOrderInput | AdminOrderDetailInput,
): ExportableOrderInput {
  if (!isOrderDetailInput(input)) {
    return input;
  }
  const req = input.requirements || {};
  const filenames = (input.attachments || [])
    .map((a) => a.original_filename)
    .filter(Boolean)
    .join(', ');

  return {
    ...input.order,
    customer_full_name: req.customer_full_name || input.order.customer_name || '',
    customer_email: req.customer_email || input.order.customer_email || '',
    enrollment_number: req.enrollment_number || '',
    project_title: req.project_title || '',
    target_pages: req.target_pages,
    citation_style: req.citation_style || '',
    deadline_date: req.deadline_date || '',
    instructions: req.instructions || '',
    custom_fields: req.custom_fields,
    custom_fields_json: req.custom_fields_json,
    attachment_filenames: filenames,
  };
}

export function buildOrderExportRow(
  input: ExportableOrderInput | AdminOrderDetailInput,
): (string | number)[] {
  const o = normalizeOrderForExport(input);
  const categoryReqs = formatRequirementCustomFields(o.custom_fields ?? o.custom_fields_json);

  return [
    sanitizeSpreadsheetCell(o.order_number || ''),
    sanitizeSpreadsheetCell(o.status || ''),
    sanitizeSpreadsheetCell(o.product_snapshot_title || ''),
    sanitizeSpreadsheetCell(o.category_name || ''),
    sanitizeSpreadsheetCell(formatINRFromPaise(Number(o.amount_paise || 0))),
    sanitizeSpreadsheetCell(o.customer_full_name || o.customer_name || ''),
    sanitizeSpreadsheetCell(o.customer_email || ''),
    sanitizeSpreadsheetCell(o.enrollment_number || ''),
    sanitizeSpreadsheetCell(o.project_title || ''),
    o.target_pages ? Number(o.target_pages) : '',
    sanitizeSpreadsheetCell(o.citation_style || ''),
    sanitizeSpreadsheetCell(o.deadline_date || ''),
    sanitizeSpreadsheetCell(categoryReqs),
    sanitizeSpreadsheetCell(o.instructions || ''),
    sanitizeSpreadsheetCell(o.attachment_filenames || ''),
    sanitizeSpreadsheetCell(o.created_at || ''),
    sanitizeSpreadsheetCell(o.paid_at || ''),
  ];
}

export function buildAllOrdersExportRows(
  orders: Array<ExportableOrderInput | AdminOrderDetailInput>,
): (string | number)[][] {
  return [[...ORDER_EXPORT_HEADERS], ...orders.map(buildOrderExportRow)];
}

export function findNewOrdersForExport<T extends ExportableOrderInput | AdminOrderDetailInput>(
  orders: T[],
  existingSheetValues: string[][],
): {
  hasHeaderRow: boolean;
  newOrders: T[];
  skippedCount: number;
} {
  const hasHeaderRow =
    existingSheetValues.length > 0 &&
    existingSheetValues[0].some((cell) => String(cell || '').trim().length > 0);

  const existingOrderNumbers = new Set<string>();
  const startIdx = hasHeaderRow ? 1 : 0;
  for (let i = startIdx; i < existingSheetValues.length; i++) {
    const orderNum = String(existingSheetValues[i]?.[0] || '')
      .trim()
      .toUpperCase();
    if (orderNum) existingOrderNumbers.add(orderNum);
  }

  const newOrders: T[] = [];
  let skippedCount = 0;
  for (const item of orders) {
    const norm = normalizeOrderForExport(item);
    const num = String(norm.order_number || '')
      .trim()
      .toUpperCase();
    if (num && existingOrderNumbers.has(num)) {
      skippedCount += 1;
    } else {
      newOrders.push(item);
    }
  }

  return { hasHeaderRow, newOrders, skippedCount };
}

export interface CustomerExportInput {
  id: number;
  full_name: string;
  email: string;
  phone?: string | null;
  latest_enrollment_number?: string | null;
  organization?: string | null;
  academic_level?: string | null;
  orders_count?: number | null;
  total_spent_paise?: number | null;
  latest_order_number?: string | null;
  latest_order_status?: string | null;
  created_at?: string | null;
}

export function buildCustomerExportRow(c: CustomerExportInput | any): (string | number)[] {
  return [
    Number(c.id || 0) || '',
    sanitizeSpreadsheetCell(c.full_name || ''),
    sanitizeSpreadsheetCell(c.email || ''),
    sanitizeSpreadsheetCell(c.phone || ''),
    sanitizeSpreadsheetCell(c.latest_enrollment_number || ''),
    sanitizeSpreadsheetCell(c.organization || ''),
    sanitizeSpreadsheetCell(c.academic_level || ''),
    Number(c.orders_count || 0),
    sanitizeSpreadsheetCell(formatINRFromPaise(Number(c.total_spent_paise || 0))),
    sanitizeSpreadsheetCell(c.latest_order_number || ''),
    sanitizeSpreadsheetCell(c.latest_order_status || ''),
    sanitizeSpreadsheetCell(c.created_at || ''),
  ];
}

export function buildAllCustomersExportRows(customers: any[]): (string | number)[][] {
  return [[...CUSTOMER_EXPORT_HEADERS], ...customers.map(buildCustomerExportRow)];
}

export function findNewCustomersForExport<T extends CustomerExportInput | Record<string, any>>(
  customers: T[],
  existingSheetValues: string[][],
): {
  hasHeaderRow: boolean;
  newCustomers: T[];
  skippedCount: number;
} {
  const hasHeaderRow =
    existingSheetValues.length > 0 &&
    existingSheetValues[0].some((cell) => String(cell || '').trim().length > 0);

  const existingIds = new Set<string>();
  const existingEmails = new Set<string>();
  const startIdx = hasHeaderRow ? 1 : 0;

  for (let i = startIdx; i < existingSheetValues.length; i++) {
    const rawId = String(existingSheetValues[i]?.[0] || '').trim();
    const rawEmail = String(existingSheetValues[i]?.[2] || '')
      .trim()
      .toLowerCase();
    if (rawId) existingIds.add(rawId);
    if (rawEmail) existingEmails.add(rawEmail);
  }

  const newCustomers: T[] = [];
  let skippedCount = 0;
  for (const customer of customers) {
    const idStr = customer.id ? String(customer.id).trim() : '';
    const emailStr = String(customer.email || '')
      .trim()
      .toLowerCase();

    if ((idStr && existingIds.has(idStr)) || (emailStr && existingEmails.has(emailStr))) {
      skippedCount += 1;
    } else {
      newCustomers.push(customer);
      if (idStr) existingIds.add(idStr);
      if (emailStr) existingEmails.add(emailStr);
    }
  }

  return { hasHeaderRow, newCustomers, skippedCount };
}

export interface CustomerSheetSyncGapSummary {
  totalCustomers: number;
  missingCustomersCount: number;
  syncedCustomersCount: number;
  missingCustomerEmails: string[];
}

export function summarizeCustomerSyncGap(
  customers: Array<CustomerExportInput | Record<string, any>>,
  existingSheetValues: string[][],
): CustomerSheetSyncGapSummary {
  const { newCustomers, skippedCount } = findNewCustomersForExport(customers, existingSheetValues);
  return {
    totalCustomers: customers.length,
    missingCustomersCount: newCustomers.length,
    syncedCustomersCount: skippedCount,
    missingCustomerEmails: newCustomers.map((c) => String(c.email || '')),
  };
}

export interface SheetSyncGapSummary {
  totalOrders: number;
  missingOrdersCount: number;
  syncedOrdersCount: number;
  missingOrderNumbers: string[];
}

export function summarizeSheetSyncGap(
  orders: Array<ExportableOrderInput | AdminOrderDetailInput>,
  existingSheetValues: string[][],
): SheetSyncGapSummary {
  const { newOrders, skippedCount } = findNewOrdersForExport(orders, existingSheetValues);
  return {
    totalOrders: orders.length,
    missingOrdersCount: newOrders.length,
    syncedOrdersCount: skippedCount,
    missingOrderNumbers: newOrders.map((o) => normalizeOrderForExport(o).order_number || ''),
  };
}

export interface DesignatedSheetTarget {
  configured: boolean;
  spreadsheetId: string;
  spreadsheetTitle: string;
  sheetName: string;
}

export function resolveTargetSheetTab(availableTabs: string[], preferredTab?: string): string {
  const cleanTabs = availableTabs.map((t) => t.trim()).filter(Boolean);
  if (cleanTabs.length === 0) return '';
  const preferred = (preferredTab || '').trim();
  if (preferred) {
    const exact = cleanTabs.find((t) => t === preferred);
    if (exact) return exact;
    const caseInsensitive = cleanTabs.find((t) => t.toLowerCase() === preferred.toLowerCase());
    if (caseInsensitive) return caseInsensitive;
  }
  const ordersTab = cleanTabs.find((t) => t.toLowerCase() === 'orders');
  return ordersTab || cleanTabs[0];
}

export function resolveCustomersSheetTab(
  availableTabs: string[],
  preferredTab = 'Customers',
): string | null {
  const cleanTabs = availableTabs.map((t) => t.trim()).filter(Boolean);
  const preferred = preferredTab.trim();
  if (preferred) {
    const exact = cleanTabs.find((t) => t === preferred);
    if (exact) return exact;
    const ci = cleanTabs.find((t) => t.toLowerCase() === preferred.toLowerCase());
    if (ci) return ci;
  }
  const customersTab = cleanTabs.find((t) => t.toLowerCase() === 'customers');
  return customersTab || null;
}


