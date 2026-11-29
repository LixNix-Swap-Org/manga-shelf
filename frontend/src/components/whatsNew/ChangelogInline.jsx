import { inlineParts } from '../../utils/whatsNew.js';

/** A CHANGELOG or release text with its **bold**, `code` and https links (no other Markdown, no HTML). */
export default function ChangelogInline({ text }) {
  // i18n-ignore: the parts are CHANGELOG text, written per language there
  return inlineParts(text).map((part, i) => {
    if (part.type === 'bold') return <strong key={i} className="font-semibold text-slate-100">{part.text}</strong> // i18n-ignore: CHANGELOG text
    if (part.type === 'code') return <code key={i} className="font-mono text-[0.85em] text-brand-200 bg-slate-800/80 rounded px-1 break-words">{part.text}</code> // i18n-ignore: CHANGELOG text
    if (part.type === 'link') return <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" className="text-brand-300 hover:text-brand-200 underline">{part.text}</a> // i18n-ignore: CHANGELOG text
    return <span key={i}>{part.text}</span> // i18n-ignore: CHANGELOG text
  });
}
