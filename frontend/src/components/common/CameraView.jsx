// What the barcode scanners show of the page camera (hooks/useCameraScan.js): the picture with the frame to aim at, the
// start and error states, and the torch button.
import { Camera, Flashlight, FlashlightOff, LoaderCircle } from 'lucide-react';
import { t as tr } from '../../i18n/index.js';

export const ROUND_BUTTON = 'min-h-[44px] px-4 rounded-full bg-white/10 hover:bg-white/20 flex items-center gap-2 text-sm whitespace-nowrap';

export const pageMediaDevices = () => (typeof navigator === 'undefined' ? undefined : navigator.mediaDevices);
export const pageDetector = () => (typeof window === 'undefined' ? undefined : window.BarcodeDetector);

export function ScanError({ text, onPhoto, children = null }) {
  return (
    <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center bg-slate-950/90">
      <p className="text-sm text-slate-200 max-w-sm">{text}</p>
      {children}
      {onPhoto && (
        <button type="button" onClick={onPhoto} className="btn-primary flex items-center gap-2 px-5 py-3">
          <Camera className="w-4 h-4" aria-hidden="true" /> {tr('Foto aufnehmen')}
        </button>
      )}
    </div>
  );
}

/** Shown only when the camera has a light that can be switched. */
export function TorchButton({ camera: { torch, toggleTorch } }) {
  if (!torch.supported) return null;
  const Icon = torch.on ? FlashlightOff : Flashlight;
  return (
    <button type="button" onClick={toggleTorch} aria-pressed={torch.on} className={ROUND_BUTTON}>
      <Icon className="w-4 h-4" aria-hidden="true" />
      {tr('Licht')}
    </button>
  );
}

/** Fills its positioned parent; `errorActions` stand above the photo button of the error state. */
export default function CameraView({ camera: { videoRef, phase, error, flash }, qr = false, onPhoto, errorActions = null }) {
  return (
    <>
      <video ref={videoRef} muted playsInline autoPlay className="absolute inset-0 w-full h-full object-cover" aria-hidden="true" />
      {phase !== 'error' && (
        <div aria-hidden="true" className="absolute inset-0 flex items-center justify-center pointer-events-none [container-type:size]">
          <div data-scan-guide className={`${qr ? 'w-[64%] max-w-xs supports-[width:1cqw]:w-[min(64cqw,20rem,75cqh)] aspect-square' : 'w-[78%] max-w-md supports-[width:1cqw]:w-[min(78cqw,28rem,150cqh)] aspect-[2/1]'} rounded-2xl border-4 transition-colors shadow-[0_0_0_9999px_rgba(0,0,0,0.45)] ${flash ? 'border-emerald-400' : 'border-white/80'}`} />
        </div>
      )}
      {phase === 'starting' && (
        <p role="status" className="absolute inset-x-0 bottom-6 flex items-center justify-center gap-2 text-sm text-slate-200">
          <LoaderCircle className="w-4 h-4 animate-spin" aria-hidden="true" /> {tr('Kamera wird gestartet…')}
        </p>
      )}
      {phase === 'error' && <ScanError text={error} onPhoto={onPhoto}>{errorActions}</ScanError>}
    </>
  );
}
