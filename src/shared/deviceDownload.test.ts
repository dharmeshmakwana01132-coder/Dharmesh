import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCustomerPdfFilename,
  chooseDeviceDownloadStrategy,
  clearDeviceStoragePermission,
  detectDeviceDownloadCapabilities,
  parseHttpByteRange,
  readDeviceStoragePermission,
  saveDeviceStoragePermission,
  type StorageLike,
} from './deviceDownload';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

test('device storage permission persists, reads, and resets cleanly', () => {
  const mem = createMemoryStorage();
  assert.equal(readDeviceStoragePermission(mem).granted, false);

  const saved = saveDeviceStoragePermission(
    { granted: true, preferFolderPicker: true, grantedAt: '2026-12-01T10:00:00.000Z' },
    mem,
  );
  assert.equal(saved.granted, true);
  assert.equal(saved.preferFolderPicker, true);

  const loaded = readDeviceStoragePermission(mem);
  assert.equal(loaded.granted, true);
  assert.equal(loaded.grantedAt, '2026-12-01T10:00:00.000Z');
  assert.equal(loaded.preferFolderPicker, true);

  clearDeviceStoragePermission(mem);
  assert.equal(readDeviceStoragePermission(mem).granted, false);
});

test('buildCustomerPdfFilename creates visible OS-safe .pdf filenames', () => {
  assert.equal(
    buildCustomerPdfFilename('PM-2026-482910', 2, 'Autonomous Robotics: Phase I/II'),
    'PM-2026-482910_Autonomous_Robotics_Phase_I_II_v2.pdf',
  );
  assert.equal(buildCustomerPdfFilename('PM-2026-100001', 1, ''), 'PM-2026-100001_v1.pdf');
  assert.equal(buildCustomerPdfFilename('PM-2026-100001'), 'PM-2026-100001.pdf');
});

test('detectDeviceDownloadCapabilities and chooseDeviceDownloadStrategy handle Android, iOS, Desktop, and iframes', () => {
  const desktop = detectDeviceDownloadCapabilities({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0',
    hasShowSaveFilePicker: true,
    inIframe: false,
    hasPersistStorage: true,
    hasNavigatorShare: false,
    hasCanShare: false,
  });
  assert.equal(desktop.isMobile, false);
  assert.equal(desktop.canPickFolder, true);
  assert.equal(chooseDeviceDownloadStrategy(desktop, true), 'file_picker');
  assert.equal(chooseDeviceDownloadStrategy(desktop, false), 'ticket_attachment');

  const desktopIframe = detectDeviceDownloadCapabilities({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0',
    hasShowSaveFilePicker: true,
    inIframe: true,
    hasPersistStorage: true,
    hasNavigatorShare: false,
    hasCanShare: false,
  });
  assert.equal(desktopIframe.canPickFolder, false);
  assert.equal(chooseDeviceDownloadStrategy(desktopIframe, true), 'ticket_attachment');

  const android = detectDeviceDownloadCapabilities({
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile',
    hasShowSaveFilePicker: false,
    inIframe: false,
    hasPersistStorage: true,
    hasNavigatorShare: true,
    hasCanShare: true,
  });
  assert.equal(android.isAndroid, true);
  assert.equal(android.isMobile, true);
  assert.equal(android.canShareFiles, true);
  assert.equal(chooseDeviceDownloadStrategy(android, true), 'ticket_attachment');

  const ios = detectDeviceDownloadCapabilities({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
    hasShowSaveFilePicker: true,
    inIframe: false,
    hasPersistStorage: false,
    hasNavigatorShare: true,
    hasCanShare: true,
  });
  assert.equal(ios.isIOS, true);
  assert.equal(ios.canPickFolder, false);
  assert.equal(ios.canShareFiles, true);
  assert.equal(chooseDeviceDownloadStrategy(ios, true), 'ticket_attachment');
});

test('parseHttpByteRange handles standard, clamped, suffix, and invalid byte ranges', () => {
  assert.deepEqual(parseHttpByteRange('bytes=0-', 1024), { start: 0, end: 1023 });
  assert.deepEqual(parseHttpByteRange('bytes=100-499', 1024), { start: 100, end: 499 });
  assert.deepEqual(parseHttpByteRange('bytes=0-999999', 1024), { start: 0, end: 1023 });
  assert.deepEqual(parseHttpByteRange('bytes=-256', 1024), { start: 768, end: 1023 });
  assert.deepEqual(parseHttpByteRange('bytes=-5000', 1024), { start: 0, end: 1023 });
  assert.equal(parseHttpByteRange('bytes=1024-', 1024), null);
  assert.equal(parseHttpByteRange('bytes=500-100', 1024), null);
  assert.equal(parseHttpByteRange('bytes=0-10,20-30', 1024), null);
  assert.equal(parseHttpByteRange(undefined, 1024), null);
});
