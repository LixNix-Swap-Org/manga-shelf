// The Android app updates itself without the Play Store: the app looks for a newer GitHub release, asks the person and
// hands the checked APK to the system installer (mobile/plugins/mangashelf-native AppUpdatePlugin). Android never
// installs silently: it asks once for "Install unknown apps" and again before every update. This module holds the
// build gate, the feature detection, the per-device setting in Preferences and the pure decisions; the network part is
// appUpdateCheck.js, the sheet AppUpdateHost.jsx, the settings part AppUpdateSettings.jsx.
import { compareVersions, isVersion } from '../../utils/whatsNew.js';

export const APP_UPDATE_KEY = 'app-update-test';
// the one gate of every lazy import: Rollup drops the chunks when the build folds it to false
export const APP_UPDATE_BUILD = import.meta.env.VITE_APP_MODE === 'app';
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
export const LATER_MS = 24 * 60 * 60 * 1000;
// the start of the app comes first (connection, first screen), the check a little later
export const START_DELAY_MS = 4000;
// settings and the sheet talk through events: "Jetzt prüfen" or "Auf X aktualisieren" open the sheet, a write refreshes
export const APP_UPDATE_OPEN_EVENT = 'mangashelf:app-update-open';
export const APP_UPDATE_CHANGED_EVENT = 'mangashelf:app-update-changed';

/** The native bridge when it carries AppUpdate and Preferences (Android app, bridge version 5 and up), otherwise null. */
export function appUpdateBridge(win = globalThis.window) {
  if (import.meta.env.VITE_APP_MODE !== 'app') return null;
  const native = win?.mangashelfNative;
  const p = native?.plugins;
  return native?.platform === 'android' && p?.AppUpdate && p.Preferences ? native : null;
}

export const appUpdateAvailable = (win) => appUpdateBridge(win) !== null;

const DEFAULT_STATE = Object.freeze({ enabled: true, checkedAt: 0, latest: null, skipped: null, laterUntil: 0 });

/** A stored release as the sheet needs it, or null when anything is off. */
export function cleanLatest(value) {
  if (!value || typeof value !== 'object' || !isVersion(value.version)) return null;
  const https = (url) => (typeof url === 'string' && url.startsWith('https://') ? url : null);
  const items = Array.isArray(value.items)
    ? value.items.filter((i) => i && typeof i.title === 'string').slice(0, 20).map((i) => ({ title: i.title, text: typeof i.text === 'string' ? i.text : '' }))
    : [];
  return {
    version: value.version,
    apkUrl: https(value.apkUrl),
    sumsUrl: https(value.sumsUrl),
    page: https(value.page),
    size: Number.isFinite(value.size) && value.size > 0 ? value.size : null,
    items,
    language: typeof value.language === 'string' ? value.language : null
  };
}

/** The stored state of this device (switch on by default). */
export async function readState(native) {
  try {
    const raw = (await native.plugins.Preferences.get({ key: APP_UPDATE_KEY }))?.value;
    const stored = raw ? JSON.parse(raw) : {};
    return {
      enabled: stored.enabled !== false,
      checkedAt: Number(stored.checkedAt) || 0,
      latest: cleanLatest(stored.latest),
      skipped: isVersion(stored.skipped) ? stored.skipped : null,
      laterUntil: Number(stored.laterUntil) || 0
    };
  } catch (_) {
    return { ...DEFAULT_STATE };
  }
}

// every write runs after the one before, so a "Später" never lands under the result of a check that started earlier
let queue = Promise.resolve();

/** Merges `patch` into the stored state and announces it. Returns the new state. */
export function writeState(native, patch) {
  const run = queue.then(async () => {
    const next = { ...(await readState(native)), ...patch };
    await native.plugins.Preferences.set({ key: APP_UPDATE_KEY, value: JSON.stringify(next) });
    globalThis.window?.dispatchEvent?.(new CustomEvent(APP_UPDATE_CHANGED_EVENT, { detail: next }));
    return next;
  });
  queue = run.catch(() => {});
  return run;
}

/** Whether a check is due: switched on and the last one is a day old (or `force`). */
export const checkDue = (state, now, force = false) => Boolean(state?.enabled) && (force || !state.checkedAt || now - state.checkedAt >= CHECK_EVERY_MS || now < state.checkedAt);

const BUILD_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '';

/** The installed version: Android's versionName leaves out "-beta.N" (mobile/scripts/sync-version.js), so a beta build adds it and is offered its finished version. */
export const installedVersion = (versionName, build = BUILD_VERSION) => (isVersion(build) && build.startsWith(`${versionName}-`) ? build : versionName);

/** Whether the stored release is newer than the installed version. */
export const isNewer = (latest, installed) => Boolean(latest) && isVersion(installed) && compareVersions(latest.version, installed) > 0;

/** Whether the sheet comes up by itself: newer, not skipped, not put off. A request from the settings skips the last two. */
export function shouldOffer(state, installed, now, { asked = false } = {}) {
  if (!state?.latest || !isNewer(state.latest, installed)) return false;
  if (asked) return true;
  if (!state.enabled) return false;
  if (state.skipped === state.latest.version) return false;
  return !(state.laterUntil > now);
}

/** Readable size: "28 MB". */
export const megabytes = (bytes) => Math.max(1, Math.round((Number(bytes) || 0) / (1024 * 1024)));
