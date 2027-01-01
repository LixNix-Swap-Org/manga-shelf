// "Mehrere Bände scannen": the camera stays open and every volume lands in a list, which is saved in one go after a look
// at the overview (hooks/useStackScan.js). The camera of the page runs here in the apps too, since ML Kit's window reads
// one barcode per opening; that window stays the way out when the page camera does not start.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { ArrowLeft, Camera, Keyboard, LoaderCircle, RotateCcw, ScanBarcode, User, X } from 'lucide-react';
import useDialogA11y from '../../hooks/useDialogA11y';
import useCameraScan from '../../hooks/useCameraScan';
import useStackScan from '../../hooks/useStackScan';
import CameraView, { pageDetector, pageMediaDevices, ROUND_BUTTON, TorchButton } from '../common/CameraView';
import { nativeScannerBridge, NATIVE_TEXTS, scanNative } from '../common/LiveScanner';
import { formatMoney } from '../../utils/format';
import { haptic } from '../../utils/haptics';
import { notify } from '../../utils/notify';
import { NO_BARCODE_TEXT, readBarcodePhoto } from '../../utils/barcodePhoto';
import { isIsbnBarcode, liveScanSupported, pickIsbnBarcode } from '../../utils/scanHelpers';
import { isOpenKind, stackTotals } from '../../utils/stackScan';
import { ownerOptions } from '../../utils/volumeHelpers';
import IsbnInput from './IsbnInput';
import ScanModeSwitch from './ScanModeSwitch';
import StackSummary from './StackSummary';
import { DiscardSheet, EntrySheet, OptionsSheet } from './StackSheets';
import { entryName, EntryNote, EntryRow } from './StackRows';
import { t, tn } from '../../i18n/index.js';

const isTyping = (el) => ['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName);

/** The page camera with the last volume over it; light and photo go to `tools`, the row of "Fertig" at the bottom. */
function StackCamera({ onDetected, onPhoto, onNative, onFailed, reading, tools, children }) {
  const camera = useCameraScan({
    onDetected, continuous: true, hold: true, mediaDevices: pageMediaDevices(), Detector: pageDetector()
  });
  const failed = camera.phase === 'error';
  useEffect(() => { if (failed) onFailed?.(); }, [failed]); // eslint-disable-line react-hooks/exhaustive-deps -- once per failure
  return (
    <>
      <div className="relative h-[30dvh] min-h-[9rem] short:h-auto short:flex-1 lg:h-72 overflow-hidden bg-black lg:rounded-2xl">
        <CameraView
          camera={camera}
          onPhoto={onPhoto}
          errorActions={onNative && (
            <button type="button" onClick={onNative} className="btn-primary flex items-center gap-2 px-5 py-3">
              <ScanBarcode className="w-4 h-4" aria-hidden="true" /> {t('Barcode scannen')}
            </button>
          )}
        />
        {children}
      </div>
      {tools && createPortal(
        <>
          <TorchButton camera={camera} />
          <button type="button" onClick={onPhoto} disabled={reading} className={`${ROUND_BUTTON} disabled:opacity-50`}>
            <Camera className="w-4 h-4" aria-hidden="true" /> {t('Foto')}
          </button>
        </>,
        tools
      )}
    </>
  );
}

/** Over plain HTTP the browser gives no live picture: photos and typed ISBNs fill the list the same way. */
function PhotoOnly({ onPhoto, reading, children }) {
  return (
    <div className="relative h-[30dvh] min-h-[9rem] short:h-auto short:flex-1 lg:h-72 flex flex-col items-center justify-center gap-3 p-4 pb-16 text-center bg-slate-900/60 lg:rounded-2xl">
      <p className="text-sm text-slate-300 max-w-xs">{t('Ohne HTTPS gibt es kein Live-Bild. Fotografiere die Barcodes einzeln oder tippe die ISBN ein.')}</p>
      <button type="button" onClick={onPhoto} disabled={reading} className="btn-primary flex items-center gap-2 text-sm min-h-[44px]">
        <Camera className="w-4 h-4" aria-hidden="true" /> {t('Foto aufnehmen')}
      </button>
      {children}
    </div>
  );
}

/** The last scan over the camera picture: what it was, what happens to it, and the way back. */
function LastScan({ last, items, onRemove }) {
  const item = last?.isbn ? items.find((i) => i.isbn === last.isbn) : null;
  if (!last || (last.isbn && !item)) return <p role="status" className="sr-only" />;
  return (
    <div role="status" className="absolute inset-x-3 bottom-3 flex items-center gap-3 rounded-xl border border-slate-700 bg-slate-950/90 px-3 py-2 text-left">
      {item ? (
        <span className="flex-1 min-w-0">
          <span className="block truncate text-sm font-semibold text-white">{entryName(item)}</span>
          {last.repeated ? <span className="text-xs text-slate-300">{t('Schon gescannt')}</span> : <EntryNote item={item} />}
        </span>
      ) : <span className="flex-1 text-sm text-amber-300">{last.message}</span>}
      {item && !last.repeated && (
        <button type="button" onClick={() => onRemove(item.isbn)} className="hit-44 shrink-0 text-sm font-semibold text-indigo-300 hover:text-indigo-200">
          {t('Rückgängig')}
        </button>
      )}
    </div>
  );
}

/** `onSingle` (absent without a live scanner) switches back to one volume at a time. */
export default function StackScanDialog({ user, people, shelves, mangas = [], readOnlySeries, shelfId = null, onClose, onSingle = null, onReopen, onSaved }) {
  const editable = useMemo(() => (Array.isArray(shelves) ? shelves : []).filter((s) => s.role !== 'viewer'), [shelves]);
  const scan = useStackScan({ user, people, readOnlySeries, shelfId, onSaved });
  const { items, options, saving } = scan;
  const [view, setView] = useState('scan');
  const [sheet, setSheet] = useState(null); // 'options', 'discard' or the ISBN of an entry
  const [reading, setReading] = useState(false);
  const [tools, setTools] = useState(null);
  // phones and tablets show the ISBN field on request, or at once when the camera does not start; a PC always has it
  const [typing, setTyping] = useState(false);
  const photoRef = useRef(null);
  const isbnRef = useRef(null);
  const listRef = useRef(null);
  const live = liveScanSupported();
  const native = nativeScannerBridge();

  // the shelf new series go to is the one the server would take: the chosen one, else the own default shelf
  const own = editable.filter((s) => s.role === 'owner');
  const shelf = editable.find((s) => String(s.id) === options.shelfId) || own.find((s) => s.is_default) || own[0] || editable.find((s) => s.is_default) || editable[0];
  const ownerChoices = useMemo(() => ownerOptions(people, user), [people, user]);
  const whoText = (ownerChoices.find((o) => o.value === options.who) || ownerChoices[0])?.text || t('Für mich');
  const optionText = [whoText, options.dated ? t('gekauft heute') : t('ohne Kaufdatum'), editable.length > 1 ? shelf?.name : ''].filter(Boolean).join(' · ');

  const ready = items.filter((item) => item.ready);
  const openCount = items.filter((item) => !item.ready && isOpenKind(item)).length;
  const pending = items.some((item) => item.kind === 'pending');
  const total = stackTotals(items).map((sum) => formatMoney(sum.total, sum.currency)).join(' + ');
  const sheetItem = sheet && items.find((item) => item.isbn === sheet);

  const close = () => {
    if (saving) return;
    if (items.length) {
      notify.info(tn('{n} gescannter Band ist noch nicht gespeichert.', '{n} gescannte Bände sind noch nicht gespeichert.', items.length), {
        duration: 10000, action: { label: t('Weiter scannen'), onClick: onReopen }
      });
    }
    onClose();
  };
  const dialogRef = useDialogA11y(true, { onClose: close });

  // a scan while a small dialog asks something would change the list behind it
  const detected = (isbn) => {
    if (!sheet && view === 'scan' && !saving) scan.add(isbn);
  };
  const newest = items[0]?.isbn;
  useEffect(() => { if (listRef.current) listRef.current.scrollTop = 0; }, [newest]);

  const openPhoto = () => photoRef.current?.click();
  const toggleTyping = () => {
    const next = !typing;
    flushSync(() => setTyping(next)); // the phone's keyboard opens only for a focus inside the tap
    if (next) isbnRef.current?.focus();
  };
  const handlePhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setReading(true);
    try {
      const code = await readBarcodePhoto(file);
      haptic(code ? 'success' : 'error', { sound: Boolean(code) });
      if (code) scan.add(code);
      else notify.error(t(NO_BARCODE_TEXT));
    } catch (err) {
      notify.error(t('Konnte Bild nicht analysieren: {reason}', { reason: err?.message || t('Unbekannter Fehler') }));
    } finally {
      setReading(false);
    }
  };
  const openNative = async () => {
    try {
      const barcodes = await scanNative(native);
      if (!barcodes.length) return;
      const isbn = String(pickIsbnBarcode(barcodes) || '').replace(/[^0-9X]/gi, '');
      if (isIsbnBarcode(isbn)) scan.add(isbn);
      else notify.error(t(NATIVE_TEXTS.noIsbn));
    } catch (err) {
      notify.error(err?.code ? err.message : t(NATIVE_TEXTS.failed));
    }
  };

  const save = async () => {
    if (await scan.commit(shelf?.id)) onClose();
  };

  const lastScan = <LastScan last={scan.last} items={items} onRemove={scan.remove} />;
  const saveLabel = ready.length ? tn('{n} Band speichern', '{n} Bände speichern', ready.length) : t('Speichern');

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('Mehrere Bände scannen')}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (view === 'summary') setView('scan');
          else close();
        } else if (/^\d$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && !isTyping(e.target)) {
          // a hand scanner types its digits wherever the focus is
          isbnRef.current?.focus();
        }
      }}
      className="fixed inset-0 z-[60] bg-slate-950 lg:bg-black/75 lg:backdrop-blur-sm text-white flex lg:items-center lg:justify-center lg:p-6 focus:outline-none"
      style={{
        paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)', paddingLeft: 'env(safe-area-inset-left)', paddingRight: 'env(safe-area-inset-right)'
      }}
    >
      <input ref={photoRef} type="file" accept="image/*" capture="environment" className="hidden" tabIndex={-1} aria-hidden="true" onChange={handlePhoto} />
      <div className="w-full h-full lg:h-[min(46rem,88dvh)] lg:max-w-5xl flex flex-col bg-slate-950 lg:rounded-3xl lg:border lg:border-slate-700/80 lg:shadow-2xl overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3">
          <p className="flex-1 min-w-0 text-sm font-bold flex items-center gap-2">
            <ScanBarcode className="w-5 h-5 text-indigo-300 shrink-0" aria-hidden="true" />
            <span className="truncate">{view === 'summary' ? t('Übersicht') : t('Mehrere Bände scannen')}</span>
          </p>
          {view === 'scan' && onSingle && <ScanModeSwitch mode="multi" onChange={onSingle} className="max-sm:hidden w-64" />}
          <button type="button" onClick={close} disabled={saving} className="w-11 h-11 -m-1 rounded-full flex items-center justify-center bg-white/10 hover:bg-white/20 disabled:opacity-50" aria-label={t('Scanner schließen')}>
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        {view === 'scan' && onSingle && <div className="sm:hidden px-4 pb-3 short:hidden"><ScanModeSwitch mode="multi" onChange={onSingle} /></div>}

        {view === 'summary' ? (
          <StackSummary items={items} total={total} whoText={whoText} options={options} onOpen={(item) => setSheet(item.isbn)} onDiscard={() => setSheet('discard')} />
        ) : (
          <div className="flex-1 min-h-0 flex flex-col short:grid short:grid-cols-2 lg:grid lg:grid-cols-2 lg:gap-5 lg:px-4">
            <div className="flex flex-col min-h-0">
              {live
                ? <StackCamera onDetected={detected} onPhoto={openPhoto} onNative={native && openNative} onFailed={() => setTyping(true)} reading={reading} tools={tools}>{lastScan}</StackCamera>
                : <PhotoOnly onPhoto={openPhoto} reading={reading}>{lastScan}</PhotoOnly>}
              <IsbnInput onSubmit={(value) => { detected(value); }} inputRef={isbnRef} handheld className={`px-4 pt-3 lg:px-0 ${live && !typing ? 'hidden lg:block' : ''}`} />
            </div>
            <div className="flex-1 min-h-0 flex flex-col px-4 lg:px-0 pt-3 short:pt-0 lg:pt-0">
              <button
                type="button"
                onClick={() => setSheet('options')}
                className="w-full flex items-center gap-2 min-h-[44px] px-3 rounded-xl border border-slate-800 bg-slate-900/60 text-left text-sm text-slate-300 hover:border-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
              >
                <User className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                <span className="flex-1 min-w-0 truncate">{optionText}</span>
                <span className="font-semibold text-indigo-300 shrink-0">{t('Ändern')}</span>
              </button>
              <div className="flex items-baseline justify-between gap-3 py-2.5">
                <h2 className="text-sm font-bold">{t('Eingescannt ({n})', { n: items.length })}</h2>
                <p className="text-xs text-slate-400 text-right">
                  {[ready.length ? tn('{n} bereit', '{n} bereit', ready.length) : '', total].filter(Boolean).join(' · ')}
                  {openCount > 0 && <span className="text-amber-300">{ready.length ? ' · ' : ''}{tn('{n} offen', '{n} offen', openCount)}</span>}
                </p>
              </div>
              <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-3">
                {items.length
                  ? <ul className="space-y-2">{items.map((item) => <EntryRow key={item.isbn} item={item} onOpen={(i) => setSheet(i.isbn)} />)}</ul>
                  : <p className="py-8 text-center text-sm text-slate-400">{t('Halte die Barcodes nacheinander in den Rahmen. Hier siehst du dann, was du eingescannt hast. Gespeichert wird erst am Ende.')}</p>}
              </div>
            </div>
          </div>
        )}

        <div className="px-4 py-3 border-t border-slate-800 space-y-2">
          {scan.saveError && <p role="alert" className="text-sm text-red-300">{scan.saveError}</p>}
          <div className="flex items-center gap-3 lg:justify-end">
            {view === 'summary' ? (
              <>
                <button type="button" onClick={() => setView('scan')} disabled={saving} className={`${ROUND_BUTTON} disabled:opacity-50`}>
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" /> {t('Weiter scannen')}
                </button>
                <button
                  type="button"
                  onClick={save}
                  disabled={saving || pending || !ready.length}
                  aria-busy={saving || undefined}
                  className="flex-1 lg:flex-none min-h-[44px] px-6 rounded-full bg-indigo-600 hover:bg-indigo-700 text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {(saving || pending) && <LoaderCircle className="w-4 h-4 animate-spin" aria-hidden="true" />}
                  {saveLabel}
                </button>
              </>
            ) : (
              <>
                <div ref={setTools} className="flex items-center gap-2 empty:hidden" />
                {live && (
                  <button type="button" onClick={toggleTyping} aria-pressed={typing} aria-label={t('ISBN eintippen')} title={t('ISBN eintippen')} className={`${ROUND_BUTTON} lg:hidden ${typing ? 'ring-1 ring-indigo-300' : ''}`}>
                    <Keyboard className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
                {items.some((item) => item.kind === 'offline') && (
                  <button type="button" onClick={scan.recheck} className={ROUND_BUTTON}>
                    <RotateCcw className="w-4 h-4" aria-hidden="true" /> {t('Erneut prüfen')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => (items.length ? setView('summary') : close())}
                  className="flex-1 lg:flex-none min-h-[44px] px-8 rounded-full bg-indigo-600 hover:bg-indigo-700 text-sm font-semibold"
                >
                  {t('Fertig')}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {sheet === 'options' && (
        <OptionsSheet options={{ ...options, shelfId: String(shelf?.id ?? '') }} setOptions={scan.setOptions} ownerChoices={ownerChoices} shelves={editable} onClose={() => setSheet(null)} />
      )}
      {sheet === 'discard' && (
        <DiscardSheet
          count={items.length}
          onClose={() => setSheet(null)}
          onDiscard={() => {
            scan.clear();
            onClose();
          }}
        />
      )}
      {sheetItem && <EntrySheet key={sheetItem.isbn} item={sheetItem} scan={scan} mangas={mangas} readOnlySeries={readOnlySeries} shelf={shelf} ownerChoices={ownerChoices} onClose={() => setSheet(null)} />}
    </div>
  );
}
