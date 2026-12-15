// The three ways between the standalone mode and a server, all on the existing backup format:
// "Auf Server übertragen" (app ZIP -> inspect/restore on a fresh server), "Zusammenführen" (CSV -> dry run -> import)
// and "Vom Server holen" (backup ZIP as admin, the offline snapshot otherwise). Requests go to the given server
// address directly with the bearer token of a sign-in made here, never through the local transport.
import { normalizeBase, isSecureEnough, INSECURE_URL_TEXT } from './serverStore.js';
import { buildBackupZip, readBackupZip, restorableUploadName } from '../local/backupZip.js';
import { LOCAL_PASSWORD_HASH } from '../local/sanitize.js';
import { uploadAndInspectBackup } from '../utils/backupUpload.js';
import { statusMessage } from '../utils/api.js';
import imageCheck from '../../../core/lib/imageCheck.js';
import owners from '../../../core/lib/owners.js';
import marks from '../../../core/lib/marks.js';
import copies from '../../../core/lib/copies.js';
import wishes from '../../../core/lib/wishes.js';
import usernames from '../../../core/lib/usernames.js';
import { t } from '../i18n/index.js';
import { serverText } from '../i18n/serverText.js';

export class TakeoverError extends Error {
  constructor(message, { status = 0, code = null, data = null } = {}) {
    super(message);
    this.name = 'TakeoverError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

// i18n
const NETWORK_TEXT = 'Server nicht erreichbar – Adresse und Verbindung prüfen.';

/** The server address as stored (https, or http in the home network); throws with a German message otherwise. */
export function checkedBase(url) {
  const base = normalizeBase(url);
  if (!base) throw new TakeoverError(t('Bitte eine Adresse mit http:// oder https:// eingeben.'));
  if (!isSecureEnough(base)) throw new TakeoverError(t(INSECURE_URL_TEXT));
  return base;
}

async function callResponse(session, path, { method = 'GET', body, rawBody, form, raw = false, headers: extraHeaders, signal, fetchImpl = session.fetchImpl || globalThis.fetch } = {}) {
  const headers = { 'X-Client': 'app', ...extraHeaders };
  if (session.token) headers.Authorization = `Bearer ${session.token}`;
  let payload;
  if (form) payload = form;
  else if (rawBody !== undefined) payload = rawBody;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetchImpl(`${session.base}${path}`, { method, headers, body: payload, credentials: 'omit', signal });
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') throw err;
    throw new TakeoverError(t(NETWORK_TEXT), { code: 'NETWORK' });
  }
  if (raw && res.ok) return { ok: true, status: res.status, data: null, res };
  let data = null;
  try { data = await res.json(); } catch (_) { /* not JSON */ }
  return { ok: res.ok, status: res.status, data, res };
}

function toTakeoverError({ status, data }) {
  return new TakeoverError(
    serverText(data) || statusMessage(status),
    { status, code: data?.code || null, data }
  );
}

async function call(session, path, options = {}) {
  const result = await callResponse(session, path, options);
  if (!result.ok) throw toTakeoverError(result);
  return options.raw ? result.res : result.data;
}

const sessionOf = (base, data, fetchImpl) => {
  if (!data?.token || !data.user) throw new TakeoverError(t('Der Server hat keine Sitzung für die App ausgegeben (Version zu alt?).'));
  return { base, token: data.token, user: data.user, fetchImpl };
};

/**
 * Signs in at the server: { base, token, user }. With the second factor on, it throws a TakeoverError with the code
 * TWO_FACTOR_REQUIRED whose `data.ticket` goes to remoteSecondFactor together with the code.
 */
export async function remoteLogin({ url, username, password, fetchImpl }) {
  const base = checkedBase(url);
  const data = await call({ base, fetchImpl }, '/api/auth/login', { method: 'POST', body: { username, password } });
  return sessionOf(base, data, fetchImpl);
}

/** Second step of a sign-in with the second factor: the ticket of remoteLogin's refusal and an app or recovery code. */
export async function remoteSecondFactor({ base, ticket, code, fetchImpl }) {
  const data = await call({ base, fetchImpl }, '/api/auth/login/second-factor', { method: 'POST', body: { ticket, code } });
  return sessionOf(base, data, fetchImpl);
}

/**
 * The local database for a fresh server: the account the admin signed in with keeps its name and password there
 * (a restore swaps the users table), so the local profile becomes that admin account.
 */
export function assignProfileToAdmin(conn, { profileId, username, passwordHash }) {
  // the server's rule for names: "Jörg" and "JÖRG" are one account (COLLATE NOCASE folds ASCII only)
  const existing = usernames.findUserByName(conn, username, 'id');
  const targetId = existing ? existing.id : profileId;
  if (!existing) conn.prepare('UPDATE users SET username = ? WHERE id = ?').run(username, profileId);
  conn.prepare("UPDATE users SET password_hash = ?, role = 'admin', password_changed_at = NULL WHERE id = ?").run(passwordHash, targetId);
  return targetId;
}

export async function hashPassword(password) {
  const { default: bcrypt } = await import('bcryptjs');
  return bcrypt.hash(password, 10);
}

/**
 * Step 1 of "Auf Server übertragen": packs the local collection (profile = the signed-in admin) and lets the server
 * check it. Resolves with the server's inspect answer (counts, current_counts, warnings, staging_id).
 */
export async function inspectTransfer(session, runtime, { password, appVersion = '', signal, onPhase, onProgress } = {}) {
  const passwordHash = await hashPassword(password);
  const profile = runtime.getProfile();
  const dbBytes = runtime.databaseCopy((conn) => assignProfileToAdmin(conn, { profileId: profile.id, username: session.user.username, passwordHash }));
  const zip = await buildBackupZip(runtime, { dbBytes, appVersion });
  const result = await uploadAndInspectBackup({
    file: zip,
    filename: 'manga-shelf-app.zip',
    signal,
    onPhase,
    onProgress,
    request: {
      postForm: (path, form) => callResponse(session, path, { method: 'POST', form, signal }),
      postJson: (path, body) => callResponse(session, path, { method: 'POST', body, signal }),
      putChunk: (path, chunk) => callResponse(session, path, {
        method: 'PUT',
        rawBody: chunk,
        headers: { 'Content-Type': 'application/octet-stream' },
        signal
      }),
      deleteUpload: (path) => callResponse(session, path, { method: 'DELETE' }).catch(() => null)
    }
  });
  if (!result.ok) throw toTakeoverError(result);
  return result.data;
}

/** The server already holds a collection (series, volumes or more than the one admin). */
export const serverHasData = (inspect) => Boolean(inspect?.current_counts)
  && (inspect.current_counts.mangas > 0 || inspect.current_counts.volumes > 0 || inspect.current_counts.users > 1);

/** Step 2: restores what step 1 staged; afterwards the app signs in again (the restore ended every session). */
export async function finishTransfer(session, stagingId, { username, password }) {
  const result = await call(session, `/api/backup/restore/${encodeURIComponent(stagingId)}`, { method: 'POST', body: { current_password: password } });
  const again = await remoteLogin({ url: session.base, username, password, fetchImpl: session.fetchImpl });
  return { result, session: again };
}

export const cancelTransfer = (session, stagingId) => call(session, `/api/backup/restore/${encodeURIComponent(stagingId)}`, { method: 'DELETE' }).catch(() => null);

/** "Zusammenführen": the local CSV export into the server, as dry run first (the preview) or for real. */
export async function mergeCsv(session, runtime, { dryRun }) {
  const exported = await runtime.request('GET', '/api/export/csv');
  if (exported.status !== 200 || typeof exported.body !== 'string') throw new TakeoverError(t('Der CSV-Export der lokalen Sammlung ist fehlgeschlagen.'));
  return call(session, '/api/import/csv', { method: 'POST', body: { csv: exported.body.replace(/^\uFEFF/, ''), dry_run: Boolean(dryRun) } });
}

const uploadPaths = (snapshot) => {
  const paths = new Set();
  const add = (p) => { if (typeof p === 'string' && p.startsWith('/uploads/')) paths.add(p); };
  for (const m of Object.values(snapshot.details || {})) {
    add(m.cover_image);
    add(m.banner_image);
    for (const v of m.volumes || []) {
      add(v.cover_image);
      for (const img of Array.isArray(v.images) ? v.images : []) add(img);
    }
  }
  return [...paths];
};

function columnsOf(conn, table) {
  return new Set(conn.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
}

function insertRow(conn, table, columns, row) {
  const keys = Object.keys(row).filter((k) => columns.has(k));
  conn.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`)
    .run(...keys.map((k) => (row[k] === undefined ? null : row[k])));
}

// computed by buildMangaDetail or the triggers, never copied: owned_volumes is counted again by the volume inserts,
// and the device has only its own shelf 1, which the trigger gives every series without shelf_id
// The catalog links (migration 41) are the server's ids: the device's triggers link its own catalog.
const SKIP_MANGA = new Set(['volumes', 'reader_stats', 'updated_by', 'updated_by_name', 'owned_volumes', 'wished', 'total_value', 'full_value', 'shelf_id', 'catalog_series_id']);
// "Zuletzt geändert von" (migration 55) names server accounts the device does not have
const SKIP_VOLUME = new Set(['number_sort', 'owners', 'copies', 'owned_by_me', 'read_users', 'read_by', 'is_read', 'catalog_volume_id', 'updated_by', 'updated_by_name']);
const scalars = (row, skip) => Object.fromEntries(Object.entries(row).filter(([k, v]) => !skip.has(k) && (v === null || typeof v !== 'object')));
const hasText = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * Fills a database from a non-admin's offline snapshot: series, volumes, and the snapshot user's ownership, reads,
 * chapter progress of webtoons and profile. Other users' ownership is absent, so a volume only they own counts as missing. Every series lands in the
 * device's shelf 1, whichever server shelves it came from.
 */
export function fillFromSnapshot(conn, snapshot) {
  const me = snapshot.user;
  conn.prepare('DELETE FROM users').run();
  conn.prepare("INSERT INTO users (id, username, password_hash, role) VALUES (?, ?, ?, 'admin')").run(me.id, me.username, LOCAL_PASSWORD_HASH);
  const mangaCols = columnsOf(conn, 'mangas');
  const volumeCols = columnsOf(conn, 'volumes');
  for (const manga of Object.values(snapshot.details || {})) {
    insertRow(conn, 'mangas', mangaCols, scalars(manga, SKIP_MANGA));
    // the device knows only this user (migration 57): their own wish stays theirs; a series only others wish keeps
    // that wish as the household's
    if (manga.my_wish !== null && manga.my_wish !== undefined) wishes.setWish(conn, manga.id, me.id, manga.my_wish);
    else wishes.adoptColumnWish(conn, manga.id, null);
    if (manga.chapters_read > 0) marks.setChapterProgress(conn, manga.id, me.id, manga.chapters_read);
    for (const v of manga.volumes || []) {
      const vol = scalars(v, SKIP_VOLUME);
      // buildMangaDetail fills images from the cover (and the cover from the images): only real lists are stored
      const images = Array.isArray(v.images) ? v.images : [];
      const derived = images.length === 1 && images[0] === v.cover_image;
      vol.images = images.length && !derived ? JSON.stringify(images) : null;
      insertRow(conn, 'volumes', volumeCols, vol);
      const ownCopy = (v.copies || []).find((c) => c.owner_user_id === me.id);
      for (const o of v.owners || []) {
        if (o.user_id !== me.id) continue;
        copies.addCopy(conn, v.id, me.id, {
          price: ownCopy?.price ?? o.price,
          purchase_date: ownCopy?.purchase_date ?? o.purchase_date,
          condition: ownCopy?.condition ?? o.condition,
          created_at: hasText(o.created_at) ? o.created_at : null,
          ...(ownCopy?.lent_to ? { lent_to_name: ownCopy.lent_to, lent_at: ownCopy.lent_at ?? null } : {})
        });
      }
      // further own copies (migration 56) come along
      if (copies.hasCopy(conn, v.id, me.id)) {
        for (const c of (v.copies || []).filter((c) => c.owner_user_id === me.id).slice(1)) {
          copies.addExtraCopy(conn, v.id, me.id, {
            price: c.price, purchase_date: c.purchase_date, condition: c.condition,
            ...(c.lent_to ? { lent_to_name: c.lent_to, lent_at: c.lent_at ?? null } : {})
          });
        }
      }
      // the volume insert gave an owned volume a household copy; it stays when the server lists one (owned, nobody named),
      // else a volume without an own copy counts as missing (the other people's copies are not in the snapshot)
      const household = (v.copies || []).find((c) => c.owner_user_id === null);
      if (!copies.hasCopy(conn, v.id, me.id)) {
        if (household) {
          conn.prepare('UPDATE volume_copies SET purchase_price = ?, purchase_date = ?, condition = ? WHERE volume_id = ? AND owner_user_id IS NULL')
            .run(household.price ?? null, household.purchase_date ?? null, household.condition ?? null, v.id);
        } else {
          copies.dropHouseholdCopies(conn, v.id);
        }
      }
      if ((v.read_by || []).includes(me.id)) {
        const read = (v.read_users || []).find((r) => (r.user_id ?? r.id) === me.id);
        marks.addRead(conn, v.id, me.id, hasText(read?.read_at) ? read.read_at : null);
      }
      owners.syncStatusWithOwners(conn, v.id);
    }
  }
}

/** The name of a pulled upload under the server's restore rule (flat image file name), else null. */
export function pulledUploadName(path) {
  if (typeof path !== 'string' || !path.startsWith('/uploads/')) return null;
  let name;
  try { name = decodeURIComponent(path.slice('/uploads/'.length)); } catch (_) { return null; }
  return restorableUploadName(name);
}

async function downloadUploads(session, paths, onProgress) {
  const uploads = new Map();
  let done = 0;
  const queue = [...paths];
  const worker = async () => {
    while (queue.length) {
      const path = queue.shift();
      const name = pulledUploadName(path);
      try {
        if (name) {
          const res = await call(session, path, { raw: true });
          const bytes = new Uint8Array(await res.arrayBuffer());
          if (imageCheck.detectImageExt(bytes)) uploads.set(name, bytes);
        }
      } catch (_) { /* a missing cover stays missing */ }
      onProgress?.(++done, paths.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return uploads;
}

/**
 * "Vom Server holen": admin gets the backup ZIP (replaceDatabase drops server secrets), others the snapshot plus covers.
 * Replaces the local collection; resolves with { kind: 'backup' | 'snapshot', profile, counts }.
 */
export async function pullFromServer(session, runtime, { onProgress } = {}) {
  if (session.user.role === 'admin') {
    const res = await call(session, '/api/backup', { raw: true });
    const { dbBytes, uploads } = readBackupZip(new Uint8Array(await res.arrayBuffer()));
    const profile = await runtime.replaceDatabase(dbBytes, { uploads, profileName: session.user.username });
    return { kind: 'backup', profile, counts: runtime.facts().counts };
  }
  const snapshot = await call(session, '/api/offline-snapshot');
  if (!snapshot?.user || !snapshot.details) throw new TakeoverError(t('Der Server hat keine vollständige Offline-Kopie geliefert.'));
  const dbBytes = runtime.databaseCopy((conn) => fillFromSnapshot(conn, snapshot), { from: 'empty' });
  const uploads = await downloadUploads(session, uploadPaths(snapshot), onProgress);
  const profile = await runtime.replaceDatabase(dbBytes, { uploads, profileName: snapshot.user.username });
  return { kind: 'snapshot', profile, counts: runtime.facts().counts };
}
