// The page camera of the barcode scanners (LiveScanner, "Mehrere Bände scannen"): starts the rear camera, reads barcodes
// with BarcodeDetector at about 8 frames per second, else with ZXing and EAN hints on the same stream, and stops it again.
// Android loads its detector from Google Play services; while that part is missing it finds nothing and reports no error,
// so ZXing joins in when it has not read anything after NATIVE_GRACE_MS.
import { useEffect, useRef, useState } from 'react';
import { isIsbnBarcode, pickIsbnBarcode } from '../utils/scanHelpers';
import { haptic } from '../utils/haptics';
import { t as tr } from '../i18n/index.js';

export const SCAN_INTERVAL_MS = 125;
export const SAME_ISBN_PAUSE_MS = 2000;
export const NATIVE_GRACE_MS = 2500;
const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a'];
const HIT_FLASH_MS = 400;

/** German text for a failed camera start. */
export function cameraErrorText(err, qr = false) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return qr
        ? tr('Kein Zugriff auf die Kamera. Erlaube sie in den Browser-Einstellungen.')
        : tr('Kein Zugriff auf die Kamera. Erlaube sie in den Browser-Einstellungen oder fotografiere den Barcode.');
    case 'NotFoundError':
    case 'OverconstrainedError':
      return tr('Keine passende Kamera gefunden.');
    case 'NotReadableError':
      return tr('Die Kamera wird gerade von einer anderen App benutzt.');
    default:
      return tr('Die Kamera ließ sich nicht starten.');
  }
}

/**
 * Ignores the same ISBN within `pauseMs` (a barcode stays in view for several frames). With `hold` the pause counts from
 * the last time it was seen, so a book held in front of the camera is reported once.
 */
export function createScanDebounce(pauseMs = SAME_ISBN_PAUSE_MS, now = () => Date.now(), { hold = false } = {}) {
  let last = null;
  let lastAt = 0;
  return (isbn) => {
    const t = now();
    if (isbn === last && t - lastAt < pauseMs) {
      if (hold) lastAt = t;
      return false;
    }
    last = isbn;
    lastAt = t;
    return true;
  };
}

const stopTracks = (stream) => {
  for (const track of stream?.getTracks?.() || []) track.stop();
};

export const firstBarcodeValue = (barcodes) => (Array.isArray(barcodes) ? barcodes : []).find((b) => b?.rawValue)?.rawValue ?? '';

async function startZxing(stream, video, onCode, qr) {
  const [{ BrowserMultiFormatReader }, { DecodeHintType, BarcodeFormat }] = await Promise.all([
    import('@zxing/browser'),
    import('@zxing/library')
  ]);
  const formats = qr ? [BarcodeFormat.QR_CODE] : [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A];
  const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, formats]]);
  const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: SCAN_INTERVAL_MS });
  return reader.decodeFromStream(stream, video, (result) => {
    if (result) onCode(result.getText());
  });
}

/**
 * onDetected gets each new ISBN (or the text of a QR code with `qr`, once); without `continuous` onClose follows the first.
 * `hold`: a book that stays in view is reported once. Returns the ref of the <video>, the phase (starting, scanning,
 * error) with its German error text, the torch and the last hit.
 */
export default function useCameraScan({ onDetected, onClose, continuous = false, qr = false, hold = false, mediaDevices, Detector }) {
  const videoRef = useRef(null);
  const trackRef = useRef(null);
  const [phase, setPhase] = useState('starting');
  const [error, setError] = useState('');
  const [torch, setTorch] = useState({ supported: false, on: false });
  const [flash, setFlash] = useState(false);
  const [lastIsbn, setLastIsbn] = useState('');
  const handlersRef = useRef({ onDetected, onClose, continuous });
  handlersRef.current = { onDetected, onClose, continuous };

  useEffect(() => {
    const videoEl = videoRef.current;
    let cancelled = false;
    let stream = null;
    let timer = null;
    let flashTimer = null;
    let graceTimer = null;
    let controls = null;
    const accept = createScanDebounce(SAME_ISBN_PAUSE_MS, undefined, { hold });

    const onCode = (raw) => {
      if (qr) {
        if (cancelled || !raw) return;
        cancelled = true;
        const { onDetected: report, onClose: done } = handlersRef.current;
        report?.(String(raw));
        done?.();
        return;
      }
      const isbn = String(raw || '').replace(/[^0-9X]/gi, '');
      if (cancelled || !isIsbnBarcode(isbn) || !accept(isbn)) return;
      haptic('success', { sound: true });
      setLastIsbn(isbn);
      setFlash(true);
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => setFlash(false), HIT_FLASH_MS);
      const { onDetected: report, continuous: keepOpen, onClose: done } = handlersRef.current;
      report?.(isbn);
      if (!keepOpen) {
        cancelled = true;
        done?.();
      }
    };

    const readWithZxing = async () => {
      controls = await startZxing(stream, videoEl, onCode, qr);
      if (cancelled) controls.stop();
    };

    const start = async () => {
      try {
        const granted = await mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
        });
        // closed while the permission prompt was open: the cleanup already ran, so these tracks would keep the camera on
        if (cancelled) {
          stopTracks(granted);
          return;
        }
        stream = granted;
        const video = videoEl;
        const [track] = stream.getVideoTracks();
        trackRef.current = track || null;
        setTorch({ supported: Boolean(track?.getCapabilities?.()?.torch), on: false });
        video.srcObject = stream;
        await video.play?.();
        if (cancelled) return;
        setPhase('scanning');
        if (typeof Detector === 'function') {
          const detector = new Detector({ formats: qr ? ['qr_code'] : NATIVE_FORMATS });
          const pick = qr ? firstBarcodeValue : pickIsbnBarcode;
          let proven = false;
          graceTimer = setTimeout(() => {
            if (!cancelled && !proven) readWithZxing().catch(() => { /* the detector goes on alone */ });
          }, NATIVE_GRACE_MS);
          const tick = async () => {
            if (cancelled) return;
            try {
              if (video.readyState >= 2) {
                const code = pick(await detector.detect(video));
                if (code) proven = true;
                onCode(code);
              }
            } catch (_) {
              // a frame the detector cannot read; the next one follows
            }
            if (!cancelled) timer = setTimeout(tick, SCAN_INTERVAL_MS);
          };
          tick();
        } else {
          await readWithZxing();
        }
      } catch (err) {
        if (cancelled) return;
        setError(cameraErrorText(err, qr));
        setPhase('error');
      }
    };
    start();

    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(flashTimer);
      clearTimeout(graceTimer);
      controls?.stop();
      stopTracks(stream);
      if (videoEl) videoEl.srcObject = null;
      trackRef.current = null;
    };
  }, [mediaDevices, Detector, qr, hold]);

  const toggleTorch = async () => {
    const next = !torch.on;
    try {
      await trackRef.current?.applyConstraints({ advanced: [{ torch: next }] });
      setTorch((t) => ({ ...t, on: next }));
    } catch (_) {
      setTorch({ supported: false, on: false });
    }
  };

  return { videoRef, phase, error, torch, toggleTorch, flash, lastIsbn };
}
