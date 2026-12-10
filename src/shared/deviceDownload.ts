export const DEVICE_STORAGE_PERMISSION_KEY = 'pm_device_storage_permission_v1';

export interface DeviceStoragePermissionState {
  granted: boolean;
  grantedAt: string;
  preferFolderPicker: boolean;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface DeviceDownloadEnvironment {
  userAgent?: string;
  hasShowSaveFilePicker?: boolean;
  inIframe?: boolean;
  hasPersistStorage?: boolean;
  hasNavigatorShare?: boolean;
  hasCanShare?: boolean;
}

export interface DeviceDownloadCapabilities {
  isMobile: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  inIframe: boolean;
  canPickFolder: boolean;
  canPersistStorage: boolean;
  canShareFiles: boolean;
  recommendedSaveLabel: string;
}

export type DeviceDownloadStrategy = 'file_picker' | 'ticket_attachment';

function getBrowserStorage(override?: StorageLike): StorageLike | null {
  if (override) return override;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function readDeviceStoragePermission(
  storage?: StorageLike,
): DeviceStoragePermissionState {
  const store = getBrowserStorage(storage);
  if (!store) {
    return { granted: false, grantedAt: '', preferFolderPicker: false };
  }
  try {
    const raw = store.getItem(DEVICE_STORAGE_PERMISSION_KEY);
    if (!raw) {
      return { granted: false, grantedAt: '', preferFolderPicker: false };
    }
    const parsed = JSON.parse(raw) as Partial<DeviceStoragePermissionState>;
    const granted = Boolean(parsed?.granted) && typeof parsed?.grantedAt === 'string' && parsed.grantedAt.length > 0;
    return {
      granted,
      grantedAt: granted ? String(parsed.grantedAt) : '',
      preferFolderPicker: Boolean(parsed?.preferFolderPicker),
    };
  } catch {
    return { granted: false, grantedAt: '', preferFolderPicker: false };
  }
}

export function saveDeviceStoragePermission(
  input: { granted: boolean; preferFolderPicker?: boolean; grantedAt?: string },
  storage?: StorageLike,
): DeviceStoragePermissionState {
  const state: DeviceStoragePermissionState = {
    granted: Boolean(input.granted),
    grantedAt: input.granted ? input.grantedAt || new Date().toISOString() : '',
    preferFolderPicker: Boolean(input.preferFolderPicker),
  };
  const store = getBrowserStorage(storage);
  if (store) {
    try {
      store.setItem(DEVICE_STORAGE_PERMISSION_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }
  return state;
}

export function clearDeviceStoragePermission(storage?: StorageLike): void {
  const store = getBrowserStorage(storage);
  if (!store) return;
  try {
    if (typeof store.removeItem === 'function') {
      store.removeItem(DEVICE_STORAGE_PERMISSION_KEY);
    } else {
      store.setItem(
        DEVICE_STORAGE_PERMISSION_KEY,
        JSON.stringify({ granted: false, grantedAt: '', preferFolderPicker: false }),
      );
    }
  } catch {
    // Ignore storage errors
  }
}

export function buildCustomerPdfFilename(
  orderNumber: string,
  versionNumber?: number | null,
  projectTitle?: string | null,
): string {
  const cleanOrder =
    String(orderNumber || 'PM-ORDER')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 32) || 'PM-ORDER';

  const cleanTitle = String(projectTitle || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);

  const verPart =
    Number.isInteger(versionNumber) && Number(versionNumber) > 0
      ? `_v${Number(versionNumber)}`
      : '';

  const base = cleanTitle ? `${cleanOrder}_${cleanTitle}${verPart}` : `${cleanOrder}${verPart}`;
  return `${base.slice(0, 96)}.pdf`;
}

export function detectDeviceDownloadCapabilities(
  env?: DeviceDownloadEnvironment,
): DeviceDownloadCapabilities {
  const ua =
    env?.userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');

  const isIOS = /iPad|iPhone|iPod/i.test(ua) || (/Macintosh/i.test(ua) && typeof document !== 'undefined' && 'ontouchend' in document);
  const isAndroid = /Android/i.test(ua);
  const isMobile = isIOS || isAndroid || /Mobile|Tablet/i.test(ua);

  let inIframe = Boolean(env?.inIframe);
  if (env?.inIframe === undefined && typeof window !== 'undefined') {
    try {
      inIframe = window.self !== window.top;
    } catch {
      inIframe = true;
    }
  }

  const hasShowSaveFilePicker =
    env?.hasShowSaveFilePicker ??
    (typeof window !== 'undefined' && typeof (window as any).showSaveFilePicker === 'function');

  const canPickFolder = Boolean(hasShowSaveFilePicker && !inIframe && !isIOS);

  const canPersistStorage =
    env?.hasPersistStorage ??
    (typeof navigator !== 'undefined' && Boolean(navigator.storage?.persist));

  const hasNavigatorShare =
    env?.hasNavigatorShare ??
    (typeof navigator !== 'undefined' && typeof (navigator as any).share === 'function');
  const hasCanShare =
    env?.hasCanShare ??
    (typeof navigator !== 'undefined' && typeof (navigator as any).canShare === 'function');
  const canShareFiles = Boolean(hasNavigatorShare && (hasCanShare || isMobile));

  let recommendedSaveLabel = 'Browser Downloads Folder';
  if (isIOS) {
    recommendedSaveLabel = 'iPhone / iPad Files App & Downloads';
  } else if (isAndroid) {
    recommendedSaveLabel = 'Android Downloads Folder (Files App)';
  } else if (canPickFolder) {
    recommendedSaveLabel = 'Chosen Device Folder or Downloads';
  }

  return {
    isMobile,
    isIOS,
    isAndroid,
    inIframe,
    canPickFolder,
    canPersistStorage,
    canShareFiles,
    recommendedSaveLabel,
  };
}

export function chooseDeviceDownloadStrategy(
  caps: DeviceDownloadCapabilities,
  preferFolderPicker: boolean,
): DeviceDownloadStrategy {
  if (caps.canPickFolder && preferFolderPicker) {
    return 'file_picker';
  }
  return 'ticket_attachment';
}

export interface ParsedByteRange {
  start: number;
  end: number;
}

export function parseHttpByteRange(
  rangeHeader: string | undefined | null,
  totalSize: number,
): ParsedByteRange | null {
  if (!rangeHeader || !Number.isInteger(totalSize) || totalSize <= 0) {
    return null;
  }
  const trimmed = rangeHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bytes=')) {
    return null;
  }
  const spec = trimmed.slice(6).trim();
  // Reject multi-part byte ranges cleanly by falling back to full file
  if (!spec || spec.includes(',')) {
    return null;
  }
  const dashIdx = spec.indexOf('-');
  if (dashIdx === -1) {
    return null;
  }

  const startStr = spec.slice(0, dashIdx).trim();
  const endStr = spec.slice(dashIdx + 1).trim();

  // Suffix range: bytes=-500
  if (!startStr) {
    if (!/^\d+$/.test(endStr)) return null;
    const suffixLen = Number(endStr);
    if (!Number.isSafeInteger(suffixLen) || suffixLen <= 0) return null;
    const start = Math.max(0, totalSize - suffixLen);
    return { start, end: totalSize - 1 };
  }

  if (!/^\d+$/.test(startStr)) return null;
  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) {
    return null;
  }

  let end = totalSize - 1;
  if (endStr) {
    if (!/^\d+$/.test(endStr)) return null;
    const requestedEnd = Number(endStr);
    if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) {
      return null;
    }
    end = Math.min(requestedEnd, totalSize - 1);
  }

  return { start, end };
}
