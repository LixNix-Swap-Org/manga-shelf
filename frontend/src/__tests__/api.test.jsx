// Covers the API client: requests, timeouts, errors, server switching, uploads and downloads.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, render, screen, act } from '@testing-library/react';
import api, {
  apiFetch, request, get, post, put, del, upload, ApiError, TIMEOUTS, SESSION_EXPIRED_EVENT, MESSAGES,
  getApiBase, setServer, apiUrl, assetUrl, assetImgProps, rememberToken, readJson, errorFromResponse, isAbortError, isAppMode,
  sessionEndAnnounced, uploadTimeout, downloadFile, downloadName, failureText, statusMessage
} from '../utils/api';
import { originalCoverUrl } from '../utils/coverFallback';
import { revalidateHeaders } from '../utils/dataCache';
import useDownload from '../app/useDownload';
import { APP_CSP, appCspPlugin } from '../app/csp.js';
import { getActiveBase, getToken, setToken, setActiveBase, resetConnection, renewToken, sessionKey, tokenClaims } from '../app/connection';
import { resetServers, saveServer, setStorageAdapter } from '../app/serverStore';
import { postLogout } from '../appShell';
import useLatestRequest from '../hooks/useLatestRequest';
import ScanCandidatesDialog from '../components/dashboard/ScanCandidatesDialog';

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', ...headers }
});
const html = (status, text = '<html><body>Bad Gateway</body></html>') => new Response(text, {
  status, headers: { 'Content-Type': 'text/html' }
});

/** fetch stub that never answers but rejects like the browser when its signal aborts. */
const hangingFetch = () => vi.fn((url, init) => new Promise((_, reject) => {
  init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
}));

/** A session token as the server signs it (the signature is not checked by the client). */
const b64url = (value) => btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const sessionToken = (claims) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ id: 1, ...claims })}.c2ln`;

const appMode = (base = 'https://shelf.example.org', token = 'tok-123') => {
  vi.stubEnv('VITE_APP_MODE', 'app');
  setServer({ base, token });
};

describe('utils/api', () => {
  beforeEach(() => {
    localStorage.clear();
    setStorageAdapter(null);
    resetServers();
    resetConnection();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  describe('web mode', () => {
    it('keeps same-origin paths, sends no bearer token and leaves cookies to the browser', async () => {
      setToken('should-not-be-sent');
      const fetchMock = vi.fn(async () => json(200, { ok: 1 }));
      vi.stubGlobal('fetch', fetchMock);
      expect(isAppMode()).toBe(false);
      expect(getApiBase()).toBe('');
      expect(await get('/api/stats')).toEqual({ ok: 1 });
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('/api/stats');
      expect(init.headers).toBeUndefined();
      expect(init.credentials).toBeUndefined();
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it('assetUrl and apiUrl are the identity', () => {
      setActiveBase('https://elsewhere.example');
      expect(assetUrl('/uploads/a.jpg')).toBe('/uploads/a.jpg');
      expect(apiUrl('/api/export/csv')).toBe('/api/export/csv');
    });

    it('rememberToken stores nothing (the cookie is the session)', () => {
      rememberToken({ token: 'abc' });
      expect(getToken()).toBe('');
    });
  });

  describe('app mode', () => {
    it('prefixes the server base and sends the bearer token, X-Client and no cookies', async () => {
      appMode();
      const fetchMock = vi.fn(async () => json(200, { id: 1 }));
      vi.stubGlobal('fetch', fetchMock);
      expect(getApiBase()).toBe('https://shelf.example.org');
      await post('/api/volumes', { manga_id: 3 });
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://shelf.example.org/api/volumes');
      expect(init.headers).toEqual({
        'Content-Type': 'application/json',
        'X-Client': 'app',
        Authorization: 'Bearer tok-123'
      });
      expect(init.credentials).toBe('omit');
      expect(init.body).toBe(JSON.stringify({ manga_id: 3 }));
    });

    it('without a token only X-Client is added (login)', async () => {
      appMode('https://shelf.example.org/manga', null);
      const fetchMock = vi.fn(async () => json(200, { token: 'new-token', user: { id: 1 } }));
      vi.stubGlobal('fetch', fetchMock);
      const data = await post('/api/auth/login', { username: 'a', password: 'b' });
      expect(fetchMock.mock.calls[0][0]).toBe('https://shelf.example.org/manga/api/auth/login');
      expect(fetchMock.mock.calls[0][1].headers).toEqual({ 'Content-Type': 'application/json', 'X-Client': 'app' });
      rememberToken(data);
      expect(getToken()).toBe('new-token');
    });

    it('assetUrl prefixes server paths only', () => {
      appMode();
      expect(assetUrl('/uploads/cover.jpg')).toBe('https://shelf.example.org/uploads/cover.jpg');
      expect(assetUrl('https://cdn.example/c.jpg')).toBe('https://cdn.example/c.jpg');
      expect(assetUrl('blob:https://app/123')).toBe('blob:https://app/123');
      expect(assetUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
      expect(assetUrl('//cdn.example/c.jpg')).toBe('//cdn.example/c.jpg');
      expect(assetUrl('')).toBe('');
      expect(assetUrl(null)).toBeNull();
      expect(apiUrl('/api/backup')).toBe('https://shelf.example.org/api/backup');
    });

    it('setServer stores base and token; undefined keeps a value, null clears the token', () => {
      vi.stubEnv('VITE_APP_MODE', 'app');
      setServer({ base: 'https://a.example/', token: 't1' });
      expect(getActiveBase()).toBe('https://a.example');
      expect(getToken()).toBe('t1');
      setServer({ base: 'https://a.example' });
      expect(getToken()).toBe('t1');
      setServer({ token: null });
      expect(getToken()).toBe('');
      expect(getActiveBase()).toBe('https://a.example');
    });

    it('another address of the same saved server needs its own sign-in before the token goes there', () => {
      vi.stubEnv('VITE_APP_MODE', 'app');
      saveServer({ name: 'Home', urls: ['https://home.example', 'http://192.168.1.10:3000'] });
      setServer({ base: 'https://home.example', token: 'home' });
      setServer({ base: 'http://192.168.1.10:3000' });
      expect(getToken()).toBe('');
      setServer({ token: 'home-lan' });
      expect(getToken()).toBe('home-lan');
      setServer({ base: 'https://home.example' });
      expect(getToken()).toBe('');
    });

    it('a base switch never carries the old token to another server', async () => {
      appMode('https://home.example', 'TOKEN-FOR-HOME');
      setServer({ base: 'http://192.168.1.10:3000' });
      expect(getToken()).toBe('');
      const fetchMock = vi.fn(async () => json(200, { ok: true }));
      vi.stubGlobal('fetch', fetchMock);
      await apiFetch('/api/health');
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('http://192.168.1.10:3000/api/health');
      expect(init.headers.Authorization).toBeUndefined();
      // back on the saved home server its own token applies again
      setServer({ base: 'https://home.example' });
      expect(getToken()).toBe('TOKEN-FOR-HOME');
    });

    it('the token only goes to the origin of the active server: never to another host or its http:// variant', async () => {
      appMode('https://shelf.example.org', 'tok-123');
      const fetchMock = vi.fn(async () => json(200, {}));
      vi.stubGlobal('fetch', fetchMock);
      await apiFetch('https://evil.example/x');
      await apiFetch('http://shelf.example.org/api/x');
      await apiFetch('//shelf.example.org.evil.example/api/x');
      await apiFetch('https://shelf.example.org/api/stats');
      await apiFetch('/api/stats');
      const auth = fetchMock.mock.calls.map(([, init]) => init.headers.Authorization);
      expect(auth).toEqual([undefined, undefined, undefined, 'Bearer tok-123', 'Bearer tok-123']);
      expect(fetchMock.mock.calls.every(([, init]) => init.headers['X-Client'] === 'app')).toBe(true);
    });

    it('setServer keeps no token in the browser build', () => {
      setServer({ base: 'https://a.example', token: 'web-token' });
      expect(getToken()).toBe('');
    });

    it('a successful logout drops the token', async () => {
      appMode();
      vi.stubGlobal('fetch', vi.fn(async () => json(200, { success: true })));
      expect(await postLogout()).toBe(true);
      expect(getToken()).toBe('');
    });

    it('a logout that did not arrive keeps the token for the retry', async () => {
      appMode();
      vi.stubGlobal('fetch', vi.fn(async () => html(502)));
      expect(await postLogout()).toBe(false);
      expect(getToken()).toBe('tok-123');
    });
  });

  describe('sliding sign-in (X-Session-Token)', () => {
    const now = 1_800_000_000;
    const old = sessionToken({ jti: 'sign-in-1', iat: now - 2 * 86400, exp: now + 5 * 86400 });
    const renewed = sessionToken({ jti: 'sign-in-1', iat: now, exp: now + 30 * 86400 });

    it('reads the claims of a token and names its sign-in by the jti', () => {
      expect(tokenClaims(old)).toMatchObject({ jti: 'sign-in-1', exp: now + 5 * 86400 });
      expect(tokenClaims('not-a-token')).toBeNull();
      expect(tokenClaims('a.%%%.c')).toBeNull();
      expect(tokenClaims(null)).toBeNull();
      expect(sessionKey(old)).toBe('sign-in-1');
      expect(sessionKey(renewed)).toBe('sign-in-1');
      expect(sessionKey('tok-123')).toBe('tok-123');
      expect(sessionKey(undefined)).toBe('');
    });

    it('the app keeps the renewed token of the same sign-in and sends it from then on', async () => {
      appMode('https://shelf.example.org', old);
      vi.stubGlobal('fetch', vi.fn(async () => json(200, { user: { id: 1 } }, { 'X-Session-Token': renewed })));
      await get('/api/auth/me');
      expect(getToken()).toBe(renewed);
      const next = vi.fn(async () => json(200, {}));
      vi.stubGlobal('fetch', next);
      await get('/api/stats');
      expect(next.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${renewed}`);
    });

    it('also on an error answer of a route, but never on a 401', async () => {
      appMode('https://shelf.example.org', old);
      vi.stubGlobal('fetch', vi.fn(async () => json(400, { error: 'Ungültig' }, { 'X-Session-Token': renewed })));
      await expect(post('/api/volumes', {})).rejects.toBeInstanceOf(ApiError);
      expect(getToken()).toBe(renewed);

      appMode('https://shelf.example.org', old);
      vi.stubGlobal('fetch', vi.fn(async () => json(401, { error: 'x', code: 'SESSION_INVALID' }, { 'X-Session-Token': renewed })));
      await expect(get('/api/stats')).rejects.toBeInstanceOf(ApiError);
      expect(getToken()).not.toBe(renewed);
    });

    it('ignores a header of another sign-in, an older expiry or no token', async () => {
      for (const header of [
        sessionToken({ jti: 'someone-else', iat: now, exp: now + 30 * 86400 }),
        sessionToken({ jti: 'sign-in-1', iat: now - 3 * 86400, exp: now + 4 * 86400 }),
        sessionToken({ iat: now, exp: now + 30 * 86400 }),
        'garbage'
      ]) {
        appMode('https://shelf.example.org', old);
        vi.stubGlobal('fetch', vi.fn(async () => json(200, {}, { 'X-Session-Token': header })));
        await get('/api/stats');
        expect(getToken()).toBe(old);
      }
    });

    it('never undoes a logout or a new sign-in that happened while the request ran', async () => {
      appMode('https://shelf.example.org', old);
      let answer;
      vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { answer = resolve; })));
      const pending = get('/api/stats');
      await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
      setToken(null);
      answer(json(200, {}, { 'X-Session-Token': renewed }));
      await pending;
      expect(getToken()).toBe('');
      expect(renewToken(old, renewed)).toBe(false);
    });

    it('an explicit Authorization (the pending logout of an old session) never stores what comes back', async () => {
      appMode('https://shelf.example.org', 'tok-123');
      vi.stubGlobal('fetch', vi.fn(async () => json(200, {}, { 'X-Session-Token': renewed })));
      await apiFetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${old}` } });
      expect(getToken()).toBe('tok-123');
    });

    it('the browser build never reads the header (the cookie is the session)', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => json(200, {}, { 'X-Session-Token': renewed })));
      await get('/api/stats');
      expect(getToken()).toBe('');
    });
  });

  describe('bodies and parsing', () => {
    it('FormData passes through without a JSON content type', async () => {
      const fetchMock = vi.fn(async () => json(200, { url: '/uploads/x.jpg' }));
      vi.stubGlobal('fetch', fetchMock);
      const fd = new FormData();
      fd.append('image', new Blob(['x'], { type: 'image/png' }), 'x.png');
      expect(await upload('/api/upload', fd)).toEqual({ url: '/uploads/x.jpg' });
      const init = fetchMock.mock.calls[0][1];
      expect(init.body).toBe(fd);
      expect(init.headers).toBeUndefined();
      expect(init.method).toBe('POST');
    });

    it('a string body and explicit headers are sent unchanged', async () => {
      const fetchMock = vi.fn(async () => json(200, {}));
      vi.stubGlobal('fetch', fetchMock);
      await apiFetch('/api/import/csv', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"csv":""}' });
      expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{"csv":""}', headers: { 'Content-Type': 'application/json' } });
    });

    it('put and del use their methods; empty and 204 answers resolve to null', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response(null, { status: 204 }))
        .mockResolvedValueOnce(new Response('', { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      expect(await put('/api/volumes/1', { status: 'Fehlt' })).toBeNull();
      expect(await del('/api/volumes/1')).toBeNull();
      expect(fetchMock.mock.calls.map((c) => c[1].method)).toEqual(['PUT', 'DELETE']);
    });

    it('a 200 HTML page (captive portal) is an ApiError NOT_JSON, never data', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => html(200, '<html>Portal</html>')));
      const err = await get('/api/mangas').catch((e) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect(err.code).toBe('NOT_JSON');
      expect(err.message).toBe(MESSAGES.notJson);
    });

    it('readJson only parses JSON content types', async () => {
      expect(await readJson(json(200, { a: 1 }))).toEqual({ a: 1 });
      expect(await readJson(html(200, '{"a":1}'))).toBeNull();
      expect(await readJson(new Response('{broken', { headers: { 'Content-Type': 'application/json' } }))).toBeNull();
      expect(await readJson(null)).toBeNull();
    });

    it('the default export bundles the helpers', () => {
      expect(api).toMatchObject({ get, post, put, del, upload, request, fetch: apiFetch });
    });
  });

  describe('errors', () => {
    it('uses the server error, code and ref', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => json(400, { error: 'Notiz zu lang', code: 'NOTES_TOO_LONG' })));
      const err = await post('/api/volumes', { notes: 'x' }).catch((e) => e);
      expect(err).toMatchObject({ name: 'ApiError', status: 400, code: 'NOTES_TOO_LONG', message: 'Notiz zu lang' });
      expect(err.isNetwork).toBe(false);

      vi.stubGlobal('fetch', vi.fn(async () => json(500, { error: 'Interner Serverfehler', code: 'INTERNAL', ref: 'req-42' })));
      const err500 = await get('/api/stats').catch((e) => e);
      expect(err500.ref).toBe('req-42');
    });

    it('an HTML error page gives the German fallback', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => html(502)));
      const err = await get('/api/stats').catch((e) => e);
      expect(err).toMatchObject({ status: 502, code: null, message: 'Server nicht erreichbar' });

      const withFallback = await get('/api/stats', { fallback: 'Statistiken konnten nicht geladen werden' }).catch((e) => e);
      expect(withFallback.message).toBe('Statistiken konnten nicht geladen werden: Server nicht erreichbar');

      vi.stubGlobal('fetch', vi.fn(async () => html(413)));
      expect((await post('/api/upload', {}).catch((e) => e)).message).toBe(MESSAGES[413]);
    });

    it('failureText names the reason of a status in words, never a bare HTTP code for a known status', () => {
      expect(failureText('Fehler beim Speichern', 429)).toBe('Fehler beim Speichern: Zu viele Anfragen – bitte kurz warten.');
      expect(failureText('Fehler beim Speichern', 504)).toBe('Fehler beim Speichern: Server nicht erreichbar');
      expect(failureText('Fehler beim Speichern', 507)).toBe('Fehler beim Speichern: Der Server hat gerade ein Problem – bitte später erneut versuchen.');
      expect(failureText('Fehler beim Speichern', 401)).toBe('Fehler beim Speichern: Sitzung abgelaufen – bitte neu anmelden.');
      expect(failureText('Fehler beim Speichern', 409)).toBe('Fehler beim Speichern (HTTP 409)');
      expect(failureText('Fehler beim Speichern', 0)).toBe('Fehler beim Speichern');
      expect(failureText(MESSAGES[401], 401)).toBe(MESSAGES[401]);
      expect(statusMessage(408)).toBe(MESSAGES.timeout);
      expect(statusMessage(418)).toBe('Anfrage fehlgeschlagen (HTTP 418)');
    });

    it('errorFromResponse parses JSON error bodies whatever their content type', async () => {
      const err = await errorFromResponse(new Response('{"error":"Kaputt","code":"X"}', { status: 409 }), 'Fallback');
      expect(err).toMatchObject({ status: 409, code: 'X', message: 'Kaputt' });
      expect((await errorFromResponse(new Response('', { status: 500 }), 'Fehler')).message).toBe('Fehler: Der Server hat gerade ein Problem – bitte später erneut versuchen.');
    });

    it('a network failure is ApiError NETWORK with status 0', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
      const err = await apiFetch('/api/mangas').catch((e) => e);
      expect(err).toMatchObject({ code: 'NETWORK', status: 0, message: MESSAGES.network });
      expect(err.isNetwork).toBe(true);
      expect(err.cause).toBeInstanceOf(TypeError);
    });

    it('a timeout aborts the request and rejects with ApiError TIMEOUT', async () => {
      vi.useFakeTimers();
      const fetchMock = hangingFetch();
      vi.stubGlobal('fetch', fetchMock);
      const pending = put('/api/volumes/1', { status: 'Fehlt' }).catch((e) => e);
      await vi.advanceTimersByTimeAsync(TIMEOUTS.write - 1);
      expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      const err = await pending;
      expect(err).toMatchObject({ code: 'TIMEOUT', status: 0, message: MESSAGES.timeout });
      expect(err.isTimeout).toBe(true);
    });

    it('timeout classes: reads 15 s, lookups 90 s, long jobs 10 min, restores none; uploads by size', () => {
      expect(TIMEOUTS).toMatchObject({ read: 15000, lookup: 90000, remote: 90000, long: 600000, upload: 0 });
      expect(TIMEOUTS.lookup).toBeGreaterThan(18000);
      expect(uploadTimeout(0)).toBe(120000);
      expect(uploadTimeout(1024 * 1024)).toBe(120000);
      expect(uploadTimeout(10 * 1000 * 1000)).toBe(200000);
      expect(uploadTimeout(500 * 1000 * 1000)).toBe(TIMEOUTS.long);
    });

    it('timeouts: 15 s for reads, none for uploads, a custom one, 0 for none', async () => {
      vi.useFakeTimers();
      vi.stubGlobal('fetch', hangingFetch());
      const read = get('/api/mangas/1').catch((e) => e);
      await vi.advanceTimersByTimeAsync(TIMEOUTS.read);
      expect((await read).code).toBe('TIMEOUT');

      // an upload that hangs ends after max(120 s, size at 50 kB/s): the form never stays disabled for good
      const uploadFetch = hangingFetch();
      vi.stubGlobal('fetch', uploadFetch);
      const fd = new FormData();
      fd.append('image', new Blob([new Uint8Array(10 * 1000 * 1000)]), 'big.jpg');
      const up = upload('/api/upload/multiple', fd).catch((e) => e);
      await vi.advanceTimersByTimeAsync(199999);
      expect(uploadFetch.mock.calls[0][1].signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect((await up).code).toBe('TIMEOUT');
      vi.stubGlobal('fetch', hangingFetch());

      const startup = apiFetch('/api/auth/me', { timeout: TIMEOUTS.auth }).catch((e) => e);
      await vi.advanceTimersByTimeAsync(4000);
      expect((await startup).code).toBe('TIMEOUT');

      const fetchMock = hangingFetch();
      vi.stubGlobal('fetch', fetchMock);
      apiFetch('/api/backup/restore', { method: 'POST', timeout: 0 }).catch(() => {});
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
    });

    it('request() and failed calls remove their listener; apiFetch keeps it for the body read', async () => {
      const controller = new AbortController();
      const add = vi.spyOn(controller.signal, 'addEventListener');
      const remove = vi.spyOn(controller.signal, 'removeEventListener');
      vi.stubGlobal('fetch', vi.fn(async () => json(200, { ok: 1 })));
      await apiFetch('/api/x', { signal: controller.signal });
      await get('/api/y', { signal: controller.signal });
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
      await apiFetch('/api/z', { signal: controller.signal }).catch(() => {});
      expect(add).toHaveBeenCalledTimes(3);
      expect(remove).toHaveBeenCalledTimes(2);
      expect(remove.mock.calls.map((c) => c[1])).toEqual([add.mock.calls[1][1], add.mock.calls[2][1]]);
    });

    it("the caller's abort after the headers still aborts the body download of apiFetch", async () => {
      let fetchSignal;
      vi.stubGlobal('fetch', vi.fn(async (url, init) => { fetchSignal = init.signal; return new Response('{}'); }));
      const controller = new AbortController();
      await apiFetch('/api/mangas', { signal: controller.signal });
      expect(fetchSignal.aborted).toBe(false);
      controller.abort();
      expect(fetchSignal.aborted).toBe(true);
    });

    it('the timeout of apiFetch ends when the headers arrived', async () => {
      vi.useFakeTimers();
      let fetchSignal;
      vi.stubGlobal('fetch', vi.fn(async (url, init) => { fetchSignal = init.signal; return new Response('{}'); }));
      await apiFetch('/api/mangas');
      await vi.advanceTimersByTimeAsync(TIMEOUTS.read * 2);
      expect(fetchSignal.aborted).toBe(false);
    });

    it("the caller's abort rejects with its AbortError, not ApiError", async () => {
      vi.stubGlobal('fetch', hangingFetch());
      const controller = new AbortController();
      const pending = get('/api/mangas/1', { signal: controller.signal }).catch((e) => e);
      controller.abort();
      const err = await pending;
      expect(isAbortError(err)).toBe(true);
      expect(err).not.toBeInstanceOf(ApiError);
    });

    it('an already aborted signal never reaches the server answer', async () => {
      const fetchMock = vi.fn(async (url, init) => {
        if (init.signal.aborted) throw new DOMException('aborted', 'AbortError');
        return json(200, {});
      });
      vi.stubGlobal('fetch', fetchMock);
      const controller = new AbortController();
      controller.abort();
      expect(isAbortError(await apiFetch('/api/stats', { signal: controller.signal }).catch((e) => e))).toBe(true);
    });
  });

  describe('session expiry (one 401 path)', () => {
    let expired;
    beforeEach(() => {
      expired = vi.fn();
      window.addEventListener(SESSION_EXPIRED_EVENT, expired);
    });
    afterEach(() => window.removeEventListener(SESSION_EXPIRED_EVENT, expired));

    it("the app's own 401 fires the event once and still hands the response to the caller", async () => {
      vi.stubGlobal('fetch', vi.fn(async () => json(401, { error: 'Sitzung ungültig', code: 'SESSION_INVALID' })));
      const res = await apiFetch('/api/stats');
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ code: 'SESSION_INVALID' });
      expect(expired).toHaveBeenCalledTimes(1);
      expect(expired.mock.calls[0][0].detail).toEqual({ url: '/api/stats', status: 401 });

      const err = await get('/api/mangas').catch((e) => e);
      expect(err).toMatchObject({ status: 401, code: 'SESSION_INVALID' });
      expect(expired).toHaveBeenCalledTimes(2);
    });

    it('sessionEndAnnounced tells an announced 401 from a proxy 401', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => json(401, { code: 'SESSION_INVALID' })));
      expect(sessionEndAnnounced(await apiFetch('/api/stats'))).toBe(true);
      vi.stubGlobal('fetch', vi.fn(async () => json(401, { error: 'x' })));
      expect(sessionEndAnnounced(await apiFetch('/api/stats'))).toBe(false);
      expect(sessionEndAnnounced(null)).toBe(false);
    });

    it('no event for a 401 without the app code (basic-auth proxy) or from exempt endpoints', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('Unauthorized', { status: 401, headers: { 'Content-Type': 'text/plain' } })));
      await apiFetch('/api/stats');
      vi.stubGlobal('fetch', vi.fn(async () => json(401, { error: 'Falsch', code: 'AUTH_REQUIRED' })));
      await apiFetch('/api/auth/login', { method: 'POST', body: {} });
      await apiFetch('/api/auth/me');
      await apiFetch('/api/auth/password', { method: 'PUT', body: {} });
      await apiFetch('/api/setup/status');
      expect(expired).not.toHaveBeenCalled();
    });

    it('in app mode the relative path decides, not the server base', async () => {
      appMode();
      vi.stubGlobal('fetch', vi.fn(async () => json(401, { code: 'AUTH_REQUIRED' })));
      await apiFetch('/api/mangas');
      expect(expired).toHaveBeenCalledTimes(1);
    });
  });

  describe('useLatestRequest', () => {
    it('a new request aborts the previous one, only the newest is current; unmount aborts it', () => {
      const { result, unmount } = renderHook(() => useLatestRequest());
      const first = result.current();
      expect(first.isCurrent()).toBe(true);
      const second = result.current();
      expect(first.signal.aborted).toBe(true);
      expect(first.isCurrent()).toBe(false);
      expect(second.isCurrent()).toBe(true);
      unmount();
      expect(second.signal.aborted).toBe(true);
      expect(second.isCurrent()).toBe(false);
    });
  });
});

describe('server images in the app build', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    localStorage.clear();
  });

  it('covers of server paths load from the active server, foreign covers through its cover cache', () => {
    const candidates = [
      { id: 1, title: 'Lokal', cover_image: '/uploads/a.jpg' },
      { id: 2, title: 'Remote', cover_image: 'https://cdn.example/b.jpg' }
    ];
    const props = { candidates, bookTitle: 'X', canEdit: false, onChoose: vi.fn(), onCreateNew: vi.fn(), onClose: vi.fn() };
    const srcs = () => Array.from(document.querySelectorAll('img')).map((img) => img.getAttribute('src'));

    const web = render(<ScanCandidatesDialog {...props} />);
    expect(srcs()).toEqual(['/uploads/a.jpg', '/api/covers?url=https%3A%2F%2Fcdn.example%2Fb.jpg']);
    web.unmount();

    vi.stubEnv('VITE_APP_MODE', 'app');
    setServer({ base: 'https://shelf.example.org' });
    render(<ScanCandidatesDialog {...props} />);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(srcs()).toEqual(['https://shelf.example.org/uploads/a.jpg', 'https://shelf.example.org/api/covers?url=https%3A%2F%2Fcdn.example%2Fb.jpg']);
    expect(Array.from(document.querySelectorAll('img')).map((img) => img.getAttribute('crossorigin')))
      .toEqual(['anonymous', null]);
  });

  it('assetImgProps asks for CORS only for server paths in the app build', () => {
    expect(assetImgProps('/uploads/a.jpg')).toEqual({ src: '/uploads/a.jpg' });
    vi.stubEnv('VITE_APP_MODE', 'app');
    setServer({ base: 'https://shelf.example.org' });
    expect(assetImgProps('/uploads/a.jpg')).toEqual({ src: 'https://shelf.example.org/uploads/a.jpg', crossOrigin: 'anonymous' });
    // the cover cache answers with CORP cross-origin: a plain (no-cors) image load
    expect(assetImgProps('https://cdn.example/b.jpg')).toEqual({ src: 'https://shelf.example.org/api/covers?url=https%3A%2F%2Fcdn.example%2Fb.jpg' });
    expect(assetImgProps('http://cdn.example/c.jpg')).toEqual({ src: 'http://cdn.example/c.jpg' });
    expect(assetImgProps('blob:https://app/1')).toEqual({ src: 'blob:https://app/1' });
    expect(assetImgProps(null)).toEqual({ src: null });
  });

  describe('Android app (page https://localhost, GETs answered natively)', () => {
    const native = (url) => `/_capacitor_http_interceptor_?u=${encodeURIComponent(url)}`;
    beforeEach(() => { vi.stubEnv('VITE_APP_MODE', 'app'); });
    afterEach(() => { delete window.mangashelfNative; });

    it('images of an http server take the native request (mixed content)', () => {
      window.mangashelfNative = { platform: 'android' };
      setServer({ base: 'http://192.168.1.20:3000' });
      expect(assetImgProps('/uploads/a.jpg')).toEqual({ src: native('http://192.168.1.20:3000/uploads/a.jpg'), crossOrigin: 'anonymous' });
      const cover = assetImgProps('https://cdn.example/b.jpg?x=1&y=2').src;
      expect(cover).toBe(native('http://192.168.1.20:3000/api/covers?url=https%3A%2F%2Fcdn.example%2Fb.jpg%3Fx%3D1%26y%3D2'));
      expect(originalCoverUrl(cover)).toBe('https://cdn.example/b.jpg?x=1&y=2');
      expect(originalCoverUrl(native('http://192.168.1.20:3000/uploads/a.jpg'))).toBeNull();
      expect(originalCoverUrl('/_capacitor_http_interceptor_')).toBeNull();
      // links keep the real address
      expect(assetUrl('/uploads/a.jpg')).toBe('http://192.168.1.20:3000/uploads/a.jpg');
    });

    it('an https server and the iPhone app load images directly', () => {
      window.mangashelfNative = { platform: 'android' };
      setServer({ base: 'https://shelf.example.org' });
      expect(assetImgProps('/uploads/a.jpg').src).toBe('https://shelf.example.org/uploads/a.jpg');
      window.mangashelfNative = { platform: 'ios' };
      setServer({ base: 'http://192.168.1.20:3000' });
      expect(assetImgProps('/uploads/a.jpg').src).toBe('http://192.168.1.20:3000/uploads/a.jpg');
    });

    it('asks without If-None-Match, because a 304 fails there', () => {
      const entry = { etag: 'W/"v1"' };
      expect(revalidateHeaders(entry)).toEqual({ 'If-None-Match': 'W/"v1"' });
      window.mangashelfNative = { platform: 'ios' };
      expect(revalidateHeaders(entry)).toEqual({ 'If-None-Match': 'W/"v1"' });
      window.mangashelfNative = { platform: 'android' };
      expect(revalidateHeaders(entry)).toBeUndefined();
      vi.stubEnv('VITE_APP_MODE', '');
      expect(revalidateHeaders(entry)).toEqual({ 'If-None-Match': 'W/"v1"' });
    });
  });

  it('foreign covers go through the server, except in the local app mode (no server)', () => {
    expect(assetImgProps('https://media.example.org/a b.jpg?x=1&y=2')).toEqual({ src: '/api/covers?url=https%3A%2F%2Fmedia.example.org%2Fa%20b.jpg%3Fx%3D1%26y%3D2' });
    vi.stubEnv('VITE_APP_MODE', 'app');
    localStorage.setItem('mangashelf_mode', 'local');
    expect(assetImgProps('https://media.example.org/a.jpg')).toEqual({ src: 'https://media.example.org/a.jpg' });
  });

  it('every <img> of a server path goes through assetImgProps', async () => {
    const files = import.meta.glob('../components/**/*.jsx', { query: '?raw', import: 'default', eager: true });
    const offenders = Object.entries(files).filter(([, text]) => /src=\{assetUrl\(/.test(text)).map(([file]) => file);
    expect(Object.keys(files).length).toBeGreaterThan(20);
    expect(offenders).toEqual([]);
  });
});

describe('app build CSP', () => {
  it('the app build injects a CSP meta that only allows its own scripts', () => {
    const tags = appCspPlugin().transformIndexHtml('<html></html>');
    expect(tags).toEqual([{
      tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: APP_CSP }, injectTo: 'head-prepend'
    }]);
    const directives = Object.fromEntries(APP_CSP.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1).join(' ')]));
    expect(directives).toMatchObject({
      'default-src': "'self'",
      'script-src': "'self' 'wasm-unsafe-eval'",
      'connect-src': "'self' http: https:",
      'object-src': "'none'",
      'base-uri': "'self'",
      'form-action': "'none'"
    });
  });
});

describe('downloads (backup ZIP, snapshot, CSV)', () => {
  beforeEach(() => {
    localStorage.clear();
    setStorageAdapter(null);
    resetServers();
    resetConnection();
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    delete URL.createObjectURL;
    delete URL.revokeObjectURL;
  });

  const clicks = () => {
    const seen = [];
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { seen.push({ href: this.getAttribute('href'), download: this.getAttribute('download') }); });
    return { seen, spy };
  };

  it('the browser build follows a plain link (the cookie authenticates)', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { seen } = clicks();
    expect(await downloadFile('/api/export/csv', { filename: 'sammlung.csv' })).toBeNull();
    expect(seen).toEqual([{ href: '/api/export/csv', download: 'sammlung.csv' }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('the app build fetches with the bearer token, reports progress and saves under the server\'s file name', async () => {
    appMode();
    const body = { text: 'PK-zip-data', size: 11 };
    const fetchMock = vi.fn(async () => new Response(body.text, {
      status: 200,
      headers: { 'Content-Type': 'application/zip', 'Content-Length': String(body.size), 'Content-Disposition': "attachment; filename*=UTF-8''manga-shelf-backup-2026.zip" }
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { seen } = clicks();
    const progress = [];
    const saved = await downloadFile('/api/backup', { onProgress: (loaded, total) => progress.push([loaded, total]) });
    expect(fetchMock.mock.calls[0][0]).toBe('https://shelf.example.org/api/backup');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer tok-123');
    expect(saved.filename).toBe('manga-shelf-backup-2026.zip');
    expect(saved.bytes).toBeGreaterThan(0);
    expect(seen).toEqual([{ href: 'blob:x', download: 'manga-shelf-backup-2026.zip' }]);
    expect(progress[0]).toEqual([0, body.size]);
    expect(progress.at(-1)).toEqual([body.size, body.size]);
  });

  it('a failed download rejects with the server text; downloadName reads both header forms', async () => {
    appMode();
    vi.stubGlobal('fetch', vi.fn(async () => json(403, { error: 'Nur für Admins' })));
    await expect(downloadFile('/api/backup')).rejects.toMatchObject({ status: 403, message: 'Nur für Admins' });
    const named = (value) => downloadName({ headers: new Headers(value ? { 'Content-Disposition': value } : {}) }, 'x.bin');
    expect(named('attachment; filename="export.csv"')).toBe('export.csv');
    expect(named("attachment; filename*=UTF-8''B%C3%BCcher.csv; filename=\"x.csv\"")).toBe('Bücher.csv');
    expect(named(null)).toBe('x.bin');
  });

  it('useDownload shows the progress while it runs and reports errors as a toast', async () => {
    appMode();
    let release;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { release = () => resolve(new Response('a,b', { status: 200 })); })));
    clicks();
    const { result } = renderHook(() => useDownload());
    expect(result.current.needed).toBe(true);
    let pending;
    act(() => { pending = result.current.start('/api/export/csv', { filename: 'sammlung.csv' }); });
    expect(result.current.busy).toBe(true);
    await act(async () => { release(); expect(await pending).toBe(true); });
    expect(result.current.progress).toBeNull();
  });
});
