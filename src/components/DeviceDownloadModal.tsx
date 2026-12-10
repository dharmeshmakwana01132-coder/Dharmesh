import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  FolderOpen,
  HardDriveDownload,
  Share2,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import {
  fetchDownloadBlob,
  requestBrowserStoragePermission,
  requestOrderDownloadTicket,
  sharePdfFileToDevice,
  triggerTicketFileDownload,
  writeBlobToFileHandle,
  type OrderDownloadTicketInfo,
} from '../lib/api';
import {
  buildCustomerPdfFilename,
  detectDeviceDownloadCapabilities,
  readDeviceStoragePermission,
} from '../shared/deviceDownload';

export interface DownloadTargetOrder {
  orderId: number;
  orderNumber: string;
  projectTitle?: string;
  customerEmail?: string;
}

interface DeviceDownloadModalProps {
  target: DownloadTargetOrder | null;
  onClose: () => void;
  onDownloaded: () => void;
}

type ModalStep = 'permission' | 'downloading' | 'saved' | 'error';

export function DeviceDownloadModal({
  target,
  onClose,
  onDownloaded,
}: DeviceDownloadModalProps) {
  const caps = useMemo(() => detectDeviceDownloadCapabilities(), []);
  const [step, setStep] = useState<ModalStep>('permission');
  const [rememberPermission, setRememberPermission] = useState(true);
  const [ticketInfo, setTicketInfo] = useState<OrderDownloadTicketInfo | null>(null);
  const [savedLocationNote, setSavedLocationNote] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [sharing, setSharing] = useState(false);
  const [shareNote, setShareNote] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const cachedBlobRef = useRef<Blob | null>(null);
  const activeOrderIdRef = useRef<number | null>(null);
  const targetRef = useRef<DownloadTargetOrder | null>(target);
  targetRef.current = target;
  const onDownloadedRef = useRef(onDownloaded);
  onDownloadedRef.current = onDownloaded;

  const cleanupPreview = useCallback(() => {
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, []);

  useEffect(() => {
    return () => {
      cleanupPreview();
    };
  }, [cleanupPreview]);

  const executeTicketDownload = useCallback(
    async (ord: DownloadTargetOrder) => {
      setStep('downloading');
      setErrorMessage('');
      setShareNote('');
      try {
        const info = await requestOrderDownloadTicket(ord.orderId, ord.customerEmail);
        if (activeOrderIdRef.current !== ord.orderId) return;
        setTicketInfo(info);
        triggerTicketFileDownload(info.downloadUrl, info.filename);
        setSavedLocationNote(
          caps.isIOS
            ? 'Check the Safari Downloads button or open the Files app -> Downloads on your iPhone/iPad.'
            : caps.isAndroid
              ? 'Check your notification shade or open the Files / Downloads app on your Android device.'
              : 'Saved to your browser Downloads folder and visible in your system File Explorer / Finder.',
        );
        setStep('saved');
        onDownloadedRef.current();
      } catch (err: any) {
        if (activeOrderIdRef.current !== ord.orderId) return;
        setErrorMessage(err?.message || 'Could not prepare your approved PDF for download.');
        setStep('error');
      }
    },
    [caps.isAndroid, caps.isIOS],
  );

  const targetOrderId = target?.orderId ?? null;

  useEffect(() => {
    if (targetOrderId === null) {
      activeOrderIdRef.current = null;
      cachedBlobRef.current = null;
      cleanupPreview();
      return;
    }

    if (activeOrderIdRef.current === targetOrderId) {
      return;
    }

    const currentTarget = targetRef.current;
    if (!currentTarget) return;

    activeOrderIdRef.current = targetOrderId;
    cachedBlobRef.current = null;
    cleanupPreview();
    setTicketInfo(null);
    setErrorMessage('');
    setShareNote('');

    const existingPerm = readDeviceStoragePermission();
    if (existingPerm.granted) {
      void executeTicketDownload(currentTarget);
    } else {
      setRememberPermission(true);
      setStep('permission');
    }
  }, [targetOrderId, cleanupPreview, executeTicketDownload]);

  if (!target) return null;

  const suggestedName =
    ticketInfo?.filename ||
    buildCustomerPdfFilename(target.orderNumber, undefined, target.projectTitle);

  const handleAllowAndDownload = async () => {
    setStep('downloading');
    await requestBrowserStoragePermission({
      preferFolderPicker: false,
      remember: rememberPermission,
    });
    await executeTicketDownload(target);
  };

  // Must invoke showSaveFilePicker directly in the click handler before unrelated awaits
  const handleChooseFolderSave = async () => {
    if (!caps.canPickFolder) {
      await handleAllowAndDownload();
      return;
    }

    let fileHandle: any;
    try {
      fileHandle = await (window as any).showSaveFilePicker({
        suggestedName,
        types: [
          {
            description: 'PDF Document',
            accept: { 'application/pdf': ['.pdf'] },
          },
        ],
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return;
      }
      // Fallback gracefully if picker is blocked
      await handleAllowAndDownload();
      return;
    }

    setStep('downloading');
    setErrorMessage('');
    try {
      await requestBrowserStoragePermission({
        preferFolderPicker: true,
        remember: rememberPermission,
      });
      const info = await requestOrderDownloadTicket(target.orderId, target.customerEmail);
      setTicketInfo(info);
      const blob = await fetchDownloadBlob(info.downloadUrl);
      cachedBlobRef.current = blob;
      await writeBlobToFileHandle(fileHandle, blob);
      setSavedLocationNote(
        `Written directly to your chosen folder as "${fileHandle.name || info.filename}".`,
      );
      setStep('saved');
      onDownloadedRef.current();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to save PDF to the selected folder.');
      setStep('error');
    }
  };

  const handleShareToDevice = async () => {
    if (!ticketInfo) return;
    setSharing(true);
    setShareNote('');
    try {
      const blob = cachedBlobRef.current || (await fetchDownloadBlob(ticketInfo.downloadUrl));
      cachedBlobRef.current = blob;
      const shared = await sharePdfFileToDevice(blob, ticketInfo.filename);
      if (shared) {
        setShareNote('Opened device share sheet — select "Save to Files" or your preferred PDF viewer.');
      } else {
        setShareNote('Direct file sharing is not supported by this browser. Use "Download File Again" above.');
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setShareNote(err?.message || 'Could not open device share sheet.');
      }
    } finally {
      setSharing(false);
    }
  };

  const handleTogglePreview = async () => {
    if (previewUrl) {
      cleanupPreview();
      return;
    }
    if (!ticketInfo) return;
    setLoadingPreview(true);
    try {
      const blob = cachedBlobRef.current || (await fetchDownloadBlob(ticketInfo.downloadUrl));
      cachedBlobRef.current = blob;
      const objUrl = URL.createObjectURL(blob);
      setPreviewUrl(objUrl);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Could not load PDF preview.');
    } finally {
      setLoadingPreview(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="device-download-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-[#0B1022] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-4 py-3.5 sm:px-6 sm:py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <HardDriveDownload className="h-5 w-5 shrink-0 text-emerald-400" aria-hidden="true" />
            <div className="min-w-0">
              <h2 id="device-download-title" className="font-display text-sm sm:text-base font-bold text-white">
                {step === 'permission'
                  ? 'Device Storage Permission Required'
                  : step === 'downloading'
                    ? 'Preparing Approved PDF...'
                    : step === 'saved'
                      ? 'Approved PDF Ready on Device'
                      : 'Download Attention Required'}
              </h2>
              <p className="font-mono text-[11px] text-indigo-300 break-all">
                {target.orderNumber}
                {target.projectTitle ? ` · ${target.projectTitle}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close download dialog"
            className="inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 sm:space-y-5">
          {step === 'permission' && (
            <>
              <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3.5 sm:p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-indigo-200">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-indigo-300" aria-hidden="true" />
                  <span>Allow Project Market to Save to Device Storage</span>
                </div>
                <p className="text-xs leading-relaxed text-slate-300">
                  To ensure your approved PDF report is visibly stored on your device and easy to open anytime, please grant storage access before downloading.
                </p>
              </div>

              <div className="rounded-xl border border-slate-800 bg-[#060914] p-3.5 sm:p-4 space-y-2 text-xs">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                  <span className="shrink-0 text-slate-400">Visible File Name:</span>
                  <span className="font-mono font-medium text-emerald-300 break-all sm:truncate sm:max-w-[280px]">
                    {suggestedName}
                  </span>
                </div>
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                  <span className="shrink-0 text-slate-400">Device Destination:</span>
                  <span className="inline-flex items-center gap-1.5 text-slate-200">
                    <Smartphone className="h-3.5 w-3.5 shrink-0 text-indigo-300" aria-hidden="true" />
                    <span>{caps.recommendedSaveLabel}</span>
                  </span>
                </div>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberPermission}
                  onChange={(e) => setRememberPermission(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-[#060914] text-emerald-500 focus:ring-emerald-400 shrink-0"
                />
                <span>
                  Remember device storage permission for future approved PDF downloads on this device
                </span>
              </label>

              <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-end pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] rounded-lg border border-slate-700 px-4 py-2.5 text-xs font-medium text-slate-300 hover:text-white"
                >
                  Cancel
                </button>
                {caps.canPickFolder && (
                  <button
                    type="button"
                    onClick={() => void handleChooseFolderSave()}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-4 py-2.5 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/20"
                  >
                    <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Choose Folder on Device...</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleAllowAndDownload()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>Allow Storage &amp; Save PDF</span>
                </button>
              </div>
            </>
          )}

          {step === 'downloading' && (
            <div className="py-6 text-center space-y-3">
              <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-emerald-400 border-t-transparent" />
              <p className="text-sm font-medium text-white">
                Verifying approval and streaming your PDF to device storage...
              </p>
              <p className="font-mono text-xs text-slate-400 break-all">{suggestedName}</p>
            </div>
          )}

          {step === 'saved' && ticketInfo && (
            <>
              <div className="flex items-start gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 sm:p-4">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" aria-hidden="true" />
                <div className="min-w-0 flex-1 space-y-1 text-xs">
                  <div className="font-semibold text-white">
                    Download started as{' '}
                    <span className="font-mono text-emerald-300 break-all">{ticketInfo.filename}</span>
                  </div>
                  <p className="text-emerald-100/85">
                    File size:{' '}
                    <span className="font-mono tabular-nums">
                      {Math.max(1, Math.round(ticketInfo.sizeBytes / 1024))} KB
                    </span>{' '}
                    · Version v{ticketInfo.versionNumber}
                  </p>
                  <p className="text-slate-300 pt-1">{savedLocationNote}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <a
                  href={ticketInfo.downloadUrl}
                  download={ticketInfo.filename}
                  onClick={async (e) => {
                    const expMs = Date.parse(ticketInfo.expiresAt);
                    if (Number.isFinite(expMs) && Date.now() >= expMs - 10_000) {
                      e.preventDefault();
                      await executeTicketDownload(target);
                    }
                  }}
                  className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Save to Downloads Again</span>
                </a>

                {caps.canPickFolder && (
                  <button
                    type="button"
                    onClick={() => void handleChooseFolderSave()}
                    className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3.5 py-2 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/20"
                  >
                    <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Save to Another Folder...</span>
                  </button>
                )}

                {(caps.canShareFiles || caps.isMobile) && (
                  <button
                    type="button"
                    disabled={sharing}
                    onClick={() => void handleShareToDevice()}
                    className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-[#060914] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-indigo-400 disabled:opacity-50"
                  >
                    <Share2 className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
                    <span>{sharing ? 'Opening...' : 'Share / Save to Files App'}</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={loadingPreview}
                  onClick={() => void handleTogglePreview()}
                  className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-indigo-400 disabled:opacity-50"
                >
                  <Eye className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
                  <span>{loadingPreview ? 'Loading...' : previewUrl ? 'Hide Preview' : 'Preview PDF'}</span>
                </button>
              </div>

              {shareNote && (
                <p className="text-xs text-indigo-200">{shareNote}</p>
              )}

              {previewUrl && (
                <div className="overflow-hidden rounded-xl border border-slate-700 bg-slate-950">
                  <iframe
                    title={`Approved PDF Preview for ${ticketInfo.filename}`}
                    src={previewUrl}
                    className="h-56 sm:h-72 w-full bg-white"
                  />
                </div>
              )}

              <div className="flex justify-end border-t border-slate-800 pt-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] w-full sm:w-auto rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-200 hover:text-white"
                >
                  Done
                </button>
              </div>
            </>
          )}

          {step === 'error' && (
            <>
              <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">
                {errorMessage || 'Download failed.'}
              </div>
              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:text-white"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => void executeTicketDownload(target)}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Try Again</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
