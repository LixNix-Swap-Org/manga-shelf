import { useId } from 'react';
import { createPortal } from 'react-dom';
import useDialogA11y, { afterDialogEntriesDropped } from '../../hooks/useDialogA11y';
import { t } from '../../i18n/index.js';

const MENU_WIDTH = 288;

/**
 * The menu of a series: a sheet from the bottom edge on phones, with `anchor` (the box of its button) a small menu below that
 * button. `items`: `{ id, menuText, Icon, onSelect, danger, now }`.
 * An item runs once the sheet and its history entry are gone (it may open a dialog or leave the page); `now` runs it
 * inside the tap instead, which the browser asks for before it opens a file picker.
 */
export default function SeriesMenuSheet({ title, items, onClose, anchor = null }) {
  const titleId = useId();
  const sheetRef = useDialogA11y(true, { onClose });
  const choose = (item) => {
    if (item.now) item.onSelect();
    onClose();
    if (!item.now) afterDialogEntriesDropped(item.onSelect);
  };
  return createPortal(
    <div
      ref={sheetRef}
      id="series-menu"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className={`outline-none fixed inset-0 z-[60] animate-fade-in ${anchor ? '' : 'flex items-end bg-black/70'}`}
    >
      <div
        style={anchor ? { top: anchor.bottom + 8, left: Math.max(8, anchor.right - MENU_WIDTH), width: MENU_WIDTH, maxHeight: `calc(100vh - ${anchor.bottom + 24}px)` } : undefined}
        className={anchor
          ? 'absolute overflow-y-auto overscroll-contain rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl p-2'
          : 'w-full max-h-[85vh] overflow-y-auto overscroll-contain rounded-t-3xl border-t border-slate-700 bg-slate-900 shadow-2xl px-3 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]'}
      >
        <h2 id={titleId} className={anchor ? 'sr-only' : 'px-3 pb-2 text-base font-bold text-white break-words [overflow-wrap:anywhere]'}>{title}</h2>
        <ul>
          {items.map((item) => (
            <li key={item.id} className={item.danger ? 'mt-1 pt-1 border-t border-slate-800' : undefined}>
              <button
                type="button"
                id={item.id}
                onClick={() => choose(item)}
                className={`w-full ${anchor ? 'min-h-[42px]' : 'min-h-[48px]'} px-3 rounded-xl flex items-center gap-3 text-left text-sm font-semibold hover:bg-slate-800/70 ${item.danger ? 'text-red-300' : 'text-slate-100'}`}
              >
                <item.Icon className={`w-5 h-5 shrink-0 ${item.danger ? '' : 'text-slate-400'}`} aria-hidden="true" />
                {item.menuText}
              </button>
            </li>
          ))}
          {!anchor && <li className="mt-1 pt-1 border-t border-slate-800">
            <button type="button" onClick={onClose} className="w-full min-h-[48px] px-3 rounded-xl text-sm font-semibold text-slate-400 hover:bg-slate-800/70">
              {t('Abbrechen')}
            </button>
          </li>}
        </ul>
      </div>
    </div>,
    document.body
  );
}
