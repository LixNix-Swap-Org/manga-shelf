// Admin push test on the system page (components/system/PushTestSection.jsx): only for testing, removed later with it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { fakeResponse } from './fakeResponse';
import { recordToasts } from './toastLog';
import PushTestSection, { serviceName, browserName } from '../components/system/PushTestSection';

const overview = (over = {}) => ({
  key: true,
  time_zone: 'Europe/Berlin',
  today: '2026-12-02',
  users: 2,
  active: 3,
  reminded_today: 2,
  last_run: { at: '2026-12-02T08:00:00Z', day: '2026-12-02', sent: 2, gone: 0, skipped: 0 },
  browsers: [
    { id: 1, username: 'max', own: true, active: true, service: 'google', hour: 9, mode: 'day', last_day: '2026-12-02' },
    { id: 2, username: 'max', own: true, active: true, service: 'mozilla', device: 'Firefox · Windows', hour: 8, mode: 'day', last_day: '2026-12-02' },
    { id: 3, username: 'lena', own: false, active: true, service: 'apple', hour: 11, mode: 'day', last_day: '2026-11-28' }
  ],
  ...over
});

function serve({ info = overview(), test, preview } = {}) {
  const fetchMock = vi.fn(async (url, init = {}) => {
    const method = init.method || 'GET';
    if (url === '/api/push/admin' && method === 'GET') return fakeResponse(200, typeof info === 'function' ? info() : info);
    if (url === '/api/push/admin/test') return test ? test(JSON.parse(init.body || '{}')) : fakeResponse(404, { error: 'x' });
    if (url === '/api/push/admin/preview') return preview ? preview() : fakeResponse(404, { error: 'x' });
    return fakeResponse(404, { error: 'Nicht gefunden' });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

let toasts;
beforeEach(() => { toasts = recordToasts(); });
afterEach(() => {
  toasts.stop();
  vi.unstubAllGlobals();
});

describe('PushTestSection', () => {
  it('shows key, HTTPS, browsers and today\'s reminders', async () => {
    serve();
    render(<PushTestSection env={{ isSecureContext: true }} />);
    const region = await screen.findByRole('region', { name: 'Push-Mitteilungen' });
    await waitFor(() => expect(region.textContent).toContain('eingerichtet'));
    expect(region.textContent).toMatch(/HTTPS\s*ja/);
    expect(region.textContent).toContain('3 Browser bei 2 Benutzern');
    expect(region.textContent).toContain('2 von 3 erinnert');
    expect(region.textContent).toContain('2 gesendet');
    const rows = within(screen.getByTestId('push-browsers')).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      'maxChrome9:00 · zuletzt heute',
      'maxFirefox · Windows8:00 · zuletzt heute',
      'lenaSafari11:00 · zuletzt 28.11.2026'
    ]);
    expect(serviceName('other')).toBe('anderer Push-Dienst');
    expect(browserName({ service: 'google', device: 'Chrome · Windows' })).toBe('Chrome · Windows');
    expect(browserName({ service: 'microsoft', device: null })).toBe('Edge');
  });

  it('without HTTPS, without browsers and with a resting account it says so; no own browser, no preview', async () => {
    serve({ info: overview({ key: false, users: 1, active: 0, reminded_today: 0, last_run: null, browsers: [{ id: 3, username: 'lena', own: false, active: false, service: 'apple', hour: 9, mode: 'day', last_day: null }] }) });
    render(<PushTestSection env={{ isSecureContext: false }} />);
    const region = await screen.findByRole('region', { name: 'Push-Mitteilungen' });
    await waitFor(() => expect(region.textContent).toContain('fehlt'));
    expect(region.textContent).toContain('nein, Push geht nur über HTTPS');
    expect(region.textContent).toContain('noch keiner');
    expect(region.textContent).toContain('zuletzt noch nie · ruht (keine Bearbeiter-Rolle)');
    expect(screen.getAllByRole('button', { name: 'Heutige Erinnerung an mich' })[0].disabled).toBe(true);
    expect(screen.getAllByRole('button', { name: 'Test an alle Browser' })[0].disabled).toBe(false);
  });

  it('"Test an alle Browser" lists what each push service said and reloads after a forgotten browser', async () => {
    let loads = 0;
    const fetchMock = serve({
      info: () => { loads++; return overview(); },
      test: () => fakeResponse(200, { results: [
        { id: 1, username: 'max', service: 'google', ok: true, gone: false, status: 201 },
        { id: 2, username: 'max', service: 'mozilla', device: 'Firefox · Windows', ok: false, gone: false, status: 403 },
        { id: 3, username: 'lena', service: 'apple', ok: false, gone: true, status: 410 },
        { id: 4, username: 'tom', service: 'other', ok: false, gone: false, status: null }
      ] })
    });
    render(<PushTestSection env={{ isSecureContext: true }} />);
    await screen.findByTestId('push-browsers');
    fireEvent.click(screen.getAllByRole('button', { name: 'Test an alle Browser' })[0]);
    const result = await screen.findByTestId('push-result');
    expect(result.textContent).toContain('Ergebnis „Test an alle Browser“');
    const lines = [...result.querySelectorAll('p')].slice(1).map((p) => [p.textContent, p.className.match(/text-(\w+)-300/)[1]]);
    expect(lines).toEqual([
      ['max · Chrome – zugestellt', 'emerald'],
      ['max · Firefox · Windows – Push-Dienst antwortet 403', 'rose'],
      ['lena · Safari – Push-Dienst kennt den Browser nicht mehr, entfernt', 'amber'],
      ['tom · anderer Push-Dienst – Push-Dienst nicht erreichbar', 'rose']
    ]);
    expect(JSON.parse(fetchMock.mock.calls.find(([u]) => u === '/api/push/admin/test')[1].body)).toEqual({});
    await waitFor(() => expect(loads).toBe(2));
  });

  it('a test per browser sends its id; the preview names how many notifications went out', async () => {
    const bodies = [];
    serve({
      test: (body) => { bodies.push(body); return fakeResponse(200, { results: [{ id: 3, username: 'lena', service: 'apple', device: 'Safari · iOS', ok: true, gone: false, status: 201 }] }); },
      preview: () => fakeResponse(200, { results: [{ id: 1, username: 'max', service: 'google', ok: true, gone: false, status: 201, messages: 2 }] })
    });
    render(<PushTestSection env={{ isSecureContext: true }} />);
    await screen.findByTestId('push-browsers');
    fireEvent.click(screen.getByRole('button', { name: 'Test an lena · Safari' }));
    let result = await screen.findByTestId('push-result');
    await waitFor(() => expect(result.textContent).toContain('lena · Safari · iOS – zugestellt'));
    expect(bodies).toEqual([{ id: 3 }]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Heutige Erinnerung an mich' })[0]);
    await waitFor(() => expect(screen.getByTestId('push-result').textContent).toContain('max · Chrome – zugestellt (2 Mitteilungen)'));
    result = screen.getByTestId('push-result');
    expect(result.textContent).toContain('Ergebnis „Heutige Erinnerung an mich“');
  });

  it('a failed request shows an error toast, a failed load says so', async () => {
    serve({ test: () => fakeResponse(429, { error: 'Zu viele Test-Mitteilungen. Bitte später erneut versuchen.' }) });
    render(<PushTestSection env={{ isSecureContext: true }} />);
    await screen.findByTestId('push-browsers');
    fireEvent.click(screen.getAllByRole('button', { name: 'Test an alle Browser' })[0]);
    await waitFor(() => expect(toasts.messages('error').join(' ')).toContain('Zu viele Test-Mitteilungen'));

    vi.unstubAllGlobals();
    vi.stubGlobal('fetch', vi.fn(async () => fakeResponse(500, { error: 'kaputt' })));
    render(<PushTestSection env={{ isSecureContext: true }} />);
    expect(await screen.findByText('Push-Daten konnten nicht geladen werden')).toBeTruthy();
  });
});
