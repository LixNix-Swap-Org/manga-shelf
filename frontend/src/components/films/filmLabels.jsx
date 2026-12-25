import { t } from '../../i18n/index.js';

// formats of media_copies (core/modules/films/copies.js FORMATS)
export const MEDIA_FORMATS = ['digital', 'uhd', 'bluray', 'dvd', 'other'];
// i18n
const FORMAT_LABELS = { digital: 'Digital', uhd: '4K UHD', bluray: 'Blu-ray', dvd: 'DVD', other: 'Andere' };
export const formatName = (format) => (FORMAT_LABELS[format] ? t(FORMAT_LABELS[format]) : format);

// colour of the format pill on a collection card (a dark ground: the pill lies on any cover)
export const FORMAT_TONES = {
  digital: 'bg-slate-950/85 text-sky-200 border-sky-500/60',
  uhd: 'bg-slate-950/85 text-amber-200 border-amber-500/60',
  bluray: 'bg-slate-950/85 text-blue-200 border-blue-500/60',
  dvd: 'bg-slate-950/85 text-slate-200 border-slate-500',
  other: 'bg-slate-950/85 text-slate-200 border-slate-500'
};

// i18n
const RELEASE_TYPE_LABELS = { cinema: 'Kino', digital: 'Streaming & digital', disc: 'Disc' };
export const releaseTypeName = (type) => (RELEASE_TYPE_LABELS[type] ? t(RELEASE_TYPE_LABELS[type]) : type);

// i18n
const ENTRY_KIND_LABELS = { main: 'Hauptreihe', movie: 'Film', special: 'Special', spinoff: 'Ableger' };
export const entryKindName = (kind) => (ENTRY_KIND_LABELS[kind] ? t(ENTRY_KIND_LABELS[kind]) : kind);
export const ENTRY_KINDS = Object.keys(ENTRY_KIND_LABELS);

/** "1:58 Std." for 118 minutes; "45 Min." below an hour; null without a value. */
export function runtimeText(minutes) {
  const n = Number(minutes);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n < 60) return t('{minutes} Min.', { minutes: n });
  return t('{hours}:{minutes} Std.', { hours: Math.floor(n / 60), minutes: String(n % 60).padStart(2, '0') });
}

/** Small "Beta" mark next to the module's name. */
export function BetaPill({ className = '' }) {
  return (
    <span className={`text-[10px] leading-4 font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-md border border-amber-500/50 bg-amber-500/15 text-amber-200 ${className}`}>
      {t('Beta')}
    </span>
  );
}
