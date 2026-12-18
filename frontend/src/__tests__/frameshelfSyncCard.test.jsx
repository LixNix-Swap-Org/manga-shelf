import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import FrameShelfSyncCard from '../components/modals/FrameShelfSyncCard';

describe('FrameShelfSyncCard', () => {
  it('shows disconnected hint without switch when not connected', () => {
    render(<FrameShelfSyncCard sync={{ connected: false, enabled: false }} />);
    expect(screen.getByText('FrameShelf')).toBeTruthy();
    expect(screen.getByText('nicht verbunden')).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('shows active state, report counts and toggles pause/resume', () => {
    const onToggle = vi.fn();
    const onDisconnect = vi.fn();
    render(
      <FrameShelfSyncCard
        sync={{
          connected: true,
          enabled: true,
          instance_url: 'http://127.0.0.1:4180',
          last_synced_at: Date.now() - 60_000,
          last_error: null,
          last_report: { created: 3, updated: 1, pulled: 2, pushed: 1, airings: 1, franchises: 1 }
        }}
        onToggle={onToggle}
        onDisconnect={onDisconnect}
      />
    );
    expect(screen.getByText('Aktiv')).toBeTruthy();
    expect(screen.getByText('http://127.0.0.1:4180')).toBeTruthy();
    expect(screen.getByText(/Neu: 3, aktualisiert: 1, geholt: 2, gesendet: 1/)).toBeTruthy();

    const toggle = screen.getByRole('switch');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledWith(false);

    fireEvent.click(screen.getByRole('button', { name: 'Entfernen' }));
    expect(onDisconnect).toHaveBeenCalledTimes(1);
  });

  it('shows paused and error states clearly', () => {
    const { rerender } = render(
      <FrameShelfSyncCard sync={{ connected: true, enabled: false, last_error: null }} />
    );
    expect(screen.getByText('FrameShelf-Sync pausiert')).toBeTruthy();
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false');

    rerender(
      <FrameShelfSyncCard sync={{ connected: true, enabled: true, last_error: 'Token abgelaufen' }} />
    );
    expect(screen.getByRole('alert').textContent).toContain('Token abgelaufen');
    expect(screen.getByText('Fehler')).toBeTruthy();
  });
});
