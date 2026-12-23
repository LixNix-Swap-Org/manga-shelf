import { useMemo, useState } from 'react';
import { Copy } from 'lucide-react';
import { notify } from '../../utils/notify';
import { shareText } from '../../utils/shareList';
import { t, tn } from '../../i18n/index.js';
import CardFrame from './CardFrame';
import CardPicture from './CardPicture';
import { cardName, euro, missingText, setName } from './cardLabels';

const chip = (active) => `text-xs px-3 py-1.5 [@media(pointer:coarse)]:py-2.5 rounded-full border ${active ? 'bg-brand-600/30 border-brand-500/60 text-white' : 'border-slate-700 text-slate-300 hover:text-white'}`;

/** What a set still lacks (wireframe board 6), by price or number, with the extra cards when wanted, and as text. */
export default function MissingDialog({ detail, extras, pending, onClose }) {
  const [sort, setSort] = useState('price');
  const [withExtras, setWithExtras] = useState(extras);
  const missing = useMemo(() => {
    const list = detail.cards.filter((c) => !c.have && (withExtras || !c.extra));
    return sort === 'price' ? [...list].sort((a, b) => (b.price ?? -1) - (a.price ?? -1) || a.position - b.position) : list;
  }, [detail, sort, withExtras]);
  const total = missing.reduce((sum, c) => sum + (c.price || 0), 0);
  const unpriced = missing.filter((c) => c.price === null).length;
  const copy = async () => {
    const done = await shareText(missingText(detail.set, [...missing].sort((a, b) => a.position - b.position)), { title: t('Fehlliste'), share: false, file: 'fehlliste.txt' });
    notify.success(done === 'copied' ? t('Fehlliste kopiert') : t('Fehlliste als Datei gespeichert'));
  };
  return (
    <CardFrame title={t('Was in „{set}“ noch fehlt', { set: setName(detail.set) })} onClose={onClose} testId="card-missing-dialog">
      <p className="text-sm text-slate-400 !mt-1">
        {total > 0 ? tn('{n} Karte, zusammen ungefähr {value}', '{n} Karten, zusammen ungefähr {value}', missing.length, { value: euro(total) }) : tn('{n} Karte', '{n} Karten', missing.length)}
        {unpriced > 0 && total > 0 && <>, {tn('{n} davon ohne Preis', '{n} davon ohne Preis', unpriced)}</>}
        {pending > 0 && <> · {t('Preise werden noch geladen')}</>}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" aria-pressed={sort === 'price'} onClick={() => setSort('price')} className={chip(sort === 'price')}>{t('Teuerste zuerst')}</button>
        <button type="button" aria-pressed={sort === 'number'} onClick={() => setSort('number')} className={chip(sort === 'number')}>{t('Nach Nummer')}</button>
        {detail.set.extra_total > 0 && <button type="button" aria-pressed={withExtras} onClick={() => setWithExtras(!withExtras)} className={chip(withExtras)}>{t('Mit Extra-Karten')}</button>}
      </div>
      {missing.length ? (
        <ul className="divide-y divide-slate-800 border-y border-slate-800 max-h-[50vh] overflow-y-auto">
          {missing.map((card) => (
            <li key={card.id} className="flex items-center gap-3 py-2 pr-1">
              <CardPicture card={card} className="w-9 shrink-0 text-[10px]" />
              <p className="min-w-0 flex-1 text-sm font-semibold text-white truncate">{cardName(card)} <span className="font-mono font-normal text-xs text-slate-400">{card.number}</span></p>
              <span className="font-mono text-sm text-slate-200">{card.price === null ? (card.price_unclear ? t('unklar') : '–') : euro(card.price)}</span>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-emerald-300">{t('Hier fehlt nichts mehr.')}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-secondary text-sm px-4 py-2">{t('Schließen')}</button>
        <button type="button" onClick={copy} disabled={!missing.length} className="btn-primary text-sm px-4 py-2 flex items-center gap-1.5 disabled:opacity-50"><Copy className="w-4 h-4" aria-hidden="true" /> {t('Als Text kopieren')}</button>
      </div>
    </CardFrame>
  );
}
