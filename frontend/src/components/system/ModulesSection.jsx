import { useState } from 'react';
import { Blocks } from 'lucide-react';
import useModules, { setModulesEnabled, setModulesHidden } from '../../hooks/useModules';
import { notify } from '../../utils/notify';
import { t, tc } from '../../i18n/index.js';
import { Section } from './SystemSection';
import { BetaPill } from '../films/filmLabels';
import { SettingsHelp } from '../modals/SettingsExtras';

// what each module brings, for the switches (core/modules/<id>)
// i18n
const MODULE_HINTS = {
  anime: 'Anime-Tab, Anime-Folgen im Radar, AniList-Abgleich und neue Staffeln.',
  films: 'Eigener Tab für Filme und Serien: Sammlung (digital und Disc), Franchises, „Heute Abend“ und Film-Termine im Radar.',
  budget: 'Eigenes Monatslimit, Vorschau auf die nächsten drei Monate und der wirklich bezahlte Preis in Radar, Einkaufsliste und Statistik. Jede Person sieht nur ihr eigenes.',
  related: 'Auf der Seite einer Reihe: Anime, Filme und Serien dazu, mit deinem Stand.',
  cards: 'Sammelkarten nach Sets: was du hast, was fehlt und was sie ungefähr wert sind. Pokémon-Sets kommen aus einer Kartendatenbank, andere Karten legst du selbst an.',
  boardgames: 'Deine Brettspiele mit Personenzahl und Dauer, „Was spielen wir heute?“, gespielte Partien und wer am häufigsten gewinnt. Du trägst alles selbst ein.',
  cinema: 'Was in deinen Kinos läuft, als „Im Kino“ bei „Filme & Serien“: CineStar mit Programm, jedes andere Kino mit eigenen Einträgen. Wer welche Kinos wählt, sieht nur die Person selbst.'
};
// the module names as the server sends them, for the translation catalogs
// i18n
const MODULE_NAMES = { anime: 'Anime', films: 'Filme & Serien', budget: 'Mein Budget', related: 'Dazu gehört', boardgames: 'Brettspiele', cinema: 'Kinoprogramm' };
const moduleName = (m) => (m.id === 'cards' ? tc('trading', 'Karten') : MODULE_NAMES[m.id] ? t(MODULE_NAMES[m.id]) : m.name);
const moduleHint = (m) => (MODULE_HINTS[m.id] ? t(MODULE_HINTS[m.id]) : '');

/**
 * Verwaltung → System → "Bereiche" (admins): switches a module on or off for the whole server. Manga is the core and
 * always on. Switched off, a module's data stays; its tab, routes and background jobs pause.
 */
export default function ModulesSection() {
  const modules = useModules({ fresh: true });
  const [busy, setBusy] = useState(false);
  if (!modules.loaded || !modules.canManage) return null;
  const toggle = async (id, value) => {
    setBusy(true);
    try {
      await setModulesEnabled({ [id]: value });
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section id="system-modules-title" title={t('Bereiche')} Icon={Blocks}>
      <p className="text-xs text-slate-400">{t('Was die App für alle zeigt. Ausgeschaltet bleiben die Daten erhalten, nur Tab und Hintergrundarbeit ruhen.')}</p>
      <ul className="space-y-2">
        <li className="flex items-start gap-3 text-sm text-slate-300">
          <input type="checkbox" className="h-4 w-4 shrink-0 mt-0.5 accent-brand-500" checked disabled aria-label={t('Manga')} />
          <div><p className="font-semibold text-white">{t('Manga')}</p><p className="text-xs text-slate-400">{t('Der Kern der App, immer an.')}</p></div>
        </li>
        {modules.modules.map((m) => (
          <li key={m.id} className="flex items-start gap-3 text-sm">
            <input id={`module-switch-${m.id}`} type="checkbox" className="h-4 w-4 shrink-0 mt-0.5 accent-brand-500" checked={m.enabled} disabled={busy} onChange={(e) => toggle(m.id, e.target.checked)} />
            <label htmlFor={`module-switch-${m.id}`} className="min-w-0">
              <span className="font-semibold text-white flex items-center gap-2">{moduleName(m)} {m.beta && <BetaPill />}</span>
              <span className="block text-xs text-slate-400">{moduleHint(m)}</span>
            </label>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Einstellungen → Allgemein → "Bereiche für mich": hides a switched-on module for this account only. */
export function ModulesForMe({ offline = false }) {
  const modules = useModules({ fresh: true, enabled: !offline });
  const [busy, setBusy] = useState(false);
  const available = modules.modules.filter((m) => m.enabled);
  if (!modules.loaded || !available.length) return null;
  const hidden = modules.modules.filter((m) => m.hidden).map((m) => m.id);
  const toggle = async (id, show) => {
    setBusy(true);
    try {
      await setModulesHidden(show ? hidden.filter((x) => x !== id) : [...hidden, id]);
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-1.5" data-testid="modules-for-me">
      {available.map((m) => (
        <label key={m.id} className="flex items-center gap-2 text-xs font-semibold text-slate-300">
          <input type="checkbox" className="h-4 w-4 shrink-0 accent-brand-500" checked={!m.hidden} disabled={busy || offline} onChange={(e) => toggle(m.id, e.target.checked)} />
          {moduleName(m)} {m.beta && <BetaPill />}
        </label>
      ))}
      <SettingsHelp text={t('Ausgeblendet verschwindet der Bereich nur bei dir; deine Einträge bleiben.')} />
    </div>
  );
}
