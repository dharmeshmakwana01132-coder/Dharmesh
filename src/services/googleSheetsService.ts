import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import { auth as firebaseAuth, googleProvider } from '../firebase';
import {
  buildAllCustomersExportRows,
  buildAllOrdersExportRows,
  buildCustomerExportRow,
  buildOrderExportRow,
  CUSTOMER_EXPORT_HEADERS,
  findNewCustomersForExport,
  findNewOrdersForExport,
  ORDER_EXPORT_HEADERS,
  resolveCustomersSheetTab,
  resolveTargetSheetTab,
  summarizeCustomerSyncGap,
  summarizeSheetSyncGap,
  type AdminOrderDetailInput,
  type CustomerExportInput,
  type CustomerSheetSyncGapSummary,
  type ExportableOrderInput,
  type SheetSyncGapSummary,
} from '../shared/sheetsExport';

export const GOOGLE_SHEETS_SCOPES = ['https://www.googleapis.com/auth/spreadsheets'] as const;

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

// Strict in-memory token cache only (never persisted to localStorage or sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  sheets: string[];
}

export interface AppendOrdersResult {
  appendedCount: number;
  skippedCount: number;
  appendedOrderNumbers: string[];
  updatedRange: string;
}

export interface AppendCustomersResult {
  appendedCount: number;
  skippedCount: number;
  appendedEmails: string[];
  sheetName: string;
  updatedRange: string;
}

function escapeSheetRangeName(sheetTitle: string): string {
  const escaped = sheetTitle.replace(/'/g, "''");
  return `'${escaped}'`;
}

export function extractSpreadsheetId(input: string): string {
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) return urlMatch[1];
  return trimmed;
}

async function parseGoogleApiResponse(res: Response) {
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = data?.error?.message || `Google Sheets API request failed (${res.status}).`;
    if (res.status === 401) {
      cachedAccessToken = null;
    }
    throw new Error(msg);
  }
  return data;
}

class GoogleSheetsService {
  initAuth(
    onAuthSuccess?: (user: User, token: string) => void,
    onAuthFailure?: () => void,
  ): () => void {
    return onAuthStateChanged(firebaseAuth, (user: User | null) => {
      if (user) {
        if (cachedAccessToken) {
          onAuthSuccess?.(user, cachedAccessToken);
        } else if (!isSigningIn) {
          cachedAccessToken = null;
          onAuthFailure?.();
        }
      } else {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    });
  }

  async signIn(): Promise<{ user: User; accessToken: string }> {
    try {
      isSigningIn = true;
      const result = await signInWithPopup(firebaseAuth, googleProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error('Failed to obtain Google Sheets access token from sign-in.');
      }
      cachedAccessToken = credential.accessToken;
      return { user: result.user, accessToken: cachedAccessToken };
    } finally {
      isSigningIn = false;
    }
  }

  async signOut(): Promise<void> {
    await firebaseAuth.signOut();
    cachedAccessToken = null;
  }

  getAccessToken(): string | null {
    return cachedAccessToken;
  }

  getCurrentUser(): User | null {
    return firebaseAuth.currentUser;
  }

  private resolveToken(explicitToken?: string): string {
    const token = explicitToken || cachedAccessToken;
    if (!token) {
      throw new Error('Google Sheets access is not authorized. Please sign in with Google first.');
    }
    return token;
  }

  async getSpreadsheetMetadata(
    spreadsheetIdOrUrl: string,
    accessToken?: string,
  ): Promise<SpreadsheetMetadata> {
    const token = this.resolveToken(accessToken);
    const id = extractSpreadsheetId(spreadsheetIdOrUrl);
    if (!id) throw new Error('Please enter a valid Google Spreadsheet ID or URL.');

    const res = await fetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(id)}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties.title`,
      {
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    const data = await parseGoogleApiResponse(res);
    const sheets = (data.sheets || [])
      .map((s: any) => s?.properties?.title)
      .filter((t: unknown): t is string => typeof t === 'string' && t.length > 0);

    return {
      spreadsheetId: data.spreadsheetId || id,
      title: data.properties?.title || 'Untitled Spreadsheet',
      spreadsheetUrl:
        data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${id}/edit`,
      sheets,
    };
  }

  async createSpreadsheet(
    title: string,
    accessToken?: string,
  ): Promise<SpreadsheetMetadata> {
    const token = this.resolveToken(accessToken);
    const res = await fetch(SHEETS_API_BASE, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        properties: { title: title.trim() || 'Project Market Orders & Customers' },
        sheets: [
          { properties: { title: 'Orders' } },
          { properties: { title: 'Customers' } },
        ],
      }),
    });
    const data = await parseGoogleApiResponse(res);
    const sheets = (data.sheets || [])
      .map((s: any) => s?.properties?.title)
      .filter((t: unknown): t is string => typeof t === 'string' && t.length > 0);

    return {
      spreadsheetId: data.spreadsheetId,
      title: data.properties?.title || title,
      spreadsheetUrl: data.spreadsheetUrl,
      sheets,
    };
  }

  async readRawValues(
    spreadsheetId: string,
    sheetTitle: string,
    accessToken?: string,
  ): Promise<string[][]> {
    const token = this.resolveToken(accessToken);
    const safeTab = escapeSheetRangeName(sheetTitle);
    const res = await fetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(safeTab)}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    const data = await parseGoogleApiResponse(res);
    return Array.isArray(data.values) ? (data.values as string[][]) : [];
  }

  async readSheetTable(
    spreadsheetId: string,
    sheetTitle: string,
    accessToken?: string,
  ): Promise<{ headers: string[]; rows: string[][] }> {
    const values = await this.readRawValues(spreadsheetId, sheetTitle, accessToken);
    if (values.length === 0) {
      return { headers: [], rows: [] };
    }
    const [headerRow, ...bodyRows] = values;
    return {
      headers: headerRow.map((h) => String(h ?? '')),
      rows: bodyRows.map((r) => headerRow.map((_, idx) => String(r[idx] ?? ''))),
    };
  }

  async overwriteSheetValues(
    spreadsheetId: string,
    sheetTitle: string,
    rows: (string | number)[][],
    accessToken?: string,
  ): Promise<{ updatedRows: number }> {
    const token = this.resolveToken(accessToken);
    const safeTab = escapeSheetRangeName(sheetTitle);

    const clearRes = await fetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(safeTab)}:clear`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      },
    );
    await parseGoogleApiResponse(clearRes);

    const updateRes = await fetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${safeTab}!A1`)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          range: `${safeTab}!A1`,
          majorDimension: 'ROWS',
          values: rows,
        }),
      },
    );
    const updated = await parseGoogleApiResponse(updateRes);
    return { updatedRows: Number(updated?.updatedRows || rows.length) };
  }

  async appendOrderDetails(
    spreadsheetId: string,
    sheetTitle: string,
    orders: Array<ExportableOrderInput | AdminOrderDetailInput>,
    options: { dedupeByOrderNumber?: boolean; accessToken?: string } = {},
  ): Promise<AppendOrdersResult> {
    const token = this.resolveToken(options.accessToken);
    const dedupe = options.dedupeByOrderNumber !== false;
    const existingValues = await this.readRawValues(spreadsheetId, sheetTitle, token);

    const { hasHeaderRow, newOrders, skippedCount } = dedupe
      ? findNewOrdersForExport(orders, existingValues)
      : {
          hasHeaderRow:
            existingValues.length > 0 &&
            existingValues[0].some((cell) => String(cell || '').trim().length > 0),
          newOrders: orders,
          skippedCount: 0,
        };

    if (newOrders.length === 0) {
      if (!hasHeaderRow) {
        const safeEmptyTab = escapeSheetRangeName(sheetTitle);
        const headerRes = await fetch(
          `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${safeEmptyTab}!A1`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              range: `${safeEmptyTab}!A1`,
              majorDimension: 'ROWS',
              values: [[...ORDER_EXPORT_HEADERS]],
            }),
          },
        );
        await parseGoogleApiResponse(headerRes);
      }
      return {
        appendedCount: 0,
        skippedCount,
        appendedOrderNumbers: [],
        updatedRange: '',
      };
    }

    const rowsToAppend: (string | number)[][] = [];
    if (!hasHeaderRow) {
      rowsToAppend.push([...ORDER_EXPORT_HEADERS]);
    }
    const appendedOrderNumbers: string[] = [];
    for (const item of newOrders) {
      const row = buildOrderExportRow(item);
      rowsToAppend.push(row);
      appendedOrderNumbers.push(String(row[0] || ''));
    }

    const safeTab = escapeSheetRangeName(sheetTitle);
    const res = await fetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${safeTab}!A1`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          range: `${safeTab}!A1`,
          majorDimension: 'ROWS',
          values: rowsToAppend,
        }),
      },
    );
    const data = await parseGoogleApiResponse(res);

    return {
      appendedCount: newOrders.length,
      skippedCount,
      appendedOrderNumbers,
      updatedRange: data?.updates?.updatedRange || '',
    };
  }

  async exportSingleOrder(
    spreadsheetId: string,
    sheetTitle: string,
    orderInput: ExportableOrderInput | AdminOrderDetailInput,
    accessToken?: string,
  ): Promise<AppendOrdersResult> {
    return this.appendOrderDetails(spreadsheetId, sheetTitle, [orderInput], {
      dedupeByOrderNumber: true,
      accessToken,
    });
  }

  async appendOrderToSheet(
    orderInput: ExportableOrderInput | AdminOrderDetailInput,
    options: {
      spreadsheetId: string;
      sheetTitle?: string;
      accessToken?: string;
      dedupeByOrderNumber?: boolean;
    },
  ): Promise<AppendOrdersResult> {
    const spreadsheetId = extractSpreadsheetId(options.spreadsheetId || '');
    if (!spreadsheetId) {
      throw new Error('No designated Google Spreadsheet ID is configured.');
    }
    const token = this.resolveToken(options.accessToken);
    let sheetTitle = (options.sheetTitle || '').trim();
    if (!sheetTitle) {
      const meta = await this.getSpreadsheetMetadata(spreadsheetId, token);
      sheetTitle = resolveTargetSheetTab(meta.sheets, options.sheetTitle);
      if (!sheetTitle) {
        throw new Error('Designated Google Spreadsheet has no accessible sheet tabs.');
      }
    }
    return this.appendOrderDetails(spreadsheetId, sheetTitle, [orderInput], {
      dedupeByOrderNumber: options.dedupeByOrderNumber !== false,
      accessToken: token,
    });
  }

  async inspectOrderSyncGap(
    spreadsheetId: string,
    sheetTitle: string,
    orders: Array<ExportableOrderInput | AdminOrderDetailInput>,
    accessToken?: string,
  ): Promise<{ gap: SheetSyncGapSummary; table: { headers: string[]; rows: string[][] } }> {
    const rawValues = await this.readRawValues(spreadsheetId, sheetTitle, accessToken);
    const gap = summarizeSheetSyncGap(orders, rawValues);
    if (rawValues.length === 0) {
      return { gap, table: { headers: [], rows: [] } };
    }
    const [headerRow, ...bodyRows] = rawValues;
    return {
      gap,
      table: {
        headers: headerRow.map((h) => String(h ?? '')),
        rows: bodyRows.map((r) => headerRow.map((_, idx) => String(r[idx] ?? ''))),
      },
    };
  }

  async syncOrdersAndCustomers(
    spreadsheetId: string,
    ordersSheetTitle: string,
    customersSheetTitle: string | null,
    orders: Array<ExportableOrderInput | AdminOrderDetailInput>,
    customers: any[],
    accessToken?: string,
  ): Promise<{
    ordersResult: AppendOrdersResult;
    customersUpdatedRows: number;
  }> {
    const token = this.resolveToken(accessToken);
    const ordersResult = await this.appendOrderDetails(spreadsheetId, ordersSheetTitle, orders, {
      dedupeByOrderNumber: true,
      accessToken: token,
    });
    let customersUpdatedRows = 0;
    if (
      customersSheetTitle &&
      customersSheetTitle.trim() &&
      customersSheetTitle.trim().toLowerCase() !== ordersSheetTitle.trim().toLowerCase()
    ) {
      const custRes = await this.syncAllCustomers(
        spreadsheetId,
        customersSheetTitle,
        customers,
        token,
      );
      customersUpdatedRows = custRes.updatedRows;
    }
    return { ordersResult, customersUpdatedRows };
  }

  async ensureSheetTabExists(
    spreadsheetId: string,
    desiredTitle: string,
    accessToken?: string,
  ): Promise<{ sheetTitle: string; created: boolean }> {
    const token = this.resolveToken(accessToken);
    const meta = await this.getSpreadsheetMetadata(spreadsheetId, token);
    const existing = resolveCustomersSheetTab(meta.sheets, desiredTitle);
    if (existing) {
      return { sheetTitle: existing, created: false };
    }

    const cleanTitle = desiredTitle.trim() || 'Customers';
    const res = await fetch(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: { title: cleanTitle },
            },
          },
        ],
      }),
    });
    await parseGoogleApiResponse(res);
    return { sheetTitle: cleanTitle, created: true };
  }

  async inspectCustomerSyncGap(
    spreadsheetId: string,
    preferredSheetTitle: string,
    customers: Array<CustomerExportInput | Record<string, any>>,
    accessToken?: string,
  ): Promise<{
    tabExists: boolean;
    resolvedTabName: string;
    gap: CustomerSheetSyncGapSummary;
  }> {
    const token = this.resolveToken(accessToken);
    const meta = await this.getSpreadsheetMetadata(spreadsheetId, token);
    const existingTab = resolveCustomersSheetTab(meta.sheets, preferredSheetTitle);
    if (!existingTab) {
      return {
        tabExists: false,
        resolvedTabName: preferredSheetTitle.trim() || 'Customers',
        gap: summarizeCustomerSyncGap(customers, []),
      };
    }
    const rawValues = await this.readRawValues(spreadsheetId, existingTab, token);
    return {
      tabExists: true,
      resolvedTabName: existingTab,
      gap: summarizeCustomerSyncGap(customers, rawValues),
    };
  }

  async appendNewCustomers(
    spreadsheetId: string,
    preferredSheetTitle: string,
    customers: Array<CustomerExportInput | Record<string, any>>,
    options: { accessToken?: string } = {},
  ): Promise<AppendCustomersResult> {
    const token = this.resolveToken(options.accessToken);
    const { sheetTitle } = await this.ensureSheetTabExists(
      spreadsheetId,
      preferredSheetTitle || 'Customers',
      token,
    );

    const existingValues = await this.readRawValues(spreadsheetId, sheetTitle, token);
    const { hasHeaderRow, newCustomers, skippedCount } = findNewCustomersForExport(
      customers,
      existingValues,
    );

    const safeTab = escapeSheetRangeName(sheetTitle);

    if (newCustomers.length === 0) {
      if (!hasHeaderRow) {
        const headerRes = await fetch(
          `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${safeTab}!A1`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              range: `${safeTab}!A1`,
              majorDimension: 'ROWS',
              values: [[...CUSTOMER_EXPORT_HEADERS]],
            }),
          },
        );
        await parseGoogleApiResponse(headerRes);
      }
      return {
        appendedCount: 0,
        skippedCount,
        appendedEmails: [],
        sheetName: sheetTitle,
        updatedRange: '',
      };
    }

    const rowsToAppend: (string | number)[][] = [];
    if (!hasHeaderRow) {
      rowsToAppend.push([...CUSTOMER_EXPORT_HEADERS]);
    }
    const appendedEmails: string[] = [];
    for (const cust of newCustomers) {
      rowsToAppend.push(buildCustomerExportRow(cust));
      appendedEmails.push(String(cust.email || ''));
    }

    const res = await fetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${safeTab}!A1`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          range: `${safeTab}!A1`,
          majorDimension: 'ROWS',
          values: rowsToAppend,
        }),
      },
    );
    const data = await parseGoogleApiResponse(res);

    return {
      appendedCount: newCustomers.length,
      skippedCount,
      appendedEmails,
      sheetName: sheetTitle,
      updatedRange: data?.updates?.updatedRange || '',
    };
  }

  async syncAllOrders(
    spreadsheetId: string,
    sheetTitle: string,
    orders: Array<ExportableOrderInput | AdminOrderDetailInput>,
    accessToken?: string,
  ): Promise<{ updatedRows: number }> {
    const rows = buildAllOrdersExportRows(orders);
    return this.overwriteSheetValues(spreadsheetId, sheetTitle, rows, accessToken);
  }

  async syncAllCustomers(
    spreadsheetId: string,
    sheetTitle: string,
    customers: any[],
    accessToken?: string,
  ): Promise<{ updatedRows: number }> {
    const rows = buildAllCustomersExportRows(customers);
    return this.overwriteSheetValues(spreadsheetId, sheetTitle, rows, accessToken);
  }
}

export const googleSheetsService = new GoogleSheetsService();

export const appendOrderToSheet = googleSheetsService.appendOrderToSheet.bind(googleSheetsService);

