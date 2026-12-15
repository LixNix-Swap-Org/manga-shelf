// Sign-in with a second factor: the code step of the login page, Einstellungen → Konto (switch on, new codes, switch
// off), the reset in the user management, the app's takeover sign-in and the input helpers.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { fakeResponse } from './fakeResponse';
import Login from '../Login';
import AccountModal from '../components/modals/AccountModal';
import UserManagementModal from '../components/modals/UserManagementModal';
import { remoteLogin, remoteSecondFactor } from '../app/takeover';
import {
  appCodeInput, groupedSecret, isFullAppCode, needsSecondFactor, recoveryCodeInput, recoveryCodesFileName, recoveryCodesText
} from '../utils/twoFactor';
import { recordToasts } from './toastLog';

const CODES = ['HVUEN-8WSXV', 'CWA85-SJUHG', 'ZSU5U-SPX6E', 'HXE68-TP2AY', '3CF39-VBK3A', '56JSW-287PZ', '48QP2-4VR98', 'E7NDB-ESGJ9', 'YQ3X6-KQT5P', 'VNUVQ-VH7MY'];
const SECRET = 'JBSWY3DPEHPK3PXPKZ4TM2QWL6RA2345';
const OFF = { enabled: false, enabled_at: null, recovery_left: 0, recovery_total: 10, recovery_low: false, app_code_works: false };
const ON = { enabled: true, enabled_at: Date.UTC(2026, 11, 15, 9), recovery_left: 8, recovery_total: 10, recovery_low: false, app_code_works: true };

function serve(routes) {
  const calls = [];
  const fetchMock = vi.fn(async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method: init.method || 'GET', body });
    const answer = routes(url, init.method || 'GET', body, calls);
    return answer || fakeResponse(404, { error: 'Nicht gefunden' });
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const renderLogin = (onLogin = vi.fn(async () => ({ status: 'online' }))) => {
  render(<MemoryRouter><Login onLogin={onLogin} /></MemoryRouter>);
  return onLogin;
};

const signInWithPassword = () => {
  fireEvent.change(screen.getByLabelText('Benutzername'), { target: { value: 'max' } });
  fireEvent.change(screen.getByLabelText('Passwort'), { target: { value: 'geheim123' } });
  fireEvent.click(screen.getByRole('button', { name: /Anmelden/ }));
};

const REQUIRED = fakeResponse(401, { error: 'Für dieses Konto ist die Anmeldung mit zweitem Faktor eingeschaltet.', code: 'TWO_FACTOR_REQUIRED', ticket: 'tk-1', expires_in: 300 });

describe('login: the code step', () => {
  it('asks for the code after the right password and sends six typed digits on its own with the ticket', async () => {
    const calls = serve((url, method, body) => {
      if (url === '/api/auth/login') return REQUIRED;
      if (url === '/api/auth/login/second-factor' && body.code === '482913') return fakeResponse(200, { success: true, user: { id: 1, username: 'max', role: 'admin' }, method: 'app' });
      return null;
    });
    const onLogin = renderLogin();
    signInWithPassword();
    const field = await screen.findByLabelText('Bestätigungscode');
    expect(screen.getByRole('heading', { name: 'Noch ein Schritt' })).toBeTruthy();
    expect(screen.getByText('max')).toBeTruthy();
    // the password form is gone; the field takes the focus
    expect(screen.queryByLabelText('Passwort')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(field));
    fireEvent.change(field, { target: { value: '482 913' } });
    await waitFor(() => expect(onLogin).toHaveBeenCalledTimes(1));
    const step = calls.find((c) => c.url === '/api/auth/login/second-factor');
    expect(step.body).toEqual({ ticket: 'tk-1', code: '482913' });
  });

  it('a wrong code shows the server text, empties the field and gives it the focus back', async () => {
    serve((url) => {
      if (url === '/api/auth/login') return REQUIRED;
      if (url === '/api/auth/login/second-factor') return fakeResponse(401, { error: 'Der Code stimmt nicht.', code: 'TWO_FACTOR_INVALID', tries_left: 2 });
      return null;
    });
    const onLogin = renderLogin();
    signInWithPassword();
    const field = await screen.findByLabelText('Bestätigungscode');
    fireEvent.change(field, { target: { value: '111111' } });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Der Code stimmt nicht. Noch 2 Versuche.');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Bestätigungscode')));
    expect(screen.getByLabelText('Bestätigungscode').value).toBe('');
    expect(onLogin).not.toHaveBeenCalled();
  });

  it('a recovery code goes in with its dash and names the codes left', async () => {
    const toasts = recordToasts();
    const calls = serve((url, method, body) => {
      if (url === '/api/auth/login') return REQUIRED;
      if (url === '/api/auth/login/second-factor' && body.code === 'HVUEN-8WSXV') return fakeResponse(200, { success: true, user: { id: 1, username: 'max', role: 'admin' }, method: 'recovery', recovery_left: 2 });
      return null;
    });
    const onLogin = renderLogin();
    signInWithPassword();
    await screen.findByLabelText('Bestätigungscode');
    fireEvent.click(screen.getByRole('button', { name: /Wiederherstellungscode verwenden/ }));
    const field = screen.getByLabelText('Wiederherstellungscode');
    fireEvent.change(field, { target: { value: 'hvuen 8wsxv' } });
    expect(field.value).toBe('HVUEN-8WSXV');
    // a recovery code never sends itself
    expect(calls.some((c) => c.url === '/api/auth/login/second-factor')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /Bestätigen/ }));
    await waitFor(() => expect(onLogin).toHaveBeenCalled());
    await waitFor(() => expect(toasts.messages().join(' ')).toContain('Noch 2 Codes übrig'));
    toasts.stop();
  });

  it('an expired ticket goes back to name and password with the server text', async () => {
    serve((url) => {
      if (url === '/api/auth/login') return REQUIRED;
      if (url === '/api/auth/login/second-factor') return fakeResponse(401, { error: 'Die Anmeldung ist abgelaufen. Bitte Benutzername und Passwort noch einmal eingeben.', code: 'TWO_FACTOR_EXPIRED' });
      return null;
    });
    renderLogin();
    signInWithPassword();
    fireEvent.change(await screen.findByLabelText('Bestätigungscode'), { target: { value: '123456' } });
    expect((await screen.findByRole('alert')).textContent).toContain('Die Anmeldung ist abgelaufen');
    expect(screen.getByLabelText('Passwort')).toBeTruthy();
    expect(screen.getByLabelText('Benutzername').value).toBe('max');
  });

  it('"Anderes Konto" empties the user name', async () => {
    serve((url) => (url === '/api/auth/login' ? REQUIRED : null));
    renderLogin();
    signInWithPassword();
    await screen.findByLabelText('Bestätigungscode');
    fireEvent.click(screen.getByRole('button', { name: 'Anderes Konto' }));
    expect(screen.getByLabelText('Benutzername').value).toBe('');
  });
});

const openAccount = () => render(<AccountModal isOpen onClose={vi.fn()} user={{ id: 1, username: 'max', role: 'admin' }} initialTab="account" />);

describe('Einstellungen → Konto: second factor', () => {
  it('switches on in three steps: password, QR code and key with a code, then the ten codes', async () => {
    let enabled = false;
    const calls = serve((url, method, body) => {
      if (url === '/api/auth/two-factor') return fakeResponse(200, enabled ? ON : OFF);
      if (url === '/api/auth/two-factor/setup' && body.current_password === 'geheim123') {
        return fakeResponse(200, { secret: SECRET, otpauth_url: `otpauth://totp/Manga%20Shelf:max?secret=${SECRET}&issuer=Manga%20Shelf`, issuer: 'Manga Shelf', account: 'max' });
      }
      if (url === '/api/auth/two-factor/enable' && body.code === '123456') { enabled = true; return fakeResponse(200, { success: true, recovery_codes: CODES, enabled_at: Date.now(), recovery_left: 10 }); }
      if (url === '/api/auth/sessions') return fakeResponse(200, []);
      return null;
    });
    openAccount();
    expect(await screen.findByText('Anmeldung nur mit Passwort')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Einschalten' }));
    const dialog = await screen.findByRole('dialog', { name: 'Zweiten Faktor einschalten' });
    fireEvent.change(within(dialog).getByLabelText('Passwort'), { target: { value: 'geheim123' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Weiter' }));
    expect(await within(dialog).findByRole('img', { name: 'QR-Code für die Authenticator-App' })).toBeTruthy();
    const key = dialog.querySelector('#two-factor-key');
    expect([...key.querySelectorAll('span')].map((s) => s.textContent)).toEqual(['JBSW', 'Y3DP', 'EHPK', '3PXP', 'KZ4T', 'M2QW', 'L6RA', '2345']);
    fireEvent.change(within(dialog).getByLabelText('Code aus der App'), { target: { value: '123 456' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Prüfen und weiter' }));
    expect(await within(dialog).findByText('Der zweite Faktor ist jetzt an.')).toBeTruthy();
    const list = dialog.querySelector('#two-factor-codes');
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual(CODES);
    const done = within(dialog).getByRole('button', { name: 'Fertig' });
    expect(done.disabled).toBe(true);
    fireEvent.click(within(dialog).getByLabelText('Ich habe die Codes sicher aufbewahrt'));
    expect(done.disabled).toBe(false);
    fireEvent.click(done);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Zweiten Faktor einschalten' })).toBeNull());
    expect(await screen.findByText('noch 8 von 10')).toBeTruthy();
    expect(calls.filter((c) => c.url === '/api/auth/two-factor/enable')).toHaveLength(1);
  });

  it('a wrong first code keeps the step, empties the field and shows the server text', async () => {
    serve((url, method) => {
      if (url === '/api/auth/two-factor') return fakeResponse(200, OFF);
      if (url === '/api/auth/two-factor/setup') return fakeResponse(200, { secret: SECRET, otpauth_url: 'otpauth://totp/x?secret=A', account: 'max' });
      if (url === '/api/auth/two-factor/enable' && method === 'POST') return fakeResponse(400, { error: 'Der Code stimmt nicht. Stimmt die Uhrzeit auf dem Handy?', code: 'TWO_FACTOR_INVALID' });
      if (url === '/api/auth/sessions') return fakeResponse(200, []);
      return null;
    });
    openAccount();
    fireEvent.click(await screen.findByRole('button', { name: 'Einschalten' }));
    const dialog = await screen.findByRole('dialog', { name: 'Zweiten Faktor einschalten' });
    fireEvent.change(within(dialog).getByLabelText('Passwort'), { target: { value: 'x' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Weiter' }));
    const field = await within(dialog).findByLabelText('Code aus der App');
    fireEvent.change(field, { target: { value: '000000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Prüfen und weiter' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('Stimmt die Uhrzeit');
    expect(within(dialog).getByLabelText('Code aus der App').value).toBe('');
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByLabelText('Code aus der App')));
  });

  it('shows the state, warns when few codes are left and switches off with password and code', async () => {
    let state = { ...ON, recovery_left: 1, recovery_low: true };
    const calls = serve((url, method, body) => {
      if (url === '/api/auth/two-factor') return fakeResponse(200, state);
      if (url === '/api/auth/two-factor/disable') { state = OFF; return fakeResponse(200, { success: true, ...OFF, _body: body }); }
      if (url === '/api/auth/sessions') return fakeResponse(200, []);
      return null;
    });
    openAccount();
    expect(await screen.findByText(/seit 15\.12\.2026/)).toBeTruthy();
    expect(screen.getByText('Nur noch 1 Wiederherstellungscode übrig. Erzeuge neue, bevor du sie brauchst.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ausschalten' }));
    const panel = screen.getByRole('form', { name: 'Zweiten Faktor ausschalten' });
    fireEvent.change(within(panel).getByLabelText('Passwort'), { target: { value: 'geheim123' } });
    const code = within(panel).getByLabelText('Code oder Wiederherstellungscode');
    fireEvent.change(code, { target: { value: '3cf39vbk3a' } });
    expect(code.value).toBe('3CF39-VBK3A');
    fireEvent.click(within(panel).getByRole('button', { name: 'Ausschalten' }));
    expect(await screen.findByText('Anmeldung nur mit Passwort')).toBeTruthy();
    expect(calls.find((c) => c.url === '/api/auth/two-factor/disable').body).toEqual({ current_password: 'geheim123', code: '3CF39-VBK3A' });
  });

  it('"Neue Codes erzeugen" asks for a code and shows the ten new ones', async () => {
    const calls = serve((url, method, body) => {
      if (url === '/api/auth/two-factor') return fakeResponse(200, ON);
      if (url === '/api/auth/two-factor/recovery-codes' && body.code === '654321') return fakeResponse(200, { success: true, recovery_codes: CODES, recovery_left: 10 });
      if (url === '/api/auth/sessions') return fakeResponse(200, []);
      return null;
    });
    openAccount();
    fireEvent.click(await screen.findByRole('button', { name: 'Neue Codes erzeugen' }));
    const panel = screen.getByRole('form', { name: 'Neue Codes erzeugen' });
    fireEvent.change(within(panel).getByLabelText('Code aus der App'), { target: { value: '654321' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Neue Codes erzeugen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Neue Wiederherstellungscodes' });
    expect(within(dialog).getByText('HVUEN-8WSXV')).toBeTruthy();
    expect(calls.some((c) => c.url === '/api/auth/two-factor/recovery-codes')).toBe(true);
  });

  it('a server without the second factor hides the section', async () => {
    serve((url) => (url === '/api/auth/sessions' ? fakeResponse(200, []) : null));
    openAccount();
    await screen.findByText('Wo du angemeldet bist', {}, { timeout: 2000 }).catch(() => null);
    await waitFor(() => expect(document.querySelector('#settings-two-factor')).toBeNull());
    expect(screen.queryByText('Anmeldung mit zweitem Faktor')).toBeNull();
  });
});

describe('user management: reset the second factor', () => {
  const USERS = [
    { id: 1, username: 'max', role: 'admin', created_at: '2026-11-10 10:00:00', two_factor: true },
    { id: 2, username: 'lena', role: 'editor', created_at: '2026-11-11 10:00:00', two_factor: true },
    { id: 3, username: 'tim', role: 'visitor', created_at: '2026-12-02 10:00:00', two_factor: false }
  ];

  it('marks accounts with "2FA", offers the reset only for others and asks for the own password', async () => {
    const calls = serve((url, method, body) => {
      if (url === '/api/users') return fakeResponse(200, USERS);
      if (url === '/api/shelves') return fakeResponse(200, []);
      if (url === '/api/users/2/two-factor/reset' && body.current_password === 'adminpw') return fakeResponse(200, { success: true, user: { id: 2, username: 'lena', two_factor: false } });
      return null;
    });
    render(<UserManagementModal isOpen onClose={vi.fn()} currentUser={{ id: 1, username: 'max', role: 'admin' }} />);
    await screen.findByText('lena');
    expect(screen.getAllByText('2FA')).toHaveLength(2);
    // own account and an account without the second factor have no reset button
    expect(screen.queryByRole('button', { name: 'Zweiten Faktor von max zurücksetzen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Zweiten Faktor von tim zurücksetzen' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Zweiten Faktor von lena zurücksetzen' }));
    expect(screen.getByText(/lena meldet sich danach nur mit dem Passwort an/)).toBeTruthy();
    // without the password nothing is sent (the field is required)
    fireEvent.click(screen.getByRole('button', { name: 'Zurücksetzen' }));
    expect(calls.some((c) => c.url.includes('/two-factor/reset'))).toBe(false);
    fireEvent.change(screen.getByLabelText('Passwort zur Bestätigung'), { target: { value: 'adminpw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Zurücksetzen' }));
    expect(await screen.findByText(/Der zweite Faktor von „lena“ ist aus/)).toBeTruthy();
    expect(screen.getAllByText('2FA')).toHaveLength(1);
    expect(calls.find((c) => c.url === '/api/users/2/two-factor/reset').body).toEqual({ current_password: 'adminpw' });
  });
});

describe('app takeover sign-in', () => {
  it('remoteLogin throws TWO_FACTOR_REQUIRED with the ticket; remoteSecondFactor gives the session', async () => {
    const seen = [];
    const fetchImpl = vi.fn(async (url, init) => {
      seen.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
      if (url.endsWith('/api/auth/login')) return fakeResponse(401, { error: 'x', code: 'TWO_FACTOR_REQUIRED', ticket: 'tk-9' });
      return fakeResponse(200, { token: 'jwt', user: { id: 1, username: 'max', role: 'admin' }, method: 'app' });
    });
    const err = await remoteLogin({ url: 'https://manga.example.org', username: 'max', password: 'pw', fetchImpl }).catch((e) => e);
    expect(err.code).toBe('TWO_FACTOR_REQUIRED');
    expect(needsSecondFactor(err.data)).toBe(true);
    const session = await remoteSecondFactor({ base: 'https://manga.example.org', ticket: err.data.ticket, code: '123456', fetchImpl });
    expect(session).toMatchObject({ base: 'https://manga.example.org', token: 'jwt', user: { username: 'max' } });
    expect(seen[1]).toMatchObject({ url: 'https://manga.example.org/api/auth/login/second-factor', body: { ticket: 'tk-9', code: '123456' } });
  });
});

describe('input helpers', () => {
  it('keep six digits of an app code and shape a recovery code', () => {
    expect(appCodeInput('48 29-13x7')).toBe('482913');
    expect(isFullAppCode('482913')).toBe(true);
    expect(isFullAppCode('48291')).toBe(false);
    expect(recoveryCodeInput('hvuen8')).toBe('HVUEN-8');
    expect(recoveryCodeInput('HVUEN-8WSXV-EXTRA')).toBe('HVUEN-8WSXV');
    expect(groupedSecret('JBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP');
  });

  it('write the saved codes with account, server and one code per line', () => {
    const text = recoveryCodesText(CODES, { username: 'max', server: 'manga.example.de', date: new Date('2026-12-15T10:00:00Z') });
    expect(text.split('\n').slice(0, 4)).toEqual(['Manga Shelf – Wiederherstellungscodes', 'Konto: max', 'Server: manga.example.de', 'Erstellt: 2026-12-15']);
    expect(text.trim().split('\n').slice(-10)).toEqual(CODES);
    expect(recoveryCodesFileName('Jörg')).toBe('manga-shelf-recovery-codes-jorg.txt');
  });
});
