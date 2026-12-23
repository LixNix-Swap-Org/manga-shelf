import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, Copy, Keyboard, Pencil, Plus, Trash2 } from 'lucide-react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { askConfirm } from '../modals/askConfirm';
import { formatDate } from '../../utils/format';
import { languageName } from '../../utils/editions';
import { t, tc, tn } from '../../i18n/index.js';
import CardPicture from './CardPicture';
import MissingDialog from './MissingDialog';
import usePriceLoader from './usePriceLoader';
import { cardName, euro, setName } from './cardLabels';

export const chip = (active) => `text-xs px-3 py-1.5 [@media(pointer:coarse)]:py-2.5 rounded-full border whitespace-nowrap shrink-0 ${active ? 'bg-brand-600/30 border-brand-500/60 text-white' : 'border-slate-700 text-slate-300 hover:text-white'}`;

export function Tile({ label, value, tone = 'text-white' }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-2.5 sm:px-4 py-2 min-w-0">
      <p className="text-[11px] sm:text-xs text-slate-400 font-medium">{label}</p>
      <p className={`text-sm min-[400px]:text-base sm:text-xl font-bold font-mono whitespace-nowrap ${tone}`}>{value}</p>
    </div>
  );
}

export function Progress({ have, total, done, className = '' }) {
  return (
    <span className={`block h-1.5 rounded-full bg-slate-800 overflow-hidden ${className}`} aria-hidden="true">
      <span className={`block h-full rounded-full ${done ? 'bg-emerald-400' : 'bg-sky-500'}`} style={{ width: `${total ? Math.min(100, (have / total) * 100) : 0}%` }} />
    </span>
  );
}

/** One card of a grid: the picture opens it, "+" enters one at once. */
export function CardTile({ card, onOpen, onAdd = null, busy = false, note = null }) {
  const missing = !card.have;
  const name = cardName(card);
  return (
    <li className="min-w-0">
      <div className="relative">
        <button type="button" onClick={() => onOpen(card)} className="block w-full rounded-lg text-left" aria-label={[card.number, name, missing ? t('fehlt') : `${card.have}×`].filter(Boolean).join(', ')}>
          <CardPicture card={card} missing={missing} className="text-lg sm:text-xl" />
        </button>
        {card.have > 1 && <span className="pointer-events-none absolute top-1 right-1 text-[11px] font-bold font-mono px-1.5 py-0.5 rounded-full bg-sky-300 text-slate-950">{card.have}×</span>}
        {card.graded && <span className="pointer-events-none absolute top-1 left-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md border border-amber-500/60 bg-slate-950/85 text-amber-200">{t('Bewertet')}</span>}
        {missing && onAdd && (
          <button type="button" disabled={busy} onClick={() => onAdd(card)} aria-label={t('{name} eintragen', { name })} className="absolute bottom-1.5 right-1.5 w-9 h-9 rounded-full border border-slate-600 bg-slate-800/95 text-white flex items-center justify-center hover:bg-slate-700 disabled:opacity-50">
            <Plus className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>
      <p className={`mt-1.5 text-xs font-semibold truncate ${missing ? 'text-slate-400' : 'text-white'}`} title={name}>{name}</p>
      <p className="text-[11px] text-slate-400 truncate"><span className="font-mono">{card.number}</span>{card.number && ' · '}{note || (missing ? t('fehlt') : card.value > 0 ? <span className="font-mono">{euro(card.value)}</span> : card.price_unclear ? t('Preis unklar') : t('ohne Preis'))}</p>
    </li>
  );
}

export const GRID = 'grid grid-cols-3 min-[400px]:grid-cols-4 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10 gap-x-2.5 gap-y-4 sm:gap-x-3';

/**
 * One set (wireframe board 2): progress, filters, the cards in the order of their numbers. `detail` comes from the parent,
 * `reload` loads it again; missing prices are fetched while it is open.
 */
export default function CardSetView({ detail, reload, canEdit, online = true, onBack, onOpenCard, onAddCard, onQuick, onOwnCard, onEditSet, onRemoved, editable, shelfId, busyCard }) {
  const { set, cards } = detail;
  const [show, setShow] = useState('all');
  const [extras, setExtras] = useState(false);
  const [missingOpen, setMissingOpen] = useState(false);
  const pending = usePriceLoader(set.id, detail.pending, { enabled: online, onStep: reload });
  useEffect(() => { setShow('all'); setExtras(false); }, [set.id]);

  // an extra card someone has always shows
  const base = useMemo(() => cards.filter((c) => extras || !c.extra || c.own || c.have), [cards, extras]);
  const groups = useMemo(() => ({ all: base, have: base.filter((c) => c.have), missing: base.filter((c) => !c.have), double: base.filter((c) => c.have > 1) }), [base]);
  const shown = groups[show];
  // the extra cards of the list, not the own ones
  const listedExtras = cards.some((c) => c.extra && !c.own);

  const remove = async () => {
    const pieces = set.copies;
    const ok = await askConfirm(
      pieces ? tn('Darin ist {n} Karte eingetragen. Sie wird mit dem Set gelöscht, auch wenn sie jemand anderem im Regal gehört.', 'Darin sind {n} Karten eingetragen. Sie werden mit dem Set gelöscht, auch die der anderen im Regal.', pieces) : set.own ? t('Das Set und seine Karten werden gelöscht.') : t('Du kannst es jederzeit wieder hinzufügen.'),
      { title: t('„{name}“ entfernen?', { name: setName(set) }), confirmLabel: t('Entfernen') }
    );
    if (!ok) return;
    try {
      await api.del(`/api/cards/sets/${set.id}?force=1${shelfId ? `&shelf_id=${shelfId}` : ''}`);
      notify.success(t('{name} entfernt', { name: setName(set) }));
      onRemoved();
    } catch (err) {
      notify.error(err);
    }
  };

  const mayEdit = canEdit && editable;
  return (
    <section aria-labelledby="card-set-heading" className="pb-6">
      <div className="glass-panel rounded-2xl border border-slate-800 p-3 sm:p-5 mb-4">
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={onBack} aria-label={t('Zurück zu allen Sets')} className="btn-secondary w-11 h-11 !p-0 flex items-center justify-center shrink-0"><ChevronLeft className="w-5 h-5" aria-hidden="true" /></button>
          <div className="min-w-0 flex-1 basis-40">
            <h2 id="card-set-heading" className="text-lg sm:text-xl font-bold text-white break-words" lang={set.lang === 'ja' ? 'ja' : undefined}>{setName(set)}</h2>
            <p className="text-xs text-slate-400">{[!set.loose && set.game, set.lang === 'ja' && set.code, set.lang === 'ja' && languageName('ja'), set.release_date && formatDate(set.release_date)].filter(Boolean).join(', ')}</p>
          </div>
          <div className="flex gap-2 w-full sm:w-auto [&>*]:flex-1 sm:[&>*]:flex-none">
            <Tile label={tc('trading', 'Karten')} value={set.loose ? set.have : t('{have} von {total}', { have: set.have, total: set.total })} />
            {(listedExtras || set.have_extra > 0) && <Tile label={t('Extra-Karten')} value={t('{have} von {total}', { have: set.have_extra, total: set.extra_total })} />}
            <Tile label={t('Wert ungefähr')} value={euro(set.value) || '0 €'} tone="text-emerald-300" />
          </div>
        </div>
        {!set.loose && <Progress have={set.have} total={set.total} done={set.complete} className="mt-3 sm:mt-4" />}
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div role="group" aria-label={t('Karten filtern')} className="flex flex-wrap gap-1.5">
          {[['all', t('Alle')], ['have', t('Vorhanden')], ['missing', t('Fehlt')], ['double', t('Doppelt')]].map(([id, text]) => (
            <button key={id} type="button" aria-pressed={show === id} onClick={() => setShow(id)} className={chip(show === id)}>{text} <span className="font-mono text-slate-400">{groups[id].length}</span></button>
          ))}
          {listedExtras && <button type="button" aria-pressed={extras} onClick={() => setExtras(!extras)} className={chip(extras)}>{t('Mit Extra-Karten')}</button>}
        </div>
        <div className="flex gap-2 w-full sm:w-auto sm:ml-auto">
          {!set.loose && cards.length > 0 && <button type="button" onClick={() => setMissingOpen(true)} className="btn-secondary text-xs px-2 sm:px-3 py-2.5 sm:py-2 flex-1 sm:flex-none whitespace-nowrap flex items-center justify-center gap-1.5"><Copy className="w-4 h-4 hidden sm:block" aria-hidden="true" /> {t('Fehlliste')}</button>}
          {mayEdit && <button type="button" onClick={onOwnCard} className="btn-secondary text-xs px-2 sm:px-3 py-2.5 sm:py-2 flex-1 sm:flex-none whitespace-nowrap flex items-center justify-center gap-1.5"><Plus className="w-4 h-4 hidden sm:block" aria-hidden="true" /> {t('Eigene Karte')}</button>}
          {mayEdit && !set.loose && cards.length > 0 && <button id="btn-card-quick" type="button" onClick={onQuick} className="btn-primary text-xs px-2 sm:px-3 py-2.5 sm:py-2 flex-1 sm:flex-none whitespace-nowrap flex items-center justify-center gap-1.5"><Keyboard className="w-4 h-4 hidden sm:block" aria-hidden="true" /> {t('Schnell eintragen')}</button>}
        </div>
      </div>

      {pending > 0 && <p role="status" className="text-xs text-slate-400 mb-3">{tn('Preise werden geladen, noch {n} Karte', 'Preise werden geladen, noch {n} Karten', pending)}</p>}
      {!cards.length && (
        <p className="text-sm text-slate-300 border border-dashed border-slate-700 rounded-2xl p-6 text-center">
          {set.own ? t('Hier ist noch keine Karte. Leg mit „Eigene Karte“ die erste an.') : t('Für dieses Set hat die Kartendatenbank noch keine Liste. Du kannst seine Karten als eigene Karten eintragen.')}
        </p>
      )}
      {cards.length > 0 && !shown.length && <p className="text-sm text-slate-400">{t('Keine Karte für diese Auswahl.')}</p>}
      {shown.length > 0 && (
        <ul id="card-grid" className={GRID}>
          {shown.map((card) => <CardTile key={card.id} card={card} onOpen={onOpenCard} onAdd={mayEdit ? onAddCard : null} busy={busyCard === card.id} />)}
        </ul>
      )}
      <p className="text-xs text-slate-400 mt-6">{set.own ? t('Eigene Karten zählen mit dem Wert, den du selbst einträgst.') : t('Wert: Trendpreis von Cardmarket über TCGdex, einmal am Tag aktualisiert. Zustand und Sprache sind darin nicht eingerechnet.')}</p>
      {mayEdit && (
        <div className="flex flex-wrap gap-2 mt-3">
          {set.own && <button type="button" onClick={onEditSet} className="btn-secondary text-xs px-3 py-2 flex items-center gap-1.5"><Pencil className="w-4 h-4" aria-hidden="true" /> {t('Set bearbeiten')}</button>}
          <button type="button" onClick={remove} className="btn-secondary text-xs px-3 py-2 flex items-center gap-1.5 text-rose-200 border-rose-500/40"><Trash2 className="w-4 h-4" aria-hidden="true" /> {t('Set entfernen')}</button>
        </div>
      )}
      {missingOpen && <MissingDialog detail={detail} extras={extras} pending={pending} onClose={() => setMissingOpen(false)} />}
    </section>
  );
}
