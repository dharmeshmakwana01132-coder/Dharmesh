import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ExternalLink,
  FileSpreadsheet,
  FolderPlus,
  RefreshCw,
  TableProperties,
  UploadCloud,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  extractSpreadsheetId,
  googleSheetsService,
  type SpreadsheetMetadata,
} from '../services/googleSheetsService';
import type { CustomerSheetSyncGapSummary, SheetSyncGapSummary } from '../shared/sheetsExport';
import { sanitizeExternalHttpsUrl } from '../shared/urlSafety';

interface GoogleSheetsSyncPanelProps {
  customers: any[];
  orders: any[];
  autoSyncAuthorized?: boolean;
  autoSyncBusy?: boolean;
  lastAutoSyncMsg?: string;
  onAuthorizeAutoSync?: (authorized: boolean) => void;
  onSheetsConfigUpdated?: (cfg: any) => void;
}

type ExportDatasetMode =
  | 'orders_and_customers'
  | 'new_orders'
  | 'new_customers'
  | 'all_orders'
  | 'customers';

type ConfirmAction =
  | {
      type: 'create';
      title: string;
    }
  | {
      type: 'enable_auto_sync';
      spreadsheetId: string;
      spreadsheetTitle: string;
      ordersSheetName: string;
      customersSheetName: string;
      missingCount: number;
    }
  | {
      type: 'export';
      dataset: ExportDatasetMode;
      spreadsheetId: string;
      spreadsheetTitle: string;
      sheetName: string;
      customersSheetName: string | null;
      rowCount: number;
    };

export function GoogleSheetsSyncPanel({
  customers,
  orders,
  autoSyncAuthorized = false,
  autoSyncBusy = false,
  lastAutoSyncMsg = '',
  onAuthorizeAutoSync,
  onSheetsConfigUpdated,
}: GoogleSheetsSyncPanelProps) {
  const [googleUser, setGoogleUser] = useState<User | null>(() =>
    googleSheetsService.getAccessToken() ? googleSheetsService.getCurrentUser() : null,
  );
  const [needsGoogleAuth, setNeedsGoogleAuth] = useState(
    () => !googleSheetsService.getAccessToken(),
  );
  const [signingIn, setSigningIn] = useState(false);

  const [spreadsheetInput, setSpreadsheetInput] = useState('');
  const [metadata, setMetadata] = useState<SpreadsheetMetadata | null>(null);
  const [selectedSheetName, setSelectedSheetName] = useState('');
  const [customersSheetName, setCustomersSheetName] = useState('Customers');
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(true);
  const [newSheetTitle, setNewSheetTitle] = useState('Project Market Orders & Customers');
  const [exportDataset, setExportDataset] = useState<ExportDatasetMode>('orders_and_customers');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [lastCustomersSyncedAt, setLastCustomersSyncedAt] = useState<string | null>(null);

  const [sheetTable, setSheetTable] = useState<{ headers: string[]; rows: string[][] } | null>(
    null,
  );
  const [syncGap, setSyncGap] = useState<SheetSyncGapSummary | null>(null);
  const [customerSyncGap, setCustomerSyncGap] = useState<CustomerSheetSyncGapSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [statusSuccess, setStatusSuccess] = useState('');
  const [confirmModal, setConfirmModal] = useState<ConfirmAction | null>(null);

  const findCustomersTab = (sheets: string[], preferred = customersSheetName): string | null => {
    const cleanPref = preferred.trim().toLowerCase();
    if (cleanPref) {
      const match = sheets.find((t) => t.toLowerCase() === cleanPref);
      if (match) return match;
    }
    return sheets.find((t) => t.toLowerCase() === 'customers') || null;
  };

  const findOrdersTab = (sheets: string[], fallback: string): string => {
    return sheets.find((t) => t.toLowerCase() === 'orders') || fallback || sheets[0] || '';
  };

  const inspectSheetState = async (
    spreadsheetId: string,
    tabName: string,
    token: string,
    custTabName = customersSheetName,
  ) => {
    if (!spreadsheetId || !tabName) return;
    try {
      const [{ gap, table }, custInspect] = await Promise.all([
        googleSheetsService.inspectOrderSyncGap(spreadsheetId, tabName, orders, token),
        googleSheetsService
          .inspectCustomerSyncGap(spreadsheetId, custTabName || 'Customers', customers, token)
          .catch(() => null),
      ]);
      setSheetTable(table);
      setSyncGap(gap);
      if (custInspect) {
        setCustomerSyncGap(custInspect.gap);
      }
    } catch {
      // Non-fatal during background inspection
    }
  };

  useEffect(() => {
    const unsubscribe = googleSheetsService.initAuth(
      (user) => {
        setGoogleUser(user);
        setNeedsGoogleAuth(false);
      },
      () => {
        setGoogleUser(null);
        setNeedsGoogleAuth(true);
      },
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    apiRequest<{
      config: {
        google_spreadsheet_id: string;
        google_spreadsheet_title: string;
        google_sheet_name: string;
        google_customers_sheet_name: string;
        auto_sync_customers: number;
        last_synced_at: string | null;
        last_customers_synced_at: string | null;
      };
    }>('/api/admin/google-sheets-config')
      .then((res) => {
        const cfg = res.config;
        if (!cfg) return;
        const custTab = cfg.google_customers_sheet_name || 'Customers';
        setCustomersSheetName(custTab);
        setAutoSyncEnabled(Number(cfg.auto_sync_customers ?? 1) === 1);
        setLastCustomersSyncedAt(cfg.last_customers_synced_at || null);
        onSheetsConfigUpdated?.(cfg);

        if (cfg.google_spreadsheet_id) {
          setSpreadsheetInput(cfg.google_spreadsheet_id);
          const initialSheets = cfg.google_sheet_name ? [cfg.google_sheet_name] : [];
          setMetadata({
            spreadsheetId: cfg.google_spreadsheet_id,
            title: cfg.google_spreadsheet_title || 'Linked Google Sheet',
            spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${cfg.google_spreadsheet_id}/edit`,
            sheets: initialSheets,
          });
          const initialTab = cfg.google_sheet_name || '';
          setSelectedSheetName(initialTab);
          setLastSyncedAt(cfg.last_synced_at);

          const token = googleSheetsService.getAccessToken();
          if (token && initialTab) {
            void googleSheetsService
              .getSpreadsheetMetadata(cfg.google_spreadsheet_id, token)
              .then((meta) => {
                setMetadata(meta);
                const resolvedTab = meta.sheets.includes(initialTab)
                  ? initialTab
                  : findOrdersTab(meta.sheets, initialTab);
                setSelectedSheetName(resolvedTab);
                return inspectSheetState(meta.spreadsheetId, resolvedTab, token, custTab);
              })
              .catch(() => {});
          }
        }
      })
      .catch(() => {
        // non-fatal on initial load
      });
  }, []);

  const persistConfig = async (
    meta: SpreadsheetMetadata,
    ordersSheetName: string,
    markSynced = false,
    options?: {
      customersTab?: string;
      autoSync?: boolean;
      markCustomersSynced?: boolean;
    },
  ) => {
    const res = await apiRequest<{ config: any }>('/api/admin/google-sheets-config', {
      method: 'PUT',
      body: {
        spreadsheetId: meta.spreadsheetId,
        spreadsheetTitle: meta.title,
        sheetName: ordersSheetName,
        customersSheetName: options?.customersTab ?? (customersSheetName || 'Customers'),
        autoSyncCustomers: options?.autoSync ?? autoSyncEnabled,
        markSynced,
        markCustomersSynced: options?.markCustomersSynced ?? false,
      },
    });
    if (res.config) {
      onSheetsConfigUpdated?.(res.config);
      if (res.config.last_synced_at) {
        setLastSyncedAt(res.config.last_synced_at);
      }
      if (res.config.last_customers_synced_at) {
        setLastCustomersSyncedAt(res.config.last_customers_synced_at);
      }
      if (typeof res.config.auto_sync_customers !== 'undefined') {
        setAutoSyncEnabled(Number(res.config.auto_sync_customers) === 1);
      }
    }
  };

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setStatusError('');
    setStatusSuccess('');
    try {
      const res = await googleSheetsService.signIn();
      setGoogleUser(res.user);
      setNeedsGoogleAuth(false);
      setStatusSuccess('Connected to Google Sheets.');

      if (spreadsheetInput.trim()) {
        try {
          const meta = await googleSheetsService.getSpreadsheetMetadata(
            spreadsheetInput.trim(),
            res.accessToken,
          );
          setMetadata(meta);
          const tab =
            selectedSheetName && meta.sheets.includes(selectedSheetName)
              ? selectedSheetName
              : findOrdersTab(meta.sheets, selectedSheetName);
          setSelectedSheetName(tab);
          await inspectSheetState(meta.spreadsheetId, tab, res.accessToken);
        } catch {
          // Allow admin to pick or create a new sheet if old ID is inaccessible
        }
      }
    } catch (err: any) {
      setStatusError(err.message || 'Google sign-in was cancelled or failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    await googleSheetsService.signOut();
    setGoogleUser(null);
    setNeedsGoogleAuth(true);
    setSyncGap(null);
    setCustomerSyncGap(null);
    onAuthorizeAutoSync?.(false);
    setStatusSuccess('Disconnected Google Sheets session.');
  };

  const requireToken = (): string | null => {
    const token = googleSheetsService.getAccessToken();
    if (!token) {
      setNeedsGoogleAuth(true);
      setStatusError('Please sign in with Google to authorize access to your spreadsheet.');
      return null;
    }
    return token;
  };

  const handleLoadSheetMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = requireToken();
    if (!token) return;
    const id = extractSpreadsheetId(spreadsheetInput);
    if (!id) {
      setStatusError('Paste a Google Spreadsheet ID or URL first.');
      return;
    }

    setBusy(true);
    setStatusError('');
    setStatusSuccess('');
    try {
      const meta = await googleSheetsService.getSpreadsheetMetadata(id, token);
      setMetadata(meta);
      setSpreadsheetInput(meta.spreadsheetId);
      const preferredTab = findOrdersTab(meta.sheets, '');
      setSelectedSheetName(preferredTab);
      await persistConfig(meta, preferredTab, false);
      await inspectSheetState(meta.spreadsheetId, preferredTab, token);
      setStatusSuccess(`Loaded spreadsheet "${meta.title}" (${meta.sheets.length} tab(s)).`);
    } catch (err: any) {
      setStatusError(err.message || 'Unable to load spreadsheet metadata.');
    } finally {
      setBusy(false);
    }
  };

  const handleReceiveRows = async () => {
    const token = requireToken();
    if (!token || !metadata?.spreadsheetId || !selectedSheetName) {
      if (!selectedSheetName) setStatusError('Select a spreadsheet tab first.');
      return;
    }

    setBusy(true);
    setStatusError('');
    setStatusSuccess('');
    try {
      const data = await googleSheetsService.readSheetTable(
        metadata.spreadsheetId,
        selectedSheetName,
        token,
      );
      setSheetTable(data);
      const isCustomersTab = selectedSheetName.toLowerCase() === 'customers';
      if (!isCustomersTab) {
        const { gap } = await googleSheetsService.inspectOrderSyncGap(
          metadata.spreadsheetId,
          selectedSheetName,
          orders,
          token,
        );
        setSyncGap(gap);
      }
      setStatusSuccess(
        `Received ${data.rows.length} row(s) from "${metadata.title}" → "${selectedSheetName}".`,
      );
    } catch (err: any) {
      setStatusError(err.message || 'Failed to read rows from Google Sheet.');
    } finally {
      setBusy(false);
    }
  };

  const openExportConfirm = (modeOverride?: ExportDatasetMode) => {
    if (!requireToken() || !metadata?.spreadsheetId) return;
    const dataset = modeOverride || exportDataset;
    const targetTab =
      dataset === 'customers' || dataset === 'new_customers'
        ? findCustomersTab(metadata.sheets) || customersSheetName || 'Customers'
        : findOrdersTab(metadata.sheets, selectedSheetName);
    const customersTab = findCustomersTab(metadata.sheets) || customersSheetName || 'Customers';
    const rowCount =
      dataset === 'customers' || dataset === 'new_customers' ? customers.length : orders.length;

    setConfirmModal({
      type: 'export',
      dataset,
      spreadsheetId: metadata.spreadsheetId,
      spreadsheetTitle: metadata.title,
      sheetName: targetTab,
      customersSheetName: customersTab,
      rowCount,
    });
  };

  const openEnableAutoSyncConfirm = () => {
    if (!requireToken() || !metadata?.spreadsheetId) return;
    const ordersTab = findOrdersTab(metadata.sheets, selectedSheetName);
    const custTab = findCustomersTab(metadata.sheets) || customersSheetName.trim() || 'Customers';
    setConfirmModal({
      type: 'enable_auto_sync',
      spreadsheetId: metadata.spreadsheetId,
      spreadsheetTitle: metadata.title,
      ordersSheetName: ordersTab,
      customersSheetName: custTab,
      missingCount: customerSyncGap?.missingCustomersCount ?? customers.length,
    });
  };

  const handlePauseAutoSync = async () => {
    if (!metadata?.spreadsheetId) return;
    setBusy(true);
    setStatusError('');
    setStatusSuccess('');
    try {
      const ordersTab = findOrdersTab(metadata.sheets, selectedSheetName);
      await persistConfig(metadata, ordersTab, false, {
        customersTab: customersSheetName || 'Customers',
        autoSync: false,
      });
      setAutoSyncEnabled(false);
      onAuthorizeAutoSync?.(false);
      setStatusSuccess('Paused automatic new-user Google Sheets syncing.');
    } catch (err: any) {
      setStatusError(err.message || 'Unable to update auto-sync setting.');
    } finally {
      setBusy(false);
    }
  };

  const executeConfirmedAction = async () => {
    if (!confirmModal) return;
    const token = requireToken();
    if (!token) {
      setConfirmModal(null);
      return;
    }

    setBusy(true);
    setStatusError('');
    setStatusSuccess('');

    try {
      if (confirmModal.type === 'create') {
        const meta = await googleSheetsService.createSpreadsheet(confirmModal.title, token);
        setMetadata(meta);
        setSpreadsheetInput(meta.spreadsheetId);
        const ordersTab = meta.sheets.includes('Orders') ? 'Orders' : meta.sheets[0] || 'Orders';
        const customersTab = findCustomersTab(meta.sheets) || 'Customers';
        setCustomersSheetName(customersTab);
        setSelectedSheetName(ordersTab);

        const { ordersResult } = await googleSheetsService.syncOrdersAndCustomers(
          meta.spreadsheetId,
          ordersTab,
          customersTab,
          orders,
          customers,
          token,
        );
        await persistConfig(meta, ordersTab, true, {
          customersTab,
          autoSync: true,
          markCustomersSynced: true,
        });
        setAutoSyncEnabled(true);
        onAuthorizeAutoSync?.(true);
        await inspectSheetState(meta.spreadsheetId, ordersTab, token, customersTab);
        setStatusSuccess(
          `Created "${meta.title}", exported ${ordersResult.appendedCount} order(s) and ${customers.length} customer record(s), and activated automatic new-user syncing to "${customersTab}".`,
        );
      } else if (confirmModal.type === 'enable_auto_sync') {
        const custRes = await googleSheetsService.appendNewCustomers(
          confirmModal.spreadsheetId,
          confirmModal.customersSheetName,
          customers,
          { accessToken: token },
        );
        setCustomersSheetName(custRes.sheetName);
        if (metadata) {
          const freshMeta = await googleSheetsService
            .getSpreadsheetMetadata(confirmModal.spreadsheetId, token)
            .catch(() => metadata);
          setMetadata(freshMeta);
          await persistConfig(freshMeta, confirmModal.ordersSheetName, false, {
            customersTab: custRes.sheetName,
            autoSync: true,
            markCustomersSynced: custRes.appendedCount > 0,
          });
        }
        setAutoSyncEnabled(true);
        onAuthorizeAutoSync?.(true);
        await inspectSheetState(
          confirmModal.spreadsheetId,
          confirmModal.ordersSheetName,
          token,
          custRes.sheetName,
        );
        setStatusSuccess(
          custRes.appendedCount > 0
            ? `Auto-sync enabled for "${custRes.sheetName}". Appended ${custRes.appendedCount} new customer(s); future new users will sync automatically.`
            : `Auto-sync enabled for "${custRes.sheetName}". All ${custRes.skippedCount} existing user(s) are already synced; future new users will append automatically.`,
        );
      } else if (confirmModal.dataset === 'orders_and_customers') {
        const { ordersResult, customersUpdatedRows } =
          await googleSheetsService.syncOrdersAndCustomers(
            confirmModal.spreadsheetId,
            confirmModal.sheetName,
            confirmModal.customersSheetName,
            orders,
            customers,
            token,
          );
        if (metadata) {
          await persistConfig(metadata, confirmModal.sheetName, true, {
            customersTab: confirmModal.customersSheetName || customersSheetName || 'Customers',
            autoSync: autoSyncEnabled,
            markCustomersSynced: Boolean(confirmModal.customersSheetName),
          });
        }
        if (autoSyncEnabled) {
          onAuthorizeAutoSync?.(true);
        }
        await inspectSheetState(confirmModal.spreadsheetId, confirmModal.sheetName, token);
        const customersSummary = confirmModal.customersSheetName
          ? ` and updated "${confirmModal.customersSheetName}" tab (${Math.max(0, customersUpdatedRows - 1)} customer record(s))`
          : '';
        setStatusSuccess(
          ordersResult.appendedCount === 0
            ? `All ${ordersResult.skippedCount} order(s) were already in "${confirmModal.sheetName}"${customersSummary}.`
            : `Appended ${ordersResult.appendedCount} new order(s) with customer info & requirements to "${confirmModal.sheetName}"${customersSummary}.`,
        );
      } else if (confirmModal.dataset === 'new_orders') {
        const appendRes = await googleSheetsService.appendOrderDetails(
          confirmModal.spreadsheetId,
          confirmModal.sheetName,
          orders,
          { dedupeByOrderNumber: true, accessToken: token },
        );
        if (metadata) {
          await persistConfig(metadata, confirmModal.sheetName, true);
        }
        await inspectSheetState(confirmModal.spreadsheetId, confirmModal.sheetName, token);
        if (appendRes.appendedCount === 0) {
          setStatusSuccess(
            `All ${appendRes.skippedCount} order(s) are already present in "${confirmModal.sheetName}". No duplicate rows were added.`,
          );
        } else {
          setStatusSuccess(
            `Appended ${appendRes.appendedCount} new order(s) with full customer requirement data (${appendRes.skippedCount} already synced) to "${confirmModal.sheetName}".`,
          );
        }
      } else if (confirmModal.dataset === 'new_customers') {
        const custAppend = await googleSheetsService.appendNewCustomers(
          confirmModal.spreadsheetId,
          confirmModal.sheetName || customersSheetName || 'Customers',
          customers,
          { accessToken: token },
        );
        if (metadata) {
          const ordersTabToPreserve = findOrdersTab(metadata.sheets, selectedSheetName);
          await persistConfig(metadata, ordersTabToPreserve, false, {
            customersTab: custAppend.sheetName,
            autoSync: autoSyncEnabled,
            markCustomersSynced: custAppend.appendedCount > 0,
          });
        }
        await inspectSheetState(
          confirmModal.spreadsheetId,
          findOrdersTab(metadata?.sheets || [], selectedSheetName),
          token,
          custAppend.sheetName,
        );
        setStatusSuccess(
          custAppend.appendedCount === 0
            ? `All ${custAppend.skippedCount} customer(s) are already in "${custAppend.sheetName}". No duplicates added.`
            : `Appended ${custAppend.appendedCount} newly registered customer(s) to "${custAppend.sheetName}".`,
        );
      } else if (confirmModal.dataset === 'all_orders') {
        await googleSheetsService.syncAllOrders(
          confirmModal.spreadsheetId,
          confirmModal.sheetName,
          orders,
          token,
        );
        if (metadata) {
          await persistConfig(metadata, confirmModal.sheetName, true);
        }
        await inspectSheetState(confirmModal.spreadsheetId, confirmModal.sheetName, token);
        setStatusSuccess(
          `Synced all ${orders.length} order(s) with full customer requirement form data to "${confirmModal.spreadsheetTitle}" → "${confirmModal.sheetName}".`,
        );
      } else {
        await googleSheetsService.ensureSheetTabExists(
          confirmModal.spreadsheetId,
          confirmModal.sheetName || customersSheetName || 'Customers',
          token,
        );
        await googleSheetsService.syncAllCustomers(
          confirmModal.spreadsheetId,
          confirmModal.sheetName || customersSheetName || 'Customers',
          customers,
          token,
        );
        if (metadata) {
          const ordersTabToPreserve = findOrdersTab(metadata.sheets, selectedSheetName);
          await persistConfig(metadata, ordersTabToPreserve, false, {
            customersTab: confirmModal.sheetName || customersSheetName || 'Customers',
            markCustomersSynced: true,
          });
        }
        const readBack = await googleSheetsService.readSheetTable(
          confirmModal.spreadsheetId,
          confirmModal.sheetName,
          token,
        );
        setSheetTable(readBack);
        setStatusSuccess(
          `Synced ${customers.length} customer record(s) to "${confirmModal.spreadsheetTitle}" → "${confirmModal.sheetName}".`,
        );
      }
    } catch (err: any) {
      setStatusError(err.message || 'Google Sheets sync failed.');
    } finally {
      setBusy(false);
      setConfirmModal(null);
    }
  };

  const hasUnsyncedOrders = Boolean(syncGap && syncGap.missingOrdersCount > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">
            Google Sheets Orders &amp; Customer Datasheet
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Connect your Google account to sync customer profiles, enrollment numbers, and full order requirement details into your spreadsheet.
          </p>
        </div>

        {!needsGoogleAuth && googleUser ? (
          <div className="flex items-center gap-3 rounded-lg border border-slate-800 bg-[#0B1022] px-3.5 py-2 text-xs">
            <span className="text-slate-300 truncate max-w-[200px]">
              Google: <strong className="text-white">Connected</strong>
            </span>
            <button
              type="button"
              onClick={handleDisconnectGoogle}
              className="text-slate-400 hover:text-white underline"
            >
              Disconnect
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={signingIn}
            onClick={handleGoogleSignIn}
            className="gsi-material-button"
          >
            <div className="gsi-material-button-state" />
            <div className="gsi-material-button-content-wrapper">
              <div className="gsi-material-button-icon">
                <svg
                  version="1.1"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 48 48"
                  style={{ display: 'block' }}
                >
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                  <path fill="none" d="M0 0h48v48H0z" />
                </svg>
              </div>
              <span className="gsi-material-button-contents">
                {signingIn ? 'Connecting Google...' : 'Sign in with Google'}
              </span>
              <span style={{ display: 'none' }}>Sign in with Google</span>
            </div>
          </button>
        )}
      </div>

      {statusError && (
        <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">
          {statusError}
        </div>
      )}
      {statusSuccess && (
        <div role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-xs text-emerald-200">
          {statusSuccess}
        </div>
      )}

      {/* Pending Customer / Order Sync Callout */}
      {metadata?.spreadsheetId && !needsGoogleAuth && hasUnsyncedOrders && syncGap && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="font-semibold text-amber-200">
              {syncGap.missingOrdersCount} New Order(s) &amp; Customer Requirement(s) Ready to Sync
            </div>
            <p className="mt-1 text-amber-100/80">
              Orders placed from customer browsers are saved in your database and waiting to be pushed to &ldquo;{metadata.title}&rdquo;.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => openExportConfirm('orders_and_customers')}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-300 whitespace-nowrap"
          >
            <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sync Orders &amp; Customers Now</span>
          </button>
        </div>
      )}

      {metadata?.spreadsheetId && needsGoogleAuth && (orders.length > 0 || customers.length > 0) && (
        <div className="rounded-xl border border-indigo-500/30 bg-[#0B1022] p-4 text-xs text-slate-300">
          <strong className="text-white">
            {orders.length} order(s) and {customers.length} customer record(s)
          </strong>{' '}
          are stored in your Project Market database. Click <strong className="text-white">Sign in with Google</strong> above to authorize this browser session and sync them to &ldquo;{metadata.title}&rdquo;.
        </div>
      )}

      {/* Spreadsheet Connection & Creation Controls */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="min-w-0 rounded-xl border border-slate-800 bg-[#0B1022] p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2 text-indigo-300">
            <FolderPlus className="h-4 w-4" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-white">
              Create New Datasheet
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            Creates a Google Spreadsheet with <span className="font-mono text-slate-300">Orders</span> (including requirement form fields) and{' '}
            <span className="font-mono text-slate-300">Customers</span> tabs.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor="new-gsheet-title" className="sr-only">
              New Spreadsheet Title
            </label>
            <input
              id="new-gsheet-title"
              type="text"
              value={newSheetTitle}
              onChange={(e) => setNewSheetTitle(e.target.value)}
              placeholder="Project Market Orders & Customers"
              className="flex-1 rounded-lg border border-slate-700 bg-[#060914] px-3 py-2 text-xs text-white focus:border-indigo-400 focus:outline-none"
            />
            <button
              type="button"
              disabled={busy || needsGoogleAuth}
              onClick={() => {
                if (!requireToken()) return;
                setConfirmModal({
                  type: 'create',
                  title: newSheetTitle.trim() || 'Project Market Orders & Customers',
                });
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-40 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Create &amp; Populate</span>
            </button>
          </div>
        </div>

        <form
          onSubmit={handleLoadSheetMetadata}
          className="min-w-0 rounded-xl border border-slate-800 bg-[#0B1022] p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-indigo-300">
            <TableProperties className="h-4 w-4" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-white">
              Connect Existing Google Spreadsheet
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            Paste a Google Sheets URL or Spreadsheet ID to load its tabs, push customer/order records, or receive rows.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor="existing-gsheet-id" className="sr-only">
              Google Spreadsheet ID or URL
            </label>
            <input
              id="existing-gsheet-id"
              type="text"
              value={spreadsheetInput}
              onChange={(e) => setSpreadsheetInput(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/... or Spreadsheet ID"
              className="flex-1 rounded-lg border border-slate-700 bg-[#060914] px-3 py-2 font-mono text-xs text-white focus:border-indigo-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || needsGoogleAuth}
              className="rounded-lg border border-slate-700 bg-[#060914] px-4 py-2 text-xs font-semibold text-white hover:border-indigo-400 disabled:opacity-40 whitespace-nowrap"
            >
              Load Tabs
            </button>
          </div>
        </form>
      </div>

      {/* Automatic New-User Registration Sync Card */}
      {metadata?.spreadsheetId && (
        <div
          className={`rounded-xl border p-5 space-y-4 ${
            autoSyncEnabled && autoSyncAuthorized && !needsGoogleAuth
              ? 'border-emerald-500/40 bg-emerald-500/5'
              : 'border-indigo-500/30 bg-[#0B1022]'
          }`}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-semibold text-white">
                  Auto-Sync New Registered Users
                </h2>
                <span
                  className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                    autoSyncEnabled && autoSyncAuthorized && !needsGoogleAuth
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : autoSyncEnabled
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                        : 'border-slate-700 bg-[#060914] text-slate-400'
                  }`}
                >
                  {autoSyncBusy
                    ? 'Syncing New User...'
                    : autoSyncEnabled && autoSyncAuthorized && !needsGoogleAuth
                      ? 'Auto-Sync Active'
                      : autoSyncEnabled && !needsGoogleAuth
                        ? 'Ready — Confirm to Activate'
                        : autoSyncEnabled
                          ? 'Google Sign-In Needed'
                          : 'Paused'}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Automatically appends every newly registered customer (Name, Email, Phone, Organization, Registration Date) to the{' '}
                <span className="font-mono text-slate-200">{customersSheetName || 'Customers'}</span> tab without duplicates.
              </p>
              {lastCustomersSyncedAt && (
                <p className="mt-1 text-[11px] text-slate-400">
                  Last customer auto-sync: {new Date(lastCustomersSyncedAt).toLocaleString('en-IN')}
                </p>
              )}
              {lastAutoSyncMsg && (
                <p className="mt-1 text-[11px] text-emerald-300">{lastAutoSyncMsg}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {autoSyncEnabled && autoSyncAuthorized && !needsGoogleAuth ? (
                <button
                  type="button"
                  disabled={busy || autoSyncBusy}
                  onClick={handlePauseAutoSync}
                  className="rounded-lg border border-slate-700 bg-[#060914] px-3.5 py-2 text-xs font-semibold text-slate-200 hover:border-rose-400 hover:text-white disabled:opacity-40"
                >
                  Pause Auto-Sync
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy || autoSyncBusy || needsGoogleAuth}
                  onClick={openEnableAutoSyncConfirm}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40 whitespace-nowrap"
                >
                  <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {autoSyncEnabled ? 'Activate Auto-Sync Now' : 'Enable Auto-Sync New Users'}
                  </span>
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end border-t border-slate-800/80 pt-3">
            <div className="sm:w-64">
              <label htmlFor="customers-tab-input" className="block text-xs font-medium text-slate-300">
                Customers Sheet Tab Name
              </label>
              <input
                id="customers-tab-input"
                type="text"
                value={customersSheetName}
                onChange={(e) => setCustomersSheetName(e.target.value)}
                placeholder="Customers"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-[#060914] px-3 py-1.5 font-mono text-xs text-white focus:border-indigo-400 focus:outline-none"
              />
            </div>
            {customerSyncGap && customerSyncGap.missingCustomersCount > 0 && !needsGoogleAuth && (
              <div className="text-xs text-amber-200">
                <strong className="font-mono">{customerSyncGap.missingCustomersCount}</strong> new customer account(s) not yet in &ldquo;{customersSheetName || 'Customers'}&rdquo; tab.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Active Sheet Export, Append & Read Controls */}
      {metadata?.spreadsheetId && (
        <div className="rounded-xl border border-indigo-500/30 bg-[#0B1022] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
            <div className="min-w-0">
              <div className="text-xs text-indigo-300 font-mono break-all">{metadata.spreadsheetId}</div>
              <h2 className="font-display text-lg font-bold text-white break-words">{metadata.title}</h2>
              {lastSyncedAt && (
                <p className="text-[11px] text-slate-400">
                  Last synced: {new Date(lastSyncedAt).toLocaleString('en-IN')}
                </p>
              )}
            </div>
            {sanitizeExternalHttpsUrl(metadata.spreadsheetUrl, ['google.com']) && (
              <a
                href={sanitizeExternalHttpsUrl(metadata.spreadsheetUrl, ['google.com'])}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:border-indigo-400"
              >
                <span>Open in Google Sheets</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-12 items-end">
            <div className="min-w-0 lg:col-span-3">
              <label htmlFor="gsheet-tab-select" className="block text-xs font-medium text-slate-300">
                Target Sheet Tab
              </label>
              <select
                id="gsheet-tab-select"
                value={selectedSheetName}
                onChange={(e) => setSelectedSheetName(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060914] px-3 py-2 text-xs text-white"
              >
                {metadata.sheets.map((tab) => (
                  <option key={tab} value={tab}>
                    {tab}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0 lg:col-span-4">
              <label htmlFor="gsheet-dataset-select" className="block text-xs font-medium text-slate-300">
                Export Mode
              </label>
              <select
                id="gsheet-dataset-select"
                value={exportDataset}
                onChange={(e) => setExportDataset(e.target.value as ExportDatasetMode)}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060914] px-3 py-2 text-xs text-white"
              >
                <option value="orders_and_customers">
                  Sync Orders ({orders.length}) + Customers ({customers.length})
                </option>
                <option value="new_customers">
                  Append New Users Only ({customers.length})
                </option>
                <option value="new_orders">
                  Append New Orders Only ({orders.length})
                </option>
                <option value="all_orders">
                  Full Replace Orders Tab ({orders.length})
                </option>
                <option value="customers">
                  Full Replace Customers Tab ({customers.length})
                </option>
              </select>
            </div>

            <button
              type="button"
              disabled={busy || needsGoogleAuth || !selectedSheetName}
              onClick={() => openExportConfirm()}
              className="lg:col-span-3 inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-indigo-500 to-violet-500 px-4 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-40 whitespace-nowrap"
            >
              <UploadCloud className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {exportDataset === 'orders_and_customers'
                  ? 'Sync Orders & Customers'
                  : exportDataset === 'new_customers'
                    ? 'Append New Users'
                    : exportDataset === 'new_orders'
                      ? 'Export New Orders'
                      : 'Export to Sheet'}
              </span>
            </button>

            <button
              type="button"
              disabled={busy || needsGoogleAuth || !selectedSheetName}
              onClick={handleReceiveRows}
              className="lg:col-span-2 inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-[#060914] px-3 py-2 text-xs font-semibold text-slate-200 hover:border-indigo-400 disabled:opacity-40 whitespace-nowrap"
            >
              <RefreshCw className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Receive Rows</span>
            </button>
          </div>
        </div>
      )}

      {/* Received Google Sheet Rows Preview */}
      {sheetTable && (
        <div className="rounded-xl border border-slate-800 bg-[#0B1022] overflow-hidden">
          <div className="border-b border-slate-800 px-5 py-3.5 flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-white">
              Received Sheet Data ({sheetTable.rows.length} rows)
            </h3>
            <span className="font-mono text-xs text-slate-400">{selectedSheetName}</span>
          </div>
          {sheetTable.headers.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">
              This sheet tab is currently empty. Click &ldquo;Sync Orders &amp; Customers&rdquo; to populate customer and order records.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 bg-[#0F1631] text-slate-400">
                  <tr>
                    {sheetTable.headers.map((h, i) => (
                      <th key={`${h}-${i}`} className="px-3.5 py-2.5 whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {sheetTable.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-slate-900/40">
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className="px-3.5 py-2.5 text-slate-200 max-w-[260px] truncate">
                          {cell || '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Explicit Confirmation Modal Before Any Mutating Google Sheets Write */}
      {confirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="gsheet-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4"
        >
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-xl border border-slate-700 bg-[#0B1022] p-4 sm:p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
              <div className="min-w-0">
                <h2 id="gsheet-confirm-title" className="font-display text-lg font-bold text-white">
                  {confirmModal.type === 'create'
                    ? 'Confirm New Google Spreadsheet'
                    : confirmModal.type === 'enable_auto_sync'
                      ? 'Confirm Automatic New-User Sync'
                      : confirmModal.dataset === 'orders_and_customers'
                        ? 'Confirm Sync Orders & Customers'
                        : confirmModal.dataset === 'new_customers'
                          ? 'Confirm Append New Users'
                          : confirmModal.dataset === 'new_orders'
                            ? 'Confirm Append New Orders'
                            : 'Confirm Google Sheet Update'}
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300 break-words">
                  {confirmModal.type === 'create'
                    ? `Create a new Google Spreadsheet named "${confirmModal.title}" in your Google account, export ${orders.length} order(s) and ${customers.length} customer record(s), and automatically sync future newly registered users into the "Customers" tab?`
                    : confirmModal.type === 'enable_auto_sync'
                      ? `Authorize Project Market to automatically append newly registered customer accounts (${confirmModal.missingCount} pending right now, plus future registrations in real time) to tab "${confirmModal.customersSheetName}" in "${confirmModal.spreadsheetTitle}"?`
                      : confirmModal.dataset === 'orders_and_customers'
                        ? `Append any new orders (including customer names, emails, enrollment numbers, and requirement forms) to "${confirmModal.sheetName}"${
                            confirmModal.customersSheetName &&
                            confirmModal.customersSheetName.toLowerCase() !==
                              confirmModal.sheetName.toLowerCase()
                              ? ` and update "${confirmModal.customersSheetName}" with all ${customers.length} customer profile(s)`
                              : ''
                          } in "${confirmModal.spreadsheetTitle}"?`
                        : confirmModal.dataset === 'new_customers'
                          ? `Check "${confirmModal.sheetName}" in "${confirmModal.spreadsheetTitle}" and append any newly registered customers not yet recorded in the sheet (without duplicates)?`
                          : confirmModal.dataset === 'new_orders'
                            ? `Check "${confirmModal.sheetName}" in "${confirmModal.spreadsheetTitle}" and append any of the ${confirmModal.rowCount} order(s) (including full customer requirement form data) that are not yet recorded in the sheet?`
                            : `Replace the contents of tab "${confirmModal.sheetName}" in "${confirmModal.spreadsheetTitle}" with ${confirmModal.rowCount} ${confirmModal.dataset === 'all_orders' ? 'order & requirement' : 'customer'} record(s) from Project Market?`}
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 sm:gap-3 border-t border-slate-800 pt-4">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmModal(null)}
                className="min-h-[42px] w-full sm:w-auto rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={executeConfirmedAction}
                className="min-h-[42px] w-full sm:w-auto rounded-lg bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
              >
                {busy ? 'Syncing...' : 'Confirm & Sync'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

