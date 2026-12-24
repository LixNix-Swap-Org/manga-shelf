import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import GapNotices from '../components/detail/GapNotices';

const entries = (...list) => ({ detectedGapEntries: list, detectedGaps: list.map(e => e.label) });

const base = (over = {}) => ({
  canEdit: true, showGaps: true, volumeFilter: 'ALL', volumeSearch: '', gapsAllowedByFilters: true,
  mpGapData: { matched: true, link_confirmed: true, edition: { id: 9, title: 'DE' }, total_official_volumes: 22 },
  fillingGapLoading: false, handleBatchFillGaps: vi.fn(), setShowMpEditionModal: vi.fn(),
  ...entries({ label: 7, type: 'volume' }, { label: 8, type: 'volume' }),
  ...over
});

describe('GapNotices: special editions hidden by the account setting', () => {
  const hidden = (n, over = {}) => base({ mpGapData: { ...base().mpGapData, hidden_special_editions: n }, ...over });

  it('names how many the setting hides under the banner, also without other gaps', () => {
    const { rerender } = render(<GapNotices {...hidden(2)} />);
    const note = document.getElementById('gap-notice-hidden-specials');
    expect(note.textContent).toBe('2 Sonderausgaben ausgeblendet (Einstellungen → Einkaufsliste)');
    expect(note.className).toContain('-mt-2');
    rerender(<GapNotices {...hidden(1, entries())} />);
    expect(document.getElementById('gap-notice-hidden-specials').textContent).toBe('1 Sonderausgabe ausgeblendet (Einstellungen → Einkaufsliste)');
    expect(document.getElementById('gap-notice-hidden-specials').className).not.toContain('-mt-2');
  });

  it('says nothing without hidden ones, with gaps switched off, under a filter or for a dropped series', () => {
    const { rerender } = render(<GapNotices {...hidden(0)} />);
    expect(document.getElementById('gap-notice-hidden-specials')).toBeNull();
    for (const over of [{ showGaps: false }, { gapsAllowedByFilters: false }, { collecting: 'abgebrochen' }]) {
      rerender(<GapNotices {...hidden(3, over)} />);
      expect(document.getElementById('gap-notice-hidden-specials'), JSON.stringify(over)).toBeNull();
    }
  });
});

describe('GapNotices: announced volumes and extras', () => {
  it('shows "+ N angekündigt" after the gap count only when announced volumes exist', () => {
    const { rerender } = render(<GapNotices {...base({ announcedGapCount: 2 })} />);
    expect(screen.getByText(/2 Lücken entdeckt/)).toBeTruthy();
    expect(screen.getByText('+ 2 angekündigt')).toBeTruthy();
    rerender(<GapNotices {...base({ announcedGapCount: 1 })} />);
    expect(screen.getByText('+ 1 angekündigt')).toBeTruthy();
    rerender(<GapNotices {...base()} />);
    expect(screen.queryByText(/angekündigt/)).toBeNull();
  });

  it('counts the missing volumes like the filter chip and names box sets and special editions after them', () => {
    const mixed = entries({ label: 7, type: 'volume' }, { label: '3 (Collectors Edition)', type: 'special_edition' }, { label: 8, type: 'volume' });
    const { container, rerender } = render(<GapNotices {...base({ ...mixed, ghostsShown: true })} />);
    expect(container.textContent).toContain('2 Lücken entdeckt · dazu Sonderausgabe/Schuber: 3 (Collectors Edition)');
    rerender(<GapNotices {...base(mixed)} />);
    expect(container.textContent).toMatch(/2 Lücken entdeckt: [^·]*7, [^·]*8 · dazu 1 Sonderausgabe\/Schuber/);
    rerender(<GapNotices {...base({ ...entries({ label: '11 (Schuber)', type: 'schuber' }), ghostsShown: true })} />);
    expect(container.textContent).toContain('1 Sonderausgabe/Schuber entdeckt: 11 (Schuber)');
  });

  it('announced volumes alone show no gap banner', () => {
    render(<GapNotices {...base({ ...entries(), announcedGapCount: 19 })} />);
    expect(screen.queryByText(/angekündigt/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Einkaufsliste/ })).toBeNull();
  });

  it('"Alle auf Einkaufsliste" and "Auch N Sonderausgaben/Schuber" call the import separately', () => {
    const props = base(entries(
      { label: 7, type: 'volume' },
      { label: '3 (Collectors Edition)', type: 'special_edition' },
      { label: '11 (Schuber)', type: 'schuber' }
    ));
    render(<GapNotices {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /Alle auf Einkaufsliste/ }));
    expect(props.handleBatchFillGaps).toHaveBeenLastCalledWith('Fehlt');
    fireEvent.click(screen.getByRole('button', { name: 'Auch 2 Sonderausgaben/Schuber' }));
    expect(props.handleBatchFillGaps).toHaveBeenLastCalledWith('Fehlt', { extrasOnly: true });
    expect(props.handleBatchFillGaps).toHaveBeenCalledTimes(2);
  });

  it('without extras there is no second action; with extras only the regular action is gone', () => {
    const { rerender } = render(<GapNotices {...base()} />);
    expect(screen.queryByRole('button', { name: /^Auch / })).toBeNull();
    rerender(<GapNotices {...base(entries({ label: '11 (Schuber)', type: 'schuber' }))} />);
    expect(screen.queryByRole('button', { name: /Alle auf Einkaufsliste/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Auch 1 Sonderausgabe/Schuber' })).toBeTruthy();
  });

  it('the extras action waits for a confirmed edition and is hidden offline and for readers', () => {
    const props = base({
      ...entries({ label: 7, type: 'volume' }, { label: '11 (Schuber)', type: 'schuber' }),
      gapEditionUnconfirmed: true
    });
    const { rerender } = render(<GapNotices {...props} />);
    const extras = screen.getByRole('button', { name: 'Auch 1 Sonderausgabe/Schuber' });
    expect(extras.disabled).toBe(true);
    expect(extras.title).toBe('Erst die Manga-Passion-Edition bestätigen');
    rerender(<GapNotices {...props} gapEditionUnconfirmed={false} isOffline />);
    expect(screen.queryByRole('button', { name: /^Auch / })).toBeNull();
    rerender(<GapNotices {...props} gapEditionUnconfirmed={false} canEdit={false} />);
    expect(screen.queryByRole('button', { name: /^Auch / })).toBeNull();
  });
});
