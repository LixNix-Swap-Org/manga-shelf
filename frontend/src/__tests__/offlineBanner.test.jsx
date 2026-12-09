// The offline banner says what still works: editors queue reading state, ownership and purchases, and see how many wait.
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OfflineBanner, { TOAST_OFFSET_VAR, RAISED_TOAST_OFFSET, RAISED_TOAST_OFFSET_PENDING } from '../components/common/OfflineBanner';

const banner = (props) => render(<MemoryRouter><OfflineBanner lastSync={null} {...props} /></MemoryRouter>);

describe('OfflineBanner', () => {
  it('tells a read-only account that it can only look', () => {
    banner();
    expect(screen.getByRole('status').textContent).toBe('Offline – Stand der Sammlung: unbekannt. Nur Ansicht, Änderungen sind erst mit Verbindung möglich.');
  });

  it('tells an editor that changes are kept, and counts the waiting ones', () => {
    const { rerender } = banner({ canQueue: true });
    expect(screen.getByRole('status').textContent)
      .toBe('Offline – Stand der Sammlung: unbekannt. Gelesen, Besitz und Käufe werden gemerkt und gesendet, sobald die Verbindung zurück ist.');
    rerender(<MemoryRouter><OfflineBanner lastSync={null} canQueue pending={1} /></MemoryRouter>);
    expect(screen.getByRole('status').textContent).toContain('unbekannt. 1 Änderung wartet. Gelesen');
    rerender(<MemoryRouter><OfflineBanner lastSync={null} canQueue pending={3} /></MemoryRouter>);
    expect(screen.getByRole('status').textContent).toContain('3 Änderungen warten.');
  });

  it('keeps the count visible on phones, where the explanation is hidden', () => {
    banner({ canQueue: true, pending: 2 });
    const hidden = screen.getByRole('status').querySelector('.hidden.sm\\:inline');
    expect(hidden.textContent).toContain('Gelesen, Besitz und Käufe');
    expect(hidden.textContent).not.toContain('2 Änderungen warten.');
  });

  it('lifts the toasts a bit more while the count makes the banner two lines high on phones', () => {
    const offset = () => document.documentElement.style.getPropertyValue(TOAST_OFFSET_VAR);
    const { rerender } = banner({ canQueue: true });
    expect(offset()).toBe(RAISED_TOAST_OFFSET);
    rerender(<MemoryRouter><OfflineBanner lastSync={null} canQueue pending={2} /></MemoryRouter>);
    expect(offset()).toBe(RAISED_TOAST_OFFSET_PENDING);
  });
});
