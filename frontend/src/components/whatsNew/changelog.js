// The CHANGELOG built into the app (vite.config.js, virtual:changelog: the sections from 4.0.0 on), parsed once and
// loaded only when "Was ist neu" or the hint after an update needs it. A German UI also loads CHANGELOG.de.md
// (virtual:changelog-de), the full list of every version in German.
import { parseChangelog, withTranslation } from '../../utils/whatsNew.js';

const pending = new Map();

const isGerman = (language) => language === 'de' || String(language || '').startsWith('de-');

/** The parsed version sections (utils/whatsNew.js parseChangelog), newest first; in German with the German full list. */
export function loadChangelog(language) {
  const key = isGerman(language) ? 'de' : '';
  if (!pending.has(key)) {
    const english = import('virtual:changelog').then((mod) => parseChangelog(mod.default));
    const loading = key === 'de'
      ? Promise.all([english, import('virtual:changelog-de').then((mod) => parseChangelog(mod.default))])
        .then(([versions, german]) => withTranslation(versions, german, 'de'))
      : english;
    pending.set(key, loading.catch((err) => {
      pending.delete(key);
      throw err;
    }));
  }
  return pending.get(key);
}
