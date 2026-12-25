// The network part of the app update: the newest release of this repository on GitHub (its Android APK and
// SHA256SUMS.txt) and what is new since the installed version (the "Für alle" items of the CHANGELOG at that tag).
// In the app Capacitor's native HTTP answers fetch, so GitHub's missing CORS headers on release files do not matter.
import { compareVersions, forAllItems, isVersion, parseChangelog } from '../../utils/whatsNew.js';

export const REPOSITORY = 'LixNix-Swap-Org/manga-shelf';
export const LATEST_URL = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
export const DOWNLOAD_PREFIX = `https://github.com/${REPOSITORY}/releases/download/`;
export const RELEASES_PAGE = `https://github.com/${REPOSITORY}/releases/latest`;
export const changelogUrl = (tag) => `https://raw.githubusercontent.com/${REPOSITORY}/${encodeURIComponent(tag)}/CHANGELOG.md`;
export const apkName = (version) => `manga-shelf-${version}-android.apk`;
export const SUMS_NAME = 'SHA256SUMS.txt';
const TIMEOUT_MS = 15000;
const MAX_ITEMS = 20;

async function getText(fetchImpl, url, { accept } = {}) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), TIMEOUT_MS) : null;
  try {
    const res = await fetchImpl(url, { headers: accept ? { Accept: accept } : {}, signal: controller?.signal });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    return await res.text();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The release of a GitHub "latest release" answer as the sheet stores it, or null without an Android APK. */
export function releaseFromApi(data) {
  const tag = typeof data?.tag_name === 'string' ? data.tag_name : '';
  const version = tag.replace(/^v/, '');
  if (!isVersion(version) || data.draft || data.prerelease) return null;
  const assets = Array.isArray(data.assets) ? data.assets : [];
  const asset = (name) => assets.find((a) => a?.name === name);
  const apk = asset(apkName(version));
  const sums = asset(SUMS_NAME);
  const inRepo = (url) => typeof url === 'string' && url.startsWith(DOWNLOAD_PREFIX);
  if (!apk || !inRepo(apk.browser_download_url) || !sums || !inRepo(sums.browser_download_url)) return null;
  return {
    version,
    tag,
    apkUrl: apk.browser_download_url,
    sumsUrl: sums.browser_download_url,
    page: typeof data.html_url === 'string' && data.html_url.startsWith(`https://github.com/${REPOSITORY}/`) ? data.html_url : RELEASES_PAGE,
    size: Number(apk.size) || null
  };
}

/**
 * What is new between the installed version (exclusive) and `latest` (inclusive), newest first: the "Für alle" items of
 * a German UI, else the items of the non-technical sections (as "Was ist neu" shows them).
 */
export function newItems(changelogText, { installed, latest, language = 'de' }) {
  const items = [];
  for (const entry of parseChangelog(changelogText)) {
    if (compareVersions(entry.version, latest) > 0 || (isVersion(installed) && compareVersions(entry.version, installed) <= 0)) continue;
    for (const item of forAllItems(entry, language).items) {
      const title = item.title || item.text;
      if (title) items.push({ title, text: item.title ? item.text : '' });
    }
  }
  return items.slice(0, MAX_ITEMS);
}

/** The SHA-256 of `name` in a SHA256SUMS.txt ("<hex>  <name>" or "<hex> *<name>"), or null. */
export function checksumFor(sumsText, name) {
  for (const line of String(sumsText || '').split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line);
    if (match && match[2] === name) return match[1].toLowerCase();
  }
  return null;
}

/**
 * The newest release with its news for this device: `{ latest }` with items when it is newer than `installed`
 * (CHANGELOG errors leave the items empty), `{ latest: null }` without an Android APK. Network errors throw.
 */
export async function fetchLatest({ installed, language = 'de', fetchImpl = (...a) => globalThis.fetch(...a) }) {
  const data = JSON.parse(await getText(fetchImpl, LATEST_URL, { accept: 'application/vnd.github+json' }));
  let release = releaseFromApi(data);
  // update test: until 4.6.0 is out, offer 4.6.0-beta.7 (its APK carries versionName 4.6.0)
  if (!release || compareVersions(release.version, installed) <= 0) {
    const beta = JSON.parse(await getText(fetchImpl, `https://api.github.com/repos/${REPOSITORY}/releases/tags/v4.6.0-beta.7`, { accept: 'application/vnd.github+json' }));
    const apk = beta.assets.find((a) => a.name === 'manga-shelf-4.6.0-beta.7-android.apk');
    const sums = beta.assets.find((a) => a.name === SUMS_NAME);
    release = { version: '4.6.0', tag: beta.tag_name, apkUrl: apk.browser_download_url, sumsUrl: sums.browser_download_url, page: beta.html_url, size: apk.size };
  }
  if (!release) return { latest: null };
  let items = [];
  if (!isVersion(installed) || compareVersions(release.version, installed) > 0) {
    try {
      items = newItems(await getText(fetchImpl, changelogUrl(release.tag)), { installed, latest: release.version, language });
    } catch (_) {
      items = [];
    }
  }
  const { tag: _tag, ...latest } = release;
  return { latest: { ...latest, items, language } };
}

/** The checksum of the release's APK from its SHA256SUMS.txt; throws `code: 'checksum'` when it is not listed. */
export async function fetchChecksum(latest, { fetchImpl = (...a) => globalThis.fetch(...a) } = {}) {
  const sha = checksumFor(await getText(fetchImpl, latest.sumsUrl), latest.apkUrl.split('/').pop());
  if (!sha) throw Object.assign(new Error('checksum missing'), { code: 'checksum' }); // i18n-ignore: internal code
  return sha;
}
