// Built-in modules ("Bereiche"): parts of the app an admin switches on or off for the whole server and every person can
// hide for themselves. A module is a manifest in core/modules/<id>/index.js: { id, name, beta, defaultOn, routes, hooks,
// jobs }. Its tables always exist (one migration numbering in core/schema.js), so switching it off keeps the data; its
// routes answer 404 MODULE_OFF while it is off. Core code never names a module: it takes moduleRoutes(), calls the
// manifests' hooks through runHook() and asks jobEnabled() for a background job.
// Hooks (each optional, each gets ctx first):
//   todoLent(ctx, { day, period, shelfIds })       more `lent` entries for "Zu erledigen" (core/handlers/todo.js)
//   overdueLoans(ctx, { day, period, shelfIds })   more overdue loans for the push reminder (services/push.js)
//   memberLeft(ctx, shelfId, userId)               a member left a shelf: drop their data there, answer it for the undo
//   memberBack(ctx, shelfId, saved)                the undo of memberLeft with what it answered; answers a count
//   stats(ctx, { shelfIds })                       a block of GET /stats under `modules.<id>`, or null for none
//   entryUse(ctx, animeId)                         what the module keeps on an entry: { counts: { <what>: n }, others } with
//                                                  others = someone else's; asked before an entry is deleted for everybody
//   related(ctx, { animeIds })                     the module's entries among these animes rows for "Dazu gehört"
//                                                  (core/modules/related/entries.js)
//   calendarEvents(ctx, { from, domain })          more events for the caller's calendar feed (core/ical.js), from the day `from`
//   lentCopies(ctx, { shelfIds })                  { lent_out, borrowed } of GET /copies/lent under `modules.<id>`
// `kinds` of a manifest: the animes kinds that belong to the module; the anime part of GET /stats leaves them out
//   GET /modules       { modules: [{ id, name, beta, enabled, hidden, shown }], can_manage }
//   PUT /modules       admin: { enabled: { <id>: boolean } }
//   PUT /modules/me    { hidden: [<id>] }: the modules this account hides for itself (users.hidden_modules)
const { HttpError, badRequest } = require('../errors');
const anime = require('./anime');
const films = require('./films');
const budget = require('./budget');
const related = require('./related');
const cards = require('./cards');
const boardgames = require('./boardgames');
const cinema = require('./cinema');

const MODULES = [anime, films, budget, related, cards, boardgames, cinema];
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

/** { <id>: boolean }: switched on for the server and not hidden by the caller. */
function shownFor(ctx) {
    const on = switches(ctx);
    for (const id of hiddenFor(ctx)) on[id] = false;
    return on;
}

/** The animes kinds of the modules the caller is shown (manifest `kinds`): their titles are not the anime list's. */
function claimedKinds(ctx) {
    const on = shownFor(ctx);
    return MODULES.filter((m) => on[m.id]).flatMap((m) => m.kinds || []);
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

/**
 * Calls the hook `name` of every module that has one: [{ id, value }]. `args` is the argument list after ctx, or a
 * function of the module id that gives it (memberBack gets each module's own saved value). A switched-off module is
 * skipped unless `always` (a clean-up such as memberLeft has to run whatever the switch says: the tables keep the data),
 * and so is one the caller hides for itself (every other hook answers something that person is shown).
 */
function runHook(ctx, name, args = [], { always = false } = {}) {
    const on = always ? null : shownFor(ctx);
    const out = [];
    for (const m of MODULES) {
        const hook = m.hooks && m.hooks[name];
        if (typeof hook !== 'function' || (on && !on[m.id])) continue;
        out.push({ id: m.id, value: hook(ctx, ...(typeof args === 'function' ? args(m.id) : args)) });
    }
    return out;
}

/** Whether a background job may run: a job a manifest names in `jobs` runs only while that module is on, any other always. */
function jobEnabled(ctx, job) {
    const owner = MODULES.find((m) => Array.isArray(m.jobs) && m.jobs.includes(job));
    return !owner || isEnabled(ctx, owner.id);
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

module.exports = { MODULES, routes, moduleRoutes, runHook, claimedKinds, jobEnabled, isEnabled, switches, hiddenFor, SETTING_KEY };
