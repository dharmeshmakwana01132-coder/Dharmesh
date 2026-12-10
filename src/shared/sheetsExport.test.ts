import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAllCustomersExportRows,
  buildAllOrdersExportRows,
  buildCustomerExportRow,
  buildOrderExportRow,
  CUSTOMER_EXPORT_HEADERS,
  findNewCustomersForExport,
  findNewOrdersForExport,
  formatRequirementCustomFields,
  ORDER_EXPORT_HEADERS,
  resolveCustomersSheetTab,
  resolveTargetSheetTab,
  sanitizeSpreadsheetCell,
  summarizeCustomerSyncGap,
  summarizeSheetSyncGap,
} from './sheetsExport';

test('sanitizeSpreadsheetCell neutralizes leading formula characters', () => {
  assert.equal(sanitizeSpreadsheetCell('=CMD("calc")'), "'=CMD(\"calc\")");
  assert.equal(sanitizeSpreadsheetCell('+1234'), "'+1234");
  assert.equal(sanitizeSpreadsheetCell('-100'), "'-100");
  assert.equal(sanitizeSpreadsheetCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(sanitizeSpreadsheetCell('Ananya Verma'), 'Ananya Verma');
  assert.equal(sanitizeSpreadsheetCell(999), 999);
});

test('formatRequirementCustomFields formats category answers and omits empty/marksheet fields', () => {
  const formatted = formatRequirementCustomFields({
    university: 'VIT Vellore',
    report_format: 'IEEE Capstone Format',
    chapters_required: '   ',
    marksheet: 'should-never-appear',
  });
  assert.equal(formatted, 'University: VIT Vellore | Report Format: IEEE Capstone Format');
});

test('buildOrderExportRow maps full order details and customer requirements accurately', () => {
  const row = buildOrderExportRow({
    order: {
      order_number: 'PM-2026-104200',
      status: 'PAID',
      product_snapshot_title: 'Academic Project Report',
      category_name: 'Academic Project Reports',
      amount_paise: 99900,
      created_at: '2026-11-28 10:00:00',
      paid_at: '2026-11-28 10:02:00',
    },
    requirements: {
      customer_full_name: 'Aarav Mehta',
      customer_email: 'aarav@vit.ac.in',
      enrollment_number: '21BCE0512',
      project_title: 'Solar Microgrid Controller',
      target_pages: 45,
      citation_style: 'IEEE',
      deadline_date: '2026-12-10',
      instructions: 'Include circuit diagrams and MATLAB simulation tables.',
      custom_fields: {
        university: 'VIT',
        report_format: 'University Standard Bind',
      },
    },
    attachments: [{ original_filename: 'abstract.pdf' }, { original_filename: 'circuit.png' }],
  });

  assert.equal(row.length, ORDER_EXPORT_HEADERS.length);
  assert.equal(row[0], 'PM-2026-104200');
  assert.equal(row[1], 'PAID');
  assert.equal(row[4], '₹999');
  assert.equal(row[5], 'Aarav Mehta');
  assert.equal(row[6], 'aarav@vit.ac.in');
  assert.equal(row[7], '21BCE0512');
  assert.equal(row[8], 'Solar Microgrid Controller');
  assert.equal(row[9], 45);
  assert.equal(row[12], 'University: VIT | Report Format: University Standard Bind');
  assert.equal(row[13], 'Include circuit diagrams and MATLAB simulation tables.');
  assert.equal(row[14], 'abstract.pdf, circuit.png');
  assert.equal(row[16], '2026-11-28 10:02:00');
});

test('findNewOrdersForExport deduplicates existing orders and detects empty sheets', () => {
  const orders = [
    {
      order_number: 'PM-2026-100001',
      status: 'PAID',
      product_snapshot_title: 'Professional Resume',
      amount_paise: 29900,
    },
    {
      order_number: 'PM-2026-100002',
      status: 'IN_PROGRESS',
      product_snapshot_title: 'Custom PDF Document',
      amount_paise: 49900,
    },
  ];

  const emptySheet = findNewOrdersForExport(orders, []);
  assert.equal(emptySheet.hasHeaderRow, false);
  assert.equal(emptySheet.newOrders.length, 2);
  assert.equal(emptySheet.skippedCount, 0);

  const partialSheet = findNewOrdersForExport(orders, [
    [...ORDER_EXPORT_HEADERS],
    ['pm-2026-100001', 'PAID', 'Professional Resume'],
  ]);
  assert.equal(partialSheet.hasHeaderRow, true);
  assert.equal(partialSheet.newOrders.length, 1);
  assert.equal(partialSheet.newOrders[0].order_number, 'PM-2026-100002');
  assert.equal(partialSheet.skippedCount, 1);

  const fullRows = buildAllOrdersExportRows(orders);
  assert.equal(fullRows.length, 3);
  assert.equal(fullRows[0][0], 'Order #');

  const gap = summarizeSheetSyncGap(orders, [
    [...ORDER_EXPORT_HEADERS],
    ['PM-2026-100001', 'PAID', 'Professional Resume'],
  ]);
  assert.equal(gap.totalOrders, 2);
  assert.equal(gap.syncedOrdersCount, 1);
  assert.equal(gap.missingOrdersCount, 1);
  assert.deepEqual(gap.missingOrderNumbers, ['PM-2026-100002']);
});

test('buildAllCustomersExportRows maps customer directory fields including phone and enrollment', () => {
  const rows = buildAllCustomersExportRows([
    {
      id: 7,
      full_name: 'Neha Singh',
      email: 'neha@example.edu',
      phone: '+91 9876543210',
      latest_enrollment_number: '21CS045',
      organization: 'NIT Surathkal',
      academic_level: 'B.Tech',
      orders_count: 2,
      total_spent_paise: 129800,
      latest_order_number: 'PM-2026-222222',
      latest_order_status: 'PAID',
      created_at: '2026-11-28 12:00:00',
    },
  ]);
  assert.equal(rows[0].length, CUSTOMER_EXPORT_HEADERS.length);
  assert.equal(rows[1][0], 7);
  assert.equal(rows[1][1], 'Neha Singh');
  assert.equal(rows[1][3], "'+91 9876543210");
  assert.equal(rows[1][4], '21CS045');
  assert.equal(rows[1][8], '₹1,298');
  assert.deepEqual(buildCustomerExportRow({ id: 7, full_name: 'Neha Singh', email: 'neha@example.edu', phone: '+91 9876543210', latest_enrollment_number: '21CS045', organization: 'NIT Surathkal', academic_level: 'B.Tech', orders_count: 2, total_spent_paise: 129800, latest_order_number: 'PM-2026-222222', latest_order_status: 'PAID', created_at: '2026-11-28 12:00:00' }), rows[1]);
});

test('findNewCustomersForExport deduplicates by customer ID and email and computes sync gap', () => {
  const customers = [
    {
      id: 1,
      full_name: 'Aarav Mehta',
      email: 'aarav@example.com',
      phone: '+919876543210',
      organization: 'GTU',
      created_at: '2026-11-30 01:00:00',
    },
    {
      id: 2,
      full_name: 'Diya Patel',
      email: 'diya@example.com',
      phone: '+919811122233',
      organization: 'NIT',
      created_at: '2026-11-30 01:05:00',
    },
  ];

  const empty = findNewCustomersForExport(customers, []);
  assert.equal(empty.hasHeaderRow, false);
  assert.equal(empty.newCustomers.length, 2);
  assert.equal(empty.skippedCount, 0);

  const partial = findNewCustomersForExport(customers, [
    [...CUSTOMER_EXPORT_HEADERS],
    ['1', 'Aarav Mehta', 'AARAV@EXAMPLE.COM', '+919876543210'],
  ]);
  assert.equal(partial.hasHeaderRow, true);
  assert.equal(partial.skippedCount, 1);
  assert.equal(partial.newCustomers.length, 1);
  assert.equal(partial.newCustomers[0].email, 'diya@example.com');

  const gap = summarizeCustomerSyncGap(customers, [
    [...CUSTOMER_EXPORT_HEADERS],
    ['1', 'Aarav Mehta', 'aarav@example.com'],
  ]);
  assert.equal(gap.totalCustomers, 2);
  assert.equal(gap.syncedCustomersCount, 1);
  assert.equal(gap.missingCustomersCount, 1);
  assert.deepEqual(gap.missingCustomerEmails, ['diya@example.com']);
});

test('resolveTargetSheetTab and resolveCustomersSheetTab resolve sheet tabs cleanly', () => {
  assert.equal(resolveTargetSheetTab(['Customers', 'Orders'], 'Customers'), 'Customers');
  assert.equal(resolveTargetSheetTab(['Summary', 'Orders'], 'MissingTab'), 'Orders');
  assert.equal(resolveTargetSheetTab(['Leads', 'Archive'], ''), 'Leads');
  assert.equal(resolveTargetSheetTab([], 'Orders'), '');
  assert.equal(resolveCustomersSheetTab(['Orders', 'customers'], 'Customers'), 'customers');
  assert.equal(resolveCustomersSheetTab(['Orders', 'Leads'], 'Customers'), null);
});

