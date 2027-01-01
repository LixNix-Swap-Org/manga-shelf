import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Keyboard, LoaderCircle, ScanBarcode, ScanQrCode, X } from 'lucide-react';
import { isIsbnBarcode, pickIsbnBarcode, typedIsbn } from '../../utils/scanHelpers';
import { haptic } from '../../utils/haptics';
import useDialogA11y from '../../hooks/useDialogA11y';
import useCameraScan, { createScanDebounce, firstBarcodeValue } from '../../hooks/useCameraScan';
import CameraView, { pageDetector, pageMediaDevices, ROUND_BUTTON, ScanError, TorchButton } from './CameraView';
import IsbnInput from '../scan/IsbnInput';
import { t as tr } from '../../i18n/index.js';

export { cameraErrorText, createScanDebounce, SAME_ISBN_PAUSE_MS, SCAN_INTERVAL_MS } from '../../hooks/useCameraScan';

/**
 * The way without a readable barcode: a button for the field, which shows at once when the camera does not start. A typed
 * ISBN goes the way of a scanned one.
 */
function useTypedIsbn({ off, failed, onDetected, onClose, continuous }) {
  const [open, setOpen] = useState(false);
  const submit = (value) => {
    const isbn = typedIsbn(value);
    if (!isbn) return tr('Diese ISBN stimmt nicht. Prüfe die Ziffern.');
    onDetected?.(isbn);
    if (!continuous) onClose?.();
    return undefined;
  };
  return {
    button: !off && !failed && (
      <button type="button" onClick={() => setOpen((v) => !v)} aria-pressed={open} className={ROUND_BUTTON}>
        <Keyboard className="w-4 h-4" aria-hidden="true" /> {tr('ISBN eintippen')}
      </button>
    ),
    field: !off && (open || failed) && <IsbnInput onSubmit={submit} autoFocus={open} className="mx-auto w-full max-w-md" />
  };
}

/** Rear camera in the page (hooks/useCameraScan.js). */
function CameraScanner({
  onDetected, onClose, onPhotoFallback, continuous = false, formats = 'isbn', children = null, modeSwitch = null,
  title = formats === 'qr' ? tr('QR-Code scannen') : tr('Barcode scannen'),
  mediaDevices = pageMediaDevices(), Detector = pageDetector()
}) {
  const qr = formats === 'qr';
  const camera = useCameraScan({ onDetected, onClose, continuous, qr, mediaDevices, Detector });
  const { phase, lastIsbn } = camera;
  const typed = useTypedIsbn({ off: qr, failed: phase === 'error', onDetected, onClose, continuous });
  const dialogRef = useDialogA11y(true, { onClose });

  const switchToPhoto = () => {
    onClose?.();
    onPhotoFallback?.();
  };

  return (
    <ScannerFrame
      dialogRef={dialogRef}
      title={title}
      icon={qr ? ScanQrCode : ScanBarcode}
      onClose={onClose}
      modeSwitch={modeSwitch}
      status={lastIsbn ? tr('Erkannt: {isbn}', { isbn: lastIsbn }) : (phase === 'scanning' ? (qr ? tr('QR-Code in den Rahmen halten') : tr('Barcode der Buchrückseite in den Rahmen halten')) : '')}
      actions={(
        <>
          <TorchButton camera={camera} />
          {onPhotoFallback && phase !== 'error' && (
            <button type="button" onClick={switchToPhoto} className={ROUND_BUTTON}>
              <Camera className="w-4 h-4" aria-hidden="true" /> {tr('Foto statt Live-Bild')}
            </button>
          )}
          {typed.button}
        </>
      )}
      view={<CameraView camera={camera} qr={qr} onPhoto={onPhotoFallback && switchToPhoto} />}
    >
      {typed.field}
      {children}
    </ScannerFrame>
  );
}

function ScannerFrame({ dialogRef, title, icon: Icon = ScanBarcode, onClose, status, view, actions, modeSwitch = null, children }) {
  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
      }}
      className="fixed inset-0 z-[60] bg-black text-white flex flex-col focus:outline-none"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)'
      }}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <p className="text-sm font-bold flex items-center gap-2">
          <Icon className="w-5 h-5 text-indigo-300" aria-hidden="true" /> {title}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="w-11 h-11 -m-1 rounded-full flex items-center justify-center bg-white/10 hover:bg-white/20"
          aria-label={tr('Scanner schließen')}
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      {modeSwitch && <div className="px-4 pb-3">{modeSwitch}</div>}

      <div className="relative flex-1 min-h-0 overflow-hidden">{view}</div>

      <div className="px-4 py-3 space-y-3 bg-slate-950/95">
        <p role="status" aria-live="polite" className="text-xs text-slate-300 text-center min-h-[1rem]">{status}</p>
        {children}
        <div className="flex flex-wrap items-center justify-center gap-3">
          {actions}
          <button type="button" onClick={onClose} className="min-h-[44px] px-5 rounded-full bg-indigo-600 hover:bg-indigo-700 text-sm font-semibold">
            {tr('Fertig')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The ML Kit plugin of the iOS/Android app (window.mangashelfNative from mobile/), or null. */
export const nativeScannerBridge = (win = typeof window === 'undefined' ? null : window) => (
  win?.mangashelfNative?.plugins?.BarcodeScanner ? win.mangashelfNative : null
);

// i18n
export const NATIVE_TEXTS = {
  denied: 'Kein Zugriff auf die Kamera. Erlaube sie in den Einstellungen des Geräts (Manga Shelf → Kamera) oder fotografiere den Barcode.',
  deniedQr: 'Kein Zugriff auf die Kamera. Erlaube sie in den Einstellungen des Geräts (Manga Shelf → Kamera).',
  installing: 'Der Barcode-Scanner wird gerade über die Google Play-Dienste installiert. Bitte gleich noch einmal versuchen.',
  failed: 'Der Barcode-Scanner ließ sich nicht starten.',
  noIsbn: 'Kein ISBN-Barcode erkannt – bitte den Strichcode auf der Buchrückseite scannen.'
};

const isCancel = (err) => /cancel/i.test(String(err?.message || err || ''));

/** One scan in the native full-screen scanner: the barcodes, [] when the user closed it. */
export async function scanNative(bridge, formats = 'isbn') {
  const qr = formats === 'qr';
  const { BarcodeScanner } = bridge.plugins;
  const { BarcodeFormat } = bridge.constants;
  if (bridge.platform === 'android') {
    const { available } = await BarcodeScanner.isGoogleBarcodeScannerModuleAvailable();
    if (!available) {
      await BarcodeScanner.installGoogleBarcodeScannerModule();
      throw Object.assign(new Error(tr(NATIVE_TEXTS.installing)), { code: 'SCANNER_INSTALLING' });
    }
  } else {
    const { camera } = await BarcodeScanner.requestPermissions();
    if (camera !== 'granted' && camera !== 'limited') {
      throw Object.assign(new Error(qr ? tr(NATIVE_TEXTS.deniedQr) : tr(NATIVE_TEXTS.denied)), { code: 'CAMERA_DENIED' });
    }
  }
  try {
    const { barcodes = [] } = await BarcodeScanner.scan({
      formats: qr ? [BarcodeFormat.QrCode] : [BarcodeFormat.Ean13, BarcodeFormat.Ean8, BarcodeFormat.UpcA]
    });
    return barcodes;
  } catch (err) {
    if (isCancel(err)) return [];
    throw err;
  }
}

/**
 * The app's scanner: ML Kit's native full-screen view. The dialog behind it shows the result and `children` (scan list)
 * and starts the next scan; without `continuous` it closes after the first ISBN or when the user cancels.
 */
function NativeScanner({
  bridge, onDetected, onClose, onPhotoFallback, continuous = false, formats = 'isbn', children = null, modeSwitch = null,
  title = formats === 'qr' ? tr('QR-Code scannen') : tr('Barcode scannen')
}) {
  const qr = formats === 'qr';
  const Icon = qr ? ScanQrCode : ScanBarcode;
  const [phase, setPhase] = useState('idle');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [lastIsbn, setLastIsbn] = useState('');
  const typed = useTypedIsbn({ off: qr, failed: phase === 'error', onDetected, onClose, continuous });
  const handlersRef = useRef({ onDetected, onClose, continuous });
  handlersRef.current = { onDetected, onClose, continuous };
  const aliveRef = useRef(true);
  const acceptRef = useRef(createScanDebounce());
  const dialogRef = useDialogA11y(true, { onClose });
  const close = useCallback(() => handlersRef.current.onClose?.(), []);

  const scan = useCallback(async () => {
    setPhase('scanning');
    setMessage('');
    try {
      const barcodes = await scanNative(bridge, formats);
      if (!aliveRef.current) return;
      const { onDetected: report, continuous: keepOpen, onClose: done } = handlersRef.current;
      if (!barcodes.length) {
        setPhase('idle');
        if (!keepOpen) done?.();
        return;
      }
      if (formats === 'qr') {
        setPhase('idle');
        report?.(firstBarcodeValue(barcodes));
        done?.();
        return;
      }
      const isbn = String(pickIsbnBarcode(barcodes) || '').replace(/[^0-9X]/gi, '');
      if (!isIsbnBarcode(isbn)) {
        haptic('error');
        setMessage(tr(NATIVE_TEXTS.noIsbn));
        setPhase('idle');
        return;
      }
      setPhase('idle');
      if (!acceptRef.current(isbn)) return;
      haptic('success', { sound: true });
      setLastIsbn(isbn);
      report?.(isbn);
      if (!keepOpen) done?.();
    } catch (err) {
      if (!aliveRef.current) return;
      setError(err?.code === 'SCANNER_INSTALLING' || err?.code === 'CAMERA_DENIED' ? err.message : tr(NATIVE_TEXTS.failed));
      setPhase('error');
    }
  }, [bridge, formats]);

  useEffect(() => {
    aliveRef.current = true;
    scan();
    return () => { aliveRef.current = false; };
  }, [scan]);

  const switchToPhoto = () => {
    close();
    onPhotoFallback?.();
  };

  return (
    <ScannerFrame
      dialogRef={dialogRef}
      title={title}
      icon={Icon}
      onClose={close}
      modeSwitch={modeSwitch}
      status={message || (lastIsbn ? tr('Erkannt: {isbn}', { isbn: lastIsbn }) : (phase === 'scanning' ? tr('Scanner ist geöffnet…') : ''))}
      actions={(
        <>
          <button type="button" onClick={scan} disabled={phase === 'scanning'} className={`${ROUND_BUTTON} disabled:opacity-50`}>
            <Icon className="w-4 h-4" aria-hidden="true" /> {qr ? tr('QR-Code scannen') : (lastIsbn ? tr('Nächsten Barcode scannen') : tr('Barcode scannen'))}
          </button>
          {onPhotoFallback && phase !== 'error' && (
            <button type="button" onClick={switchToPhoto} className={ROUND_BUTTON}>
              <Camera className="w-4 h-4" aria-hidden="true" /> {tr('Foto aufnehmen')}
            </button>
          )}
          {typed.button}
        </>
      )}
      view={phase === 'error'
        ? <ScanError text={error} onPhoto={onPhotoFallback && switchToPhoto} />
        : (
          <div aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
            {phase === 'scanning'
              ? <LoaderCircle className="w-8 h-8 animate-spin text-slate-300" />
              : <Icon className="w-16 h-16 text-indigo-300/70" />}
          </div>
        )}
    >
      {typed.field}
      {children}
    </ScannerFrame>
  );
}

/**
 * Full-screen barcode scanner: ML Kit in the app, else the page camera (BarcodeDetector or ZXing) with a torch toggle.
 * Each new ISBN calls onDetected; without `continuous` it closes after the first. `children` sit under the viewfinder.
 * `formats="qr"` reads QR codes instead: the first one's text goes to onDetected once, then it closes.
 */
export default function LiveScanner({ native = nativeScannerBridge(), ...props }) {
  return native ? <NativeScanner bridge={native} {...props} /> : <CameraScanner {...props} />;
}
