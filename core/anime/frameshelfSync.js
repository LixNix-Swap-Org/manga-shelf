// Status and pause/disconnect control of an external FrameShelf instance syncing this user's anime list.
// Stored in the existing anime_sync table (service = 'frameshelf') so no schema migration is needed.
const { badRequest } = require('../errors');
const { sqlNow } = require('./progress');

const SERVICE = 'frameshelf';
const DIRECTIONS = ['pull', 'bidirectional'];
const KIND_FILTERS = ['all', 'anime', 'tv', 'movie'];
const REPORT_COUNTS = ['created', 'updated', 'pulled', 'pushed', 'airings', 'franchises'];
const MAX_URL = 256;
const MAX_ERROR = 400;

const readRow = (ctx, userId) => ctx.db.prepare('SELECT * FROM anime_sync WHERE user_id = ? AND service = ?').get(userId, SERVICE) || null;

function parseReport(text) {
    try {
        const raw = text ? JSON.parse(text) : null;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        return raw;
    } catch (_) {
        return null;
    }
}

function cleanUrl(value) {
    if (value === null || value === '') return null;
    if (typeof value !== 'string') throw badRequest('Ungültige FrameShelf-URL');
    const trimmed = value.trim().replace(/\/+$/, '');
    if (!trimmed) return null;
    if (trimmed.length > MAX_URL || !/^https?:\/\/[^\s/]+/i.test(trimmed)) {
        throw badRequest('Ungültige FrameShelf-URL');
    }
    return trimmed;
}

function cleanReport(value, prev) {
    const out = {
        direction: DIRECTIONS.includes(prev.direction) ? prev.direction : 'bidirectional',
        kind_filter: KIND_FILTERS.includes(prev.kind_filter) ? prev.kind_filter : 'all',
        created: Number(prev.created) || 0,
        updated: Number(prev.updated) || 0,
        pulled: Number(prev.pulled) || 0,
        pushed: Number(prev.pushed) || 0,
        airings: Number(prev.airings) || 0,
        franchises: Number(prev.franchises) || 0
    };
    if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
    for (const key of REPORT_COUNTS) {
        if (value[key] === undefined) continue;
        const n = Number(value[key]);
        if (!Number.isInteger(n) || n < 0 || n > 1000000) throw badRequest('Ungültiger Sync-Bericht');
        out[key] = n;
    }
    return out;
}

/** GET /api/anime/sync shape for FrameShelf. */
function stateOf(ctx, userId) {
    const row = readRow(ctx, userId);
    if (!row) {
        return {
            connected: false,
            enabled: false,
            instance_url: null,
            direction: null,
            kind_filter: null,
            last_synced_at: null,
            last_error: null,
            last_report: null
        };
    }
    const report = parseReport(row.last_report) || {};
    return {
        connected: true,
        enabled: Boolean(row.enabled),
        instance_url: row.external_user_id || null,
        direction: DIRECTIONS.includes(report.direction) ? report.direction : 'bidirectional',
        kind_filter: KIND_FILTERS.includes(report.kind_filter) ? report.kind_filter : 'all',
        last_synced_at: row.last_synced_at || null,
        last_error: row.last_error || null,
        last_report: {
            created: Number(report.created) || 0,
            updated: Number(report.updated) || 0,
            pulled: Number(report.pulled) || 0,
            pushed: Number(report.pushed) || 0,
            airings: Number(report.airings) || 0,
            franchises: Number(report.franchises) || 0
        }
    };
}

/** Validates a PUT /api/anime/sync `frameshelf` patch without writing. */
function validatePatch(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw badRequest('Erwartet: { frameshelf: { ... } }');
    }
    if (patch.disconnect === true) return;
    if (patch.enabled !== undefined && typeof patch.enabled !== 'boolean') {
        throw badRequest('Ungültiger Wert für frameshelf.enabled');
    }
    if (patch.connected !== undefined && typeof patch.connected !== 'boolean') {
        throw badRequest('Ungültiger Wert für frameshelf.connected');
    }
    if (patch.instance_url !== undefined) cleanUrl(patch.instance_url);
    if (patch.direction !== undefined && !DIRECTIONS.includes(patch.direction)) {
        throw badRequest('Ungültige Sync-Richtung für FrameShelf');
    }
    if (patch.kind_filter !== undefined && !KIND_FILTERS.includes(patch.kind_filter)) {
        throw badRequest('Ungültiger Umfang für FrameShelf');
    }
    if (patch.last_synced_at !== undefined && patch.last_synced_at !== null) {
        const ts = Number(patch.last_synced_at);
        if (!Number.isFinite(ts) || ts < 0) throw badRequest('Ungültiger Zeitstempel für frameshelf.last_synced_at');
    }
    if (patch.last_error !== undefined && patch.last_error !== null && typeof patch.last_error !== 'string') {
        throw badRequest('Ungültiger Fehlertext für frameshelf.last_error');
    }
    if (patch.last_report !== undefined && patch.last_report !== null) cleanReport(patch.last_report, {});
}

/** Applies a validated `frameshelf` patch and returns the new stateOf(). */
function update(ctx, userId, patch) {
    validatePatch(patch);
    if (patch.disconnect === true || patch.connected === false) {
        ctx.db.prepare('DELETE FROM anime_sync WHERE user_id = ? AND service = ?').run(userId, SERVICE);
        return stateOf(ctx, userId);
    }

    const existing = readRow(ctx, userId);
    const prevReport = existing ? (parseReport(existing.last_report) || {}) : {};
    const nextEnabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : (existing ? (existing.enabled ? 1 : 0) : 1);
    const nextUrl = patch.instance_url !== undefined ? cleanUrl(patch.instance_url) : (existing ? existing.external_user_id : null);
    const nextSyncedAt = patch.last_synced_at !== undefined
        ? (patch.last_synced_at === null ? null : Math.floor(Number(patch.last_synced_at)))
        : (existing ? existing.last_synced_at : null);
    const nextError = patch.last_error !== undefined
        ? (patch.last_error === null ? null : (patch.last_error.trim().slice(0, MAX_ERROR) || null))
        : (existing ? existing.last_error : null);

    const nextReport = cleanReport(patch.last_report, prevReport);
    if (patch.direction !== undefined) nextReport.direction = patch.direction;
    if (patch.kind_filter !== undefined) nextReport.kind_filter = patch.kind_filter;

    ctx.db.prepare(`
        INSERT INTO anime_sync (user_id, service, enabled, external_user_id, last_synced_at, last_error, last_report, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, service) DO UPDATE SET
            enabled = excluded.enabled,
            external_user_id = excluded.external_user_id,
            last_synced_at = excluded.last_synced_at,
            last_error = excluded.last_error,
            last_report = excluded.last_report,
            updated_at = excluded.updated_at
    `).run(userId, SERVICE, nextEnabled, nextUrl, nextSyncedAt, nextError, JSON.stringify(nextReport), sqlNow(ctx));

    return stateOf(ctx, userId);
}

module.exports = { SERVICE, stateOf, validatePatch, update };
