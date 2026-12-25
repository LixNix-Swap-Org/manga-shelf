// Opens "Mehrere Bände scannen" on the dashboard, or the scanner for one volume when "Einzeln" is tapped in it.
import { lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { liveScanSupported } from '../../utils/scanHelpers';
import ScanModeSwitch from './ScanModeSwitch';

const LiveScanner = lazy(() => import('../common/LiveScanner'));
const StackScanDialog = lazy(() => import('./StackScanDialog'));

/** `mode`: 'multi', 'one' or null (closed); setMode changes it. The other props go to StackScanDialog. */
export default function StackScan({ mode, setMode, onDetected, ...props }) {
  if (!mode) return null;
  const live = liveScanSupported() || Boolean(window.mangashelfNative?.plugins?.BarcodeScanner);
  const close = () => setMode(null);
  return createPortal(
    <Suspense fallback={null}>
      {mode === 'one'
        ? <LiveScanner onDetected={onDetected} onClose={close} modeSwitch={<ScanModeSwitch mode="one" onChange={setMode} />} />
        : <StackScanDialog {...props} onClose={close} onSingle={live ? setMode : null} onReopen={() => setMode('multi')} />}
    </Suspense>,
    document.body
  );
}
