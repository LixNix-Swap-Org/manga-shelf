// "Einzeln / Mehrere" of the scan button, kept per device.
const SCAN_MODE_KEY = 'mangashelf_scan_mode';
const browserStore = () => {
  try { return window.localStorage; } catch (_) { return null; }
};

/** 'multi' when the scan button last scanned several volumes on this device, else 'one'. */
export const scanMode = (storage = browserStore()) => {
  try { return storage?.getItem(SCAN_MODE_KEY) === 'multi' ? 'multi' : 'one'; } catch (_) { return 'one'; }
};
export const rememberScanMode = (mode, storage = browserStore()) => {
  try { storage?.setItem(SCAN_MODE_KEY, mode === 'multi' ? 'multi' : 'one'); } catch (_) { /* private mode: only this visit */ }
};
