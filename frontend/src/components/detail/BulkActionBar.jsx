import { useEffect, useRef, useState } from 'react';
import { BookCheck, BookX, Calendar, Check, CircleCheck, Coins, Handshake, ListChecks, Tag, Trash, Users, X } from 'lucide-react';
import { lendChoices, lendEntries } from './OwnerBadges';
import { currencySymbol, formatCount, formatNumber } from '../../utils/format';
import { localDateString } from '../../hooks/useVolumeActions';
import { t, tn } from '../../i18n/index.js';
import { rich } from '../../i18n/react.jsx';
import { statusLabel } from '../../utils/enumLabels.js';
import { askConfirm } from '../modals/askConfirm.jsx';

// i18n
export const BULK_STATUSES = ['Vorhanden', 'Fehlt', 'Vorbestellt', 'Erscheint bald', 'Bestellt'];
const READ_ONLY_ROLES = ['visitor', 'guest']; // i18n-ignore: role ids
const TILE = 'max-sm:flex-col max-sm:justify-center max-sm:gap-1 max-sm:min-w-0 max-sm:min-h-[48px] max-sm:px-0.5 max-sm:py-1 max-sm:hyphens-auto max-sm:[overflow-wrap:anywhere] max-sm:text-[11px] max-sm:leading-tight max-sm:whitespace-normal max-sm:text-center'
  + ' short:flex-col short:justify-center short:gap-0.5 short:min-w-0 short:min-h-[44px] short:px-0.5 short:py-1 short:text-[11px] short:leading-tight short:whitespace-normal short:text-center';
// one field with "Übernehmen" beside it, on phones as wide as the bar allows
const FIELD = 'input-field sm:text-xs py-2 !w-auto max-sm:flex-1 max-sm:min-w-0';
const ICON = 'w-3.5 h-3.5 max-sm:w-4 max-sm:h-4 shrink-0';
/** "…" after a word that opens a row of fields; the tiles have no room for it and show the open state by their border. */
const Dots = () => <span className="max-sm:hidden short:hidden" aria-hidden="true">…</span>;

/** Keyboard focus and anchor jumps stop above the sticky bar (and the phone's detail bar below it) while it is shown. */
function useScrollPaddingAbove(ref) {
  useEffect(() => {
    const bar = ref.current;
    const root = document.documentElement;
    if (!bar) return undefined;
    const apply = () => {
      const height = Math.ceil(bar.getBoundingClientRect().height);
      root.style.setProperty('scroll-padding-bottom', `calc(${height}px + 0.75rem + 5.5rem + env(safe-area-inset-bottom))`);
    };
    apply();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(apply) : null;
    observer?.observe(bar);
    return () => {
      observer?.disconnect();
      root.style.removeProperty('scroll-padding-bottom');
    };
  }, [ref]);
}

/**
 * The question before a bulk status change that takes owned volumes out of "Vorhanden": the change removes their
 * copies with prices, dates, conditions and lendings (trg_volumes_copies_status); the undo brings them back. Null when
 * nothing of that would go (the same rule as statusLossText in the volume editor).
 */
export const bulkStatusLossText = (status, volumes) => {
  if (!status || status === 'Vorhanden') return null; // i18n-ignore: stored status value
  const filled = (v) => v !== null && v !== undefined && v !== '';
  const losing = (Array.isArray(volumes) ? volumes : []).filter((v) => v?.status === 'Vorhanden' // i18n-ignore: stored status value
    && (Array.isArray(v.copies) ? v.copies : []).some((c) => c.owner_user_id != null || filled(c.price) || filled(c.purchase_date) || filled(c.condition) || filled(c.lent_to)));
  if (losing.length === 0) return null;
  return tn(
    '{n} ausgewählter Band ist im Besitz: Sein Exemplar wird entfernt, mit Besitzer, Kaufpreis, Kaufdatum, Zustand und Ausleihe. Direkt danach lässt sich das 30 Sekunden lang rückgängig machen.',
    '{n} ausgewählte Bände sind im Besitz: Ihre Exemplare werden entfernt, mit Besitzern, Kaufpreisen, Kaufdaten, Zustand und Ausleihen. Direkt danach lässt sich das 30 Sekunden lang rückgängig machen.',
    losing.length
  );
};

export const bulkDeleteConfirmText = (count) => t('{count} wirklich löschen? Der Lesestatus aller Benutzer für diese Bände wird ebenfalls gelöscht. Direkt danach lässt sich das noch rückgängig machen.', { count: formatCount(count, 'Band', 'Bände') });

// Sticky bar of the selection mode: a button's request goes to onApply(change, doneText); doneText is translated here and
// handleBulkEdit shows it as given. `readerId` is the reader whose "Gelesen" state changes (the selected reader when allowed).
export default function BulkActionBar({
  count, visibleCount, allVisibleSelected, onSelectAllVisible, onClear, onClose, onApply, busy = false, userId, readerId, currency = 'EUR',
  people = [], user = null, selectedVolumes = [], lendRecent = null, lendPeople = null,
  confirmDelete = (text) => askConfirm(text, { confirmLabel: t('Löschen') }),
  confirmStatus = (text) => askConfirm(text, { title: t('Status ändern'), confirmLabel: t('Trotzdem speichern') })
}) {
  const barRef = useRef(null);
  useScrollPaddingAbove(barRef);
  const [panel, setPanel] = useState(null);
  const [status, setStatus] = useState('Vorhanden'); // i18n-ignore: stored status value
  const [price, setPrice] = useState('');
  const [date, setDate] = useState(() => localDateString());
  const ownerMembers = user?.role === 'admin' && Array.isArray(people)
    ? people
      .filter((p) => !READ_ONLY_ROLES.includes(p.role))
      .map((p) => ({ id: Number(p.user_id ?? p.id), name: p.display_name || p.username }))
      .filter((p) => Number.isInteger(p.id) && p.id > 0)
    : [];
  const canBulkOwners = ownerMembers.some((p) => p.id !== Number(user?.id));
  const defaultOwnerTarget = ownerMembers.find((p) => p.id !== Number(user?.id))?.id ?? ownerMembers[0]?.id ?? '';
  const [ownerTargetId, setOwnerTargetId] = useState('');
  const [ownerAction, setOwnerAction] = useState('only'); // i18n-ignore: action id
  const selectedOwner = ownerMembers.find((p) => p.id === Number(ownerTargetId)) || ownerMembers.find((p) => p.id === defaultOwnerTarget) || null;
  const disabled = busy || count === 0;
  const reader = readerId ?? userId;
  // "Verleihen…": the user's own free copy of each selected volume to one person (POST /api/volumes/bulk { lend }); the
  // person lent to last is picked already (useLendRecent), the others follow as in the owner menu (`lendPeople`: the
  // accounts the user may see on a shelf with one person, else the shelf's people)
  const { entries: lendTargets, quick: lastLend } = lendRecent
    ? lendEntries({ userId, people: lendPeople ?? people, recent: lendRecent })
    : { entries: [], quick: null };
  const [lendKey, setLendKey] = useState(null);
  const [lendOther, setLendOther] = useState('');
  const lendable = selectedVolumes.filter((v) => lendChoices(v, userId)?.free).length;
  const lendSkipped = Math.max(0, count - lendable);
  const pickedKey = lendKey ?? lastLend?.key ?? lendTargets[0]?.key ?? 'other';
  const pickedLend = pickedKey === 'other'
    ? (lendOther.trim() ? { name: lendOther.trim(), lent: { name: lendOther.trim() } } : null)
    : lendTargets.find((e) => e.key === pickedKey) || null;

  const apply = async (change, text) => {
    const ok = await onApply(change, text);
    if (ok) setPanel(null);
  };
  const togglePanel = (name) => setPanel((p) => (p === name ? null : name));
  const submitOwners = (e) => {
    e.preventDefault();
    if (!selectedOwner) return;
    const targetId = selectedOwner.id;
    if (ownerAction === 'only') {
      const remove = ownerMembers.filter((p) => p.id !== targetId).map((p) => p.id);
      apply(
        { owners: { add: [targetId], ...(remove.length > 0 ? { remove } : {}) }, set: { purchase_date: localDateString() } },
        t('Besitzer: {names}', { names: selectedOwner.name })
      );
    } else if (ownerAction === 'add') {
      apply(
        { owners: { add: [targetId] }, set: { purchase_date: localDateString() } },
        t('{name} als Besitzer eingetragen', { name: selectedOwner.name })
      );
    } else if (ownerAction === 'remove') {
      apply(
        { owners: { remove: [targetId] } },
        t('{name} besitzt den Band nicht mehr', { name: selectedOwner.name })
      );
    }
  };
  const submitStatus = async (e) => {
    e.preventDefault();
    const loss = bulkStatusLossText(status, selectedVolumes);
    if (loss && !(await confirmStatus(loss))) return;
    apply({ set: { status } }, t('auf „{status}“ gesetzt', { status: statusLabel(status) }));
  };
  const submitLend = async (e) => {
    e.preventDefault();
    if (!pickedLend || lendable === 0) return;
    const ok = await onApply({ lend: pickedLend.lent }, t('an {name} verliehen', { name: pickedLend.name }));
    if (ok) {
      setPanel(null);
      setLendKey(null);
      setLendOther('');
      lendRecent?.refresh?.();
    }
  };
  const remove = async () => {
    if (await confirmDelete(bulkDeleteConfirmText(count))) apply({ delete: true }, t('gelöscht'));
  };

  const button = 'btn-secondary text-xs py-2 px-3 min-h-[40px] flex shrink-0 items-center gap-1.5 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed';
  // phones and short screens show every action at once: the icon over a short word, five to a row (phones) or all in one
  const action = `${button} ${TILE}`;
  const panelButton = (name) => `${action} ${panel === name ? '!border-brand-400 text-white' : ''}`;

  return (
    <div
      ref={barRef}
      id="bulk-action-bar"
      role="region"
      aria-label={t('Sammelbearbeitung')}
      className="sticky bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-30 my-4 p-3 rounded-2xl border border-brand-500/50 bg-slate-950/95 backdrop-blur shadow-2xl shadow-brand-950/40 space-y-3 max-sm:space-y-2 short:space-y-2 max-sm:w-[calc(100vw-1rem)] max-sm:ml-[calc(50%-50vw+0.5rem)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 max-sm:flex-nowrap">
        <p className="min-w-0 text-sm max-sm:text-xs max-sm:leading-tight font-bold text-white flex items-center gap-2" aria-live="polite">
          <ListChecks className="w-4 h-4 text-brand-400 max-sm:hidden" aria-hidden="true" />
          {count === 0 ? t('Keine Bände ausgewählt') : t('{count} ausgewählt', { count: formatCount(count, 'Band', 'Bände') })}
        </p>
        <div className="flex flex-wrap items-center gap-2 max-sm:shrink-0 max-sm:flex-nowrap">
          <button
            type="button"
            id="btn-bulk-select-visible"
            onClick={allVisibleSelected ? onClear : onSelectAllVisible}
            disabled={busy || visibleCount === 0}
            className={`${button} max-sm:px-2.5`}
          >
            <CircleCheck className="w-3.5 h-3.5" aria-hidden="true" />
            {allVisibleSelected
              ? t('Auswahl aufheben')
              : <span>{rich('Alle {visible} ({count})', { visible: <span className="max-sm:hidden">{t('sichtbaren')}</span>, count: visibleCount })}</span>}
          </button>
          <button type="button" onClick={onClose} className={`${button} max-sm:px-2.5`} aria-label={t('Auswahl beenden')} title={t('Auswahl beenden')}>
            <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" aria-hidden="true" /> <span className="max-sm:hidden">{t('Fertig')}</span>
          </button>
        </div>
      </div>

      {count === 0 && <p className="text-xs text-slate-300 sm:hidden short:block">{t('Tippe die Bände an, die du ändern willst.')}</p>}
      <div data-bulk-actions className={`${count === 0 ? 'max-sm:!hidden short:!hidden' : ''} flex flex-wrap items-center gap-2 max-sm:grid max-sm:grid-cols-5 max-sm:gap-1.5 max-sm:items-stretch short:grid short:grid-flow-col short:auto-cols-fr short:gap-1.5 short:items-stretch`}>
        <button
          type="button"
          id="btn-bulk-owned"
          disabled={disabled}
          title={t('Dich als Besitzer eintragen')}
          onClick={() => apply({ owners: { add: [userId] }, set: { purchase_date: localDateString() } }, t('als „Im Besitz“ (du) markiert'))}
          className={`${action} !text-emerald-300 !border-emerald-500/40`}
        >
          <Check className={ICON} aria-hidden="true" /> {t('Im Besitz')}
        </button>
        <button type="button" disabled={disabled} onClick={() => apply({ read: { read: true, user_id: reader } }, t('als gelesen markiert'))} className={action}>
          <BookCheck className={ICON} aria-hidden="true" /> {t('Gelesen')}
        </button>
        <button type="button" disabled={disabled} onClick={() => apply({ read: { read: false, user_id: reader } }, t('als ungelesen markiert'))} className={action}>
          <BookX className={ICON} aria-hidden="true" /> {t('Ungelesen')}
        </button>
        <button type="button" disabled={disabled} aria-expanded={panel === 'status'} onClick={() => togglePanel('status')} className={panelButton('status')}>
          <Tag className={ICON} aria-hidden="true" /> <span>{t('Status')}<Dots /></span>
        </button>
        <button type="button" disabled={disabled} aria-expanded={panel === 'price'} onClick={() => togglePanel('price')} className={panelButton('price')}>
          <Coins className={ICON} aria-hidden="true" /> <span>{t('Preis')}<Dots /></span>
        </button>
        <button type="button" disabled={disabled} aria-expanded={panel === 'date'} onClick={() => togglePanel('date')} className={panelButton('date')}>
          <Calendar className={ICON} aria-hidden="true" /> <span>{t('Kaufdatum')}<Dots /></span>
        </button>
        {lendRecent && (
          <button type="button" id="btn-bulk-lend" disabled={disabled} aria-expanded={panel === 'lend'} onClick={() => togglePanel('lend')} className={panelButton('lend')}>
            <Handshake className={`${ICON} text-violet-300`} aria-hidden="true" /> <span>{t('Verleihen')}<Dots /></span>
          </button>
        )}
        {canBulkOwners && (
          <button type="button" disabled={disabled} aria-expanded={panel === 'owners'} onClick={() => togglePanel('owners')} className={panelButton('owners')}>
            <Users className={ICON} aria-hidden="true" /> <span>{t('Besitzer')}<Dots /></span>
          </button>
        )}
        <button type="button" id="btn-bulk-delete" disabled={disabled} onClick={remove} className={`${action} !text-rose-300 !border-rose-800/60 max-sm:col-start-5`}>
          <Trash className={ICON} aria-hidden="true" /> {t('Löschen')}
        </button>
      </div>

      {panel === 'owners' && canBulkOwners && selectedOwner && (
        <form className="flex flex-wrap items-center gap-2" onSubmit={submitOwners}>
          <label htmlFor="bulk-owner" className="text-xs text-slate-400">{t('Für wen?')}</label>
          <select
            id="bulk-owner"
            value={selectedOwner.id}
            onChange={(e) => setOwnerTargetId(Number(e.target.value))}
            className="input-field text-base sm:text-xs py-2 w-auto"
          >
            {ownerMembers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === Number(user?.id) ? t('Für mich') : t('Für {name}', { name: p.name })}
              </option>
            ))}
          </select>
          <select
            id="bulk-owner-action"
            aria-label={t('Besitzer')}
            value={ownerAction}
            onChange={(e) => setOwnerAction(e.target.value)}
            className="input-field text-base sm:text-xs py-2 w-auto"
          >
            <option value="only">{t('Nur diese Person')}</option>
            <option value="add">{t('Hinzufügen')}</option>
            <option value="remove">{t('Entfernen')}</option>
          </select>
          <button type="submit" disabled={disabled} className="btn-primary text-xs py-2 px-3 disabled:opacity-40">{t('Übernehmen')}</button>
        </form>
      )}
      {panel === 'lend' && lendRecent && (
        <form className="flex flex-wrap items-center gap-2" onSubmit={submitLend} data-bulk-lend>
          <span id="bulk-lend-label" className="text-xs text-slate-400">{t('An wen?')}</span>
          <div role="group" aria-labelledby="bulk-lend-label" className="flex flex-wrap items-center gap-2">
            {lendTargets.map((entry) => {
              const on = pickedKey === entry.key;
              return (
                <button
                  key={entry.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setLendKey(entry.key)}
                  className={`min-h-[40px] sm:min-h-[36px] px-3 rounded-full border text-sm sm:text-xs inline-flex items-center gap-1.5 transition-colors ${
                    on ? 'border-violet-500/60 bg-violet-500/20 text-violet-50 font-semibold' : 'border-slate-700 bg-slate-950/70 text-slate-200 hover:bg-slate-800'}`}
                >
                  {on && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                  {entry.name}
                  {entry.tag === 'last' && <span className="text-[11px] font-normal text-violet-300">{t('zuletzt')}</span>}
                </button>
              );
            })}
            <button
              type="button"
              aria-pressed={pickedKey === 'other'}
              onClick={() => setLendKey('other')}
              className={`min-h-[40px] sm:min-h-[36px] px-3 rounded-full border text-sm sm:text-xs transition-colors ${
                pickedKey === 'other' ? 'border-violet-500/60 bg-violet-500/20 text-violet-50 font-semibold' : 'border-slate-700 bg-slate-950/70 text-slate-300 hover:bg-slate-800'}`}
            >
              {t('Andere …')}
            </button>
            {pickedKey === 'other' && (
              <input
                type="text"
                autoFocus
                maxLength={64}
                aria-label={t('Name')}
                placeholder={t('Name')}
                value={lendOther}
                onChange={(e) => setLendOther(e.target.value)}
                className="input-field text-base sm:text-xs py-2 w-40"
              />
            )}
          </div>
          {lendSkipped > 0 && (
            <p className="w-full text-xs text-slate-400" data-bulk-lend-skipped>
              {lendable === 0
                ? t('Keiner der ausgewählten Bände hat ein freies Exemplar von dir.')
                : tn('{n} Band gehört dir nicht oder ist schon verliehen und wird übersprungen.', '{n} Bände gehören dir nicht oder sind schon verliehen und werden übersprungen.', lendSkipped)}
            </p>
          )}
          <button
            type="submit"
            disabled={disabled || lendable === 0 || !pickedLend}
            className="min-h-[40px] px-4 rounded-xl border border-violet-500/60 bg-violet-700 hover:bg-violet-800 text-white text-sm sm:text-xs font-bold disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {pickedLend && lendable > 0
              ? tn('{n} Band an {name} verleihen', '{n} Bände an {name} verleihen', lendable, { name: pickedLend.name })
              : t('Verleihen')}
          </button>
        </form>
      )}
      {panel === 'status' && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={submitStatus}
        >
          <label htmlFor="bulk-status" className="text-xs text-slate-400 max-sm:w-full">{t('Neuer Status')}</label>
          <select id="bulk-status" value={status} onChange={(e) => setStatus(e.target.value)} className={`text-base ${FIELD}`}>
            {BULK_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>
          <button type="submit" disabled={disabled} className="btn-primary text-xs py-2 px-3 disabled:opacity-40">{t('Übernehmen')}</button>
        </form>
      )}
      {panel === 'price' && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => { e.preventDefault(); apply({ set: { price: price.trim() } }, price.trim() ? t('mit Preis {price} {symbol} gespeichert', { price: price.trim(), symbol: currencySymbol(currency) }) : t('ohne Preis gespeichert')); }}
        >
          <label htmlFor="bulk-price" className="text-xs text-slate-400 max-sm:w-full">{t('Preis in {symbol}', { symbol: currencySymbol(currency) })}</label>
          <input id="bulk-price" type="text" inputMode="decimal" placeholder={formatNumber(7.5, 2, { fixed: true })} value={price} onChange={(e) => setPrice(e.target.value)} className={`text-base ${FIELD} sm:!w-28`} />
          <button type="submit" disabled={disabled} className="btn-primary text-xs py-2 px-3 disabled:opacity-40">{t('Übernehmen')}</button>
        </form>
      )}
      {panel === 'date' && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => { e.preventDefault(); apply({ set: { purchase_date: date } }, date ? t('mit neuem Kaufdatum gespeichert') : t('ohne Kaufdatum gespeichert')); }}
        >
          <label htmlFor="bulk-date" className="text-xs text-slate-400 max-sm:w-full">{t('Kaufdatum')}</label>
          <input id="bulk-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`text-base ${FIELD}`} />
          <button type="submit" disabled={disabled} className="btn-primary text-xs py-2 px-3 disabled:opacity-40">{t('Übernehmen')}</button>
        </form>
      )}
    </div>
  );
}
