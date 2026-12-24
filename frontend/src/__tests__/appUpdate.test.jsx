// The Android app updates itself from a GitHub release: the pure parts (release answer, checksums, news, decisions), the
// stored state, the sheet over a fake AppUpdate plugin and the settings section; the build gate keeps it out of the web.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// APP_UPDATE_BUILD is read when appUpdateState loads (the build folds it)
vi.hoisted(() => { vi.stubEnv('VITE_APP_MODE', 'app'); });
import fs from 'fs';
import path from 'path';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { fakeResponse } from './fakeResponse';
import {
  APP_UPDATE_BUILD, APP_UPDATE_KEY, APP_UPDATE_OPEN_EVENT, CHECK_EVERY_MS, LATER_MS, appUpdateBridge, checkDue, cleanLatest,
  installedVersion, isNewer, readState, shouldOffer, writeState
} from '../app/appUpdate/appUpdateState';
import {
  LATEST_URL, apkName, changelogUrl, checksumFor, fetchChecksum, fetchLatest, newItems, releaseFromApi
} from '../app/appUpdate/appUpdateCheck';
import AppUpdateHost, { APP_UPDATE_ERRORS, errorKind } from '../app/appUpdate/AppUpdateHost';
import AppUpdateSettings from '../app/appUpdate/AppUpdateSettings';

const BASE = 'https://github.com/LixNix-Swap-Org/manga-shelf/releases/download/v4.6.0/';
const SHA = 'a'.repeat(64);

function release(version = '4.6.0', extra = {}) {
  const base = `https://github.com/LixNix-Swap-Org/manga-shelf/releases/download/v${version}/`;
  return {
    tag_name: `v${version}`,
    draft: false,
    prerelease: false,
    html_url: `https://github.com/LixNix-Swap-Org/manga-shelf/releases/tag/v${version}`,
    assets: [
      { name: apkName(version), size: 29426755, browser_download_url: `${base}${apkName(version)}` },
      { name: 'SHA256SUMS.txt', size: 2304, browser_download_url: `${base}SHA256SUMS.txt` },
      { name: 'pterodactyl-manga-shelf.zip', size: 1, browser_download_url: `${base}pterodactyl-manga-shelf.zip` }
    ],
    ...extra
  };
}

const CHANGELOG = [
  '# Changelog',
  '',
  '## 4.6.0 – 2026-12-20',
  '',
  '### Für alle',
  '- **Angemeldet bleiben:** Jede Nutzung verlängert die Anmeldung um 30 Tage.',
  '- **App aktualisiert sich selbst:** Die Android-App fragt nach einer neuen Version. [Zu den Einstellungen](app:einstellungen)',
  '',
  '### Changes',
  '- **Sliding sign-in:** every use renews it (`user_sessions`).',
  '',
  '## 4.5.1 – 2026-12-15',
  '',
  '### Für alle',
  '- **Tablet:** Die Einkaufsliste ist nicht mehr abgeschnitten.',
  '',
  '## 4.5.0 – 2026-12-10',
  '',
  '### Für alle',
  '- **Nicht kaufen:** Schon in der installierten Version.',
  ''
].join('\n');

function stubGitHub({ latest = release(), sums = `${SHA}  ${apkName('4.6.0')}\n${'b'.repeat(64)}  other.zip\n`, changelog = CHANGELOG, fail = false } = {}) {
  const fetchMock = vi.fn(async (url) => {
    if (fail) throw new TypeError('Failed to fetch');
    if (url === LATEST_URL) return fakeResponse(200, latest);
    if (url.endsWith('/SHA256SUMS.txt')) return fakeResponse(200, undefined, { raw: sums, type: 'text/plain' });
    if (url.startsWith('https://raw.githubusercontent.com/')) return fakeResponse(200, undefined, { raw: changelog, type: 'text/plain' });
    return fakeResponse(404, { message: 'Not Found' });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function fakeUpdateBridge({ version = '4.5.0', canInstall = true, ready = null, stored = null, grant = true, downloadError = null } = {}) {
  const prefs = new Map(stored ? [[APP_UPDATE_KEY, JSON.stringify(stored)]] : []);
  const listeners = {};
  let allowed = canInstall;
  const AppUpdate = {
    info: vi.fn(async () => ({ versionName: version, versionCode: 4005000, canInstall: allowed, ready })),
    openInstallSettings: vi.fn(async () => {
      allowed = grant;
      return { canInstall: allowed };
    }),
    download: vi.fn(async () => {
      (listeners.progress || []).forEach((fn) => fn({ loaded: 10 * 1024 * 1024, total: 28 * 1024 * 1024 }));
      if (downloadError) throw Object.assign(new Error('nope'), { code: downloadError });
      return { version: '4.6.0', versionCode: 4006000 };
    }),
    cancel: vi.fn(async () => {}),
    install: vi.fn(async () => {}),
    cleanup: vi.fn(async () => {}),
    addListener: vi.fn(async (event, fn) => {
      (listeners[event] ||= []).push(fn);
      return { remove: vi.fn(() => { listeners[event] = listeners[event].filter((f) => f !== fn); }) };
    })
  };
  const native = {
    version: 5,
    platform: 'android',
    plugins: {
      AppUpdate,
      Preferences: {
        get: vi.fn(async ({ key }) => ({ value: prefs.has(key) ? prefs.get(key) : null })),
        set: vi.fn(async ({ key, value }) => { prefs.set(key, value); })
      },
      App: { addListener: vi.fn(async () => ({ remove: vi.fn() })) }
    }
  };
  return { native, AppUpdate, prefs, stored: () => JSON.parse(prefs.get(APP_UPDATE_KEY) || '{}') };
}

const LATEST = { version: '4.6.0', apkUrl: `${BASE}${apkName('4.6.0')}`, sumsUrl: `${BASE}SHA256SUMS.txt`, page: 'https://github.com/LixNix-Swap-Org/manga-shelf/releases/tag/v4.6.0', size: 29426755, items: [{ title: 'Angemeldet bleiben', text: 'Jede Nutzung verlängert die Anmeldung.' }], language: 'de' };

afterEach(() => {
  delete window.mangashelfNative;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('build gate and feature detection', () => {
  it('only the Android app build with the AppUpdate plugin', () => {
    expect(APP_UPDATE_BUILD).toBe(true);
    const { native } = fakeUpdateBridge();
    expect(appUpdateBridge({ mangashelfNative: native })).toBe(native);
    expect(appUpdateBridge({ mangashelfNative: { ...native, platform: 'ios' } })).toBeNull();
    expect(appUpdateBridge({ mangashelfNative: { ...native, plugins: { Preferences: native.plugins.Preferences } } })).toBeNull();
    expect(appUpdateBridge({})).toBeNull();
  });

  it('every import of the feature sits behind APP_UPDATE_BUILD, so the web build has none of it', () => {
    const src = (file) => fs.readFileSync(path.resolve(import.meta.dirname, '..', file), 'utf-8');
    expect(src('App.jsx')).toMatch(/APP_UPDATE_BUILD \? lazy\(\(\) => import\('\.\/app\/appUpdate\/AppUpdateHost'\)\) : null/);
    expect(src('components/modals/AccountModal.jsx')).toMatch(/APP_UPDATE_BUILD \? lazy\(\(\) => import\('\.\.\/\.\.\/app\/appUpdate\/AppUpdateSettings'\)\) : null/);
  });
});

describe('release answer, checksums and news', () => {
  it('takes the Android APK and SHA256SUMS.txt of this repository only', () => {
    expect(releaseFromApi(release())).toMatchObject({ version: '4.6.0', apkUrl: `${BASE}${apkName('4.6.0')}`, sumsUrl: `${BASE}SHA256SUMS.txt`, size: 29426755 });
    expect(releaseFromApi(release('4.6.0', { prerelease: true }))).toBeNull();
    expect(releaseFromApi(release('4.6.0', { draft: true }))).toBeNull();
    expect(releaseFromApi(release('4.6.0', { tag_name: 'v4.6' }))).toBeNull();
    const noApk = release();
    noApk.assets = noApk.assets.filter((a) => !a.name.endsWith('.apk'));
    expect(releaseFromApi(noApk)).toBeNull();
    const foreign = release();
    foreign.assets[0].browser_download_url = 'https://evil.example/manga-shelf-4.6.0-android.apk';
    expect(releaseFromApi(foreign)).toBeNull();
    expect(releaseFromApi(release('4.6.0', { html_url: 'https://evil.example/' })).page).toBe('https://github.com/LixNix-Swap-Org/manga-shelf/releases/latest');
  });

  it('reads the checksum of one file from SHA256SUMS.txt (text and binary mode)', () => {
    const sums = `${'A'.repeat(64)}  manga-shelf-4.6.0-android.apk\n${'c'.repeat(64)} *other.bin\n`;
    expect(checksumFor(sums, 'manga-shelf-4.6.0-android.apk')).toBe('a'.repeat(64));
    expect(checksumFor(sums, 'other.bin')).toBe('c'.repeat(64));
    expect(checksumFor(sums, 'missing.apk')).toBeNull();
    expect(checksumFor('garbage', 'x')).toBeNull();
  });

  it('lists the "Für alle" items of every version after the installed one, newest first', () => {
    const items = newItems(CHANGELOG, { installed: '4.5.0', latest: '4.6.0', language: 'de' });
    expect(items.map((i) => i.title)).toEqual(['Angemeldet bleiben', 'App aktualisiert sich selbst', 'Tablet']);
    expect(items[1].text).toBe('Die Android-App fragt nach einer neuen Version.');
    // another UI language: the non-technical English sections
    expect(newItems(CHANGELOG, { installed: '4.5.1', latest: '4.6.0', language: 'en' }).map((i) => i.title)).toEqual(['Sliding sign-in']);
  });

  it('fetchLatest: the release with its news; no CHANGELOG means no items; no request for news when nothing is newer', async () => {
    const fetchMock = stubGitHub();
    const { latest } = await fetchLatest({ installed: '4.5.0', language: 'de' });
    expect(latest).toMatchObject({ version: '4.6.0', language: 'de' });
    expect(latest.items).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledWith(changelogUrl('v4.6.0'), expect.anything());

    stubGitHub({ changelog: null });
    vi.stubGlobal('fetch', vi.fn(async (url) => (url === LATEST_URL ? fakeResponse(200, release()) : fakeResponse(404, {}))));
    expect((await fetchLatest({ installed: '4.5.0' })).latest.items).toEqual([]);

    const current = stubGitHub({ latest: release('4.5.0') });
    expect((await fetchLatest({ installed: '4.5.0' })).latest.version).toBe('4.5.0');
    expect(current).toHaveBeenCalledTimes(1);

    stubGitHub({ fail: true });
    await expect(fetchLatest({ installed: '4.5.0' })).rejects.toThrow();
  });

  it('fetchChecksum refuses a release whose APK is not listed', async () => {
    stubGitHub();
    expect(await fetchChecksum(LATEST)).toBe(SHA);
    stubGitHub({ sums: `${SHA}  something-else.apk\n` });
    await expect(fetchChecksum(LATEST)).rejects.toMatchObject({ code: 'checksum' });
  });
});

describe('stored state and decisions', () => {
  it('switch on by default, broken values dropped, writes merged', async () => {
    const { native, stored } = fakeUpdateBridge();
    expect(await readState(native)).toEqual({ enabled: true, checkedAt: 0, latest: null, skipped: null, laterUntil: 0 });
    await writeState(native, { checkedAt: 5, latest: LATEST });
    await writeState(native, { skipped: '4.6.0' });
    expect(stored()).toMatchObject({ checkedAt: 5, skipped: '4.6.0', latest: { version: '4.6.0' } });
    expect(cleanLatest({ ...LATEST, apkUrl: 'http://insecure/x.apk' }).apkUrl).toBeNull();
    expect(cleanLatest({ version: 'v4' })).toBeNull();
  });

  it('a check once a day, only while switched on', () => {
    const now = 10 * CHECK_EVERY_MS;
    expect(checkDue({ enabled: true, checkedAt: 0 }, now)).toBe(true);
    expect(checkDue({ enabled: true, checkedAt: now - 1000 }, now)).toBe(false);
    expect(checkDue({ enabled: true, checkedAt: now - CHECK_EVERY_MS }, now)).toBe(true);
    expect(checkDue({ enabled: true, checkedAt: now - 1000 }, now, true)).toBe(true);
    expect(checkDue({ enabled: false, checkedAt: 0 }, now, true)).toBe(false);
    // a clock set back does not stop the check
    expect(checkDue({ enabled: true, checkedAt: now + 5000 }, now)).toBe(true);
  });

  it('offers a newer version unless skipped or put off; asked from the settings it always does', () => {
    const now = 1000;
    const state = { enabled: true, latest: LATEST, skipped: null, laterUntil: 0 };
    expect(shouldOffer(state, '4.5.0', now)).toBe(true);
    expect(shouldOffer(state, '4.6.0', now)).toBe(false);
    expect(shouldOffer(state, '4.7.0', now)).toBe(false);
    expect(shouldOffer({ ...state, skipped: '4.6.0' }, '4.5.0', now)).toBe(false);
    expect(shouldOffer({ ...state, skipped: '4.5.9' }, '4.5.0', now)).toBe(true);
    expect(shouldOffer({ ...state, laterUntil: now + 1 }, '4.5.0', now)).toBe(false);
    expect(shouldOffer({ ...state, enabled: false }, '4.5.0', now)).toBe(false);
    expect(shouldOffer({ ...state, skipped: '4.6.0', enabled: false }, '4.5.0', now, { asked: true })).toBe(true);
    expect(shouldOffer({ ...state, latest: null }, '4.5.0', now, { asked: true })).toBe(false);
  });

  it('maps native error codes onto the texts', () => {
    expect(errorKind('checksum')).toBe('checksum');
    expect(errorKind('package')).toBe('older');
    expect(errorKind('too_big')).toBe('failed');
    expect(errorKind(undefined)).toBe('failed');
    expect(Object.keys(APP_UPDATE_ERRORS)).toEqual(['network', 'checksum', 'signature', 'space', 'older', 'failed']);
  });
});

describe('the sheet', () => {
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });

  const startHost = async (bridge) => {
    window.mangashelfNative = bridge.native;
    render(<AppUpdateHost />);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  };

  it('checks a little after the start and offers the newer version with its news', async () => {
    const fetchMock = stubGitHub();
    const bridge = fakeUpdateBridge();
    await startHost(bridge);
    expect(await screen.findByRole('heading', { name: 'Neue Version verfügbar: 4.6.0' })).toBeTruthy();
    expect(screen.getByText(/Du hast 4\.5\.0 · Download 28 MB/)).toBeTruthy();
    expect(screen.getByText('Angemeldet bleiben')).toBeTruthy();
    expect(screen.queryByText('Tablet')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(LATEST_URL, expect.anything());
    expect(bridge.stored()).toMatchObject({ latest: { version: '4.6.0' } });
    expect(bridge.stored().checkedAt).toBeGreaterThan(0);
  });

  it('a beta knows its finished version as newer: Android names both X.Y.Z', () => {
    expect(installedVersion('4.6.0', '4.6.0-beta.3')).toBe('4.6.0-beta.3');
    expect(isNewer(LATEST, installedVersion('4.6.0', '4.6.0-beta.3'))).toBe(true);
    expect(installedVersion('4.6.0', '4.6.0')).toBe('4.6.0');
    expect(isNewer(LATEST, installedVersion('4.6.0', '4.6.0'))).toBe(false);
    expect(installedVersion('4.5.0', '4.6.0-beta.3')).toBe('4.5.0');
  });

  it('stays closed when the installed app is current, and drops downloaded leftovers', async () => {
    stubGitHub({ latest: release('4.5.0') });
    const bridge = fakeUpdateBridge();
    await startHost(bridge);
    await waitFor(() => expect(bridge.AppUpdate.cleanup).toHaveBeenCalled());
    expect(screen.queryByTestId('app-update-sheet')).toBeNull();
  });

  it('no network request inside a day: the stored release is offered', async () => {
    const fetchMock = stubGitHub();
    const bridge = fakeUpdateBridge({ stored: { enabled: true, checkedAt: Date.now() - 1000, latest: LATEST } });
    await startHost(bridge);
    expect(await screen.findByTestId('app-update-sheet')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('"Später" puts it off for a day, "Diese Version überspringen" until the next version', async () => {
    stubGitHub();
    const bridge = fakeUpdateBridge();
    await startHost(bridge);
    // the X and the button below both say "Später"
    const laterButtons = await screen.findAllByRole('button', { name: 'Später' });
    expect(laterButtons).toHaveLength(2);
    fireEvent.click(laterButtons[1]);
    await waitFor(() => expect(bridge.stored().laterUntil).toBeGreaterThan(Date.now() + LATER_MS - 60000));
    expect(screen.queryByTestId('app-update-sheet')).toBeNull();

    act(() => { window.dispatchEvent(new CustomEvent(APP_UPDATE_OPEN_EVENT)); });
    fireEvent.click(await screen.findByRole('button', { name: 'Diese Version überspringen' }));
    await waitFor(() => expect(bridge.stored().skipped).toBe('4.6.0'));
    expect(bridge.AppUpdate.cleanup).toHaveBeenCalled();
  });

  it('download with the listed checksum, then once "Einmal erlauben", then the installer', async () => {
    stubGitHub();
    const bridge = fakeUpdateBridge({ canInstall: false });
    await startHost(bridge);
    fireEvent.click(await screen.findByRole('button', { name: 'Jetzt aktualisieren' }));
    expect(await screen.findByRole('heading', { name: 'Einmal erlauben' })).toBeTruthy();
    expect(bridge.AppUpdate.download).toHaveBeenCalledWith({ url: LATEST.apkUrl, sha256: SHA, version: '4.6.0' });
    expect(bridge.AppUpdate.install).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Zu den Einstellungen' }));
    expect(await screen.findByRole('heading', { name: 'Android fragt jetzt nach' })).toBeTruthy();
    expect(bridge.AppUpdate.install).toHaveBeenCalledWith({ version: '4.6.0' });
  });

  it('permission still missing after the settings: says so and stays', async () => {
    stubGitHub();
    const bridge = fakeUpdateBridge({ canInstall: false, grant: false });
    await startHost(bridge);
    fireEvent.click(await screen.findByRole('button', { name: 'Jetzt aktualisieren' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Zu den Einstellungen' }));
    expect(await screen.findByText(/Noch nicht erlaubt/)).toBeTruthy();
    expect(bridge.AppUpdate.install).not.toHaveBeenCalled();
  });

  it('an APK already downloaded and checked installs without a second download', async () => {
    stubGitHub();
    const bridge = fakeUpdateBridge({ ready: '4.6.0' });
    await startHost(bridge);
    expect(await screen.findByText(/bereits geladen/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Jetzt installieren' }));
    await waitFor(() => expect(bridge.AppUpdate.install).toHaveBeenCalledWith({ version: '4.6.0' }));
    expect(bridge.AppUpdate.download).not.toHaveBeenCalled();
  });

  it('a file signed with another key: the reason and only the release page, no retry', async () => {
    stubGitHub();
    const bridge = fakeUpdateBridge({ downloadError: 'signature' });
    await startHost(bridge);
    fireEvent.click(await screen.findByRole('button', { name: 'Jetzt aktualisieren' }));
    expect(await screen.findByText(APP_UPDATE_ERRORS.signature)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Release-Seite öffnen' })).toBeTruthy();
  });

  it('a network error offers "Erneut versuchen"; a cancelled download closes quietly', async () => {
    stubGitHub();
    const bridge = fakeUpdateBridge({ downloadError: 'network' });
    await startHost(bridge);
    fireEvent.click(await screen.findByRole('button', { name: 'Jetzt aktualisieren' }));
    expect(await screen.findByText(APP_UPDATE_ERRORS.network)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeTruthy();

    bridge.AppUpdate.download.mockImplementationOnce(async () => { throw Object.assign(new Error('x'), { code: 'cancelled' }); });
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(() => expect(screen.queryByTestId('app-update-sheet')).toBeNull());
  });
});

describe('the settings section', () => {
  it('shows the installed version, checks on demand and opens the sheet', async () => {
    stubGitHub();
    const bridge = fakeUpdateBridge();
    window.mangashelfNative = bridge.native;
    const opened = vi.fn();
    window.addEventListener(APP_UPDATE_OPEN_EVENT, opened);
    render(<AppUpdateSettings />);
    expect(await screen.findByText('Installiert: 4.5.0')).toBeTruthy();
    expect(screen.getByText('Noch nie geprüft')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Jetzt prüfen' }));
    expect(await screen.findByText('Neu verfügbar: 4.6.0')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Auf 4.6.0 aktualisieren' }));
    expect(opened).toHaveBeenCalled();
    window.removeEventListener(APP_UPDATE_OPEN_EVENT, opened);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Beim Start nach neuen Versionen suchen' }));
    await waitFor(() => expect(bridge.stored().enabled).toBe(false));
  });

  it('a skipped version can be shown again; an unreachable GitHub is named', async () => {
    const bridge = fakeUpdateBridge({ stored: { enabled: true, checkedAt: Date.now(), latest: LATEST, skipped: '4.6.0' } });
    window.mangashelfNative = bridge.native;
    stubGitHub({ fail: true });
    render(<AppUpdateSettings />);
    expect(await screen.findByText('Übersprungen: 4.6.0', { exact: false })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Wieder anzeigen' }));
    await waitFor(() => expect(bridge.stored().skipped).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Jetzt prüfen' }));
    expect(await screen.findByText('Prüfen hat nicht geklappt. Bist du online?')).toBeTruthy();
  });

  it('renders nothing outside the Android app', () => {
    const { container } = render(<AppUpdateSettings />);
    expect(container.innerHTML).toBe('');
  });
});
