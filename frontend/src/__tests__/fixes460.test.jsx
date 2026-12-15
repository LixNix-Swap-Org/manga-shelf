// Small rules behind the fixes after the 4.5.0 user test: per-shelf rights of list entries, the shopping totals without
// pending buys, keeping a dropdown panel on screen, the editor's price text and "Weiter"/"Ansehen" on Crunchyroll.
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import BulkActionBar from '../components/detail/BulkActionBar';
import { canEditAccount, canEditEntry } from '../utils/shelfRights';
import { withoutPendingBuys } from '../utils/shoppingPending';
import { clampShift } from '../hooks/useViewportClamp';
import { priceInputText, buildVolumeForm } from '../utils/volumeFormHelpers';
import { continueTarget } from '../utils/animeHelpers';
import { priceError } from '../components/detail/volumeEdit/editorUtils';

describe('shelf rights of list entries', () => {
  it('an entry is editable for admins and editors unless the server marks it can_edit false', () => {
    expect(canEditAccount({ role: 'admin' })).toBe(true);
    expect(canEditAccount({ role: 'editor' })).toBe(true);
    expect(canEditAccount({ role: 'guest' })).toBe(false);
    expect(canEditAccount(null)).toBe(false);
    expect(canEditEntry(true, { can_edit: false })).toBe(false);
    expect(canEditEntry(true, { can_edit: true })).toBe(true);
    // older servers send no can_edit: the account role decides as before
    expect(canEditEntry(true, {})).toBe(true);
    expect(canEditEntry(false, { can_edit: true })).toBe(false);
  });
});

describe('shopping totals without pending buys', () => {
  const data = { total_missing: 3, total_cost: 21.5, items: [{ id: 1, price: 7 }, { id: 2, price: 7.25 }, { id: 3, price: null }] };
  it('subtracts the pending volumes from the count and the euro sum; nothing pending keeps the object', () => {
    expect(withoutPendingBuys(data, new Set())).toBe(data);
    expect(withoutPendingBuys(null, new Set([1]))).toBe(null);
    const shown = withoutPendingBuys(data, new Set([2, 3]));
    expect([shown.total_missing, shown.total_cost]).toEqual([1, 14.25]);
    expect(shown.items.map((i) => i.id)).toEqual([1]); // the publisher chips count from these
    expect(data.total_missing).toBe(3);
  });
});

describe('clampShift', () => {
  it('moves a panel back inside the screen with 8 px free, a wide one to the left margin', () => {
    expect(clampShift(10, 300, 390)).toBe(0);
    expect(clampShift(200, 520, 390)).toBe(-138);
    expect(clampShift(-20, 200, 390)).toBe(28);
    expect(clampShift(100, 600, 390)).toBe(-92);
  });
});

describe('prices in the volume editor', () => {
  it('shows a stored price with a comma and two decimals, whole prices without, like the copy form', () => {
    expect(priceInputText(6.9)).toBe('6,90');
    expect(priceInputText('8.5')).toBe('8,50');
    expect(priceInputText(7)).toBe('7');
    expect(priceInputText(null)).toBe('');
    expect(buildVolumeForm({ price: 6.99, target_price: 5 })).toMatchObject({ price: '6,99', target_price: '5' });
    expect(priceError()).toBe('Ungültiger Preis, z. B. 7,50 (höchstens 99.999)');
  });
});

describe('Crunchyroll button', () => {
  const anime = (watched) => ({ kind: 'anime', episodes: 12, my_progress: { status: 'Schaue', episodes_watched: watched }, watch: { series_url: 'https://www.crunchyroll.com/series/X' } });
  it('says "Auf Crunchyroll ansehen" before the first watched episode, "Weiter auf Crunchyroll" after', () => {
    expect(continueTarget(anime(0)).label).toBe('Auf Crunchyroll ansehen');
    expect(continueTarget(anime(3)).label).toBe('Weiter auf Crunchyroll');
  });
});

describe('bulk bar: the action row shows that it scrolls on', () => {
  const layout = (el, { scrollWidth, clientWidth, scrollLeft }) => {
    Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scrollWidth });
    Object.defineProperty(el, 'clientWidth', { configurable: true, value: clientWidth });
    el.scrollLeft = scrollLeft;
    fireEvent.scroll(el);
  };
  it('marks the side with hidden buttons in data-more, none when everything fits', () => {
    const { container } = render(<BulkActionBar count={2} visibleCount={4} allVisibleSelected={false} onSelectAllVisible={vi.fn()}
      onClear={vi.fn()} onClose={vi.fn()} onApply={vi.fn(async () => true)} userId={4} readerId={4} />);
    const row = container.querySelector('[data-bulk-actions]');
    expect(row.getAttribute('data-more')).toBeNull();
    layout(row, { scrollWidth: 900, clientWidth: 360, scrollLeft: 0 });
    expect(row.getAttribute('data-more')).toBe('end');
    layout(row, { scrollWidth: 900, clientWidth: 360, scrollLeft: 200 });
    expect(row.getAttribute('data-more')).toBe('both');
    layout(row, { scrollWidth: 900, clientWidth: 360, scrollLeft: 540 });
    expect(row.getAttribute('data-more')).toBe('start');
    layout(row, { scrollWidth: 360, clientWidth: 360, scrollLeft: 0 });
    expect(row.getAttribute('data-more')).toBeNull();
  });
});
