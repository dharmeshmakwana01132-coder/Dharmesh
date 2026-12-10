import {
  saveDeviceStoragePermission,
  type DeviceStoragePermissionState,
} from '../shared/deviceDownload';

// Centralized API client keeping session Bearer & CSRF tokens strictly in memory

let authTokenInMemory: string | null = null;
let csrfTokenInMemory: string | null = null;

export function setAuthToken(token: string | null): void {
  authTokenInMemory = token;
}

export function getAuthToken(): string | null {
  return authTokenInMemory;
}

export async function ensureCsrfToken(): Promise<string> {
  if (csrfTokenInMemory) return csrfTokenInMemory;
  const res = await fetch('/api/auth/csrf', {
    method: 'GET',
    credentials: 'include',
  });
  if (!res.ok) {
    throw new Error('Failed to initialize security token.');
  }
  const data = await res.json();
  csrfTokenInMemory = data.csrfToken;
  return data.csrfToken;
}

export async function apiRequest<T = any>(
  url: string,
  options: {
    method?: string;
    body?: any;
    isFormData?: boolean;
  } = {},
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    'X-Requested-With': 'ProjectMarketSPA',
  };

  if (authTokenInMemory) {
    headers['Authorization'] = `Bearer ${authTokenInMemory}`;
  }

  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = await ensureCsrfToken();
    headers['X-CSRF-Token'] = csrf;
  }

  let bodyToSend: BodyInit | undefined;
  if (options.body !== undefined) {
    if (options.isFormData) {
      bodyToSend = options.body as FormData;
    } else {
      headers['Content-Type'] = 'application/json';
      bodyToSend = JSON.stringify(options.body);
    }
  }

  const res = await fetch(url, {
    method,
    headers,
    body: bodyToSend,
    credentials: 'include',
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    throw new Error(data?.error || `Request failed with status ${res.status}`);
  }

  return data as T;
}

export async function fetchAuthorizedBlobUrl(url: string): Promise<string> {
  const blob = await fetchDownloadBlob(url);
  return URL.createObjectURL(blob);
}

export async function fetchDownloadBlob(url: string): Promise<Blob> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'ProjectMarketSPA',
  };
  if (authTokenInMemory) {
    headers['Authorization'] = `Bearer ${authTokenInMemory}`;
  }
  const res = await fetch(url, {
    method: 'GET',
    headers,
    credentials: 'include',
  });
  if (!res.ok) {
    const text = await res.text();
    let msg = `Download failed (${res.status})`;
    try {
      const parsed = JSON.parse(text);
      if (parsed?.error) msg = parsed.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(msg);
  }
  return res.blob();
}

export interface OrderDownloadTicketInfo {
  ticket: string;
  expiresAt: string;
  filename: string;
  sizeBytes: number;
  versionNumber: number;
  downloadUrl: string;
}

export async function requestOrderDownloadTicket(
  orderId: number,
  email?: string,
): Promise<OrderDownloadTicketInfo> {
  const cleanEmail = typeof email === 'string' ? email.trim() : '';
  return apiRequest<OrderDownloadTicketInfo>(`/api/orders/${orderId}/download-ticket`, {
    method: 'POST',
    body: cleanEmail ? { email: cleanEmail } : {},
  });
}

export async function requestBrowserStoragePermission(
  options: { preferFolderPicker?: boolean; remember?: boolean } = {},
): Promise<DeviceStoragePermissionState> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      await navigator.storage.persist().catch(() => false);
    }
  } catch {
    // Ignore storage persistence errors on restricted browsers
  }

  if (options.remember === false) {
    return {
      granted: true,
      grantedAt: new Date().toISOString(),
      preferFolderPicker: Boolean(options.preferFolderPicker),
    };
  }

  return saveDeviceStoragePermission({
    granted: true,
    preferFolderPicker: Boolean(options.preferFolderPicker),
  });
}

export function triggerTicketFileDownload(downloadUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => link.remove(), 1000);
}

export async function writeBlobToFileHandle(handle: any, blob: Blob): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(blob);
  await writable.close();
}

export async function sharePdfFileToDevice(blob: Blob, filename: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || typeof (navigator as any).share !== 'function') {
    return false;
  }
  const pdfFile = new File([blob], filename, { type: 'application/pdf' });
  const nav = navigator as any;
  if (typeof nav.canShare === 'function' && !nav.canShare({ files: [pdfFile] })) {
    return false;
  }
  await nav.share({
    files: [pdfFile],
    title: filename,
    text: 'Approved Project Market PDF Report',
  });
  return true;
}

export async function triggerAuthorizedDownload(url: string, fallbackFilename: string): Promise<void> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'ProjectMarketSPA',
  };
  if (authTokenInMemory) {
    headers['Authorization'] = `Bearer ${authTokenInMemory}`;
  }
  const res = await fetch(url, {
    method: 'GET',
    headers,
    credentials: 'include',
  });
  if (!res.ok) {
    const text = await res.text();
    let msg = `Download failed (${res.status})`;
    try {
      const parsed = JSON.parse(text);
      if (parsed?.error) msg = parsed.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  const disposition = res.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match?.[1] || fallbackFilename;

  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
}
