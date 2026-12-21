// Built-in modules ("Bereiche"): parts of the app an admin switches on or off for the whole server and every person can
// hide for themselves. A module is a manifest in core/modules/<id>/index.js: { id, name, beta, defaultOn, routes }.
// Its tables always exist (one migration numbering in core/schema.js), so switching it off keeps the data; its routes
// answer 404 MODULE_OFF while it is off. Core code never names a module: it asks isEnabled() or takes moduleRoutes().
//   GET /modules       { modules: [{ id, name, beta, enabled, hidden, shown }], can_manage }
//   PUT /modules       admin: { enabled: { <id>: boolean } }
//   PUT /modules/me    { hidden: [<id>] }: the modules this account hides for itself (users.hidden_modules)
const { HttpError, badRequest } = require('../errors');
const anime = require('./anime');
const films = require('./films');

const MODULES = [anime, films];
const SETTING_KEY = 'modules';
const byId = new Map(MODULES.map((m) => [m.id, m]));

function readJson(text, fallback) {
    if (typeof text !== 'string' || !text) return fallback;
    try {
        const value = JSON.parse(text);
        return value && typeof value === 'object' ? value : fallback;
    } catch (_) {
        return fallback;
    }
}

/** { <id>: boolean } as an admin set it (app_settings 'modules'); a module without an entry has its default. */
function switches(ctx) {
    const row = ctx.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(SETTING_KEY);
    const stored = readJson(row && row.value, {});
    const out = {};
    for (const m of MODULES) out[m.id] = typeof stored[m.id] === 'boolean' ? stored[m.id] : m.defaultOn;
    return out;
}

/** Whether the module is switched on for the server. */
const isEnabled = (ctx, id) => Boolean(byId.has(id) && switches(ctx)[id]);

/** The ids the caller hides for itself (users.hidden_modules); [] without a user. */
function hiddenFor(ctx) {
    if (!ctx.user) return [];
    const row = ctx.db.prepare('SELECT hidden_modules FROM users WHERE id = ?').get(ctx.user.id);
    const list = readJson(row && row.hidden_modules, []);
    return Array.isArray(list) ? list.filter((id) => byId.has(id)) : [];
}

function listOf(ctx) {
    const on = switches(ctx);
    const hidden = new Set(hiddenFor(ctx));
    return {
        modules: MODULES.map((m) => ({ id: m.id, name: m.name, beta: Boolean(m.beta), enabled: on[m.id], hidden: hidden.has(m.id), shown: on[m.id] && !hidden.has(m.id) })),
        can_manage: Boolean(ctx.user && ctx.user.role === 'admin')
    };
}

function list(ctx) {
    return { body: listOf(ctx) };
}

function setEnabled(ctx, { body }) {
    const wanted = body && body.enabled;
    if (!wanted || typeof wanted !== 'object' || Array.isArray(wanted)) throw badRequest('Ungültige Angabe zu den Bereichen');
    const next = switches(ctx);
    for (const [id, value] of Object.entries(wanted)) {
        if (!byId.has(id) || typeof value !== 'boolean') throw badRequest('Ungültige Angabe zu den Bereichen');
        next[id] = value;
    }
    ctx.db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(SETTING_KEY, JSON.stringify(next));
    return { body: listOf(ctx) };
}

function setHidden(ctx, { body }) {
    const hidden = body && body.hidden;
    if (!Array.isArray(hidden) || hidden.length > MODULES.length || hidden.some((id) => !byId.has(id))) throw badRequest('Ungültige Angabe zu den Bereichen');
    const ids = [...new Set(hidden)];
    ctx.db.prepare('UPDATE users SET hidden_modules = ? WHERE id = ?').run(ids.length ? JSON.stringify(ids) : null, ctx.user.id);
    return { body: listOf(ctx) };
}

/** The routes of every module; each answers 404 MODULE_OFF while its module is switched off. */
function moduleRoutes() {
    const rows = [];
    for (const m of MODULES) {
        for (const row of m.routes || []) {
            const handler = row.handler;
            rows.push({
                ...row,
                handler: (ctx, input) => {
                    if (!isEnabled(ctx, m.id)) throw new HttpError(404, 'Dieser Bereich ist ausgeschaltet', 'MODULE_OFF');
                    return handler(ctx, input);
                }
            });
        }
    }
    return rows;
}

const routes = [
    { method: 'GET', path: '/modules', role: 'auth', handler: list },
    { method: 'PUT', path: '/modules', role: 'admin', handler: setEnabled },
    { method: 'PUT', path: '/modules/me', role: 'auth', handler: setHidden }
];

module.exports = { MODULES, routes, moduleRoutes, isEnabled, switches, hiddenFor, SETTING_KEY };
