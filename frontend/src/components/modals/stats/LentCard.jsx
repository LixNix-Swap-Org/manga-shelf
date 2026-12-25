import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Handshake } from 'lucide-react';
import { apiFetch, readJson } from '../../../utils/api';
import { formatDate } from '../../../utils/format';
import { getVolumeDisplayTitle } from '../../../utils/volumeHelpers';
import { formatName } from '../../films/filmLabels';
import { t } from '../../../i18n/index.js';

// a copy of the module "Filme & Serien" (`modules.films`) has a format instead of a volume, a board game only its name
const volumeName = (c) => c.boardgame_id ? c.title : c.format ? `${c.title} (${formatName(c.format)})` : `${c.title} – ${getVolumeDisplayTitle({ volume_number: c.volume_number, type: c.type })}`;

function CopyLine({ copy, text, showShelf, onNavigate }) {
  return (
    <li className="flex flex-col py-1.5 border-b border-slate-800/60 last:border-0">
      <div className="flex items-baseline justify-between gap-2">
        {copy.manga_id || copy.link
          ? <Link to={copy.link || `/manga/${copy.manga_id}`} onClick={onNavigate} className="font-semibold text-slate-100 hover:text-brand-300 break-words">{volumeName(copy)}</Link>
          : <span className="font-semibold text-slate-100 break-words">{volumeName(copy)}</span>}
        {showShelf && copy.shelf_name && <span className="text-[11px] text-slate-400 shrink-0">{copy.shelf_name}</span>}
      </div>
      <span className="text-slate-400">{text}</span>
    </li>
  );
}

/**
 * Lent and borrowed copies (GET /api/copies/lent): what is lent out from the caller's shelves and what others lent to
 * the caller, manga copies first, then those of the modules (`modules.<id>`: discs). Hidden while both lists are empty or the request failed.
 */
export default function LentCard({ shelfId = null, onNavigate, emptyText = null }) {
  const [data, setData] = useState(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let live = true;
    const url = shelfId && shelfId !== 'all' ? `/api/copies/lent?shelf_id=${encodeURIComponent(shelfId)}` : '/api/copies/lent';
    apiFetch(url)
      .then(async (res) => { const body = res.ok ? await readJson(res) : null; if (live) setData(body); })
      .catch(() => { if (live) setData(null); })
      .finally(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, [shelfId]);

  const blocks = [data, ...Object.values(data?.modules || {})];
  const lentOut = blocks.flatMap((b) => b?.lent_out || []);
  const borrowed = blocks.flatMap((b) => b?.borrowed || []);
  if (lentOut.length === 0 && borrowed.length === 0) {
    // emptyText: shown once the answer is there (the Verliehen tab), otherwise the card stays away
    return emptyText && loaded ? <p className="py-12 text-center text-sm text-slate-400">{emptyText}</p> : null;
  }
  const showShelf = !shelfId || shelfId === 'all';
  const since = (c) => (c.lent_at ? formatDate(c.lent_at) : '');
  return (
    <div id="stats-lent" className="p-5 rounded-2xl bg-slate-950/70 border border-slate-800 text-xs">
      <h3 className="text-xs uppercase font-bold text-slate-400 tracking-wider mb-4 flex items-center gap-2">
        <Handshake className="w-4 h-4 text-violet-300" aria-hidden="true" /> {t('Verliehen & ausgeliehen')}
      </h3>
      {lentOut.length > 0 && (
        <>
          <h4 className="font-semibold text-slate-300 mb-1">{t('Aus deinen Regalen verliehen')}</h4>
          <ul className="mb-3">
            {lentOut.map(c => (
              <CopyLine
                key={`${c.boardgame_id ? 'b' : c.format || 'm'}${c.copy_id}`}
                copy={c}
                showShelf={showShelf}
                onNavigate={onNavigate}
                text={c.lent_at ? t('an {name} seit {date}', { name: c.lent_to, date: since(c) }) : t('an {name}', { name: c.lent_to })}
              />
            ))}
          </ul>
        </>
      )}
      {borrowed.length > 0 && (
        <>
          <h4 className="font-semibold text-slate-300 mb-1">{t('An dich ausgeliehen')}</h4>
          <ul>
            {borrowed.map(c => (
              <CopyLine
                key={`${c.boardgame_id ? 'b' : c.format || 'm'}${c.copy_id}`}
                copy={c}
                showShelf={showShelf}
                onNavigate={onNavigate}
                text={c.owner
                  ? (c.lent_at ? t('von {name} seit {date}', { name: c.owner, date: since(c) }) : t('von {name}', { name: c.owner }))
                  : (c.lent_at ? t('seit {date}', { date: since(c) }) : '')}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
