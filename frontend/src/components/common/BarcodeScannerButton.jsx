import { lazy, Suspense, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, LoaderCircle } from 'lucide-react';
import { liveScanSupported } from '../../utils/scanHelpers';
import { readBarcodePhoto, NO_BARCODE_TEXT } from '../../utils/barcodePhoto';
import { scanMode } from '../../utils/scanMode';
import { notify } from '../../utils/notify';
import { haptic } from '../../utils/haptics';
import ScanModeSwitch from '../scan/ScanModeSwitch';
import { t } from '../../i18n/index.js';

const LiveScanner = lazy(() => import('./LiveScanner'));
// the iOS/Android app's ML Kit scanner (mobile/src/native-bridge.mjs); LiveScanner uses it instead of the page camera
const nativeScanAvailable = () => typeof window !== 'undefined' && Boolean(window.mangashelfNative?.plugins?.BarcodeScanner);

// Scan button: LiveScanner (native ML Kit or live camera, secure contexts only), else/fallback a photo through a file
// input (works over plain HTTP): utils/barcodePhoto.js. `continuous` keeps the scanner open; `scannerChildren` renders
// inside it. `onMulti` offers "Einzeln / Mehrere": with "Mehrere" chosen on this device the button calls it instead.
export default function BarcodeScannerButton({
  onDetected, className = '', buttonText = t('Barcode scannen'), compact = false, continuous = false, live = true,
  scannerTitle, scannerChildren = null, onMulti = null, id, children
}) {
  const fileInputRef = useRef(null);
  const [scanning, setScanning] = useState(false);
  const [liveOpen, setLiveOpen] = useState(false);
  const openPhoto = () => fileInputRef.current?.click();

  const handleCapture = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setScanning(true);

    try {
      const code = await readBarcodePhoto(file);
      if (code) {
        haptic('success', { sound: true });
        onDetected(code);
      } else {
        haptic('error');
        notify.error(t(NO_BARCODE_TEXT));
      }
    } catch (err) {
      console.error('Fehler beim Barcode-Scannen:', err);
      notify.error(t('Konnte Bild nicht analysieren: {reason}', { reason: err?.message || t('Unbekannter Fehler') }));
    } finally {
      setScanning(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="inline-flex items-center">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleCapture}
      />
      <button
        type="button"
        id={id}
        disabled={scanning}
        aria-busy={scanning || undefined}
        aria-label={compact ? (scanning ? t('Scanne...') : buttonText) : undefined}
        onClick={(e) => {
          // the header search box focuses its input on any click inside it, which would pop up the keyboard
          e.stopPropagation();
          if (!live || !(nativeScanAvailable() || liveScanSupported())) openPhoto();
          else if (onMulti && scanMode() === 'multi') onMulti();
          else setLiveOpen(true);
        }}
        title={t('ISBN / EAN-Barcode per Kamera scannen (funktioniert auch ohne HTTPS)')}
        className={className || `hit-44 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600/80 hover:bg-indigo-600 active:bg-indigo-700 text-white transition shadow-sm active:scale-95 disabled:opacity-50`}
      >
        {children || (scanning ? (
          <>
            <LoaderCircle className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            {!compact && <span>{t('Scanne...')}</span>}
          </>
        ) : (
          <>
            <Camera className="w-3.5 h-3.5" aria-hidden="true" />
            {!compact && <span>{buttonText}</span>}
          </>
        ))}
      </button>
      {liveOpen && createPortal(
        <Suspense fallback={null}>
          <LiveScanner
            onDetected={onDetected}
            onClose={() => setLiveOpen(false)}
            onPhotoFallback={openPhoto}
            continuous={continuous}
            title={scannerTitle || buttonText}
            modeSwitch={onMulti && (
              <ScanModeSwitch
                mode="one"
                onChange={() => {
                  setLiveOpen(false);
                  onMulti();
                }}
              />
            )}
          >
            {scannerChildren}
          </LiveScanner>
        </Suspense>,
        document.body
      )}
    </div>
  );
}
