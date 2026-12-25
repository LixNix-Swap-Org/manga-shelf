import CoverImage from '../common/CoverImage';
import { t } from '../../i18n/index.js';

/** The picture of a card in the card's shape; without one its number stands in. `missing` dims a card nobody has. */
export default function CardPicture({ card, large = false, missing = false, loading = 'lazy', className = '' }) {
  return (
    <span className={`block relative aspect-[63/88] rounded-lg overflow-hidden border ${missing ? 'border-dashed border-slate-600 bg-slate-950/60' : 'border-slate-700 bg-slate-900'} ${className}`}>
      <CoverImage
        src={large ? [card.image_large, card.image] : card.image}
        loading={loading}
        className={`w-full h-full object-cover ${missing ? 'grayscale opacity-35' : ''}`}
        fallback={<span className={`absolute inset-0 flex items-center justify-center px-1 text-center font-mono font-bold break-all ${missing ? 'text-slate-400' : 'text-white'}`}>{card.number || t('ohne Bild')}</span>}
      />
    </span>
  );
}
